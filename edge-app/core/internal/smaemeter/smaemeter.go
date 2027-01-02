// Package smaemeter reads an SMA Energy Meter or Sunny Home Manager from the
// multicast it sends by itself (SMA "EMETER-Protokoll", TI-en-10 v1.0, public
// at developer.sma.de). Listen only: the box sends nothing to the device.
package smaemeter

import (
	"context"
	"encoding/binary"
	"errors"
	"math"
	"net"
	"strconv"
	"time"
)

// Communication is the component's communication id.
const Communication = "sma_emeter"

// Group and Port are where Speedwire devices send (IANA port 9522).
const (
	Group = "239.12.255.254"
	Port  = 9522
)

const protocolID = 0x6069

// ErrSilent means no telegram of the wanted serial arrived in time.
var ErrSilent = errors.New("kein Telegramm dieses Zählers empfangen")

// Phase is one phase of a telegram. PowerW is + import, - export; the current
// is a magnitude.
type Phase struct {
	PowerW, CurrentA, VoltageV float64
	HasPower, HasCurrent       bool
}

// Telegram is one decoded EMETER telegram.
type Telegram struct {
	Serial   uint32
	PowerW   float64 // + import, - export
	ImportWh *float64
	ExportWh *float64
	Phases   [3]Phase
}

// PowerKw is the total active power in kW, + import. invert turns a meter
// whose current sensors are mounted against the arrow.
func (t Telegram) PowerKw(invert bool) float64 {
	v := math.Floor(t.PowerW+0.5) / 1000
	if invert {
		v = -v
	}
	if v == 0 {
		return 0
	}
	return v
}

// OBIS value index (C): active power per direction, current, voltage.
const (
	idxImport  = 1
	idxExport  = 2
	idxCurrent = 31
	idxVoltage = 32
	// Phase n adds n*phaseStep to the sum indices; current and voltage of
	// phase 1 are 31 and 32.
	phaseStep = 20
)

// Decode reads one datagram. A telegram without both directions of the total
// active power is refused: half a measurement has no sign.
func Decode(p []byte) (Telegram, error) {
	var t Telegram
	if len(p) < 28 || string(p[0:4]) != "SMA\x00" || binary.BigEndian.Uint16(p[16:]) != protocolID {
		return t, errors.New("kein EMETER-Telegramm")
	}
	// The length at offset 12 counts from the protocol id.
	end := 16 + int(binary.BigEndian.Uint16(p[12:]))
	if end > len(p) {
		return t, errors.New("Telegramm abgeschnitten")
	}
	t.Serial = binary.BigEndian.Uint32(p[20:])
	current := map[int]uint32{}
	counter := map[int]uint64{}
	for i := 28; i+4 <= end; {
		channel, index, kind := p[i], int(p[i+1]), p[i+2]
		i += 4
		size := 0
		switch {
		case channel == 0 && index == 0 && kind == 0:
			size = -1
		case channel >= 128: // manufacturer specific codes are 4 bytes
			size = 4
		case kind == 4:
			size = 4
		case kind == 8:
			size = 8
		default:
			return t, errors.New("unbekannte Messart " + strconv.Itoa(int(kind)))
		}
		if size < 0 {
			break
		}
		if i+size > end {
			return t, errors.New("Telegramm abgeschnitten")
		}
		if channel < 128 {
			if kind == 4 {
				current[index] = binary.BigEndian.Uint32(p[i:])
			} else {
				counter[index] = binary.BigEndian.Uint64(p[i:])
			}
		}
		i += size
	}
	power := func(base int) (float64, bool) {
		in, a := current[base+idxImport]
		out, b := current[base+idxExport]
		return (float64(in) - float64(out)) / 10, a && b // 0.1 W
	}
	var ok bool
	if t.PowerW, ok = power(0); !ok {
		return t, errors.New("Telegramm ohne Wirkleistung")
	}
	for n := range t.Phases {
		ph := &t.Phases[n]
		ph.PowerW, ph.HasPower = power((n + 1) * phaseStep)
		if mA, has := current[idxCurrent+n*phaseStep]; has {
			ph.CurrentA, ph.HasCurrent = float64(mA)/1000, true
		}
		if mV, has := current[idxVoltage+n*phaseStep]; has {
			ph.VoltageV = float64(mV) / 1000
		}
	}
	wh := func(index int) *float64 {
		ws, has := counter[index]
		if !has {
			return nil
		}
		v := float64(ws) / 3600
		return &v
	}
	t.ImportWh, t.ExportWh = wh(idxImport), wh(idxExport)
	return t, nil
}

// Read waits for the next telegram of serial on every multicast interface.
// The meter sends every second (or faster), so a few seconds of silence mean
// it is not there.
func Read(ctx context.Context, serial uint32) (Telegram, error) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return Telegram{}, err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	found := make(chan Telegram, 1)
	addr := &net.UDPAddr{IP: net.ParseIP(Group), Port: Port}
	opened := 0
	var openErr error
	for _, ifi := range ifaces {
		if ifi.Flags&net.FlagUp == 0 || ifi.Flags&net.FlagMulticast == 0 {
			continue
		}
		c, err := net.ListenMulticastUDP("udp4", &ifi, addr)
		if err != nil {
			openErr = err
			continue
		}
		opened++
		go listen(ctx, c, serial, found)
	}
	if opened == 0 {
		if openErr == nil {
			openErr = errors.New("keine Netzwerkschnittstelle mit Multicast")
		}
		return Telegram{}, openErr
	}
	select {
	case t := <-found:
		return t, nil
	case <-ctx.Done():
		return Telegram{}, ErrSilent
	}
}

func listen(ctx context.Context, c *net.UDPConn, serial uint32, found chan<- Telegram) {
	defer c.Close()
	buf := make([]byte, 2048)
	for ctx.Err() == nil {
		_ = c.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
		n, _, err := c.ReadFromUDP(buf)
		if err != nil {
			if ne, ok := err.(net.Error); ok && ne.Timeout() {
				continue
			}
			return
		}
		if t, err := Decode(buf[:n]); err == nil && t.Serial == serial {
			select {
			case found <- t:
			default:
			}
			return
		}
	}
}
