package messwerte

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Quelle der Absicht: Teil "geraet-stoerungen" des Konzepts PV-Monitoring - die Box liest Stör- und
// Zustandswörter der Wechselrichter nur lesend, im Takt des Vertrags und innerhalb von 120 Werten je Minute.
// Dieser Test läuft über den Kern, den Edge Light und Edge Industrie gemeinsam tragen (derselbe eingebettete
// Katalog); die Docker-Box prüft denselben Vertrag in measurement-stoerung.test.js.

type stoerungVertrag struct {
	TaktS                float64 `json:"takt_s"`
	WeicheGrenzeJeMinute float64 `json:"weiche_grenze_je_minute"`
	Woerter              []struct {
		Punkt     string  `json:"punkt"`
		Familie   string  `json:"familie"`
		Art       string  `json:"art"`
		BreiteBit int     `json:"breite_bit"`
		Wortfolge string  `json:"wortfolge"`
		TaktS     float64 `json:"takt_s"`
	} `json:"woerter"`
}

func vertragsDatei(t *testing.T, name string) []byte {
	t.Helper()
	_, here, _, _ := runtime.Caller(0)
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(here), "..", "..", "..", "..", "docs", "contracts", "v2", name))
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func ladeStoerungVertrag(t *testing.T) stoerungVertrag {
	var v stoerungVertrag
	if err := json.Unmarshal(vertragsDatei(t, "geraete-stoerung.json"), &v); err != nil || len(v.Woerter) == 0 {
		t.Fatalf("Vertrag unlesbar: %v", err)
	}
	return v
}

func TestStoerungWoerterStehenLesbarImKatalogDerBox(t *testing.T) {
	v := ladeStoerungVertrag(t)
	k, err := LadeAlles()
	if err != nil {
		t.Fatal(err)
	}
	for _, w := range v.Woerter {
		p := k.Punkt(w.Punkt)
		if p == nil {
			t.Errorf("%s fehlt im Katalog der Box", w.Punkt)
			continue
		}
		if !p.Readable {
			t.Errorf("%s ist nicht lesbar", w.Punkt)
		}
		if p.MinCadenceS > w.TaktS {
			t.Errorf("%s: kleinster Takt %v s liegt über dem Takt des Vertrags (%v s)", w.Punkt, p.MinCadenceS, w.TaktS)
		}
		if w.Familie == "kaco" && p.SourceKind != "rest_json" {
			t.Errorf("%s: KACO wird über die HTTP-Schnittstelle gelesen, nicht %s", w.Punkt, p.SourceKind)
		}
		if w.Familie == "easygen" {
			// Die Motorsteuerung liest nicht die Box selbst, sondern der SPS-Block des Biogas-Bildes.
			if p.SourceKind != "biogas_bild" {
				t.Errorf("%s: Motorwerte kommen aus dem Biogas-Bild, nicht aus %s", w.Punkt, p.SourceKind)
			}
		} else if w.Familie != "kaco" && !strings.HasPrefix(p.SourceKind, "modbus") && p.SourceKind != "sunspec_model" {
			t.Errorf("%s: Quelle %s ist kein Registerlesen", w.Punkt, p.SourceKind)
		}
		if p.Address != nil && p.Address.WidthWords*16 != w.BreiteBit {
			t.Errorf("%s: %d Wörter, Vertrag nennt %d Bit", w.Punkt, p.Address.WidthWords, w.BreiteBit)
		}
		little := strings.Contains(p.Endian, "little")
		if little != (w.Wortfolge == "little") {
			t.Errorf("%s: Wortfolge im Katalog %q, im Vertrag %q", w.Punkt, p.Endian, w.Wortfolge)
		}
	}
}

func TestStoerungRegisterVektorenDekodierenWieDerVertragSagt(t *testing.T) {
	var vek struct {
		Dekodieren []struct {
			ID    string   `json:"id"`
			Punkt string   `json:"punkt"`
			Worte []uint16 `json:"worte"`
			Raw   any      `json:"raw"`
			Wert  float64  `json:"wert"`
		} `json:"dekodieren"`
	}
	if err := json.Unmarshal(vertragsDatei(t, "geraete-stoerung-vectors.json"), &vek); err != nil || len(vek.Dekodieren) == 0 {
		t.Fatalf("Vektoren unlesbar: %v", err)
	}
	k, err := LadeAlles()
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range vek.Dekodieren {
		p := k.Punkt(c.Punkt)
		if p == nil {
			t.Fatalf("%s: Punkt fehlt", c.ID)
		}
		s, err := DecodeRegisters(p, c.Worte, nil, DecodeOptionen{})
		if err != nil || s == nil {
			t.Fatalf("%s: kein Messwert (%v)", c.ID, err)
		}
		if s.Quality != "good" || s.Raw != c.Raw {
			t.Errorf("%s: raw %v (%s), erwartet %v", c.ID, s.Raw, s.Quality, c.Raw)
		}
		// Deye liefert nur den Klartext der Bit-Tabelle als decoded; die API liest dort aus raw.
		if f, ok := s.Decoded.(float64); ok && f != c.Wert {
			t.Errorf("%s: decoded %v, erwartet %v", c.ID, f, c.Wert)
		}
	}
}

func TestStoerungWoerterPassenInsBudgetVonHundertzwanzigWertenJeMinute(t *testing.T) {
	v := ladeStoerungVertrag(t)
	if v.WeicheGrenzeJeMinute != budget.Limits.SamplesSoft {
		t.Fatalf("Vertrag nennt %v Werte je Minute, das Budget der Box %v", v.WeicheGrenzeJeMinute, budget.Limits.SamplesSoft)
	}
	k, err := LadeAlles()
	if err != nil {
		t.Fatal(err)
	}
	// Das schwerste Gerät je Familie: alle Wörter seiner Punkte zusammen in einem Plan.
	je := map[string][]Auswahl{}
	for _, w := range v.Woerter {
		g := w.Punkt
		switch {
		case strings.HasPrefix(w.Punkt, "sunspec.model_103."):
			g = "sunspec103"
		case strings.HasPrefix(w.Punkt, "deye.hybrid_3p."):
			g = "deye3p"
		default:
			continue
		}
		je[g] = append(je[g], Auswahl{PointKey: w.Punkt, CadenceS: w.TaktS})
	}
	for g, sel := range je {
		o := PlanOptionen{Bindung: Bindung{Entitaeten: map[string]Entitaet{}, Quellen: map[string]Geraet{}},
			Discovery: &Discovery{Models: map[int]Modell{103: {Base: 40000}}}}
		plan, err := k.BuildPlan(Konfig{CatalogVersion: KatalogVersion(), Selections: sel}, o)
		if err != nil {
			t.Fatalf("%s: %v", g, err)
		}
		if plan.Rejected != nil && len(plan.Rejected) > 0 {
			t.Errorf("%s: Plan abgelehnt: %+v", g, plan.Rejected)
		}
		wantSamples := float64(len(sel)) * 60 / v.TaktS
		if plan.Metrics.SamplesPerMinute != wantSamples || plan.Metrics.Warning != nil {
			t.Errorf("%s: %v Werte je Minute (Warnung %v), erwartet %v ohne Warnung", g, plan.Metrics.SamplesPerMinute, plan.Metrics.Warning, wantSamples)
		}
	}
	if len(je) != 2 {
		t.Fatalf("Pläne für %d Gerätearten gebaut, erwartet 2", len(je))
	}
}
