package agent

// Probe-Kanal (Einheitsmodell Stufe 0b, Kontrakt
// docs/contracts/mqtt-probe.schema.json): die Cloud bittet die Box, ein Geraet
// im KUNDEN-LAN einmal zu lesen, und bekommt Roh- und dekodierten Wert zurueck -
// der Unterbau, aus dem spaeter jede Live-Vorschau des Anlege-Assistenten lebt.
//
// Diese Datei ist ausschliesslich die VERDRAHTUNG. Jede Regel, die eine Probe
// verhindern kann, liegt in `internal/probe` und ist ohne Socket, ohne Bus und
// ohne Uhr pruefbar (das otaapply/calibration/curtailcal-Muster); die
// eigentliche Lesung fuehrt der Leser der Box aus, weil dort die
// Socket-Disziplin wohnt: auf der Docker-Box Node-RED (`lib/modbus-conn.js`:
// EIN Socket je (host, port) ueber alle Leser hinweg), auf Edge Light die
// Go-Schicht 1 (`layer1/modbus.go`, unter der Spur der Adresse).
//
// ⚠ Der Core oeffnet hier bewusst KEINEN eigenen Modbus-Socket. Viele
// Kundengeraete (Solarman-Logger, billige Gateways) bedienen genau einen
// TCP-Client und verdraengen den laufenden. Eine Vorschau, die sich ihre eigene
// Verbindung nimmt, waere deshalb nicht „eine Lesung mehr", sondern der
// Abbruch des Polls genau des Geraets, auf das der Kunde gerade schaut. Der
// Umweg ueber den lokalen Bus IST die Einhaltung der Warteschlange.
//
// Was NICHT beantwortet wird, und warum: eine Anfrage mit fremder Identitaet
// und eine verfallene Anfrage werden STUMM verworfen (laut nur im Protokoll) -
// eine Antwort auf eine fremde Identitaet bestaetigte einem falsch adressierten
// Absender die Existenz dieses Geraets, und eine Antwort auf eine verfallene
// Anfrage erreicht niemanden mehr (die Portal-Route hat laengst aufgegeben).
// Eine Ratenbegrenzung dagegen WIRD beantwortet: sie ist unsere Entscheidung,
// nicht die des Geraets, und der Assistent muss sagen koennen, warum gerade
// nichts kommt.

import (
	"encoding/json"
	"log/slog"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/localbus"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/testconn"
)

// probeExchangeTimeout bounds ONE probe's local-bus round trip. It is wider
// than the portal's own wait (~5 s) on purpose: a slow device should still be
// read to the end, and an answer that arrives after the portal gave up is
// simply dropped by the cloud's correlation (it is not a failure, just late).
// Narrower than the connection manager's worst case, so the box can never sit
// on an open probe for a minute. A var so tests can shorten it.
var probeExchangeTimeout = 15 * time.Second

// probeWindow is how long a request stays executable, counted from its OWN
// `requested_at`. A var so tests can shorten it.
var probeWindow = probe.DefaultWindow

// Modbus function codes as the palette node expects them (`fc` on the local-bus
// op). Kept as plain numbers here: the core has no Modbus codec and must not
// grow one for two constants.
const (
	probeFnReadHolding = 3
	probeFnReadInput   = 4
)

// probeBusOp is one already-validated read step as it goes down the local bus.
// It deliberately carries NO scale/offset: those are DISPLAY arithmetic and
// stay in one place (probe.Op.Scaled here in the core), so the node reads
// registers and nothing else.
type probeBusOp struct {
	ID string `json:"id"`
	// Op names the STEP TYPE on the local bus. It is omitted for a plain
	// register read, so a box whose palette predates AP-05 IP-7 sees exactly the
	// bytes it has always seen; a step it does not know arrives WITH the field
	// and is refused by name instead of being read as a register.
	Op        string `json:"op,omitempty"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
	UnitID    int    `json:"unit_id"`
	FC        int    `json:"fc"`
	Address   int    `json:"address"`
	DataType  string `json:"data_type"`
	WordOrder string `json:"word_order"`
	// Nameplate: wago_kopf only - also read 0xFA10-0xFA17 and SHOW them.
	Nameplate bool `json:"nameplate,omitempty"`
	// koppel_test only (PFC200 Stufe 4): Layer 1 runs it in the controller's
	// own Koppelbild session.
	SteuerungID *int64 `json:"steuerung_id,omitempty"`
	Platz       *int   `json:"platz,omitempty"`
	Art         string `json:"art,omitempty"`
	Wert        *int64 `json:"wert,omitempty"`
	TTLSeconds  *int   `json:"ttl_s,omitempty"`
}

type probeBusRequest struct {
	RequestID string       `json:"request_id"`
	Ops       []probeBusOp `json:"ops"`
}

// probeBusResult is one answered read step coming back from Node-RED.
type probeBusResult struct {
	ID        string   `json:"id"`
	OK        bool     `json:"ok"`
	Raw       *float64 `json:"raw"`
	Registers []int    `json:"registers"`
	ErrorCode string   `json:"error_code"`
	Message   string   `json:"message"`
	// WagoKopf is the decoded head a wago_kopf step read. The node DECODES (it
	// owns the Modbus codec), the core JUDGES - the same split as everywhere on
	// this channel: policy never leaves the core.
	WagoKopf *probe.WagoKopf `json:"wago_kopf"`
	// ErzeugerKopf is what an erzeuger_kopf step read (head, units, names) -
	// decoded by the node, judged here.
	ErzeugerKopf *probe.ErzeugerKopf `json:"erzeuger_kopf"`
	// KoppelTest is what a koppel_test step saw and what the controller
	// acknowledged - Layer 1 judges the acknowledgement, the core passes it on.
	KoppelTest *probe.KoppelTest `json:"koppel_test"`
}

type probeBusResponse struct {
	RequestID string           `json:"request_id"`
	Results   []probeBusResult `json:"results"`
}

// onProbeRequest is the cloud link's handler. It runs the CHEAP gate here and
// hands the rest to its own goroutine.
//
// ⚠ That split is not tidiness, it is required: the link is configured with
// paho's SetOrderMatters(true), so incoming messages are dispatched
// SEQUENTIALLY on one router goroutine. Blocking here for the length of a
// local-bus round trip would stall EVERY other downlink for that time - the
// plan, the entity registry, the flow deployment, the OTA assignment, the
// one-shot apply approval. A preview must never be able to do that.
//
// What stays synchronous is exactly what costs nothing and must not spawn
// anything: parsing, the identity and expiry checks, and the rate limit. So a
// malformed, foreign, expired or throttled request never starts a goroutine at
// all, and the limiter doubles as the bound on how many can ever be in flight.
func (a *Agent) onProbeRequest(payload []byte) {
	now := time.Now()
	req, err := probe.Parse(payload)
	if err != nil {
		slog.Warn("Probe: Anfrage verworfen", "grund", err.Error())
		return
	}

	a.entMu.Lock()
	ident := a.entIdentity
	a.entMu.Unlock()
	id := probe.Identity{
		TenantID: ident.TenantID, SiteID: ident.SiteID, DeviceID: ident.DeviceID,
	}
	if !req.Matches(id) {
		// Bewusst OHNE die gemeldete Kennung im Klartext-Vergleich: das Geraet
		// nennt nur, DASS es nicht passt.
		slog.Warn("Probe: Anfrage meint ein anderes Geraet - verworfen")
		return
	}
	if req.Expired(now, probeWindow) {
		slog.Warn("Probe: verfallene Anfrage verworfen (nachgeliefert?)",
			"request_id", req.RequestID, "requested_at", req.RequestedAt)
		return
	}
	if a.probeLimiter != nil && !a.probeLimiter.Allow(now) {
		slog.Warn("Probe: Ratenbegrenzung greift", "request_id", req.RequestID)
		go a.publishProbeResult(probe.Refused(req, id, now,
			probe.ErrRateLimited, probe.RateLimitedMessage))
		return
	}
	go a.runProbe(req, id)
}

// runProbe executes an ADMITTED probe: per-op admission, the bounded local-bus
// round trip, and the one answer. Off the link's router goroutine (see
// onProbeRequest).
func (a *Agent) runProbe(req probe.Request, id probe.Identity) {
	// ⚠ A QoS1 DUPLICATE of the same probe can arrive while the first one is
	// still in flight. Non-retained + `requested_at` only stop a LATE
	// redelivery; a concurrent one would read the customer's device a second
	// time for one question - exactly what this whole channel is careful about.
	// The second delivery is therefore dropped: the run already in progress
	// answers for both, under the correlation id they share.
	ch := a.claimProbe(req.RequestID)
	if ch == nil {
		slog.Warn("Probe: dieselbe Anfrage laeuft bereits - Doppel-Zustellung verworfen",
			"request_id", req.RequestID)
		return
	}
	defer a.releaseProbe(req.RequestID)

	// Admission per op. The verdicts keep the request's ORDER, so the answer
	// reads like the question - a refused step stays in its place instead of
	// disappearing from the list.
	verdicts := probe.ValidateOps(req.Ops)
	results := make([]probe.OpResult, len(req.Ops))
	busOps := make([]probeBusOp, 0, len(req.Ops))
	index := make(map[string]int, len(req.Ops))
	for i, op := range req.Ops {
		if !verdicts[i].OK() {
			results[i] = probe.Failed(op.ID, verdicts[i].Code, verdicts[i].Message)
			continue
		}
		if op.Op == probe.OpKoppelTest {
			// The Schalt-Test of a Stellplatz writes through the controller's
			// Koppelbild session in Layer 1 (one session, one Folge - a second
			// writer here would be refused by the controller's own rules).
			index[op.ID] = i
			busOps = append(busOps, probeBusOp{ID: op.ID, Op: probe.OpKoppelTest, Host: op.Host,
				Port: op.EffectivePort(), UnitID: op.EffectiveUnit(), SteuerungID: op.SteuerungID, Platz: op.Platz,
				Art: op.Art, Wert: op.Wert, TTLSeconds: op.TTLSeconds})
			continue
		}
		if op.Writes() {
			// The two WRITING ops run inline and one at a time, like a connection
			// test: each is its own bounded round trip, and the auto-off
			// bookkeeping has to stay in step with what was really sent.
			results[i] = a.runSwitchOp(op)
			continue
		}
		if op.Op == probe.OpNachStromausfallAus {
			// The one SETTING write of a Shelly (HZ-5): inline and one at a
			// time like a connection test - it is its own bounded round trip.
			results[i] = a.runShellyNachStromausfallAus(op)
			continue
		}
		if op.Op == probe.OpTestConnection {
			// SEQUENTIALLY and one at a time on purpose: each connection test is
			// its own bounded round trip, and several of them usually aim at the
			// SAME device - running them in parallel would make one step's
			// failure look like its neighbour's (the probe package's own rule for
			// its read ops, applied to the ops that cannot be batched).
			results[i] = a.runProbeTestConnection(op)
			continue
		}
		fc := probeFnReadHolding
		if op.RegisterKind == "input" {
			fc = probeFnReadInput
		}
		index[op.ID] = i
		bus := probeBusOp{
			ID:        op.ID,
			Host:      op.Host,
			Port:      op.EffectivePort(),
			UnitID:    op.EffectiveUnit(),
			FC:        fc,
			Address:   op.EffectiveAddress(),
			DataType:  op.DataType,
			WordOrder: op.EffectiveWordOrder(),
		}
		if op.Op == probe.OpWagoKopf {
			// A head read has no data_type on purpose: it reads the twelve words
			// of a documented layout, not "a value of some type".
			bus.Op = probe.OpWagoKopf
			bus.DataType = ""
			bus.Nameplate = op.WantsNameplate()
		}
		if op.Op == probe.OpErzeugerKopf {
			// The same for the Erzeuger image: the node reads the head and,
			// behind a recognised head, the unit blocks and the names - all of
			// documented length, never a free word count.
			bus.Op = probe.OpErzeugerKopf
			bus.DataType = ""
		}
		busOps = append(busOps, bus)
	}

	if len(busOps) > 0 {
		for _, r := range a.probeExchange(ch, req.RequestID, busOps) {
			i, ok := index[r.ID]
			if !ok {
				continue // an answer to a step we never asked for
			}
			op := req.Ops[i]
			if op.Op == probe.OpWagoKopf {
				results[i] = wagoKopfResult(op, r)
				continue
			}
			if op.Op == probe.OpErzeugerKopf {
				results[i] = erzeugerKopfResult(op, r)
				continue
			}
			if op.Op == probe.OpKoppelTest {
				results[i] = koppelTestResult(op, r)
				continue
			}
			if r.OK && r.Raw != nil {
				results[i] = probe.Succeeded(op.ID, *r.Raw, r.Registers, op.Scaled(*r.Raw))
				continue
			}
			code, msg := r.ErrorCode, r.Message
			if code == "" {
				// The node always names its class; if one ever does not, the
				// honest fallback is the "we do not understand this" bucket -
				// never a fabricated success.
				code, msg = probe.ErrInvalidResponse, "Die Antwort des Geräts war nicht lesbar."
			}
			results[i] = probe.Failed(op.ID, code, msg)
		}
		// Whatever the exchange did not answer at all is a timeout - stated,
		// never left as a zero value that would read like a successful 0.
		for i, op := range req.Ops {
			if verdicts[i].OK() && (op.Op == probe.OpRead || op.Op == probe.OpWagoKopf ||
				op.Op == probe.OpErzeugerKopf || op.Op == probe.OpKoppelTest) &&
				results[i].ID == "" {
				results[i] = probe.Failed(op.ID, probe.ErrTimeout,
					"Die Prüfung hat nicht rechtzeitig geantwortet.")
			}
		}
	}

	a.publishProbeResult(probe.NewResult(req, id, time.Now(), results))
}

// wagoKopfResult turns one answered head read into the contract line. The NODE
// decoded the twelve words; the verdict is made HERE, because it is policy:
//
//   - the head is our register image  -> ok=true with the head.
//   - signature or major version foreign -> a REFUSAL that still carries the
//     head and names the finding `registerbild_unbekannt`. Not a single card
//     value is ever taken from such a reading (the reader refuses that upstream),
//     and hiding what actually stood there would make the rejection a riddle.
//   - any other reason (length, word order) -> the same refusal WITHOUT a
//     finding: a v1 image IS there, it just does not decode with these
//     parameters, which is a statement about the ANLAGE, not about the program
//     in the controller.
//   - the read itself failed -> the node's own class, unchanged.
func wagoKopfResult(op probe.Op, r probeBusResult) probe.OpResult {
	if !r.OK || r.WagoKopf == nil {
		code, msg := r.ErrorCode, r.Message
		if code == "" {
			code, msg = probe.ErrInvalidResponse, "Die Antwort der Steuerung war nicht lesbar."
		}
		return probe.Failed(op.ID, code, msg)
	}
	kopf := r.WagoKopf
	if kopf.Erkannt {
		return probe.SucceededWagoKopf(op.ID, kopf)
	}
	if kopf.Grund == "signatur_fremd" || kopf.Grund == "hauptversion_fremd" {
		return probe.FailedWagoKopf(op.ID, probe.ErrInvalidResponse,
			"Unter dieser Adresse steht nicht das VoltPilot-Registerbild v1 "+
				"(Signatur oder Version fremd) - es wurde kein Kartenwert übernommen.",
			kopf, &probe.Finding{
				Channel: probe.FindingChannelWagoKopf,
				Rule:    probe.FindingRuleRegisterbildUnbekannt,
			})
	}
	return probe.FailedWagoKopf(op.ID, probe.ErrInvalidResponse,
		"Der Kopf des Registerbilds ließ sich mit diesen Angaben nicht lesen "+
			"("+kopf.Grund+") - Basisadresse, Registerart und Wortreihenfolge prüfen.",
		kopf, nil)
}

// erzeugerKopfResult turns one answered erzeuger_kopf step into the contract
// line, with the same policy as wagoKopfResult: recognised -> ok with the block;
// signature or major version foreign -> a refusal carrying the block and the
// finding registerbild_unbekannt (channel erzeuger_kopf); any other reason (word
// order, unit count, length) -> the same refusal without a finding, because an
// Erzeuger image IS there; a failed read -> the node's own class.
func erzeugerKopfResult(op probe.Op, r probeBusResult) probe.OpResult {
	if !r.OK || r.ErzeugerKopf == nil {
		code, msg := r.ErrorCode, r.Message
		if code == "" {
			code, msg = probe.ErrInvalidResponse, "Die Antwort der Steuerung war nicht lesbar."
		}
		return probe.Failed(op.ID, code, msg)
	}
	kopf := r.ErzeugerKopf
	if kopf.Erkannt {
		return probe.SucceededErzeugerKopf(op.ID, kopf)
	}
	if kopf.Grund == "signatur_fremd" || kopf.Grund == "version_fremd" {
		return probe.FailedErzeugerKopf(op.ID, probe.ErrInvalidResponse,
			"Unter dieser Adresse steht nicht das VoltPilot-Registerbild Erzeuger v1 "+
				"(Signatur oder Version fremd) - es wurde kein Wert übernommen.",
			kopf, &probe.Finding{
				Channel: probe.FindingChannelErzeugerKopf,
				Rule:    probe.FindingRuleRegisterbildUnbekannt,
			})
	}
	return probe.FailedErzeugerKopf(op.ID, probe.ErrInvalidResponse,
		"Das Registerbild Erzeuger ließ sich mit diesen Angaben nicht lesen "+
			"("+kopf.Grund+") - Basisadresse, Registerart und Wortreihenfolge prüfen.",
		kopf, nil)
}

// koppelTestResult passes a Schalt-Test line on: Layer 1 judged whether the
// controller acknowledged exactly the test's Folge; a missing class is the
// honest "not readable", never a success.
func koppelTestResult(op probe.Op, r probeBusResult) probe.OpResult {
	if r.OK && r.KoppelTest != nil {
		return probe.SucceededKoppelTest(op.ID, r.KoppelTest)
	}
	code, msg := r.ErrorCode, r.Message
	if code == "" {
		code, msg = probe.ErrInvalidResponse, "Die Antwort der Steuerung war nicht lesbar."
	}
	return probe.FailedKoppelTest(op.ID, code, msg, r.KoppelTest)
}

// probeExchange runs ONE correlated request/response round trip over the local
// bus probe topics. It mirrors testReadExchange (the "Verbindung testen"
// machinery) - same correlation, same buffered channel so a late answer can
// never block the bus, same deliberate absence of a retry: a preview that
// missed its window is re-asked by a second click, not by the box.
func (a *Agent) probeExchange(ch chan []probeBusResult, requestID string,
	ops []probeBusOp) []probeBusResult {
	if a.Bus == nil {
		return nil
	}
	raw, err := json.Marshal(probeBusRequest{RequestID: requestID, Ops: ops})
	if err != nil {
		return nil
	}
	if err := a.Bus.Publish(localbus.TopicProbeRequest, raw, false); err != nil {
		slog.Warn("Probe: Anfrage konnte nicht auf den lokalen Bus", "err", err)
		return nil
	}
	select {
	case res := <-ch:
		return res
	case <-time.After(probeExchangeTimeout):
		slog.Warn("Probe: keine Antwort vom Lese-Flow", "request_id", requestID)
		return nil
	}
}

// claimProbe registers the correlation for one request and hands back its answer
// channel - or nil when the SAME request is already in flight (see runProbe).
// The channel is buffered so a late answer can never block the bus.
func (a *Agent) claimProbe(requestID string) chan []probeBusResult {
	a.probeMu.Lock()
	defer a.probeMu.Unlock()
	if a.probeReads == nil {
		a.probeReads = map[string]chan []probeBusResult{}
	}
	if _, inFlight := a.probeReads[requestID]; inFlight {
		return nil
	}
	ch := make(chan []probeBusResult, 1)
	a.probeReads[requestID] = ch
	return ch
}

func (a *Agent) releaseProbe(requestID string) {
	a.probeMu.Lock()
	delete(a.probeReads, requestID)
	a.probeMu.Unlock()
}

// onProbeBusResult routes a probe answer from Node-RED to the waiting handler
// by request id. Unknown/expired ids are dropped (the handler already gave up
// and left); the buffered channel + non-blocking send mean this never blocks
// the bus.
func (a *Agent) onProbeBusResult(_ string, payload []byte) {
	var m probeBusResponse
	if err := json.Unmarshal(payload, &m); err != nil || m.RequestID == "" {
		slog.Warn("Probe: Ergebnis vom Lese-Flow unlesbar; verworfen")
		return
	}
	a.probeMu.Lock()
	ch := a.probeReads[m.RequestID]
	a.probeMu.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- m.Results:
	default:
	}
}

// publishProbeResult answers the cloud. Best-effort by nature: the portal route
// is waiting with its own short timeout, so a failed publish is logged and
// nothing is retried - a late duplicate answer would only confuse a correlation
// that has already been dropped.
//
// a.probePublish is the TEST SEAM (the a.goeDoer / otaRoots precedent): nil
// means the real cloud link, so the production path has no branch of its own
// and a test asserts on the CONTRACT BYTES the box would put on the wire.
func (a *Agent) publishProbeResult(res probe.Result) {
	raw, err := json.Marshal(res)
	if err != nil {
		slog.Warn("Probe: Ergebnis nicht serialisierbar", "err", err)
		return
	}
	if a.probePublish != nil {
		if err := a.probePublish(raw); err != nil {
			slog.Warn("Probe: Ergebnis konnte nicht gesendet werden",
				"request_id", res.RequestID, "err", err)
		}
		return
	}
	a.linkMu.Lock()
	link := a.link
	a.linkMu.Unlock()
	if link == nil {
		slog.Warn("Probe: keine Cloud-Verbindung - Ergebnis nicht gesendet",
			"request_id", res.RequestID)
		return
	}
	if err := link.PublishProbeResult(raw); err != nil {
		slog.Warn("Probe: Ergebnis konnte nicht gesendet werden",
			"request_id", res.RequestID, "err", err)
	}
}

// runProbeTestConnection answers ONE connection test by handing the form to the
// box's EXISTING machinery (Agent.TestConnection - the same call the :8484
// button makes, with the same catalog normalisation, the same socket discipline
// and the same classified German failures).
//
// ⚠ Deliberately NOT a second implementation. If the portal's test and the
// device's test could disagree, the assistant's "Verbindung geprüft" would be
// worth nothing; sharing the one path is what makes it worth something. The
// only thing added here is the mapping onto the contract's op_result.
func (a *Agent) runProbeTestConnection(op probe.Op) probe.OpResult {
	// A device read by a Geräteprofil names it in the connection; the box's
	// catalog does not know its model.
	if res, ok := a.testeProfil(op); ok {
		return res
	}
	var conn testconn.Connection
	if err := json.Unmarshal(op.Connection, &conn); err != nil {
		return probe.Failed(op.ID, probe.ErrInvalidRequest,
			"Die Verbindungsdaten sind nicht lesbar.")
	}
	start := time.Now()
	res := a.TestConnection(testconn.Request{
		Role:       op.Role,
		Brand:      op.Brand,
		Model:      op.Model,
		Family:     op.Family,
		Connection: conn,
	})
	// One line per portal test: without it the box log showed nothing for a
	// test the portal reported as timed out, and only a stopwatch at the device
	// could tell a slow answer from a missing one. The connection itself is not
	// logged (it may carry a password).
	slog.Info("Verbindungstest aus dem Portal", "op", op.ID, "brand", op.Brand,
		"model", op.Model, "family", op.Family, "ok", res.OK, "error_code", res.ErrorCode,
		"dauer_ms", time.Since(start).Milliseconds())
	if !res.OK {
		code, msg := res.ErrorCode, res.Message
		if code == "" {
			// The local test always names its class; a build that ever did not
			// lands in the honest "we do not understand this" bucket rather than
			// in a fabricated success.
			code = probe.ErrInvalidResponse
		}
		if msg == "" {
			msg = probeTestMessage(code)
		}
		// A refusal that KNOWS what it read says so: the box answered, the other
		// channels decoded, and one channel broke its plausibility rule. Without
		// this the portal saw a bare "unplausibel" and no numbers at all - the
		// dead end a real new plant got stuck in (Muehlfeldweg 2, 21.08.2026).
		if res.Finding != nil {
			f := &probe.Finding{Channel: res.Finding.Channel, Rule: res.Finding.Rule,
				Raw: res.Finding.Raw, Value: res.Finding.Value}
			// ...and, where the box can offer one, what it WOULD estimate the
			// channel to be. It rides along so the wizard can show the customer a
			// number instead of only a refusal - it never changes the verdict.
			if e := res.Finding.Estimate; e != nil {
				f.Estimate = &probe.Estimate{SocPct: e.SocPct, VoltageV: e.VoltageV}
			}
			return probe.FailedReading(op.ID, code, msg, probeReading(res.Reading), f)
		}
		return probe.Failed(op.ID, code, msg)
	}
	if len(res.States) > 0 {
		// An I/O module: its readings are its channel states. They travel as
		// the contract's named samples (the first probe.MaxSamples), so the
		// cloud sees what was really read instead of an empty four-channel
		// reading that it would rightly treat as "not read".
		samples := make([]probe.Sample, 0, len(res.States))
		for _, s := range res.States {
			v := s.Value
			samples = append(samples, probe.Sample{Channel: s.Channel, Raw: &v, Value: &v, Count: 1})
		}
		if len(res.Outputs) > 0 {
			// A Shelly output set: the outputs block rides along (switch state
			// and "nach Stromausfall" per output), and a measuring set keeps
			// its summed reading.
			line := probe.SucceededAusgaenge(op.ID, samples, probeAusgaenge(res.Outputs))
			if r := probeReading(res.Reading); r != nil && r.LoadKw != nil {
				line.Reading = r
			}
			return line
		}
		return probe.SucceededSamples(op.ID, samples)
	}
	return probe.SucceededReading(op.ID, probeReading(res.Reading))
}

// probeReading maps the box's own reading onto the contract shape. Every field
// stays a pointer, so a channel the device does not report is ABSENT.
func probeReading(r *testconn.Reading) *probe.Reading {
	if r == nil {
		return nil
	}
	return &probe.Reading{PvKw: r.PvKw, LoadKw: r.LoadKw, GridKw: r.GridKw, SocPct: r.SocPct}
}

// probeTestMessage is the fallback German sentence per class, used only when
// the local test returned a code without its own text (it normally carries one
// for invalid_request). One table, so a class can never reach the customer as a
// bare code.
func probeTestMessage(code string) string {
	switch code {
	case probe.ErrUnreachable:
		return "Das Gerät ist unter dieser Adresse nicht erreichbar."
	case probe.ErrNoAnswer:
		return "Das Gerät antwortet nicht (Seriennummer, Unit-ID oder Port prüfen)."
	case probe.ErrInvalidResponse:
		return "Die Antwort des Geräts passt nicht zu diesem Modell."
	case probe.ErrImplausible:
		return "Das Gerät antwortet, die Messwerte sind aber unplausibel."
	case probe.ErrFroniusAPI:
		return "Die Solar-API des Geräts hat nicht geantwortet."
	case probe.ErrTimeout:
		return "Die Prüfung hat nicht rechtzeitig geantwortet."
	default:
		return "Die Prüfung ist fehlgeschlagen."
	}
}

// probeAusgaenge maps the outputs of a Shelly output set onto the contract
// block (ausgaenge); an unread value stays absent.
func probeAusgaenge(outs []testconn.OutputState) []probe.Ausgang {
	out := make([]probe.Ausgang, 0, len(outs))
	for _, o := range outs {
		out = append(out, probe.Ausgang{Kanal: o.Channel, Ein: o.On, NachStromausfall: o.InitialState})
	}
	return out
}
