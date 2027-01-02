// Package geraeteprofil is the PURE half of a Geräteprofil
// (docs/contracts/v2/geraeteprofil.md): a device described as a checked data
// set - what each register means for the energy balance - instead of a driver
// written for it. It parses and checks the profile, plans the read requests,
// decodes the answers and says what a device contributes to the balance.
// Shared vectors: docs/contracts/v2/geraeteprofil-vectors.json (the API holds
// the twin of the rules).
//
// A profile can only read. The format has no field for a write address and an
// unknown field refuses the whole profile, so no later cloud can smuggle one
// past an older box.
//
// It touches nothing - no socket, no clock. agent/geraeteprofil.go owns the
// connection.
package geraeteprofil

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
)

// Communication is the driver word of a component that is read by its profile.
const Communication = "modbus_profil"

// Capability is the word a box reports when it reads profiles.
const Capability = "geraeteprofil"

// Limits of one profile.
const (
	MaxChannels = 64
	MaxBlocks   = 16
	// MaxMeaningIntervalS: a value in the balance is read often enough to stay
	// fresh (the box counts a reading for 60 s only).
	MaxMeaningIntervalS = 30
	MaxBlockCount       = 125 // one Modbus read request
	MaxGapMs            = 10000
	MaxNoValues         = 8
	MaxPlus             = 3
	MaxChecks           = 4
	MaxTextCount        = 32
	MaxEndings          = 4
	MaxBench            = 100
)

// The meanings a value may carry.
const (
	Solar        = "solar"
	Battery      = "battery"
	Grid         = "grid"
	Consumption  = "consumption"
	Soc          = "soc"
	HeatingPower = "heating_power"
	Temperature  = "temperature"

	// The wallbox meanings.
	ChargeState   = "charge_state"
	PlugState     = "plug_state"
	ChargingPower = "charging_power"
	CurrentL1     = "current_l1"
	CurrentL2     = "current_l2"
	CurrentL3     = "current_l3"
	EnergyTotal   = "energy_total"
)

// stateWords are the words a state meaning maps raw register values onto. The
// position in the list is the number the channel reports.
var stateWords = map[string][]string{
	ChargeState: {"starting", "not_ready", "waiting", "charging", "error", "paused"},
	PlugState:   {"free", "cable", "vehicle"},
}

// componentChannels are the channel names the box itself reports a wallbox
// value under, per meaning (charging_power becomes power_kw).
var componentChannels = map[string]string{
	ChargeState: "charge_state",
	PlugState:   "plug_state",
	CurrentL1:   "charge_current_l1_a",
	CurrentL2:   "charge_current_l2_a",
	CurrentL3:   "charge_current_l3_a",
	EnergyTotal: "energy_kwh",
}

// The answers to "do the values match the device's own display?".
const (
	VergleichOffen = ""
	VergleichJa    = "ja"
	VergleichNein  = "nein"
)

// directions names the words `positive` may take per meaning; the first is the
// canonical sign of the box (battery + charge, grid + import).
var directions = map[string][]string{
	Battery: {"charge", "discharge"},
	Grid:    {"import", "export"},
}

// once are the meanings a device carries at most one value of.
var once = map[string]bool{Soc: true, Temperature: true, ChargeState: true, PlugState: true,
	ChargingPower: true, CurrentL1: true, CurrentL2: true, CurrentL3: true, EnergyTotal: true}

// validStates: a state meaning needs its map, every other value must not have
// one; each word is known and no raw value means two of them.
func validStates(c Channel) bool {
	words := stateWords[c.Meaning]
	if words == nil {
		return c.States == nil
	}
	if len(c.States) == 0 || isFloat(c.Register.DataType) || c.Scale != nil || c.Offset != nil {
		return false
	}
	seen := map[int64]bool{}
	for word, raws := range c.States {
		if !slices.Contains(words, word) || len(raws) == 0 {
			return false
		}
		for _, raw := range raws {
			if seen[raw] {
				return false
			}
			seen[raw] = true
		}
	}
	return true
}

var (
	slugRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
	dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// reserved are the channel names of the site sample and its composed
// components; a profile slug must not shadow them.
var reserved = map[string]bool{"power_kw": true, "pv_power_kw": true, "battery_power_kw": true,
	"soc_pct": true, "load_kw": true, "grid_limit_kw": true,
	"charge_state": true, "plug_state": true,
	"charge_current_l1_a": true, "charge_current_l2_a": true, "charge_current_l3_a": true}

// Richtung is the direction of a value read from a second register.
type Richtung struct {
	Register     modbusgeraet.Register `json:"register"`
	PositiveWhen []int64               `json:"positive_when"`
	NegativeWhen []int64               `json:"negative_when"`
}

// Channel is one read value.
type Channel struct {
	Slug            string                `json:"slug"`
	Label           string                `json:"label"`
	Unit            string                `json:"unit"`
	Register        modbusgeraet.Register `json:"register"`
	Scale           *float64              `json:"scale,omitempty"`
	Offset          *float64              `json:"offset,omitempty"`
	MinReadInterval int                   `json:"min_read_interval_s,omitempty"`
	Meaning         string                `json:"meaning,omitempty"`
	Positive        string                `json:"positive,omitempty"`
	// NoValue are the raw words (unsigned, after word order) by which the
	// device says "no reading"; such a value is absent, never 0.
	NoValue []int64 `json:"no_value,omitempty"`
	// Plus are further register addresses of the same kind, type, word order and
	// scale, added to the value: a meter that counts per tariff. Energy counters
	// only, so that it is no second way to sum powers.
	Plus      []int     `json:"plus,omitempty"`
	Direction *Richtung `json:"direction,omitempty"`
	// ScaleRegister holds the power of ten the value is multiplied with (a
	// SunSpec scale factor); the device may change it with its software.
	ScaleRegister *modbusgeraet.Register `json:"scale_register,omitempty"`
	// SiteTotal marks the PV sum of the whole site: it contains inverters that
	// may be read on their own as well, so it counts only while none delivers.
	SiteTotal bool `json:"site_total,omitempty"`
	// States maps the words of a state meaning (stateWords) onto the raw
	// register values that mean them.
	States map[string][]int64 `json:"states,omitempty"`
}

// Block is a register range read with one request.
type Block struct {
	Kind    string `json:"kind"`
	Address int    `json:"address"`
	Count   int    `json:"count"`
}

// Check is one condition of the recognition: a number among Equals, or a text
// starting with Text. Series whose model names differ only at the end (a rating
// sits in between) narrow the text with EndsWith.
type Check struct {
	Kind     string  `json:"kind"`
	Address  int     `json:"address"`
	DataType string  `json:"data_type,omitempty"`
	Equals   []int64 `json:"equals,omitempty"`
	Count    int     `json:"count,omitempty"`
	Text     string  `json:"text,omitempty"`
	// EndsWith lists the allowed endings of the text, any letter case.
	EndsWith []string `json:"ends_with,omitempty"`
}

// TextRegister is a model name or serial number held in registers.
type TextRegister struct {
	Kind    string `json:"kind"`
	Address int    `json:"address"`
	Count   int    `json:"count"`
}

// Detect tells the device search how to recognise the series.
type Detect struct {
	Port   int           `json:"port"`
	UnitID int           `json:"unit_id"`
	Checks []Check       `json:"checks"`
	Model  *TextRegister `json:"model,omitempty"`
	Serial *TextRegister `json:"serial,omitempty"`
}

// Bench is one test of the series on real hardware. It holds no customer data.
type Bench struct {
	Model    string `json:"model"`
	Firmware string `json:"firmware"`
	Date     string `json:"date"`
	Result   string `json:"result"`
}

// Profile is the checked data set of one series.
type Profile struct {
	SchemaVersion   string    `json:"schema_version"`
	MinRequestGapMs int       `json:"min_request_gap_ms,omitempty"`
	Blocks          []Block   `json:"blocks,omitempty"`
	Channels        []Channel `json:"channels"`
	Detect          *Detect   `json:"detect,omitempty"`
	Bench           []Bench   `json:"bench,omitempty"`
}

// Definition is a profile device as the cloud stores it in driver.connection.
type Definition struct {
	IP        string
	Port      int
	UnitID    int
	Vergleich string
	Profile   Profile
}

// Fehler is one refusal of the rules: a stable code and where it sits.
type Fehler struct {
	Code string
	Wo   string
}

func (f Fehler) Error() string { return f.Code + " (" + f.Wo + ")" }

// The refusal codes (geraeteprofil-vectors.json).
const (
	ErrFormat    = "format" // unreadable, or a field the format does not have
	ErrVersion   = "version"
	ErrTransport = "transport"
	ErrGap       = "gap"
	ErrBlock     = "block"
	ErrCount     = "channel_count"
	ErrSlug      = "channel_slug"
	ErrRegister  = "register"
	ErrScale     = "scale"
	ErrInterval  = "read_interval"
	ErrMeaning   = "meaning"
	ErrPositive  = "positive"
	ErrUnit      = "unit"
	ErrTwice     = "meaning_twice"
	ErrDirection = "direction"
	ErrNoValue   = "no_value"
	ErrPlus      = "plus"
	ErrDetect    = "detect"
	ErrBench     = "bench"
	ErrSiteTotal = "site_total"
	ErrStates    = "states"
)

// Lies reads and checks a profile.
func Lies(raw json.RawMessage) (Profile, []Fehler) {
	var p Profile
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return p, []Fehler{{ErrFormat, err.Error()}}
	}
	return p, Pruefe(p)
}

// LiesDefinition reads driver.connection (or the connection of a connection
// test): the address fields, the customer's comparison answer and the profile.
func LiesDefinition(raw json.RawMessage) (Definition, []Fehler) {
	var c struct {
		IP        string          `json:"ip"`
		Port      *int            `json:"port"`
		UnitID    *int            `json:"unit_id"`
		Vergleich string          `json:"vergleich"`
		Profil    json.RawMessage `json:"profil"`
	}
	if err := json.Unmarshal(raw, &c); err != nil || len(c.Profil) == 0 {
		return Definition{}, []Fehler{{ErrFormat, "connection"}}
	}
	d := Definition{IP: strings.TrimSpace(c.IP), Port: 502, UnitID: 1, Vergleich: c.Vergleich}
	if c.Port != nil {
		d.Port = *c.Port
	}
	if c.UnitID != nil {
		d.UnitID = *c.UnitID
	}
	var fehler []Fehler
	d.Profile, fehler = Lies(c.Profil)
	if !probe.IsPrivateHost(d.IP) || d.Port < 1 || d.Port > 65535 || d.UnitID < 0 || d.UnitID > 255 {
		fehler = append(fehler, Fehler{ErrTransport, "connection"})
	}
	return d, fehler
}

// AusEntity reads the profile device of a registry entity; ok=false for every
// other entity, with the refusals when it is one but breaks a rule.
func AusEntity(e entities.Entity) (def Definition, quelle string, fehler []Fehler, ok bool) {
	if len(e.Driver) == 0 {
		return Definition{}, "", nil, false
	}
	var drv struct {
		Communication string          `json:"communication"`
		Connection    json.RawMessage `json:"connection"`
	}
	if json.Unmarshal(e.Driver, &drv) != nil || drv.Communication != Communication {
		return Definition{}, "", nil, false
	}
	def, fehler = LiesDefinition(drv.Connection)
	return def, string(drv.Connection), fehler, len(fehler) == 0
}

// Proven reports whether the series has passed on real hardware.
func (p Profile) Proven() bool {
	for _, b := range p.Bench {
		if b.Result == "passed" {
			return true
		}
	}
	return false
}

// Counts reports whether the device's values may enter the energy balance: a
// "Nein" keeps them out, and an unproven series needs the customer's "Ja".
func (d Definition) Counts() bool {
	if d.Vergleich == VergleichNein {
		return false
	}
	return d.Profile.Proven() || d.Vergleich == VergleichJa
}

// Pruefe applies the rules to a parsed profile and collects ALL refusals.
func Pruefe(p Profile) []Fehler {
	var out []Fehler
	fehl := func(code, wo string) { out = append(out, Fehler{code, wo}) }

	if p.SchemaVersion != "1.0" {
		fehl(ErrVersion, "schema_version")
	}
	if p.MinRequestGapMs < 0 || p.MinRequestGapMs > MaxGapMs {
		fehl(ErrGap, "min_request_gap_ms")
	}
	if len(p.Blocks) > MaxBlocks {
		fehl(ErrBlock, "blocks")
	}
	for i, b := range p.Blocks {
		if !registerKind(b.Kind) || b.Address < 0 || b.Count < 1 || b.Count > MaxBlockCount || b.Address+b.Count > 65536 {
			fehl(ErrBlock, fmt.Sprintf("blocks[%d]", i))
		}
	}
	if len(p.Channels) < 1 || len(p.Channels) > MaxChannels {
		fehl(ErrCount, "channels")
	}
	// energy_kwh is the import counter of a meter. It is taken only where the box
	// composes it itself, from a charging point's energy_total.
	composesEnergy := slices.ContainsFunc(p.Channels, func(c Channel) bool { return c.Meaning == EnergyTotal })
	slugs := map[string]bool{}
	single := map[string]bool{}
	for i, c := range p.Channels {
		wo := fmt.Sprintf("channels[%d]", i)
		if !slugRe.MatchString(c.Slug) || slugs[c.Slug] || reserved[c.Slug] ||
			composesEnergy && c.Slug == componentChannels[EnergyTotal] {
			fehl(ErrSlug, wo)
		}
		slugs[c.Slug] = true
		if !validRegister(c.Register) {
			fehl(ErrRegister, wo)
		}
		if c.Scale != nil && (*c.Scale == 0 || math.IsInf(*c.Scale, 0)) {
			fehl(ErrScale, wo)
		}
		if r := c.ScaleRegister; r != nil && (!validRegister(*r) || r.DataType != "s16" || r.Bit != nil) {
			fehl(ErrScale, wo)
		}
		if c.SiteTotal && c.Meaning != Solar {
			fehl(ErrSiteTotal, wo)
		}
		if c.MinReadInterval != 0 && c.MinReadInterval < modbusgeraet.MinReadIntervalS ||
			c.Meaning != "" && c.MinReadInterval > MaxMeaningIntervalS {
			fehl(ErrInterval, wo)
		}
		// Four words have no place in no_value; such a value reports "nothing" as NaN.
		if len(c.NoValue) > MaxNoValues || c.Register.Count() == 4 && len(c.NoValue) > 0 {
			fehl(ErrNoValue, wo)
		}
		for _, raw := range c.NoValue {
			if raw < 0 || raw > math.MaxUint32 || (c.Register.Count() == 1 && raw > math.MaxUint16) {
				fehl(ErrNoValue, wo)
			}
		}
		if !validStates(c) {
			fehl(ErrStates, wo)
		}
		if c.Plus != nil && !validPlus(c) {
			fehl(ErrPlus, wo)
		}
		words, directed := directions[c.Meaning]
		switch c.Meaning {
		case "":
		case Solar, Consumption, HeatingPower, Battery, Grid:
			if c.Unit != "W" && c.Unit != "kW" {
				fehl(ErrUnit, wo)
			}
		case ChargingPower:
			if c.Unit != "W" && c.Unit != "kW" {
				fehl(ErrUnit, wo)
			}
		case CurrentL1, CurrentL2, CurrentL3:
			if c.Unit != "A" {
				fehl(ErrUnit, wo)
			}
		case EnergyTotal:
			if c.Unit != "Wh" && c.Unit != "kWh" {
				fehl(ErrUnit, wo)
			}
		case ChargeState, PlugState:
			if c.Unit != "" {
				fehl(ErrUnit, wo)
			}
		case Soc:
			if c.Unit != "%" {
				fehl(ErrUnit, wo)
			}
		case Temperature:
			if c.Unit != "°C" {
				fehl(ErrUnit, wo)
			}
		default:
			fehl(ErrMeaning, wo)
		}
		if once[c.Meaning] && single[c.Meaning] {
			fehl(ErrTwice, wo)
		}
		single[c.Meaning] = true
		if directed != (c.Positive != "") || (directed && c.Positive != words[0] && c.Positive != words[1]) {
			fehl(ErrPositive, wo)
		}
		if r := c.Direction; r != nil {
			if !directed || !validRegister(r.Register) || isFloat(r.Register.DataType) ||
				len(r.PositiveWhen) == 0 || len(r.NegativeWhen) == 0 || overlap(r.PositiveWhen, r.NegativeWhen) {
				fehl(ErrDirection, wo)
			}
		}
	}
	if d := p.Detect; d != nil && !ValidDetect(*d) {
		fehl(ErrDetect, "detect")
	}
	if len(p.Bench) > MaxBench {
		fehl(ErrBench, "bench")
	}
	for i, b := range p.Bench {
		if b.Model == "" || b.Firmware == "" || !dateRe.MatchString(b.Date) || (b.Result != "passed" && b.Result != "failed") {
			fehl(ErrBench, fmt.Sprintf("bench[%d]", i))
		}
	}
	return out
}

// validPlus: an energy counter (kWh, no meaning) with one to MaxPlus further registers.
func validPlus(c Channel) bool {
	if c.Unit != "kWh" || c.Meaning != "" || c.Direction != nil || c.Register.Bit != nil ||
		len(c.Plus) < 1 || len(c.Plus) > MaxPlus {
		return false
	}
	for _, address := range c.Plus {
		reg := c.Register
		reg.Address = address
		if !validRegister(reg) {
			return false
		}
	}
	return true
}

func isFloat(dataType string) bool { return strings.HasPrefix(dataType, "float") }

func registerKind(k string) bool { return k == "holding" || k == "input" }

func validRegister(r modbusgeraet.Register) bool {
	switch r.DataType {
	case "", "u16", "s16", "u32", "s32", "float32", "float64":
	default:
		return false
	}
	switch r.WordOrder {
	case "", "big", "little":
	default:
		return false
	}
	if r.Bit != nil && (*r.Bit < 0 || *r.Bit > 15 || r.Count() != 1) {
		return false
	}
	return registerKind(r.Kind) && r.Address >= 0 && r.Address+r.Count() <= 65536
}

// ValidDetect applies the rules of a recognition block.
func ValidDetect(d Detect) bool {
	if d.Port < 1 || d.Port > 65535 || d.UnitID < 0 || d.UnitID > 255 || len(d.Checks) < 1 || len(d.Checks) > MaxChecks {
		return false
	}
	text := func(kind string, address, count int) bool {
		return registerKind(kind) && address >= 0 && count >= 1 && count <= MaxTextCount && address+count <= 65536
	}
	for _, c := range d.Checks {
		switch {
		case c.Text != "":
			if len(c.Equals) > 0 || c.DataType != "" || !text(c.Kind, c.Address, c.Count) || len(c.Text) > 2*c.Count ||
				len(c.EndsWith) > MaxEndings {
				return false
			}
			for _, end := range c.EndsWith {
				if end == "" || len(end) > 2*c.Count {
					return false
				}
			}
		case len(c.Equals) > 0:
			if c.Count != 0 || len(c.EndsWith) > 0 || isFloat(c.DataType) ||
				!validRegister(modbusgeraet.Register{Kind: c.Kind, Address: c.Address, DataType: c.DataType}) {
				return false
			}
		default:
			return false
		}
	}
	for _, t := range []*TextRegister{d.Model, d.Serial} {
		if t != nil && !text(t.Kind, t.Address, t.Count) {
			return false
		}
	}
	return true
}

func overlap(a, b []int64) bool {
	for _, x := range a {
		for _, y := range b {
			if x == y {
				return true
			}
		}
	}
	return false
}

// IstProfil reports whether the entity is read by a profile, whether or not
// the box accepts its definition.
func IstProfil(e entities.Entity) bool {
	var drv struct {
		Communication string `json:"communication"`
	}
	return len(e.Driver) > 0 && json.Unmarshal(e.Driver, &drv) == nil && drv.Communication == Communication
}

// Has reports whether the profile carries a value of this meaning.
func (p Profile) Has(meaning string) bool {
	for _, c := range p.Channels {
		if c.Meaning == meaning {
			return true
		}
	}
	return false
}
