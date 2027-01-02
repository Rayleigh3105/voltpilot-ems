package geraeteprofil

import (
	"math"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet"
)

// Request is one Modbus read.
type Request struct {
	Kind    string `json:"kind"`
	Address int    `json:"address"`
	Count   int    `json:"count"`
}

func (r Request) holds(reg modbusgeraet.Register) bool {
	return r.Kind == reg.Kind && reg.Address >= r.Address && reg.Address+reg.Count() <= r.Address+r.Count
}

// Registers returns the registers a channel needs: its value, the ones added
// to it and, where the profile names them, the direction and the scale factor.
func (c Channel) Registers() []modbusgeraet.Register {
	out := []modbusgeraet.Register{c.Register}
	for _, address := range c.Plus {
		reg := c.Register
		reg.Address = address
		out = append(out, reg)
	}
	if c.Direction != nil {
		out = append(out, c.Direction.Register)
	}
	if c.ScaleRegister != nil {
		out = append(out, *c.ScaleRegister)
	}
	return out
}

// Plan returns the requests that read the due channels: a declared block once,
// whatever lies outside every block on its own.
func (p Profile) Plan(due []Channel) []Request {
	var out []Request
	for _, c := range due {
		for _, reg := range c.Registers() {
			want := Request{Kind: reg.Kind, Address: reg.Address, Count: reg.Count()}
			for _, b := range p.Blocks {
				if block := (Request{b.Kind, b.Address, b.Count}); block.holds(reg) {
					want = block
					break
				}
			}
			seen := false
			for _, r := range out {
				seen = seen || r.holds(reg)
			}
			if !seen {
				out = append(out, want)
			}
		}
	}
	return out
}

// Answers are the words the device returned, per request.
type Answers map[Request][]uint16

func (a Answers) words(reg modbusgeraet.Register) ([]uint16, bool) {
	for r, regs := range a {
		if !r.holds(reg) || len(regs) < r.Count {
			continue
		}
		from := reg.Address - r.Address
		return regs[from : from+reg.Count()], true
	}
	return nil, false
}

// raw is the unsigned register content after word order.
func raw(reg modbusgeraet.Register, regs []uint16) int64 {
	if reg.Count() == 1 {
		return int64(regs[0])
	}
	hi, lo := regs[0], regs[1]
	if reg.WordOrder == "little" {
		hi, lo = lo, hi
	}
	return int64(hi)<<16 | int64(lo)
}

// Answered reports whether the device returned every register of the channel.
func (c Channel) Answered(a Answers) bool {
	for _, reg := range c.Registers() {
		if _, ok := a.words(reg); !ok {
			return false
		}
	}
	return true
}

// reading is the words of one of the channel's value registers; ok=false when
// the device did not answer them or says it has no value.
func (c Channel) reading(a Answers, reg modbusgeraet.Register) ([]uint16, bool) {
	regs, ok := a.words(reg)
	if !ok {
		return nil, false
	}
	word := raw(reg, regs)
	for _, none := range c.NoValue {
		if word == none {
			return nil, false
		}
	}
	return regs, true
}

// Value decodes one channel from the answers. A value with a meaning comes in
// the box's units and signs (kW, battery + charge, grid + import). ok=false
// when the device gave no reading, says so with a no-value word, or names a
// direction the profile does not know: unknown is never 0.
func (c Channel) Value(a Answers) (float64, bool) {
	regs, ok := c.reading(a, c.Register)
	if !ok {
		return 0, false
	}
	if words := stateWords[c.Meaning]; words != nil {
		word := raw(c.Register, regs)
		for i, name := range words {
			if contains(c.States[name], int64(word)) {
				return float64(i), true
			}
		}
		return 0, false
	}
	scale, offset := 1.0, 0.0
	if c.Scale != nil {
		scale = *c.Scale
	}
	if c.Offset != nil {
		offset = *c.Offset
	}
	v, ok := modbusgeraet.Decode(c.Register, regs, nil, scale, offset)
	if !ok {
		return 0, false
	}
	for _, address := range c.Plus {
		reg := c.Register
		reg.Address = address
		more, ok := c.reading(a, reg)
		if !ok {
			return 0, false
		}
		part, ok := modbusgeraet.Decode(reg, more, nil, scale, 0)
		if !ok {
			return 0, false
		}
		v += part
	}
	if r := c.ScaleRegister; r != nil {
		sf, ok := a.words(*r)
		// SunSpec: 0x8000 is "not implemented", a factor is -10..10.
		if !ok || int16(sf[0]) < -10 || int16(sf[0]) > 10 {
			return 0, false
		}
		v *= math.Pow10(int(int16(sf[0])))
	}
	if d := c.Direction; d != nil {
		dir, ok := a.words(d.Register)
		if !ok {
			return 0, false
		}
		word := raw(d.Register, dir)
		if d.Register.Bit != nil {
			word = (word >> uint(*d.Register.Bit)) & 1
		} else if d.Register.DataType == "s16" {
			word = int64(int16(uint16(word)))
		} else if d.Register.DataType == "s32" {
			word = int64(int32(uint32(word)))
		}
		if v < 0 {
			v = -v
		}
		switch {
		case contains(d.PositiveWhen, word):
		case contains(d.NegativeWhen, word):
			v = -v
		default:
			return 0, false
		}
	}
	if c.Meaning != "" && (c.Unit == "W" || c.Unit == "Wh") {
		v /= 1000
	}
	if words, directed := directions[c.Meaning]; directed && c.Positive == words[1] {
		v = -v
	}
	if v == 0 {
		v = 0 // no negative zero on the wire
	}
	return v, true
}

func contains(list []int64, v int64) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// Matches evaluates one recognition check against the words read at it.
func (c Check) Matches(regs []uint16) bool {
	if c.Text != "" {
		read := Text(regs)
		if !strings.HasPrefix(read, c.Text) {
			return false
		}
		for _, end := range c.EndsWith {
			if len(read) >= len(end) && strings.EqualFold(read[len(read)-len(end):], end) {
				return true
			}
		}
		return len(c.EndsWith) == 0
	}
	reg := modbusgeraet.Register{Kind: c.Kind, Address: c.Address, DataType: c.DataType}
	if len(regs) < reg.Count() {
		return false
	}
	v, ok := modbusgeraet.Decode(reg, regs, nil, 1, 0)
	if !ok {
		return false
	}
	for _, want := range c.Equals {
		if v == float64(want) {
			return true
		}
	}
	return false
}

// Words is the number of registers a check reads.
func (c Check) Words() int {
	if c.Text != "" {
		return c.Count
	}
	return modbusgeraet.Register{DataType: c.DataType}.Count()
}

// Text reads registers as ASCII, two bytes each, without padding.
func Text(regs []uint16) string {
	var b strings.Builder
	for _, r := range regs {
		for _, c := range []byte{byte(r >> 8), byte(r)} {
			if c == 0 {
				return strings.TrimSpace(b.String())
			}
			if c >= 32 && c < 127 {
				b.WriteByte(c)
			}
		}
	}
	return strings.TrimSpace(b.String())
}
