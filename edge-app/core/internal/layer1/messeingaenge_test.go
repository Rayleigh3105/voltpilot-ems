package layer1

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
)

// Messeingänge (MPP-Tracker): Spannung, Strom und Leistung je Eingang kommen über den Messweg der
// Bibliothek als Messpunkte der Familie, nur lesend, im Takt von 60 Sekunden. Die Tests laufen auf
// dem Kern, den Edge Light und Edge Industrie gemeinsam tragen; die Docker-Box hat denselben Leseweg
// in Node-RED und beweist ihn mit den gemeinsamen Vektoren (measurement-driver-vectors.json).

// proben sammelt die Messwerte je Punktschlüssel, bis `n` verschiedene da sind oder die Frist abläuft.
func (l *busLog) proben(n int, frist time.Duration) map[string]map[string]any {
	got := map[string]map[string]any{}
	deadline := time.Now().Add(frist)
	for len(got) < n && time.Now().Before(deadline) {
		l.mu.Lock()
		for _, raw := range l.msgs[measurements.LocalSamplesTopic] {
			var b batch
			_ = json.Unmarshal(raw, &b)
			for _, s := range b.Samples {
				got[s["point_key"].(string)] = s
			}
		}
		l.mu.Unlock()
		time.Sleep(20 * time.Millisecond)
	}
	return got
}

func nahe(a any, want float64) bool {
	f, ok := a.(float64)
	return ok && math.Abs(f-want) < 1e-9
}

// Huawei SUN2000: Strings ab 32016 in Paaren (Spannung 0,1 V, Strom 0,01 A, beide int16), Zahl der
// Strings 30071, Tracker 30072. Das Werte-Bild ist das des Messberichts vom Prüfstand
// (edge-app/nodered/huawei/MESSBERICHT-2026-11.md): vier Strings, zwei Tracker.
func huaweiStrings() map[uint16]uint16 {
	m := map[uint16]uint16{30071: 4, 30072: 2}
	spannung := []uint16{6205, 6190, 5871, 0xFFFF} // 620,5 V ... letzter Wert -0,1 V (int16)
	strom := []uint16{842, 835, 410, 0}
	for i := range spannung {
		m[uint16(32016+2*i)] = spannung[i]
		m[uint16(32017+2*i)] = strom[i]
	}
	return m
}

// Der Messweg wartet nach dem Verbinden wie der Telemetrie-Takt: der Dongle bleibt in den ersten
// 0,3 s taub (Feld, 25.11.2026). Ohne die Wartezeit käme kein Wert an.
func TestHuaweiStringsReachTheMeasurementPathAfterTheConnectPause(t *testing.T) {
	sim := startHuaweiSim(t, huaweiStrings())
	sim.deaf = 300 * time.Millisecond
	r := newRig(t, Options{Poll: time.Hour, FirstPoll: time.Hour, HuaweiConnectPause: 400 * time.Millisecond,
		ConnectTimeout: 400 * time.Millisecond, ReadTimeout: 300 * time.Millisecond})
	l := r.listen(measurements.LocalStatusTopic, measurements.LocalSamplesTopic)
	r.selectHuawei(sim, nil)
	r.messplan(7,
		map[string]any{"point_key": "huawei_sun2000_luna.pv-string-count", "cadence_s": 3600},
		map[string]any{"point_key": "huawei_sun2000_luna.mppt-count", "cadence_s": 3600},
		map[string]any{"point_key": "huawei_sun2000_luna.pv1-voltage", "cadence_s": 60},
		map[string]any{"point_key": "huawei_sun2000_luna.pv1-current", "cadence_s": 60},
		map[string]any{"point_key": "huawei_sun2000_luna.pv3-voltage", "cadence_s": 60},
		map[string]any{"point_key": "huawei_sun2000_luna.pv4-voltage", "cadence_s": 60},
	)
	got := l.proben(6, 5*time.Second)
	if n := sim.unheard.Load(); n != 0 {
		t.Fatalf("%d Anfragen in der tauben Zeit des Dongles", n)
	}
	// Ein Dongle bedient einen Client: der Messweg liest in der Spur des Telemetrie-Takts, nie daneben.
	if n := sim.refused.Load(); n != 0 {
		t.Fatalf("%d zweite Verbindungen neben dem Poll", n)
	}
	for key, want := range map[string]float64{
		"huawei_sun2000_luna.pv-string-count": 4, "huawei_sun2000_luna.mppt-count": 2,
		"huawei_sun2000_luna.pv1-voltage": 620.5, "huawei_sun2000_luna.pv1-current": 8.42,
		"huawei_sun2000_luna.pv3-voltage": 587.1, "huawei_sun2000_luna.pv4-voltage": -0.1,
	} {
		if s := got[key]; s == nil || !nahe(s["decoded"], want) || s["quality"] != "good" {
			t.Errorf("%s: %v, want %v", key, s, want)
		}
	}
}

// Ein Block, den das Gerät mit einer Ausnahme beantwortet, liefert keinen Wert: unbekannt, nie 0.
func TestHuaweiStringsWithoutAnswerAreUnknownNeverZero(t *testing.T) {
	sim := startHuaweiSim(t, huaweiStrings())
	sim.refuse[32016] = true
	r := newRig(t, Options{Poll: time.Hour, FirstPoll: time.Hour, HuaweiConnectPause: -1})
	l := r.listen(measurements.LocalStatusTopic, measurements.LocalSamplesTopic)
	r.selectHuawei(sim, nil)
	r.messplan(8,
		map[string]any{"point_key": "huawei_sun2000_luna.pv-string-count", "cadence_s": 3600},
		map[string]any{"point_key": "huawei_sun2000_luna.pv1-voltage", "cadence_s": 60},
	)
	got := l.proben(2, 2*time.Second)
	if s := got["huawei_sun2000_luna.pv1-voltage"]; s != nil {
		t.Fatalf("Spannung trotz abgewiesenem Block: %v", s)
	}
	if s := got["huawei_sun2000_luna.pv-string-count"]; s == nil || !nahe(s["decoded"], 4) {
		t.Fatalf("der Rest wird weiter gelesen: %v", s)
	}
}

// KOSTAL PIKO: ein dxs-Aufruf holt alle neun Werte; die Zuordnung läuft über die dxsId, nie über die
// Stelle in der Antwort, und ein fehlender Eintrag (DC3 nachts) ist unbekannt, nie 0.
func TestKostalDxsInputsAreReadByIdNotByPosition(t *testing.T) {
	p := startPikoSim(t)
	p.mu.Lock()
	p.umgekehrt = true
	p.values[33555202], p.values[33555201], p.values[33555203] = 612.5, 7.25, 4440.0 // DC1 V, A, W
	p.values[33555458], p.values[33555457], p.values[33555459] = 598.0, 6.5, 3887.0  // DC2
	p.mu.Unlock()
	r := newRig(t, fastKostalDxs())
	l := r.listen(measurements.LocalStatusTopic, measurements.LocalSamplesTopic)
	host, port := p.hostPort()
	raw, _ := json.Marshal(pikoDxsSel(host, port))
	if err := r.bus.Publish("edge/inverter/config", raw, true); err != nil {
		t.Fatal(err)
	}
	r.messplan(9,
		map[string]any{"point_key": "kostal_piko.pv1-voltage", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv1-current", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv1-power", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv2-voltage", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv3-voltage", "cadence_s": 60},
	)
	got := l.proben(4, 5*time.Second)
	for key, want := range map[string]float64{
		"kostal_piko.pv1-voltage": 612.5, "kostal_piko.pv1-current": 7.25, "kostal_piko.pv1-power": 4440,
		"kostal_piko.pv2-voltage": 598,
	} {
		if s := got[key]; s == nil || !nahe(s["decoded"], want) {
			t.Errorf("%s: %v, want %v", key, s, want)
		}
	}
	if s := got["kostal_piko.pv3-voltage"]; s != nil {
		t.Errorf("DC3 ohne Eintrag in der Antwort wird nicht erfunden: %v", s)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	var messAufruf string
	for _, q := range p.anfragen {
		if strings.Contains(q, "33555202") {
			messAufruf = q
		}
	}
	if n := strings.Count(messAufruf, "dxsEntries="); n != 9 {
		t.Errorf("ein Aufruf holt alle 9 Eingangswerte, nicht %d: %q", n, messAufruf)
	}
}
