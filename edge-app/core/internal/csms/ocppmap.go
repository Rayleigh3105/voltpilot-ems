package csms

// This file, dispatcher.go (sending the box's calls), commands.go (the cloud
// command surface) and wsserver.go (the websocket server under the OCPP-J
// layer) import `github.com/lorenzodonini/ocpp-go` (MIT), nowhere else on the
// CSMS side. Everything above this package sees plain Go types, so an ocpp-go
// version bump, or the later OCPP 2.0.1 adapter (Konzept E3: 1.6J first, 2.0.1
// when a real station demands it), is a change inside this package.

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"

	"github.com/lorenzodonini/ocpp-go/ocpp"
	ocpp16 "github.com/lorenzodonini/ocpp-go/ocpp1.6"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/certificates"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/core"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/extendedtriggermessage"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/firmware"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/localauth"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/logging"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/remotetrigger"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/reservation"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/securefirmware"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/security"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/smartcharging"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/types"
	"github.com/lorenzodonini/ocpp-go/ocppj"
	"github.com/lorenzodonini/ocpp-go/ws"
)

// Websocket liveness (W-07). The library closes a socket after its read wait
// without any frame, and as a server it never pings unless told to. An idle
// station (no car, nothing to meter) whose firmware pings rarely or never was
// therefore dropped every minute, reconnected and was set up again. The box
// now pings every station itself; any RFC 6455 stack answers with a pong, and
// every pong, message or ping of the station re-arms the read wait. Variables
// only so a test can compress them.
var (
	socketPingPeriod = 30 * time.Second
	socketPongWait   = 60 * time.Second
)

// transport owns the ocpp-go central system and its websocket server.
type transport struct {
	srv     *Server
	cs      ocpp16.CentralSystem
	wsrv    ws.Server
	links   *linkWsServer
	sockets interface { // the websocket server under wsrv
		Live() int
		Refuse(websocket.CloseError)
	}
	port int
	path string

	done         chan struct{}
	errorsDone   chan struct{} // closed when the error reader returned
	stopServer   func()
	drainTimeout time.Duration
	stopping     atomic.Bool
}

func newTransport(s *Server, port int, path string) *transport {
	// Journal at the websocket boundary: typed handlers cannot see malformed
	// calls or CALLERROR frames, whereas Slice 10 must preserve all three OCPP-J
	// message kinds. The wrapper delegates byte-for-byte after recording.
	sockets := newStationWsServer()
	timeouts := ws.NewServerTimeoutConfig()
	timeouts.WriteWait = commandSocketWriteWait
	timeouts.PingWait = socketPongWait
	timeouts.PingPeriod, timeouts.PongWait = socketPingPeriod, socketPongWait
	sockets.SetTimeoutConfig(timeouts)
	links := &linkWsServer{Server: &journalWsServer{Server: sockets, journal: s.journal},
		links: map[string]stationLink{}}
	// Given a dispatcher of another type than its own, ocppj.NewServer makes
	// the pending-call state without a lock, yet the socket readers and the
	// dispatcher share it; this one has its own.
	endpoint := ocppj.NewServer(links, newRequestDispatcher(), ocppj.NewServerState(new(sync.RWMutex)),
		// The profiles ocpp16.NewCentralSystem registers when it builds the
		// endpoint itself.
		core.Profile, localauth.Profile, firmware.Profile, reservation.Profile, remotetrigger.Profile,
		smartcharging.Profile, logging.Profile, security.Profile, extendedtriggermessage.Profile,
		certificates.Profile, securefirmware.Profile)
	cs := ocpp16.NewCentralSystem(endpoint, links)
	t := &transport{
		srv: s, cs: cs, wsrv: links, links: links, sockets: sockets, port: port, path: path,
		done: make(chan struct{}), errorsDone: make(chan struct{}),
		stopServer: cs.Stop, drainTimeout: commandSocketWriteWait + time.Second,
	}

	// The allowlist gate. Returning false makes the library refuse the
	// websocket upgrade, so an unregistered station never reaches a handler.
	cs.SetNewChargingStationValidationHandler(func(id string, r *http.Request) bool {
		if t.stopping.Load() {
			return false
		}
		if s.admitted(id) {
			return true
		}
		s.log.Warn("unbekannte Ladesäule abgewiesen — die Kennung steht nicht in der Freigabeliste",
			"charge_point_id", id)
		// "klopft an": remembered 24 h, reported in the heartbeat - admitted
		// only by a person through the allowlist (klopftan.go).
		remote := ""
		if r != nil {
			remote = r.RemoteAddr
		}
		s.merkeAbgewiesen(id, remote, s.opts.Now())
		return false
	})
	cs.SetNewChargePointHandler(func(cp ocpp16.ChargePointConnection) { s.onConnect(cp.ID()) })
	cs.SetChargePointDisconnectedHandler(func(cp ocpp16.ChargePointConnection) { s.onDisconnect(cp.ID()) })
	cs.SetCoreHandler(&coreHandler{srv: s})
	cs.SetFirmwareManagementHandler(&firmwareHandler{srv: s})
	return t
}

// journalWsServer decorates exactly the two byte-bearing methods. Embedding
// keeps the complete ws.Server API delegated to the upstream implementation.
type journalWsServer struct {
	ws.Server
	journal *Journal
	writeMu sync.Mutex
}

func (s *journalWsServer) SetMessageHandler(handler ws.MessageHandler) {
	s.Server.SetMessageHandler(func(ch ws.Channel, data []byte) error {
		s.journal.RecordWire("station_to_csms", ch.ID(), data)
		return handler(ch, data)
	})
}

func (s *journalWsServer) Write(id string, data []byte) error {
	// The websocket server has a small per-station handoff queue. Serializing every
	// producer here prevents an unbounded stack of blocked writes from defeating
	// the command gateway's deadline reserve.
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	err := s.Server.Write(id, data)
	if err == nil {
		s.journal.RecordWire("csms_to_station", id, data)
	}
	return err
}

// linkWsServer records each station's websocket opening, closing and every
// failed write to it, each BEFORE the library acts on it: ocpp-go fails a call
// still waiting for its answer with an ocpp.Error when the socket closes
// (GenericError) or the write fails (InternalError) - the type a station's own
// CALLERROR has. Only this record tells a station that refused from one that
// was gone (lostSince).
type linkWsServer struct {
	ws.Server
	mu    sync.Mutex
	links map[string]stationLink
}

// stationLink is one station's websocket as this layer last saw it. seq
// counts every opening, closing and failed write, so a reading taken before a
// call shows whether any of them happened while it ran.
type stationLink struct {
	open bool
	seq  uint64
}

func (s *linkWsServer) note(id string, open bool) {
	s.mu.Lock()
	l := s.links[id]
	s.links[id] = stationLink{open: open, seq: l.seq + 1}
	s.mu.Unlock()
}

func (s *linkWsServer) SetNewClientHandler(handler ws.ConnectedHandler) {
	s.Server.SetNewClientHandler(func(ch ws.Channel) {
		s.note(ch.ID(), true)
		handler(ch)
	})
}

func (s *linkWsServer) SetDisconnectedClientHandler(handler func(ws.Channel)) {
	s.Server.SetDisconnectedClientHandler(func(ch ws.Channel) {
		s.note(ch.ID(), false)
		handler(ch)
	})
}

// Write fails only for a socket that is closed or already gone (ws.Server).
func (s *linkWsServer) Write(id string, data []byte) error {
	err := s.Server.Write(id, data)
	if err != nil {
		s.note(id, false)
	}
	return err
}

func (s *linkWsServer) link(id string) stationLink {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.links[id]
}

// lostSince reports whether the station's socket closed, failed a write or was
// replaced after before was read.
func (s *linkWsServer) lostSince(id string, before stationLink) bool {
	now := s.link(id)
	return !now.open || now.seq != before.seq
}

// start launches the server goroutine and returns once the socket accepts a
// TCP connection (or the attempt failed). Readiness is proven by DIALING, not
// by reading the library's address field — that field is written without
// synchronisation, and a health check must not be a data race.
func (t *transport) start(ctx context.Context) error {
	errC := t.wsrv.Errors()
	// The library's error channel is 1-buffered and its writer BLOCKS, so it
	// must be drained for the lifetime of the server or a second error wedges
	// the writer. Stop() closes the channel, which ends this goroutine.
	go func() {
		defer close(t.errorsDone)
		for err := range errC {
			if err != nil {
				t.srv.log.Warn("OCPP-Server meldet einen Fehler", "err", privacySafeProtocolError(err))
				t.srv.noteTransportError(err, time.Now().UTC())
			}
		}
	}()

	// A free port (t.port == 0) is chosen HERE, inside the already-running
	// goroutine and with nothing but the port-send between it and the
	// library's own net.Listen - not earlier, before this goroutine was even
	// scheduled. The library binds synchronously inside Start and only
	// exposes the resolved address through an unsynchronised field
	// (ws.Server.Addr(), a documented data race - see above), so a port
	// still has to be picked up front rather than read back afterward; this
	// is the smallest gap achievable without a listener hand-off the library
	// does not support. Picking it before scheduling the goroutine left a
	// gap wide enough for a concurrent process to win the just-closed port
	// under the full suite's parallel load ("Port belegt?", PR #1807).
	//
	// That gap is now small, not zero: a concurrent process can still win the
	// chosen port in the instant between our close and the library's Listen.
	// This function reports that as an honest error rather than hiding it -
	// Server.Start (Port == 0 only) is the one that retries with a fresh
	// port, so the residual race costs a retry, not a flaky test.
	portC := make(chan int, 1)
	go func() {
		defer close(t.done)
		port := t.port
		if port == 0 {
			p, err := waehleFreienPort()
			if err != nil {
				t.srv.log.Warn("OCPP-Server: kein freier Port gefunden", "err", err)
				portC <- 0
				return
			}
			port = p
			t.port = port
		}
		portC <- port
		// The library takes a gorilla-mux pattern; the trailing segment is the
		// ChargePointId (ws://box:8887/ocpp/<id>).
		t.cs.Start(port, t.path+"/{ws}")
	}()

	port := <-portC
	if port == 0 {
		return errors.New("kein freier Port für den Ladepunkt-Server")
	}

	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	deadline := time.Now().Add(5 * time.Second)
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		conn, err := net.DialTimeout("tcp", addr, 250*time.Millisecond)
		if err == nil {
			_ = conn.Close()
			return nil
		}
		select {
		case <-t.done:
			return fmt.Errorf("der Ladepunkt-Server auf Port %d konnte nicht gestartet werden (Port belegt?)", port)
		default:
		}
		if time.Now().After(deadline) {
			return errors.New("der Ladepunkt-Server ist nicht innerhalb von 5 Sekunden bereit geworden")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (t *transport) stop() {
	// Stop admitting reconnects before draining. The drain waits until the
	// websocket server holds no handshake and no socket whose disconnect handler
	// or reader is still running (stationWsServer.Live): Server.Stop closes the
	// journal next, and a socket that had merely left the server's map could
	// still be about to journal its Disconnected event. A station the allowlist
	// let through just before stopping is refused before it connects, as the
	// close worker below would not find it. StopConnection runs on one bounded
	// worker for all sockets rather than inline, so a dependency that blocks in
	// it cannot defeat the drain deadline, and no poll spawns a goroutine.
	closing := websocket.CloseError{Code: websocket.CloseNormalClosure, Text: "Edge wird beendet"}
	t.stopping.Store(true)
	t.sockets.Refuse(closing)
	t.srv.mu.Lock()
	ids := make([]string, 0, len(t.srv.chargers))
	for id := range t.srv.chargers {
		ids = append(ids, id)
	}
	t.srv.mu.Unlock()
	closeDone := make(chan struct{})
	go func() {
		defer close(closeDone)
		for _, id := range ids {
			if _, ok := t.wsrv.GetChannel(id); !ok {
				continue
			}
			_ = t.wsrv.StopConnection(id, closing)
		}
	}()

	drainTimer := time.NewTimer(t.drainTimeout)
	drainTicker := time.NewTicker(5 * time.Millisecond)
	defer drainTimer.Stop()
	defer drainTicker.Stop()
	drained := false
drain:
	for {
		if t.sockets.Live() == 0 {
			drained = true
			break
		}
		select {
		case <-drainTimer.C:
			break drain
		case <-drainTicker.C:
		}
	}
	if !drained {
		t.srv.log.Warn("OCPP-WebSockets nicht innerhalb der Drain-Frist beendet; synchronisierter Server-Stop übernimmt",
			"timeout", t.drainTimeout)
	}
	t.stopServer()
	joinTimer := time.NewTimer(t.drainTimeout)
	select {
	case <-closeDone:
		joinTimer.Stop()
	case <-joinTimer.C:
		t.srv.log.Warn("OCPP-Close-Worker blieb trotz synchronisiertem Server-Stop blockiert; Prozess-Shutdown läuft weiter",
			"timeout", t.drainTimeout)
	}
	// The error reader journals why a socket failed (noteTransportError) and
	// ends once stopServer closed the error channel; Server.Stop closes the
	// journal next.
	ended := time.After(3 * time.Second)
	for _, done := range []chan struct{}{t.done, t.errorsDone} {
		select {
		case <-done:
		case <-ended:
		}
	}
}

// disconnect kicks a station off (used when its registration is revoked).
func (t *transport) disconnect(id string) {
	_ = t.wsrv.StopConnection(id, websocket.CloseError{
		Code: websocket.CloseNormalClosure,
		Text: "Ladepunkt entfernt",
	})
}

// --- the OCPP 1.6 Core profile, CSMS side ---

type coreHandler struct{ srv *Server }

// The two FirmwareManagement notifications are Station -> CSMS status data.
// They are accepted and journalled by the websocket decorator; the handler
// additionally keeps liveness current. No UpdateFirmware/GetDiagnostics
// command is introduced here.
type firmwareHandler struct{ srv *Server }

func (h *firmwareHandler) OnDiagnosticsStatusNotification(id string,
	_ *firmware.DiagnosticsStatusNotificationRequest) (*firmware.DiagnosticsStatusNotificationConfirmation, error) {
	h.srv.touch(id, h.srv.opts.Now())
	return firmware.NewDiagnosticsStatusNotificationConfirmation(), nil
}

func (h *firmwareHandler) OnFirmwareStatusNotification(id string,
	_ *firmware.FirmwareStatusNotificationRequest) (*firmware.FirmwareStatusNotificationConfirmation, error) {
	h.srv.touch(id, h.srv.opts.Now())
	return firmware.NewFirmwareStatusNotificationConfirmation(), nil
}

// OnBootNotification accepts every registered station: registration IS the
// admission decision, and it already happened at the websocket upgrade.
func (h *coreHandler) OnBootNotification(id string, req *core.BootNotificationRequest) (*core.BootNotificationConfirmation, error) {
	now := h.srv.opts.Now()
	h.srv.onBoot(id, bootInfo{
		Vendor:   req.ChargePointVendor,
		Model:    req.ChargePointModel,
		Firmware: req.FirmwareVersion,
		Serial:   req.ChargePointSerialNumber,
	}, now)
	interval := int(h.srv.opts.HeartbeatInterval / time.Second)
	return core.NewBootNotificationConfirmation(types.NewDateTime(now), interval, core.RegistrationStatusAccepted), nil
}

// OnHeartbeat answers with our clock. Charge points use it to set theirs, so a
// box with a wrong clock produces wrong session timestamps everywhere — the
// box's own time discipline is the whole answer here.
func (h *coreHandler) OnHeartbeat(id string, _ *core.HeartbeatRequest) (*core.HeartbeatConfirmation, error) {
	now := h.srv.opts.Now()
	h.srv.touch(id, now)
	return core.NewHeartbeatConfirmation(types.NewDateTime(now)), nil
}

// OnStatusNotification records a connector (or station) status.
func (h *coreHandler) OnStatusNotification(id string, req *core.StatusNotificationRequest) (*core.StatusNotificationConfirmation, error) {
	h.srv.onStatus(id, req.ConnectorId, string(req.Status), string(req.ErrorCode), h.srv.opts.Now())
	return core.NewStatusNotificationConfirmation(), nil
}

// OnAuthorize uses the same durable local card policy as StartTransaction.
func (h *coreHandler) OnAuthorize(id string, req *core.AuthorizeRequest) (*core.AuthorizeConfirmation, error) {
	h.srv.touch(id, h.srv.opts.Now())
	if !h.srv.authorized(req.IdTag) {
		return core.NewAuthorizationConfirmation(types.NewIdTagInfo(types.AuthorizationStatusInvalid)), nil
	}
	// The same set-up window as StartTransaction: a card held up right after
	// the station's reconnect waits for the set-up instead of being refused.
	h.srv.awaitStartReady(id, 0)
	if why, ok := h.srv.startBlocked(id); ok {
		h.srv.log.Warn("Karte abgelehnt", "charge_point_id", id, "reason", why)
		return core.NewAuthorizationConfirmation(types.NewIdTagInfo(types.AuthorizationStatusInvalid)), nil
	}
	return core.NewAuthorizationConfirmation(types.NewIdTagInfo(types.AuthorizationStatusAccepted)), nil
}

// OnStartTransaction opens a session and hands back its id.
func (h *coreHandler) OnStartTransaction(id string, req *core.StartTransactionRequest) (*core.StartTransactionConfirmation, error) {
	allowed := h.srv.authorized(req.IdTag) // also observes the pseudonym; admission is atomic below
	h.srv.observeStationClock(id, req.Timestamp.Time, h.srv.opts.Now())
	if allowed {
		// A start right after the station's BootNotification waits for the
		// set-up instead of being refused for good (awaitStartReady).
		h.srv.awaitStartReady(id, req.ConnectorId)
	}
	txID := h.srv.onStartTransaction(id, req.ConnectorId, req.IdTag, req.MeterStart, req.Timestamp.Time)
	if txID == 0 {
		if !h.srv.authorized(req.IdTag) || !h.srv.startReady(id) {
			return core.NewStartTransactionConfirmation(types.NewIdTagInfo(types.AuthorizationStatusInvalid), 0), nil
		}
		return nil, errors.New("Ladevorgang konnte nicht eindeutig und dauerhaft angenommen werden")
	}
	return core.NewStartTransactionConfirmation(types.NewIdTagInfo(types.AuthorizationStatusAccepted), txID), nil
}

// OnStopTransaction closes the session and folds in the final meter values.
// The stop time is the station's "now" and anchors its clock (W-09).
func (h *coreHandler) OnStopTransaction(id string, req *core.StopTransactionRequest) (*core.StopTransactionConfirmation, error) {
	now := h.srv.opts.Now()
	var stoppedAt time.Time
	if req.Timestamp != nil {
		stoppedAt = req.Timestamp.Time
	}
	clock := newStationClock(stoppedAt, now)
	h.srv.observeStationClock(id, stoppedAt, now)
	for _, mv := range req.TransactionData {
		samples := mapSamples(mv.SampledValue)
		at := clock.boxTime(dateTime(mv.Timestamp))
		h.srv.emitLiveSampledValues(samples, at, now)
		h.srv.onMeterSample(id, connectorOfTransaction(h.srv, id, req.TransactionId), ParseMeterValues(samples), at, now, &req.TransactionId)
	}
	if err := h.srv.onStopTransaction(id, req.TransactionId, now); err != nil {
		return nil, err
	}
	return core.NewStopTransactionConfirmation(), nil
}

// OnMeterValues folds a sampled reading into the connector it belongs to.
// The newest sample anchors the station's clock (W-09).
func (h *coreHandler) OnMeterValues(id string, req *core.MeterValuesRequest) (*core.MeterValuesConfirmation, error) {
	now := h.srv.opts.Now()
	var newest time.Time
	for _, mv := range req.MeterValue {
		if t := dateTime(mv.Timestamp); t.After(newest) {
			newest = t
		}
	}
	clock := newStationClock(newest, now)
	h.srv.observeStationClock(id, newest, now)
	for _, mv := range req.MeterValue {
		samples := mapSamples(mv.SampledValue)
		at := clock.boxTime(dateTime(mv.Timestamp))
		h.srv.emitLiveSampledValues(samples, at, now)
		r := ParseMeterValues(samples)
		if r.Dropped > 0 {
			h.srv.log.Debug("Messwerte einer Ladesäule teilweise verworfen",
				"charge_point_id", id, "connector", req.ConnectorId, "dropped", r.Dropped)
		}
		h.srv.onMeterSample(id, req.ConnectorId, r, at, now, req.TransactionId)
	}
	return core.NewMeterValuesConfirmation(), nil
}

// dateTime is the time of an optional OCPP timestamp; zero when absent.
func dateTime(t *types.DateTime) time.Time {
	if t == nil {
		return time.Time{}
	}
	return t.Time
}

// OnDataTransfer refuses with UnknownVendorId — deliberately.
//
// ⚠ HERSTELLERNEUTRAL (Konzept §0): DataTransfer is the door through which
// vendor-proprietary logic enters a CSMS. We implement none, so the honest
// answer is "we do not know your vendor id". Accepting silently would let a
// station believe a proprietary exchange succeeded.
func (h *coreHandler) OnDataTransfer(id string, req *core.DataTransferRequest) (*core.DataTransferConfirmation, error) {
	h.srv.touch(id, h.srv.opts.Now())
	h.srv.log.Info("DataTransfer einer Ladesäule abgelehnt (keine herstellerspezifische Erweiterung implementiert)",
		"charge_point_id", id, "vendor_id", req.VendorId)
	return core.NewDataTransferConfirmation(core.DataTransferStatusUnknownVendorId), nil
}

// connectorOfTransaction finds which connector holds txID; 0 when unknown
// (then the reading is dropped rather than attributed to a guess).
func connectorOfTransaction(s *Server, id string, txID int) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.chargers[id]
	if !ok {
		return 0
	}
	for _, con := range c.Connectors {
		if con.Session != nil && con.Session.TransactionID == txID {
			return con.ID
		}
	}
	return 0
}

// mapSamples converts ocpp-go sampled values to the plain shape the parser
// takes. One-to-one, no interpretation — the interpreting lives in meter.go.
func mapSamples(in []types.SampledValue) []SampledReading {
	out := make([]SampledReading, 0, len(in))
	for _, s := range in {
		out = append(out, SampledReading{
			Value:     s.Value,
			Measurand: string(s.Measurand),
			Unit:      string(s.Unit),
			Phase:     string(s.Phase),
			Context:   string(s.Context),
			Format:    string(s.Format),
			Location:  string(s.Location),
		})
	}
	return out
}

func (s *Server) emitSampledValues(samples []SampledReading, now time.Time) {
	if s.opts.OnSampledValues != nil && len(samples) > 0 {
		s.opts.OnSampledValues(samples, now)
	}
}

func (s *Server) emitLiveSampledValues(samples []SampledReading, sampled, received time.Time) {
	if liveMeterTime(sampled, received) {
		s.emitSampledValues(samples, sampled)
	}
}

// --- Smart Charging + configuration, CSMS -> station ---
//
// ocpp-go sends every CSMS-initiated request asynchronously with a callback.
// `await` turns one into a synchronous, context-bounded call, which is what
// the orchestration above wants: every command has an answer, a named refusal
// or a timeout — never an open end.

func await[T any](ctx context.Context, send func(cb func(T, error)) error) (T, error) {
	ctx, cancel := context.WithTimeout(ctx, CallTimeout)
	defer cancel()
	var zero T
	type result struct {
		v   T
		err error
	}
	ch := make(chan result, 1)
	err := send(func(v T, err error) {
		select {
		case ch <- result{v, err}:
		default:
		}
	})
	if err != nil {
		return zero, privacySafeProtocolError(err)
	}
	select {
	case <-ctx.Done():
		return zero, ctx.Err()
	case r := <-ch:
		return r.v, privacySafeProtocolError(r.err)
	}
}

// ocpp-go exposes CallError.errorDescription through error.Error() in addition
// to the raw websocket frame. That free station/vendor prose must not escape
// through commissioning state, command status or logs after the journal has
// already redacted it. Keep the typed code; reduce description presence to the
// same fixed marker used on disk and at the cloud boundary.
func privacySafeProtocolError(err error) error {
	if err == nil {
		return nil
	}
	var protocolErr *ocpp.Error
	if errors.As(err, &protocolErr) {
		return &callError{Code: string(protocolErr.Code), text: fmt.Sprintf("OCPP CallError (%s): %s", protocolErr.Code, redactedErrorDescription)}
	}
	return err
}

// profileStartLead is how far in the past a schedule starts on the wire
// (toOcppProfile). Far beyond any clock skew a station keeps and still synced.
const profileStartLead = time.Minute

// toOcppProfile maps our plain profile onto the library's type. It is the ONLY
// place the wire shape is built.
func toOcppProfile(p ChargingProfile) *types.ChargingProfile {
	period := types.NewChargingSchedulePeriod(0, p.LimitKw)
	// The limit unit is WATTS: our model is kW and the station's is W.
	period.Limit = p.LimitKw * 1000
	schedule := types.NewChargingSchedule(types.ChargingRateUnitWatts, period)
	if p.RateUnit == "A" {
		period.Limit = p.LimitA
		period.NumberPhases = &p.NumberPhases
		schedule = types.NewChargingSchedule(types.ChargingRateUnitAmperes, period)
	}
	// ⚠ On the wire the schedule starts profileStartLead in the PAST and runs
	// that much longer, so it ends exactly where p says. A station whose clock
	// lags ours by a fraction of a second would otherwise see every refresh
	// begin in ITS future and fall back to its default profile for that
	// moment - for a go-e three phases, which starts its phase-switch
	// procedure. Suspected at the Edge-Light-Pilot (05.10.2026: the go-e
	// reported „PhaseSwitch" every 20 s to 3 min while the box commanded one
	// phase throughout, clocks within ±0.5 s).
	schedule.StartSchedule = types.NewDateTime(p.StartsAt.Add(-profileStartLead))
	if p.Duration > 0 {
		d := int((p.Duration + profileStartLead) / time.Second)
		schedule.Duration = &d
	}
	out := types.NewChargingProfile(p.ID, p.StackLevel,
		types.ChargingProfilePurposeType(p.Purpose), types.ChargingProfileKindAbsolute, schedule)
	if p.TransactionID > 0 {
		out.TransactionId = p.TransactionID
	}
	return out
}

func (t *transport) setChargingProfile(ctx context.Context, id string, connectorID int, p ChargingProfile) (string, error) {
	conf, err := await(ctx, func(cb func(*smartcharging.SetChargingProfileConfirmation, error)) error {
		return t.cs.SetChargingProfile(id, cb, connectorID, toOcppProfile(p))
	})
	if err != nil {
		return "", err
	}
	if conf == nil {
		return "", errors.New("leere Antwort auf SetChargingProfile")
	}
	return string(conf.Status), nil
}

func (t *transport) clearChargingProfile(ctx context.Context, id string, profileID int) (string, error) {
	conf, err := await(ctx, func(cb func(*smartcharging.ClearChargingProfileConfirmation, error)) error {
		return t.cs.ClearChargingProfile(id, cb, func(r *smartcharging.ClearChargingProfileRequest) {
			r.Id = &profileID
		})
	})
	if err != nil {
		return "", err
	}
	if conf == nil {
		return "", errors.New("leere Antwort auf ClearChargingProfile")
	}
	return string(conf.Status), nil
}

func (t *transport) clearProfilePurpose(ctx context.Context, id, purpose string) error {
	conf, err := await(ctx, func(cb func(*smartcharging.ClearChargingProfileConfirmation, error)) error {
		return t.cs.ClearChargingProfile(id, cb, func(r *smartcharging.ClearChargingProfileRequest) {
			r.ChargingProfilePurpose = types.ChargingProfilePurposeType(purpose)
		})
	})
	if err != nil {
		return err
	}
	if conf == nil || (conf.Status != smartcharging.ClearChargingProfileStatusAccepted && conf.Status != smartcharging.ClearChargingProfileStatusUnknown) {
		return errors.New("Profilbestand konnte nicht bereinigt werden")
	}
	return nil
}

func (t *transport) getCompositeSchedule(ctx context.Context, id string, connectorID int, d time.Duration) (CompositeSchedule, error) {
	p, prepErr := t.srv.stationProfile(id, connectorID, ChargingProfile{})
	if prepErr != nil {
		return CompositeSchedule{}, prepErr
	}
	conf, err := await(ctx, func(cb func(*smartcharging.GetCompositeScheduleConfirmation, error)) error {
		return t.cs.GetCompositeSchedule(id, cb, connectorID, int(d/time.Second),
			func(r *smartcharging.GetCompositeScheduleRequest) {
				r.ChargingRateUnit = types.ChargingRateUnitWatts
				if p.RateUnit == "A" {
					r.ChargingRateUnit = types.ChargingRateUnitAmperes
				}
			})
	})
	if err != nil {
		return CompositeSchedule{}, err
	}
	if conf == nil {
		return CompositeSchedule{}, errors.New("leere Antwort auf GetCompositeSchedule")
	}
	out := CompositeSchedule{
		Accepted:  conf.Status == smartcharging.GetCompositeScheduleStatusAccepted,
		Connector: connectorID,
	}
	if conf.ScheduleStart != nil {
		out.StartsAt = conf.ScheduleStart.Time
	}
	// The FIRST period is what applies now; a station may report a whole
	// staircase, and reading a later step as "the current limit" would be a
	// claim about the future.
	if sch := conf.ChargingSchedule; sch != nil && len(sch.ChargingSchedulePeriod) > 0 {
		limit := sch.ChargingSchedulePeriod[0].Limit
		switch sch.ChargingRateUnit {
		case types.ChargingRateUnitWatts:
			kw := limit / 1000
			out.LimitKw = &kw
		case types.ChargingRateUnitAmperes:
			wiring, known := t.srv.ControlPolicy().Wiring(id, connectorID)
			phases := 3
			if n := sch.ChargingSchedulePeriod[0].NumberPhases; n != nil {
				phases = *n
			}
			// One phase is a real answer only where the operator allowed the
			// switch; anywhere else it stays the mismatch it always was.
			if known && (phases == len(wiring.Phases) || (wiring.PhaseSwitching && phases == 1)) && limit >= 0 {
				kw := limit * wiring.VoltageV * float64(phases) / 1000
				out.LimitKw = &kw
			}
		default:
			// An answer in amperes cannot be converted without voltage and
			// phase count - see Capabilities.Usable. Reporting it as kW would
			// be exactly the guess this feature refuses to make, so the
			// readback stays honestly unknown.
		}
	}
	return out, nil
}

func (t *transport) getConfiguration(ctx context.Context, id string, keys []string) (map[string]string, []string, error) {
	conf, err := await(ctx, func(cb func(*core.GetConfigurationConfirmation, error)) error {
		return t.cs.GetConfiguration(id, cb, keys)
	})
	if err != nil {
		return nil, nil, err
	}
	if conf == nil {
		return nil, nil, errors.New("leere Antwort auf GetConfiguration")
	}
	values := map[string]string{}
	for _, kv := range conf.ConfigurationKey {
		if kv.Value != nil {
			values[kv.Key] = *kv.Value
		} else {
			values[kv.Key] = ""
		}
	}
	return values, conf.UnknownKey, nil
}

// triggerHeartbeat asks the station for a Heartbeat; its answer carries the
// box clock, which the station sets its own clock by (W-09).
func (t *transport) triggerHeartbeat(ctx context.Context, id string) (string, error) {
	conf, err := await(ctx, func(cb func(*remotetrigger.TriggerMessageConfirmation, error)) error {
		return t.cs.TriggerMessage(id, cb, remotetrigger.MessageTrigger(core.HeartbeatFeatureName))
	})
	if err != nil {
		return "", err
	}
	if conf == nil {
		return "", errors.New("leere Antwort auf TriggerMessage")
	}
	return string(conf.Status), nil
}

func (t *transport) changeConfiguration(ctx context.Context, id, key, value string) (string, error) {
	conf, err := await(ctx, func(cb func(*core.ChangeConfigurationConfirmation, error)) error {
		return t.cs.ChangeConfiguration(id, cb, key, value)
	})
	if err != nil {
		return "", err
	}
	if conf == nil {
		return "", errors.New("leere Antwort auf ChangeConfiguration")
	}
	if conf.Status != core.ConfigurationStatusAccepted && conf.Status != core.ConfigurationStatusRebootRequired {
		return string(conf.Status), fmt.Errorf("die Ladesäule hat die Einstellung %s abgelehnt (%s)", key, conf.Status)
	}
	return string(conf.Status), nil
}

// callError is a station's CALLERROR with its typed code kept and its free
// text redacted (privacySafeProtocolError).
type callError struct {
	Code string
	text string
}

func (e *callError) Error() string { return e.text }

// isNotImplemented reports a station that answered the request with the
// OCPP error NotImplemented (or NotSupported): it does not know the action.
func isNotImplemented(err error) bool {
	var ce *callError
	return errors.As(err, &ce) && (ce.Code == "NotImplemented" || ce.Code == "NotSupported")
}
