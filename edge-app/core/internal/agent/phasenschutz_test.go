package agent

// The phase protection of VOE-597 at the station: meter readings as the box's
// bus carries them go in, the ampere profile a station really holds comes out.

import (
	"context"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/desired"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/goe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppcontrol"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppsim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

const phaseWallbox = "WB"

func setMainFuse(t *testing.T, a *Agent, fuseA float64) {
	t.Helper()
	if _, err := a.OcppSaveSettings(lastmgmt.SettingsRequest{MainFuseA: &fuseA}); err != nil {
		t.Fatal(err)
	}
}

// phaseSite is a 35 A house connection with one 11 kW amps-only wallbox on
// three phases, empty. switching = the plug may drop to one phase.
func phaseSite(t *testing.T, switching bool) (*Agent, *ocppsim.Station) {
	t.Helper()
	a := ocppAgent(t, nil)
	set := lastmgmt.Settings{GridLimitKw: 24, MarginPct: 10, MinPowerKw: 1,
		MaxHouseLoadKw: 5, RotationPeriod: 15 * time.Minute}.WithDefaults()
	a.ocpp.mu.Lock()
	a.ocpp.settings = set
	a.ocpp.mu.Unlock()
	if err := a.ocpp.store.Save(set); err != nil {
		t.Fatal(err)
	}
	if _, err := a.ocpp.srv.Add(csms.AddRequest{ID: phaseWallbox, Connectors: 1, RatedKw: 11}); err != nil {
		t.Fatal(err)
	}
	st := ocppsim.New(ocppsim.Config{ID: phaseWallbox, Connectors: 1, AmpsOnly: true, AmpsVoltageV: 230,
		PhaseSwitch: switching})
	t.Cleanup(st.Stop)
	for deadline := time.Now().Add(5 * time.Second); ; {
		err := st.Connect(ocppEndpoint(a))
		if err == nil {
			break
		}
		if !time.Now().Before(deadline) {
			t.Fatal(err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	waitUntil(t, "the CSMS saw the wallbox", func() bool {
		c, ok := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
		return ok && c.Connected && len(c.Connectors) == 1
	})
	if err := a.ocpp.srv.SetControlPolicy(ocppcontrol.Policy{Revision: 1,
		Authorization: ocppcontrol.Authorization{Mode: "free"}, PhaseLimitsA: []float64{32, 32, 32},
		Electrical: []ocppcontrol.Electrical{{ChargePointID: phaseWallbox, ConnectorID: 1, VoltageV: 230,
			Phases: []int{1, 2, 3}, MaxCurrentA: 16, PhaseSwitching: switching}}}); err != nil {
		t.Fatal(err)
	}
	a.ocppStep(context.Background())
	waitUntil(t, "the wallbox is commissioned", func() bool {
		c, _ := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
		return !c.CommissionedAt.IsZero()
	})
	return a, st
}

// meterReads hands the box one reading of the connection point, as layer 1
// writes it on the bus.
func meterReads(t *testing.T, a *Agent, l1, l2, l3 float64) {
	t.Helper()
	meterReadsAt(t, a, time.Now(), l1, l2, l3)
}

// meterReadsIdle is a reading from before a car, longer ago than a charge point
// may lag behind the meter.
func meterReadsIdle(t *testing.T, a *Agent, l1, l2, l3 float64) {
	t.Helper()
	meterReadsAt(t, a, time.Now().Add(-30*time.Second), l1, l2, l3)
}

func meterReadsAt(t *testing.T, a *Agent, at time.Time, l1, l2, l3 float64) {
	t.Helper()
	payload := fmt.Sprintf(`{"grid_current_l1_a":%g,"grid_current_l2_a":%g,"grid_current_l3_a":%g,`+
		`"grid_voltage_l1_v":231.4,"grid_voltage_l2_v":230.2,"grid_voltage_l3_v":232.0}`, l1, l2, l3)
	current, voltage, ok := gridPhasesFromPayload([]byte(payload))
	if !ok {
		t.Fatalf("payload not read: %s", payload)
	}
	a.notePhaseGrid(at.UTC(), current, voltage)
}

// reports sends the station's MeterValues until the box holds a settled draw
// of kw per plug.
func reports(t *testing.T, a *Agent, st *ocppsim.Station, kw float64) {
	t.Helper()
	nearKwSoon(t, "the draw", drawOf(st, 1), kw)
	for range 2 {
		before := time.Now()
		if err := st.PublishMeterValues(); err != nil {
			t.Fatal(err)
		}
		waitUntil(t, "the currents arrived", func() bool {
			c, _ := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
			con := c.ConnectorByID(1)
			return con != nil && con.PhaseCurrentA != nil && !con.PhasedAt.Before(before.Truncate(time.Second))
		})
	}
}

func TestTheCooktopOnL1LowersTheWallboxAndSwitchingOffRestoresIt(t *testing.T) {
	a, st := phaseSite(t, false)
	setMainFuse(t, a, 35)
	meterReadsIdle(t, a, 3, 2, 4)
	if err := st.Plug(1, ocppsim.Vehicle{DemandKw: 11, MinKw: 4.1, Phases: 3}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the car is charging", func() bool {
		c, _ := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
		con := c.ConnectorByID(1)
		return con != nil && con.Status == csms.StatusCharging
	})
	a.ocppStep(context.Background())
	reports(t, a, st, 11)
	meterReads(t, a, 19, 18, 20)
	if got := a.phaseProtectionSummary(); got == nil || got.State != "aktiv" {
		t.Fatalf("the start jump did not prove the clamps: %+v", got)
	}

	// The cooktop: 24 A of the house on L1 leave 7 A for the car, 4.83 kW.
	meterReads(t, a, 39.9, 18, 20)
	a.ocppStep(context.Background())
	nearKwSoon(t, "the draw with the cooktop on", drawOf(st, 1), 4.83)
	sum := a.phaseProtectionSummary()
	if sum.LimitingPhase != 1 || len(sum.FreeA) != 3 || sum.FreeA[0] != 7 || sum.FuseA != 35 {
		t.Errorf("heartbeat = %+v, want L1 limiting with 7 A free", sum)
	}
	if v := sum.Peak.ImportA[0]; v == nil || *v != 39.9 {
		t.Errorf("day peak L1 = %v, want 39.9 A", v)
	}
	// The permanent profile a station keeps without the box: 31.5 - 24 A of house = 7 A,
	// once the house current has lasted.
	reports(t, a, st, 4.83)
	meterReadsAt(t, a, time.Now().Add(31*time.Second), 31, 9, 11)
	waitUntil(t, "the fallback profile follows the house", func() bool {
		a.ocppStep(context.Background())
		return findProfileSoft(st, "TxDefaultProfile") == 4830
	})

	setMainFuse(t, a, 0)
	a.ocppStep(context.Background())
	nearKwSoon(t, "the draw with the protection off", drawOf(st, 1), 11)
	off := a.phaseProtectionSummary()
	if off.State != "aus" || off.FreeA != nil || off.Peak == nil {
		t.Errorf("switched off: %+v, want only the day peak", off)
	}
}

func TestAMeterWithoutPhasesIsReportedAsSumOnly(t *testing.T) {
	a := ocppAgent(t, nil)
	setMainFuse(t, a, 35)
	sum := a.phaseProtectionSummary()
	if sum == nil || sum.State != "nur_summe" || sum.GridA != nil || sum.FreeA != nil {
		t.Errorf("got %+v, want nur_summe without any figure", sum)
	}
}

// A station that meters power but no current per phase gets no phase limit:
// its share of the house current cannot be told apart.
func TestAWallboxWithoutPhaseCurrentsIsNotProtectedAndSaysSo(t *testing.T) {
	a, st := phaseSite(t, false)
	setMainFuse(t, a, 35)
	meterReads(t, a, 3, 2, 4)
	if err := st.Plug(1, ocppsim.Vehicle{DemandKw: 11, MinKw: 4.1}); err != nil {
		t.Fatal(err)
	}
	a.ocppStep(context.Background())
	nearKwSoon(t, "the draw", drawOf(st, 1), 11)
	if err := st.PublishMeterValues(); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "power without currents arrived", func() bool {
		c, _ := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
		con := c.ConnectorByID(1)
		return con != nil && con.PowerKw != nil
	})
	meterReads(t, a, 40, 18, 20)
	a.ocppStep(context.Background())
	if sum := a.phaseProtectionSummary(); sum.State != "wallbox_ohne_phasenwerte" || sum.FreeA != nil {
		t.Errorf("got %+v, want wallbox_ohne_phasenwerte without a figure", sum)
	}
	nearKwSoon(t, "the draw stays as without the protection", drawOf(st, 1), 11)
}

// L2 and L3 have room while the house fills L1: a plug that may switch pauses
// on three phases instead of moving to one.
func TestAFullPhaseNeverSwitchesAPlugToOnePhase(t *testing.T) {
	a, st := phaseSite(t, true)
	a.ocpp.mu.Lock()
	a.ocpp.phaseDwell, a.ocpp.phasePause = rigPhaseWait, rigPhaseWait
	a.ocpp.mu.Unlock()
	setMainFuse(t, a, 35)
	meterReadsIdle(t, a, 3, 2, 4)
	if err := st.Plug(1, ocppsim.Vehicle{DemandKw: 11, MinKw: 1.3, Phases: 3}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the car is charging", func() bool {
		c, _ := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
		con := c.ConnectorByID(1)
		return con != nil && con.Status == csms.StatusCharging
	})
	a.ocppStep(context.Background())
	reports(t, a, st, 11)
	meterReads(t, a, 19, 18, 20)

	// 30 A of house on L1 leave 1 A there, below the 6 A a car needs.
	meterReads(t, a, 46, 18, 20)
	for range 2 {
		a.ocppStep(context.Background())
		time.Sleep(rigPhaseWait + 50*time.Millisecond)
	}
	a.ocppStep(context.Background())
	nearKwSoon(t, "paused under a full L1", drawOf(st, 1), 0)
	if got := txPhases(st); got != 3 {
		t.Errorf("numberPhases = %d, want 3", got)
	}
	if sum := a.phaseProtectionSummary(); sum.LimitingPhase != 1 || len(sum.FreeA) != 3 || sum.FreeA[1] < 6 {
		t.Errorf("heartbeat = %+v, want L1 limiting while L2 has room", sum)
	}
}

// The customer's switch arrives and leaves with the cloud document: a document
// without the field, or a withdrawn one, ends the protection at once.
func TestTheMainFuseFollowsTheCloudDocument(t *testing.T) {
	a := ocppAgent(t, nil)
	a.entMu.Lock()
	a.entIdentity = entities.Identity{TenantID: "t", SiteID: "s", DeviceID: "d"}
	a.entMu.Unlock()
	const on = `{"schema_version":"1.0","tenant_id":"t","site_id":"s","device_id":"d",
		"main_fuse_a":35,"published_at":"2027-01-01T10:00:00Z"}`
	for _, off := range []string{`{"schema_version":"1.0","tenant_id":"t","site_id":"s","device_id":"d",
		"grid_limit_kw":24,"published_at":"2027-01-01T10:05:00Z"}`, ``} {
		a.onChargingConfig([]byte(on))
		if got := a.mainFuse(); got != 35 {
			t.Fatalf("main fuse = %v, want 35", got)
		}
		a.onChargingConfig([]byte(off))
		if got := a.mainFuse(); got != 0 {
			t.Errorf("main fuse after %q = %v, want off", off, got)
		}
	}
}

func TestTheDayPeakSurvivesARestart(t *testing.T) {
	a := ocppAgent(t, nil)
	meterReads(t, a, 31.4, 5, 7)
	restarted := &Agent{Cfg: a.Cfg}
	sum := restarted.phaseProtectionSummary()
	if sum == nil || sum.State != "aus" || sum.Peak == nil || len(sum.Peak.ImportA) != 3 {
		t.Fatalf("after the restart = %+v, want the day peak", sum)
	}
	for i, want := range []float64{31.4, 5, 7} {
		if v := sum.Peak.ImportA[i]; v == nil || *v != want {
			t.Errorf("L%d = %v, want %v A", i+1, v, want)
		}
	}
}

// chargingAt35A starts a three-phase car on a proven 35 A connection.
func chargingAt35A(t *testing.T, switching bool, phases int) (*Agent, *ocppsim.Station) {
	t.Helper()
	a, st := phaseSite(t, switching)
	a.ocpp.mu.Lock()
	a.ocpp.phaseDwell, a.ocpp.phasePause = rigPhaseWait, rigPhaseWait
	a.ocpp.mu.Unlock()
	setMainFuse(t, a, 35)
	meterReadsIdle(t, a, 3, 2, 4)
	if err := st.Plug(1, ocppsim.Vehicle{DemandKw: 11, MinKw: 1.3, Phases: phases}); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the car is charging", func() bool {
		c, _ := a.ocpp.srv.Snapshot().ChargerByID(phaseWallbox)
		con := c.ConnectorByID(1)
		return con != nil && con.Status == csms.StatusCharging
	})
	a.ocppStep(context.Background())
	return a, st
}

// A 3 kW limit set by hand is no full phase: a switching plug charges it on one.
func TestALimitBelowThreePhasesIsNotAFullPhase(t *testing.T) {
	a, st := chargingAt35A(t, true, 3)
	reports(t, a, st, 11)
	meterReads(t, a, 19, 18, 20)
	policy := a.ocpp.srv.ControlPolicy()
	policy.Revision++
	policy.Limits = []ocppcontrol.Limit{{ChargePointID: phaseWallbox, ConnectorID: 1, LimitKw: 3,
		RequestedAt: time.Now().UTC(), ExpiresAt: time.Now().UTC().Add(time.Hour)}}
	if err := a.ocpp.srv.SetControlPolicy(policy); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		a.ocppStep(context.Background())
		time.Sleep(rigPhaseWait + 50*time.Millisecond)
	}
	a.ocppStep(context.Background())
	waitUntil(t, "the plug charges on one phase", func() bool { return txPhases(st) == 1 && st.DrawKw(1) > 2.5 })
	if sum := a.phaseProtectionSummary(); sum.LimitingPhase != 0 {
		t.Errorf("names L%d as full although none is", sum.LimitingPhase)
	}
}

// 15 A free is less than the 16 A the plug could take: it has to be capped.
func TestAPlugIsCappedWhenLessThanItsMaximumIsFree(t *testing.T) {
	a, st := chargingAt35A(t, false, 3)
	reports(t, a, st, 11)
	meterReads(t, a, 19, 18, 20)
	// 16 A of house on L1: 31.5 - 16 = 15.5, whole 15 A.
	meterReads(t, a, 32, 18, 20)
	a.ocppStep(context.Background())
	nearKwSoon(t, "capped at 15 A on three phases", drawOf(st, 1), 10.35)
}

// A one-phase car with its 16 A on a phase with room is held by nothing.
func TestNoLimitingPhaseIsNamedWhileNoCarIsHeldBack(t *testing.T) {
	a, st := chargingAt35A(t, false, 1)
	reports(t, a, st, 3.68)
	meterReads(t, a, 19, 2, 4)
	a.ocppStep(context.Background())
	nearKwSoon(t, "the draw", drawOf(st, 1), 3.68)
	if sum := a.phaseProtectionSummary(); sum.State != "aktiv" || sum.LimitingPhase != 0 {
		t.Errorf("heartbeat = %+v, want active without a limiting phase", sum)
	}
}

// The car hangs on L1; a fuller L2 must not slow it.
func TestAOnePhaseCarIsNotSlowedByAFullerSecondPhase(t *testing.T) {
	a, st := chargingAt35A(t, true, 1)
	reports(t, a, st, 3.68)
	meterReads(t, a, 19, 2, 4)
	// 24 A of house on L2 leave 7 A there; L1 has room for the car's 16 A.
	meterReads(t, a, 19, 24, 4)
	for range 2 {
		a.ocppStep(context.Background())
		time.Sleep(rigPhaseWait + 50*time.Millisecond)
		reports(t, a, st, 3.68)
	}
	nearKwSoon(t, "the draw on L1", drawOf(st, 1), 3.68)
}

// Restarts and plugs without a transaction: none of their current may pass as
// known house current, or the stored house maximum takes it in for good.
func TestAPlugTheBoxCannotPlaceIsMarkedUnsure(t *testing.T) {
	now := time.Now().UTC()
	kept := &csms.Session{TransactionID: 7, Reconciling: true}
	amps := [3]float64{16, 16, 16}
	station := func(connected bool, cons ...csms.Connector) csms.ChargerState {
		return csms.ChargerState{Charger: csms.Charger{ID: phaseWallbox}, Connected: connected, Connectors: cons}
	}
	for name, c := range map[string]csms.ChargerState{
		"restarted, not yet reconnected": station(false, csms.Connector{ID: 1, Session: kept}),
		"reconnected, nothing heard yet": station(true, csms.Connector{ID: 1, Session: kept}),
		"charging without a transaction": station(true, csms.Connector{ID: 1, Status: csms.StatusCharging,
			PhaseCurrentA: &amps, PhasedAt: now}),
	} {
		cars, _ := stationPlugs(c, now)
		if len(cars) != 1 || !cars[0].Unsure || cars[0].Known || cars[0].Drawing || cars[0].CurrentA != [3]float64{} {
			t.Errorf("%s: %+v, want unsure and no current of its own", name, cars)
		}
	}
}

// A go-e over its HTTP API has no recorded power_kw: its own source reading
// carries the power and the currents per phase, and only the main fuse lets it
// count.
func TestTheCooktopOnL1LowersAGoeReadFromItsSource(t *testing.T) {
	fake := &fakeGoeServer{amp: 6}
	srv := httptest.NewServer(fake.handler())
	defer srv.Close()
	host, port := splitHostPort(t, srv.URL)
	reg, wid := wallboxRegistry(t, host, port)
	reg.Entities[0].EdgeSourceID = "src-goe"

	a := ocppAgent(t, nil)
	a.Cfg.ControlEnabled, a.Cfg.ConsumerControlEnabled = true, true
	wallboxSite(t, a, lastmgmt.Wallbox{EntityID: wid, RatedKw: 11, MinKw: 4.1, Rank: 1}, 0)
	setMainFuse(t, a, 35)
	a.srcMu.Lock()
	a.srcs = []sources.Source{{ID: "src-goe", Role: sources.RoleConsumer}}
	a.srcReadings = map[string]sourceReading{}
	a.srcMu.Unlock()
	a.entMu.Lock()
	a.entRegistry = reg
	a.entMu.Unlock()
	a.arb.SetEntities(reg)
	a.arb.SubmitInternal(&desired.Desired{
		EntityID: wid, RequestID: "req-goe",
		Source:   desired.Source{Kind: desired.SourceFlow, FlowID: "f1", NodeID: "n1"},
		Priority: desired.ClassFlow, TTL: time.Hour, IssuedAt: time.Now().UTC(),
		Commands: entities.Commands{SetpointKw: ptr(11)}, RequestedType: entities.CmdSetpointKw,
	})
	a.arb.Tick()
	goeReads := func(kw, amps float64) {
		a.onSourceTelemetry("edge/sources/src-goe/telemetry", []byte(fmt.Sprintf(
			`{"load_kw":%g,"charge_current_l1_a":%g,"charge_current_l2_a":%g,"charge_current_l3_a":%g}`,
			kw, amps, amps, amps)))
	}
	control := func() {
		a.ocppStep(context.Background())
		a.runGoeControlPass(context.Background(), goeHTTPDoer{c: srv.Client()}, map[string]string{},
			map[string]time.Time{}, map[string]*goe.PhaseSwitcher{}, time.Now())
	}

	goeReads(0, 0)
	goeReads(0, 0)
	meterReadsIdle(t, a, 3, 2, 4)
	goeReads(11, 16)
	goeReads(11, 16)
	meterReads(t, a, 19, 18, 20)
	if got := a.phaseProtectionSummary(); got == nil || got.State != "aktiv" {
		t.Fatalf("the go-e's start jump did not prove the clamps: %+v", got)
	}
	// 31.5 - 24 A of house on L1 leave 7 A.
	meterReads(t, a, 39.9, 18, 20)
	control()
	if frc, amp, _ := fake.snapshot(); frc != goe.FrcOn || amp != 7 {
		t.Errorf("go-e told frc=%d amp=%d, want on at 7 A", frc, amp)
	}

	// Its reading is late: the meter's current is no longer house or car, and the
	// go-e keeps what it was last told.
	p := a.phaseProtection()
	p.mu.Lock()
	late := p.wallbox[wid]
	// The car is nearly full: less than the 6 A a new start would need.
	late.currentA, late.at = [3]float64{3, 3, 3}, late.at.Add(-2*wallboxMeterMaxAge)
	p.wallbox[wid] = late
	p.mu.Unlock()
	a.srcMu.Lock()
	delete(a.srcReadings, "src-goe")
	a.srcMu.Unlock()
	meterReads(t, a, 39.9, 18, 20)
	for range 2 {
		control()
		if frc, amp, _ := fake.snapshot(); frc != goe.FrcOn || amp != 7 {
			t.Errorf("reading late: go-e told frc=%d amp=%d, want it kept on at 7 A", frc, amp)
		}
	}

	setMainFuse(t, a, 0)
	if kw := a.wallboxChargingKw(a.ocpp.currentSettings(), time.Now()); kw != 0 {
		t.Errorf("without the fuse the go-e takes part with %v kW, want building load as before", kw)
	}
}

// switchingGoe is a commanded go-e that may switch phases, read over its HTTP
// API behind a 35 A fuse. pass runs one control pass at a given time.
func switchingGoe(t *testing.T, psm int) (a *Agent, wid string, fake *fakeGoeServer,
	reads func(l1, l2, l3 float64), pass func(at time.Time)) {
	t.Helper()
	fake = &fakeGoeServer{amp: 6, psm: psm}
	srv := httptest.NewServer(fake.handler())
	t.Cleanup(srv.Close)
	host, port := splitHostPort(t, srv.URL)
	reg, wid := phaseWallboxRegistry(host, port)
	reg.Entities[0].EdgeSourceID = "src-goe"

	a = ocppAgent(t, nil)
	a.Cfg.ControlEnabled, a.Cfg.ConsumerControlEnabled = true, true
	wallboxSite(t, a, lastmgmt.Wallbox{EntityID: wid, RatedKw: 11.04, MinKw: 1.38, Rank: 1}, 0)
	setMainFuse(t, a, 35)
	a.srcMu.Lock()
	a.srcs = []sources.Source{{ID: "src-goe", Role: sources.RoleConsumer}}
	a.srcReadings = map[string]sourceReading{}
	a.srcMu.Unlock()
	a.entMu.Lock()
	a.entRegistry = reg
	a.entMu.Unlock()
	a.arb.SetEntities(reg)
	a.arb.SubmitInternal(&desired.Desired{
		EntityID: wid, RequestID: "req-goe",
		Source:   desired.Source{Kind: desired.SourceFlow, FlowID: "f1", NodeID: "n1"},
		Priority: desired.ClassFlow, TTL: time.Hour, IssuedAt: time.Now().UTC(),
		Commands: entities.Commands{SetpointKw: ptr(11.04)}, RequestedType: entities.CmdSetpointKw,
	})
	a.arb.Tick()
	reads = func(l1, l2, l3 float64) {
		a.onSourceTelemetry("edge/sources/src-goe/telemetry", []byte(fmt.Sprintf(
			`{"load_kw":%g,"charge_current_l1_a":%g,"charge_current_l2_a":%g,"charge_current_l3_a":%g}`,
			(l1+l2+l3)*0.23, l1, l2, l3)))
	}
	switchers := map[string]*goe.PhaseSwitcher{}
	pass = func(at time.Time) {
		a.runGoeControlPass(context.Background(), goeHTTPDoer{c: srv.Client()}, map[string]string{},
			map[string]time.Time{}, switchers, at)
	}
	return a, wid, fake, reads, pass
}

// goeLate ages the go-e's last reading beyond what counts as fresh.
func goeLate(a *Agent, wid string) {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	r := p.wallbox[wid]
	r.at = r.at.Add(-2 * wallboxMeterMaxAge)
	p.wallbox[wid] = r
}

func setCeiling(a *Agent, wid string, c wallboxCeiling) {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	p.maxA = map[string]wallboxCeiling{lastmgmt.WallboxKey(wid): c}
}

// A go-e on one phase because another phase is full, or with a switch wish
// still waiting out its dwell, must not go to three phases while nobody can see
// what it draws.
func TestALateGoeNeverSwitchesUp(t *testing.T) {
	seven, none := 7, 0
	for name, held := range map[string]wallboxCeiling{
		"another phase full":  {One: &seven, Three: &none},
		"switch wish waiting": {},
	} {
		t.Run(name, func(t *testing.T) {
			a, wid, fake, reads, pass := switchingGoe(t, goe.PsmForce1)
			reads(16, 0, 0)
			setCeiling(a, wid, held)
			start := time.Now()
			pass(start) // learns the position and starts the dwell
			pass(start.Add(time.Second))
			goeLate(a, wid)
			a.ocppStep(context.Background())
			setCeiling(a, wid, wallboxCeiling{One: &seven, Three: &seven})
			pass(start.Add(10 * time.Minute))
			reads(16, 0, 0) // back before the next step
			pass(start.Add(20 * time.Minute))
			if psm, _, _ := fake.phaseSnapshot(); psm != goe.PsmForce1 {
				t.Errorf("switched to psm=%d while the reading was late", psm)
			}
		})
	}
}

// The meter sees a resumed car before the go-e's next reading does; read as
// 0 A it would count as house current and pause the go-e again.
func TestAResumedGoeIsNotPausedForItsOwnCurrent(t *testing.T) {
	a, wid, fake, reads, pass := switchingGoe(t, goe.PsmForce3)
	control := func() {
		a.ocppStep(context.Background())
		pass(time.Now())
	}
	reads(0, 0, 0)
	reads(0, 0, 0)
	meterReadsIdle(t, a, 3, 2, 4)
	control()
	reads(16, 16, 16)
	reads(16, 16, 16)
	meterReads(t, a, 19, 18, 20)
	control()
	reads(0, 0, 0)
	reads(0, 0, 0)
	a.wallbox.mu.Lock()
	a.wallbox.caps = map[string]float64{wid: 0}
	a.wallbox.mu.Unlock()
	pass(time.Now())
	if frc, _, _ := fake.snapshot(); frc != goe.FrcOff {
		t.Fatalf("frc=%d, want it paused first", frc)
	}
	control()
	meterReads(t, a, 28, 28, 28) // the car again, on 12 A of house current
	control()
	if frc, _, _ := fake.snapshot(); frc != goe.FrcOn {
		t.Errorf("frc=%d, want the resumed go-e left on", frc)
	}
}

// The sum budget's pause has no session to live in once the reading is late.
func TestALateGoeTheBudgetPausedStaysOff(t *testing.T) {
	a, wid, fake, reads, pass := switchingGoe(t, goe.PsmForce3)
	reads(0, 0, 0)
	a.wallbox.mu.Lock()
	a.wallbox.caps = map[string]float64{wid: 0}
	a.wallbox.mu.Unlock()
	pass(time.Now())
	goeLate(a, wid)
	a.ocppStep(context.Background())
	pass(time.Now())
	if frc, _, _ := fake.snapshot(); frc != goe.FrcOff {
		t.Errorf("reading late: frc=%d, want the paused go-e still off", frc)
	}
	reads(0, 0, 0)
	pass(time.Now())
	if frc, _, _ := fake.snapshot(); frc != goe.FrcOff {
		t.Errorf("reading back before the next step: frc=%d, want the paused go-e still off", frc)
	}
	a.ocppStep(context.Background())
	pass(time.Now())
	if frc, _, _ := fake.snapshot(); frc != goe.FrcOn {
		t.Errorf("after the next step: frc=%d, want it freed", frc)
	}
}

// A one-phase car on a go-e that stands on three phases is bound by its own
// house phase only.
func TestAOnePhaseCarOnAThreePhaseGoeIgnoresTheOtherPhases(t *testing.T) {
	a, _, fake, reads, pass := switchingGoe(t, goe.PsmForce3)
	control := func() {
		a.ocppStep(context.Background())
		pass(time.Now())
	}
	reads(0, 0, 0)
	reads(0, 0, 0)
	meterReadsIdle(t, a, 3, 2, 4)
	control()
	reads(16, 0, 0)
	reads(16, 0, 0)
	meterReads(t, a, 19, 2, 4)
	meterReads(t, a, 19, 28, 4)
	control()
	control()
	if frc, amp, _ := fake.snapshot(); frc != goe.FrcOn || amp != 16 {
		t.Errorf("frc=%d amp=%d, want the car on L1 untouched by a full L2", frc, amp)
	}
}

// A go-e we do not command may still run out our last command.
func TestAWallboxThatMayStillBeChargingIsMarkedUnsure(t *testing.T) {
	a := ocppAgent(t, nil)
	a.ocpp.mu.Lock()
	a.ocpp.settings.Wallboxes = []lastmgmt.Wallbox{{EntityID: "wb1"}}
	a.ocpp.mu.Unlock()
	start := time.Now().UTC()
	read := func(after time.Duration, amps float64, age time.Duration) []lastmgmt.CarPhases {
		p := a.phaseProtection()
		p.mu.Lock()
		p.wallbox = map[string]wallboxPhases{"wb1": {currentA: [3]float64{amps, amps, amps},
			at: start.Add(after - age), settled: true}}
		p.mu.Unlock()
		return a.phaseCars(start.Add(after))
	}
	if cars := read(0, 16, 0); len(cars) != 1 || !cars[0].Unsure {
		t.Errorf("right after a restart: %+v, want unsure", cars)
	}
	if cars := read(time.Hour, 16, 0); len(cars) != 0 {
		t.Errorf("charging on its own long after: %+v, want plain house load", cars)
	}
	if cars := read(time.Hour, 0, 2*wallboxMeterMaxAge); len(cars) != 1 || !cars[0].Unsure {
		t.Errorf("stale reading: %+v, want unsure", cars)
	}
}

// A KOSTAL powermeter may sit in "home consumption" and then measures the
// house without the inverter; no register tells which. Its phases count only
// once the box setting says the meter is at the grid point (VOE-597).
func TestKostalPhasesNeedTheMeterStatedAtTheGridPoint(t *testing.T) {
	a := newGateTestAgent(t)
	a.invMu.Lock()
	a.inv = &inverter.Selection{Brand: "kostal", Model: "plenticore-plus", Family: "kostal_plenticore"}
	a.invMu.Unlock()
	reads := func() {
		a.onLocalTelemetry("edge/telemetry", []byte(`{"power_kw":9.9,"grid_current_l1_a":31.4,`+
			`"grid_current_l2_a":5,"grid_current_l3_a":7}`))
	}
	reads()
	if sum := a.phaseProtectionSummary(); sum != nil && sum.Peak != nil {
		t.Fatalf("no statement about the meter, yet its phases counted: %+v", sum.Peak)
	}
	if _, err := a.SetBalance(sources.BalanceSettings{PrimaryMeterLocation: guards.MeterAtGridPoint}); err != nil {
		t.Fatal(err)
	}
	reads()
	if sum := a.phaseProtectionSummary(); sum == nil || sum.Peak == nil || *sum.Peak.ImportA[0] != 31.4 {
		t.Errorf("meter at the grid point: %+v, want L1 31.4 A", sum.Peak)
	}
}
