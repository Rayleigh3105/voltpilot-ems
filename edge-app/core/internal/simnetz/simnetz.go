// Package simnetz is the network side the device simulators share: the one
// place of a device that serves a single client, and a network in memory for
// tests that run on synctest's clock. Dev and test tool only.
package simnetz

import (
	"context"
	"net"
	"sync"
	"sync/atomic"
	"syscall"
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
		return s.gegenseiteZu.Load()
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

// Speicher is a network in memory: the Listener of ONE simulator and the Dialer
// of the box under test in one. Inside a synctest bubble a socket keeps the
// clock from moving, because a read from the kernel does not count as waiting;
// a connection of Speicher does count, so pauses, polls and timeouts run on
// the bubble's clock, exactly and whatever the load of the computer.
type Speicher struct {
	annahme chan net.Conn
	zu      chan struct{}
	einmal  sync.Once
}

// NeuerSpeicher must be called inside the bubble that uses it.
func NeuerSpeicher() *Speicher {
	return &Speicher{annahme: make(chan net.Conn), zu: make(chan struct{})}
}

// DialContext connects to the simulator, whatever the address.
func (s *Speicher) DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	box, geraet := net.Pipe()
	b, g := &speicherConn{Conn: box}, &speicherConn{Conn: geraet}
	b.gegenseite, g.gegenseite = g, b
	var err error
	select {
	case s.annahme <- g:
		return b, nil
	case <-s.zu:
		err = syscall.ECONNREFUSED
	case <-ctx.Done():
		err = ctx.Err()
	}
	return nil, &net.OpError{Op: "dial", Net: network, Addr: speicherAddr(addr), Err: err}
}

// Accept implements net.Listener.
func (s *Speicher) Accept() (net.Conn, error) {
	select {
	case c := <-s.annahme:
		return c, nil
	case <-s.zu:
		return nil, net.ErrClosed
	}
}

// Close implements net.Listener.
func (s *Speicher) Close() error {
	s.einmal.Do(func() { close(s.zu) })
	return nil
}

// Addr implements net.Listener.
func (s *Speicher) Addr() net.Addr { return speicherAddr("127.0.0.1:1") }

type speicherAddr string

func (speicherAddr) Network() string  { return "speicher" }
func (a speicherAddr) String() string { return string(a) }

// speicherConn is one end of a connection that knows whether the other end was
// closed (beendet).
type speicherConn struct {
	net.Conn
	gegenseite   *speicherConn
	gegenseiteZu atomic.Bool
}

func (c *speicherConn) Close() error {
	c.gegenseite.gegenseiteZu.Store(true)
	return c.Conn.Close()
}
