package windbild

import (
	"context"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"
)

// The read loop is internal/bildlaufzeit, shared with the other value images;
// this file says how the Wind image fits into it.

// The runtime's types for the Wind image; the counts of a head are the number
// of turbines.
type (
	Laufzeit    = bildlaufzeit.Laufzeit[int, Abbild]
	Runde       = bildlaufzeit.Runde[int]
	ZielRunde   = bildlaufzeit.ZielRunde[int]
	ZielAntwort = bildlaufzeit.ZielAntwort
	Konfig      = bildlaufzeit.Konfig
	Ergebnis    = bildlaufzeit.Ergebnis
	Sitzung     = bildlaufzeit.Sitzung
	Oeffner     = bildlaufzeit.Oeffner
)

// Abbild is the image as the shared read loop sees it.
type Abbild struct{}

func (Abbild) IstSchluessel(punkt string) bool { return IstWindSchluessel(punkt) }

func (Abbild) Waehle(punkt string) (bildlaufzeit.Wahl, bool) {
	f, n, ok := PunktTeile(punkt)
	if !ok {
		return bildlaufzeit.Wahl{}, false
	}
	kopien := 1
	if n == -1 {
		kopien = MaxWindraeder
	}
	return bildlaufzeit.Wahl{Vorlage: f.Vorlage(), N: n, Kopien: kopien}, true
}

func (Abbild) Anfragen(n int) []bildlaufzeit.Anfrage { return PlaneAnfragen(n) }

func (Abbild) Lies(segs []bildlaufzeit.Segment) bildlaufzeit.Gelesen[int] {
	les := Lies(segs)
	out := bildlaufzeit.Gelesen[int]{Grund: les.Grund}
	if les.Kopf != nil {
		out.HatKopf, out.Zahlen, out.Herzschlag = true, les.Kopf.Windraeder, les.Kopf.Herzschlag
	}
	for _, w := range les.Werte {
		out.Werte = append(out.Werte, bildlaufzeit.Wert{Punkt: w.Punkt, Vorlage: w.Feld.Vorlage(), N: w.N,
			Roh: w.Roh, Skala: w.Feld.Skala, BeiAenderung: w.Feld.BeiAenderung})
	}
	return out
}

// LiesZiel reads one controller (see bildlaufzeit).
func LiesZiel(ctx context.Context, z ZielRunde, oeffne Oeffner) ZielAntwort {
	var l Laufzeit
	return l.LiesZiel(ctx, z, oeffne)
}
