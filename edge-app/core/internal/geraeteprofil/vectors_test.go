package geraeteprofil

import (
	"encoding/json"
	"math"
	"os"
	"slices"
	"testing"
)

// Intent: one format for every brand (docs/contracts/v2/geraeteprofil.md) -
// the profile only reads, "no reading" is never 0, and values of a series that
// is unproven or was answered "Nein" stay out of the energy balance.
const vektorPfad = "../../../../docs/contracts/v2/geraeteprofil-vectors.json"

type vektoren struct {
	Profile json.RawMessage `json:"profile"`
	Rules   []struct {
		Name    string          `json:"name"`
		Profile json.RawMessage `json:"profile"`
		Codes   []string        `json:"codes"`
	} `json:"rules"`
	Plan []struct {
		Name     string    `json:"name"`
		Due      []string  `json:"due"`
		Requests []Request `json:"requests"`
	} `json:"plan"`
	Decode []struct {
		Name    string `json:"name"`
		Answers []struct {
			Request
			Words []uint16 `json:"words"`
		} `json:"answers"`
		Values map[string]*float64 `json:"values"`
	} `json:"decode"`
	Balance []struct {
		Name       string              `json:"name"`
		EntityType string              `json:"entity_type"`
		Vergleich  string              `json:"vergleich"`
		Proven     bool                `json:"proven"`
		Values     map[string]float64  `json:"values"`
		Expect     map[string]*float64 `json:"expect"`
		Missing    []string            `json:"missing"`
	} `json:"balance"`
	Scaled []struct {
		Name    string  `json:"name"`
		Channel Channel `json:"channel"`
		Answers []struct {
			Request
			Words []uint16 `json:"words"`
		} `json:"answers"`
		Value *float64 `json:"value"`
	} `json:"scaled"`
	SolarSum []struct {
		Name    string  `json:"name"`
		OtherKw float64 `json:"other_kw"`
		Devices []struct {
			PvKw     *float64 `json:"pv_kw"`
			PvSiteKw *float64 `json:"pv_site_kw"`
		} `json:"devices"`
		Adds []*float64 `json:"adds"`
		Sum  *float64   `json:"sum"`
	} `json:"solar_sum"`
}

func laden(t *testing.T) (vektoren, Profile) {
	t.Helper()
	raw, err := os.ReadFile(vektorPfad)
	if err != nil {
		t.Fatal(err)
	}
	var v vektoren
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	p, fehler := Lies(v.Profile)
	if len(fehler) > 0 {
		t.Fatalf("example profile refused: %v", fehler)
	}
	return v, p
}

func TestRegeln(t *testing.T) {
	v, _ := laden(t)
	for _, f := range v.Rules {
		_, fehler := Lies(f.Profile)
		got := []string{}
		for _, e := range fehler {
			got = append(got, e.Code)
		}
		slices.Sort(got)
		if got = slices.Compact(got); !slices.Equal(got, f.Codes) {
			t.Errorf("%s: codes %v, want %v", f.Name, fehler, f.Codes)
		}
	}
}

func TestPlanUndWerte(t *testing.T) {
	v, p := laden(t)
	for _, f := range v.Plan {
		var due []Channel
		for _, c := range p.Channels {
			if slices.Contains(f.Due, c.Slug) {
				due = append(due, c)
			}
		}
		if got := p.Plan(due); !slices.Equal(got, f.Requests) {
			t.Errorf("%s: requests %v, want %v", f.Name, got, f.Requests)
		}
	}
	for _, f := range v.Decode {
		answers := Answers{}
		for _, a := range f.Answers {
			answers[a.Request] = a.Words
		}
		for _, c := range p.Channels {
			want, named := f.Values[c.Slug]
			if !named {
				continue
			}
			got, ok := c.Value(answers)
			if ok != (want != nil) || (ok && math.Abs(got-*want) > 1e-9) {
				t.Errorf("%s / %s: %v (ok=%v), want %v", f.Name, c.Slug, got, ok, deref(want))
			}
		}
	}
}

func TestBilanz(t *testing.T) {
	v, p := laden(t)
	for _, f := range v.Balance {
		d := Definition{Vergleich: f.Vergleich, Profile: p}
		if f.Proven {
			d.Profile.Bench = []Bench{{Model: "SH10RT", Firmware: "SAPPHIRE-H_01", Date: "2027-01-01", Result: "passed"}}
		}
		got := d.Balance(f.EntityType, f.Values)
		for key, value := range map[string]*float64{"pv_kw": got.PvKw, "battery_kw": got.BatteryKw, "grid_kw": got.GridKw, "soc_pct": got.SocPct} {
			want := f.Expect[key]
			if (value == nil) != (want == nil) || (value != nil && math.Abs(*value-*want) > 1e-9) {
				t.Errorf("%s / %s: %v, want %v", f.Name, key, deref(value), deref(want))
			}
		}
		missing := []string{}
		for m := range got.Missing {
			missing = append(missing, m)
		}
		slices.Sort(missing)
		if !slices.Equal(missing, f.Missing) {
			t.Errorf("%s: missing %v, want %v", f.Name, missing, f.Missing)
		}
	}
}

func deref(v *float64) any {
	if v == nil {
		return nil
	}
	return *v
}

// Intent (VOE-608): a value never counts twice. A device's PV total of the
// whole site may contain inverters that are read on their own as well; and a
// scale factor the device keeps in a register is read, not assumed.
func TestAnlagensumme(t *testing.T) {
	v, _ := laden(t)
	if len(v.SolarSum) == 0 {
		t.Fatal("no solar_sum vectors")
	}
	for _, f := range v.SolarSum {
		var devices []Beitrag
		for _, d := range f.Devices {
			devices = append(devices, Beitrag{PvKw: d.PvKw, PvSiteKw: d.PvSiteKw})
		}
		sum, adds := SolarSum(devices, f.OtherKw)
		if !gleich(sum, f.Sum) {
			t.Errorf("%s: sum %v, want %v", f.Name, deref(sum), deref(f.Sum))
		}
		for i := range f.Adds {
			if !gleich(adds[i], f.Adds[i]) {
				t.Errorf("%s: device %d adds %v, want %v", f.Name, i, deref(adds[i]), deref(f.Adds[i]))
			}
		}
	}
}

func TestSkalierungAusRegister(t *testing.T) {
	v, _ := laden(t)
	if len(v.Scaled) == 0 {
		t.Fatal("no scaled vectors")
	}
	for _, f := range v.Scaled {
		answers := Answers{}
		for _, a := range f.Answers {
			answers[a.Request] = a.Words
		}
		got, ok := f.Channel.Value(answers)
		if ok != (f.Value != nil) || (ok && math.Abs(got-*f.Value) > 1e-9) {
			t.Errorf("%s: %v (ok=%v), want %v", f.Name, got, ok, deref(f.Value))
		}
	}
}

func gleich(a, b *float64) bool {
	return (a == nil) == (b == nil) && (a == nil || math.Abs(*a-*b) <= 1e-9)
}

// VOE-639: "Gerätesuche über Modellname ... unbekannte Geräte ablehnen". The
// model names are the ones the public FOX ESS integrations know; H3 Pro and the
// older H3 share the prefix and must not match the Smart recognition.
func TestModellnameMitEnde(t *testing.T) {
	check := Check{Kind: "holding", Address: 39002, Count: 16, Text: "H3-", EndsWith: []string{"-Smart"}}
	for name, want := range map[string]bool{"H3-10.0-Smart": true, "H3-8.0-SMART": true,
		"H3-Pro-20.0": false, "H3-12.0-E": false, "H3-10.0-M": false, "H3-": false} {
		regs := make([]uint16, check.Count)
		for i := 0; i < len(name); i++ {
			regs[i/2] |= uint16(name[i]) << (8 * (1 - i%2))
		}
		if got := check.Matches(regs); got != want {
			t.Errorf("%s: %v, want %v", name, got, want)
		}
	}
}
