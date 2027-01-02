package agent

// E3/DC and Anker SOLIX are read through their shipped profiles: solar, storage,
// grid, consumption and state of charge with the maker's signs and word order,
// on both box kinds, without any write. An AC coupled Solarbank reports no solar
// of its own, and that stays absent, not 0 (the ask to read E3/DC and Anker).
// Simulator evidence, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

func gpMitgeliefert(t *testing.T, datei string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile("../../../../services/api/src/main/resources/componenttemplates/profile/" + datei)
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Profile map[string]any `json:"profile"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v.Profile
}

func TestE3dcAndAnkerReadIntoTheSiteSampleOnBothBoxKinds(t *testing.T) {
	cases := []struct {
		datei string
		// Words as the device sends them, by wire address.
		holding, input map[uint16][]uint16
		want           map[string]float64
		keinSolar      bool
	}{
		// 4200 W solar, charging 1500 W, house 1900 W, feeding in 800 W; low word first.
		{datei: "e3dc_s10.json",
			holding: map[uint16][]uint16{40067: {4200, 0}, 40069: {1500, 0}, 40071: {1900, 0},
				40073: {0xFCE0, 0xFFFF}, 40075: {0, 0}, 40082: {63}},
			want: map[string]float64{"pv_power_kw": 4.2, "power_kw": -0.8, "load_kw": 1.9, "soc_pct": 63}},
		// 6300 W solar, charging 2500 W, house 800 W, feeding in 3000 W; low word first.
		{datei: "anker_x1.json",
			input: map[uint16][]uint16{10002: {6300, 0}, 10004: {0, 0}, 10008: {0xF63C, 0xFFFF},
				10010: {800, 0}, 10012: {0xF448, 0xFFFF}, 10014: {48}},
			want: map[string]float64{"pv_power_kw": 6.3, "power_kw": -3, "load_kw": 0.8, "soc_pct": 48}},
		// 2200 W solar, charging 1000 W, house 500 W, feeding in 700 W; high word first.
		{datei: "anker_solarbank_max.json",
			input: map[uint16][]uint16{10002: {0, 2200}, 10004: {0, 0}, 10008: {0xFFFF, 0xFC18},
				10010: {0, 500}, 10012: {0xFFFF, 0xFD44}, 10014: {81}},
			want: map[string]float64{"pv_power_kw": 2.2, "power_kw": -0.7, "load_kw": 0.5, "soc_pct": 81}},
		// AC coupled: discharging 600 W, drawing 300 W. The register of its own solar
		// holds 0 and must not become a measured 0, and without a solar reading the
		// box derives no house load from the rest.
		{datei: "anker_solarbank_max_ac.json",
			input: map[uint16][]uint16{10002: {0, 0}, 10004: {0, 0}, 10008: {0, 600},
				10010: {0, 900}, 10012: {0, 300}, 10014: {37}},
			want:      map[string]float64{"power_kw": 0.3, "soc_pct": 37},
			keinSolar: true},
	}
	for _, c := range cases {
		for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtDocker} {
			t.Run(c.datei+"/"+boxArt, func(t *testing.T) {
				sim, err := geraetsim.Start("127.0.0.1:0")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = sim.Close() })
				for from, words := range c.holding {
					for i, w := range words {
						sim.Holding(from+uint16(i), w)
					}
				}
				for from, words := range c.input {
					for i, w := range words {
						sim.Input(from+uint16(i), w)
					}
				}
				a := gpBox(t, boxArt, gpPush(t, sim, gpMitgeliefert(t, c.datei), "ja"))

				a.runGeraeteprofilPoll(context.Background(), time.Now())

				m := entnimm(t, a)
				for channel, want := range c.want {
					if got, has := m[channel]; !has || !nahe(got, want) {
						t.Errorf("%s = %v (present=%v), want %v; sample %v", channel, got, has, want, m)
					}
				}
				for _, absent := range []string{"pv_power_kw", "load_kw"} {
					if got, has := m[absent]; c.keinSolar && has {
						t.Errorf("%s = %v, want no value for an AC coupled device", absent, got)
					}
				}
				if w := sim.Geschrieben(); len(w) != 0 {
					t.Fatalf("the box wrote: %v", w)
				}
			})
		}
	}
}
