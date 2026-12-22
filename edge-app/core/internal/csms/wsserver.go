package csms

// The websocket server under ocpp-go's OCPP-J layer. ocpp-go takes any
// ws.Server; its own (ws.NewServer at the pinned upstream state, unchanged on
// upstream master of 2025-08-17) handles a station's ping and pong on the
// socket's reader while the writer tears the socket down, without a lock:
// onPing sends on a channel the teardown closes, onPong reads the connection
// the teardown sets to nil. A station that pinged while the box removed it or
// shut down crashed the box with "send on closed channel"
// (TestPingsAndPongsWhileTheBoxClosesTheSocket). This server keeps upstream's
// wire behaviour and its error texts, which closereason.go and
// measurement_configuration.go read, and changes the lifecycle:
//
//   - ping and pong are handled on the connection fixed at the upgrade; no
//     handler touches state the teardown clears or closes;
//   - a write or close to a socket that is gone fails at once instead of
//     blocking, and no lock is held while waiting for the writer;
//   - the connect handler returns before the reader starts and before the
//     disconnect handler can run, so a station's messages and its disconnect
//     always follow its connect;
//   - Live counts every handshake from its first byte and every socket until
//     its disconnect handler and its reader have returned; the shutdown drain
//     waits for zero before the journal closes;
//   - after Refuse, a handshake the allowlist had already let through ends
//     before it connects, so the drain need not wait for a socket nobody
//     closes.

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"path"
	"sync"
	"time"

	"github.com/gorilla/mux"
	"github.com/gorilla/websocket"

	"github.com/lorenzodonini/ocpp-go/ws"
)

type stationWsServer struct {
	httpServer *http.Server
	router     *mux.Router
	upgrader   websocket.Upgrader
	timeouts   ws.ServerTimeoutConfig

	// Set by ocpp-go before Start, on the goroutine that then calls Start.
	onMessage    ws.MessageHandler
	onConnect    ws.ConnectedHandler
	onDisconnect func(ws.Channel)
	checkClient  ws.CheckClientHandler
	basicAuth    func(username, password string) bool

	mu       sync.Mutex
	sockets  map[string]*stationSocket
	live     int
	addr     *net.TCPAddr
	refusing *websocket.CloseError

	// errC is 1-buffered and its senders block until the transport reads it,
	// as upstream's does. stopC releases a blocked sender at Stop; errMu and
	// errClosed keep a send off the closed channel.
	errMu     sync.RWMutex
	errC      chan error
	errClosed bool
	stopC     chan struct{}
	stopOnce  sync.Once
}

func newStationWsServer() *stationWsServer {
	return &stationWsServer{
		httpServer: &http.Server{},
		router:     mux.NewRouter(),
		upgrader:   websocket.Upgrader{Subprotocols: []string{}},
		timeouts:   ws.NewServerTimeoutConfig(),
		sockets:    map[string]*stationSocket{},
		errC:       make(chan error, 1),
		stopC:      make(chan struct{}),
	}
}

func (s *stationWsServer) SetMessageHandler(handler ws.MessageHandler)     { s.onMessage = handler }
func (s *stationWsServer) SetNewClientHandler(handler ws.ConnectedHandler) { s.onConnect = handler }
func (s *stationWsServer) SetDisconnectedClientHandler(handler func(ws.Channel)) {
	s.onDisconnect = handler
}
func (s *stationWsServer) SetCheckClientHandler(handler ws.CheckClientHandler) {
	s.checkClient = handler
}
func (s *stationWsServer) SetTimeoutConfig(config ws.ServerTimeoutConfig) { s.timeouts = config }
func (s *stationWsServer) SetBasicAuthHandler(handler func(username, password string) bool) {
	s.basicAuth = handler
}
func (s *stationWsServer) SetCheckOriginHandler(handler func(r *http.Request) bool) {
	s.upgrader.CheckOrigin = handler
}

func (s *stationWsServer) AddSupportedSubprotocol(subProto string) {
	for _, sub := range s.upgrader.Subprotocols {
		if sub == subProto {
			return
		}
	}
	s.upgrader.Subprotocols = append(s.upgrader.Subprotocols, subProto)
}

func (s *stationWsServer) Errors() <-chan error { return s.errC }

func (s *stationWsServer) error(err error) {
	s.errMu.RLock()
	defer s.errMu.RUnlock()
	if s.errClosed {
		return
	}
	select {
	case <-s.stopC:
	case s.errC <- err:
	}
}

func (s *stationWsServer) Addr() *net.TCPAddr {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.addr
}

// Start serves until Stop. listenPath is a gorilla/mux pattern whose last
// segment is the ChargePointId, as with upstream.
func (s *stationWsServer) Start(port int, listenPath string) {
	s.router.HandleFunc(listenPath, s.wsHandler)
	s.httpServer.Handler = s.router
	addr := fmt.Sprintf(":%v", port)
	s.httpServer.Addr = addr
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		s.error(fmt.Errorf("failed to listen: %w", err))
		return
	}
	defer ln.Close()
	s.mu.Lock()
	s.addr = ln.Addr().(*net.TCPAddr)
	s.mu.Unlock()
	s.httpServer.RegisterOnShutdown(s.closeAll)
	if err := s.httpServer.Serve(ln); !errors.Is(err, http.ErrServerClosed) {
		s.error(fmt.Errorf("failed to listen: %w", err))
	}
}

// Stop ends the listener and asks every socket to close; it does not wait for
// them (Live does).
func (s *stationWsServer) Stop() {
	if err := s.httpServer.Shutdown(context.Background()); err != nil {
		s.error(fmt.Errorf("shutdown failed: %w", err))
	}
	s.stopOnce.Do(func() {
		close(s.stopC)
		s.errMu.Lock()
		s.errClosed = true
		close(s.errC)
		s.errMu.Unlock()
	})
}

func (s *stationWsServer) closeAll() {
	s.mu.Lock()
	sockets := make([]*stationSocket, 0, len(s.sockets))
	for _, sock := range s.sockets {
		sockets = append(sockets, sock)
	}
	s.mu.Unlock()
	for _, sock := range sockets {
		_ = sock.Close(websocket.CloseError{Code: websocket.CloseNormalClosure})
	}
}

func (s *stationWsServer) socket(id string) *stationSocket {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sockets[id]
}

func (s *stationWsServer) GetChannel(id string) (ws.Channel, bool) {
	if sock := s.socket(id); sock != nil {
		return sock, true
	}
	return nil, false
}

func (s *stationWsServer) StopConnection(id string, closeError websocket.CloseError) error {
	sock := s.socket(id)
	if sock == nil {
		return fmt.Errorf("couldn't stop websocket connection. No connection with id %s is open", id)
	}
	return sock.Close(closeError)
}

func (s *stationWsServer) Write(id string, data []byte) error {
	sock := s.socket(id)
	if sock == nil {
		return fmt.Errorf("couldn't write to websocket. No socket with id %v is open", id)
	}
	return sock.write(websocket.TextMessage, data)
}

// Live is the number of handshakes in flight plus sockets whose disconnect
// handler or reader has not returned yet.
func (s *stationWsServer) Live() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.live
}

// Refuse ends every handshake that has not reached the socket map yet with
// closeError, without the connect handler. A socket in the map when Refuse
// returns stays the caller's to close: the map and the refusal share one lock,
// so a handshake is either in the map then or refused.
func (s *stationWsServer) Refuse(closeError websocket.CloseError) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refusing = &closeError
}

func (s *stationWsServer) settle() {
	s.mu.Lock()
	s.live--
	s.mu.Unlock()
}

func (s *stationWsServer) wsHandler(w http.ResponseWriter, r *http.Request) {
	// Counted before the allowlist check: a station admitted just before the
	// drain began is still on its way to the socket map.
	s.mu.Lock()
	s.live++
	s.mu.Unlock()
	handedOver := false
	defer func() {
		if !handedOver {
			s.settle()
		}
	}()

	id := path.Base(r.URL.Path)
	responseHeader := http.Header{}
	clientSubProtocols := websocket.Subprotocols(r)
	negotiated := ""
negotiate:
	for _, requested := range clientSubProtocols {
		if len(s.upgrader.Subprotocols) == 0 {
			negotiated = requested
			break
		}
		for _, supported := range s.upgrader.Subprotocols {
			if requested == supported {
				negotiated = requested
				break negotiate
			}
		}
	}
	if negotiated != "" {
		responseHeader.Add("Sec-WebSocket-Protocol", negotiated)
	}
	if s.basicAuth != nil {
		username, password, ok := r.BasicAuth()
		if ok {
			ok = s.basicAuth(username, password)
		}
		if !ok {
			s.error(fmt.Errorf("basic auth failed: credentials invalid"))
			w.Header().Set("WWW-Authenticate", `Basic realm="Restricted"`)
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}
	}
	if s.checkClient != nil && !s.checkClient(id, r) {
		s.error(fmt.Errorf("client validation: invalid client"))
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	conn, err := s.upgrader.Upgrade(w, r, responseHeader)
	if err != nil {
		s.error(fmt.Errorf("upgrade failed: %w", err))
		return
	}
	if negotiated == "" {
		s.error(fmt.Errorf("unsupported subprotocols %v for new client %v (%v)", clientSubProtocols, id, r.RemoteAddr))
		_ = conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(websocket.CloseProtocolError, "invalid or unsupported subprotocol"),
			time.Now().Add(s.timeouts.WriteWait))
		_ = conn.Close()
		return
	}
	s.mu.Lock()
	if refusal := s.refusing; refusal != nil {
		s.mu.Unlock()
		_ = conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(refusal.Code, refusal.Text),
			time.Now().Add(s.timeouts.WriteWait))
		_ = conn.Close()
		return
	}
	if _, exists := s.sockets[id]; exists {
		s.mu.Unlock()
		s.error(fmt.Errorf("client %s already exists, closing duplicate client", id))
		_ = conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "a connection with this ID already exists"),
			time.Now().Add(s.timeouts.WriteWait))
		_ = conn.Close()
		return
	}
	sock := newStationSocket(s, id, conn, r.TLS)
	s.sockets[id] = sock
	s.mu.Unlock()
	handedOver = true

	// The writer runs during the connect handler so a write queued from it, or
	// from ocpp-go's dispatcher, cannot wait for a writer that is not there.
	go sock.writePump()
	if s.onConnect != nil {
		s.onConnect(sock)
	}
	close(sock.connected)
	go sock.readPump()
}

func (s *stationWsServer) handleMessage(sock *stationSocket, data []byte) error {
	if s.onMessage == nil {
		return fmt.Errorf("no message handler set")
	}
	return s.onMessage(sock, data)
}

// ended runs on the socket's writer after the teardown, once.
func (s *stationWsServer) ended(sock *stationSocket) {
	s.mu.Lock()
	if s.sockets[sock.id] == sock {
		delete(s.sockets, sock.id)
	}
	s.mu.Unlock()
	if s.onDisconnect != nil {
		s.onDisconnect(sock)
	}
}

type wsFrame struct {
	typ  int
	data []byte
}

// stationSocket is one station's websocket; it implements ws.Channel. The
// reader goroutine owns reading and the ping and pong handlers, the writer
// goroutine owns writing and the teardown.
type stationSocket struct {
	srv      *stationWsServer
	id       string
	conn     *websocket.Conn
	tlsState *tls.ConnectionState

	out        chan wsFrame
	closeC     chan websocket.CloseError
	readErr    chan error
	connected  chan struct{} // closed when the connect handler returned
	done       chan struct{} // closed by the teardown, before the connection closes
	readerDone chan struct{}
}

func newStationSocket(srv *stationWsServer, id string, conn *websocket.Conn, tlsState *tls.ConnectionState) *stationSocket {
	sock := &stationSocket{
		srv: srv, id: id, conn: conn, tlsState: tlsState,
		out:        make(chan wsFrame, 2),
		closeC:     make(chan websocket.CloseError, 1),
		readErr:    make(chan error, 1),
		connected:  make(chan struct{}),
		done:       make(chan struct{}),
		readerDone: make(chan struct{}),
	}
	conn.SetPingHandler(sock.onPing)
	conn.SetPongHandler(sock.onPong)
	return sock
}

func (w *stationSocket) ID() string                               { return w.id }
func (w *stationSocket) RemoteAddr() net.Addr                     { return w.conn.RemoteAddr() }
func (w *stationSocket) TLSConnectionState() *tls.ConnectionState { return w.tlsState }

func (w *stationSocket) IsConnected() bool {
	select {
	case <-w.done:
		return false
	default:
		return true
	}
}

func (w *stationSocket) write(typ int, data []byte) error {
	select {
	case <-w.done:
		return fmt.Errorf("cannot write to closed connection %s", w.id)
	default:
	}
	select {
	case w.out <- wsFrame{typ: typ, data: data}:
		return nil
	case <-w.done:
		return fmt.Errorf("cannot write to closed connection %s", w.id)
	}
}

// Close asks the writer to send a close frame and end the socket. A second
// request while one is pending is the same request.
func (w *stationSocket) Close(closeError websocket.CloseError) error {
	select {
	case <-w.done:
		return fmt.Errorf("cannot close already closed connection %s", w.id)
	default:
	}
	select {
	case w.closeC <- closeError:
	default:
	}
	return nil
}

// readDeadline: the pong wait when the box pings, else the ping wait, else
// none - upstream's order.
func (w *stationSocket) readDeadline() time.Time {
	t := w.srv.timeouts
	switch {
	case t.PingPeriod > 0 && t.PongWait > 0:
		return time.Now().Add(t.PongWait)
	case t.PingWait > 0:
		return time.Now().Add(t.PingWait)
	}
	return time.Time{}
}

// onPing runs on the reader. gorilla allows WriteControl beside the writer's
// writes, so the pong needs no hand-off to the writer.
func (w *stationSocket) onPing(appData string) error {
	_ = w.conn.SetReadDeadline(w.readDeadline())
	err := w.conn.WriteControl(websocket.PongMessage, []byte(appData), time.Now().Add(w.srv.timeouts.WriteWait))
	if err == nil {
		return nil
	}
	select {
	case <-w.done:
		// A ping read from the buffer after the teardown: the next read ends.
		return nil
	default:
	}
	w.srv.error(fmt.Errorf("failed to send pong message %s: %w", w.id, err))
	return err
}

func (w *stationSocket) onPong(string) error {
	return w.conn.SetReadDeadline(w.readDeadline())
}

func (w *stationSocket) readPump() {
	defer close(w.readerDone)
	_ = w.conn.SetReadDeadline(w.readDeadline())
	for {
		_, msg, err := w.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseAbnormalClosure, websocket.CloseNormalClosure) {
				w.srv.error(fmt.Errorf("read failed unexpectedly for %s: %w", w.id, err))
			}
			// The only send on readErr; after a teardown nobody reads it.
			w.readErr <- err
			return
		}
		if err := w.srv.handleMessage(w, msg); err != nil {
			w.srv.error(err)
		}
		_ = w.conn.SetReadDeadline(w.readDeadline())
	}
}

func (w *stationSocket) writePump() {
	var ping <-chan time.Time
	if period := w.srv.timeouts.PingPeriod; period > 0 {
		ticker := time.NewTicker(period)
		defer ticker.Stop()
		ping = ticker.C
	}
	for {
		select {
		case <-ping:
			_ = w.conn.SetWriteDeadline(time.Now().Add(w.srv.timeouts.WriteWait))
			if err := w.conn.WriteMessage(websocket.PingMessage, []byte{}); err != nil {
				w.srv.error(fmt.Errorf("failed to send ping message for %s: %w", w.id, err))
				w.teardown()
				return
			}
		case frame := <-w.out:
			_ = w.conn.SetWriteDeadline(time.Now().Add(w.srv.timeouts.WriteWait))
			if err := w.conn.WriteMessage(frame.typ, frame.data); err != nil {
				w.srv.error(fmt.Errorf("write failed for %s: %w", w.id, err))
				w.teardown()
				return
			}
		case closeErr := <-w.closeC:
			err := w.conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(closeErr.Code, closeErr.Text),
				time.Now().Add(w.srv.timeouts.WriteWait))
			if err != nil {
				w.srv.error(fmt.Errorf("failed to write close message for connection %s: %w", w.id, err))
			}
			w.teardown()
			return
		case <-w.readErr:
			w.teardown()
			return
		}
	}
}

// teardown runs once, on the writer. The disconnect handler fails ocpp-go's
// pending calls, so it must run before waiting for the reader: a message
// handler may be waiting on one of them.
func (w *stationSocket) teardown() {
	close(w.done)
	_ = w.conn.Close()
	<-w.connected
	w.srv.ended(w)
	<-w.readerDone
	w.srv.settle()
}
