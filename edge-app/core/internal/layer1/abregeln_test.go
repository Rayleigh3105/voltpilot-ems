package layer1

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/localbus"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
)

// The Fronius curtailment end to end over the local bus: a SunSpec device
// (models 1, 103, 120, 123 at 40000) behind the one-client write device.

func froniusSunspec(g *schreibGeraet) {
	g.mu.Lock()
	defer g.mu.Unlock()
	put := func(a, v uint16) { g.regs[a] = v }
	put(40000, 0x5375)
	put(40001, 0x6e53)
	put(40002, 1)
	put(40003, 66)
	put(40070, 103)
	put(40071, 50)
	put(40122, 120)
	put(40123, 26)
	put(40125, 27000) // WRtg 27 kW, SF 0
	put(40150, 123)
	put(40151, 24)
	put(40155, 10000)  // WMaxLimPct 100 %
	put(40173, 0xfffe) // WMaxLimPct_SF -2
	put(40176, 0xffff)
}

func abregelRig(t *testing.T, netz *simnetz.Speicher) (*rig, *busLog, *schreibGeraet) {
	return abregelRigKomm(t, netz, "fronius_sunspec")
}

// abregelRigKomm selects the given communication for the SunSpec source;
// sunspec_tcp (generic SunSpec, sunspec.go) reaches the same gate as
// fronius_sunspec but carries no entry in freigaben, so it stays useful to
// prove the gate still blocks after fronius_sunspec was released.
func abregelRigKomm(t *testing.T, netz *simnetz.Speicher, komm string) (*rig, *busLog, *schreibGeraet) {
	t.Helper()
	g := startSchreibGeraet(t, netz)
	froniusSunspec(g)
	r := newRig(t, netz, Options{Poll: time.Hour, SourcesPoll: time.Hour, SourcesFirstPoll: time.Hour})
	l := r.listen(localbus.TopicControlReadback)
	if err := r.bus.Publish(TopicSourcesConfig, sourcesConfig(map[string]any{"id": "fro1", "role": "pv-generation",
		"brand": "fronius", "model": "fronius_eco_27", "family": "fronius_eco", "communication": komm,
		"connection": map[string]any{"ip": "127.0.0.1", "port": g.port(), "unit_id": 1}}), true); err != nil {
		t.Fatal(err)
	}
	return r, l, g
}

func abregelSollwert(r *rig) {
	sp := map[string]any{"battery_setpoint_kw": 0, "source": "schedule",
		"ts":              time.Now().UTC().Format(time.RFC3339),
		"control_enabled": true, "pv_limit_kw": 20,
		"curtail": map[string]any{"control_enabled": true, "pv_uncontrolled_kw": 4,
			"sources": []any{map[string]any{"id": "fro1", "certified": true, "capacity_kwp": 27}}}}
	raw, _ := json.Marshal(sp)
	_ = r.bus.Publish(localbus.TopicSetpoint, raw, true)
}

// abregelBis sends the setpoint every 10 s like the core and returns the first
// readback that is ok. A unit is observed at most once a minute.
func abregelBis(t *testing.T, r *rig, l *busLog, ok func(map[string]any) bool) map[string]any {
	t.Helper()
	seen := 0
	for range 60 {
		abregelSollwert(r)
		time.Sleep(10 * time.Second)
		l.mu.Lock()
		msgs := l.msgs[localbus.TopicControlReadback]
		l.mu.Unlock()
		for ; seen < len(msgs); seen++ {
			var m map[string]any
			_ = json.Unmarshal(msgs[seen], &m)
			if m["curtail"] == true && ok(m) {
				return m
			}
		}
	}
	t.Fatalf("keine passende Abregel-Rueckmeldung (%d gesehen)", seen)
	return nil
}

// Without an entry in freigaben the unit is discovered and read back, the
// readback names why, and no write frame reaches the device. sunspec_tcp
// carries no entry, so it stays useful to prove the gate still blocks after
// fronius_sunspec was released.
func TestAbregelnOhneFreigabeSchreibtNichts(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		r, l, g := abregelRigKomm(t, netz, "sunspec_tcp")
		m := abregelBis(t, r, l, func(m map[string]any) bool {
			reason, _ := m["reason"].(string)
			return strings.Contains(reason, "Edge Light")
		})
		if m["source_id"] != "fro1" || m["unit_key"] != "127.0.0.1:"+strconv.Itoa(g.port())+"#1" {
			t.Fatalf("Rueckmeldung: %v", m)
		}
		if w := g.geschrieben(); len(w) != 0 {
			t.Fatalf("ohne Freigabe geschrieben: %v", w)
		}
	})
}

// fronius_sunspec (abregelung) is released in freigaben without a bench
// build: the unit writes the same FC16 block as the bench build - the Edge
// Light release ANDs with the certification gate, it does not replace it.
func TestAbregelnFreigegebenSchreibtOhnePruefstand(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		r, l, g := abregelRig(t, netz)
		m := abregelBis(t, r, l, func(m map[string]any) bool { return m["all_match"] == true })
		if m["applied"] != true && m["applied"] != false {
			t.Fatalf("Rueckmeldung: %v", m)
		}
		if w := g.geschrieben(); len(w) == 0 || w[0] != 16 {
			t.Fatalf("Schreibrahmen %v (erwartet FC16)", w)
		}
	})
}

// The bench build writes the Model 123 limit as ONE FC16 block (16 kW of the
// 20-kW plant cap after 4 kW uncontrolled = 59,26 % of 27 kW) and confirms it.
func TestAbregelnPruefstandSchreibtBlockUndBestaetigt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		pruefstand(t)
		r, l, g := abregelRig(t, netz)
		m := abregelBis(t, r, l, func(m map[string]any) bool { return m["all_match"] == true })
		if m["applied"] != true && m["applied"] != false {
			t.Fatalf("Rueckmeldung: %v", m)
		}
		if w := g.geschrieben(); len(w) == 0 || w[0] != 16 {
			t.Fatalf("Schreibrahmen %v (erwartet FC16)", w)
		}
		if v := g.reg(40155); v != 5926 {
			t.Fatalf("WMaxLimPct = %d, erwartet 5926", v)
		}
		if g.reg(40157) != 60 || g.reg(40159) != 1 {
			t.Fatalf("Revert %d, Freigabe %d", g.reg(40157), g.reg(40159))
		}
	})
}
