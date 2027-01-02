package layer1

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/aiswei"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/biogasbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/deyedecode"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/froniusapi"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/kacohttp"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/koppelbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/kostalplenticore"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/localbus"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/messwerte"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/smaemeter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/solarmanv5"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// Defaults mirror the Node-RED self-wiring tab "Wechselrichter (automatisch)".
const (
	DefaultFirstPoll   = 3 * time.Second  // inject "poll": once after 3 s
	DefaultPoll        = 5 * time.Second  // ... then every 5 s
	DefaultLinkTimeout = 15 * time.Second // trigger "15s ohne Messwert -> down"
	defaultIOTimeout   = 8 * time.Second  // solarman reader + test-read.js
)

// Options configures a Runtime. Zero values take the Node-RED defaults.
type Options struct {
	FirstPoll      time.Duration
	Poll           time.Duration
	LinkTimeout    time.Duration
	ConnectTimeout time.Duration
	ReadTimeout    time.Duration
	// LaneWait bounds how long a one-shot (the connection test) waits for a
	// running poll to release the logger.
	LaneWait time.Duration
	// SourcesFirstPoll / SourcesPoll pace the additional sources (the
	// "Energiequellen (automatisch)" tab: after 4 s, then every 5 s).
	SourcesFirstPoll time.Duration
	SourcesPoll      time.Duration
	// HTTPTimeout bounds one HTTP read of a LAN device (go-e): 8 s like the flow.
	HTTPTimeout time.Duration
	// KacoTimeout / KacoReplyGap pace one cycle against the RS485-to-Ethernet
	// converter of a Powador (kaco-serial-decode.js: 5 s socket timeout, 300 ms
	// reply gap).
	KacoTimeout  time.Duration
	KacoReplyGap time.Duration
	// KostalDxsTimeout bounds one GET of the KOSTAL PIKO Web-API
	// (`/api/dxs.json`): 3-4 s (report §4.6), not go-e's 8 s, so a 5-s poll
	// tick never stacks two requests against the weak webserver.
	KostalDxsTimeout time.Duration
	// ProbeIDTimeout / ProbeOverallTimeout bound the multi-inverter search
	// per unit id (1,5 s) and as a whole (12 s), like makeProbeUnits.
	ProbeIDTimeout      time.Duration
	ProbeOverallTimeout time.Duration
	// KostalRtuTimeout bounds one FC03 round trip against the RS485-to-
	// Ethernet gateway of the Modbus-RTU Ausweg.
	KostalRtuTimeout time.Duration
	// HuaweiConnectPause is the pause between the connect to a Huawei SUN2000
	// and its first request (1 s, DefaultHuaweiConnectPause); a negative
	// value sends at once (tests only).
	HuaweiConnectPause time.Duration
	// WriteLaneWait bounds how long a one-shot register write waits for the
	// lane of its device (15 s); WriteSettle is the pause between the write and
	// the read-back (2 s). Both only shortened by tests.
	WriteLaneWait time.Duration
	WriteSettle   time.Duration
	// SteuerAblage is the file of the durable control records (snapshot,
	// path decision, day budget - the flow's 'file' context); "" keeps them
	// in memory only.
	SteuerAblage string
	// VermarkterPfad is the directory of the direct-marketer connection on
	// Edge Industrie (vermarkter.go): <pfad>/partner names the catalog
	// profile, <pfad>/zugang holds the tunnel access the root helper
	// vp-vermarkter reads. "" = no partner interface (Edge Light runs its
	// own, zone-bound path; Stufe 2 of the concept).
	VermarkterPfad string
	// Dialer opens every connection to a device, HTTP included (net.Dialer when
	// nil).
	Dialer solarmanv5.Dialer
	// Listen opens the listener of the partner interface (net.Listen when nil).
	Listen func(network, address string) (net.Listener, error)
	// Emeter waits for one SMA EMETER telegram (smaemeter.Read when nil).
	Emeter func(ctx context.Context, serial uint32) (smaemeter.Telegram, error)
	Now    func() time.Time
	Logger *slog.Logger
}

// dialer is Dialer or the box's own, which gives up after timeout (0: when the
// kernel does).
func (o Options) dialer(timeout time.Duration) solarmanv5.Dialer {
	if o.Dialer != nil {
		return o.Dialer
	}
	return &net.Dialer{Timeout: timeout}
}

// Runtime is the Go Layer 1.
type Runtime struct {
	bus  Bus
	opts Options
	log  *slog.Logger

	lanes *lanes

	mu       sync.Mutex
	sel      *selection
	idleWhy  string // last logged idle reason (log once per change)
	seq      uint16 // V5 sequence carried across polls (the flow's context.seq)
	lastOK   time.Time
	linkUp   bool // the last published inverter_link
	armed    bool // a measurement was published since the last "down"
	lastErr  string
	pollKick chan struct{}
	ready    chan struct{}

	// the additional sources (sources.go, goe.go)
	http *http.Client
	// httpNoVerify is the client for insecure_tls (built on first use).
	httpNoVerify *http.Client
	srcMu        sync.Mutex
	srcPlans     []sourcePlan
	srcRR        int
	srcSig       string
	srcTrace     map[string]traceState

	// sunspecSeen: the SunSpec identity last logged per address (sunspec.go).
	sunspecSeen sync.Map

	// the measurement library (messwerte.go).
	mwMu sync.Mutex
	mw   messwerteZustand

	// bootID + receiptSeq make each source receipt's event_id unique
	// (edge/data-sources/poll; receiptSeq under srcMu).
	bootID     string
	receiptSeq uint64

	// the Erzeuger image (erzeuger.go): the runtime of the twin, the Erzeuger
	// part of the plan and the binding it was judged with.
	erzMu      sync.Mutex
	erz        erzeugerbild.Laufzeit
	erzKonfig  *erzeugerbild.Konfig
	erzEnt     map[string]erzeugerbild.BindungsEntitaet
	erzQuellen map[string]erzeugerbild.BindungsQuelle
	erzBindSig string

	// the Biogas image (biogas.go): the plan's biogas points and the state
	// that lives across the minute ticks.
	bioMu sync.Mutex
	bio   biogasbild.Laufzeit
	// bioFehler is the last failure class logged per controller.
	bioFehler map[string]string

	// the direct-marketer connection on Edge Industrie (vermarkter.go).
	vermMu sync.Mutex
	verm   *vermarkterZustand

	// the data mirror (spiegel.go): the learned want set, its round-robin
	// position, and when each logger's export-limit register was last read.
	spiegelMu     sync.Mutex
	spiegelWant   []spiegelBlock
	spiegelRR     int
	exportLimitAt map[string]time.Time

	// the Koppelbild of the same controllers (koppel.go): their runtimes,
	// released Stellplätze and the arbiter's last granted command.
	koppelMu     sync.Mutex
	koppel       map[string]*koppelbild.Steuerung
	koppelDQ     map[string]string
	koppelCaps   map[string][]koppelbild.Faehigkeit
	koppelBefehl map[string]koppelBefehl

	// the control path (steuern.go) and the PV curtailment (abregeln.go)
	st steuerung
	ab abregelung
}

// Ready is closed once every bus subscription is confirmed.
func (r *Runtime) Ready() <-chan struct{} { return r.ready }

// New builds a Runtime on bus.
func New(bus Bus, opts Options) *Runtime {
	if opts.FirstPoll <= 0 {
		opts.FirstPoll = DefaultFirstPoll
	}
	if opts.Poll <= 0 {
		opts.Poll = DefaultPoll
	}
	if opts.LinkTimeout <= 0 {
		opts.LinkTimeout = DefaultLinkTimeout
	}
	if opts.ConnectTimeout <= 0 {
		opts.ConnectTimeout = defaultIOTimeout
	}
	if opts.ReadTimeout <= 0 {
		opts.ReadTimeout = defaultIOTimeout
	}
	if opts.LaneWait <= 0 {
		opts.LaneWait = 4 * time.Second
	}
	if opts.SourcesFirstPoll <= 0 {
		opts.SourcesFirstPoll = DefaultSourcesFirstPoll
	}
	if opts.SourcesPoll <= 0 {
		opts.SourcesPoll = DefaultSourcesPoll
	}
	if opts.HTTPTimeout <= 0 {
		opts.HTTPTimeout = defaultIOTimeout
	}
	if opts.KacoTimeout <= 0 {
		opts.KacoTimeout = DefaultKacoTimeout
	}
	if opts.KacoReplyGap <= 0 {
		opts.KacoReplyGap = DefaultKacoReplyGap
	}
	if opts.KostalDxsTimeout <= 0 {
		opts.KostalDxsTimeout = DefaultKostalDxsTimeout
	}
	if opts.KostalRtuTimeout <= 0 {
		opts.KostalRtuTimeout = DefaultKostalRtuTimeout
	}
	if opts.HuaweiConnectPause == 0 {
		opts.HuaweiConnectPause = DefaultHuaweiConnectPause
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Logger == nil {
		opts.Logger = slog.Default().WithGroup("layer1")
	}
	r := &Runtime{bus: bus, opts: opts, log: opts.Logger, lanes: newLanes(),
		pollKick: make(chan struct{}, 1), ready: make(chan struct{}),
		http: newHTTPClient(opts.dialer(opts.HTTPTimeout), opts.HTTPTimeout), srcTrace: map[string]traceState{},
		mw: newMesswerteZustand(opts.dialer(0)), exportLimitAt: map[string]time.Time{},
		erzEnt: map[string]erzeugerbild.BindungsEntitaet{}, erzQuellen: map[string]erzeugerbild.BindungsQuelle{},
		koppel: map[string]*koppelbild.Steuerung{}, koppelDQ: map[string]string{},
		koppelCaps: map[string][]koppelbild.Faehigkeit{}, koppelBefehl: map[string]koppelBefehl{},
		st:     newSteuerung(),
		ab:     newAbregelung(),
		bootID: "l1-" + strconv.FormatInt(time.Now().UnixNano(), 36)}
	r.mw.lz = messwerte.NeueLaufzeit(messwerteIO{r}, opts.Now, nil)
	return r
}

// aboPause is the wait before Layer 1 asks the bus again for a subscription it
// did not confirm.
const aboPause = time.Second

// abonnement is one bus topic Layer 1 listens to.
type abonnement struct {
	topic string
	fn    func(topic string, payload []byte)
}

// abonnements lists the topics of Layer 1 in the order they are subscribed.
func (r *Runtime) abonnements(ctx context.Context) []abonnement {
	// A request is answered in its own goroutine: bus handlers must not block.
	anfrage := func(fn func(ctx context.Context, payload []byte)) func(string, []byte) {
		return func(_ string, p []byte) { go fn(ctx, p) }
	}
	return []abonnement{
		{localbus.TopicInverterConfig, r.onInverterConfig},
		{localbus.TopicTestReadRequest, anfrage(r.onTestRead)},
		{TopicSourcesConfig, r.onSourcesConfig},
		// The binding before the plan: the retained registry and source list
		// arrive first, so a retained plan is judged with them at once.
		{TopicEntityConfig, r.onEntityConfig},
		{TopicEntityCommand, r.onEntityCommand},
		{measurements.LocalConfigTopic, r.onMessplan},
		{localbus.TopicProbeRequest, anfrage(r.onProbe)},
		{localbus.TopicRegisterWriteRequest, anfrage(r.onRegisterWrite)},
		{localbus.TopicSwitchRequest, anfrage(r.onSwitchTest)},
		{localbus.TopicInstallerWriteRequest, anfrage(r.onInstallerWrite)},
		{localbus.TopicRegistersWant, r.onRegistersWant},
		{localbus.TopicSetpoint, r.onSetpoint},
		{measurements.LocalOcppConfigResultTopic, r.onOcppErgebnis},
		{topicOcppMeterValues, r.onOcppMeterValues},
	}
}

// abonniere subscribes one topic and keeps trying until the bus confirms it;
// false = ctx ended first. A box that is slow to start answers later than one
// attempt waits, and nothing outside restarts Layer 1: giving up here would
// leave the box without measurements and control until its next restart. A
// repeated subscribe delivers the retained message again, as every reconnect
// does.
func (r *Runtime) abonniere(ctx context.Context, a abonnement) bool {
	for versuch := 1; ctx.Err() == nil; versuch++ {
		err := r.bus.Subscribe(a.topic, a.fn)
		if err == nil {
			if versuch > 1 {
				r.log.Info("Abonnement am lokalen Bus steht", "topic", a.topic, "versuche", versuch)
			}
			return true
		}
		if versuch == 1 {
			r.log.Warn("Abonnement am lokalen Bus nicht bestaetigt - Layer 1 versucht es weiter", "topic", a.topic, "err", err)
		}
		select {
		case <-ctx.Done():
		case <-time.After(aboPause):
		}
	}
	return false
}

// Run subscribes the bus topics and polls until ctx ends. It reads no device
// before every subscription is confirmed (Ready).
func (r *Runtime) Run(ctx context.Context) {
	for _, a := range r.abonnements(ctx) {
		if !r.abonniere(ctx, a) {
			return
		}
	}
	close(r.ready)
	go r.runSources(ctx)
	go r.runErzeuger(ctx)
	go r.runBiogas(ctx)
	if r.opts.VermarkterPfad != "" {
		go r.runVermarkter(ctx)
	}
	go r.runMesswerte(ctx)
	go r.runSteuern(ctx)
	go r.runAbregeln(ctx)

	timer := time.NewTimer(r.opts.FirstPoll)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		case <-r.pollKick:
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
		}
		r.pollOnce(ctx)
		r.checkLink()
		timer.Reset(r.opts.Poll)
	}
}

func (r *Runtime) onInverterConfig(_ string, payload []byte) {
	r.steuerAuswahlSetzen(payload)
	s, err := parseSelection(payload)
	if err != nil {
		r.log.Warn("Wechselrichter-Auswahl verworfen", "err", err)
		return
	}
	r.mu.Lock()
	r.sel = s
	r.idleWhy = ""
	r.mu.Unlock()
	if s != nil {
		r.log.Info("Wechselrichter-Auswahl uebernommen", "marke", s.Brand, "modell", s.Model, "familie", s.Family, "anbindung", s.Communication)
	}
	r.messplanNeuBewerten()
	select {
	case r.pollKick <- struct{}{}:
	default:
	}
}

// idle logs a (changed) idle reason once - the Node-RED router's grey status.
func (r *Runtime) idle(reason string) {
	r.mu.Lock()
	changed := r.idleWhy != reason
	r.idleWhy = reason
	r.mu.Unlock()
	if changed {
		r.log.Info("Lesen untaetig", "grund", reason)
	}
}

func (r *Runtime) pollOnce(ctx context.Context) {
	r.mu.Lock()
	s := r.sel
	r.mu.Unlock()
	if s == nil {
		r.idle("keine Auswahl")
		return
	}
	switch s.Communication {
	case CommSolarmanV5, CommDeyeModbusTCP:
		p, why := planSolarman(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollSolarman(ctx, p)
	case CommHuaweiModbus:
		p, why := planHuawei(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollHuawei(ctx, p)
	case CommKacoSerial:
		p, why := planKacoSerial(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollKacoSerial(ctx, p)
	case CommSunSpecTCP, CommFroniusSunSpec:
		p, why := planSunSpec(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollSunSpec(ctx, p)
	case CommKostalDxs:
		p, why := planKostalDxs(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollKostalDxs(ctx, p)
	case CommKostalPikoRtu:
		p, why := planKostalPikoRtu(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollKostalPikoRtu(ctx, p)
	case CommModbusTCP:
		p, why := planModbus(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollModbus(ctx, p)
	case CommFroniusSolarAPI:
		if !froniusapi.Known(s.Family) {
			r.idle("unbekannte Fronius-Familie: " + s.Family)
			return
		}
		p, why := planFronius(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollFronius(ctx, p)
	case CommKostalModbus:
		if !kostalplenticore.Known(s.Family) {
			r.idle("unbekannte Kostal-Familie: " + s.Family)
			return
		}
		p, why := planPlenticore(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollPlenticore(ctx, p)
	case CommKacoHTTP:
		if !kacohttp.Known(s.Family) {
			r.idle("unbekannte KACO-Familie: " + s.Family)
			return
		}
		p, why := planKacoHTTP(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollKacoHTTP(ctx, p)
	case CommKacoModbus:
		if !aiswei.Known(s.Family) {
			r.idle("unbekannte KACO-Familie: " + s.Family)
			return
		}
		p, why := planNH3(s)
		if p == nil {
			r.idle(why)
			return
		}
		r.pollNH3(ctx, p)
	default:
		// Honest, not silent: the parity matrix names what is ported. The core
		// then shows "keine aktuellen Daten" exactly as for a dead device.
		r.idle("Edge Light liest die Anbindung \"" + s.Communication + "\" noch nicht")
	}
}

func (r *Runtime) pollSolarman(ctx context.Context, p *solarmanPlan) {
	// One logger, one client: a poll whose lane is held (a connection test is
	// talking to the logger) skips this tick - "Logger belegt - Lesen
	// uebersprungen" - instead of opening a second socket.
	release, ok := r.lanes.tryAcquire(p.Addr)
	if !ok {
		r.log.Debug("Logger belegt - Lesen uebersprungen", "ziel", p.Addr)
		return
	}
	defer release()

	r.mu.Lock()
	seq := r.seq
	r.mu.Unlock()

	sess, err := r.deyeVerbinde(ctx, p)
	if err != nil {
		r.readFailed(p, err)
		return
	}
	sess.SetSequence(seq)
	now := r.opts.Now()
	reads, learned := r.solarmanLeseplan(p, now)
	blocks, err := sess.ReadPlan(ctx, reads)
	_ = sess.Close()
	r.mu.Lock()
	r.seq = sess.Sequence()
	r.mu.Unlock()
	if err != nil {
		r.readFailed(p, err)
		return
	}
	r.publishRaw(p, reads, learned, blocks, now)

	res := deyedecode.Decode(toBlocks(blocks), p.Decode)
	if res == nil {
		// The SoC gate dropped the read (no answer / out of range / missing
		// without opt-in): NOTHING is published - never a fabricated value.
		r.noteError(p.Addr, "SoC unplausibel -> verworfen")
		return
	}
	reading := telemetryPayload(res, r.opts.Now())
	if len(reading) <= 1 { // only ts
		r.noteError(p.Addr, "keine Messwerte decodiert")
		return
	}
	r.publishTelemetry(p.Addr, reading)
}

// publishTelemetry sends one edge/telemetry message and books the success:
// the link is up, the failure note cleared, the down-trigger armed.
func (r *Runtime) publishTelemetry(target string, reading map[string]any) {
	raw, _ := json.Marshal(reading)
	if err := r.bus.Publish(localbus.TopicTelemetry, raw, false); err != nil {
		r.log.Warn("Messwert konnte nicht auf den lokalen Bus", "ziel", target, "err", err)
		return
	}
	r.mu.Lock()
	r.lastOK = r.opts.Now()
	r.lastErr = ""
	r.armed = true
	r.mu.Unlock()
	r.publishLink(true)
}

func (r *Runtime) readFailed(p *solarmanPlan, err error) {
	r.noteError(p.Addr, "V5: "+err.Error())
}

// noteError logs a changed failure once (the flow node's red status).
func (r *Runtime) noteError(target, msg string) {
	r.mu.Lock()
	changed := r.lastErr != msg
	r.lastErr = msg
	r.mu.Unlock()
	if changed {
		r.log.Warn("Wechselrichter-Lesung fehlgeschlagen", "ziel", target, "grund", msg)
	}
}

// telemetryPayload is the edge/telemetry message: the decoded reading plus ts,
// soc_source (local-bus provenance) and battery_power_kw (the MEASURED battery
// term of the house balance) - the fields the Node-RED decode node emits.
func telemetryPayload(res *deyedecode.Result, now time.Time) map[string]any {
	if len(res.Reading) == 0 {
		return map[string]any{"ts": isoMillis(now)}
	}
	out := telemetryFrom(res.Reading, res.BattKw, res.SocSource, now)
	if g := res.Grid; g != nil {
		phases := map[string]float64{}
		sources.PutGridPhases(phases, g.CurrentA, g.VoltageV)
		for k, v := range phases {
			out[k] = v
		}
	}
	return out
}

// telemetryFrom is the flow's `Object.assign({ ts }, out.reading)` plus the
// battery_power_kw / soc_source fields a decode node adds when it has them.
func telemetryFrom(reading map[string]float64, battKw *float64, socSource string, now time.Time) map[string]any {
	out := make(map[string]any, len(reading)+3)
	for k, v := range reading {
		out[k] = v
	}
	if socSource != "" {
		out["soc_source"] = socSource
	}
	if battKw != nil {
		out["battery_power_kw"] = *battKw
	}
	out["ts"] = isoMillis(now)
	return out
}

func itoa(i int) string { return strconv.Itoa(i) }

// isoMillis is JavaScript's Date.toISOString().
func isoMillis(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

// publishLink sends edge/status (vp-status shape).
func (r *Runtime) publishLink(up bool) {
	link := "down"
	if up {
		link = "up"
	}
	raw, _ := json.Marshal(map[string]string{"inverter_link": link, "ts": isoMillis(r.opts.Now())})
	if err := r.bus.Publish(localbus.TopicStatus, raw, false); err != nil {
		r.log.Warn("Status konnte nicht auf den lokalen Bus", "err", err)
		return
	}
	r.mu.Lock()
	r.linkUp = up
	r.mu.Unlock()
}

// checkLink is the flow's trigger node: LinkTimeout after the LAST published
// measurement, "down" is published once. Before the first measurement nothing
// is said (the trigger is not armed).
func (r *Runtime) checkLink() {
	r.mu.Lock()
	armed, last := r.armed, r.lastOK
	r.mu.Unlock()
	if !armed || r.opts.Now().Sub(last) < r.opts.LinkTimeout {
		return
	}
	r.mu.Lock()
	r.armed = false
	r.mu.Unlock()
	r.publishLink(false)
}

// --- the per-logger lane -------------------------------------------------------

// lanes serialize every socket to one logger address (the loggers serve one
// client; a second connection would cut off the first). Poll and connection
// test share it.
type lanes struct {
	mu    sync.Mutex
	locks map[string]chan struct{}
}

func newLanes() *lanes { return &lanes{locks: map[string]chan struct{}{}} }

// LoggerSpur takes the lane of a logger address ("ip:port") for a one-shot of
// the core - the device search speaks to a Solarman logger only while the lane
// is its own, never next to a poll or a connection test. It waits at most
// LaneWait; ok=false = the lane stayed busy.
func (r *Runtime) LoggerSpur(ctx context.Context, addr string) (release func(), ok bool) {
	return r.lanes.acquire(ctx, addr, r.opts.LaneWait)
}

func (l *lanes) lane(addr string) chan struct{} {
	l.mu.Lock()
	defer l.mu.Unlock()
	ch, ok := l.locks[addr]
	if !ok {
		ch = make(chan struct{}, 1)
		l.locks[addr] = ch
	}
	return ch
}

func (l *lanes) tryAcquire(addr string) (func(), bool) {
	ch := l.lane(addr)
	select {
	case ch <- struct{}{}:
		return func() { <-ch }, true
	default:
		return nil, false
	}
}

func (l *lanes) acquire(ctx context.Context, addr string, wait time.Duration) (func(), bool) {
	ch := l.lane(addr)
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case ch <- struct{}{}:
		return func() { <-ch }, true
	case <-t.C:
		return nil, false
	case <-ctx.Done():
		return nil, false
	}
}
