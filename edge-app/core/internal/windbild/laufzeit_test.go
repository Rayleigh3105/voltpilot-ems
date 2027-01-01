package windbild

import (
	"context"
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
)

// The wind read loop (VOE-545: up to 20 turbines per box, at most 120 values a
// minute; wind-bild.md §9, §10).

const (
	komp   = "00000000-0000-0000-0000-0000000e2001"
	pin    = "sps-1"
	quelle = "DQ-2001"
)

func bindung() erzeugerbild.Bindung {
	return erzeugerbild.Bindung{
		Entitaeten: map[string]erzeugerbild.BindungsEntitaet{
			komp: {EntityType: "anlagensteuerung", EdgeSourceID: pin, DataSourceID: quelle}},
		Quellen: map[string]erzeugerbild.BindungsQuelle{pin: {IP: "10.0.0.5", Port: 502, UnitID: 1}}}
}

// steuerung serves the words of one vector case; the heartbeat rises on each read of the head.
type steuerung struct{ woerter map[int]uint16 }

func neueSteuerung(t *testing.T, fall string) *steuerung {
	t.Helper()
	for _, f := range ladeVektoren(t).Faelle {
		if strings.HasPrefix(f.Name, fall+" ") {
			s := &steuerung{woerter: map[int]uint16{}}
			for _, seg := range f.Input.Segmente {
				for i, w := range seg.Woerter {
					s.woerter[seg.Ab+i] = w
				}
			}
			return s
		}
	}
	t.Fatalf("Fall %s fehlt", fall)
	return nil
}

func (s *steuerung) LeseEingang(start, count int) ([]uint16, string) {
	if start == Basis {
		s.woerter[Basis+8]++
	}
	out := make([]uint16, count)
	for i := range out {
		w, da := s.woerter[start+i]
		if !da {
			return nil, "no_answer"
		}
		out[i] = w
	}
	return out, ""
}

func tick(l *Laufzeit, s *steuerung, jetzt time.Time) []erzeugerbild.Sample {
	var out []erzeugerbild.Sample
	for _, st := range stapel(l, s, jetzt) {
		out = append(out, st.Samples...)
	}
	return out
}

func stapel(l *Laufzeit, s *steuerung, jetzt time.Time) []erzeugerbild.Stapel {
	r := l.Beginne(jetzt)
	if r == nil {
		return nil
	}
	oeffne := func(context.Context, erzeugerbild.Zielverbindung) (Sitzung, func(), string) { return s, func() {}, "" }
	ant := make([]ZielAntwort, len(r.Ziele))
	for i, z := range r.Ziele {
		ant[i] = LiesZiel(context.Background(), z, oeffne)
	}
	var out []erzeugerbild.Stapel
	for _, n := range l.Beende(r, ant).Nachrichten {
		if st, ok := n.Payload.(erzeugerbild.Stapel); ok {
			out = append(out, st)
		}
	}
	return out
}

func volleAuswahl() []erzeugerbild.Auswahl {
	var a []erzeugerbild.Auswahl
	for _, f := range Felder {
		a = append(a, erzeugerbild.Auswahl{PointKey: f.Vorlage(), CadenceS: f.KadenzS, EntityID: komp})
	}
	return a
}

var t0 = time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)

func TestZwanzigWindraederBleibenUnter120WertenJeMinute(t *testing.T) {
	// The box reads on a one-second ticker, so two reads are never exactly a
	// minute apart: the order must hold for a late clock as for an exact one.
	for _, abstand := range []time.Duration{time.Minute, time.Minute + 3*time.Millisecond, time.Minute + time.Second} {
		t.Run(abstand.String(), func(t *testing.T) {
			var l Laufzeit
			st := l.Plane(Konfig{Revision: 1, CatalogVersion: "x", Auswahl: volleAuswahl()}, bindung())
			if len(st.Rejected) != 0 || len(st.Accepted) != len(Felder) {
				t.Fatalf("Vollausbau abgelehnt: %+v", st.Rejected)
			}
			s := neueSteuerung(t, "W2")
			geliefert := map[string]bool{}
			for i := 0; i < 60; i++ {
				for _, st := range stapel(&l, s, t0.Add(time.Duration(i)*abstand)) {
					if len(st.Samples) >= 120 {
						t.Fatalf("Lesung %d: %d Werte, erlaubt unter 120", i, len(st.Samples))
					}
					// All five-minute values start together, so the first round of them
					// does not fit; after that the writer must not get a data gap.
					if i > 6 && st.Gap {
						t.Errorf("Lesung %d: Datenlücke, %d Werte verdrängt", i, st.DroppedSamples)
					}
					for _, p := range st.Samples {
						geliefert[p.PointKey] = true
					}
				}
			}
			// 6 park points and 7 for each of 20 turbines, none starved.
			if len(geliefert) != 6+7*20 {
				t.Errorf("%d Punkte geliefert, erwartet 146", len(geliefert))
			}
		})
	}
}

func TestPlanAb120WertenWirdAbgelehnt(t *testing.T) {
	var l Laufzeit
	a := volleAuswahl()
	for i := range a {
		if a[i].PointKey == "wind.rad[*].grund" {
			a[i].CadenceS = 60 // 113.2 - 4 + 20 = 129.2 values a minute
		}
	}
	st := l.Plane(Konfig{Auswahl: a}, bindung())
	if len(st.Accepted) != 0 || len(st.Rejected) != len(a) || st.Rejected[0].Reason != "budget_samples" || l.Aktiv() {
		t.Fatalf("Status %+v, aktiv %v", st, l.Aktiv())
	}
}

func TestEinundzwanzigstesWindradIstKeinPunkt(t *testing.T) {
	var l Laufzeit
	st := l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{
		{PointKey: "wind.rad[21].leistung", CadenceS: 60, EntityID: komp}}}, bindung())
	if len(st.Rejected) != 1 || st.Rejected[0].Reason != "unknown_point" {
		t.Errorf("Status %+v", st)
	}
}

// wind-bild.md §10: a changed state, fault or reason does not wait for its cadence.
func TestGeaenderterGrundGehtSofortHinaus(t *testing.T) {
	var l Laufzeit
	l.Plane(Konfig{Auswahl: []erzeugerbild.Auswahl{
		{PointKey: "wind.rad[3].grund", CadenceS: 300, EntityID: komp}}}, bindung())
	s := neueSteuerung(t, "W1")
	if pr := tick(&l, s, t0); len(pr) != 1 || pr[0].Decoded != "5" {
		t.Fatalf("erste Lesung: %+v, erwartet Grund 5", pr)
	}
	if pr := tick(&l, s, t0.Add(time.Minute)); len(pr) != 0 {
		t.Fatalf("unverändert vor der Kadenz: %+v", pr)
	}
	s.woerter[RadStart+2*RadBlock+10] = 0 // turbine 3: no reason any more
	if pr := tick(&l, s, t0.Add(2*time.Minute)); len(pr) != 1 || pr[0].Decoded != "0" {
		t.Fatalf("Änderung: %+v, erwartet Grund 0 sofort", pr)
	}
}
