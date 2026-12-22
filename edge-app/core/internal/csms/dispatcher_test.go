package csms

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/lorenzodonini/ocpp-go/ocpp"
	ocpp16 "github.com/lorenzodonini/ocpp-go/ocpp1.6"
	"github.com/lorenzodonini/ocpp-go/ocpp1.6/core"
	"github.com/lorenzodonini/ocpp-go/ocppj"
)

// TestAStationBackBeforeTheDispatcherSawItsDropGetsItsCalls is the defect a
// very fast reconnect showed: a station that returns while the box's request
// dispatcher is still busy with another station must get the calls sent to it.
// ocpp-go's own dispatcher handled a drop later, on its own goroutine; when
// the station's new socket came first, it kept the old socket's unanswered
// call open and held every call to the returned station until that call's
// 30-s timeout ran out and one more call came.
//
// The dispatcher is kept busy by holding its write of a call to a second
// station while A, with a call it never answered, drops and returns.
func TestAStationBackBeforeTheDispatcherSawItsDropGetsItsCalls(t *testing.T) {
	s, endpoint := dispatcherServer(t, "A", "X")
	cs := s.transport.cs

	received := make(chan string, 1)
	answer := make(chan struct{})
	first := &replyingStation{hold: func(key string) {
		received <- key
		<-answer
	}}
	stopFirst := dialStation(t, s, endpoint, "A", first)
	t.Cleanup(sync.OnceFunc(func() { close(answer) }))
	dialStation(t, s, endpoint, "X", &replyingStation{})

	if err := cs.ChangeConfiguration("A", func(*core.ChangeConfigurationConfirmation, error) {},
		"MeterValueSampleInterval", "60"); err != nil {
		t.Fatalf("call to A: %v", err)
	}
	select {
	case <-received:
	case <-time.After(10 * time.Second):
		t.Fatal("A never received its first call")
	}

	writes := &s.transport.links.Server.(*journalWsServer).writeMu
	writes.Lock()
	held := true
	defer func() {
		if held {
			writes.Unlock()
		}
	}()
	// Queued before A drops, so the dispatcher is busy with X's call when A's
	// drop and return reach it.
	if err := cs.ChangeConfiguration("X", func(*core.ChangeConfigurationConfirmation, error) {},
		"HeartbeatInterval", "50"); err != nil {
		t.Fatalf("call to X: %v", err)
	}
	// The ocpp-go client's Stop waits for the handler that holds A's answer.
	go stopFirst()
	awaitConnected(t, s, "A", false)
	back := &replyingStation{}
	dialStation(t, s, endpoint, "A", back)
	writes.Unlock()
	held = false

	type result struct {
		status core.ConfigurationStatus
		err    error
	}
	answered := make(chan result, 1)
	if err := cs.ChangeConfiguration("A", func(c *core.ChangeConfigurationConfirmation, err error) {
		r := result{err: err}
		if c != nil {
			r.status = c.Status
		}
		answered <- r
	}, "MeterValuesSampledData", "Energy.Active.Import.Register"); err != nil {
		t.Fatalf("call to the returned A: %v", err)
	}
	// Well inside the old call's 30-s timeout, which released the held calls.
	select {
	case r := <-answered:
		if r.err != nil || r.status != core.ConfigurationStatusAccepted {
			t.Fatalf("the returned A answered %q, %v; want Accepted", r.status, r.err)
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("no answer from the returned A within 10 s; it received %v", back.received())
	}
	if got, want := back.received(), []string{"MeterValuesSampledData=Energy.Active.Import.Register"}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("the returned A received %v, want %v", got, want)
	}
}

// TestACallTheStationIgnoresEndsAtTheRequestTimeoutAndTheNextGoesOut keeps
// what the box had from ocpp-go's dispatcher, which requestDispatcher
// re-implements: a station that stays connected but ignores a call gets its
// next call once the request timeout ended the ignored one, and the ignored
// call's caller learns of the timeout.
func TestACallTheStationIgnoresEndsAtTheRequestTimeoutAndTheNextGoesOut(t *testing.T) {
	timeout := ocppRequestTimeout
	ocppRequestTimeout = 300 * time.Millisecond
	t.Cleanup(func() { ocppRequestTimeout = timeout })
	s, endpoint := dispatcherServer(t, "A")
	cs := s.transport.cs

	ignoredEnded := make(chan error, 1)
	// The ocpp-go client handles one call at a time, so the station answers
	// the next call only after it let go of the ignored one.
	station := &replyingStation{hold: func(key string) {
		if key == "MeterValueSampleInterval" {
			<-ignoredEnded
		}
	}}
	dialStation(t, s, endpoint, "A", station)

	type result struct {
		status core.ConfigurationStatus
		err    error
	}
	results := make(chan result, 1)
	if err := cs.ChangeConfiguration("A", func(c *core.ChangeConfigurationConfirmation, err error) {
		r := result{err: err}
		if c != nil {
			r.status = c.Status
		}
		results <- r
		ignoredEnded <- err
	}, "MeterValueSampleInterval", "60"); err != nil {
		t.Fatalf("first call: %v", err)
	}
	answered := make(chan result, 1)
	if err := cs.ChangeConfiguration("A", func(c *core.ChangeConfigurationConfirmation, err error) {
		r := result{err: err}
		if c != nil {
			r.status = c.Status
		}
		answered <- r
	}, "MeterValuesSampledData", "Energy.Active.Import.Register"); err != nil {
		t.Fatalf("second call: %v", err)
	}

	select {
	case r := <-results:
		var oe *ocpp.Error
		if !errors.As(r.err, &oe) || oe.Code != ocppj.GenericError || oe.Description != "Request timed out" {
			t.Fatalf("the ignored call ended with %q, %v; want the request timeout", r.status, r.err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the ignored call never ended")
	}
	select {
	case r := <-answered:
		if r.err != nil || r.status != core.ConfigurationStatusAccepted {
			t.Fatalf("the next call got %q, %v; want the station's Accepted", r.status, r.err)
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("the next call was never answered; the station received %v", station.received())
	}
}

// replyingStation accepts every ChangeConfiguration and records it; hold, when
// set, runs first and may keep the answer back. These tests send no other
// call, so the embedded handler stays nil.
type replyingStation struct {
	core.ChargePointHandler
	hold func(key string)

	mu      sync.Mutex
	changes []string
}

func (r *replyingStation) OnChangeConfiguration(req *core.ChangeConfigurationRequest) (*core.ChangeConfigurationConfirmation, error) {
	if r.hold != nil {
		r.hold(req.Key)
	}
	r.mu.Lock()
	r.changes = append(r.changes, req.Key+"="+req.Value)
	r.mu.Unlock()
	return core.NewChangeConfigurationConfirmation(core.ConfigurationStatusAccepted), nil
}

func (r *replyingStation) received() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.changes...)
}

func dispatcherServer(t *testing.T, ids ...string) (*Server, string) {
	t.Helper()
	s, err := New(Options{Enabled: true, DataDir: t.TempDir(), Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		if _, err := s.Add(AddRequest{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Stop)
	snap := s.Snapshot()
	return s, fmt.Sprintf("ws://127.0.0.1:%d%s", snap.Port, snap.URLPath)
}

// dialStation connects an ocpp-go charge point and returns once the box shows
// it connected. The library panics on a second Stop, so the one returned stop
// serves both the test and its cleanup.
func dialStation(t *testing.T, s *Server, endpoint, id string, handler core.ChargePointHandler) func() {
	t.Helper()
	cp := ocpp16.NewChargePoint(id, nil, nil)
	cp.SetCoreHandler(handler)
	if err := cp.Start(endpoint); err != nil {
		t.Fatalf("station %s could not connect: %v", id, err)
	}
	stop := sync.OnceFunc(cp.Stop)
	t.Cleanup(stop)
	awaitConnected(t, s, id, true)
	return stop
}

// awaitConnected waits on the box's change signal, which every connect and
// disconnect raises, until the station shows the wanted state.
func awaitConnected(t *testing.T, s *Server, id string, want bool) {
	t.Helper()
	deadline := time.After(10 * time.Second)
	for {
		if c, ok := s.Snapshot().ChargerByID(id); ok && c.Connected == want {
			return
		}
		select {
		case <-s.Changed():
		case <-deadline:
			t.Fatalf("station %s never showed connected=%v", id, want)
		}
	}
}
