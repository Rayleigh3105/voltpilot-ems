package agent

// Edge Light: Selbstheilung des Wartungstunnels (internal/tunnelheilung).
// Bekommt der Abholer der Fenster-Schluessel bei frischem Handshake 10 min
// keine gueltige Antwort, schreibt das Programm den Zustand ins Protokoll der
// Box und baut wg_wartung einmal neu auf - hoechstens einmal je Stunde, mit
// Rueckzug. Sie steht im Programm, weil nur das Programm mit dem normalen
// Update auf jede Box kommt; die Skripte unter /usr/libexec/vp-wartung tauscht
// kein Update.
//
// Schranken: nur Edge Light (Edge Industrie hat den Tunnel im eigenen
// Programm vp-wartung, ohne Weg im Kern; die Docker-Box hat keinen), nur ein
// vom Loader gestartetes Programm (das Gedaechtnis liegt in dessen RAM-
// Verzeichnis; Labortest und Stufe 1 fassen den Tunnel nie an), nie waehrend
// der Probe eines neuen Stands.

import (
	"context"
	"path/filepath"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/tunnelheilung"
)

const (
	// tunnelHeilungErsterBlick: nach dem Start erst Netz und Abholer
	// hochkommen lassen.
	tunnelHeilungErsterBlick = 3 * time.Minute
	tunnelHeilungTakt        = time.Minute
)

// tunnelHeilungWaechter: der Waechter dieser Box, nil, wo es keinen gibt.
func (a *Agent) tunnelHeilungWaechter() *tunnelheilung.Waechter {
	if a.boxArt() != geraetesuche.BoxArtEdgeLight || !a.otaLightLoaderBereit() {
		return nil
	}
	// Neben dem OTA-RAM-Verzeichnis im RAM des Loaders (/tmp/vp-edge-light):
	// uebersteht einen Neustart des Programms, nicht den der Box.
	return &tunnelheilung.Waechter{Zustand: filepath.Join(filepath.Dir(a.Cfg.OtaRAMDir), tunnelheilung.ZustandName)}
}

func (a *Agent) tunnelHeilungLoop(ctx context.Context, ersterBlick, takt time.Duration) {
	defer a.done.Done()
	w := a.tunnelHeilungWaechter()
	if w == nil {
		return
	}
	if !otaWait(ctx, ersterBlick) {
		return
	}
	for {
		a.tunnelHeilen(ctx, w)
		if !otaWait(ctx, takt) {
			return
		}
	}
}

// tunnelHeilen ist ein Takt; waehrend der Probe ruht er.
func (a *Agent) tunnelHeilen(ctx context.Context, w *tunnelheilung.Waechter) bool {
	if a.probeLaeuft() {
		return false
	}
	w.Schritt(ctx)
	return true
}
