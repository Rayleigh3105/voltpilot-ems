package biogasbild

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
)

// The vectors file docs/contracts/v2/biogas-bild-vectors.json is the reader's
// specification (biogas-bild.md): raw words in, every value out. The file is
// written by docs/contracts/v2/tools/biogas_bild_vektoren.py with its own
// encoder; this test only compares. Source of the intent: the task's contract
// ("Vertrag mit Vektoren in Go und Java").

const vektorenPfad = "../../../../docs/contracts/v2/biogas-bild-vectors.json"

type vFeld struct {
	Abschnitt  string   `json:"abschnitt"`
	Feld       string   `json:"feld"`
	Versatz    int      `json:"versatz"`
	Typ        string   `json:"typ"`
	Woerter    int      `json:"woerter"`
	Art        string   `json:"art"`
	Einheit    *string  `json:"einheit"`
	Skala      float64  `json:"skala"`
	KadenzS    int      `json:"kadenz_s"`
	DecktDurch *string  `json:"deckt_durch"`
	Punkt      string   `json:"punkt"`
	Bits       []string `json:"bits"`
}

type vFall struct {
	Name  string `json:"name"`
	Input struct {
		Segmente []struct {
			Ab      int      `json:"ab"`
			Woerter []uint16 `json:"woerter"`
		} `json:"segmente"`
	} `json:"input"`
	Expected struct {
		Ergebnis string `json:"ergebnis"`
		Grund    *string
		Kopf     *struct {
			VersionHaupt int `json:"version_haupt"`
			VersionNeben int `json:"version_neben"`
			NBehaelter   int `json:"n_behaelter"`
			NAntriebe    int `json:"n_antriebe"`
			NMotoren     int `json:"n_motoren"`
			Herzschlag   int `json:"herzschlag"`
		} `json:"kopf"`
		Werte   map[string]*int64           `json:"werte"`
		Gruende map[string]string           `json:"gruende"`
		Bits    map[string]map[string]*bool `json:"bits"`
	} `json:"expected"`
}

type vPlan struct {
	NB, NA, NM int
	Anfragen   [][2]int
	Woerter    int
	Werte      float64
}

type vektoren struct {
	Registerbild struct {
		Funktionscode int `json:"funktionscode"`
		Basis         int `json:"basis"`
	} `json:"registerbild"`
	Felder []vFeld `json:"felder"`
	Lesen  struct {
		MaxWoerter      int `json:"max_woerter_je_anfrage"`
		MaxTexte        int `json:"max_texte_je_anfrage"`
		Takt            int `json:"lesetakt_s"`
		WerteGrenze     int `json:"werte_je_minute_grenze"`
		StehtAbLesungen int `json:"stehtab_lesungen"`
		Schritt         int `json:"ueberlauf_schritt_max"`
	} `json:"lesen"`
	Faelle []vFall `json:"faelle"`
	Plaene []struct {
		NBehaelter int      `json:"n_behaelter"`
		NAntriebe  int      `json:"n_antriebe"`
		NMotoren   int      `json:"n_motoren"`
		Anfragen   [][2]int `json:"anfragen"`
		Woerter    int      `json:"woerter"`
		Werte      float64  `json:"werte_je_minute"`
	} `json:"plaene"`
	Folgen []struct {
		Name     string `json:"name"`
		Lesungen []struct {
			Herzschlag *int    `json:"herzschlag"`
			Urteil     *string `json:"urteil"`
			Steht      int     `json:"steht"`
			Stale      bool    `json:"stale"`
		} `json:"lesungen"`
	} `json:"folgen"`
	Namen struct {
		Faelle []struct {
			Name     string     `json:"name"`
			NB       int        `json:"nb"`
			NA       int        `json:"na"`
			NM       int        `json:"nm"`
			Anfragen [][2]int   `json:"anfragen"`
			Woerter  [][]uint16 `json:"woerter"`
			Erwartet []*string  `json:"erwartet"`
			Text32   *struct {
				Woerter  []uint16 `json:"woerter"`
				Erwartet string   `json:"erwartet"`
			} `json:"text_32_zeichen"`
		} `json:"faelle"`
	} `json:"namen"`
}

func ladeVektoren(t *testing.T) vektoren {
	t.Helper()
	raw, err := os.ReadFile(vektorenPfad)
	if err != nil {
		t.Fatalf("Vektordatei: %v", err)
	}
	var v vektoren
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("Vektordatei lesen: %v", err)
	}
	return v
}

func TestKonstantenGleichVertrag(t *testing.T) {
	v := ladeVektoren(t)
	if v.Registerbild.Funktionscode != Funktionscode || v.Registerbild.Basis != Basis {
		t.Fatalf("Funktionscode/Basis: Datei %d/%d, Code %d/%d", v.Registerbild.Funktionscode, v.Registerbild.Basis, Funktionscode, Basis)
	}
	if v.Lesen.MaxWoerter != MaxWoerterJeAnfrage || v.Lesen.MaxTexte != MaxTexteJeAnfrage ||
		v.Lesen.Takt != LesetaktS || v.Lesen.WerteGrenze != WerteGrenze ||
		v.Lesen.StehtAbLesungen != StehtAbLesungen || v.Lesen.Schritt != SchrittGrenze {
		t.Fatalf("Leseregeln weichen von der Datei ab: %+v", v.Lesen)
	}
}

func TestFeldtabelleGleichVertrag(t *testing.T) {
	v := ladeVektoren(t)
	if len(v.Felder) != len(Felder) {
		t.Fatalf("Felder: Datei %d, Code %d", len(v.Felder), len(Felder))
	}
	typen := map[string]Typ{"U16": U16, "S16": S16, "U32": U32, "S32": S32}
	for i, d := range v.Felder {
		f := Felder[i]
		einheit := ""
		if d.Einheit != nil {
			einheit = *d.Einheit
		}
		deckt := ""
		if d.DecktDurch != nil {
			deckt = *d.DecktDurch
		}
		if d.Abschnitt != f.Abschnitt || d.Feld != f.Name || d.Versatz != f.Versatz || typen[d.Typ] != f.Typ ||
			d.Woerter != f.Typ.woerter() || d.Art != f.Art || einheit != f.Einheit || d.Skala != f.Skala ||
			d.KadenzS != f.KadenzS || deckt != f.DecktDurch || d.Punkt != f.Vorlage() ||
			!reflect.DeepEqual(d.Bits, f.Bits) {
			t.Errorf("Feld %d (%s): Datei %+v, Code %+v", i, d.Punkt, d, f)
		}
	}
}

func TestLeseFaelle(t *testing.T) {
	v := ladeVektoren(t)
	for _, fall := range v.Faelle {
		t.Run(fall.Name, func(t *testing.T) {
			var segs []Segment
			for _, s := range fall.Input.Segmente {
				segs = append(segs, Segment{Ab: s.Ab, Woerter: s.Woerter})
			}
			got := Lies(segs)
			e := fall.Expected
			if got.Ergebnis != e.Ergebnis {
				t.Fatalf("Ergebnis %q, erwartet %q (Grund %q)", got.Ergebnis, e.Ergebnis, got.Grund)
			}
			if e.Grund != nil && got.Grund != *e.Grund {
				t.Fatalf("Grund %q, erwartet %q", got.Grund, *e.Grund)
			}
			if e.Ergebnis == ErgebnisNichtLesbar {
				if len(got.Werte) != 0 {
					t.Fatalf("nicht lesbar, aber %d Werte: nie ein halbes Bild", len(got.Werte))
				}
				return
			}
			k := e.Kopf
			if got.Kopf == nil || got.Kopf.VersionHaupt != k.VersionHaupt || got.Kopf.VersionNeben != k.VersionNeben ||
				got.Kopf.Zahlen != (Zahlen{k.NBehaelter, k.NAntriebe, k.NMotoren}) || got.Kopf.Herzschlag != k.Herzschlag {
				t.Fatalf("Kopf %+v, erwartet %+v", got.Kopf, k)
			}
			if len(got.Werte) != len(e.Werte) {
				t.Fatalf("%d Werte, erwartet %d", len(got.Werte), len(e.Werte))
			}
			for _, w := range got.Werte {
				soll, da := e.Werte[w.Punkt]
				if !da {
					t.Errorf("%s: nicht in der Erwartung", w.Punkt)
					continue
				}
				switch {
				case soll == nil && w.Roh != nil:
					t.Errorf("%s: Wert %d, erwartet keiner (%s)", w.Punkt, *w.Roh, e.Gruende[w.Punkt])
				case soll != nil && (w.Roh == nil || *w.Roh != *soll):
					t.Errorf("%s: Wert %v, erwartet %d", w.Punkt, w.Roh, *soll)
				case soll == nil && w.Grund != e.Gruende[w.Punkt]:
					t.Errorf("%s: Grund %q, erwartet %q", w.Punkt, w.Grund, e.Gruende[w.Punkt])
				}
				if bits, mit := e.Bits[w.Punkt]; mit {
					if len(w.Flags) != len(bits) {
						t.Errorf("%s: %d Flags, erwartet %d", w.Punkt, len(w.Flags), len(bits))
					}
					for name, soll := range bits {
						g := w.Flags[name]
						if (soll == nil) != (g == nil) || (soll != nil && *soll != *g) {
							t.Errorf("%s.%s: Flag %v, erwartet %v", w.Punkt, name, g, soll)
						}
					}
				} else if w.Flags != nil {
					t.Errorf("%s: Flags ohne Erwartung", w.Punkt)
				}
			}
		})
	}
}

func TestPlaeneUndBudget(t *testing.T) {
	v := ladeVektoren(t)
	for _, p := range v.Plaene {
		z := Zahlen{p.NBehaelter, p.NAntriebe, p.NMotoren}
		var got [][2]int
		woerter := 0
		for _, a := range PlaneAnfragen(z) {
			got = append(got, [2]int{a.Start, a.Count})
			woerter += a.Count
			if a.Count > MaxWoerterJeAnfrage {
				t.Errorf("%+v: Anfrage mit %d Wörtern", z, a.Count)
			}
		}
		if !reflect.DeepEqual(got, p.Anfragen) || woerter != p.Woerter {
			t.Errorf("%+v: Anfragen %v (%d Wörter), erwartet %v (%d)", z, got, woerter, p.Anfragen, p.Woerter)
		}
		w := WerteJeMinute(z)
		if math.Abs(w-p.Werte) > 1e-9 || w >= WerteGrenze {
			t.Errorf("%+v: %.2f Werte je Minute, erwartet %.2f und unter %d", z, w, p.Werte, WerteGrenze)
		}
	}
}

func TestNamen(t *testing.T) {
	v := ladeVektoren(t)
	for _, n := range v.Namen.Faelle {
		var got [][2]int
		for _, a := range NamenAnfragen(Zahlen{n.NB, n.NA, n.NM}) {
			got = append(got, [2]int{a.Start, a.Count})
			if a.Count > MaxWoerterJeAnfrage {
				t.Errorf("%s: Namen-Anfrage mit %d Wörtern", n.Name, a.Count)
			}
		}
		if len(got) != len(n.Anfragen) || (len(got) > 0 && !reflect.DeepEqual(got, n.Anfragen)) {
			t.Errorf("%s: Anfragen %v, erwartet %v", n.Name, got, n.Anfragen)
		}
		for i, ws := range n.Woerter {
			g := LiesText(ws)
			if (g == nil) != (n.Erwartet[i] == nil) || (g != nil && *g != *n.Erwartet[i]) {
				t.Errorf("%s: Text %d %v, erwartet %v", n.Name, i, g, n.Erwartet[i])
			}
		}
		if n.Text32 != nil {
			if g := LiesText(n.Text32.Woerter); g == nil || *g != n.Text32.Erwartet {
				t.Errorf("%s: Text mit 32 Zeichen %v, erwartet %q", n.Name, g, n.Text32.Erwartet)
			}
		}
	}
}

func TestHerzschlagFolgen(t *testing.T) {
	v := ladeVektoren(t)
	for _, f := range v.Folgen {
		var l Laufzeit
		ziel := erzeugerbild.Ziel{Key: "source:wago", SourceID: "wago", DataSourceID: "ds-wago"}
		p := &plan{auswahl: []geplant{{ziel: ziel, entityID: "e1"}}}
		var vorher *int
		for i, lesung := range f.Lesungen {
			if lesung.Herzschlag == nil {
				continue // nicht lesbar: keine Beobachtung, nichts zu rufen
			}
			stale, _ := l.beobachte(ziel, p, *lesung.Herzschlag, time.Unix(int64(i)*60, 0))
			if u := erzeugerbild.HerzschlagUrteil(vorher, *lesung.Herzschlag, SchrittGrenze); lesung.Urteil == nil || u != *lesung.Urteil {
				t.Errorf("%s Lesung %d: Urteil %q, erwartet %v", f.Name, i, u, lesung.Urteil)
			}
			vorher = lesung.Herzschlag
			if got := l.stand[ziel.Key].steht; got != lesung.Steht || stale != lesung.Stale {
				t.Errorf("%s Lesung %d: steht %d stale %v, erwartet %d %v", f.Name, i, got, stale, lesung.Steht, lesung.Stale)
			}
		}
	}
}

func TestSkaliert(t *testing.T) {
	// 534 * 0.1 darf nicht als 53.400000000000006 gesendet werden.
	if got := skaliert(534, 0.1); got != "53.4" {
		t.Fatalf("skaliert(534, 0.1) = %s", got)
	}
}
