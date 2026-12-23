package biogasbild

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
)

// Laufzeit is the Biogas part of the measurement runtime: plan the biogas.*
// selections of a desired config against the binding, read every controller
// once a minute (FC4 only - this package has no way to write), judge each
// image once, and hand back what goes on the local bus: samples, device events
// and read receipts. The caller does the I/O (internal/layer1/biogas.go).
//
// The leading rule is the Erzeuger image's: a component that cannot be
// resolved is refused, never read against anything else. A wrong value is
// worse than none, and unknown is never 0.

// Budget reasons are the closed vocabulary of the config status.
const (
	GrundUnbekannterPunkt = erzeugerbild.GrundUnbekannterPunkt
	GrundTakt             = erzeugerbild.GrundTakt
	GrundNichtGebunden    = erzeugerbild.GrundNichtGebunden
	GrundBudgetSamples    = erzeugerbild.GrundBudgetSamples
)

// cadenceToleranz lets a value go out when its cadence is due within the jitter
// of the minute tick; without it a 60 s cadence would skip every other read.
const cadenceToleranz = 5 * time.Second

// Konfig is the Biogas part of a desired config (the selections only: the
// controller's address is the binding's, the image needs no parameters).
type Konfig struct {
	Revision       int64
	CatalogVersion string
	Auswahl        []erzeugerbild.Auswahl
}

type geplant struct {
	feld      Feld
	n         int // -1: the template over every block of the image, 0: gas
	requested string
	cadence   time.Duration
	entityID  string
	ziel      erzeugerbild.Ziel
}

type plan struct {
	revision   int64
	catalog    string
	auswahl    []geplant
	verbindung map[string]erzeugerbild.BindungsQuelle
}

// Laufzeit holds the active plan and the state that lives across ticks.
type Laufzeit struct {
	plan        *plan
	faellig     map[string]time.Time
	zahlen      map[string]Zahlen
	stand       map[string]wachtStand
	eingefroren map[string]bool
	letzte      map[string]time.Time
	fenster     []time.Time
}

type wachtStand struct {
	herzschlag int
	steht      int
}

// Plane judges the biogas selections of a config and activates the plan.
func (l *Laufzeit) Plane(k Konfig, b erzeugerbild.Bindung) erzeugerbild.PlanStatus {
	status := erzeugerbild.PlanStatus{Accepted: []string{}, Rejected: []erzeugerbild.Ablehnung{}}
	p := &plan{revision: k.Revision, catalog: k.CatalogVersion, verbindung: map[string]erzeugerbild.BindungsQuelle{}}
	gesehen := map[string]bool{}
	var biogas []erzeugerbild.Auswahl
	for _, s := range k.Auswahl {
		if IstBiogasSchluessel(s.PointKey) {
			biogas = append(biogas, s)
		}
	}
	geteilt := erzeugerbild.GeteiltePunkte(biogas)
	ablehnung := func(s erzeugerbild.Auswahl, grund string) {
		a := erzeugerbild.Ablehnung{PointKey: s.PointKey, Reason: grund}
		if geteilt[s.PointKey] {
			a.EntityID = s.EntityID
		}
		status.Rejected = append(status.Rejected, a)
	}
	for _, s := range biogas {
		ablehne := func(grund string) { ablehnung(s, grund) }
		schluessel := s.PointKey + "\x00" + strings.ToLower(s.EntityID)
		if gesehen[schluessel] {
			// Like the Erzeuger runtime: a duplicate names no component, the first one is the one read.
			status.Rejected = append(status.Rejected, erzeugerbild.Ablehnung{PointKey: s.PointKey, Reason: GrundUnbekannterPunkt})
			continue
		}
		gesehen[schluessel] = true
		f, n, ok := PunktTeile(s.PointKey)
		if !ok {
			ablehne(GrundUnbekannterPunkt)
			continue
		}
		if s.CadenceS < LesetaktS || s.CadenceS > 86400 {
			ablehne(GrundTakt)
			continue
		}
		ziel, ok := b.ZielVon(s.EntityID)
		if s.EntityID == "" || !ok || ziel.SourceID == "" {
			// A controller has its own source; "the primary device" is never one.
			ablehne(GrundNichtGebunden)
			continue
		}
		p.auswahl = append(p.auswahl, geplant{feld: f, n: n, requested: s.PointKey,
			cadence: time.Duration(s.CadenceS) * time.Second, entityID: s.EntityID, ziel: ziel})
		p.verbindung[ziel.Key] = b.Quellen[ziel.SourceID]
	}
	samples := 0.0
	for _, g := range p.auswahl {
		kopien := 1.0
		if g.n == -1 {
			kopien = float64(Hoechstens(g.feld.Abschnitt))
		}
		samples += kopien * 60 / g.cadence.Seconds()
	}
	if samples >= WerteGrenze-1e-9 {
		for _, g := range p.auswahl {
			ablehnung(erzeugerbild.Auswahl{PointKey: g.requested, EntityID: g.entityID}, GrundBudgetSamples)
		}
		l.aktiviere(nil)
		return status
	}
	angenommen := map[string]bool{}
	for _, g := range p.auswahl {
		if !angenommen[g.requested] {
			angenommen[g.requested] = true
			status.Accepted = append(status.Accepted, g.requested)
		}
	}
	if len(p.auswahl) == 0 {
		p = nil
	}
	l.aktiviere(p)
	return status
}

func (l *Laufzeit) aktiviere(p *plan) {
	keep := map[string]bool{}
	if p != nil {
		for _, g := range p.auswahl {
			keep[g.ziel.Key] = true
		}
	}
	for key := range l.stand {
		if !keep[key] {
			delete(l.stand, key)
			delete(l.eingefroren, key)
			delete(l.zahlen, key)
		}
	}
	l.plan = p
	l.faellig = map[string]time.Time{}
	l.letzte = map[string]time.Time{}
}

// Aktiv reports whether a plan with at least one biogas point is active.
func (l *Laufzeit) Aktiv() bool { return l.plan != nil }

// ZielRunde is one controller due this tick, with the counts the last good
// image announced (zero before the first one).
type ZielRunde struct {
	Ziel   erzeugerbild.Zielverbindung
	Zahlen Zahlen
}

// Runde is one tick's due controllers, claimed before the first byte goes out
// so the caller can read without holding the lock the runtime sits under.
type Runde struct {
	plan  *plan
	jetzt time.Time
	Ziele []ZielRunde
}

// Beginne claims the controllers whose minute is due (nil: none).
func (l *Laufzeit) Beginne(jetzt time.Time) *Runde {
	p := l.plan
	if p == nil {
		return nil
	}
	r := &Runde{plan: p, jetzt: jetzt}
	gesehen := map[string]bool{}
	for _, g := range p.auswahl {
		if gesehen[g.ziel.Key] {
			continue
		}
		gesehen[g.ziel.Key] = true
		if t, da := l.faellig[g.ziel.Key]; da && jetzt.Before(t) {
			continue
		}
		l.faellig[g.ziel.Key] = jetzt.Add(LesetaktS * time.Second)
		r.Ziele = append(r.Ziele, ZielRunde{Ziel: erzeugerbild.Zielverbindung{Ziel: g.ziel,
			Quelle: p.verbindung[g.ziel.Key]}, Zahlen: l.zahlen[g.ziel.Key]})
	}
	if len(r.Ziele) == 0 {
		return nil
	}
	return r
}

// Sitzung is the one thing a controller session can do here: read input
// registers. There is no write method on purpose.
type Sitzung interface {
	LeseEingang(start, count int) (woerter []uint16, klasse string)
}

// Oeffner opens a session to a controller; klasse is the error class of the
// source contract (unreachable, no_answer, invalid_response, timeout) when it
// cannot. release gives the session back.
type Oeffner func(ctx context.Context, z erzeugerbild.Zielverbindung) (s Sitzung, release func(), klasse string)

// ZielAntwort is everything one controller answered in a tick.
type ZielAntwort struct {
	Segmente []Segment
	Zahlen   Zahlen
	Anfragen int
	Klasse   string
}

// LiesZiel reads one controller in one session: the planned requests, and - when the head
// announces other counts than the plan was made with - the corrected plan
// once, so the image is judged from one pass. It holds no runtime state.
func LiesZiel(ctx context.Context, z ZielRunde, oeffne Oeffner) ZielAntwort {
	s, release, klasse := oeffne(ctx, z.Ziel)
	if klasse != "" || s == nil {
		return ZielAntwort{Klasse: klasse}
	}
	defer release()
	out := ZielAntwort{Zahlen: z.Zahlen}
	lies := func(zahlen Zahlen) bool {
		out.Segmente = nil
		for _, a := range PlaneAnfragen(zahlen) {
			w, k := s.LeseEingang(a.Start, a.Count)
			out.Anfragen++
			if k != "" || len(w) < a.Count {
				if k == "" {
					k = "invalid_response"
				}
				out.Klasse = k
				return false
			}
			out.Segmente = append(out.Segmente, Segment{Ab: a.Start, Woerter: w[:a.Count]})
		}
		return true
	}
	if !lies(z.Zahlen) {
		return out
	}
	if neu, ok := KopfZahlen(out.Segmente); ok && neu != z.Zahlen {
		out.Zahlen = neu
		lies(neu)
	}
	return out
}

// Fehlschlag is a controller read that gave no image. It is no receipt: the
// controller's data source is shared with the Erzeuger image, and a failure
// of this image alone must not turn that source stale. The server's own
// freshness rule (contract §13) sees a gap.
type Fehlschlag struct {
	Ziel   erzeugerbild.Ziel
	Klasse string
}

// Ergebnis is what one tick did. Belege are successes only.
type Ergebnis struct {
	Nachrichten  []erzeugerbild.Nachricht
	Belege       []erzeugerbild.Beleg
	Fehlschlaege []Fehlschlag
}

// Beende judges the answers of a Runde, in the order of its Ziele. A plan
// applied while the reads were on the wire never relabels them.
func (l *Laufzeit) Beende(r *Runde, antworten []ZielAntwort) Ergebnis {
	var out Ergebnis
	if r.plan != l.plan {
		return out
	}
	var kandidaten []kandidat
	gewaehlt := map[string]bool{}
	for i, z := range r.Ziele {
		var ant ZielAntwort
		if i < len(antworten) {
			ant = antworten[i]
		} else {
			ant.Klasse = "timeout"
		}
		ziel := z.Ziel.Ziel
		if ant.Klasse != "" {
			out.Fehlschlaege = append(out.Fehlschlaege, Fehlschlag{Ziel: ziel, Klasse: ant.Klasse})
			// The counts of the last good image may be what fails now (a shrunk equipment list): start from the head again.
			delete(l.zahlen, ziel.Key)
			continue
		}
		les := Lies(ant.Segmente)
		if les.Ergebnis != ErgebnisLesbar {
			out.Fehlschlaege = append(out.Fehlschlaege, Fehlschlag{Ziel: ziel, Klasse: les.Grund})
			l.vergissZiel(ziel.Key)
			delete(l.zahlen, ziel.Key)
			continue
		}
		if l.zahlen == nil {
			l.zahlen = map[string]Zahlen{}
		}
		out.Belege = append(out.Belege, erzeugerbild.Beleg{Ziel: ziel, Requests: ant.Anfragen})
		l.zahlen[ziel.Key] = les.Kopf.Zahlen
		steht, ereignisse := l.beobachte(ziel, r.plan, les.Kopf.Herzschlag, r.jetzt)
		for _, e := range ereignisse {
			out.Nachrichten = append(out.Nachrichten, erzeugerbild.Nachricht{Topic: erzeugerbild.EreignisTopic, Payload: e})
		}
		qualitaet := erzeugerbild.QualitaetGut
		if steht {
			qualitaet = erzeugerbild.QualitaetAlt
		}
		for _, g := range r.plan.auswahl {
			if g.ziel.Key != ziel.Key {
				continue
			}
			for _, w := range les.Werte {
				if w.Roh == nil || !g.trifft(w) {
					continue
				}
				key := ziel.Key + "\x00" + g.entityID + "\x00" + w.Punkt
				zuletzt, istFaellig := l.faelligWert(key, g, r.jetzt)
				if !istFaellig || gewaehlt[key] {
					continue
				}
				gewaehlt[key] = true
				s := erzeugerbild.Sample{PointKey: w.Punkt, Raw: json.Number(strconv.FormatInt(*w.Roh, 10)),
					Quality: qualitaet, EntityID: g.entityID}
				s.Decoded = skaliert(*w.Roh, w.Feld.Skala)
				kandidaten = append(kandidaten, kandidat{sample: s, ziel: ziel, key: key, zuletzt: zuletzt})
			}
		}
	}
	// What was due longest goes first: a value the minute's window had no room for
	// stays due and is ahead of the next tick, so no point is starved.
	sort.SliceStable(kandidaten, func(i, j int) bool { return kandidaten[i].zuletzt.Before(kandidaten[j].zuletzt) })
	samples := make([]erzeugerbild.Sample, len(kandidaten))
	ziele := make([]erzeugerbild.Ziel, len(kandidaten))
	for i, k := range kandidaten {
		samples[i], ziele[i] = k.sample, k.ziel
	}
	gesendet := l.veroeffentliche(samples, ziele, r, &out)
	for i := 0; i < gesendet; i++ {
		l.letzte[kandidaten[i].key] = r.jetzt
	}
	return out
}

type kandidat struct {
	sample  erzeugerbild.Sample
	ziel    erzeugerbild.Ziel
	key     string
	zuletzt time.Time
}

func (g geplant) trifft(w Wert) bool {
	if g.feld.Abschnitt != w.Feld.Abschnitt || g.feld.Name != w.Feld.Name {
		return false
	}
	return g.n == -1 || g.n == w.N
}

// faelligWert: a point goes out when its own cadence is due. It only reads: the
// slot is used up when the value is published, not when it is chosen.
func (l *Laufzeit) faelligWert(key string, g geplant, jetzt time.Time) (zuletzt time.Time, faellig bool) {
	t, da := l.letzte[key]
	return t, !da || jetzt.Sub(t) >= g.cadence-cadenceToleranz
}

func (l *Laufzeit) vergissZiel(ziel string) {
	for key := range l.letzte {
		if strings.HasPrefix(key, ziel+"\x00") {
			delete(l.letzte, key)
		}
	}
}

// stehtAb is the number of standing transitions at which the third equal
// reading is reached (contract §11: readings are counted, not transitions).
const stehtAb = StehtAbLesungen - 1

// beobachte takes the heartbeat of a readable image and returns whether the
// whole image is stale plus the device events it causes (each once per
// episode). A heartbeat that jumps back is no event here: the Erzeuger image of
// the same controller reports the program restart once, and a second event on
// the same data source would break the counters of its components twice.
// An unreadable image never reaches here: it is no observation.
func (l *Laufzeit) beobachte(ziel erzeugerbild.Ziel, p *plan, herzschlag int, jetzt time.Time) (bool, []erzeugerbild.Ereignis) {
	if l.stand == nil {
		l.stand, l.eingefroren = map[string]wachtStand{}, map[string]bool{}
	}
	vorher, da := l.stand[ziel.Key]
	var vh *int
	if da {
		v := vorher.herzschlag
		vh = &v
	}
	urteil := erzeugerbild.HerzschlagUrteil(vh, herzschlag, SchrittGrenze)
	steht := 0
	if urteil == "steht" {
		steht = vorher.steht + 1
	}
	l.stand[ziel.Key] = wachtStand{herzschlag: herzschlag, steht: steht}
	komponente := ""
	for _, g := range p.auswahl {
		if g.ziel.Key == ziel.Key {
			komponente = g.entityID
			break
		}
	}
	var raus []erzeugerbild.Ereignis
	melde := func(e erzeugerbild.Ereignis) {
		e.Zeitpunkt = erzeugerbild.Zeit(jetzt)
		e.Datenquelle = ziel.DataSourceID
		if e.Gueltig() {
			raus = append(raus, e)
		}
	}
	stale := steht >= stehtAb
	if stale && !l.eingefroren[ziel.Key] {
		lesungen := steht + 1
		melde(erzeugerbild.Ereignis{Art: "frozen_source", Komponente: komponente, Lesungen: &lesungen, Herzschlag: &herzschlag})
	}
	if steht == 0 {
		delete(l.eingefroren, ziel.Key)
	} else if stale {
		l.eingefroren[ziel.Key] = true
	}
	return stale, raus
}

// veroeffentliche puts one batch of the tick on the bus: at most 119 values in
// any minute (the contract's "under 120"); what does not fit is dropped and the
// batch says so (gap). It returns how many of the samples went out, the first ones.
func (l *Laufzeit) veroeffentliche(samples []erzeugerbild.Sample, ziele []erzeugerbild.Ziel, r *Runde, out *Ergebnis) int {
	grenze := r.jetzt.Add(-time.Minute)
	for len(l.fenster) > 0 && !l.fenster[0].After(grenze) {
		l.fenster = l.fenster[1:]
	}
	platz := max(0, WerteGrenze-1-len(l.fenster))
	behalten := min(platz, len(samples))
	for i := 0; i < behalten; i++ {
		l.fenster = append(l.fenster, r.jetzt)
	}
	for i := range samples {
		if i < behalten {
			out.Belege = append(out.Belege, erzeugerbild.Beleg{Ziel: ziele[i], Samples: 1})
		}
	}
	verworfen := len(samples) - behalten
	if behalten == 0 && verworfen == 0 {
		return 0
	}
	st := erzeugerbild.Stapel{CatalogVersion: r.plan.catalog, ObservedAt: erzeugerbild.JSZeit(r.jetzt), Samples: samples[:behalten]}
	rev := r.plan.revision
	st.AppliedRevision = &rev
	if verworfen > 0 {
		st.Gap, st.DroppedSamples = true, verworfen
	}
	out.Nachrichten = append(out.Nachrichten, erzeugerbild.Nachricht{Topic: erzeugerbild.SamplesTopic, Payload: st})
	return behalten
}

// skaliert is the raw number times the field's factor, shortest JSON form,
// rounded to 6 places so 534 * 0.1 is 53.4 and not 53.400000000000006.
func skaliert(roh int64, skala float64) json.Number {
	v := math.Round(float64(roh)*skala*1e6) / 1e6
	b, _ := json.Marshal(v)
	return json.Number(b)
}
