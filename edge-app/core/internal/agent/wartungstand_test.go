package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
)

// abholer legt das RAM-Verzeichnis des Schluessel-Abholers nach, wie
// schluessel-holen.sh es schreibt ("zuletzt": Laufzeit der letzten gueltigen
// Antwort; "grund": warum die letzte Anfrage ohne Antwort blieb), und eine
// /proc/uptime daneben. Leere Werte = Datei fehlt.
func abholer(t *testing.T, uptime, zuletzt, grund string) (dir, up string) {
	t.Helper()
	root := t.TempDir()
	dir = filepath.Join(root, "vp-wartung")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	schreibe := func(pfad, inhalt string) {
		if inhalt == "" {
			return
		}
		if err := os.WriteFile(pfad, []byte(inhalt), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	up = filepath.Join(root, "uptime")
	schreibe(up, uptime)
	schreibe(filepath.Join(dir, "zuletzt"), zuletzt)
	schreibe(filepath.Join(dir, "grund"), grund)
	return dir, up
}

func TestWartungStandMeldetDieLetzteAntwortInSekundenDerLaufzeit(t *testing.T) {
	dir, up := abholer(t, "86400.53 170000.10\n", "85200\n", "")
	w := wartungStandAus(dir, up)
	if w == nil || w.LaufzeitS != 86400 || w.AntwortVorS == nil || *w.AntwortVorS != 1200 || w.Grund != "" {
		t.Fatalf("got %+v", w)
	}
}

// Wie edge-cyhchfr: die Box laeuft, der Wartungsserver antwortet nicht, und
// der Abholer nennt den Grund.
func TestWartungStandNenntDenGrundDesAbholers(t *testing.T) {
	grund := "Tunnel wg_wartung unten (keine Route zu 10.10.32.1 ueber den Tunnel)\n"
	dir, up := abholer(t, "2400.00 1.00\n", "", grund)
	w := wartungStandAus(dir, up)
	if w == nil || w.LaufzeitS != 2400 || w.AntwortVorS != nil {
		t.Fatalf("seit dem Start keine Antwort muss nil sein, nie 0: %+v", w)
	}
	if w.Grund != strings.TrimSpace(grund) {
		t.Fatalf("grund = %q", w.Grund)
	}
}

func TestWartungStandMachtDenGrundZuEinerBegrenztenZeile(t *testing.T) {
	dir, up := abholer(t, "600.0 1.0", "590", "eins\nzwei\x1b[31m"+strings.Repeat("x", 500))
	w := wartungStandAus(dir, up)
	if w == nil || strings.ContainsAny(w.Grund, "\n\x1b") || len([]rune(w.Grund)) != wartungGrundMax {
		t.Fatalf("grund = %q", w.Grund)
	}
	if !strings.HasPrefix(w.Grund, "eins zwei [31m") {
		t.Fatalf("grund = %q", w.Grund)
	}
}

// Nichts Ehrliches zu sagen: kein Block, statt "nie geantwortet" zu erfinden.
func TestWartungStandSagtNichtsOhneVerlaesslicheAngabe(t *testing.T) {
	faelle := map[string]func(t *testing.T) (string, string){
		"kein Abholer-Verzeichnis": func(t *testing.T) (string, string) {
			_, up := abholer(t, "100.0 1.0", "", "")
			return filepath.Join(t.TempDir(), "fehlt"), up
		},
		"Laufzeit unlesbar":  func(t *testing.T) (string, string) { return abholer(t, "", "50", "") },
		"Laufzeit kein Wert": func(t *testing.T) (string, string) { return abholer(t, "jetzt", "50", "") },
		"zuletzt unlesbar":   func(t *testing.T) (string, string) { return abholer(t, "100.0 1.0", "gestern", "") },
		"zuletzt nach jetzt": func(t *testing.T) (string, string) { return abholer(t, "100.0 1.0", "101", "") },
	}
	for name, f := range faelle {
		t.Run(name, func(t *testing.T) {
			if w := wartungStandAus(f(t)); w != nil {
				t.Fatalf("got %+v", w)
			}
		})
	}
}

// Docker-Box: kein Abholer, kein Lesen, kein Block - auch mit gesetztem Pfad.
func TestWartungStandLiestNurAufDerGoKernBox(t *testing.T) {
	dir, _ := abholer(t, "100.0 1.0", "90", "")
	a := withNetStore(t)
	a.Cfg.BoxArt = geraetesuche.BoxArtDocker
	a.Cfg.WartungDir = dir
	if w := a.wartungStand(); w != nil {
		t.Fatalf("Docker-Box meldet einen Abholer: %+v", w)
	}
	a.Cfg.BoxArt = geraetesuche.BoxArtEdgeLight
	a.Cfg.WartungDir = ""
	if w := a.wartungStand(); w != nil {
		t.Fatalf("ohne Verzeichnis kein Block: %+v", w)
	}
}

// Der Herzschlag traegt den Abholer-Stand im network-Block, auch wenn die
// Box sonst nichts ueber ihr Netz weiss - in der Form, die die API liest
// (UpdateStatusListener.storeWartung).
func TestNetworkSummaryTraegtDenAbholerStand(t *testing.T) {
	a := withNetStore(t)
	a.wlanVerbindungFn = func() (string, *int) { return "", nil }
	vor := int64(1200)
	a.wartungStandFn = func() *cloud.WartungStand {
		return &cloud.WartungStand{LaufzeitS: 86400, AntwortVorS: &vor, Grund: "keine Antwort von 10.10.32.1:8022"}
	}
	n := a.networkSummary()
	if n == nil || n.Wartung == nil {
		t.Fatalf("kein Block: %+v", n)
	}
	b, err := json.Marshal(n)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"wartung":{"laufzeit_s":86400,"antwort_vor_s":1200,"grund":"keine Antwort von 10.10.32.1:8022"}`) {
		t.Fatalf("Form: %s", b)
	}

	a.wartungStandFn = func() *cloud.WartungStand { return &cloud.WartungStand{LaufzeitS: 60} }
	b, _ = json.Marshal(a.networkSummary())
	if !strings.Contains(string(b), `"wartung":{"laufzeit_s":60}`) {
		t.Fatalf("seit dem Start keine Antwort: Feld fehlt, nie 0: %s", b)
	}

	a.wartungStandFn = func() *cloud.WartungStand { return nil }
	if n := a.networkSummary(); n != nil {
		t.Fatalf("nichts bekannt - kein Block: %+v", n)
	}
}
