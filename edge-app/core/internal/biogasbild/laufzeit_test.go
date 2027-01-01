package biogasbild

import (
	"context"
	"sort"
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
)

// Runtime behavior of the Biogas part against the contract (biogas-bild.md
// §10 to §13): one read a minute, the full build delivers every point, a
// frozen heartbeat makes the image stale once, an unreadable image is no value.

const (
	komp   = "00000000-0000-0000-0000-0000000e2001"
	komp2  = "00000000-0000-0000-0000-0000000e2002"
	pin    = "sps-1"
	quelle = "DQ-2001"
)

func bindung() erzeugerbild.Bindung {
	return erzeugerbild.Bindung{
		Entitaeten: map[string]erzeugerbild.BindungsEntitaet{
			komp:  {EntityType: "anlagensteuerung", EdgeSourceID: pin, DataSourceID: quelle},
			komp2: {EntityType: "anlagensteuerung", EdgeSourceID: "fehlt", DataSourceID: "DQ-2"}},
		Quellen: map[string]erzeugerbild.BindungsQuelle{pin: {IP: "10.0.0.5", Port: 502, UnitID: 1}}}
}

// bild3 is the words of the vector case "B3 voll-ausgebaut" (8 tanks, 16 drives, 4 motors) by address.
func bild3(t *testing.T) map[int]uint16 {
	t.Helper()
	for _, f := range ladeVektoren(t).Faelle {
		if strings.HasPrefix(f.Name, "B3 ") {
			w := map[int]uint16{}
			for _, s := range f.Input.Segmente {
				for i, x := range s.Woerter {
					w[s.Ab+i] = x
				}
			}
			return w
		}
	}
	t.Fatal("Fall B3 fehlt")
	return nil
}

// steuerung serves input registers; the heartbeat rises on each read of the head unless it is frozen.
type steuerung struct {
	woerter  map[int]uint16
	einfrier bool
	reads    [][2]int
}

func (s *steuerung) LeseEingang(start, count int) ([]uint16, string) {
	s.reads = append(s.reads, [2]int{start, count})
	out := make([]uint16, count)
	for i := range out {
		w, da := s.woerter[start+i]
		if !da {
			return nil, "no_answer"
		}
		out[i] = w
	}
	if !s.einfrier && start <= 3008 && 3008 < start+count {
		s.woerter[3008]++
		out[3008-start] = s.woerter[3008]
	}
	return out, ""
}

func (s *steuerung) oeffner() Oeffner {
	return func(ctx context.Context, z erzeugerbild.Zielverbindung) (Sitzung, func(), string) {
		return s, func() {}, ""
	}
}

// tick runs one minute of the runtime the way layer1/bilder.go does.
func tick(l *Laufzeit, s *steuerung, jetzt time.Time) (*Runde, Ergebnis) {
	r := l.Beginne(jetzt)
	if r == nil {
		return nil, Ergebnis{}
	}
	ant := make([]ZielAntwort, len(r.Ziele))
	for i, z := range r.Ziele {
		ant[i] = LiesZiel(context.Background(), z, s.oeffner())
	}
	return r, l.Beende(r, ant)
}

func proben(e Ergebnis) []erzeugerbild.Sample {
	var out []erzeugerbild.Sample
	for _, n := range e.Nachrichten {
		if st, ok := n.Payload.(erzeugerbild.Stapel); ok {
			out = append(out, st.Samples...)
		}
	}
	return out
}

func alleVorlagen(kadenzProFeld bool) []erzeugerbild.Auswahl {
	var a []erzeugerbild.Auswahl
	for _, f := range Felder {
		c := 60
		if kadenzProFeld {
			c = f.KadenzS
		}
		a = append(a, erzeugerbild.Auswahl{PointKey: f.Vorlage(), CadenceS: c, EntityID: komp})
	}
	return a
}

var t0 = time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)

func TestVollausbauLiefertJedenPunktUnterDerGrenze(t *testing.T) {
	var l Laufzeit
	st := l.Plane(Konfig{Revision: 1, CatalogVersion: "x", Auswahl: alleVorlagen(true)}, bindung())
	if len(st.Rejected) != 0 {
		t.Fatalf("Vollausbau (114,8 Werte je Minute) abgelehnt: %+v", st.Rejected)
	}
	s := &steuerung{woerter: bild3(t)}
	erwartet := map[string]bool{}
	var segs []Segment
	for a, w := range bild3(t) {
		segs = append(segs, Segment{Ab: a, Woerter: []uint16{w}})
	}
	for _, w := range Lies(segs).Werte {
		if w.Roh != nil {
			erwartet[w.Punkt] = true
		}
	}
	geliefert := map[string]bool{}
	for i := 0; i < 8; i++ {
		_, e := tick(&l, s, t0.Add(time.Duration(i)*time.Minute))
		pr := proben(e)
		if len(pr) >= WerteGrenze {
			t.Fatalf("Minute %d: %d Werte, erlaubt unter %d", i, len(pr), WerteGrenze)
		}
		for _, p := range pr {
			geliefert[p.PointKey] = true
		}
	}
	var fehlt []string
	for k := range erwartet {
		if !geliefert[k] {
			fehlt = append(fehlt, k)
		}
	}
	sort.Strings(fehlt)
	if len(fehlt) > 0 {
		t.Errorf("%d Punkte in 8 Minuten nie geliefert, z. B. %v", len(fehlt), fehlt[:min(5, len(fehlt))])
	}
}

func TestPlanUeberDerGrenzeWirdAbgelehntMitKomponente(t *testing.T) {
	var l Laufzeit
	a := alleVorlagen(false) // alles im 60-s-Takt: weit über 120 Werte je Minute
	st := l.Plane(Konfig{Auswahl: a}, bindung())
	if len(st.Accepted) != 0 || len(st.Rejected) != len(a) || st.Rejected[0].Reason != GrundBudgetSamples {
		t.Fatalf("Status %+v", st)
	}
	if l.Aktiv() {
		t.Error("ein abgelehnter Plan darf nicht lesen")
	}
	// Derselbe Punkt an zwei Komponenten: die Ablehnung nennt die Komponente.
	st = l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{
		{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp},
		{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp2}}}, bindung())
	if len(st.Rejected) != 1 || st.Rejected[0].EntityID != komp2 || st.Rejected[0].Reason != GrundNichtGebunden {
		t.Errorf("geteilter Punkt: %+v", st.Rejected)
	}
	// Ein genau doppelter Eintrag nennt keine Komponente: die erste wird gelesen.
	st = l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{
		{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp},
		{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp}}}, bindung())
	if len(st.Accepted) != 1 || len(st.Rejected) != 1 || st.Rejected[0].EntityID != "" || st.Rejected[0].Reason != GrundUnbekannterPunkt {
		t.Errorf("doppelter Punkt: %+v", st)
	}
}

func TestHoechstensEineLesungJeMinute(t *testing.T) {
	var l Laufzeit
	l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp}}}, bindung())
	s := &steuerung{woerter: bild3(t)}
	for _, sek := range []int{0, 15, 30, 59} {
		r, _ := tick(&l, s, t0.Add(time.Duration(sek)*time.Second))
		if (sek == 0) != (r != nil) {
			t.Fatalf("nach %d s: Lesung %v", sek, r != nil)
		}
	}
	if r, _ := tick(&l, s, t0.Add(60*time.Second)); r == nil {
		t.Fatal("nach 60 s ist die nächste Minute fällig")
	}
	for _, rd := range s.reads {
		if rd[1] > MaxWoerterJeAnfrage {
			t.Errorf("Anfrage mit %d Wörtern", rd[1])
		}
	}
}

func TestStehenderHerzschlagMachtAltUndMeldetEinmalFrozen(t *testing.T) {
	var l Laufzeit
	l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp}}}, bindung())
	s := &steuerung{woerter: bild3(t), einfrier: true}
	var qual []string
	frozen := 0
	for i := 0; i < 5; i++ {
		_, e := tick(&l, s, t0.Add(time.Duration(i)*time.Minute))
		for _, p := range proben(e) {
			qual = append(qual, p.Quality)
		}
		for _, n := range e.Nachrichten {
			if ev, ok := n.Payload.(erzeugerbild.Ereignis); ok {
				if ev.Art != "frozen_source" {
					t.Errorf("Ereignis %q: Neustarts meldet das Erzeuger-Bild", ev.Art)
				}
				frozen++
			}
		}
	}
	if strings.Join(qual, ",") != "good,good,stale,stale,stale" || frozen != 1 {
		t.Errorf("Güte %v, frozen_source %d mal; erwartet good,good,stale,stale,stale und einmal", qual, frozen)
	}
}

func TestSpringenderHerzschlagIstKeinEreignisDesBiogasBilds(t *testing.T) {
	var l Laufzeit
	l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp}}}, bindung())
	s := &steuerung{woerter: bild3(t)}
	tick(&l, s, t0)
	s.woerter[3008] = 12 // Rücksprung um mehr als 600
	_, e := tick(&l, s, t0.Add(time.Minute))
	for _, n := range e.Nachrichten {
		if _, ok := n.Payload.(erzeugerbild.Ereignis); ok {
			t.Errorf("Ereignis beim Rücksprung: %+v", n.Payload)
		}
	}
}

func TestNichtLesbaresBildLiefertKeinenWertUndVergisstDieAnzahlen(t *testing.T) {
	var l Laufzeit
	l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{{PointKey: "biogas.b[*].temperatur", CadenceS: 60, EntityID: komp}}}, bindung())
	s := &steuerung{woerter: bild3(t)}
	if _, e := tick(&l, s, t0); len(proben(e)) != 8 {
		t.Fatalf("erste Lesung: %d Werte, erwartet 8 Behälter", len(proben(e)))
	}
	s.woerter[3000] = 0 // fremde Signatur
	_, e := tick(&l, s, t0.Add(time.Minute))
	if len(proben(e)) != 0 {
		t.Error("ein nicht lesbares Bild darf keinen Wert liefern")
	}
	if len(e.Fehlschlaege) != 1 || e.Fehlschlaege[0].Klasse != GrundSignaturFremd || len(e.Belege) != 0 {
		t.Errorf("Fehlschläge %+v, Belege %+v: ein Fehlschlag ist kein Beleg der geteilten Quelle", e.Fehlschlaege, e.Belege)
	}
	s.woerter[3000], s.reads = 0x5650, nil
	tick(&l, s, t0.Add(2*time.Minute))
	if len(s.reads) == 0 || s.reads[0] != [2]int{3000, 30} {
		t.Errorf("Lesungen %v: die Anzahlen des letzten guten Bilds bleiben stehen", s.reads)
	}
}

func TestFehlgeschlageneLesungVergisstDieAnzahlen(t *testing.T) {
	var l Laufzeit
	l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{{PointKey: "biogas.gas.methan", CadenceS: 60, EntityID: komp}}}, bindung())
	s := &steuerung{woerter: bild3(t)}
	tick(&l, s, t0)
	delete(s.woerter, 3190) // Motorblock fällt aus der Liste der Steuerung
	s.reads = nil
	_, e := tick(&l, s, t0.Add(time.Minute))
	if len(e.Fehlschlaege) != 1 || len(e.Belege) != 0 {
		t.Fatalf("Fehlschläge %+v, Belege %+v: die Lesung musste scheitern, ohne Beleg", e.Fehlschlaege, e.Belege)
	}
	s.reads = nil
	tick(&l, s, t0.Add(2*time.Minute))
	if len(s.reads) == 0 || s.reads[0] != [2]int{3000, 30} {
		t.Errorf("Lesungen %v: nach einer gescheiterten Lesung beginnt die nächste wieder mit Kopf und Gas", s.reads)
	}
}
