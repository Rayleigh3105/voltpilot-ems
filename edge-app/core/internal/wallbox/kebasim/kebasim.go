// Package kebasim is a stand-in for a KEBA KeContact P30 c-series over Modbus
// TCP, after the Programmers Guide V 1.07 (catalog/wallboxes): unit id 255,
// FC3 with at most two registers, FC6, write-only registers from 5000 on, and
// the failsafe that takes over once no request arrives for its timeout. A car
// is plugged in and takes whatever current it is given.
//
// Simulator evidence is no hardware acceptance. Whether a real wallbox counts a
// READ as a sign of life is not said in the guide; this one does.
package kebasim

import (
	"encoding/binary"
	"io"
	"net"
	"sync"
	"time"
)

// Anfrage is one request the wallbox received.
type Anfrage struct {
	Am        time.Time
	Schreiben bool
	Register  uint16
	// Wert is the written value, or the number of registers read.
	Wert uint16
}

// Wallbox is the simulated device.
type Wallbox struct {
	ln net.Listener

	mu         sync.Mutex
	produkt    uint32
	firmware   uint32
	stromMa    uint32    // register 5004
	ein        bool      // register 5014
	ausfallMa  uint32    // 5016
	ausfallS   uint32    // 5018
	fest       [2]uint32 // failsafe current and timeout kept over a restart
	zuletzt    time.Time
	ausgeloest bool
	anfragen   []Anfrage
	protokoll  func(Anfrage)
}

// Start listens on addr ("127.0.0.1:0" for a free port). protokoll, if not nil,
// is called with every request.
func Start(addr string, protokoll func(Anfrage)) (*Wallbox, error) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	w := &Wallbox{ln: ln, produkt: 304111, firmware: 0x030A1000, stromMa: 32000, ein: true, protokoll: protokoll}
	go w.serve()
	return w, nil
}

// Addr is the listen address.
func (w *Wallbox) Addr() string { return w.ln.Addr().String() }

// Close stops the server.
func (w *Wallbox) Close() error { return w.ln.Close() }

// Geraet sets the product and firmware registers.
func (w *Wallbox) Geraet(produkt, firmware uint32) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.produkt, w.firmware = produkt, firmware
}

// Neustart is a power cycle: only a saved failsafe and the defaults remain.
func (w *Wallbox) Neustart() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.stromMa, w.ein, w.ausgeloest, w.zuletzt = 32000, true, false, time.Time{}
	w.ausfallMa, w.ausfallS = w.fest[0], w.fest[1]
}

// Anfragen lists every request in order.
func (w *Wallbox) Anfragen() []Anfrage {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]Anfrage(nil), w.anfragen...)
}

// Ladestrom is the current per phase the car draws right now, in mA.
func (w *Wallbox) Ladestrom() uint32 {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.pruefeAusfall(time.Now())
	return w.strom()
}

// pruefeAusfall starts the failsafe once the silence was long enough; it ends
// with the next current written. Caller holds w.mu.
func (w *Wallbox) pruefeAusfall(now time.Time) {
	if w.ausfallS > 0 && !w.zuletzt.IsZero() && now.Sub(w.zuletzt) > time.Duration(w.ausfallS)*time.Second {
		w.ausgeloest = true
	}
}

func (w *Wallbox) grenze() uint32 {
	if w.ausgeloest {
		return w.ausfallMa
	}
	return w.stromMa
}

func (w *Wallbox) strom() uint32 {
	if !w.ein {
		return 0
	}
	return w.grenze()
}

func (w *Wallbox) lesen(register uint16) (uint32, bool) {
	laedt := w.strom() >= 6000
	strom := uint32(0)
	if laedt {
		strom = w.strom()
	}
	switch register {
	case 1000:
		if laedt {
			return 3, true
		}
		return 5, true
	case 1004:
		return 7, true
	case 1008, 1010, 1012:
		return strom, true
	case 1014:
		return 12345678, true
	case 1016:
		return w.produkt, true
	case 1018:
		return w.firmware, true
	case 1020:
		return strom * 690, true // three phases at 230 V, in mW
	case 1036:
		return 1234560, true // 0.1 Wh
	case 1100:
		return w.grenze(), true
	case 1600:
		return w.ausfallMa, true
	case 1602:
		return w.ausfallS, true
	}
	return 0, false
}

func (w *Wallbox) schreiben(register uint16, v uint32) bool {
	switch register {
	case 5004:
		if v < 6000 || v > 63000 {
			return false
		}
		w.stromMa, w.ausgeloest = v, false
	case 5014:
		if v > 1 {
			return false
		}
		w.ein = v == 1
	case 5016:
		if v != 0 && (v < 6000 || v > 32000) {
			return false
		}
		w.ausfallMa = v
	case 5018:
		if v != 0 && (v < 5 || v > 600) {
			return false
		}
		w.ausfallS = v
	case 5020:
		if v != 1 {
			return false
		}
		w.fest = [2]uint32{w.ausfallMa, w.ausfallS}
	default:
		return false
	}
	return true
}

func (w *Wallbox) serve() {
	for {
		c, err := w.ln.Accept()
		if err != nil {
			return
		}
		go w.handle(c)
	}
}

func (w *Wallbox) handle(c net.Conn) {
	defer c.Close()
	for {
		kopf := make([]byte, 7)
		if _, err := io.ReadFull(c, kopf); err != nil {
			return
		}
		n := int(binary.BigEndian.Uint16(kopf[4:]))
		if n < 2 || n > 254 {
			return
		}
		pdu := make([]byte, n-1)
		if _, err := io.ReadFull(c, pdu); err != nil {
			return
		}
		if kopf[6] != 255 || len(pdu) != 5 {
			return
		}
		antwort := w.antworte(pdu)
		binary.BigEndian.PutUint16(kopf[4:], uint16(len(antwort)+1))
		if _, err := c.Write(append(kopf, antwort...)); err != nil {
			return
		}
	}
}

func (w *Wallbox) antworte(pdu []byte) []byte {
	register, wert := binary.BigEndian.Uint16(pdu[1:]), binary.BigEndian.Uint16(pdu[3:])
	now := time.Now()
	a := Anfrage{Am: now, Schreiben: pdu[0] == 6, Register: register, Wert: wert}
	w.mu.Lock()
	defer w.mu.Unlock()
	w.pruefeAusfall(now)
	w.zuletzt = now
	w.anfragen = append(w.anfragen, a)
	if w.protokoll != nil {
		w.protokoll(a)
	}
	switch pdu[0] {
	case 3:
		v, ok := w.lesen(register)
		if !ok || wert != 2 {
			return []byte{0x83, 2}
		}
		return binary.BigEndian.AppendUint32([]byte{3, 4}, v)
	case 6:
		if !w.schreiben(register, uint32(wert)) {
			return []byte{0x86, 3}
		}
		return pdu
	}
	return []byte{pdu[0] | 0x80, 1}
}
