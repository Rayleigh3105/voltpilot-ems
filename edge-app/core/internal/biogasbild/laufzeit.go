package biogasbild

import (
	"context"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"
)

// The read loop is internal/bildlaufzeit, shared with the other value images;
// this file says how the Biogas image fits into it.

// The runtime's types for the Biogas image.
type (
	Laufzeit    = bildlaufzeit.Laufzeit[Zahlen, Abbild]
	Runde       = bildlaufzeit.Runde[Zahlen]
	ZielRunde   = bildlaufzeit.ZielRunde[Zahlen]
	ZielAntwort = bildlaufzeit.ZielAntwort
	Konfig      = bildlaufzeit.Konfig
	Ergebnis    = bildlaufzeit.Ergebnis
	Fehlschlag  = bildlaufzeit.Fehlschlag
	Sitzung     = bildlaufzeit.Sitzung
	Oeffner     = bildlaufzeit.Oeffner
	Segment     = bildlaufzeit.Segment
	Anfrage     = bildlaufzeit.Anfrage
)

// Budget reasons are the closed vocabulary of the config status.
const (
	GrundUnbekannterPunkt = bildlaufzeit.GrundUnbekannterPunkt
	GrundTakt             = bildlaufzeit.GrundTakt
	GrundNichtGebunden    = bildlaufzeit.GrundNichtGebunden
	GrundBudgetSamples    = bildlaufzeit.GrundBudgetSamples
)

// Abbild is the image as the shared read loop sees it.
type Abbild struct{}

func (Abbild) IstSchluessel(punkt string) bool { return IstBiogasSchluessel(punkt) }

func (Abbild) Waehle(punkt string) (bildlaufzeit.Wahl, bool) {
	f, n, ok := PunktTeile(punkt)
	if !ok {
		return bildlaufzeit.Wahl{}, false
	}
	kopien := 1
	if n == -1 {
		kopien = Hoechstens(f.Abschnitt)
	}
	return bildlaufzeit.Wahl{Vorlage: f.Vorlage(), N: n, Kopien: kopien}, true
}

func (Abbild) Anfragen(z Zahlen) []Anfrage { return PlaneAnfragen(z) }

func (Abbild) Lies(segs []Segment) bildlaufzeit.Gelesen[Zahlen] {
	les := Lies(segs)
	out := bildlaufzeit.Gelesen[Zahlen]{Grund: les.Grund}
	if les.Kopf != nil {
		out.HatKopf, out.Zahlen, out.Herzschlag = true, les.Kopf.Zahlen, les.Kopf.Herzschlag
	}
	for _, w := range les.Werte {
		out.Werte = append(out.Werte, bildlaufzeit.Wert{Punkt: w.Punkt, Vorlage: w.Feld.Vorlage(), N: w.N,
			Roh: w.Roh, Skala: w.Feld.Skala})
	}
	return out
}

// LiesZiel reads one controller (see bildlaufzeit).
func LiesZiel(ctx context.Context, z ZielRunde, oeffne Oeffner) ZielAntwort {
	var l Laufzeit
	return l.LiesZiel(ctx, z, oeffne)
}
