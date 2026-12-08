package fernneustart

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

type vektoren struct {
	Faehigkeit string `json:"faehigkeit"`
	Topics     struct {
		Auftrag  string `json:"auftrag"`
		Quittung string `json:"quittung"`
	} `json:"topics"`
	Stufen []struct {
		Stufe     string `json:"stufe"`
		AbstandS  int    `json:"abstand_s"`
		Rueckmeld int    `json:"rueckmeldung_s"`
	} `json:"stufen"`
	Grenzen struct {
		FristS               int `json:"frist_s"`
		MerkenHoechstens     int `json:"merken_hoechstens"`
		NachmeldenHoechstens int `json:"nachmelden_hoechstens_s"`
		AusfuehrenNachMs     int `json:"ausfuehren_nach_ms"`
		BefehlZeitlimitS     int `json:"befehl_zeitlimit_s"`
	} `json:"grenzen"`
	Zustaende  map[string][]string `json:"zustaende"`
	Identitaet struct {
		TenantID string `json:"tenant_id"`
		SiteID   string `json:"site_id"`
		DeviceID string `json:"device_id"`
	} `json:"identitaet"`
	Auftrag struct {
		Faelle []struct {
			Name         string          `json:"name"`
			Jetzt        time.Time       `json:"jetzt"`
			Nutzlast     json.RawMessage `json:"nutzlast"`
			NutzlastText string          `json:"nutzlast_text"`
			Erwartet     struct {
				Urteil string `json:"urteil"`
				Grund  string `json:"grund"`
				Stufe  string `json:"stufe"`
			} `json:"erwartet"`
		} `json:"faelle"`
	} `json:"auftrag"`
	Quittung struct {
		Faelle []struct {
			Name     string         `json:"name"`
			Nutzlast map[string]any `json:"nutzlast"`
			Erwartet string         `json:"erwartet"`
		} `json:"faelle"`
	} `json:"quittung"`
}

func ladeVektoren(t *testing.T) vektoren {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/fern-neustart-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v vektoren
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func (v vektoren) id() Identitaet {
	return Identitaet{TenantID: v.Identitaet.TenantID, SiteID: v.Identitaet.SiteID, DeviceID: v.Identitaet.DeviceID}
}

// Vokabular, Stufen und Grenzen dieses Programms sind die der Vektoren.
func TestFernNeustartVokabularUndGrenzenWieDieVektoren(t *testing.T) {
	v := ladeVektoren(t)
	if v.Faehigkeit != Faehigkeit || v.Topics.Auftrag != TopicAuftrag || v.Topics.Quittung != TopicQuittung {
		t.Fatalf("Fähigkeit/Topics: %+v %+v", v.Faehigkeit, v.Topics)
	}
	var stufen []string
	for _, s := range v.Stufen {
		stufen = append(stufen, s.Stufe)
		if Abstand(s.Stufe) != time.Duration(s.AbstandS)*time.Second {
			t.Fatalf("%s: Abstand %v, Vektor %d s", s.Stufe, Abstand(s.Stufe), s.AbstandS)
		}
	}
	if !reflect.DeepEqual(stufen, Stufen) {
		t.Fatalf("Stufen %v, Vektoren %v", Stufen, stufen)
	}
	if !reflect.DeepEqual(v.Zustaende[Abgelehnt], GruendeAbgelehnt) ||
		!reflect.DeepEqual(v.Zustaende[Fehlgeschlagen], GruendeFehlgeschlagen) ||
		len(v.Zustaende[Angenommen]) != 0 || len(v.Zustaende[Ausgefuehrt]) != 0 || len(v.Zustaende) != 4 {
		t.Fatalf("Zustände/Gründe: %v", v.Zustaende)
	}
	g := v.Grenzen
	if time.Duration(g.FristS)*time.Second != Frist || g.MerkenHoechstens != MerkenHoechstens ||
		time.Duration(g.NachmeldenHoechstens)*time.Second != NachmeldenHoechstens ||
		time.Duration(g.AusfuehrenNachMs)*time.Millisecond != AusfuehrenNach ||
		time.Duration(g.BefehlZeitlimitS)*time.Second != BefehlZeitlimit {
		t.Fatalf("Grenzen: %+v", g)
	}
}

// Der Leser der Box gegen die Familie auftrag.
func TestFernNeustartLiesWieDieVektoren(t *testing.T) {
	v := ladeVektoren(t)
	if len(v.Auftrag.Faelle) < 10 {
		t.Fatalf("nur %d Fälle", len(v.Auftrag.Faelle))
	}
	for _, f := range v.Auftrag.Faelle {
		t.Run(f.Name, func(t *testing.T) {
			nutzlast := []byte(f.Nutzlast)
			if f.NutzlastText != "" {
				nutzlast = []byte(f.NutzlastText)
			}
			u := Lies(nutzlast, v.id(), f.Jetzt)
			if u.Art != f.Erwartet.Urteil || u.Grund != f.Erwartet.Grund {
				t.Fatalf("Urteil %s/%s (%s), erwartet %s/%s", u.Art, u.Grund, u.Warum, f.Erwartet.Urteil, f.Erwartet.Grund)
			}
			if f.Erwartet.Stufe != "" && u.Auftrag.Stufe != f.Erwartet.Stufe {
				t.Fatalf("Stufe %q, erwartet %q", u.Auftrag.Stufe, f.Erwartet.Stufe)
			}
			if u.Art != Verwerfen && u.Auftrag.AuftragID == "" {
				t.Fatal("eine Quittung braucht die auftrag_id")
			}
		})
	}
}

// Was die Box sendet, nimmt die Cloud an: jede gültige Quittung der Vektoren
// baut Nutzlast Feld für Feld nach, jede ungültige (außer Identität und
// Version, die Nutzlast selbst setzt) lehnt Pruefe ab.
func TestFernNeustartQuittungStrengWieDieVektoren(t *testing.T) {
	v := ladeVektoren(t)
	for _, f := range v.Quittung.Faelle {
		t.Run(f.Name, func(t *testing.T) {
			n := f.Nutzlast
			s := func(k string) string { x, _ := n[k].(string); return x }
			if s("device_id") != v.Identitaet.DeviceID || s("schema_version") != Schema {
				return // Identität und Fassung setzt Nutzlast selbst
			}
			ts, _ := time.Parse(time.RFC3339Nano, s("ts"))
			q := Quittung{AuftragID: s("auftrag_id"), Stufe: s("stufe"), Zustand: s("zustand"), Grund: s("grund"), Ts: ts}
			if x := s("laeuft_seit"); x != "" {
				seit, _ := time.Parse(time.RFC3339Nano, x)
				q.LaeuftSeit = &seit
			}
			err := q.Pruefe()
			bekannt := true
			for k := range n {
				if !strings.Contains(" schema_version tenant_id site_id device_id auftrag_id stufe zustand grund laeuft_seit ts ", " "+k+" ") {
					bekannt = false
				}
			}
			switch {
			case f.Erwartet == "gueltig" && err != nil:
				t.Fatalf("gültig, aber Pruefe: %v", err)
			case f.Erwartet == "ungueltig" && err == nil:
				t.Fatal("ungültig, aber Pruefe nimmt an")
			case f.Erwartet == "gueltig" && bekannt:
				raw, err := q.Nutzlast(v.id())
				if err != nil {
					t.Fatal(err)
				}
				var got map[string]any
				_ = json.Unmarshal(raw, &got)
				if !reflect.DeepEqual(got, n) {
					t.Fatalf("Nutzlast\n %v\nVektor\n %v", got, n)
				}
			}
		})
	}
}
