package csms

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/lorenzodonini/ocpp-go/ws"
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

	reasons := journalEvents(t, s.journal, "BOXSTOP", "Disconnected")
	if len(reasons) != 1 || reasons[0] != CloseBoxClosed {
		t.Fatalf("Disconnected events of BOXSTOP after Stop: %v, want one with %q", reasons, CloseBoxClosed)
	}
}

// journalEvents reads every event the journal still holds for one station and
// action, acknowledging each entry it reads.
func journalEvents(t *testing.T, j *Journal, id, action string) []string {
	t.Helper()
	var reasons []string
	for {
		raw, token, ok := j.Next()
		if !ok {
			return reasons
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
		if e.ChargePointID == id && e.Action == action {
			reasons = append(reasons, e.Payload.Reason)
		}
		_ = j.Ack(token)
	}
}

// stallingLog sleeps on every record with the message msg while stall is set,
// as a descheduled goroutine would, and counts the stalls.
type stallingLog struct {
	msg     string
	stall   *atomic.Bool
	stalled *atomic.Int32
}

func (h stallingLog) Enabled(context.Context, slog.Level) bool { return true }
func (h stallingLog) WithAttrs([]slog.Attr) slog.Handler       { return h }
func (h stallingLog) WithGroup(string) slog.Handler            { return h }
func (h stallingLog) Handle(_ context.Context, r slog.Record) error {
	if h.stall.Load() && r.Message == h.msg {
		h.stalled.Add(1)
		time.Sleep(200 * time.Millisecond)
	}
	return nil
}

// The error reader journals why a station's socket failed, such as a close
// frame with an unusual code (noteTransportError). Server.Stop closes the
// journal after the drain, and nothing waited for that reader: an entry it was
// still writing was lost. Here its log line, which comes before the entry,
// stalls; the entry must still be journaled.
func TestStopWaitsForTheErrorReaderBeforeTheJournalCloses(t *testing.T) {
	var stall atomic.Bool
	var stalled atomic.Int32
	s, err := New(Options{Enabled: true, DataDir: t.TempDir(),
		Log: slog.New(stallingLog{msg: "OCPP-Server meldet einen Fehler", stall: &stall, stalled: &stalled})})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Add(AddRequest{ID: "CODE"}); err != nil {
		t.Fatal(err)
	}
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Stop)
	conn := dialRawSocket(t, s, "CODE")

	stall.Store(true)
	_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4000, "bye"), time.Now().Add(time.Second))
	// The socket hands its error to the reader before its disconnect handler
	// marks the station as gone.
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if c, _ := s.Snapshot().ChargerByID("CODE"); !c.Connected {
			break
		}
		if time.Now().After(end) {
			t.Fatal("CODE never showed as gone")
		}
	}
	s.Stop()

	reasons := journalEvents(t, s.journal, "CODE", "ConnectionError")
	if stalled.Load() == 0 {
		t.Fatal("the error reader never logged the close code, so nothing stalled it")
	}
	if len(reasons) != 1 || reasons[0] != ClosePeerCode {
		t.Fatalf("ConnectionError events of CODE after Stop: %v, want one with %q", reasons, ClosePeerCode)
	}
}

// A station the allowlist lets through in the instant the box begins to stop
// is not in the socket map yet, so the close worker of transport.stop does not
// find it. The drain then waited its whole deadline for a socket nobody
// closed, and the journal could close before that station's Disconnected.
// After Refuse such a handshake must end before it connects.
func TestAHandshakeAdmittedAsTheBoxStopsEndsBeforeItConnects(t *testing.T) {
	srv := newStationWsServer()
	srv.AddSupportedSubprotocol("ocpp1.6")
	admitted, release := make(chan struct{}), make(chan struct{})
	srv.SetCheckClientHandler(func(string, *http.Request) bool {
		close(admitted)
		<-release
		return true
	})
	var connects atomic.Int32
	srv.SetNewClientHandler(func(ws.Channel) { connects.Add(1) })
	srv.SetDisconnectedClientHandler(func(ws.Channel) {})
	srv.SetMessageHandler(func(ws.Channel, []byte) error { return nil })
	go func() {
		for range srv.Errors() {
		}
	}()
	go srv.Start(0, "/ocpp/{ws}")
	t.Cleanup(srv.Stop)
	var addr *net.TCPAddr
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if addr = srv.Addr(); addr != nil {
			break
		}
		if time.Now().After(end) {
			t.Fatal("the server never listened")
		}
	}

	type dialed struct {
		conn *websocket.Conn
		err  error
	}
	dialC := make(chan dialed, 1)
	go func() {
		conn, _, err := (&websocket.Dialer{Subprotocols: []string{"ocpp1.6"}}).Dial(
			fmt.Sprintf("ws://127.0.0.1:%d/ocpp/LATE", addr.Port), nil)
		dialC <- dialed{conn, err}
	}()
	<-admitted
	srv.Refuse(websocket.CloseError{Code: websocket.CloseNormalClosure, Text: "Edge wird beendet"})
	close(release)
	d := <-dialC
	if d.err != nil {
		t.Fatalf("dial LATE: %v", d.err)
	}
	t.Cleanup(func() { _ = d.conn.Close() })

	_ = d.conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, err := d.conn.ReadMessage()
	var closed *websocket.CloseError
	if !errors.As(err, &closed) || closed.Code != websocket.CloseNormalClosure || closed.Text != "Edge wird beendet" {
		t.Fatalf("LATE read %v, want the close frame 1000 \"Edge wird beendet\"", err)
	}
	for end := time.Now().Add(2 * time.Second); srv.Live() != 0; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("the refused handshake still counts as live (%d)", srv.Live())
		}
	}
	if n := connects.Load(); n != 0 {
		t.Fatalf("the connect handler ran %d times for a refused handshake", n)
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

	// Every station is connected before any floods: a flood slows the dial of
	// the next station by seconds.
	conns := make([]*websocket.Conn, stations)
	for i, id := range ids {
		conns[i] = dialRawSocket(t, s, id)
	}
	var senders sync.WaitGroup
	for _, conn := range conns {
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
