package agent

// Agent-level tests for the First-Light calibration wiring: the bounded write path
// on edge/setpoint (magnitude cap + guard clamp + certification bypass but NOT the
// kill-switch), the TTL auto-revert, and the calibration-gated per-device
// certification hand-off (persisted, merged into controlCertified).

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/calibration"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
)

func bptr(v bool) *bool { return &v }

// proveCalibration runs the full Gap-B evidence flow so the confirm + certify gates
// pass: a live battery reading that matches a -0.5 kW discharge test, a calibration
// write->readback with a full register match, then the two evidence-gated confirmations.
// Leaves the session ready to certify (a test is still active until its TTL/abort).
func proveCalibration(t *testing.T, a *Agent) {
	t.Helper()
	now := time.Now().UTC()
	// A live reading matching a -0.5 kW discharge (battery moving in the commanded direction).
	a.mu.Lock()
	a.lastReading = guards.Reading{SocPct: 60, PvKw: 2, LoadKw: 3, GridLimitKw: guards.Unknown()}
	a.lastBattKw = fptr(-0.48)
	a.mu.Unlock()

	a.calMu.Lock()
	a.cal.Arm()
	err := a.cal.StartTest(calibration.Discharge, 0.5, calibration.Reading{BatteryKw: fptr(0)}, now)
	a.calMu.Unlock()
	if err != nil {
		t.Fatalf("StartTest: %v", err)
	}

	// The calibration write reads back a FULL match -> the landed-write evidence.
	// control_path "remote" mirrors the live pilot: the certify hand-off records it
	// with the grant (device_certified_path - the sticky-path seed).
	rb, _ := json.Marshal(map[string]any{
		"ts": now.Format(time.RFC3339), "family": "hybrid_3p", "source": "calibration",
		"mode": "normal", "all_match": true, "control_path": "remote",
		"registers": []map[string]any{{"role": "battery_power", "match": true}},
	})
	a.onControlReadback("", rb)

	// Now the operator confirmations pass their evidence gate.
	if _, err := a.CalibrationConfirm(bptr(true), bptr(true)); err != nil {
		t.Fatalf("evidence-gated confirm: %v", err)
	}
}

// selectDeye selects the pilot Deye (family hybrid_3p) - deliberately UNCERTIFIED.
func selectDeye(t *testing.T, a *Agent) {
	t.Helper()
	if _, err := a.SetInverter(inverter.SelectionRequest{
		Brand: inverter.BrandDeye, Model: "sun-30k-sg01hp3",
		Connection: inverter.Connection{IP: "192.168.0.28", Serial: "2985159064"},
	}); err != nil {
		t.Fatalf("SetInverter: %v", err)
	}
}

func TestCalibrationOverridePublishesABoundedWriteThatBypassesCertNotTheKillSwitch(t *testing.T) {
	cfg := config.Defaults() // ControlEnabled true; MaxKw 1.0; TTL 30s
	cfg.DataDir = t.TempDir()
	a, addr := startBusOnlyAgent(t, cfg)
	selectDeye(t, a) // uncertified: the normal path would give control_enabled=false
	sub := subscribeSetpoint(t, addr)

	// SoC 60 leaves discharge room; a discharge test at -0.5 kW.
	a.mu.Lock()
	a.lastReading = guards.Reading{SocPct: 60, PvKw: 2, LoadKw: 3, GridLimitKw: guards.Unknown()}
	a.mu.Unlock()

	// Drive the pure session directly so the phases run at a controlled clock.
	start := time.Now().UTC()
	a.cal.Arm()
	if err := a.cal.StartTest(calibration.Discharge, 0.5, calibration.Reading{BatteryKw: fptr(0)}, start); err != nil {
		t.Fatal(err)
	}

	// ACTIVE: the small clamped test setpoint, calibration=true, and control_enabled
	// TRUE despite the family being uncertified (the certification bypass) - because
	// the global kill-switch is on.
	a.applySetpoint(start.Add(3 * time.Second))
	waitFor(t, 5*time.Second, "calibration active setpoint", func() bool {
		m, ok := sub.latest()
		return ok && m["source"] == "calibration" && m["control_enabled"] == true
	})
	m, _ := sub.latest()
	if m["calibration"] != true {
		t.Fatalf("calibration marker must be set: %v", m)
	}
	if kw := m["battery_setpoint_kw"].(float64); kw != -0.5 {
		t.Fatalf("bounded discharge setpoint = %v, want -0.5", kw)
	}
	if m["grid_charge_allowed"] != false {
		t.Fatalf("calibration must never grid-charge: %v", m)
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("the family must still be uncertified - the calibration bypass is what let the write through")
	}

	// AUTO-REVERT: past the TTL (inside the revert grace) -> neutral, control_enabled
	// false so the flow issues the release; the write NEVER latches.
	a.applySetpoint(start.Add(cfg.CalibrationTTL + 5*time.Second))
	waitFor(t, 5*time.Second, "calibration auto-revert", func() bool {
		m, ok := sub.latest()
		return ok && m["source"] == "calibration" && m["control_enabled"] == false && m["battery_setpoint_kw"] == 0.0
	})

	// PAST the grace: calibration no longer overrides -> the normal path resumes
	// (uncertified Deye -> control_enabled false, and NO calibration marker).
	a.applySetpoint(start.Add(cfg.CalibrationTTL + calibration.RevertGrace + 2*time.Second))
	waitFor(t, 5*time.Second, "normal path after grace", func() bool {
		m, ok := sub.latest()
		_, hasCal := m["calibration"]
		return ok && !hasCal && m["source"] != "calibration"
	})
}

func TestCalibrationValueStillFlowsThroughGuardClamp(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, addr := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)
	sub := subscribeSetpoint(t, addr)

	// At the SoC FLOOR a discharge is clamped to 0 by the guard chain - proving the
	// calibration value goes THROUGH guards.Clamp, never around it.
	a.mu.Lock()
	a.lastReading = guards.Reading{SocPct: cfg.SocMinPct, PvKw: 0, LoadKw: 0, GridLimitKw: guards.Unknown()}
	a.mu.Unlock()
	start := time.Now().UTC()
	a.cal.Arm()
	if err := a.cal.StartTest(calibration.Discharge, 0.5, calibration.Reading{}, start); err != nil {
		t.Fatal(err)
	}
	a.applySetpoint(start.Add(2 * time.Second))
	waitFor(t, 5*time.Second, "guard-clamped calibration setpoint", func() bool {
		m, ok := sub.latest()
		return ok && m["source"] == "calibration" && m["battery_setpoint_kw"] == 0.0
	})
}

func TestCalibrationArmRefusesWithoutKillSwitchOrControllableInverter(t *testing.T) {
	// Kill-switch OFF -> arming refused.
	cfg := config.Defaults()
	cfg.ControlEnabled = false
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)
	if _, err := a.CalibrationArm(true); err == nil {
		t.Fatal("arming must be refused while VP_CONTROL_ENABLED=false")
	}

	// Kill-switch ON but no inverter selected -> refused.
	cfg2 := config.Defaults()
	cfg2.DataDir = t.TempDir()
	a2, _ := startBusOnlyAgent(t, cfg2)
	if _, err := a2.CalibrationArm(true); err == nil {
		t.Fatal("arming must be refused without a controllable inverter")
	}
}

func TestCalibrationStartTestEnforcesTheMagnitudeCap(t *testing.T) {
	cfg := config.Defaults() // MaxKw 1.0
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)
	t.Cleanup(func() { a.CalibrationAbort() })

	if _, err := a.CalibrationArm(true); err != nil {
		t.Fatal(err)
	}
	// Over the cap -> refused with a 400-class CalibrationError.
	_, err := a.CalibrationStartTest("discharge", 5.0)
	if err == nil {
		t.Fatal("a request above VP_CALIBRATION_MAX_KW must be refused")
	}
	var ce *calibration.ValidationError
	if !errors.As(err, &ce) {
		t.Fatalf("expected a calibration.ValidationError, got %T", err)
	}
	// A within-cap test is accepted and immediately active.
	snap, err := a.CalibrationStartTest("discharge", 0.5)
	if err != nil {
		t.Fatalf("valid test: %v", err)
	}
	if snap.Test == nil || snap.Test.Phase != calibration.PhaseActive {
		t.Fatalf("test should be active: %+v", snap.Test)
	}
}

func TestCalibrationCertificationHandoffIsGatedPersistedAndMerged(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.DataDir = dir
	a, addr := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)
	sub := subscribeSetpoint(t, addr)

	if a.controlCertified("hybrid_3p") {
		t.Fatal("precondition: the Deye family is uncertified")
	}
	// Certify refused before any evidence (no test, no landed write, no confirmations).
	if _, err := a.CalibrationCertify(); err == nil {
		t.Fatal("certification must be refused before sign+scale are confirmed")
	}
	// The full Gap-B evidence flow: run a test, land a write->readback, confirm sign+scale.
	proveCalibration(t, a)
	snap, err := a.CalibrationCertify()
	if err != nil {
		t.Fatalf("certify after passing: %v", err)
	}
	if !snap.Certified {
		t.Fatal("snapshot must report certified after the hand-off")
	}
	if !a.controlCertified("hybrid_3p") {
		t.Fatal("the family must be certified for THIS device after First-Light")
	}
	// End the calibration test so the normal (optimizer) path resumes.
	a.CalibrationAbort()

	// The optimizer path now writes live: a plan setpoint carries control_enabled=true.
	// Drive applySetpoint PAST the calibration revert grace so calibration is idle.
	now := time.Now().UTC().Add(calibration.RevertGrace + 2*time.Minute)
	a.mu.Lock()
	a.currentPlan = freshPlan(now, -5, nil)
	a.lastReading = guards.Reading{SocPct: 60, PvKw: 2, LoadKw: 3, GridLimitKw: guards.Unknown()}
	a.mu.Unlock()
	a.applySetpoint(now)
	waitFor(t, 5*time.Second, "certified optimizer write", func() bool {
		m, ok := sub.latest()
		return ok && m["source"] == "schedule" && m["control_enabled"] == true
	})

	// Persisted across a restart: a fresh agent on the same data dir is still certified.
	a2, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a2.SetInverter(inverter.SelectionRequest{
		Brand: inverter.BrandDeye, Model: "sun-30k-sg01hp3",
		Connection: inverter.Connection{IP: "192.168.0.28", Serial: "2985159064"},
	}); err != nil {
		t.Fatal(err)
	}
	if !a2.controlCertified("hybrid_3p") {
		t.Fatal("First-Light certification must survive a restart (persisted)")
	}
}

func TestCalibrationCorrectionResetsConfirmationsAndDecertifies(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)

	proveCalibration(t, a)
	if _, err := a.CalibrationCertify(); err != nil {
		t.Fatal(err)
	}
	if !a.controlCertified("hybrid_3p") {
		t.Fatal("certified after passing")
	}

	// A control-sign correction invalidates the proof: confirmations reset, the
	// family is decertified, and the WRITE sign is now set on the connection.
	snap, err := a.CalibrationCorrection(bptr(true), nil, nil)
	if err != nil {
		t.Fatalf("correction: %v", err)
	}
	if snap.Passed || snap.SignConfirmed || snap.ScaleConfirmed {
		t.Fatalf("correction must reset the operator confirmations: %+v", snap)
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("a sign correction must revoke the stale First-Light certification")
	}
	sel, _ := a.GetInverter()
	if !sel.Connection.InvertControlSign {
		t.Fatal("the correction must set invert_control_sign on the inverter connection")
	}
}

// deyeRequest is the pilot Deye as the inverter form sends it.
func deyeRequest() inverter.SelectionRequest {
	return inverter.SelectionRequest{
		Brand: inverter.BrandDeye, Model: "sun-30k-sg01hp3",
		Connection: inverter.Connection{IP: "192.168.0.28", Serial: "2985159064"},
	}
}

// grantedDeye is a box whose pilot Deye passed First-Light and drives on the remote
// path. Its config comes back for a restart on the same disk.
func grantedDeye(t *testing.T) (*Agent, *setpointSubscriber, config.Config) {
	t.Helper()
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, addr := startBusOnlyAgent(t, cfg)
	if _, err := a.SetInverter(deyeRequest()); err != nil {
		t.Fatal(err)
	}
	proveCalibration(t, a)
	if _, err := a.CalibrationCertify(); err != nil {
		t.Fatal(err)
	}
	a.CalibrationAbort()
	return a, subscribeSetpoint(t, addr), cfg
}

// scheduledControl publishes the setpoint of a fresh plan past the calibration's
// revert grace and returns what Layer 1 then receives as control_enabled.
func scheduledControl(t *testing.T, a *Agent, sub *setpointSubscriber) any {
	t.Helper()
	now := time.Now().UTC().Add(calibration.RevertGrace + 2*time.Minute)
	a.mu.Lock()
	a.currentPlan = freshPlan(now, -5, nil)
	a.lastReading = guards.Reading{SocPct: 60, PvKw: 2, LoadKw: 3, GridLimitKw: guards.Unknown()}
	a.mu.Unlock()
	sub.mu.Lock()
	sub.last = nil
	sub.mu.Unlock()
	a.applySetpoint(now)
	var m map[string]any
	waitFor(t, 5*time.Second, "a scheduled setpoint", func() bool {
		var ok bool
		m, ok = sub.latest()
		return ok && m["source"] == "schedule"
	})
	return m["control_enabled"]
}

// Audit finding CORE-3: whoever changes the brand, the model, the family, a sign or the
// power scale in the inverter form takes the proof away from the grant, exactly like
// the correction buttons do - the battery could otherwise charge where it should
// discharge. The grant, the confirmations and the proven path go, also on the disk.
func TestAChangedInverterSelectionWithdrawsTheFirstLightGrant(t *testing.T) {
	for name, change := range map[string]func(*inverter.SelectionRequest){
		"brand": func(r *inverter.SelectionRequest) {
			r.Brand, r.Model = inverter.BrandHuawei, "sun2000-m1"
		},
		"model of the same family": func(r *inverter.SelectionRequest) { r.Model = "sun-12k-sg04lp3" },
		"family":                   func(r *inverter.SelectionRequest) { r.Model = "sun-8k-sg03lp1" },
		"control sign":             func(r *inverter.SelectionRequest) { r.Connection.InvertControlSign = true },
		"battery sign":             func(r *inverter.SelectionRequest) { r.Connection.InvertBattSign = true },
		"power scale":              func(r *inverter.SelectionRequest) { r.Connection.PowerScale = 10 },
	} {
		t.Run(name, func(t *testing.T) {
			a, sub, cfg := grantedDeye(t)
			if got := scheduledControl(t, a, sub); got != true {
				t.Fatalf("precondition: the plan drives the granted inverter, control_enabled = %v", got)
			}

			req := deyeRequest()
			change(&req)
			if _, err := a.SetInverter(req); err != nil {
				t.Fatal(err)
			}

			if got := scheduledControl(t, a, sub); got != false {
				t.Fatalf("the plan still drives the changed inverter, control_enabled = %v", got)
			}
			if snap := a.CalibrationSnapshot(); snap.SignConfirmed || snap.ScaleConfirmed || snap.EvidenceValid {
				t.Fatalf("the old confirmations still count: %+v", snap)
			}
			restarted, err := New(cfg)
			if err != nil {
				t.Fatal(err)
			}
			for when, box := range map[string]*Agent{"now": a, "after a restart": restarted} {
				if box.controlCertified("hybrid_3p") || box.certifiedControlPath("hybrid_3p") != "" {
					t.Fatalf("%s: the grant is still there, path %q", when, box.certifiedControlPath("hybrid_3p"))
				}
			}
			// The former selection does not bring its grant back.
			if _, err := a.SetInverter(deyeRequest()); err != nil {
				t.Fatal(err)
			}
			if a.controlCertified("hybrid_3p") {
				t.Fatal("choosing the former inverter again revived the withdrawn grant")
			}
		})
	}
}

// The other half of CORE-3: saving the selection unchanged keeps the grant, and so does
// a new address - the box follows a moved inverter on its own (Wiederfinden).
func TestAnInverterSelectionWithTheSameProofKeepsTheGrant(t *testing.T) {
	for name, change := range map[string]func(*inverter.SelectionRequest){
		"unchanged":   func(*inverter.SelectionRequest) {},
		"new address": func(r *inverter.SelectionRequest) { r.Connection.IP = "192.168.0.77" },
	} {
		t.Run(name, func(t *testing.T) {
			a, sub, _ := grantedDeye(t)
			req := deyeRequest()
			change(&req)
			if _, err := a.SetInverter(req); err != nil {
				t.Fatal(err)
			}
			if got := scheduledControl(t, a, sub); got != true {
				t.Fatalf("the plan no longer drives the inverter, control_enabled = %v", got)
			}
			if got := a.certifiedControlPath("hybrid_3p"); got != "remote" {
				t.Fatalf("the proven path is %q, want remote", got)
			}
			if snap := a.CalibrationSnapshot(); !snap.SignConfirmed || !snap.ScaleConfirmed {
				t.Fatalf("the confirmations are gone: %+v", snap)
			}
		})
	}
}

// A grant that cannot be removed from the disk would be back after the next restart,
// with the new sign (CORE-3). The box then keeps the selection it was proven with.
func TestAChangedSignIsRefusedWhenTheGrantCannotBeWithdrawnOnDisk(t *testing.T) {
	a, _, cfg := grantedDeye(t)
	// A folder where the grant file is staged: only this one write fails.
	if err := os.Mkdir(filepath.Join(cfg.DataDir, "calibration-certified.json.tmp"), 0o700); err != nil {
		t.Fatal(err)
	}

	req := deyeRequest()
	req.Connection.InvertControlSign = true
	if _, err := a.SetInverter(req); err == nil {
		t.Fatal("the changed sign was accepted although the grant is still on the disk")
	}

	stored, ok, err := a.invStore.Load()
	if err != nil || !ok {
		t.Fatalf("inverter.json: ok=%v err=%v", ok, err)
	}
	running, _ := a.GetInverter()
	if stored.Connection.InvertControlSign || running.Connection.InvertControlSign {
		t.Fatal("the new sign took effect under the old grant")
	}
	if !a.controlCertified("hybrid_3p") || a.certifiedControlPath("hybrid_3p") != "remote" {
		t.Fatal("the grant in memory differs from the one on the disk")
	}
}

// Before CORE-3 was fixed, changing the family left the former family's grant on the
// disk. Choosing that family again must not revive it: nobody compared its proof with
// the values chosen now.
func TestAGrantLeftOverFromAnEarlierFamilyIsNotRevived(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	before, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	onePhase := deyeRequest()
	onePhase.Model = "sun-8k-sg03lp1"
	if _, err := before.SetInverter(onePhase); err != nil {
		t.Fatal(err)
	}
	leftOver := []byte(`{"version":1,"families":["hybrid_3p"],"paths":{"hybrid_3p":"remote"}}`)
	if err := os.WriteFile(filepath.Join(cfg.DataDir, "calibration-certified.json"), leftOver, 0o600); err != nil {
		t.Fatal(err)
	}
	a, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.SetInverter(deyeRequest()); err != nil {
		t.Fatal(err)
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("the left-over grant drives the newly chosen inverter")
	}
}

// TestCalibrationReadBattSignCorrectionSetsTheConnection proves Defect 1's operator
// lever: the READ-side measured-battery sign correction lands on the inverter
// connection (and is echoed in the snapshot) so the next decode honors it - the fix
// for a Deye whose raw battery register reads inverted vs the cockpit. Like the
// control-sign correction it also resets the stale proof + decertifies.
func TestCalibrationReadBattSignCorrectionSetsTheConnection(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)

	proveCalibration(t, a)
	if _, err := a.CalibrationCertify(); err != nil {
		t.Fatal(err)
	}

	snap, err := a.CalibrationCorrection(nil, nil, bptr(true))
	if err != nil {
		t.Fatalf("batt-sign correction: %v", err)
	}
	if !snap.InvertBattSign {
		t.Fatalf("the snapshot must echo invert_batt_sign so the card can show it: %+v", snap)
	}
	if snap.Passed || snap.SignConfirmed || snap.ScaleConfirmed {
		t.Fatalf("a read-sign correction must reset the proof (the measurement changed): %+v", snap)
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("a read-sign correction must revoke the stale certification")
	}
	sel, _ := a.GetInverter()
	if !sel.Connection.InvertBattSign {
		t.Fatal("the correction must set invert_batt_sign on the inverter connection")
	}
	if sel.Connection.InvertControlSign {
		t.Fatal("a read-sign-only correction must not touch the write sign")
	}
}

// TestCalibrationDecertifyRevertsToReadOnly proves Gap A: "Freigabe zurücknehmen"
// revokes the per-device First-Light certification, flips the family read-only, and
// persists (a fresh agent on the same data dir is no longer certified).
func TestCalibrationDecertifyRevertsToReadOnly(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)

	proveCalibration(t, a)
	if _, err := a.CalibrationCertify(); err != nil {
		t.Fatal(err)
	}
	if !a.controlCertified("hybrid_3p") {
		t.Fatal("certified after First-Light")
	}

	snap, err := a.CalibrationDecertify()
	if err != nil {
		t.Fatalf("decertify: %v", err)
	}
	if snap.Certified {
		t.Fatal("snapshot must report NOT certified after Freigabe zurücknehmen")
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("the family must be read-only again after decertify")
	}

	// Persisted: a fresh agent on the same data dir is NOT certified.
	a2, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a2.SetInverter(inverter.SelectionRequest{
		Brand: inverter.BrandDeye, Model: "sun-30k-sg01hp3",
		Connection: inverter.Connection{IP: "192.168.0.28", Serial: "2985159064"},
	}); err != nil {
		t.Fatal(err)
	}
	if a2.controlCertified("hybrid_3p") {
		t.Fatal("decertification must survive a restart (persisted)")
	}
}

// TestCalibrationCertInvalidatedOnUpgrade proves the CRITICAL cert-invalidation
// migration (report §7): a certification recorded BEFORE the evidence gate (a file with
// no version = v0) is dropped on load, so a stale, unverified grant can never drive the
// battery once the socket-coordination fix makes writes land. The inverter is read-only
// until a real, evidence-backed First-Light re-certifies it. It runs exactly once.
func TestCalibrationCertInvalidatedOnUpgrade(t *testing.T) {
	dir := t.TempDir()
	// A pre-evidence-gate certification file (no version field = v0) that granted
	// hybrid_3p via the OLD manual-tick path - exactly the live Pilsting Deye's state.
	stale := `{"families":["hybrid_3p"]}`
	if err := os.WriteFile(filepath.Join(dir, "calibration-certified.json"), []byte(stale), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := config.Defaults()
	cfg.DataDir = dir
	a, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("a pre-evidence-gate certification MUST be invalidated on upgrade (read-only until re-certified)")
	}
	// The file was rewritten to the current version with an EMPTY family set (one-time).
	raw, err := os.ReadFile(filepath.Join(dir, "calibration-certified.json"))
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Version  int      `json:"version"`
		Families []string `json:"families"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Version < calibrationCertVersion || len(f.Families) != 0 {
		t.Fatalf("migration must rewrite an empty, version-stamped file, got %+v", f)
	}
	// A SECOND boot no longer re-migrates (the file is at the current version now).
	a2, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if a2.controlCertified("hybrid_3p") {
		t.Fatal("still read-only on the next boot")
	}
}

// Defect 1: during First-Light of an UNCERTIFIED family the calibration write's
// register readback (commanded vs. actual) must be available on /api/state so the
// operator can judge the sign/scale conversion - and surfacing it must NEVER
// certify the family (the certification gate stays untouched).
func TestCalibrationReadbackDetailSurfacesForUncertifiedFamily(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)
	selectDeye(t, a) // uncertified hybrid_3p

	now := time.Now().UTC()

	// Drive an ACTIVE calibration override so /api/state carries control_certified
	// (false, the family is uncertified) exactly as the browser would see it.
	a.mu.Lock()
	a.lastReading = guards.Reading{SocPct: 60, PvKw: 2, LoadKw: 3, GridLimitKw: guards.Unknown()}
	a.mu.Unlock()
	a.calMu.Lock()
	a.cal.Arm()
	if err := a.cal.StartTest(calibration.Discharge, 1.0, calibration.Reading{BatteryKw: fptr(0)}, now); err != nil {
		a.calMu.Unlock()
		t.Fatal(err)
	}
	a.calMu.Unlock()
	a.applySetpoint(now.Add(3 * time.Second))

	if s := a.State.Get(); s.ControlCertified {
		t.Fatal("control_certified must be false during an uncertified calibration write")
	}

	// The calibration write reads back real per-register commanded/actual values -
	// the evidence the :8484 card must render even though the family is uncertified.
	cmd, act := -1.0, -0.9
	rb, _ := json.Marshal(map[string]any{
		"ts": now.Format(time.RFC3339), "family": "hybrid_3p", "source": "calibration",
		"mode": "normal", "all_match": true, "control_path": "remote",
		"registers": []map[string]any{{
			"role": "battery_power", "fc": 16, "addr": 1109,
			"commanded_raw": -33, "commanded_kw": cmd,
			"actual_raw": -30, "actual_kw": act, "match": true,
		}},
	})
	a.onControlReadback("", rb)

	s := a.State.Get()
	if s.Control == nil || len(s.Control.Registers) == 0 {
		t.Fatal("the calibration register readback must be present on /api/state")
	}
	if s.Control.Source != "calibration" {
		t.Fatalf("readback source = %q, want calibration", s.Control.Source)
	}
	r := s.Control.Registers[0]
	if r.Addr != 1109 || r.CommandedKw == nil || *r.CommandedKw != cmd || r.ActualKw == nil || *r.ActualKw != act {
		t.Fatalf("commanded/actual detail must survive to /api/state: %+v", r)
	}
	// The certification gate is UNCHANGED: showing the evidence certifies nothing.
	if s.ControlCertified {
		t.Fatal("control_certified must stay false - evidence must never certify")
	}
	if a.controlCertified("hybrid_3p") {
		t.Fatal("the family must still be uncertified after rendering calibration evidence")
	}
}

func TestCalibrationSnapshotAvailability(t *testing.T) {
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	a, _ := startBusOnlyAgent(t, cfg)

	// No inverter -> not available.
	if snap := a.CalibrationSnapshot(); snap.Available || snap.Reason == "" {
		t.Fatalf("no inverter -> unavailable with a reason: %+v", snap)
	}
	// Deye -> available, uncertified, envelope carried.
	selectDeye(t, a)
	snap := a.CalibrationSnapshot()
	if !snap.Available || snap.Certified {
		t.Fatalf("Deye -> available + uncertified: %+v", snap)
	}
	if snap.MaxKw != 1.0 || snap.TtlSeconds != 30 || snap.Family != "hybrid_3p" {
		t.Fatalf("snapshot envelope: %+v", snap)
	}
}

// The certified control PATH travels with the grant (the sticky-path fix, live
// Pilsting regression 2026-07-28): certify records the surface the First-Light
// evidence was produced on, persists it in calibration-certified.json (ADDITIVE -
// no version bump, the live grant must survive the deploy), publishes it as
// device_certified_path on edge/setpoint, and it survives a restart. Decertify
// revokes it together with the grant.
func TestCertifiedControlPathIsRecordedPersistedAndPublished(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.DataDir = dir
	a, addr := startBusOnlyAgent(t, cfg)
	selectDeye(t, a)
	sub := subscribeSetpoint(t, addr)

	// proveCalibration's readback carries control_path "remote" (the live pilot).
	proveCalibration(t, a)
	if _, err := a.CalibrationCertify(); err != nil {
		t.Fatalf("certify: %v", err)
	}
	if got := a.certifiedControlPath("hybrid_3p"); got != "remote" {
		t.Fatalf("certify must record the proven path, got %q", got)
	}
	// Persisted additively: same version, families untouched, paths added.
	raw, err := os.ReadFile(filepath.Join(dir, "calibration-certified.json"))
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Version  int               `json:"version"`
		Families []string          `json:"families"`
		Paths    map[string]string `json:"paths"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Version != 1 || len(f.Families) != 1 || f.Families[0] != "hybrid_3p" {
		t.Fatalf("grant file must stay version 1 with the family: %+v", f)
	}
	if f.Paths["hybrid_3p"] != "remote" {
		t.Fatalf("the proven path must be persisted with the grant: %+v", f)
	}

	// Published on the normal (schedule) setpoint so Layer 1 seeds its decision.
	a.CalibrationAbort()
	now := time.Now().UTC().Add(calibration.RevertGrace + 2*time.Minute)
	a.mu.Lock()
	a.currentPlan = freshPlan(now, -5, nil)
	a.lastReading = guards.Reading{SocPct: 60, PvKw: 2, LoadKw: 3, GridLimitKw: guards.Unknown()}
	a.mu.Unlock()
	a.applySetpoint(now)
	waitFor(t, 5*time.Second, "setpoint carries device_certified_path", func() bool {
		m, ok := sub.latest()
		return ok && m["source"] == "schedule" && m["device_certified"] == true && m["device_certified_path"] == "remote"
	})

	// Survives a restart on the same data dir.
	a2, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if got := a2.certifiedControlPath("hybrid_3p"); got != "remote" {
		t.Fatalf("the proven path must survive a restart, got %q", got)
	}

	// Decertify revokes the path together with the grant.
	if _, err := a.CalibrationDecertify(); err != nil {
		t.Fatalf("decertify: %v", err)
	}
	if got := a.certifiedControlPath("hybrid_3p"); got != "" {
		t.Fatalf("decertify must revoke the path, got %q", got)
	}
	raw, _ = os.ReadFile(filepath.Join(dir, "calibration-certified.json"))
	f.Families, f.Paths = nil, nil // Unmarshal merges into existing maps - reset first
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Paths) != 0 {
		t.Fatalf("no grant -> no persisted path: %+v", f)
	}
}

// A grant certified BEFORE the path field existed (the live pilot's on-disk state
// at deploy time) is backfilled ONCE from a normal driving readback - and only
// from one: a release, a blocked plan or a calibration test never backfills.
func TestCertifiedControlPathBackfillsOnceFromANormalDrivingReadback(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.DataDir = dir
	before, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	selectDeye(t, before)
	// The pilot's pre-deploy grant file next to its selection: version 1, family
	// granted, NO paths.
	pre, _ := json.Marshal(map[string]any{"version": 1, "families": []string{"hybrid_3p"}})
	if err := os.WriteFile(filepath.Join(dir, "calibration-certified.json"), pre, 0o600); err != nil {
		t.Fatal(err)
	}
	a, _ := startBusOnlyAgent(t, cfg)
	if !a.controlCertified("hybrid_3p") {
		t.Fatal("precondition: the pre-path grant loads")
	}
	if got := a.certifiedControlPath("hybrid_3p"); got != "" {
		t.Fatalf("precondition: no path recorded yet, got %q", got)
	}

	rb := func(over map[string]any) []byte {
		m := map[string]any{
			"ts": time.Now().UTC().Format(time.RFC3339), "family": "hybrid_3p",
			"source": "schedule", "mode": "normal", "all_match": true, "control_path": "remote",
			"registers": []map[string]any{{"role": "battery_power", "match": true}},
		}
		for k, v := range over {
			m[k] = v
		}
		raw, _ := json.Marshal(m)
		return raw
	}
	// None of these may backfill: a release, a blocked plan, a calibration test,
	// a readback without a path.
	a.onControlReadback("", rb(map[string]any{"mode": "release"}))
	a.onControlReadback("", rb(map[string]any{"blocked": true, "reason": "x", "registers": []map[string]any{}}))
	a.onControlReadback("", rb(map[string]any{"source": "calibration"}))
	a.onControlReadback("", rb(map[string]any{"control_path": ""}))
	if got := a.certifiedControlPath("hybrid_3p"); got != "" {
		t.Fatalf("no backfill from release/blocked/calibration/pathless readbacks, got %q", got)
	}

	// A NORMAL driving readback backfills once + persists.
	a.onControlReadback("", rb(nil))
	if got := a.certifiedControlPath("hybrid_3p"); got != "remote" {
		t.Fatalf("backfill must record the driving path, got %q", got)
	}
	var f struct {
		Paths map[string]string `json:"paths"`
	}
	raw, _ := os.ReadFile(filepath.Join(dir, "calibration-certified.json"))
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Paths["hybrid_3p"] != "remote" {
		t.Fatalf("the backfilled path must be persisted: %+v", f)
	}
	// Never overwritten by a later readback naming a different path (only certify
	// or a re-certification changes a recorded path).
	a.onControlReadback("", rb(map[string]any{"control_path": "tou"}))
	if got := a.certifiedControlPath("hybrid_3p"); got != "remote" {
		t.Fatalf("backfill is once-only, got %q", got)
	}
}
