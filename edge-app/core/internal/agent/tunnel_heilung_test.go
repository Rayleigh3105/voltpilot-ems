package agent

// Die Schranken der Selbstheilung des Wartungstunnels (tunnel_heilung.go). Die
// Regel selbst belegt internal/tunnelheilung.

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/otalight"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/tunnelheilung"
)

func TestTunnelHeilungNurEdgeLightVomLoader(t *testing.T) {
	a := lightPflegeBox(t)
	w := a.tunnelHeilungWaechter()
	if w == nil {
		t.Fatal("Edge Light vom Loader ohne Waechter")
	}
	// Das Gedaechtnis liegt im RAM-Verzeichnis des Loaders, neben ota/.
	if soll := filepath.Join(filepath.Dir(a.Cfg.OtaRAMDir), tunnelheilung.ZustandName); w.Zustand != soll {
		t.Fatalf("Gedaechtnis %q, soll %q", w.Zustand, soll)
	}

	for name, mach := range map[string]func(a *Agent){
		"Docker-Box":     func(a *Agent) { a.Cfg.BoxArt = "" },
		"Edge Industrie": func(a *Agent) { a.Cfg.BoxArt = geraetesuche.BoxArtEdgeIndustrie },
		"Edge Light ohne Loader (Labortest, Stufe 1)": func(a *Agent) { a.Cfg.OtaRAMDir = "" },
	} {
		b := lightPflegeBox(t)
		mach(b)
		if b.tunnelHeilungWaechter() != nil {
			t.Errorf("%s: Waechter, soll keiner", name)
		}
	}
}

// Waehrend der Probe eines neuen Stands ruht die Heilung: kein Blick, kein
// Befehl.
func TestTunnelHeilungRuhtWaehrendDerProbe(t *testing.T) {
	a := lightPflegeBox(t)
	w := a.tunnelHeilungWaechter()
	aufrufe := 0
	w.Befehl = func(context.Context, string, ...string) ([]byte, error) { aufrufe++; return nil, os.ErrNotExist }
	w.Proc = t.TempDir()
	if err := os.WriteFile(filepath.Join(w.Proc, "uptime"), []byte("100.0 1.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	schreibe(t, filepath.Join(a.Cfg.OtaRAMDir, otalight.FileProbe), "{}")
	if a.tunnelHeilen(context.Background(), w) || aufrufe != 0 {
		t.Fatalf("waehrend der Probe: Takt gelaufen, %d Aufrufe", aufrufe)
	}
	if err := os.Remove(filepath.Join(a.Cfg.OtaRAMDir, otalight.FileProbe)); err != nil {
		t.Fatal(err)
	}
	if !a.tunnelHeilen(context.Background(), w) || aufrufe == 0 {
		t.Fatal("nach der Probe kein Takt")
	}
}
