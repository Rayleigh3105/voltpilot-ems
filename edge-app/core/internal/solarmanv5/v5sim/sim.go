// Package v5sim is a Solarman V5 datalogger simulator: it answers fn-0x03
// reads from a register map, exactly as a Deye LSW stick frames them. Dev and
// test tool only (the ebytesim precedent) - it never ships in a customer
// binary's code path.
//
// Like the real loggers it serves ONE client at a time: a second connection
// while one is open is accepted and closed immediately (the documented
// single-client behaviour that forces every reader through one lane).
package v5sim

import (
	"encoding/binary"
	"errors"
	"io"
	"log/slog"
	"net"
	"sync"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/solarmanv5"
)

// Sim is a running simulator.
type Sim struct {
	ln     net.Listener
	serial uint32

	mu        sync.Mutex
	regs      map[uint16]uint16
	silent    bool            // swallow requests (no reply) - the no_answer case
	refuse    map[uint16]byte // start register -> Modbus exception code
	busy      bool            // a client is being served
	delay     time.Duration   // the logger's time per answer
	requests  int             // requests answered or swallowed
	extraConn int             // connections refused because one was open
	writes    []Write         // write frames received (fn 0x06 / 0x10)
	// ignoreWrites acknowledges writes without applying them.
	ignoreWrites bool
}

// Start listens on addr ("127.0.0.1:0" picks a free port).
func Start(addr string, serial uint32) (*Sim, error) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	return StartOn(ln, serial), nil
}

// StartOn serves on ln, e.g. a network in memory (simnetz.Speicher).
func StartOn(ln net.Listener, serial uint32) *Sim {
	s := &Sim{ln: ln, serial: serial, regs: map[uint16]uint16{}, refuse: map[uint16]byte{}}
	go simnetz.EinClient(ln, s.client, func() {
		s.mu.Lock()
		s.extraConn++
		s.mu.Unlock()
	})
	return s
}

// Addr is the listening address.
func (s *Sim) Addr() string { return s.ln.Addr().String() }

// Close stops the simulator.
func (s *Sim) Close() error { return s.ln.Close() }

// Set writes register values (absolute address -> word).
func (s *Sim) Set(values map[uint16]uint16) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for a, v := range values {
		s.regs[a] = v
	}
}

// Reg is the current value of one register.
func (s *Sim) Reg(addr uint16) uint16 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.regs[addr]
}

// SetSilent makes the simulator swallow requests without answering.
func (s *Sim) SetSilent(on bool) {
	s.mu.Lock()
	s.silent = on
	s.mu.Unlock()
}

// Refuse answers reads STARTING at start with a Modbus exception.
func (s *Sim) Refuse(start uint16, code byte) {
	s.mu.Lock()
	s.refuse[start] = code
	s.mu.Unlock()
}

// Requests is the number of read requests seen.
func (s *Sim) Requests() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.requests
}

// RefusedConnections counts connections turned away because one was open.
func (s *Sim) RefusedConnections() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.extraConn
}

// Busy reports whether a client is being served right now.
func (s *Sim) Busy() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.busy
}

// SetDelay sets the time the logger takes for each answer.
func (s *Sim) SetDelay(d time.Duration) {
	s.mu.Lock()
	s.delay = d
	s.mu.Unlock()
}

func (s *Sim) setBusy(on bool) {
	s.mu.Lock()
	s.busy = on
	s.mu.Unlock()
}

func (s *Sim) client(c net.Conn) {
	s.setBusy(true)
	defer s.setBusy(false)
	s.handle(c)
}

func (s *Sim) handle(c net.Conn) {
	acc := make([]byte, 0, 256)
	buf := make([]byte, 512)
	for {
		n, err := c.Read(buf)
		if n > 0 {
			acc = append(acc, buf[:n]...)
		}
		for {
			need, ok, ferr := solarmanv5.ExpectedFrameLength(acc)
			if ferr != nil {
				return
			}
			if !ok || len(acc) < need {
				break
			}
			frame := acc[:need]
			acc = append([]byte(nil), acc[need:]...)
			reply, rerr := s.answer(frame)
			if rerr != nil {
				slog.Debug("v5sim: request ignored", "err", rerr)
				continue
			}
			if reply != nil {
				s.mu.Lock()
				delay := s.delay
				s.mu.Unlock()
				time.Sleep(delay)
				if _, werr := c.Write(reply); werr != nil {
					return
				}
			}
		}
		if err != nil {
			if !errors.Is(err, io.EOF) {
				slog.Debug("v5sim: read", "err", err)
			}
			return
		}
	}
}

// answer builds the response frame for one request frame (nil = stay silent).
func (s *Sim) answer(req []byte) ([]byte, error) {
	if len(req) < 11+15+8+2 {
		return nil, errors.New("request too short")
	}
	seq := binary.LittleEndian.Uint16(req[5:])
	mb := req[11+15 : len(req)-2]
	if len(mb) >= 8 && (mb[1] == 0x06 || mb[1] == 0x10) {
		return s.write(seq, mb)
	}
	if len(mb) < 8 || mb[1] != 0x03 {
		return nil, errors.New("only fn 0x03, 0x06 and 0x10 are simulated")
	}
	slave := mb[0]
	start := binary.BigEndian.Uint16(mb[2:])
	count := binary.BigEndian.Uint16(mb[4:])

	s.mu.Lock()
	s.requests++
	silent := s.silent
	code, refused := s.refuse[start]
	regs := make([]uint16, count)
	for i := range regs {
		regs[i] = s.regs[start+uint16(i)]
	}
	serial := s.serial
	s.mu.Unlock()

	if silent {
		return nil, nil
	}
	var reply []byte
	if refused {
		reply = withCRC([]byte{slave, 0x83, code})
	} else {
		body := make([]byte, 3+2*len(regs))
		body[0] = slave
		body[1] = 0x03
		body[2] = byte(2 * len(regs))
		for i, r := range regs {
			binary.BigEndian.PutUint16(body[3+2*i:], r)
		}
		reply = withCRC(body)
	}
	return ResponseFrame(serial, seq, solarmanv5.FrameTypeSolar, 0x01, reply), nil
}

// write applies a fn-0x06 or fn-0x10 frame to the register image and answers
// like a Deye: the echo (0x06) or start + count (0x10). A refused start answers
// the exception; a silent logger stays silent.
func (s *Sim) write(seq uint16, mb []byte) ([]byte, error) {
	slave, fn := mb[0], mb[1]
	start := binary.BigEndian.Uint16(mb[2:])
	var values []uint16
	if fn == 0x06 {
		values = []uint16{binary.BigEndian.Uint16(mb[4:])}
	} else {
		n := int(binary.BigEndian.Uint16(mb[4:]))
		if len(mb) < 7+2*n {
			return nil, errors.New("fn 0x10 frame too short")
		}
		for i := 0; i < n; i++ {
			values = append(values, binary.BigEndian.Uint16(mb[7+2*i:]))
		}
	}
	s.mu.Lock()
	s.requests++
	s.writes = append(s.writes, Write{Fn: fn, Start: start, Values: values})
	silent := s.silent
	code, refused := s.refuse[start]
	if !refused && !s.ignoreWrites {
		for i, v := range values {
			s.regs[start+uint16(i)] = v
		}
	}
	serial := s.serial
	s.mu.Unlock()
	if silent {
		return nil, nil
	}
	reply := withCRC(append([]byte{slave, fn}, mb[2:6]...))
	if refused {
		reply = withCRC([]byte{slave, fn | 0x80, code})
	}
	return ResponseFrame(serial, seq, solarmanv5.FrameTypeSolar, 0x01, reply), nil
}

// Write is one write frame the logger received.
type Write struct {
	Fn     byte
	Start  uint16
	Values []uint16
}

// Writes are the write frames received so far.
func (s *Sim) Writes() []Write {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Write(nil), s.writes...)
}

// IgnoreWrites makes the logger acknowledge writes without applying them (the
// "accepted and silently ignored" firmware).
func (s *Sim) IgnoreWrites(on bool) {
	s.mu.Lock()
	s.ignoreWrites = on
	s.mu.Unlock()
}

func withCRC(body []byte) []byte {
	c := solarmanv5.CRC16(body)
	return append(body, byte(c&0xff), byte(c>>8))
}

// ResponseFrame builds a V5 response frame around a Modbus reply.
func ResponseFrame(serial uint32, seq uint16, frameType, status byte, modbus []byte) []byte {
	payload := make([]byte, 14)
	payload[0] = frameType
	payload[1] = status
	binary.LittleEndian.PutUint32(payload[2:], 123456)
	binary.LittleEndian.PutUint32(payload[6:], 7890)
	f := make([]byte, 11, 11+len(payload)+len(modbus)+2)
	f[0] = solarmanv5.Start
	binary.LittleEndian.PutUint16(f[1:], uint16(len(payload)+len(modbus)))
	binary.LittleEndian.PutUint16(f[3:], solarmanv5.ControlResponse)
	binary.LittleEndian.PutUint16(f[5:], seq)
	binary.LittleEndian.PutUint32(f[7:], serial)
	f = append(f, payload...)
	f = append(f, modbus...)
	f = append(f, 0, solarmanv5.End)
	f[len(f)-2] = solarmanv5.Checksum(f)
	return f
}
