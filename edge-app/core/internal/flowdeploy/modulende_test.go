package flowdeploy

import (
	"encoding/json"
	"testing"
)

// Endet ein Modul, schickt die Cloud den Soll-Satz ohne Flows und Logiken (VOE-156, modul-sperre; der Satz ist immer der
// vollständige Sollbestand, nie ein Unterschied). Dieser Test belegt am Kern, den alle drei Boxarten teilen, dass daraus
// ein leerer Lauf wird, der einen Neustart überlebt:
//   - Docker-Box: Node-RED-Laufzeit, der Reiter der Regel verschwindet, ein fremder Reiter der Vorlage bleibt;
//   - Edge Light und Edge Industrie: lokale Laufzeit und Logik-Laufzeit im Kern, beide laufen leer.
//
// Die Einstellungen der Box bleiben (hier: der fremde Reiter), und nichts meldet einen Fehler.

func leererSatz(t *testing.T) []byte {
	t.Helper()
	return makeDeployment(t)
}

func TestModulendeLeertDieDockerBox(t *testing.T) {
	nr := newFakeNR()
	dep := newDeployer(t, nr)
	dir := dep.dir
	nr.config = []json.RawMessage{json.RawMessage(`{"id":"tab-auto","type":"tab","label":"Vorlage"}`)}

	dep.HandleDeployment(makeDeployment(t, makeArtifact(t, 7, nil)))
	if !nr.tabIDs()["vpflow-4e1c2b3a-v7"] {
		t.Fatal("Vorbedingung: die Regel läuft")
	}

	dep.HandleDeployment(leererSatz(t))
	tabs := nr.tabIDs()
	if len(tabs) != 1 || !tabs["tab-auto"] {
		t.Fatalf("der Reiter der Regel muss weg, der fremde bleiben: %v", tabs)
	}
	if sum := dep.Summary(); sum == nil || len(sum.Applied) != 0 {
		t.Fatalf("nichts ist mehr angewendet: %+v", sum)
	}

	// Neustart der Box ohne Cloud: der gespeicherte Satz ist leer, nichts kommt zurück.
	nr2 := newFakeNR()
	nr2.config = []json.RawMessage{json.RawMessage(`{"id":"tab-auto","type":"tab","label":"Vorlage"}`)}
	dep2 := NewDeployer(Deps{NR: nr2, DataDir: dir, CoreVersion: "2.1.3", Registry: testRegistry,
		Identity: func() Identity { return Identity{TenantID: tTenant, SiteID: tSite, DeviceID: tDevice} }})
	dep2.Reconcile()
	if tabs := nr2.tabIDs(); len(tabs) != 1 || !tabs["tab-auto"] {
		t.Fatalf("nach dem Neustart darf die zurückgezogene Regel nicht wiederkommen: %v", tabs)
	}
}

func TestModulendeLeertEdgeLightUndEdgeIndustrie(t *testing.T) {
	dir := t.TempDir()
	neu := func() (*Deployer, *fakeLokal, *fakeLogik) {
		dep := NewDeployer(Deps{DataDir: dir, CoreVersion: "2.1.3", Registry: testRegistry,
			Identity: func() Identity { return Identity{TenantID: tTenant, SiteID: tSite, DeviceID: tDevice} }})
		l := &fakeLokal{version: "0.5.0"}
		lg := &fakeLogik{}
		dep.SetLokaleLaufzeit(l)
		dep.SetLogikLaufzeit(lg)
		return dep, l, lg
	}
	dep, l, lg := neu()
	dep.HandleDeployment(makeDeployment(t, consumerRuleArtifact(t, 3, "0.5.0"), logikArtifact(t, 3, tLogic, nil)))
	if len(l.last()) != 1 || len(lg.last()) != 1 {
		t.Fatalf("Vorbedingung: Regel und Logik laufen (lokal %d, Logik %d)", len(l.last()), len(lg.last()))
	}

	dep.HandleDeployment(leererSatz(t))
	if len(l.last()) != 0 || len(lg.last()) != 0 {
		t.Fatalf("beide Laufzeiten laufen leer: lokal %+v, Logik %+v", l.last(), lg.last())
	}
	if sum := dep.Summary(); sum == nil || len(sum.Applied) != 0 {
		t.Fatalf("zurückgezogen heißt: keine Rückmeldung mehr, kein Fehler: %+v", sum)
	}

	// Neustart ohne Cloud: die Laufzeiten bekommen den leeren Satz, nicht den alten.
	_, l2, lg2 := neu()
	if len(l2.last()) != 0 || len(lg2.last()) != 0 {
		t.Fatalf("nach dem Neustart bleibt es leer: lokal %+v, Logik %+v", l2.last(), lg2.last())
	}
}
