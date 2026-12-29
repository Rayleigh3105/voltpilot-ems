// Package simnetz is the network side the device simulators share: the one
// place of a device that serves a single client, and a network in memory for
// tests that run on synctest's clock. Dev and test tool only.
package simnetz

import (
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"sync"
	"syscall"
	"time"
)

// EinClient serves the connections of ln one at a time until ln is closed, the
// way a Solarman logger or a Huawei Smart Dongle does: a second client beside a
// connected one is counted (abgewiesen) and closed. bediene serves one client;
// its connection is closed when it returns.
//
// The place is free once the client has ENDED its session, not once the
// goroutine serving it has noticed: a box that reads session after session
// closes one and opens the next within microseconds.
func EinClient(ln net.Listener, bediene func(net.Conn), abgewiesen func()) {
	// The one client being served and the end of its serving; both belong to
	// this loop alone.
	var cur net.Conn
	var curDone chan struct{}
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		if cur != nil {
			if !beendet(cur) {
				abgewiesen()
				_ = c.Close()
				continue
			}
			<-curDone
		}
		done := make(chan struct{})
		cur, curDone = c, done
		go func() {
			defer close(done)
			defer c.Close()
			bediene(c)
		}()
	}
}

// beendet reports whether the client of c has already ended its session: the
// close (or a reset) is waiting on the socket. It peeks without consuming and
// never blocks, so EinClient decides by the ORDER of the two events on the wire
// - the close of the old session before the connect of the new one - and not
// by which goroutine happened to run first.
func beendet(c net.Conn) bool {
	if s, ok := c.(*speicherConn); ok {
		return s.ein.beendet()
	}
	sc, ok := c.(syscall.Conn)
	if !ok {
		return false
	}
	rc, err := sc.SyscallConn()
	if err != nil {
		return true
	}
	closed := false
	if err := rc.Control(func(fd uintptr) {
		n, _, err := syscall.Recvfrom(int(fd), make([]byte, 1), syscall.MSG_PEEK|syscall.MSG_DONTWAIT)
		switch {
		case err == syscall.EAGAIN || err == syscall.EWOULDBLOCK || err == syscall.EINTR:
			// open, nothing waiting
		case err != nil:
			closed = true // reset
		default:
			closed = n == 0 // end of stream; n > 0 is a request still to be answered
		}
	}); err != nil {
		return true // the serving goroutine has closed it already
	}
	return closed
}

// Speicher is a network in memory: simulators and the local bus listen on it,
// the box under test dials through it. Inside a synctest bubble a socket keeps
// the clock from moving, because a read from the kernel does not count as
// waiting; a connection of Speicher does count, so pauses, polls and timeouts
// run on the bubble's clock, exactly and whatever the load of the computer.
type Speicher struct {
	mu    sync.Mutex
	port  int
	offen map[string]*speicherListener
}

// NeuerSpeicher is an empty network. It belongs to the bubble that creates it.
func NeuerSpeicher() *Speicher {
	return &Speicher{port: 20000, offen: map[string]*speicherListener{}}
}

// Listen is net.Listen on this network; port 0 picks a free one.
func (s *Speicher) Listen(network, addr string) (net.Listener, error) {
	a, err := net.ResolveTCPAddr(network, addr)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if a.Port == 0 {
		a.Port = s.freierPort()
	}
	if s.offen[a.String()] != nil {
		return nil, &net.OpError{Op: "listen", Net: network, Addr: a, Err: syscall.EADDRINUSE}
	}
	l := &speicherListener{netz: s, addr: a, neu: sync.NewCond(&s.mu)}
	s.offen[a.String()] = l
	return l, nil
}

// FreieAdresse is an address on 127.0.0.1 nobody listens on.
func (s *Speicher) FreieAdresse() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return net.JoinHostPort("127.0.0.1", strconv.Itoa(s.freierPort()))
}

// freierPort gives out every port once; the caller holds mu.
func (s *Speicher) freierPort() int {
	s.port++
	return s.port
}

// DialContext connects to whoever listens on addr. Like a kernel it completes
// the connect before the listener accepts it.
func (s *Speicher) DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	c, err := s.verbinde(ctx, addr)
	if err != nil {
		return nil, &net.OpError{Op: "dial", Net: network, Err: fmt.Errorf("%s: %w", addr, err)}
	}
	return c, nil
}

func (s *Speicher) verbinde(ctx context.Context, addr string) (net.Conn, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.offen[addr]
	if l == nil {
		return nil, syscall.ECONNREFUSED
	}
	hin, her := neueLeitung(), neueLeitung()
	client := &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: s.freierPort()}
	l.wartend = append(l.wartend, &speicherConn{ein: hin, aus: her, lokal: l.addr, fern: client})
	l.neu.Signal()
	return &speicherConn{ein: her, aus: hin, lokal: client, fern: l.addr}, nil
}

// speicherListener shares the mutex of its network.
type speicherListener struct {
	netz    *Speicher
	addr    *net.TCPAddr
	neu     *sync.Cond
	wartend []net.Conn // connected, not accepted yet
	zu      bool
}

func (l *speicherListener) Accept() (net.Conn, error) {
	l.netz.mu.Lock()
	defer l.netz.mu.Unlock()
	for len(l.wartend) == 0 && !l.zu {
		l.neu.Wait()
	}
	if l.zu {
		return nil, net.ErrClosed
	}
	c := l.wartend[0]
	l.wartend = l.wartend[1:]
	return c, nil
}

// Close refuses the connects from now on and ends those not accepted yet.
func (l *speicherListener) Close() error {
	l.netz.mu.Lock()
	defer l.netz.mu.Unlock()
	if l.zu {
		return net.ErrClosed
	}
	l.zu = true
	delete(l.netz.offen, l.addr.String())
	for _, c := range l.wartend {
		_ = c.Close()
	}
	l.neu.Broadcast()
	return nil
}

func (l *speicherListener) Addr() net.Addr { return l.addr }

// speicherConn is one end of a connection.
type speicherConn struct {
	ein, aus    *leitung
	lokal, fern *net.TCPAddr
}

func (c *speicherConn) Read(p []byte) (int, error)  { return c.ein.lies(p) }
func (c *speicherConn) Write(p []byte) (int, error) { return c.aus.schreib(p) }
func (c *speicherConn) LocalAddr() net.Addr         { return c.lokal }
func (c *speicherConn) RemoteAddr() net.Addr        { return c.fern }

func (c *speicherConn) Close() error {
	c.aus.beende(func(l *leitung) { l.ende = true })
	c.ein.beende(func(l *leitung) { l.zu = true })
	return nil
}

func (c *speicherConn) SetDeadline(t time.Time) error     { return c.SetReadDeadline(t) }
func (c *speicherConn) SetReadDeadline(t time.Time) error { c.ein.setzeFrist(t); return nil }

// SetWriteDeadline has nothing to bound: a write never waits (leitung).
func (c *speicherConn) SetWriteDeadline(time.Time) error { return nil }

// leitung is one direction of a connection. It holds what the reader has not
// fetched yet, without a limit: with a pipe that hands over byte by byte, an
// MQTT client and its broker writing to each other at once would block forever.
type leitung struct {
	mu         sync.Mutex
	neu        *sync.Cond
	daten      []byte
	ende       bool // the writing end is closed
	zu         bool // the reading end is closed
	frist      *time.Timer
	abgelaufen bool
}

func neueLeitung() *leitung {
	l := &leitung{}
	l.neu = sync.NewCond(&l.mu)
	return l
}

func (l *leitung) lies(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for {
		switch {
		case l.zu:
			return 0, net.ErrClosed
		case l.abgelaufen:
			return 0, os.ErrDeadlineExceeded
		case len(l.daten) > 0:
			n := copy(p, l.daten)
			l.daten = l.daten[n:]
			return n, nil
		case l.ende:
			return 0, io.EOF
		}
		l.neu.Wait()
	}
}

func (l *leitung) schreib(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	switch {
	case l.ende:
		return 0, net.ErrClosed
	case l.zu:
		return 0, syscall.EPIPE
	}
	l.daten = append(l.daten, p...)
	l.neu.Broadcast()
	return len(p), nil
}

func (l *leitung) beende(wie func(*leitung)) {
	l.mu.Lock()
	defer l.mu.Unlock()
	wie(l)
	l.neu.Broadcast()
}

// beendet reports whether nothing is left to read, now and later.
func (l *leitung) beendet() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.zu || l.ende && len(l.daten) == 0
}

func (l *leitung) setzeFrist(t time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.frist != nil {
		l.frist.Stop()
		l.frist = nil
	}
	l.abgelaufen = false
	if t.IsZero() {
		return
	}
	if !t.After(time.Now()) {
		l.abgelaufen = true
		l.neu.Broadcast()
		return
	}
	var frist *time.Timer
	frist = time.AfterFunc(time.Until(t), func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		// A timer Stop came too late for belongs to an earlier deadline.
		if l.frist == frist {
			l.abgelaufen = true
			l.neu.Broadcast()
		}
	})
	l.frist = frist
}
