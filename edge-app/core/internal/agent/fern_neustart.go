package agent

import (
	"fmt"
	"log/slog"
	"os"
	"path/filepath"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/fernneustart"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/otalight"
)

// Fern-Neustart über die Cloud (docs/contracts/v2/mqtt-fern-neustart.md): ein
// Auftrag auf .../v2/fern-neustart (nicht retained) startet eine von drei
// festen Stufen - programm, tunnel, box. Entscheiden, Ausführen und Melden
// liegen in fernneustart.Leitung; hier ist nur, was der Agent weiß: Identität,
// Box-Art, Datenverzeichnis, Update-Probe und die Cloud-Verbindung.
//
// Nur Edge Light führt die Stufen aus (OpenWrt: procd, ifup, vp-wartung,
// reboot). Die Docker-Box und Edge Industrie abonnieren das Topic nicht und
// melden die Fähigkeit nicht (cloud.BuiltSupports).

// fernNeustartAn: trägt diese Box-Art die Stufen?
func (a *Agent) fernNeustartAn() bool { return a.boxArt() == geraetesuche.BoxArtEdgeLight }

// neuerFernNeustart baut die Leitung; nil, wo die Box-Art sie nicht trägt.
func (a *Agent) neuerFernNeustart() *fernneustart.Leitung {
	if !a.fernNeustartAn() {
		return nil
	}
	var aus fernneustart.Ausfuehrer = fernneustart.OpenWrt{}
	if a.fernNeustartAusfuehrer != nil {
		aus = a.fernNeustartAusfuehrer
	}
	return fernneustart.NeueLeitung(fernneustart.Optionen{
		Identitaet: func() fernneustart.Identitaet {
			s := a.State.Get()
			return fernneustart.Identitaet{TenantID: s.TenantID, SiteID: s.SiteID, DeviceID: s.DeviceID}
		},
		// Im Datenverzeichnis (Edge Light: Flash), damit Einmal-Regel und
		// Nachmeldung einen Box-Neustart überleben.
		Ablage:       fernneustart.NeueAblage(a.Cfg.DataDir),
		Ausfuehrer:   aus,
		UpdateLaeuft: a.fernNeustartUpdateLaeuft,
		Senden:       a.sendeFernNeustartQuittung,
		Gestartet:    a.gestartet,
		Log:          slog.Default().WithGroup("fern_neustart"),
	})
}

// fernNeustartUpdateLaeuft: probt der Loader gerade eine neue Fassung? Dann
// zählte er einen Neustart des Programms als Absturz der Probe (boot.sh).
func (a *Agent) fernNeustartUpdateLaeuft() bool {
	_, err := os.Stat(filepath.Join(a.otaRAMDir(), otalight.FileProbe))
	return err == nil
}

// fernNeustartHandler ist der Eingang für den Link; nil = nicht abonniert.
func (a *Agent) fernNeustartHandler() func([]byte) {
	if a.fernNeustart == nil {
		return nil
	}
	return a.fernNeustart.Nimm
}

func (a *Agent) sendeFernNeustartQuittung(q fernneustart.Quittung) error {
	a.linkMu.Lock()
	link := a.link
	a.linkMu.Unlock()
	if link == nil || !link.Connected() {
		return fmt.Errorf("no cloud link")
	}
	return link.PublishFernNeustartQuittung(q)
}

// fernNeustartNachmelden meldet offene Aufträge eines früheren Prozesses nach,
// sobald die Cloud-Verbindung steht (bei jedem Verbinden, idempotent).
func (a *Agent) fernNeustartNachmelden() {
	if a.fernNeustart != nil {
		go a.fernNeustart.Nachmelden()
	}
}
