package agent

import (
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/state"
)

// Auftrag "Nebenposten" (Identitätsabgleich auf 30 min): mit stehender
// Verbindung fragt die Box alle 30 min, ohne Verbindung oder bei Zweifel an
// der Entfernung alle 5 min - sonst liefe cloud_erreicht einer Box ohne Link
// (state.CloudReachWindow) ab und das Einrichtungs-WLAN ginge auf.
func TestReconcileWait(t *testing.T) {
	slow := time.Duration(config.Defaults().ReconcileIntervalSeconds) * time.Second
	if slow != 30*time.Minute {
		t.Fatalf("Vorgabe des Abgleichs: %v", slow)
	}
	cases := []struct {
		name           string
		linkUp, doubt  bool
		interval, want time.Duration
	}{
		{"Link steht, alles klar", true, false, slow, 30 * time.Minute},
		{"Link weg", false, false, slow, 5 * time.Minute},
		{"404 wird bestaetigt oder Entfernung gilt", true, true, slow, 5 * time.Minute},
		{"eingestellt kuerzer als schnell", true, true, 100 * time.Millisecond, 100 * time.Millisecond},
	}
	for _, c := range cases {
		if got := reconcileWait(c.interval, c.linkUp, c.doubt); got != c.want {
			t.Errorf("%s: %v, erwartet %v", c.name, got, c.want)
		}
	}
	if reconcileFast >= state.CloudReachWindow {
		t.Errorf("schneller Abgleich %v muss unter dem Fenster %v bleiben", reconcileFast, state.CloudReachWindow)
	}
}
