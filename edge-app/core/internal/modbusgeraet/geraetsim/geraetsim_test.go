package geraetsim_test

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/biogasbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbustcp"
)

// The simulator as the plant controller of a biogas plant: the box's own
// reader (internal/biogasbild, shared by Edge Light and Edge Industrie) reads
// the Biogas image from it over Modbus TCP. Words and expectation are the
// vector case "B2 biogashof-vier-behaelter" of the contract.

const biogasVektoren = "../../../../../docs/contracts/v2/biogas-bild-vectors.json"

type vektorFall struct {
	Name  string `json:"name"`
	Input struct {
		Segmente []struct {
			Ab      int      `json:"ab"`
			Woerter []uint16 `json:"woerter"`
		} `json:"segmente"`
	} `json:"input"`
	Expected struct {
		Ergebnis string            `json:"ergebnis"`
		Kopf     map[string]int    `json:"kopf"`
		Werte    map[string]*int64 `json:"werte"`
	} `json:"expected"`
}

func fallB2(t *testing.T) (vektorFall, map[uint16]uint16) {
	t.Helper()
	raw, err := os.ReadFile(biogasVektoren)
	if err != nil {
		t.Fatal(err)
	}
	var d struct {
		Faelle []vektorFall `json:"faelle"`
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	for _, f := range d.Faelle {
		if strings.HasPrefix(f.Name, "B2 ") {
			w := map[uint16]uint16{}
			for _, s := range f.Input.Segmente {
				for i, v := range s.Woerter {
					w[uint16(s.Ab+i)] = v
				}
			}
			return f, w
		}
	}
	t.Fatal("Fall B2 fehlt")
	return vektorFall{}, nil
}

type uhr struct {
	mu sync.Mutex
	t  time.Time
}

func (u *uhr) jetzt() time.Time { u.mu.Lock(); defer u.mu.Unlock(); return u.t }
func (u *uhr) weiter(d time.Duration) {
	u.mu.Lock()
	u.t = u.t.Add(d)
	u.mu.Unlock()
}

type sitzung struct{ c *modbustcp.Client }

func (s sitzung) LeseEingang(start, count int) ([]uint16, string) {
	w, err := s.c.ReadInput(uint16(start), uint16(count))
	if err != nil {
		return nil, "no_answer"
	}
	return w, ""
}

func starte(t *testing.T, woerter map[uint16]uint16) (*geraetsim.Geraet, *uhr) {
	t.Helper()
	g, err := geraetsim.Start("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { g.Close() })
	u := &uhr{t: time.Date(2026, 12, 24, 6, 0, 0, 0, time.UTC)}
	g.Uhr(u.jetzt)
	g.BiogasBild(woerter)
	return g, u
}

// liesBild reads the image the way the box does: the head first, then the
// requests its counts plan, in one session.
func liesBild(t *testing.T, g *geraetsim.Geraet) biogasbild.Lesung {
	t.Helper()
	oeffne := func(ctx context.Context, _ erzeugerbild.Zielverbindung) (biogasbild.Sitzung, func(), string) {
		c, err := modbustcp.Dial(ctx, nil, g.Addr(), 1, time.Second, time.Second)
		if err != nil {
			return nil, func() {}, "unreachable"
		}
		return sitzung{c}, func() { _ = c.Close() }, ""
	}
	ant := biogasbild.LiesZiel(context.Background(), biogasbild.ZielRunde{}, oeffne)
	if ant.Klasse != "" {
		t.Fatalf("Lesung: %s", ant.Klasse)
	}
	return biogasbild.Lies(ant.Segmente)
}

func TestBoxReadsTheBiogasImageOfTheSimulator(t *testing.T) {
	fall, woerter := fallB2(t)
	g, _ := starte(t, woerter)
	les := liesBild(t, g)
	if les.Ergebnis != fall.Expected.Ergebnis || les.Kopf == nil {
		t.Fatalf("Ergebnis %s (%s), erwartet %s", les.Ergebnis, les.Grund, fall.Expected.Ergebnis)
	}
	k := fall.Expected.Kopf
	if z := les.Kopf.Zahlen; z != (biogasbild.Zahlen{Behaelter: k["n_behaelter"], Antriebe: k["n_antriebe"],
		Motoren: k["n_motoren"]}) || les.Kopf.Herzschlag != k["herzschlag"] {
		t.Errorf("Kopf %+v, erwartet %v", *les.Kopf, k)
	}
	gelesen := map[string]*int64{}
	for _, w := range les.Werte {
		gelesen[w.Punkt] = w.Roh
	}
	if len(gelesen) != len(fall.Expected.Werte) {
		t.Errorf("%d Punkte gelesen, der Fall hat %d", len(gelesen), len(fall.Expected.Werte))
	}
	for punkt, soll := range fall.Expected.Werte {
		ist, da := gelesen[punkt]
		if !da || (ist == nil) != (soll == nil) || (ist != nil && *ist != *soll) {
			t.Errorf("%s: %v, erwartet %v", punkt, zahl(ist), zahl(soll))
		}
	}
}

func zahl(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

func TestBiogasHeartbeatCountsEvery500msNotPerRead(t *testing.T) {
	// Contract §11: the controller counts the heartbeat every 500 ms, whatever
	// its cycle; the box reads once a minute and sees 120 steps.
	_, woerter := fallB2(t)
	g, u := starte(t, woerter)
	herz := func() int {
		les := liesBild(t, g)
		if les.Kopf == nil {
			t.Fatalf("Bild nicht lesbar: %s", les.Grund)
		}
		return les.Kopf.Herzschlag
	}
	var folge []int
	for _, d := range []time.Duration{0, 0, 499 * time.Millisecond, time.Millisecond, time.Second, time.Minute} {
		u.weiter(d)
		folge = append(folge, herz())
	}
	// 40210 from case B2: two reads at once, +0 after 499 ms, +1 at 500 ms, +2 a second later, +120 a minute later.
	want := []int{40210, 40210, 40210, 40211, 40213, 40333}
	if len(folge) != len(want) {
		t.Fatalf("Herzschlag %v, erwartet %v", folge, want)
	}
	for i := range want {
		if folge[i] != want[i] {
			t.Fatalf("Herzschlag %v, erwartet %v", folge, want)
		}
	}

	woerter[geraetsim.BiogasHerzschlag] = 65535
	g.BiogasBild(woerter)
	u.weiter(500 * time.Millisecond)
	if h := herz(); h != 0 {
		t.Errorf("Herzschlag nach 65535: %d, erwartet 0", h)
	}
}
