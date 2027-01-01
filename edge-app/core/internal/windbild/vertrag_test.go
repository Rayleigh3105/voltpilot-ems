package windbild

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"
)

// The Go reader against docs/contracts/v2/wind-bild-vectors.json (VOE-545:
// contract vectors in Go, Java and TypeScript). The expected values come from
// the generator's own reading rule, not from this package.

type vektoren struct {
	Felder []struct {
		Punkt        string            `json:"punkt"`
		Versatz      int               `json:"versatz"`
		Typ          string            `json:"typ"`
		Art          string            `json:"art"`
		Einheit      *string           `json:"einheit"`
		Skala        float64           `json:"skala"`
		KadenzS      int               `json:"kadenz_s"`
		DecktDurch   string            `json:"deckt_durch"`
		BeiAenderung bool              `json:"bei_aenderung"`
		Vokabular    map[string]string `json:"vokabular"`
	} `json:"felder"`
	Faelle []struct {
		Name  string `json:"name"`
		Input struct {
			Segmente []struct {
				Ab      int      `json:"ab"`
				Woerter []uint16 `json:"woerter"`
			} `json:"segmente"`
		} `json:"input"`
		Expected struct {
			Ergebnis string            `json:"ergebnis"`
			Grund    *string           `json:"grund"`
			Werte    map[string]*int64 `json:"werte"`
			Gruende  map[string]string `json:"gruende"`
			Kopf     *struct {
				Neben      int `json:"version_neben"`
				Haupt      int `json:"version_haupt"`
				Windraeder int `json:"n_windraeder"`
				Herzschlag int `json:"herzschlag"`
			} `json:"kopf"`
		} `json:"expected"`
	} `json:"faelle"`
	Plaene []struct {
		Windraeder    int      `json:"n_windraeder"`
		Anfragen      [][2]int `json:"anfragen"`
		WerteJeMinute float64  `json:"werte_je_minute"`
	} `json:"plaene"`
}

func ladeVektoren(t *testing.T) vektoren {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/wind-bild-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v vektoren
	if err := json.Unmarshal(raw, &v); err != nil || len(v.Faelle) == 0 {
		t.Fatal("keine Fälle", err)
	}
	return v
}

func TestFeldtabelleIstDerVertrag(t *testing.T) {
	v := ladeVektoren(t)
	if len(v.Felder) != len(Felder) {
		t.Fatalf("%d Felder, Vertrag %d", len(Felder), len(v.Felder))
	}
	typen := map[Typ]string{U16: "U16", U32: "U32", S32: "S32"}
	for i, soll := range v.Felder {
		f := Felder[i]
		einheit := ""
		if soll.Einheit != nil {
			einheit = *soll.Einheit
		}
		if f.Vorlage() != soll.Punkt || f.Versatz != soll.Versatz || typen[f.Typ] != soll.Typ || f.Art != soll.Art ||
			f.Einheit != einheit || f.Skala != soll.Skala || f.KadenzS != soll.KadenzS ||
			f.DecktDurch != soll.DecktDurch || f.BeiAenderung != soll.BeiAenderung || len(f.Vokabular) != len(soll.Vokabular) {
			t.Errorf("Feld %+v, Vertrag %+v", f, soll)
		}
	}
}

func TestVertragsvektorenLesungen(t *testing.T) {
	for _, fall := range ladeVektoren(t).Faelle {
		var segs []bildlaufzeit.Segment
		for _, s := range fall.Input.Segmente {
			segs = append(segs, bildlaufzeit.Segment{Ab: s.Ab, Woerter: s.Woerter})
		}
		got, soll := Lies(segs), fall.Expected
		grund := ""
		if soll.Grund != nil {
			grund = *soll.Grund
		}
		if got.Grund != grund {
			t.Errorf("%s: Grund %q, erwartet %q", fall.Name, got.Grund, grund)
			continue
		}
		if k := soll.Kopf; (k == nil) != (got.Kopf == nil) ||
			(k != nil && *got.Kopf != Kopf{k.Haupt, k.Neben, k.Windraeder, k.Herzschlag}) {
			t.Errorf("%s: Kopf %+v, erwartet %+v", fall.Name, got.Kopf, soll.Kopf)
		}
		werte, gruende := map[string]*int64{}, map[string]string{}
		for _, w := range got.Werte {
			werte[w.Punkt] = w.Roh
			if w.Grund != "" {
				gruende[w.Punkt] = w.Grund
			}
		}
		if grund != "" {
			if len(werte) != 0 {
				t.Errorf("%s: nicht lesbar, aber %d Werte", fall.Name, len(werte))
			}
			continue
		}
		if !reflect.DeepEqual(werte, soll.Werte) || !reflect.DeepEqual(gruende, soll.Gruende) {
			t.Errorf("%s: Werte oder Gründe weichen ab: %v, erwartet %v", fall.Name, gruende, soll.Gruende)
		}
	}
}

func TestPlaene(t *testing.T) {
	for _, p := range ladeVektoren(t).Plaene {
		var got [][2]int
		for _, a := range PlaneAnfragen(p.Windraeder) {
			got = append(got, [2]int{a.Start, a.Count})
		}
		if !reflect.DeepEqual(got, p.Anfragen) {
			t.Errorf("%d Windräder: %v, erwartet %v", p.Windraeder, got, p.Anfragen)
		}
	}
}
