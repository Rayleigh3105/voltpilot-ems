package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/fernneustart"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/otalight"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/state"
)

// Der Fern-Neustart im Agenten (docs/contracts/v2/mqtt-fern-neustart.md): nur
// Edge Light trägt die Stufen, abonniert und meldet die Fähigkeit; die
// Entscheidungen selbst prüft internal/fernneustart.

type fnAusfuehrer struct{ gerufen chan string }

func (f fnAusfuehrer) Kann(string) bool { return true }
func (f fnAusfuehrer) Programm() error  { f.gerufen <- fernneustart.StufeProgramm; return nil }
func (f fnAusfuehrer) Tunnel(context.Context) error {
	f.gerufen <- fernneustart.StufeTunnel
	return nil
}
func (f fnAusfuehrer) Box(context.Context) error                 { f.gerufen <- fernneustart.StufeBox; return nil }
func (f fnAusfuehrer) BootID() string                            { return "boot-1" }
func (f fnAusfuehrer) BoxLaeuftSeit(time.Time) (time.Time, bool) { return time.Time{}, false }

func fnAgent(t *testing.T, boxArt string) *Agent {
	t.Helper()
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.OtaRAMDir = t.TempDir()
	cfg.BoxArt = boxArt
	a := &Agent{Cfg: cfg, State: state.New("fn-ref", "test"), gestartet: time.Now()}
	a.State.Update(func(s *state.Snapshot) { s.TenantID, s.SiteID, s.DeviceID = gsTenant, gsSite, gsDevice })
	return a
}

func TestFernNeustartNurEdgeLight(t *testing.T) {
	for _, art := range []string{geraetesuche.BoxArtDocker, geraetesuche.BoxArtEdgeIndustrie} {
		a := fnAgent(t, art)
		a.fernNeustart = a.neuerFernNeustart()
		if a.fernNeustart != nil || a.fernNeustartHandler() != nil {
			t.Fatalf("%s: abonniert den Fern-Neustart", art)
		}
		if slices.Contains(cloud.BuiltSupports(a.boxArt()), fernneustart.Faehigkeit) {
			t.Fatalf("%s: meldet %s", art, fernneustart.Faehigkeit)
		}
		a.fernNeustartNachmelden() // ohne Leitung: nichts, kein Absturz
	}
	a := fnAgent(t, geraetesuche.BoxArtEdgeLight)
	a.fernNeustart = a.neuerFernNeustart()
	if a.fernNeustart == nil || a.fernNeustartHandler() == nil {
		t.Fatal("Edge Light abonniert den Fern-Neustart nicht")
	}
	if !slices.Contains(cloud.BuiltSupports(a.boxArt()), fernneustart.Faehigkeit) {
		t.Fatal("Edge Light meldet die Fähigkeit nicht")
	}
}

// Ein Auftrag läuft durch den echten Eingang bis zur festen Stufe; die Ablage
// liegt im Datenverzeichnis (übersteht einen Neustart). Ohne Cloud-Verbindung
// geht keine Quittung hinaus - ausgeführt wird trotzdem.
func TestFernNeustartEdgeLightFuehrtAusUndMerktImDatenverzeichnis(t *testing.T) {
	a := fnAgent(t, geraetesuche.BoxArtEdgeLight)
	gerufen := make(chan string, 1)
	a.fernNeustartAusfuehrer = fnAusfuehrer{gerufen: gerufen}
	a.fernNeustart = a.neuerFernNeustart()
	am := time.Now().UTC().Truncate(time.Second)
	raw, _ := json.Marshal(map[string]any{"schema_version": "1.0", "tenant_id": gsTenant, "site_id": gsSite,
		"device_id": gsDevice, "auftrag_id": "44444444-4444-4444-8444-444444444444", "stufe": "tunnel",
		"ausgeloest_am": am.Format(time.RFC3339), "gueltig_bis": am.Add(time.Minute).Format(time.RFC3339)})
	a.fernNeustartHandler()(raw)
	select {
	case s := <-gerufen:
		if s != fernneustart.StufeTunnel {
			t.Fatalf("ausgeführt %s", s)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("nicht ausgeführt")
	}
	if _, err := os.Stat(filepath.Join(a.Cfg.DataDir, fernneustart.DateiName)); err != nil {
		t.Fatalf("Ablage nicht im Datenverzeichnis: %v", err)
	}
}

// Während der Probe einer neuen Fassung (probe.json im RAM) kein Neustart von
// Programm oder Box: der Loader zählte ihn als Absturz.
func TestFernNeustartUpdateLaeuftAusDerProbe(t *testing.T) {
	a := fnAgent(t, geraetesuche.BoxArtEdgeLight)
	if a.fernNeustartUpdateLaeuft() {
		t.Fatal("ohne Probe läuft kein Update")
	}
	if err := os.WriteFile(filepath.Join(a.Cfg.OtaRAMDir, otalight.FileProbe), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if !a.fernNeustartUpdateLaeuft() {
		t.Fatal("Probe nicht erkannt")
	}
}
