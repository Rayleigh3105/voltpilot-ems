package geraeteprofil

import "git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"

// Beitrag is what one device contributes to the site sample. A nil value with
// its meaning in Missing is UNKNOWN - the balance must not treat it as absent
// equipment.
type Beitrag struct {
	PvKw      *float64
	BatteryKw *float64 // + charge
	GridKw    *float64 // + import
	SocPct    *float64
	Missing   map[string]bool
}

// counted names which meanings of a component enter the site sample. A
// consumer sits inside the house load already, so it contributes nothing.
var counted = map[string][]string{
	entities.TypeBatteryHybrid: {Solar, Battery, Soc, Grid},
	entities.TypeProducer:      {Solar},
	entities.TypeGridMeter:     {Grid},
}

// Sum adds the values of one meaning; ok=false when the profile does not carry
// it, known=false when one of its channels has no value right now (a partial
// sum would be a wrong number).
func (p Profile) Sum(meaning string, values map[string]float64) (sum float64, ok, known bool) {
	known = true
	for _, c := range p.Channels {
		if c.Meaning != meaning {
			continue
		}
		ok = true
		v, has := values[c.Slug]
		known = known && has
		sum += v
	}
	return sum, ok, ok && known
}

// Balance folds the fresh channel values of a device of this component type.
func (d Definition) Balance(entityType string, values map[string]float64) Beitrag {
	out := Beitrag{Missing: map[string]bool{}}
	if !d.Counts() {
		return out
	}
	for _, meaning := range counted[entityType] {
		sum, ok, known := d.Profile.Sum(meaning, values)
		if !ok {
			continue
		}
		if !known {
			out.Missing[meaning] = true
			continue
		}
		switch v := sum; meaning {
		case Solar:
			out.PvKw = &v
		case Battery:
			out.BatteryKw = &v
		case Soc:
			out.SocPct = &v
		case Grid:
			out.GridKw = &v
		}
	}
	return out
}

// WallboxChannels adds the values of a charging point under the names the box
// reports them as (charge_state, currents, energy counter, power_kw). A value
// that is unknown stays absent.
func (p Profile) WallboxChannels(into, values map[string]float64) {
	for _, c := range p.Channels {
		name := componentChannels[c.Meaning]
		if c.Meaning == ChargingPower {
			name = "power_kw"
		}
		if v, ok := values[c.Slug]; ok && name != "" {
			into[name] = v
		}
	}
}

// StateWord is the word behind the number a state channel reports.
func StateWord(meaning string, v float64) string {
	words := stateWords[meaning]
	if i := int(v); float64(i) == v && i >= 0 && i < len(words) {
		return words[i]
	}
	return ""
}
