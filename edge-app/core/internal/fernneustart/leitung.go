package fernneustart

import (
	"context"
	"log/slog"
	"slices"
	"sync"
	"time"
)

// Ausfuehrer sind die festen Befehle einer Box-Art. Kein Argument kommt aus
// dem Auftrag: jede Methode tut genau eine Sache.
type Ausfuehrer interface {
	// Kann sagt, ob diese Box die Stufe ausführen kann (etwa: ist ein
	// Wartungstunnel eingerichtet?).
	Kann(stufe string) bool
	// Programm beendet dieses Programm geordnet; die Laufzeit (procd) startet
	// es neu. Kehrt nur mit einem Fehler zurück, sonst endet der Prozess.
	Programm() error
	// Tunnel baut den Wartungstunnel neu auf.
	Tunnel(ctx context.Context) error
	// Box startet die ganze Box neu.
	Box(ctx context.Context) error
	// BootID ist die Boot-Kennung des Kernels ("" = unbekannt).
	BootID() string
	// BoxLaeuftSeit ist der Start der Box (aus der Laufzeit des Kernels).
	BoxLaeuftSeit(jetzt time.Time) (time.Time, bool)
}

// Optionen verdrahten die Leitung mit der Box.
type Optionen struct {
	Identitaet func() Identitaet
	Ablage     *Ablage
	Ausfuehrer Ausfuehrer
	// UpdateLaeuft: probt die Box gerade eine neue Fassung? Dann weder
	// programm noch box (der Loader zählte den Neustart als Absturz).
	UpdateLaeuft func() bool
	// Senden schickt eine Quittung über die Cloud-Verbindung.
	Senden func(Quittung) error
	// Jetzt ist die Uhr (nil = time.Now).
	Jetzt func() time.Time
	// Gestartet ist der Start dieses Programms (laeuft_seit der Stufe programm).
	Gestartet time.Time
	// Warten wartet vor der Ausführung (nil = time.Sleep; Testnaht).
	Warten func(time.Duration)
	Log    *slog.Logger
}

// Leitung nimmt Aufträge an, führt sie aus und meldet sie - eine je Box.
type Leitung struct {
	o  Optionen
	mu sync.Mutex
	// aktuell ist der Auftrag, den DIESES Programm gerade ausführt ("" =
	// keiner). Solange er läuft, nimmt die Box keinen zweiten an.
	aktuell string
	// fertig wird geschlossen, wenn eine Ausführung in diesem Prozess endet
	// (nur für Tests: ein Tunnel-Auftrag ist dann gemeldet).
	fertig chan struct{}
}

// NeueLeitung baut die Leitung.
func NeueLeitung(o Optionen) *Leitung {
	if o.Jetzt == nil {
		o.Jetzt = time.Now
	}
	if o.Warten == nil {
		o.Warten = time.Sleep
	}
	if o.Log == nil {
		o.Log = slog.Default()
	}
	if o.Ablage == nil {
		o.Ablage = NeueAblage("")
	}
	return &Leitung{o: o}
}

// Nimm ist der Eingang für .../v2/fern-neustart. Er entscheidet sofort und
// kehrt sofort zurück: Quittungen und Ausführung laufen auf einer eigenen
// Goroutine. So quittiert die Cloud-Verbindung die MQTT-Nachricht, bevor
// irgendetwas ausgeführt wird (kein Nachliefern nach einem Neustart), und
// kein Senden wartet im Empfangsweg von Paho.
func (l *Leitung) Nimm(nutzlast []byte) {
	jetzt := l.o.Jetzt()
	u := Lies(nutzlast, l.o.Identitaet(), jetzt)
	switch u.Art {
	case Verwerfen:
		l.o.Log.Warn("fern-neustart: Auftrag verworfen", "warum", u.Warum)
		return
	case Ablehnen:
		l.ablehnen(u.Auftrag, u.Grund, jetzt)
		return
	}
	a := u.Auftrag
	l.mu.Lock()
	grund, schonBekannt := l.zulassen(a, jetzt)
	if schonBekannt {
		l.mu.Unlock()
		l.o.Log.Info("fern-neustart: Auftrag schon bekannt - nicht noch einmal", "auftrag_id", a.AuftragID)
		return
	}
	if grund != "" {
		l.mu.Unlock()
		l.ablehnen(a, grund, jetzt)
		return
	}
	e := Eintrag{AuftragID: a.AuftragID, Stufe: a.Stufe, AngenommenAm: jetzt}
	if a.Stufe == StufeBox {
		e.BootID = l.o.Ausfuehrer.BootID()
	}
	if err := l.o.Ablage.Aendern(func(alt []Eintrag) []Eintrag { return append(alt, e) }); err != nil {
		// Ohne Ablage keine Einmal-Regel über einen Neustart - dann nicht.
		l.mu.Unlock()
		l.o.Log.Error("fern-neustart: Ablage nicht geschrieben - nicht ausgeführt", "err", err)
		go l.senden(Quittung{AuftragID: a.AuftragID, Stufe: a.Stufe, Zustand: Fehlgeschlagen,
			Grund: GrundBefehlFehlgeschlagen, Ts: jetzt})
		return
	}
	l.aktuell = a.AuftragID
	l.fertig = make(chan struct{})
	l.mu.Unlock()
	l.o.Log.Info("fern-neustart: Auftrag angenommen", "auftrag_id", a.AuftragID, "stufe", a.Stufe,
		"ausgeloest_von", a.AusgeloestVon)
	go l.ausfuehren(a, jetzt)
}

// zulassen prüft unter der Sperre: Einmal, Gleichzeitig, Fähigkeit, Update,
// Abstand. Liefert den Ablehnungsgrund ("" = zugelassen).
func (l *Leitung) zulassen(a Auftrag, jetzt time.Time) (string, bool) {
	eintraege := l.o.Ablage.Lesen()
	for _, e := range eintraege {
		if e.AuftragID == a.AuftragID {
			return "", true
		}
	}
	if l.aktuell != "" {
		return GrundLaeuftSchon, false
	}
	if !l.o.Ausfuehrer.Kann(a.Stufe) {
		return GrundNichtUnterstuetzt, false
	}
	if (a.Stufe == StufeProgramm || a.Stufe == StufeBox) && l.o.UpdateLaeuft != nil && l.o.UpdateLaeuft() {
		return GrundUpdateLaeuft, false
	}
	abstand := Abstand(a.Stufe)
	for _, e := range eintraege {
		if e.Stufe != a.Stufe {
			continue
		}
		// Beide Richtungen: eine zurückgesprungene Uhr lässt keinen
		// zweiten Neustart durch.
		if d := jetzt.Sub(e.AngenommenAm); d < abstand && d > -abstand {
			return GrundZuOft, false
		}
	}
	return "", false
}

func (l *Leitung) ablehnen(a Auftrag, grund string, jetzt time.Time) {
	l.o.Log.Warn("fern-neustart: Auftrag abgelehnt", "auftrag_id", a.AuftragID, "stufe", a.Stufe, "grund", grund)
	go l.senden(Quittung{AuftragID: a.AuftragID, Stufe: a.Stufe, Zustand: Abgelehnt, Grund: grund, Ts: jetzt})
}

func (l *Leitung) senden(q Quittung) bool {
	if err := l.o.Senden(q); err != nil {
		l.o.Log.Warn("fern-neustart: Quittung nicht gesendet", "auftrag_id", q.AuftragID, "zustand", q.Zustand,
			"err", err)
		return false
	}
	return true
}

// ausfuehren: erst angenommen, dann warten, dann die feste Stufe.
func (l *Leitung) ausfuehren(a Auftrag, angenommenAm time.Time) {
	l.senden(Quittung{AuftragID: a.AuftragID, Stufe: a.Stufe, Zustand: Angenommen, Ts: angenommenAm})
	l.o.Warten(AusfuehrenNach)
	var err error
	switch a.Stufe {
	case StufeTunnel:
		ctx, cancel := context.WithTimeout(context.Background(), 3*BefehlZeitlimit) // down, up, vp-wartung
		err = l.o.Ausfuehrer.Tunnel(ctx)
		cancel()
		q := Quittung{AuftragID: a.AuftragID, Stufe: a.Stufe, Zustand: Ausgefuehrt, Ts: l.o.Jetzt()}
		if err != nil {
			q.Zustand, q.Grund = Fehlgeschlagen, GrundBefehlFehlgeschlagen
			l.o.Log.Error("fern-neustart: Tunnel nicht neu aufgebaut", "auftrag_id", a.AuftragID, "err", err)
		} else {
			l.o.Log.Info("fern-neustart: Tunnel neu aufgebaut", "auftrag_id", a.AuftragID)
		}
		l.beenden(a, q)
		return
	case StufeProgramm:
		l.o.Log.Info("fern-neustart: Programm startet neu", "auftrag_id", a.AuftragID)
		err = l.o.Ausfuehrer.Programm()
	case StufeBox:
		l.o.Log.Info("fern-neustart: Box startet neu", "auftrag_id", a.AuftragID)
		ctx, cancel := context.WithTimeout(context.Background(), BefehlZeitlimit)
		err = l.o.Ausfuehrer.Box(ctx)
		cancel()
	}
	if err != nil {
		l.o.Log.Error("fern-neustart: Neustart nicht ausgelöst", "auftrag_id", a.AuftragID, "stufe", a.Stufe,
			"err", err)
		l.beenden(a, Quittung{AuftragID: a.AuftragID, Stufe: a.Stufe, Zustand: Fehlgeschlagen,
			Grund: GrundBefehlFehlgeschlagen, Ts: l.o.Jetzt()})
		return
	}
	// Ohne Fehler endet der Prozess bzw. die Box; gemeldet wird nach dem Start
	// (Nachmelden). Läuft dieses Programm danach noch, hat der Befehl nichts
	// bewirkt: das ist keine Ausführung.
	l.o.Warten(NeustartSpaetestens)
	l.o.Log.Error("fern-neustart: kein Neustart - das Programm läuft noch", "auftrag_id", a.AuftragID,
		"stufe", a.Stufe)
	l.beenden(a, Quittung{AuftragID: a.AuftragID, Stufe: a.Stufe, Zustand: Fehlgeschlagen,
		Grund: GrundKeinNeustart, Ts: l.o.Jetzt()})
}

// beenden meldet die Endquittung eines Auftrags, der in diesem Prozess endete.
func (l *Leitung) beenden(a Auftrag, q Quittung) {
	if l.senden(q) {
		l.markieren(a.AuftragID)
	}
	l.mu.Lock()
	if l.aktuell == a.AuftragID {
		l.aktuell = ""
	}
	if l.fertig != nil {
		close(l.fertig)
		l.fertig = nil
	}
	l.mu.Unlock()
}

func (l *Leitung) markieren(auftragID string) {
	err := l.o.Ablage.Aendern(func(alt []Eintrag) []Eintrag {
		for i := range alt {
			if alt[i].AuftragID == auftragID {
				alt[i].Gemeldet = true
			}
		}
		return alt
	})
	if err != nil {
		l.o.Log.Warn("fern-neustart: Ablage nicht fortgeschrieben", "auftrag_id", auftragID, "err", err)
	}
}

// Nachmelden sendet die Endquittung offener Aufträge eines früheren Prozesses
// (programm, box) bzw. eines unterbrochenen (tunnel). Aufgerufen, sobald die
// Cloud-Verbindung steht - bei jedem Verbinden, idempotent.
func (l *Leitung) Nachmelden() {
	jetzt := l.o.Jetzt()
	l.mu.Lock()
	aktuell := l.aktuell
	l.mu.Unlock()
	for _, e := range l.o.Ablage.Lesen() {
		if e.Gemeldet || e.AuftragID == aktuell {
			continue
		}
		if jetzt.Sub(e.AngenommenAm) > NachmeldenHoechstens {
			l.o.Log.Info("fern-neustart: alter offener Auftrag gestrichen", "auftrag_id", e.AuftragID)
			l.markieren(e.AuftragID)
			continue
		}
		q := Quittung{AuftragID: e.AuftragID, Stufe: e.Stufe, Zustand: Ausgefuehrt, Ts: jetzt}
		switch e.Stufe {
		case StufeProgramm:
			seit := l.o.Gestartet
			q.LaeuftSeit = &seit
		case StufeBox:
			if seit, ok := l.o.Ausfuehrer.BoxLaeuftSeit(jetzt); ok {
				q.LaeuftSeit = &seit
			}
			if jetztBoot := l.o.Ausfuehrer.BootID(); e.BootID != "" && jetztBoot != "" && jetztBoot == e.BootID {
				q.Zustand, q.Grund = Fehlgeschlagen, GrundKeinNeustart
			}
		case StufeTunnel:
			q.Zustand, q.Grund = Fehlgeschlagen, GrundUnterbrochen
		default:
			l.markieren(e.AuftragID)
			continue
		}
		if !slices.Contains(Stufen, q.Stufe) {
			continue
		}
		if l.senden(q) {
			l.o.Log.Info("fern-neustart: nachgemeldet", "auftrag_id", e.AuftragID, "stufe", e.Stufe,
				"zustand", q.Zustand)
			l.markieren(e.AuftragID)
		}
	}
}

// Fertig liefert einen Kanal, der schließt, wenn die laufende Ausführung in
// diesem Prozess gemeldet ist (nil = keine läuft). Nur für Tests.
func (l *Leitung) Fertig() <-chan struct{} {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.fertig
}
