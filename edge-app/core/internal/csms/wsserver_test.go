package csms

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func dialRawSocket(t *testing.T, s *Server, id string) *websocket.Conn {
	t.Helper()
	snap := s.Snapshot()
	conn, _, err := (&websocket.Dialer{Subprotocols: []string{"ocpp1.6"}}).Dial(
		fmt.Sprintf("ws://127.0.0.1:%d%s/%s", snap.Port, snap.URLPath, id), nil)
	if err != nil {
		t.Fatalf("dial %s: %v", id, err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	// The reader answers the box's pings with pongs (gorilla's default).
	go func() {
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if c, _ := s.Snapshot().ChargerByID(id); c.Connected {
			return conn
		}
		if time.Now().After(end) {
			t.Fatalf("%s never showed as connected", id)
		}
	}
}

// Server.Stop closes the journal right after its drain. The drain used to end
// once ocpp-go dropped the socket from its map, which happens before the
// disconnect handler runs, so on a loaded box the last Disconnected event
// could arrive at a closed journal (TestTheJournalSaysWhySocketsEnded failed 1
// in 260 runs that way). Here the clock read that opens onDisconnect stalls,
// as a descheduled goroutine would; the event must still be journaled.
func TestStopWaitsForTheDisconnectBeforeTheJournalCloses(t *testing.T) {
	var stall atomic.Bool
	s, err := New(Options{Enabled: true, DataDir: t.TempDir(), Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Now: func() time.Time {
			if stall.Load() {
				time.Sleep(200 * time.Millisecond)
			}
			return time.Now()
		}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Add(AddRequest{ID: "BOXSTOP"}); err != nil {
		t.Fatal(err)
	}
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Stop)
	dialRawSocket(t, s, "BOXSTOP")

	stall.Store(true)
	s.Stop()

	var reasons []string
	for {
		raw, token, ok := s.journal.Next()
		if !ok {
			break
		}
		var e struct {
			ChargePointID string `json:"charge_point_id"`
			Action        string
			Payload       struct {
				Reason string `json:"reason"`
			}
		}
		if err := json.Unmarshal(raw, &e); err != nil {
			t.Fatal(err)
		}
		if e.ChargePointID == "BOXSTOP" && e.Action == "Disconnected" {
			reasons = append(reasons, e.Payload.Reason)
		}
		_ = s.journal.Ack(token)
	}
	if len(reasons) != 1 || reasons[0] != CloseBoxClosed {
		t.Fatalf("Disconnected events of BOXSTOP after Stop: %v, want one with %q", reasons, CloseBoxClosed)
	}
}

// A station's ping or pong can arrive in the very instant the box closes its
// socket: at shutdown, or when a station is removed. ocpp-go's websocket
// handled both frames on the socket's reader without a lock against the
// teardown (a -race run of TestTheJournalSaysWhySocketsEnded caught onPong),
// and a ping that came in after the teardown panicked the box with "send on
// closed channel". Stations here send pings and pongs without pause while the
// box removes half of them and then shuts down.
func TestPingsAndPongsWhileTheBoxClosesTheSocket(t *testing.T) {
	period, wait := socketPingPeriod, socketPongWait
	socketPingPeriod, socketPongWait = 5*time.Millisecond, 2*time.Second
	t.Cleanup(func() { socketPingPeriod, socketPongWait = period, wait })

	s, err := New(Options{Enabled: true, DataDir: t.TempDir(), Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	const stations = 8
	ids := make([]string, stations)
	for i := range ids {
		ids[i] = fmt.Sprintf("PINGER%d", i)
		if _, err := s.Add(AddRequest{ID: ids[i]}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Stop)

	var senders sync.WaitGroup
	for _, id := range ids {
		conn := dialRawSocket(t, s, id)
		senders.Add(1)
		go func() {
			defer senders.Done()
			for {
				deadline := time.Now().Add(time.Second)
				if conn.WriteControl(websocket.PingMessage, []byte("p"), deadline) != nil ||
					conn.WriteControl(websocket.PongMessage, []byte("q"), deadline) != nil {
					return
				}
			}
		}()
	}
	time.Sleep(50 * time.Millisecond)
	for _, id := range ids[:stations/2] {
		if err := s.Remove(id); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(50 * time.Millisecond)
	s.Stop()

	done := make(chan struct{})
	go func() { senders.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("a station could still write to a socket the box had closed")
	}
}
