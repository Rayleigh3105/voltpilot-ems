package csms

import (
	"fmt"
	"sync"
	"time"

	"github.com/lorenzodonini/ocpp-go/ocpp"
	"github.com/lorenzodonini/ocpp-go/ocppj"
	"github.com/lorenzodonini/ocpp-go/ws"
)

// ocppRequestTimeout ends a call its station leaves unanswered, so that the
// station's next call can go out. 30 s is the default of ocpp-go's own
// dispatcher, which the box used before. A variable only so a test can
// compress it.
var ocppRequestTimeout = 30 * time.Second

// requestDispatcher sends the box's calls to its stations, at most one call
// per station at a time: the next one goes out after the answer, the timeout
// or a failed write of the one before.
//
// It replaces ocpp-go's DefaultServerDispatcher (pinned
// v0.19.1-0.20250301194846; upstream master has the same loop). That one
// learned of a station's drop later, on its own goroutine, and kept each
// station's timeout by station id. When the station's new socket came first,
// the new socket's queue inherited the old socket's running timeout, and
// every call to the returned station waited until that timeout ran out and
// one more call came. Here a station's queue and its timeout belong to one
// socket (stationCalls): DeleteClient ends both at once, and a timer acts
// only on the socket it was started for.
type requestDispatcher struct {
	mu       sync.Mutex
	network  ws.Server
	state    ocppj.ServerState
	timeout  time.Duration
	onCancel ocppj.CanceledRequestHandler
	running  bool
	stations map[string]*stationCalls
	// ready and expired are the writer goroutine's work, in arrival order. An
	// expiry is handled there too, so that a call's cancel callback has run
	// before the station's next call is written: ocpp-go's central system
	// hands answers to callbacks in send order, per station, not by call id.
	ready   []*stationCalls
	expired []expiry
	wake    chan struct{}
	stop    chan struct{}
}

// stationCalls is one socket's queue. calls[0] is in flight while inFlight is
// set: being written, or written and waiting for its answer.
type stationCalls struct {
	id       string
	calls    []ocppj.RequestBundle
	inFlight bool
	queued   bool
	timer    *time.Timer
}

type expiry struct {
	station *stationCalls
	callID  string
}

func newRequestDispatcher() *requestDispatcher {
	return &requestDispatcher{timeout: ocppRequestTimeout}
}

func (d *requestDispatcher) Start() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.running {
		return
	}
	d.running = true
	d.stations = map[string]*stationCalls{}
	d.ready, d.expired = nil, nil
	d.wake = make(chan struct{}, 1)
	d.stop = make(chan struct{})
	go d.writer(d.wake, d.stop)
}

func (d *requestDispatcher) IsRunning() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.running
}

func (d *requestDispatcher) Stop() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.running {
		return
	}
	d.running = false
	close(d.stop)
	for _, st := range d.stations {
		st.stopTimer()
	}
	d.stations, d.ready, d.expired = nil, nil, nil
}

func (d *requestDispatcher) SetTimeout(timeout time.Duration) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.timeout = timeout
}

func (d *requestDispatcher) SetOnRequestCanceled(cb ocppj.CanceledRequestHandler) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.onCancel = cb
}

func (d *requestDispatcher) SetNetworkServer(server ws.Server) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.network = server
}

func (d *requestDispatcher) SetPendingRequestState(state ocppj.ServerState) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.state = state
}

func (d *requestDispatcher) CreateClient(clientID string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.running {
		return
	}
	// The websocket server admits a station's new socket only after it removed
	// the old one, so a queue still here belongs to a socket that is gone.
	if old, ok := d.stations[clientID]; ok {
		old.stopTimer()
	}
	d.stations[clientID] = &stationCalls{id: clientID}
}

// DeleteClient drops the socket's queue without cancel callbacks, as ocpp-go's
// own dispatcher does: the central system fails every call still waiting for
// that station itself when the socket closes.
func (d *requestDispatcher) DeleteClient(clientID string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if st, ok := d.stations[clientID]; ok {
		st.stopTimer()
		delete(d.stations, clientID)
	}
}

func (d *requestDispatcher) SendRequest(clientID string, req ocppj.RequestBundle) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	st, ok := d.stations[clientID]
	if !ok {
		return fmt.Errorf("cannot send request %s, no client %s exists", req.Call.UniqueId, clientID)
	}
	st.calls = append(st.calls, req)
	d.readyLocked(st)
	return nil
}

func (d *requestDispatcher) CompleteRequest(clientID string, requestID string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if st, ok := d.stations[clientID]; ok && d.inFlightLocked(st, requestID) {
		d.finishLocked(st)
	}
}

func (d *requestDispatcher) writer(wake <-chan struct{}, stop chan struct{}) {
	for {
		select {
		case <-stop:
			return
		case <-wake:
		}
		for d.next(stop) {
		}
	}
}

// next does one piece of the writer's work and reports whether there may be
// more.
func (d *requestDispatcher) next(stop chan struct{}) bool {
	d.mu.Lock()
	if !d.running || d.stop != stop {
		d.mu.Unlock()
		return false
	}
	if len(d.expired) > 0 {
		e := d.expired[0]
		d.expired = d.expired[1:]
		if !d.inFlightLocked(e.station, e.callID) {
			d.mu.Unlock()
			return true
		}
		call := e.station.calls[0]
		d.finishLocked(e.station)
		cancel := d.onCancel
		d.mu.Unlock()
		if cancel != nil {
			cancel(e.station.id, e.callID, call.Call.Payload, ocpp.NewError(ocppj.GenericError, "Request timed out", e.callID))
		}
		return true
	}
	if len(d.ready) == 0 {
		d.mu.Unlock()
		return false
	}
	st := d.ready[0]
	d.ready = d.ready[1:]
	st.queued = false
	if d.stations[st.id] != st || st.inFlight || len(st.calls) == 0 {
		d.mu.Unlock()
		return true
	}
	st.inFlight = true
	call := st.calls[0]
	callID := call.Call.UniqueId
	// Pending before the write: the answer can arrive before Write returns.
	d.state.AddPendingRequest(st.id, callID, call.Call.Payload)
	network := d.network
	d.mu.Unlock()

	err := network.Write(st.id, call.Data)

	d.mu.Lock()
	if !d.running || d.stop != stop || !d.inFlightLocked(st, callID) {
		d.mu.Unlock()
		return true
	}
	if err != nil {
		d.finishLocked(st)
		cancel := d.onCancel
		d.mu.Unlock()
		if cancel != nil {
			cancel(st.id, callID, call.Call.Payload, ocpp.NewError(ocppj.InternalError, err.Error(), callID))
		}
		return true
	}
	if d.timeout > 0 {
		st.timer = time.AfterFunc(d.timeout, func() { d.expire(st, callID) })
	}
	d.mu.Unlock()
	return true
}

func (d *requestDispatcher) expire(st *stationCalls, callID string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.running && d.inFlightLocked(st, callID) {
		d.expired = append(d.expired, expiry{station: st, callID: callID})
		d.signalLocked()
	}
}

// inFlightLocked reports whether callID is the call in flight on st and st is
// still its station's current socket.
func (d *requestDispatcher) inFlightLocked(st *stationCalls, callID string) bool {
	return d.stations[st.id] == st && st.inFlight && len(st.calls) > 0 && st.calls[0].Call.UniqueId == callID
}

// finishLocked ends the call in flight on st and readies its next one.
func (d *requestDispatcher) finishLocked(st *stationCalls) {
	st.stopTimer()
	d.state.DeletePendingRequest(st.id, st.calls[0].Call.UniqueId)
	st.calls[0] = ocppj.RequestBundle{}
	st.calls = st.calls[1:]
	st.inFlight = false
	d.readyLocked(st)
}

func (d *requestDispatcher) readyLocked(st *stationCalls) {
	if st.inFlight || st.queued || len(st.calls) == 0 {
		return
	}
	st.queued = true
	d.ready = append(d.ready, st)
	d.signalLocked()
}

func (d *requestDispatcher) signalLocked() {
	select {
	case d.wake <- struct{}{}:
	default:
	}
}

func (st *stationCalls) stopTimer() {
	if st.timer != nil {
		st.timer.Stop()
		st.timer = nil
	}
}
