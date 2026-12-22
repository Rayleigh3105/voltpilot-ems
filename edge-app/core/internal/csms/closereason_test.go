package csms

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"strings"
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
	for _, id := range []string{"MUTE", "LEAVES", "BOXSTOP", "TWICE", "CODE"} {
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
	// 5. A close frame with an unusual code and the station's own text: only
	// the number may reach the journal.
	code := dial("CODE")
	connected("CODE")
	_ = code.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4000, "station-prose-must-not-leak"), time.Now().Add(time.Second))
	_ = code.Close()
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
		_, coded := got["CODE/ConnectionError"]
		if muteGone && leavesGone && refused && coded && !stopped {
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
		if e.MessageType == "Event" && (e.Action == "Disconnected" || e.Action == "ConnectionRefused" || e.Action == "ConnectionError") {
			got[e.ChargePointID+"/"+e.Action] = e.connEvent
		}
		_ = s.journal.Ack(token)
	}
	want := map[string]string{"MUTE/Disconnected": CloseTimeout, "LEAVES/Disconnected": ClosePeerClosed,
		"BOXSTOP/Disconnected": CloseBoxClosed, "TWICE/ConnectionRefused": CloseDuplicate, "CODE/ConnectionError": ClosePeerCode}
	for id, reason := range want {
		e, ok := got[id]
		if !ok {
			t.Fatalf("%s: no connection event with a reason in the journal: %+v", id, got)
		}
		if e.Payload.Reason != reason || e.Payload.Detail == "" {
			t.Fatalf("%s: reason %q (%q), want %q", id, e.Payload.Reason, e.Payload.Detail, reason)
		}
	}
	if d := got["CODE/ConnectionError"].Payload.Detail; !strings.Contains(d, "4000") || strings.Contains(d, "prose") {
		t.Fatalf("the close code must be named and the station's text left out: %q", d)
	}
}

// The bounds of the stack claim (S3): each of these must take the stack again.
func TestTheStackClaimEndsWhereTheBoundsSay(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	boot2 := t0.Add(time.Hour)
	claim := func() *Server {
		s := &Server{stackOwned: map[string]stackOwnership{}}
		s.stackOwned["A"] = stackOwnership{bootedAt: t0, takenAt: t0, identity: "go-e|V4|59.4|1", authSig: "k"}
		return s
	}
	cases := []struct {
		name      string
		gone      time.Time // socket dropped at
		connected time.Time // reconnected at
		identity  string
		now       time.Time
		want      bool
	}{
		{"short blip keeps it", boot2.Add(-30 * time.Second), boot2, "go-e|V4|59.4|1", boot2, true},
		{"a gap over 10 minutes takes it again", boot2.Add(-11 * time.Minute), boot2, "go-e|V4|59.4|1", boot2, false},
		{"a boot on a live socket takes it again", time.Time{}, boot2, "go-e|V4|59.4|1", boot2, false},
		{"new firmware takes it again", boot2.Add(-30 * time.Second), boot2, "go-e|V4|59.5|1", boot2, false},
		{"a takeover older than a day is taken again", t0.Add(25*time.Hour - 30*time.Second), t0.Add(25 * time.Hour), "go-e|V4|59.4|1", t0.Add(25 * time.Hour), false},
	}
	for _, c := range cases {
		s := claim()
		o := s.stackOwned["A"]
		o.goneAt = c.gone
		s.stackOwned["A"] = o
		got, _ := s.stackStillOurs("A", boot2, c.connected, c.identity, c.now)
		if got != c.want {
			t.Errorf("%s: owned = %v, want %v", c.name, got, c.want)
		}
	}
	// A retry inside the boot that was taken over resumes behind it.
	s := claim()
	if got, sig := s.stackStillOurs("A", t0, t0, "go-e|V4|59.4|1", t0.Add(time.Second)); !got || sig != "k" {
		t.Errorf("retry in the same boot: owned %v sig %q", got, sig)
	}
}

// The bounds of the write skip (S4).
func TestAnUnchangedProfileIsRefreshedWhereTheMarginSays(t *testing.T) {
	now := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	conn := now.Add(-time.Hour)
	p := TxProfile(1, 7, 7, now, TxProfileDuration)
	sent := txSent{profile: p, connectedAt: conn, expiresAt: now.Add(TxProfileDuration)}
	other := p
	other.LimitKw = 3
	for _, c := range []struct {
		name string
		at   time.Duration
		p    ChargingProfile
		conn time.Time
		want bool
	}{
		{"fresh write is kept", 0, p, conn, true},
		{"19 s old, 101 s left", 19 * time.Second, p, conn, true},
		{"20 s old, 100 s left is refreshed", 20 * time.Second, p, conn, false},
		{"a changed limit is written", time.Second, other, conn, false},
		{"after a reconnect it is written", time.Second, p, conn.Add(time.Minute), false},
	} {
		if got := sent.stillHolds(c.p, c.conn, now.Add(c.at)); got != c.want {
			t.Errorf("%s: stillHolds = %v, want %v", c.name, got, c.want)
		}
	}
	short := TxProfile(1, 7, 7, now, 90*time.Second)
	if (txSent{profile: short, connectedAt: conn, expiresAt: now.Add(90 * time.Second)}).stillHolds(short, conn, now) {
		t.Error("a profile shorter than the refresh margin is always written")
	}
}
