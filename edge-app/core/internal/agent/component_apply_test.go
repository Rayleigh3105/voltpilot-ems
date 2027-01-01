package agent

// Der EINE Applier, an der Verdrahtung geprueft (Einheitsmodell Stufe 1). Die
// REGELN liegen in internal/componentapply und sind dort ohne Agent bewiesen;
// hier geht es um genau die Fragen, die nur der Agent beantworten kann:
//
//   - Aendert sich fuer eine BESTANDSANLAGE wirklich nichts? (die
//     Betriebs-Auflage dieses PRs - ein laufender Kunde darf durch diesen
//     Merge kein anderes Verhalten bekommen)
//   - Landet ein angewandter Plan wirklich in beiden Speichern UND auf beiden
//     retained Topics - und nur dann?
//   - Bleibt bei einer Verweigerung der vorherige Zustand VOLLSTAENDIG stehen?
//   - Ueberlebt „portal-verwaltet" einen Neustart?

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/componentapply"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
	edgelight "git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/layer1"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

const applyDeyeDriver = `{"brand":"deye","model":"sun-30k-sg01hp3","family":"hybrid_3p",
  "communication":"solarman_v5",
  "connection":{"ip":"192.168.0.28","port":8899,"serial":"2985159064","mb_slave_id":1}}`

const applyFroniusDriver = `{"role":"pv-generation","brand":"fronius_sunspec",
  "model":"fronius-eco-27-3-s","communication":"fronius_sunspec","capacity_kwp":27,
  "connection":{"ip":"192.168.210.40","port":502,"unit_id":1}}`

func applyEntity(id, typ, driver string) entities.Entity {
	e := entities.Entity{ID: id, Type: typ}
	if driver != "" {
		e.Driver = json.RawMessage(driver)
	}
	return e
}

func portalPush(rev string, ents ...entities.Entity) entities.Registry {
	return entities.Registry{
		Revision:           rev,
		ComponentAuthority: componentapply.AuthorityPortal,
		Entities:           ents,
	}
}

// localState is everything a push could possibly change locally.
type localState struct {
	inverterSet bool
	inverterIP  string
	sourceIDs   []string
	authority   string
	applied     string
}

func snapshotLocal(a *Agent) localState {
	st := localState{}
	if sel, ok := a.GetInverter(); ok {
		st.inverterSet = true
		st.inverterIP = sel.Connection.IP
	}
	a.srcMu.Lock()
	for _, s := range a.srcs {
		st.sourceIDs = append(st.sourceIDs, s.ID)
	}
	a.srcMu.Unlock()
	rec := a.componentRecord()
	st.authority, st.applied = rec.Authority, rec.Revision
	return st
}

// --- Die Betriebs-Auflage: eine Bestandsanlage bleibt unberuehrt ------------

func TestABoxManagedPlantIsByteIdenticalUnderEveryPush(t *testing.T) {
	a := newGateTestAgent(t)
	// Eine eingerichtete Bestandsanlage, so wie sie heute auf :8484 entsteht.
	if _, err := a.SetInverter(inverter.SelectionRequest{
		Brand: "deye", Model: "sun-30k-sg01hp3",
		Connection: inverter.Connection{IP: "10.0.0.5", Port: 8899, Serial: "111", MbSlaveID: 1},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.AddSource(sources.Request{
		Role: sources.RoleErzeuger, Brand: inverter.BrandGenericModbus, Model: inverter.FamSunSpec,
		Connection: inverter.Connection{IP: "10.0.0.9", UnitID: 2},
	}); err != nil {
		t.Fatal(err)
	}
	before := snapshotLocal(a)

	// EIN Push OHNE Autoritaets-Feld - genau das, was ein aelterer Cloud-Stand
	// sendet, und was jede heute laufende Anlage bekommt.
	a.applyEntityRegistry(entities.Registry{
		Revision: "r1",
		Entities: []entities.Entity{
			applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid,
				applyDeyeDriver),
			applyEntity("6a1e3d0f-0000-0000-0000-000000000002", entities.TypeProducer,
				applyFroniusDriver),
		},
	})

	after := snapshotLocal(a)
	if after.inverterIP != before.inverterIP || len(after.sourceIDs) != len(before.sourceIDs) {
		t.Fatalf("eine box-verwaltete Anlage wurde veraendert: %+v -> %+v", before, after)
	}
	if a.PortalManagedComponents() {
		t.Fatal("ohne ausdrueckliches portal darf die Anlage nie portal-verwaltet werden")
	}
	// Und der Herzschlag behauptet nichts ueber einen Applier, den es hier
	// nicht gibt.
	//
	// ⚠ Das gilt WEITERHIN, obwohl die Rueckgabe der Autoritaet seit Befund L8
	// gemeldet wird: diese Anlage war NIE portal-verwaltet, es gibt also weder
	// etwas zurueckzugeben noch eine Cloud-Zeile zu raeumen - und ihr
	// Herzschlag behaelt exakt die Bytes von vor dem Einheitsmodell.
	if a.componentApplySummary() != nil {
		t.Fatal("eine nie portal-verwaltete Anlage sendet keinen component_apply-Block")
	}
	// Lokal bearbeiten geht weiter - unveraendert.
	if err := a.refuseIfPortalManaged(); err != nil {
		t.Fatalf("lokale Bearbeitung muss erlaubt bleiben: %v", err)
	}
}

// --- Der Anwende-Pfad ------------------------------------------------------

func TestAPortalManagedPushBecomesTheLocalConfiguration(t *testing.T) {
	a := newGateTestAgent(t)
	a.applyEntityRegistry(portalPush("r1",
		applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid,
			applyDeyeDriver),
		applyEntity("6a1e3d0f-0000-0000-0000-000000000002", entities.TypeProducer,
			applyFroniusDriver),
	))

	sel, ok := a.GetInverter()
	if !ok || sel.Connection.IP != "192.168.0.28" || sel.Family != "hybrid_3p" {
		t.Fatalf("Wechselrichter nicht angewandt: %+v ok=%v", sel, ok)
	}
	a.srcMu.Lock()
	n := len(a.srcs)
	a.srcMu.Unlock()
	if n != 1 {
		t.Fatalf("Quellen = %d, will 1", n)
	}
	// Beide Speicher tragen den Zustand - ein Neustart faende ihn wieder.
	if stored, ok, err := a.invStore.Load(); err != nil || !ok ||
		stored.Connection.Serial != "2985159064" {
		t.Fatalf("inverter.json: %+v ok=%v err=%v", stored, ok, err)
	}
	if list, ok, err := a.srcStore.Load(); err != nil || !ok || len(list) != 1 {
		t.Fatalf("sources.json: %v ok=%v err=%v", list, ok, err)
	}
	rec := a.componentRecord()
	if rec.Authority != componentapply.AuthorityPortal || rec.Revision != "r1" {
		t.Fatalf("Anwende-Stand: %+v", rec)
	}
	sum := a.componentApplySummary()
	if sum == nil || sum.Revision != "r1" || sum.RefusedRevision != "" {
		t.Fatalf("Herzschlag-Block: %+v", sum)
	}
}

// Audit-Fund CORE-3, zweiter Weg: auf einer im Portal verwalteten Anlage kommt ein
// geändertes Vorzeichen über den Abgleich statt über die Box-Seite. Auch dann fällt die
// Freigabe - und ein Abgleich mit denselben Werten lässt sie stehen.
func TestAPortalPushWithAnotherControlSignWithdrawsTheFirstLightGrant(t *testing.T) {
	const id = "5f0d2c9e-0000-0000-0000-000000000001"
	a := newGateTestAgent(t)
	a.applyEntityRegistry(portalPush("r1", applyEntity(id, entities.TypeBatteryHybrid, applyDeyeDriver)))
	proveCalibration(t, a)
	if _, err := a.CalibrationCertify(); err != nil {
		t.Fatal(err)
	}

	moved := strings.Replace(applyDeyeDriver, "192.168.0.28", "192.168.0.77", 1)
	a.applyEntityRegistry(portalPush("r2", applyEntity(id, entities.TypeBatteryHybrid, moved)))
	if sel, _ := a.GetInverter(); sel.Connection.IP != "192.168.0.77" {
		t.Fatalf("Abgleich r2 nicht angewandt: %+v", sel)
	}
	if !a.controlCertified("hybrid_3p") || a.certifiedControlPath("hybrid_3p") != "remote" {
		t.Fatal("eine neue Adresse hat die Freigabe genommen")
	}

	turned := strings.Replace(moved, `"port":8899`, `"port":8899,"invert_control_sign":true`, 1)
	a.applyEntityRegistry(portalPush("r3", applyEntity(id, entities.TypeBatteryHybrid, turned)))
	if sel, _ := a.GetInverter(); !sel.Connection.InvertControlSign {
		t.Fatalf("Abgleich r3 nicht angewandt: %+v", sel)
	}
	if a.controlCertified("hybrid_3p") || a.certifiedControlPath("hybrid_3p") != "" {
		t.Fatal("die Freigabe gilt mit umgekehrtem Steuer-Vorzeichen weiter")
	}
	if snap := a.CalibrationSnapshot(); snap.SignConfirmed || snap.ScaleConfirmed {
		t.Fatalf("die alten Bestätigungen zählen weiter: %+v", snap)
	}
}

func TestAnUnchangedPushWritesNothing(t *testing.T) {
	a := newGateTestAgent(t)
	push := portalPush("r1", applyEntity("5f0d2c9e-0000-0000-0000-000000000001",
		entities.TypeBatteryHybrid, applyDeyeDriver))
	a.applyEntityRegistry(push)

	before, _, _ := a.invStore.Load()
	// Dieselbe Konfiguration unter einer neuen Revision (der retained
	// Wiederzustellungs-Fall). Sie muss als „keine Aenderung" enden.
	a.applyEntityRegistry(portalPush("r2", push.Entities...))

	after, _, _ := a.invStore.Load()
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Fatal("eine unveraenderte Konfiguration darf keinen Speicher-Schreibvorgang ausloesen")
	}
	if got := a.componentRecord().Revision; got != "r2" {
		t.Fatalf("die Revision muss trotzdem quittiert werden: %q", got)
	}
}

// --- Nie teilweise, nie leerraeumend ---------------------------------------

func TestARefusedPushLeavesTheRunningConfigurationCOMPLETELYAlone(t *testing.T) {
	a := newGateTestAgent(t)
	a.applyEntityRegistry(portalPush("r1",
		applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid,
			applyDeyeDriver),
		applyEntity("6a1e3d0f-0000-0000-0000-000000000002", entities.TypeProducer,
			applyFroniusDriver),
	))
	before := snapshotLocal(a)

	// Ein Push, dessen ZWEITES Geraet nicht uebersetzbar ist. Das erste ist
	// vollkommen gueltig - genau deshalb ist der Fall interessant.
	a.applyEntityRegistry(portalPush("r2",
		applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid,
			strings.Replace(applyDeyeDriver, "192.168.0.28", "192.168.0.77", 1)),
		applyEntity("6a1e3d0f-0000-0000-0000-000000000002", entities.TypeProducer,
			`{"role":"pv-generation","brand":"gibt-es-nicht","connection":{"ip":"192.168.0.9"}}`),
	))

	after := snapshotLocal(a)
	if after.inverterIP != before.inverterIP {
		t.Fatalf("der Wechselrichter wurde halb angewandt: %q -> %q",
			before.inverterIP, after.inverterIP)
	}
	if len(after.sourceIDs) != len(before.sourceIDs) {
		t.Fatalf("die Geraeteliste wurde veraendert: %v -> %v", before.sourceIDs, after.sourceIDs)
	}
	rec := a.componentRecord()
	if rec.Revision != "r1" {
		t.Fatalf("es laeuft weiter r1, nicht %q", rec.Revision)
	}
	if rec.Refused != "r2" || rec.RefusedReason == "" {
		t.Fatalf("die Ablehnung muss mit Grund sichtbar sein: %+v", rec)
	}
	sum := a.componentApplySummary()
	if sum == nil || sum.Revision != "r1" || sum.RefusedRevision != "r2" {
		t.Fatalf("der Herzschlag muss BEIDES tragen: %+v", sum)
	}
}

func TestAnEmptySollBeforeTheTakeoverClearsNothing(t *testing.T) {
	a := newGateTestAgent(t)
	// Eine lokal auf :8484 eingerichtete Anlage ...
	if _, err := a.AddSource(sources.Request{
		Role: sources.RoleErzeuger, Brand: inverter.BrandGenericModbus, Model: inverter.FamSunSpec,
		Connection: inverter.Connection{IP: "10.0.0.9", UnitID: 2},
	}); err != nil {
		t.Fatal(err)
	}
	before := snapshotLocal(a)

	// ... und der Onboarding-Normalfall: die Anlage ist portal-verwaltet, aber
	// im Portal steht NOCH kein Geraet. Das ist KEINE Anweisung zu loeschen.
	a.applyEntityRegistry(portalPush("r1",
		applyEntity("cccc0000-0000-0000-0000-000000000003", entities.TypeGridMeter, "")))

	after := snapshotLocal(a)
	if len(after.sourceIDs) != len(before.sourceIDs) {
		t.Fatalf("ein leeres Soll vor der Uebernahme hat etwas geloescht: %+v -> %+v", before, after)
	}
	rec := a.componentRecord()
	if rec.Revision != "" || rec.Refused != "" {
		t.Fatalf("weder angewandt noch abgelehnt: %+v", rec)
	}
	// ...aber es wird QUITTIERT (Befund L1): die Box hat r1 GESEHEN und
	// bewusst nichts angewandt. Ohne diesen Halt sagt das Portal dauerhaft
	// „Aenderung unterwegs zur Box".
	if rec.Held != "r1" || rec.HeldReason == "" {
		t.Fatalf("der Halt muss mit Grund quittiert sein: %+v", rec)
	}
	sum := a.componentApplySummary()
	if sum == nil || sum.HeldRevision != "r1" || sum.HeldReason == "" || sum.RefusedRevision != "" {
		t.Fatalf("der Herzschlag traegt den Halt, keine Ablehnung: %+v", sum)
	}
	if a.PortalManagedComponents() {
		t.Fatal("ein Halt ist keine Uebernahme")
	}
}

// TestAnEmptySollAfterTheTakeoverRemovesTheLastPortalDevice: der Kunde loescht
// im Portal das letzte angebundene Geraet. Vorher hielt die Box es fest - sie
// las ein geloeschtes Geraet weiter, meldete es an die Box-Seite, und weil die
// lokale Bearbeitung nach der Uebernahme gesperrt ist, war es nirgends mehr zu
// entfernen.
func TestAnEmptySollAfterTheTakeoverRemovesTheLastPortalDevice(t *testing.T) {
	a := newGateTestAgent(t)
	a.applyEntityRegistry(portalPush("r1",
		applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid,
			applyDeyeDriver),
		applyEntity("6a1e3d0f-0000-0000-0000-000000000002", entities.TypeProducer,
			applyFroniusDriver),
	))
	before := snapshotLocal(a)
	if len(before.sourceIDs) != 1 || !a.PortalManagedComponents() {
		t.Fatalf("Ausgangslage: %+v", before)
	}

	a.applyEntityRegistry(portalPush("r2",
		applyEntity("cccc0000-0000-0000-0000-000000000003", entities.TypeGridMeter, "")))

	after := snapshotLocal(a)
	if len(after.sourceIDs) != 0 {
		t.Fatalf("das geloeschte Geraet laeuft weiter: %v", after.sourceIDs)
	}
	if list, _, err := a.srcStore.Load(); err != nil || len(list) != 0 {
		t.Fatalf("sources.json traegt es weiter: %v err=%v", list, err)
	}
	if len(a.localSetupSummary()) != 1 {
		t.Fatalf("die Box meldet noch Quellen: %+v", a.localSetupSummary())
	}
	// Wie jeder Plan ohne Wechselrichter laesst auch dieser ihn unberuehrt.
	if !after.inverterSet || after.inverterIP != before.inverterIP {
		t.Fatalf("der Wechselrichter wurde veraendert: %+v -> %+v", before, after)
	}
	rec := a.componentRecord()
	if rec.Revision != "r2" || rec.Held != "" || rec.Refused != "" {
		t.Fatalf("r2 ist angewandt, weder gehalten noch abgelehnt: %+v", rec)
	}

	// Ein weiteres leeres Soll schreibt nichts mehr - und bleibt angewandt.
	a.applyEntityRegistry(portalPush("r3",
		applyEntity("cccc0000-0000-0000-0000-000000000003", entities.TypeGridMeter, "")))
	if rec := a.componentRecord(); rec.Revision != "r3" || rec.Held != "" {
		t.Fatalf("leeres Soll nach dem Leeren: %+v", rec)
	}
}

// TestAHeldRevisionClearsAStaleRefusalAndYieldsToARealOne: die drei Antworten
// auf „was ist mit der neuesten Revision passiert?" - angewandt, abgelehnt,
// bewusst gehalten - schliessen einander aus. Nur die JUENGSTE ist wahr; eine
// aeltere stehen zu lassen war die zweite Haelfte von Befund L1 (das Portal zeigte
// den Ablehnungsgrund der Revision davor).
func TestAHeldRevisionClearsAStaleRefusalAndYieldsToARealOne(t *testing.T) {
	a := newGateTestAgent(t)
	// Noch VOR der Uebernahme - nur dort haelt ein leeres Soll (danach leert es).

	// (a) Eine echte Ablehnung: zwei Wechselrichter.
	a.applyEntityRegistry(portalPush("r2",
		applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid, applyDeyeDriver),
		applyEntity("5f0d2c9e-0000-0000-0000-000000000002", entities.TypeBatteryHybrid, applyDeyeDriver)))
	if rec := a.componentRecord(); rec.Refused != "r2" {
		t.Fatalf("die Ablehnung fehlt: %+v", rec)
	}

	// (b) Danach ein leeres Soll: der Halt raeumt den ALTEN Grund weg.
	a.applyEntityRegistry(portalPush("r3",
		applyEntity("cccc0000-0000-0000-0000-000000000003", entities.TypeGridMeter, "")))
	rec := a.componentRecord()
	if rec.Held != "r3" || rec.Refused != "" || rec.RefusedReason != "" {
		t.Fatalf("der Halt haelt einen veralteten Ablehnungsgrund fest: %+v", rec)
	}
	if rec.Revision != "" {
		t.Fatalf("angewandt ist weiterhin nichts: %+v", rec)
	}

	// (c) Und eine echte Ablehnung raeumt umgekehrt den Halt weg.
	a.applyEntityRegistry(portalPush("r4",
		applyEntity("5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid, applyDeyeDriver),
		applyEntity("5f0d2c9e-0000-0000-0000-000000000002", entities.TypeBatteryHybrid, applyDeyeDriver)))
	if rec := a.componentRecord(); rec.Refused != "r4" || rec.Held != "" {
		t.Fatalf("Halt und Ablehnung stehen nebeneinander: %+v", rec)
	}

	// (d) Ein Push, der wirklich anwendet, beantwortet beide.
	a.applyEntityRegistry(portalPush("r5", applyEntity("5f0d2c9e-0000-0000-0000-000000000001",
		entities.TypeBatteryHybrid, applyDeyeDriver)))
	if rec := a.componentRecord(); rec.Revision != "r5" || rec.Refused != "" || rec.Held != "" {
		t.Fatalf("ein angewandter Push muss beides raeumen: %+v", rec)
	}
}

// --- Autoritaet: Uebernahme, Rueckgabe, Neustart ---------------------------

func TestLocalEditsAreRefusedOnlyOnceThePortalHasReallyTakenOver(t *testing.T) {
	a := newGateTestAgent(t)
	// Der Marker ALLEIN ist keine Uebernahme: solange nichts angewandt wurde,
	// muss die Box lokal bedienbar bleiben (sonst waere eine frische, im
	// Portal noch leere Anlage nirgends einrichtbar).
	a.applyEntityRegistry(portalPush("r1",
		applyEntity("cccc0000-0000-0000-0000-000000000003", entities.TypeGridMeter, "")))
	if err := a.refuseIfPortalManaged(); err != nil {
		t.Fatalf("ohne angewandtes Soll muss lokal noch gehen: %v", err)
	}

	a.applyEntityRegistry(portalPush("r2", applyEntity("5f0d2c9e-0000-0000-0000-000000000001",
		entities.TypeBatteryHybrid, applyDeyeDriver)))

	for name, err := range map[string]error{
		"SetInverter": func() error {
			_, e := a.SetInverter(inverter.SelectionRequest{Brand: "deye",
				Model: "sun-30k-sg01hp3",
				Connection: inverter.Connection{IP: "10.0.0.1", Port: 8899, Serial: "9",
					MbSlaveID: 1}})
			return e
		}(),
		"AddSource": func() error {
			_, e := a.AddSource(sources.Request{Role: sources.RoleErzeuger,
				Brand: inverter.BrandGenericModbus, Model: inverter.FamSunSpec,
				Connection: inverter.Connection{IP: "10.0.0.2", UnitID: 1}})
			return e
		}(),
		"DeleteSource": a.DeleteSource("src-egal"),
		"RenameSource": func() error { _, e := a.RenameSource("src-egal", "neu"); return e }(),
	} {
		if err == nil {
			t.Fatalf("%s: eine portal-verwaltete Anlage darf lokal nicht bearbeitet werden", name)
		}
		// Der Satz nennt den ORT, nicht nur die Ablehnung.
		if !strings.Contains(err.Error(), "VoltPilot-Portal") {
			t.Fatalf("%s: Grund = %q", name, err.Error())
		}
		// ⚠ Und die Sperre meldet auf ALLEN VIER Wegen denselben TYP - auch auf
		// den Quellen-Routen, die sonst nur *sources.ValidationError kennen.
		// Genau daran haengt die Antwort der Web-Schicht: ein anderer Typ hier
		// macht aus dem deutschen Hinweis wieder ein HTTP 500 (Befund L2,
		// Scout vp-portal-box-spiegel-s2). Der Zwilling ist
		// internal/web.deviceConfigError.
		var ve *inverter.ValidationError
		if !errors.As(err, &ve) {
			t.Fatalf("%s: Sperre meldet %T statt *inverter.ValidationError", name, err)
		}
	}
	// Die Wechselrichter-Auswahl steht danach unveraendert.
	if sel, _ := a.GetInverter(); sel.Connection.IP != "192.168.0.28" {
		t.Fatalf("die abgelehnte Bearbeitung hat doch etwas geaendert: %q", sel.Connection.IP)
	}
}

func TestHandingAuthorityBackNeverUndoesWhatRuns(t *testing.T) {
	a := newGateTestAgent(t)
	a.applyEntityRegistry(portalPush("r1", applyEntity("5f0d2c9e-0000-0000-0000-000000000001",
		entities.TypeBatteryHybrid, applyDeyeDriver)))
	before := snapshotLocal(a)

	// Die Cloud gibt die Autoritaet zurueck (Feld fehlt = box).
	a.applyEntityRegistry(entities.Registry{Revision: "r2",
		Entities: before2Entities()})

	after := snapshotLocal(a)
	if after.inverterIP != before.inverterIP {
		t.Fatal("die Rueckgabe der Autoritaet darf die Konfiguration nicht anfassen")
	}
	if a.PortalManagedComponents() {
		t.Fatal("nach der Rueckgabe ist die Anlage wieder box-verwaltet")
	}
	if err := a.refuseIfPortalManaged(); err != nil {
		t.Fatalf("und lokal wieder bedienbar: %v", err)
	}

	// Befund L8: die Rueckgabe wird GEMELDET. Vorher schwieg der Herzschlag
	// hier, und die Cloud konnte das nicht von „eine aeltere Box sagt nichts"
	// unterscheiden - ihre Zeile behielt `authority=portal` samt der zuletzt
	// angewandten Revision.
	sum := a.componentApplySummary()
	if sum == nil {
		t.Fatal("nach der Rueckgabe muss der Herzschlag sie melden, nicht schweigen")
	}
	if sum.Authority != componentapply.AuthorityBox {
		t.Fatalf("die gemeldete Autoritaet ist %q, erwartet %q", sum.Authority,
			componentapply.AuthorityBox)
	}
	// Und NUR die Autoritaet: eine Revision waere eine Behauptung ueber ein
	// Soll, dem diese Box nicht mehr folgt.
	if sum.Revision != "" || sum.AppliedAt != "" || sum.RefusedRevision != "" ||
		sum.RefusedReason != "" || sum.HeldRevision != "" || sum.HeldReason != "" {
		t.Fatalf("der Rueckgabe-Block traegt mehr als die Autoritaet: %+v", *sum)
	}
	// Auf dem Draht steht damit genau EIN Feld.
	raw, err := json.Marshal(sum)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != `{"authority":"box"}` {
		t.Fatalf("Drahtform der Rueckgabe: %s", raw)
	}
}

// Der Weg zurueck ist NICHT einmalig: eine wieder box-verwaltete Anlage meldet
// ihre Autoritaet in JEDEM Herzschlag, auch ueber einen Neustart hinweg -
// sonst haenge das Raeumen der Cloud-Zeile an genau einer Nachricht.
func TestTheReturnedAuthorityIsReportedAgainAfterARestart(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.DataDir = dir

	first, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	first.applyEntityRegistry(portalPush("r1", applyEntity(
		"5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid, applyDeyeDriver)))
	first.applyEntityRegistry(entities.Registry{Revision: "r2", Entities: before2Entities()})
	if sum := first.componentApplySummary(); sum == nil ||
		sum.Authority != componentapply.AuthorityBox {
		t.Fatalf("die Rueckgabe wurde nicht gemeldet: %+v", sum)
	}

	second, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	sum := second.componentApplySummary()
	if sum == nil || sum.Authority != componentapply.AuthorityBox || sum.Revision != "" {
		t.Fatalf("nach dem Neustart meldet die Box %+v", sum)
	}
}

func before2Entities() []entities.Entity {
	return []entities.Entity{applyEntity("5f0d2c9e-0000-0000-0000-000000000001",
		entities.TypeBatteryHybrid, applyDeyeDriver)}
}

func TestPortalManagedSurvivesARestart(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.DataDir = dir

	first, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	first.applyEntityRegistry(portalPush("r1", applyEntity(
		"5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid, applyDeyeDriver)))
	first.Stop()

	// Neustart auf demselben Datenverzeichnis - noch BEVOR ein Push der neuen
	// Sitzung ankommt. Genau dann muss die Box wissen, dass sie nicht mehr
	// lokal bearbeitet wird (Offline-Fall).
	second, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Stop()
	if !second.PortalManagedComponents() {
		t.Fatal("der Autoritaets-Zustand muss den Neustart ueberleben")
	}
	if second.componentRecord().Revision != "r1" {
		t.Fatalf("Revision nach Neustart: %+v", second.componentRecord())
	}
	if sel, ok := second.GetInverter(); !ok || sel.Connection.IP != "192.168.0.28" {
		t.Fatalf("die angewandte Konfiguration muss den Neustart ueberleben: %+v", sel)
	}
}

func TestAppliedAtIsStampedNotInvented(t *testing.T) {
	a := newGateTestAgent(t)
	before := time.Now().Add(-time.Second)
	a.applyEntityRegistry(portalPush("r1", applyEntity(
		"5f0d2c9e-0000-0000-0000-000000000001", entities.TypeBatteryHybrid, applyDeyeDriver)))
	rec := a.componentRecord()
	if rec.AppliedAt.Before(before) {
		t.Fatalf("applied_at = %v", rec.AppliedAt)
	}
	if sum := a.componentApplySummary(); sum == nil || sum.AppliedAt == "" {
		t.Fatalf("der Herzschlag traegt den Zeitpunkt: %+v", sum)
	}
}

// --- Ein Gerät ohne Rolle versenkt nicht den ganzen Push --------------------

const applyMeterDriver = `{"role":"grid-meter","brand":"generic_modbus","model":"sunspec",
  "communication":"modbus_tcp","connection":{"ip":"192.168.210.55","port":502,"unit_id":3}}`

// rolelessShellyOutput is one output of the Shelly Pro 3 as the portal created
// it on 02.11.2026 (VoltPilotGATE): a generic-load on one channel, without
// actuate, fallback measure-only.
func rolelessShellyOutput(id string, channel string) entities.Entity {
	e := applyEntity(id, entities.TypeGenericLoad,
		`{"brand":"shelly","model":"shelly_http","family":"shelly_http","communication":"shelly_http",
		  "connection":{"ip":"192.168.178.43","port":80,"channel":`+channel+`}}`)
	e.Guards.Failsafe.Behavior = "measure-only"
	return e
}

func gateShellyOutputs() []entities.Entity {
	return []entities.Entity{
		rolelessShellyOutput("cf91e363-0000-0000-0000-000000000000", "0"),
		rolelessShellyOutput("bcb311cf-0000-0000-0000-000000000000", "1"),
		rolelessShellyOutput("53cfe532-0000-0000-0000-000000000000", "2"),
	}
}

// Der echte Fall mit einem gelesenen Netzzaehler: die Box wendet Hauslast und
// Netzzaehler an und meldet die drei Ausgaenge einzeln - im Anwende-Stand, in
// components-applied.json und im Herzschlag.
func TestRolelessShellyOutputsAreReportedAndTheRestIsApplied(t *testing.T) {
	a := newGateTestAgent(t)
	ents := append([]entities.Entity{
		applyEntity("5ee61b0e-fca6-49eb-a36a-057fff694dad", entities.TypeHouseLoad, ""),
		applyEntity("7946cd6a-e656-40b5-86f4-e77c3c9e4fe9", entities.TypeGridMeter, applyMeterDriver),
	}, gateShellyOutputs()...)
	a.applyEntityRegistry(portalPush("r1", ents...))

	a.srcMu.Lock()
	srcs := append([]sources.Source(nil), a.srcs...)
	a.srcMu.Unlock()
	if len(srcs) != 1 || srcs[0].Role != sources.RoleNetz {
		t.Fatalf("der Netzzaehler muss angewandt sein: %+v", srcs)
	}
	rec := a.componentRecord()
	if rec.Revision != "r1" || rec.Refused != "" || rec.Held != "" || len(rec.Rejected) != 3 {
		t.Fatalf("Anwende-Stand: %+v", rec)
	}
	stored, ok, err := a.compStore.Load()
	if err != nil || !ok || len(stored.Rejected) != 3 ||
		stored.Rejected[0].EntityID != "53cfe532-0000-0000-0000-000000000000" {
		t.Fatalf("components-applied.json: %+v ok=%v err=%v", stored, ok, err)
	}
	sum := a.componentApplySummary()
	if sum == nil || sum.Revision != "r1" || len(sum.RejectedComponents) != 3 {
		t.Fatalf("Herzschlag-Block: %+v", sum)
	}
	raw, err := json.Marshal(sum)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"rejected_components":[{"entity_id":"53cfe532-0000-0000-0000-000000000000","reason":"für dieses Gerät (generic-load) ist nicht bestimmbar, welche Rolle es hat`) {
		t.Fatalf("Drahtform: %s", raw)
	}

	// Der Kunde loescht die drei Ausgaenge: der naechste Push raeumt die
	// Ablehnungen, ohne am laufenden Netzzaehler etwas zu aendern.
	a.applyEntityRegistry(portalPush("r2", ents[:2]...))
	if rec := a.componentRecord(); rec.Revision != "r2" || len(rec.Rejected) != 0 {
		t.Fatalf("nach dem Loeschen: %+v", rec)
	}
	if raw, _ := json.Marshal(a.componentApplySummary()); strings.Contains(string(raw), "rejected_components") {
		t.Fatalf("ohne Ablehnung bleibt das Feld weg: %s", raw)
	}
}

// Dieselbe Registry, wie sie auf der Box lag (Hauslast und Netzzaehler ohne
// Treiber): kein anwendbares Geraet bleibt, also der Halt - mit dem eigenen
// Grund und den drei Ablehnungen statt „kein verbundenes Geraet".
func TestTheRealGateRegistryHoldsAndNamesTheThreeOutputs(t *testing.T) {
	a := newGateTestAgent(t)
	if _, err := a.AddSource(sources.Request{
		Role: sources.RoleErzeuger, Brand: inverter.BrandGenericModbus, Model: inverter.FamSunSpec,
		Connection: inverter.Connection{IP: "10.0.0.9", UnitID: 2},
	}); err != nil {
		t.Fatal(err)
	}
	before := snapshotLocal(a)
	ents := append([]entities.Entity{
		applyEntity("5ee61b0e-fca6-49eb-a36a-057fff694dad", entities.TypeHouseLoad, ""),
		applyEntity("7946cd6a-e656-40b5-86f4-e77c3c9e4fe9", entities.TypeGridMeter, ""),
	}, gateShellyOutputs()...)
	a.applyEntityRegistry(portalPush("2026-11-02T10:11:33.667172959Z", ents...))

	if after := snapshotLocal(a); len(after.sourceIDs) != len(before.sourceIDs) {
		t.Fatalf("der Halt hat etwas geloescht: %+v -> %+v", before, after)
	}
	rec := a.componentRecord()
	if rec.Held != "2026-11-02T10:11:33.667172959Z" || rec.HeldReason != noApplicableDeviceHint ||
		rec.Refused != "" || rec.Revision != "" || len(rec.Rejected) != 3 {
		t.Fatalf("Anwende-Stand: %+v", rec)
	}
	sum := a.componentApplySummary()
	if sum == nil || sum.HeldReason != noApplicableDeviceHint || sum.RefusedRevision != "" ||
		len(sum.RejectedComponents) != 3 {
		t.Fatalf("Herzschlag-Block: %+v", sum)
	}
}

const shellyGridDriver = `{"brand":"shelly","model":"shelly-pro-3em","family":"shelly_em_triphase",
  "communication":"shelly_em_http","connection":{"ip":"192.168.1.146","port":80}}`

// Edge Light (07.11.2026, Schramm): a source its reader does not wire is not
// applied but reported with the reader's reason - the portal shows it at the
// device instead of "wartet auf die ersten Daten". The KOSTAL PIKO, which the
// reader does wire, runs next to the grid meter; a second Shelly meter entered
// as a producer is refused (a meter delivers no PV value).
func TestEdgeLightReportsASourceItsReaderDoesNotWire(t *testing.T) {
	a := newGateTestAgent(t)
	a.SetSourceReads(edgelight.ReadsAsSource)
	const meterAsProducer = "f0000000-0000-0000-0000-000000000001"
	shellyAsProducer := `{"brand":"shelly","model":"shelly-pro-3em","family":"shelly_em_triphase",
  "communication":"shelly_em_http","connection":{"ip":"192.168.1.147","port":80}}`
	a.applyEntityRegistry(portalPush("r1",
		applyEntity("7946cd6a-e656-40b5-86f4-e77c3c9e4fe9", entities.TypeGridMeter, shellyGridDriver),
		applyEntity("693a7f91-07e5-4f36-9b7c-ccaf435c3bf9", entities.TypeProducer, `{"brand":"kostal","model":"piko-20",
  "family":"kostal_piko","communication":"kostal_dxs","connection":{"ip":"192.168.1.122","port":80}}`),
		applyEntity(meterAsProducer, entities.TypeProducer, shellyAsProducer),
	))
	a.srcMu.Lock()
	srcs := append([]sources.Source(nil), a.srcs...)
	a.srcMu.Unlock()
	comms := map[string]string{}
	for _, s := range srcs {
		comms[s.Communication+"/"+s.Role] = s.ID
	}
	if len(srcs) != 2 || comms[inverter.CommKostalDxs+"/"+sources.RoleErzeuger] == "" || comms[inverter.CommShellyEMHTTP+"/"+sources.RoleNetz] == "" {
		t.Fatalf("Netz-Zaehler und PIKO laufen, der Zaehler als Erzeuger nicht: %+v", srcs)
	}
	raw, _ := json.Marshal(a.componentApplySummary())
	if !strings.Contains(string(raw), `"rejected_components":[{"entity_id":"`+meterAsProducer+`","reason":"ein Zähler liefert keinen PV-Wert (als Netz-Zähler oder Unterzähler/Verbraucher anlegen)"}]`) {
		t.Fatalf("Herzschlag-Block: %s", raw)
	}

	// Without the reader's answer (the Docker box) the same push applies both.
	b := newGateTestAgent(t)
	b.applyEntityRegistry(portalPush("r1",
		applyEntity("7946cd6a-e656-40b5-86f4-e77c3c9e4fe9", entities.TypeGridMeter, shellyGridDriver),
		applyEntity(meterAsProducer, entities.TypeProducer, shellyAsProducer),
	))
	if rec := b.componentRecord(); len(rec.Rejected) != 0 {
		t.Fatalf("Docker-Box: %+v", rec)
	}
}

// Edge Light (Anlage „Zuhause“, 26.11.2026): the heating rod over the three
// outputs of a Shelly Pro 3, exactly as the portal pushed it, next to the
// composed house load and grid meter. shelly_http is a transport the core reads
// itself (inverter.IsCoreOwned), so the reader's answer must not reject it: the
// rod is applied, and the heartbeat's local_setup reports its source with the
// output set - the identity the cloud's first binding matches
// (docs/contracts/v2/heizstab-shelly.md, „Erstbindung“). Before the fix the box
// answered „unbekannte Kommunikation "shelly_http"“ and reported no source.
func TestEdgeLightAppliesTheShellyHeatingRodAndReportsItsOutputSet(t *testing.T) {
	a := newGateTestAgent(t)
	a.SetSourceReads(edgelight.ReadsAsSource)
	const rodID = "c6966ca4-9af5-406d-8bd2-b15c9e3f6eb8"
	a.applyEntityRegistry(portalPush("2026-11-26T07:33:22Z",
		applyEntity("74d3150e-0000-0000-0000-000000000000", entities.TypeHouseLoad, ""),
		applyEntity("e633499c-0000-0000-0000-000000000000", entities.TypeGridMeter, ""),
		applyEntity(rodID, entities.TypeHeatingRod, `{"brand":"shelly","model":"shelly_http","family":"shelly_http",
  "communication":"shelly_http","connection":{"ip":"192.168.178.66","port":80,"channels":[0,1,2],
  "output_kw":[1.5,1.5,1.5],"stages":[1,2,3],"rotation":"daily","anschluss":"stern_mit_n"}}`),
	))
	rec := a.componentRecord()
	if rec.Revision != "2026-11-26T07:33:22Z" || rec.Refused != "" || rec.Held != "" || len(rec.Rejected) != 0 {
		t.Fatalf("Anwende-Stand: %+v", rec)
	}
	if raw, _ := json.Marshal(a.componentApplySummary()); strings.Contains(string(raw), "rejected_components") {
		t.Fatalf("der Stab darf nicht abgelehnt sein: %s", raw)
	}
	sum := a.entitiesSummary()
	if sum == nil {
		t.Fatal("kein Entitaeten-Block im Herzschlag")
	}
	var rod *cloud.LocalSetupEntry
	for i, e := range sum.LocalSetup {
		if e.Kind == "source" && e.Communication == inverter.CommShellyHTTP {
			if rod != nil {
				t.Fatalf("zwei Shelly-Quellen: %+v", sum.LocalSetup)
			}
			rod = &sum.LocalSetup[i]
		}
	}
	if rod == nil || rod.Role != sources.RoleConsumer || !strings.Contains(string(rod.Connection), `"channels":[0,1,2]`) ||
		!strings.Contains(string(rod.Connection), `"ip":"192.168.178.66"`) {
		t.Fatalf("local_setup meldet die Ausgangsmenge nicht: %+v", sum.LocalSetup)
	}
	a.srcMu.Lock()
	srcs := append([]sources.Source(nil), a.srcs...)
	a.srcMu.Unlock()
	if len(srcs) != 1 || srcs[0].ID != rod.ID ||
		!strings.HasSuffix(sources.TransportIdentity(srcs[0]), "\nset:0,1,2") {
		t.Fatalf("Quelle des Stabs: %+v", srcs)
	}
}
