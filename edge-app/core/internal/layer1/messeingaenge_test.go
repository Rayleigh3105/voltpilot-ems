package layer1

import (
	"context"
	"encoding/json"
	"math"
	"net"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/localbus"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/messwerte"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
)

// Messeingänge (MPP-Tracker): Spannung, Strom und Leistung je Eingang kommen über den Messweg der
// Bibliothek als Messpunkte der Familie, nur lesend, im Takt von 60 Sekunden. Die Tests laufen auf
// dem Kern, den Edge Light und Edge Industrie gemeinsam tragen; die Docker-Box hat denselben Leseweg
// in Node-RED und beweist ihn mit den gemeinsamen Vektoren (measurement-driver-vectors.json).

// gelesen sind die Messwerte, die bis jetzt auf dem Bus stehen, je Punktschlüssel.
func (l *busLog) gelesen() map[string]map[string]any {
	got := map[string]map[string]any{}
	for _, raw := range l.alle(measurements.LocalSamplesTopic) {
		var b batch
		_ = json.Unmarshal(raw, &b)
		for _, s := range b.Samples {
			got[s["point_key"].(string)] = s
		}
	}
	return got
}

// ohneFrist verbindet ohne Zeitgrenze. Die Frist des Messwegs (3 s je Anfrage) erkennt ein stummes
// Gerät; der Simulator antwortet immer, und ein ausgelasteter Rechner soll nicht als stumm gelten.
type ohneFrist struct{}

func (ohneFrist) DialContext(_ context.Context, network, addr string) (net.Conn, error) {
	c, err := net.Dial(network, addr)
	if err != nil {
		return nil, err
	}
	return fristlos{c}, nil
}

type fristlos struct{ net.Conn }

func (fristlos) SetDeadline(time.Time) error { return nil }

// lesedurchgang bewertet den Messplan für die Auswahl und stößt genau einen Lesedurchgang selbst an.
// Danach steht auf dem Bus, was gemeldet wurde, wie langsam der Rechner auch ist: Kein Takt, keine
// Frist und keine zweite Abfrage neben dem Messweg.
func lesedurchgang(t *testing.T, o Options, auswahl map[string]any, messplan []byte) *busLog {
	t.Helper()
	l := newBusLog()
	o.LaneWait, o.Dialer = time.Hour, ohneFrist{}
	rt := New(l, o)
	rt.mw.http.Timeout = 0
	// Stehende Uhr für das Anfragebudget: Sonst zählt eine langsame Antwort als belegte Buszeit, und
	// der nächste Block wird gar nicht erst gefragt.
	rt.mw.lz = messwerte.NeueLaufzeit(messwerteIO{rt}, nil, func() int64 { return 0 })
	raw, _ := json.Marshal(auswahl)
	rt.onInverterConfig(localbus.TopicInverterConfig, raw)
	rt.onMessplan(measurements.LocalConfigTopic, messplan)
	rt.messwerteAnwenden(t.Context())
	rt.mw.lz.Tick(t.Context())
	return l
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

// Der Messweg wartet nach dem Verbinden wie der Telemetrie-Takt: Der Dongle antwortet erst ab 0,7 s
// verlässlich (Messbericht 2026-11, Wartezeit nach dem Verbinden). Beide laufen hier mit den Vorgaben
// der Box, auf der Uhr von synctest und einem Netz im Speicher: Wartezeit, Takt und taube Zeit sind
// auf jedem Rechner gleich lang.
func TestHuaweiStringsReachTheMeasurementPathAfterTheConnectPause(t *testing.T) {
	lies := func(t *testing.T, o Options) (*huaweiSim, *busLog) {
		netz := simnetz.NeuerSpeicher()
		sim := startHuaweiSimOn(netz, huaweiStrings())
		sim.deaf = 700 * time.Millisecond
		rt, l := runImSpeicher(t, netz, o)
		raw, _ := json.Marshal(huaweiSel("127.0.0.1", 502, nil))
		rt.onInverterConfig(localbus.TopicInverterConfig, raw)
		rt.onMessplan(measurements.LocalConfigTopic, messplanDoc(7,
			map[string]any{"point_key": "huawei_sun2000_luna.pv-string-count", "cadence_s": 3600},
			map[string]any{"point_key": "huawei_sun2000_luna.mppt-count", "cadence_s": 3600},
			map[string]any{"point_key": "huawei_sun2000_luna.pv1-voltage", "cadence_s": 60},
			map[string]any{"point_key": "huawei_sun2000_luna.pv1-current", "cadence_s": 60},
			map[string]any{"point_key": "huawei_sun2000_luna.pv3-voltage", "cadence_s": 60},
			map[string]any{"point_key": "huawei_sun2000_luna.pv4-voltage", "cadence_s": 60},
		))
		time.Sleep(3 * DefaultPoll)
		return sim, l
	}
	synctest.Test(t, func(t *testing.T) {
		sim, l := lies(t, Options{})
		if n := sim.unheard.Load(); n != 0 {
			t.Fatalf("%d Anfragen in der tauben Zeit des Dongles", n)
		}
		// Ein Dongle bedient einen Client: der Messweg liest in der Spur des Telemetrie-Takts, nie daneben.
		if n := l.count(localbus.TopicTelemetry); n < 2 {
			t.Fatalf("%d Telemetrie-Lesungen neben dem Messweg, der Test beweist nichts über die Spur", n)
		}
		if n := sim.refused.Load(); n != 0 {
			t.Fatalf("%d zweite Verbindungen neben dem Poll", n)
		}
		got := l.gelesen()
		for key, want := range map[string]float64{
			"huawei_sun2000_luna.pv-string-count": 4, "huawei_sun2000_luna.mppt-count": 2,
			"huawei_sun2000_luna.pv1-voltage": 620.5, "huawei_sun2000_luna.pv1-current": 8.42,
			"huawei_sun2000_luna.pv3-voltage": 587.1, "huawei_sun2000_luna.pv4-voltage": -0.1,
		} {
			if s := got[key]; s == nil || !nahe(s["decoded"], want) || s["quality"] != "good" {
				t.Errorf("%s: %v, want %v", key, s, want)
			}
		}
	})
	// Ohne die Wartezeit kommt kein Wert an.
	synctest.Test(t, func(t *testing.T) {
		sim, l := lies(t, Options{HuaweiConnectPause: -1})
		if got := l.gelesen(); len(got) != 0 || sim.unheard.Load() == 0 {
			t.Fatalf("sofort gefragt bleibt der Dongle stumm: %d Anfragen in der tauben Zeit, Werte %v", sim.unheard.Load(), got)
		}
	})
}

// Ein Block, den das Gerät mit einer Ausnahme beantwortet, liefert keinen Wert: unbekannt, nie 0.
func TestHuaweiStringsWithoutAnswerAreUnknownNeverZero(t *testing.T) {
	sim := startHuaweiSim(t, huaweiStrings())
	sim.refuse[32016] = true
	host, port := sim.addr()
	l := lesedurchgang(t, Options{HuaweiConnectPause: -1}, huaweiSel(host, port, nil), messplanDoc(8,
		map[string]any{"point_key": "huawei_sun2000_luna.pv-string-count", "cadence_s": 3600},
		map[string]any{"point_key": "huawei_sun2000_luna.pv1-voltage", "cadence_s": 60},
	))

	sim.mu.Lock()
	anfragen := len(sim.units)
	sim.mu.Unlock()
	if anfragen != 2 {
		t.Fatalf("%d Anfragen am Gerät, erwartet 2: die Zahl der Strings und der abgewiesene Block", anfragen)
	}
	got := l.gelesen()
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
	host, port := p.hostPort()
	l := lesedurchgang(t, Options{}, pikoDxsSel(host, port), messplanDoc(9,
		map[string]any{"point_key": "kostal_piko.pv1-voltage", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv1-current", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv1-power", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv2-voltage", "cadence_s": 60},
		map[string]any{"point_key": "kostal_piko.pv3-voltage", "cadence_s": 60},
	))
	got := l.gelesen()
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
	if len(p.anfragen) != 1 || strings.Count(p.anfragen[0], "dxsEntries=") != 9 {
		t.Errorf("ein Aufruf holt alle 9 Eingangswerte: %q", p.anfragen)
	}
}
