package csms

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// S7 of the OCPP audit: the go-e reconnected about 13 times a day and the
// journal only said "Disconnected". Each way a socket can end now says which
// it was.
func TestTheJournalSaysWhySocketsEnded(t *testing.T) {
	period, wait := socketPingPeriod, socketPongWait
	socketPingPeriod, socketPongWait = 100*time.Millisecond, 600*time.Millisecond
	t.Cleanup(func() { socketPingPeriod, socketPongWait = period, wait })

	s, err := New(Options{Enabled: true, DataDir: t.TempDir(), Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"MUTE", "LEAVES", "BOXSTOP", "TWICE"} {
		if _, err := s.Add(AddRequest{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Stop)

	dial := func(id string) *websocket.Conn {
		snap := s.Snapshot()
		d := websocket.Dialer{Subprotocols: []string{"ocpp1.6"}}
		conn, _, err := d.Dial(fmt.Sprintf("ws://127.0.0.1:%d%s/%s", snap.Port, snap.URLPath, id), nil)
		if err != nil {
			t.Fatalf("dial %s: %v", id, err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		go func() {
			for {
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
			}
		}()
		return conn
	}
	connected := func(id string) {
		for end := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
			if c, _ := s.Snapshot().ChargerByID(id); c.Connected {
				return
			}
			if time.Now().After(end) {
				t.Fatalf("%s never showed as connected", id)
			}
		}
	}

	// 1. A stack that answers no ping is found dead after the read wait.
	mute := dial("MUTE")
	mute.SetPingHandler(func(string) error { return nil })
	// 2. A station that closes by itself.
	leaves := dial("LEAVES")
	connected("LEAVES")
	_ = leaves.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, "bye"), time.Now().Add(time.Second))
	_ = leaves.Close()
	// 3. The box itself shuts down with the socket standing.
	dial("BOXSTOP")
	connected("BOXSTOP")
	// 4. A second socket of the same ID while the first stands.
	dial("TWICE")
	connected("TWICE")
	snap := s.Snapshot()
	second, _, _ := (&websocket.Dialer{Subprotocols: []string{"ocpp1.6"}}).Dial(
		fmt.Sprintf("ws://127.0.0.1:%d%s/TWICE", snap.Port, snap.URLPath), nil)
	if second != nil {
		_, _, _ = second.ReadMessage()
		_ = second.Close()
	}

	type connEvent struct {
		Action  string
		Payload struct {
			Reason           string `json:"reason"`
			Detail           string `json:"detail"`
			SilentSeconds    int    `json:"silent_seconds"`
			ConnectedSeconds int    `json:"connected_seconds"`
		}
	}
	got := map[string]connEvent{}
	deadline := time.Now().Add(10 * time.Second)
	stopped := false
	for time.Now().Before(deadline) {
		if _, done := got["BOXSTOP/Disconnected"]; done {
			break
		}
		_, muteGone := got["MUTE/Disconnected"]
		_, leavesGone := got["LEAVES/Disconnected"]
		_, refused := got["TWICE/ConnectionRefused"]
		if muteGone && leavesGone && refused && !stopped {
			stopped = true
			s.Stop()
		}
		raw, token, ok := s.journal.Next()
		if !ok {
			time.Sleep(20 * time.Millisecond)
			continue
		}
		var e struct {
			connEvent
			ChargePointID string `json:"charge_point_id"`
			MessageType   string `json:"message_type"`
		}
		if err := json.Unmarshal(raw, &e); err != nil {
			t.Fatal(err)
		}
		if e.MessageType == "Event" && (e.Action == "Disconnected" || e.Action == "ConnectionRefused") {
			got[e.ChargePointID+"/"+e.Action] = e.connEvent
		}
		_ = s.journal.Ack(token)
	}
	want := map[string]string{"MUTE/Disconnected": CloseTimeout, "LEAVES/Disconnected": ClosePeerClosed,
		"BOXSTOP/Disconnected": CloseBoxClosed, "TWICE/ConnectionRefused": CloseDuplicate}
	for id, reason := range want {
		e, ok := got[id]
		if !ok {
			t.Fatalf("%s: no connection event with a reason in the journal: %+v", id, got)
		}
		if e.Payload.Reason != reason || e.Payload.Detail == "" {
			t.Fatalf("%s: reason %q (%q), want %q", id, e.Payload.Reason, e.Payload.Detail, reason)
		}
	}
}
