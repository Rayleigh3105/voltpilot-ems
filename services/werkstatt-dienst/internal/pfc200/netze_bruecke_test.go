package pfc200_test

import (
	"context"
	"fmt"
	"net"
	"net/netip"
	"sync"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
)

// brueckeWackelt umhüllt eine Werkbank und lässt die Verbindung zu EINEM
// Ziel-Port die ersten rest Male mit „Brücke … nicht erreichbar“ scheitern -
// genau der Fehler eines einzelnen Verbindungsversuchs, wenn das WLAN des
// Raspberry Pi kurz wackelt (Lauf 2026-12-03-135907-0293 am Werk). Danach
// leitet sie wie die echte Werkbank durch.
type brueckeWackelt struct {
	pfc200.Werkbank
	zielPort uint16
	mu       sync.Mutex
	rest     int
	traf     int // wie oft der Aussetzer wirklich zuschlug
}

func (w *brueckeWackelt) Dial(ctx context.Context, ziel netip.AddrPort) (net.Conn, error) {
	w.mu.Lock()
	if w.rest > 0 && ziel.Port() == w.zielPort {
		w.rest--
		w.traf++
		w.mu.Unlock()
		return nil, fmt.Errorf("Brücke 192.168.0.157:22 nicht erreichbar: dial tcp 192.168.0.157:22: i/o timeout")
	}
	w.mu.Unlock()
	return w.Werkbank.Dial(ctx, ziel)
}

// Ein kurzer Aussetzer der Brücke während des Schritts netze (hier bei der
// Probe auf Modbus 502) darf den Lauf NICHT beenden: Er wird im Rahmen der
// Schritt-Frist überbrückt, und der Lauf läuft bis zur Abnahme durch.
// Vor dem Fix endete der Lauf hier sofort als bruecke_weg (Captain 03.12.2026:
// „bei mir schaut des jetzt so aus als ob der Run nicht geklappt hat“).
func TestNetzeUeberbruecktKurzenBrueckenAussetzer(t *testing.T) {
	t.Parallel()
	a := neu(t)
	wackel := &brueckeWackelt{Werkbank: a.k.Werkbank, zielPort: 502, rest: 2}
	a.k.Werkbank = wackel
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s", z, l.Stand().Schritt, l.Stand().Grund)
	}
	if wackel.traf < 2 {
		t.Fatalf("der Aussetzer schlug nur %d-mal zu - die Probe hat nichts bewiesen", wackel.traf)
	}
	if b := a.belege(t, l); b["netze"].Leer() {
		t.Fatal("der Schritt netze hat keinen Beleg")
	}
}

// Die Firewall des PFC200 verwirft Modbus 502 am Anlagennetz stumm (DROP):
// Der Kanalaufbau der Brücke bleibt unbeantwortet, bis die Verbinden-Frist
// abläuft. Das ist das gewünschte „zu“ - kein Brücken-Ausfall. Vor dem Fix
// deutete der Werkbank-Client den Fristablauf als „Brücke … nicht erreichbar:
// … i/o timeout“, und der Lauf hielt in netze als bruecke_weg an, obwohl die
// Brücke die ganze Zeit antwortete (Lauf 2026-12-04-122630-c904, 03.12. und
// 04.12.2026 am Werk; netze hat auf einem echten PFC200 nie geendet).
func TestNetzeModbusStummVerworfenBeendetLaufNicht(t *testing.T) {
	t.Parallel()
	a := neu(t)
	// Die Verbinden-Frist zahlt die Probe am stummen Port genau einmal; die
	// kurze Netz-Frist hält den Fehlerfall (bruecke_weg nach z.Netz) kurz.
	a.k.Zeiten.Verbinden = 5 * time.Second
	a.k.Zeiten.Netz = 10 * time.Second
	a.b.SetzeStumm("10.213.0.1:502")
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		s := l.Stand()
		t.Fatalf("Zustand %s im Schritt %s (Fall %s): %s", z, s.Schritt, s.Fall, s.Grund)
	}
	if a.b.StummTraf() == 0 {
		t.Fatal("die Brücke wurde nie nach dem stummen Ziel gefragt - die Probe hat nichts bewiesen")
	}
	if b := a.belege(t, l); b["netze"].Leer() {
		t.Fatal("der Schritt netze hat keinen Beleg")
	}
}

// Bleibt die Brücke die ganze Schritt-Frist über weg, hält der Lauf als
// bruecke_weg an (Selbst, „Nochmal“) - mit einem ehrlichen Grund, nicht mit
// einer frei erfundenen „Frist von …“.
func TestNetzeHaeltAnWennBrueckeDauerhaftWeg(t *testing.T) {
	t.Parallel()
	a := neu(t)
	// Kurzes Netz-Fenster: Der Schritt überbrückt bis z.Netz, dann steht der
	// Fehler fest. So muss der Test nicht die volle Minute warten.
	a.k.Zeiten.Netz = 3 * time.Second
	wackel := &brueckeWackelt{Werkbank: a.k.Werkbank, zielPort: 8484, rest: 1 << 30}
	a.k.Werkbank = wackel
	l, z := a.fahre(t, pfc200.AbWerk)
	s := l.Stand()
	if z != lauf.Angehalten || s.Schritt != "netze" || s.Fall != faelle.BrueckeWeg {
		t.Fatalf("Zustand %s, Schritt %s, Fall %s: %s", z, s.Schritt, s.Fall, s.Grund)
	}
	if !s.NochmalMoeglich {
		t.Fatal("bruecke_weg sollte „Nochmal“ anbieten")
	}
}
