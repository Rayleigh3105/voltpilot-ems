package geraeteprofil

import "git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"

// Beitrag is what one device contributes to the site sample. A nil value with
// its meaning in Missing is UNKNOWN - the balance must not treat it as absent
// equipment.
type Beitrag struct {
	// PvKw is the device's own PV; with SiteTotal the site's sum is in
	// PvSiteKw and SolarSum decides which of the two enters the balance.
	PvKw      *float64
	SiteTotal bool
	PvSiteKw  *float64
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
	// A site total already contains the device's own PV: never add both.
	site := meaning == Solar && p.HasSiteTotal()
	return p.sum(meaning, values, func(c Channel) bool { return !site || c.SiteTotal })
}

// HasSiteTotal reports whether the profile carries the PV sum of the site.
func (p Profile) HasSiteTotal() bool {
	for _, c := range p.Channels {
		if c.SiteTotal {
			return true
		}
	}
	return false
}

// OwnSolar adds the PV the device produces itself, without a site total.
func (p Profile) OwnSolar(values map[string]float64) (sum float64, ok, known bool) {
	return p.sum(Solar, values, func(c Channel) bool { return !c.SiteTotal })
}

func (p Profile) sum(meaning string, values map[string]float64, take func(Channel) bool) (sum float64, ok, known bool) {
	known = true
	for _, c := range p.Channels {
		if c.Meaning != meaning || !take(c) {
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
		if meaning == Solar && d.Profile.HasSiteTotal() {
			out.SiteTotal = true
			if ok && known {
				v := sum
				out.PvSiteKw = &v
			}
			sum, ok, known = d.Profile.OwnSolar(values)
		}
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

// SolarSum folds the PV of the profile devices in their order. otherKw is the
// PV the inverter and the further sources deliver. A site total may contain all
// of that, so it is never added to it: the first device with a total adds only
// what the total has beyond everything else, and nothing when it has less. An
// inverter the total does not know is therefore not counted twice, but the
// total does not grow by it either. adds[i] is what device i contributes, nil
// when it brings no reading.
func SolarSum(devices []Beitrag, otherKw float64) (sum *float64, adds []*float64) {
	adds = make([]*float64, len(devices))
	own := otherKw
	site := -1
	for i, d := range devices {
		if d.PvKw != nil {
			own += *d.PvKw
		}
		if site < 0 && d.PvSiteKw != nil {
			site = i
		}
	}
	for i, d := range devices {
		v := d.PvKw
		if i == site {
			rest := *d.PvSiteKw - own
			if v != nil {
				// own already holds this device's part, the total too.
				rest = *v + max(rest, 0)
			} else {
				rest = max(rest, 0)
			}
			v = &rest
		}
		if v == nil {
			continue
		}
		add, total := *v, *v
		if sum != nil {
			total += *sum
		}
		adds[i], sum = &add, &total
	}
	return sum, adds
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
