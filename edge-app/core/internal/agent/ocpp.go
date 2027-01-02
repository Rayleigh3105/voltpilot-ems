package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/measurements"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppcontrol"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/state"
)

// This file is the EXECUTOR of the OCPP load management: it turns the pure
// allocator's decision (internal/lastmgmt) into OCPP charging profiles
// (internal/csms). It contains no allocation rule and no OCPP vocabulary of
// its own — it is wiring, and deliberately thin.
//
// TWO GATES, and they are different on purpose:
//
//   - VP_OCPP_ENABLED runs the SERVER and installs the two PROTECTIVE
//     profiles (station cap + safe default). Those only ever REDUCE what a
//     station may draw, so they make a site safer, never more controlled.
//   - The LIVE allocation additionally needs the plant's own control
//     switches (VP_CONTROL_ENABLED ∧ VP_CONSUMER_CONTROL_ENABLED, Konzept
//     §7.5). Without them the site runs on n × safe default, which is by
//     construction under the connection limit — safe, just not optimised.
//     And the surface SAYS so: a refusal nobody can see is a riddle.

const (
	// ocppTickInterval is how often the allocation is recomputed AND the live
	// profiles are refreshed.
	//
	// ⚠ It must stay comfortably below csms.TxProfileDuration: every tick
	// writes the live profiles again (csms.WithRefresh), so the ratio of the
	// two is the number of consecutive missed ticks a charging vehicle
	// survives before it drops to the safe default. 20 s against 120 s = five
	// to six. Passes woken by a change signal write only a changed profile or
	// one with 100 s or less left (csms.txRefreshMargin).
	ocppTickInterval = 20 * time.Second
	// ocppReadbackInterval bounds how often ONE connector is asked what it
	// will actually do. The readback is evidence, not control, so it runs on a
	// slower cadence than the refresh.
	ocppReadbackInterval = 60 * time.Second
	// ocppCallTimeout bounds a single request to a station.
	ocppCallTimeout = 10 * time.Second
	// ocppCommissionTimeout bounds a WHOLE set-up run (W-08). Every request in
	// it has its own deadline (csms.CallTimeout); one deadline around all of
	// them failed a station that answers in 1.3 s, because a set-up is eight to
	// two dozen requests. The pass blocks for the run, so it stays below the
	// dead man's switch of the other stations (csms.TxProfileDuration, 120 s)
	// minus one tick.
	ocppCommissionTimeout = 90 * time.Second
	// ocppCommissionRetryMin / Max pace a set-up that failed: the first retry
	// waits one tick, every further one twice as long, at most five minutes.
	// Without it a failing station was set up again on every change signal -
	// every meter value, every status.
	ocppCommissionRetryMin = ocppTickInterval
	ocppCommissionRetryMax = 5 * time.Minute
	// ocppLogInterval rate-limits the repeated-failure log line: a station
	// that has been unreachable for an hour must not write 180 lines about it
	// (the OTA-blocker lesson - log on CHANGE, then rarely).
	ocppLogInterval = 5 * time.Minute
	// ocppMeterMaxAge is how old a connector's own MeterValues sample may be
	// and still count toward the measured charging power. Sized at three times
	// the cadence we ask a station for (csms.DefaultMeterInterval, 10 s), so a
	// single missed report is absorbed while a station that stopped metering is
	// noticed within half a minute.
	ocppMeterMaxAge = 3 * csms.DefaultMeterInterval
)

// ocppRuntime holds everything the executor needs. nil while the feature is off.
type ocppRuntime struct {
	srv   *csms.Server
	store *lastmgmt.Store
	// budget is the Stufe-2 dynamic budget tracker: it is fed from the
	// telemetry choke point (ocppObserve) and asked once per pass. On a site
	// that never measures anything it hands back exactly the static Stufe-1
	// budget, so it is on the path unconditionally.
	budget *lastmgmt.BudgetTracker
	// boosts holds the running „Jetzt voll laden"-Übersteuerungen (Stufe 4,
	// ocpp_surplus.go). Deliberately in memory only - see the boost doc.
	boosts *boostStore
	// wake carries an out-of-band "re-decide now" from the telemetry path, so
	// a building load step does not have to wait out a full tick.
	wake chan struct{}
	// pass is held for a whole ocppStep, from the snapshot to the last write.
	// A pass reads the budget first and writes the stations afterwards, one
	// round trip per plug; two passes that overlap can therefore let the one
	// that decided on the OLDER budget write last. A budget that grew wakes no
	// pass (BudgetTracker.ObserveM is urgent only for a drop), so that stale
	// limit stands until a station event or the next tick. ocppLoop never
	// overlaps itself; the agent tests drive passes from their own goroutine
	// while the loop runs.
	pass sync.Mutex

	mu       sync.Mutex
	settings lastmgmt.Settings
	plan     *lastmgmt.Plan
	// planStichprobe is the connection-point sample the current plan was
	// decided on (taken BEFORE the budget, so never newer than the one it
	// used). The battery ceiling of a share-holding box releases no headroom
	// of a sample the park has not decided on yet (bezugswaechter_anteil.go).
	planStichprobe time.Time
	// commissioned fingerprints what a station was last set up WITH, so a
	// reboot or a changed site limit re-commissions and nothing else does - a
	// reconnect without a reboot keeps the station's profiles (W-07).
	commissioned map[string]string
	// commissionRetry holds the backoff of a set-up that failed (W-08).
	commissionRetry map[string]ocppCommissionRetry
	lastReadback    map[string]time.Time
	lastErrLog      map[string]time.Time
	// active tracks which connectors held a live profile last tick, so a
	// session that ended gets its profile CLEARED instead of leaving a limit
	// the next vehicle would inherit.
	active map[string]int
	// entityPublished remembers the last per-charge-point entity reading we
	// put on the local bus, so an unchanged MeterValues sample is not appended
	// to the store-and-forward buffer once per pass (Cockpit Phase 1 / E1).
	entityPublished map[string]ocppEntityReading
	// phases paces the 1p/3p switching per plug, phaseAsked when a station
	// was last asked whether it can switch (ocpp_phases.go).
	phases     map[string]*lastmgmt.PhasePacer
	phaseAsked map[string]time.Time
	// phaseDwell / phasePause shorten the switch pacing for the rig only
	// (0 = lastmgmt's defaults).
	phaseDwell, phasePause time.Duration
	// sourceRun / sourcePause shorten the source lane's Mindestlauf /
	// Mindestpause (W-11) for the rig only (0 = lastmgmt's defaults).
	sourceRun, sourcePause time.Duration
	// release is the „Sonne + Speicher" gate (hysteresis + effect latch,
	// internal/lastmgmt/release.go). The zero value is ready to use.
	release lastmgmt.ReleaseGate
	// limits remembers which plugs do not keep their charging limit.
	limits lastmgmt.LimitWatch
}

// startOcpp brings up the charge-point server and its executor. With the flag
// off it is a no-op and the agent behaves byte-for-byte as before.
func (a *Agent) startOcpp(ctx context.Context) error {
	if !a.Cfg.OcppEnabled {
		return nil
	}
	store, err := lastmgmt.NewStore(a.Cfg.DataDir)
	if err != nil {
		return fmt.Errorf("Lastmanagement-Einstellungen: %w", err)
	}
	set, _, err := store.Load()
	if err != nil {
		// A corrupt settings file must not stop the box: the defaults mean
		// "no budget", so nothing charges until an operator fixes it - which
		// is the honest, safe degradation.
		slog.Error("Lastmanagement-Einstellungen unlesbar - es wird ohne Ladebudget gestartet", "err", err)
		set = lastmgmt.Settings{}.WithDefaults()
	}
	srv, err := csms.New(csms.Options{
		Enabled: true,
		Port:    a.Cfg.OcppPort,
		DataDir: a.Cfg.DataDir,
		Log:     slog.Default().WithGroup("ocpp"),
		OnSampledValues: func(samples []csms.SampledReading, observedAt time.Time) {
			raw, marshalErr := json.Marshal(struct {
				ObservedAt time.Time             `json:"observed_at"`
				Samples    []csms.SampledReading `json:"samples"`
			}{observedAt.UTC(), samples})
			if marshalErr == nil && a.Bus != nil {
				if publishErr := a.Bus.Publish("edge/measurements/ocpp-meter-values", raw, false); publishErr != nil {
					slog.Warn("OCPP-Messwerte konnten lokal nicht publiziert werden", "err", publishErr)
				}
			}
		},
		OnMeasurementConfigurationResult: func(result csms.MeasurementConfigurationResult) {
			raw, marshalErr := json.Marshal(result)
			if marshalErr == nil && a.Bus != nil {
				if publishErr := a.Bus.Publish(measurements.LocalOcppConfigResultTopic,
					raw, false); publishErr != nil {
					slog.Warn("OCPP-Messkonfiguration Ergebnis konnte lokal nicht publiziert werden",
						"err", publishErr)
				}
			}
		},
	})
	if err != nil {
		return fmt.Errorf("Ladepunkt-Server: %w", err)
	}
	rt := &ocppRuntime{
		srv: srv, store: store, settings: set,
		budget:          lastmgmt.NewBudgetTracker(),
		boosts:          loadBoostStore(a.Cfg.DataDir, time.Now().UTC()),
		wake:            make(chan struct{}, 1),
		commissioned:    map[string]string{},
		commissionRetry: map[string]ocppCommissionRetry{},
		lastReadback:    map[string]time.Time{},
		lastErrLog:      map[string]time.Time{},
		active:          map[string]int{},
		phases:          map[string]*lastmgmt.PhasePacer{},
		phaseAsked:      map[string]time.Time{},
	}
	a.ocpp = rt
	// Protocol events have their own durable queue: a WAN outage must not erase
	// a transaction stop reason or an RFID authorization trace. Start draining
	// before the socket so leftovers from a prior boot are delivered even when
	// the OCPP listen port itself is currently unavailable.
	a.done.Add(1)
	go a.ocppJournalLoop(ctx)

	if err := srv.Start(ctx); err != nil {
		// The server failing to bind is a real fault and is SHOWN (the
		// snapshot carries the error), but it must not stop the agent: the
		// plant's inverter path is unaffected by a busy port.
		slog.Error("der Ladepunkt-Server konnte nicht gestartet werden", "err", err)
		a.publishOcppState()
		return nil
	}
	a.done.Add(1)
	go a.ocppLoop(ctx)
	a.done.Add(1)
	go a.ocppStatusWatch(ctx, srv)
	a.publishOcppState()
	return nil
}

// onCloudCommand shares the existing per-device command topic with purge_data.
// OCPP commands are one-shot and non-retained; the edge never acknowledges an
// expired/replayed command by pretending it reached a station.
func (a *Agent) onCloudCommand(payload []byte) bool {
	var envelope struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(payload, &envelope) == nil && envelope.Type == "ocpp_command" {
		if a.ocpp == nil {
			slog.Warn("OCPP command received while CSMS is unavailable")
			return true
		}
		a.entMu.Lock()
		identity := csms.CommandIdentity{TenantID: a.entIdentity.TenantID,
			SiteID: a.entIdentity.SiteID, DeviceID: a.entIdentity.DeviceID}
		a.entMu.Unlock()
		if err := a.ocpp.srv.ExecuteCloudCommand(a.ctx, payload, identity); err != nil {
			slog.Warn("OCPP cloud command was not sent", "err", err)
			// A failed durable pre-send decision is transport-retryable, not a
			// terminal business rejection. Leaving QoS1 unacknowledged makes the
			// broker redeliver after storage/restart recovery.
			return acknowledgeOcppCommand(err)
		}
		return true
	}
	a.onPurgeCommand(payload)
	return true
}

func acknowledgeOcppCommand(err error) bool {
	return !errors.Is(err, csms.ErrCommandStorage)
}

// ocppJournalLoop drains oldest-first and acknowledges local files only after
// the broker's QoS1 confirmation. It never speaks to a station.
func (a *Agent) ocppJournalLoop(ctx context.Context) {
	defer a.done.Done()
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-a.ocpp.srv.ProtocolEventsChanged():
		}
		a.linkMu.Lock()
		link := a.link
		a.linkMu.Unlock()
		if link == nil || !link.Connected() {
			continue
		}
		for {
			raw, token, ok := a.ocpp.srv.NextProtocolEvent()
			if !ok {
				break
			}
			if err := link.PublishOcppEvent(raw); err != nil {
				slog.Warn("OCPP journal publish failed; event remains queued", "err", err)
				break
			}
			if err := a.ocpp.srv.AckProtocolEvent(token); err != nil {
				slog.Error("OCPP journal ack failed", "err", err)
				break
			}
		}
	}
}

// stopOcpp shuts the server down (called from the agent's own Stop).
func (a *Agent) stopOcpp() {
	if a.ocpp != nil {
		a.ocpp.srv.Stop()
	}
}

// ocppLoop is the executor: decide, command, refresh, read back.
func (a *Agent) ocppLoop(ctx context.Context) {
	defer a.done.Done()
	rt := a.ocpp
	tick := time.NewTicker(ocppTickInterval)
	defer tick.Stop()
	refresh := true
	for {
		step := ctx
		if refresh {
			// The tick re-arms the dead man's switch: it writes the live
			// profiles even when unchanged. Passes woken by a change signal
			// do not (csms.WithRefresh).
			step = csms.WithRefresh(ctx)
		}
		a.ocppStep(step)
		refresh = false
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			refresh = true
		case <-rt.srv.Changed():
			// A station connected, a session started or a measurement moved:
			// re-decide at once rather than waiting out the tick. The channel
			// coalesces, so a burst costs one extra pass.
		case <-rt.wake:
			// The connection point demands a MEANINGFULLY smaller budget (a
			// machine in the building switched on). Waiting out the tick would
			// leave the site over its planned import for up to 20 s.
		}
	}
}

// ocppStep is ONE pass: commission what needs it, decide, command, refresh.
func (a *Agent) ocppStep(ctx context.Context) {
	rt := a.ocpp
	if rt == nil {
		return
	}
	rt.pass.Lock()
	defer rt.pass.Unlock()
	now := time.Now().UTC()
	snap := rt.srv.Snapshot()
	set := rt.currentSettings()

	// The emergency default is a SITE-wide figure: it is the free power
	// divided by ALL the site's plugs, so a station arriving changes it for
	// everyone - and everyone must be re-commissioned with the new value.
	//
	// ⚠ The two PERMANENT profiles are derived from the MAINTAINED connection
	// limit, deliberately not from the §14a envelope the live budget honours: a
	// dimming event is temporary, and folding it into a profile that outlives
	// the box would leave a station permanently throttled by a limit that
	// expired hours ago - besides re-commissioning every station on every
	// envelope change. §14a binds the LIVE allocation, where it belongs.
	safe := lastmgmt.DeriveSafeDefault(set.GridLimitKw, effectiveMaxHouseLoad(set), a.safeConnectors(snap))
	planable := set.GridLimitKw * (1 - set.MarginPct/100)

	for _, c := range snap.Chargers {
		if !c.Connected {
			continue
		}
		a.ocppCommission(ctx, c, planable, a.phaseSafeDefault(c.ID, safe, a.safeConnectors(snap)), now)
	}

	// THE BUDGET (see ocppBudget: one derivation, shared with the surface).
	stichprobe := rt.budget.Stichprobe()
	verdict, reserved := a.ocppBudget(now, set, snap, safe)

	// ⚠ WHAT WE CANNOT SEE IS STILL DRAWING. A station whose websocket is
	// down is NOT charging nothing: it is holding its own safe default, and
	// its cars may well be taking it. Allocating the full budget to the
	// stations we CAN reach would therefore spend that power twice — the site
	// would draw budget + (unreachable plugs × safe default) + the building.
	//
	// So the unreachable plugs' emergency share is RESERVED out of the budget
	// before anything is allocated. It is the import-side twin of the
	// exportlimit doctrine: blind never means unlimited. Pessimistic on
	// purpose — an unplugged connector on a dead station reserves power it is
	// not using, and that is the correct direction to be wrong in.
	//
	// ⚠ …EXCEPT while the budget is MEASURED — see ocppBudget.
	allocKw := ocppAllocatable(verdict, reserved)

	// THE SOURCE LANE (Stufe 4). It is the customer's ECONOMIC choice and can
	// only ever narrow what the physical budget above already allows - the two
	// compose most-restrictive-wins, and neither widens the other.
	//
	// ⚠ Since P5 the lane is derived under the MOST RESTRICTIVE source present
	// on the site (ocppLanePolicy) rather than the site default alone: a
	// station may carry its own `source`, and without this a site whose
	// default is „Schnell laden" would have no lane at all for the one station
	// the customer put on „Nur Sonnenstrom". A site where NO station chose is
	// byte-for-byte unchanged - ocppLanePolicy then returns the site default.
	surplus := a.ocppSurplus(now, set, snap)

	sessions, byKey := ocppSessions(snap, allocKw, set)
	// A plug that does not keep its limit counts with what it is measured
	// drawing (lastmgmt.Session.HeldKw).
	allowed, _ := a.ocppControlAllowed()
	if allowed {
		rt.watchLimits(now, snap, sessions, byKey)
	}
	// P6: the go-e/Modbus wallboxes the portal put into the Ladepark-Rahmen
	// take part as VIRTUAL sessions - same budget, same source lane, same
	// Rangliste. A site with no `wallboxes[]` gets an empty list and every
	// line below is byte-for-byte pre-P6.
	noted := a.holdLateWallboxes(set, now)
	sessions = append(sessions, a.wallboxSessions(set, allocKw, now)...)
	// P7: a FAHRZEUG-PROFIL overrides the station's lane for THIS session.
	// ⚠ It runs FIRST, before boost and bridge, and that order IS the
	// precedence „Handeingriff > Profil > Säule": both of the steps below
	// lift a session out of the source lane entirely, so whatever the profile
	// chose can never outrank a human or the plan.
	ocppApplyVehicleProfiles(sessions, byKey, set.VehicleProfiles)
	// W-10: an override „bis Abstecken" ends with ITS session, also on the
	// surface and in the pause file - not only where a plug still charges.
	rt.boosts.endSessions(snap)
	ocppApplyBoosts(rt, sessions, byKey, now)
	// K3: the arbitration bridge - the plan, a rule, a Handeingriff or a due
	// deadline reaches the charge point through the SAME machine every other
	// component uses (see ocpp_bridge.go). Restrict-only by construction, and
	// a complete no-op without the cloud's charge_point_id binding.
	if a.arb != nil {
		ocppApplyBridge(sessions, a.chargePointEntities(), byKey, a.arb.DecisionFor)
	}
	control := rt.srv.ControlPolicy()
	for i := range sessions {
		if claim, ok := byKey[sessions[i].Key]; ok {
			// W-11: the physical floor of THIS plug - no limit below 6 A.
			if c, ok := snap.ChargerByID(claim.chargerID); ok {
				sessions[i].FloorKw = ocppFloorKw(control, c, claim.connectorID)
			}
			physical := control.PhaseCaps(claim.chargerID, claim.connectorID, sessions[i].MaxKw)
			cap := control.LimitKw(claim.chargerID, claim.connectorID, now, physical)
			if cap < sessions[i].MaxKw && (sessions[i].CapKw == nil || cap < *sessions[i].CapKw) {
				sessions[i].CapKw = &cap
				sessions[i].CapReason = lastmgmt.ReasonManual
				if cap == physical {
					sessions[i].CapReason = lastmgmt.ReasonNoBudget
				}
			}
		}
	}
	// Phasenumschaltung: a plug allowed to switch offers two bands.
	banded := a.ocppPhaseBands(ctx, sessions, byKey, snap, control, now)
	// The main fuse per phase, last: it sees every other ceiling.
	a.phaseLimit(sessions, byKey, banded, snap, set, now)
	input := lastmgmt.Input{
		Settings: set, Sessions: sessions, BudgetKw: &allocKw,
		SourceBudgetKw: ocppSourceBudget(surplus, allocKw),
		// ⚠ P6: the SAME lane read ABOVE the battery. It is only ever consulted
		// by a session the customer put over the storage; every other line
		// keeps drawing from the site reading, so a site that never ordered a
		// Rangliste allocates exactly as it did.
		SourceBudgetAboveStorageKw: ocppSourceBudgetAbove(surplus, allocKw),
		// ⚠ Die „Sonne zuerst"-Zugeständnis-Frage gehört dem SITE-Standard,
		// nicht der Bahn: die Bahn folgt seit P5 der RESTRIKTIVSTEN Quelle des
		// Standorts, also nähme `surplus.AllowMinimum` einer Säule OHNE eigene
		// Wahl ihr Mindest-Zugeständnis, sobald eine Nachbarsäule auf „Nur
		// Sonnenstrom" steht. Eine Säule MIT eigener Wahl antwortet ohnehin
		// selbst (lastmgmt.allowsMinimum).
		SourceAllowsMinimum: lastmgmt.NormalizePolicy(set.SurplusPolicy) == lastmgmt.PolicySolarFirst,
		Policy:              set.SurplusPolicy,
		SourceBlind:         surplus.Blind,
		Pacing:              lastmgmt.Pacing{MinRun: rt.sourceRun, MinPause: rt.sourcePause},
		Previous:            rt.previousPlan(), Now: now,
	}
	// „Sonne + Speicher" (ocpp_release.go): one more reading of the same
	// lane, and only at a site where a station runs the source.
	a.ocppDecideRelease(now, snap, surplus, allocKw, &input)
	plan := lastmgmt.Decide(input)
	// A switch the pacing does not allow yet: decide again with those plugs
	// held in their active band (the sessions are shared with the input).
	if len(banded) > 0 && rt.ocppPaceSwitches(sessions, banded, plan, now) {
		plan = lastmgmt.Decide(input)
	}
	prevPlan := rt.previousPlan()
	rt.setPlanAuf(&plan, stichprobe)
	a.ocppObserveReleaseEffect(now, plan)

	// P6: the wallbox allocations are published for the consumer executor
	// BEFORE the OCPP write, so a cap and its station profile are formed from
	// the same decision.
	a.noteWallboxCaps(plan)
	noted()
	if allowed {
		a.ocppApply(ctx, plan, byKey, banded, now)
		// AP-15 IP-20: an allocation lowered below the measured draw MUST show
		// at the meter (no-op without a share document)
		drawKw, drawOk := rt.measuredChargingKw(now)
		a.einfrierLadepunkte(now, prevPlan, &plan, drawKw, drawOk)
	}
	a.ocppReadback(ctx, snap, now)
	a.publishOcppState()
	// Cockpit Phase 1 / E1: the same snapshot the card renders also becomes
	// per-charge-point entity telemetry, so a wallbox's kilowatts reach
	// telemetry_v2 / the rollups / the topology like every other measuring
	// component. No-op without the cloud's charge_point_id binding.
	a.publishOcppEntityTelemetry(snap, now)
}

// ocppBudget is THE budget derivation, and it is deliberately shared by the
// executor and the surface: the page must never show a different number than
// the one the stations were given (one arithmetic, one answer). It is safe to
// call from either side — lastmgmt.BudgetTracker.Budget is idempotent for a
// given moment, so a render evaluates exactly what the next pass would.
//
// ⚠ WHAT WE CANNOT SEE IS STILL DRAWING: an unreachable station holds its own
// safe default and its cars may be taking it, so that share is RESERVED out of
// the budget (the import-side twin of the exportlimit doctrine, blind never
// means unlimited). This also applies to connected sessions still reconciling
// after a restart: they receive no live allocation yet, but may draw their
// default. ChargingTotal excludes both groups from its measured add-back.
// EXCEPT while the budget is MEASURED — then that draw is
// already inside the measured grid power, where it counts as building load and
// has therefore already shrunk the budget; reserving on top would subtract the
// same power twice, over-conservative in a way no surface could explain ("4 ×
// 24 kW held back for stations that are drawing nothing"). Between two samples
// its draw can still rise, which the very next sample contracts the budget for,
// and the engineering margin covers the gap. Every blind stage gets it back.
func (a *Agent) ocppBudget(now time.Time, set lastmgmt.Settings, snap csms.Snapshot, safe lastmgmt.SafeDefault) (lastmgmt.BudgetVerdict, float64) {
	a.ocppFeedPlanLimit(now)
	an := a.bezugAnteil()
	if an == nil {
		verdict := a.ocpp.budget.Budget(now, set)
		reserved := 0.0
		if safe.Computable && !verdict.Measured() {
			reserved = safe.PerConnectorKw * float64(ocppUncontrolledConnectors(snap))
		}
		return verdict, reserved
	}
	// AP-15 IP-19: with a share document the budget holds the box's import
	// share (lastmgmt/bezuganteil.go). A share that binds is a fixed figure,
	// never Measured(), so what stations we cannot reach may draw comes OUT OF
	// it - their draw is inside no measurement the share is compared with.
	// B2 (AP-15 IP-20): a frozen connection-point value counts as blind
	an.EingefrorenSeit = a.eingefrorenSeit(now)
	// IP-27 A7: a standing import value asks for ONE probing adjustment
	if r, neu := a.einfrierPruefen(now); r > 0 {
		an.Pruefen, an.PruefenNeu = true, neu
	}
	verdict := a.ocpp.budget.BudgetAnteil(now, set, *an)
	a.einfrierGeprueft(now, verdict.Pruefung)
	reserved := 0.0
	if safe.Computable && !verdict.Measured() {
		reserved = safe.PerConnectorKw * float64(ocppUncontrolledConnectors(snap))
	}
	stufe := ladeStufe(verdict, *an)
	a.setBezugStufe(&stufe, nil)
	return verdict, reserved
}

// ocppFeedPlanLimit is the FAHRPLAN lane of the charging budget (Stufe 4,
// Captain-Entscheid 20.08.2026 „Weg A"): the plan hands the box a CEILING, and
// the box works out what is left for the vehicles.
//
// What the cloud contributes here is exactly ONE thing the box cannot know on
// its own: the billing-period PEAK TARGET. The connection limit and the §14a
// envelope are already the box's (settings + the observed envelope), and the
// feed-in limit is an export constraint that cannot bound charging - so the
// only thing worth carrying down is the target the battery guard is already
// defending (PS-3). Composed most-restrictive-wins, it stops the charge park
// from blowing the very peak the battery is paying to hold.
//
// ⚠ STRIKT FAIL-OPEN, und das ist die tragende Zusage: kein Plan, ein
// VERALTETER Plan, kein Ziel im Plan oder keine Messung am Netzanschluss ⇒ die
// Bahn wird ABGERÄUMT und die lokale Logik gilt unverändert. Ein Fahrzeug darf
// NIE wegen eines fehlenden Plans stehen bleiben; im Zweifel lädt es.
//
// ⚠ Die Frische-Regel weicht BEWUSST von der des Batterie-Wächters ab: dort ist
// plan.PeakImportLimit staleness-UNABHÄNGIG, weil das Verteidigen eines alten
// Ziels dort nichts kostet (es verschiebt nur Batterieleistung). Hier könnte
// dasselbe alte Ziel ein Auto stehen lassen - also gilt es nur, solange der
// Plan frisch ist.
//
// ⚠ Das v2-Plan-Ziel (peakTargetV2) ist hier bewusst NICHT dabei: die
// v2-Planung ist ein Schattenlauf ohne eine einzige geflaggte Anlage, und der
// Batterie-Wächter verteidigt es ohnehin. Wer sie scharfschaltet, nimmt sie
// hier mit auf - mit ihrer EIGENEN Frische, nie mit der des v1-Plans.
func (a *Agent) ocppFeedPlanLimit(now time.Time) {
	rt := a.ocpp
	if rt == nil {
		return
	}
	a.mu.Lock()
	p := a.currentPlan
	a.mu.Unlock()

	// Ohne Lastspitzen-Zähler gibt es keine Projektion - und damit keine Bahn.
	if a.peak == nil || !p.Fresh(now) {
		rt.budget.ClearPlanLimit()
		return
	}
	target := p.PeakImportLimit()
	if target == nil {
		rt.budget.ClearPlanLimit()
		return
	}
	// The tracker turns the quarter-hour MEAN target into what the site may
	// still average over the REST of this quarter - the same projection the
	// battery's peak guard uses, so the two instruments defend one number.
	allowed, ok := a.peak.AllowedImport(now, *target)
	if !ok {
		rt.budget.ClearPlanLimit()
		return
	}
	rt.budget.ObservePlanLimit(now, allowed)
}

// ocppAllocatable is what is left to hand out.
func ocppAllocatable(v lastmgmt.BudgetVerdict, reservedKw float64) float64 {
	if kw := v.Kw - reservedKw; kw > 0 {
		return kw
	}
	return 0
}

// ocppCommissionRetry is the backoff of one station's failed set-up: which
// set-up failed, how often in a row, and when the next attempt may run.
type ocppCommissionRetry struct {
	fp    string
	fails int
	next  time.Time
}

// ocppCommissionBackoff is the wait after the n-th failure in a row.
func ocppCommissionBackoff(fails int) time.Duration {
	d := ocppCommissionRetryMin
	for i := 1; i < fails && d < ocppCommissionRetryMax; i++ {
		d *= 2
	}
	return min(d, ocppCommissionRetryMax)
}

// ocppCommission installs the two permanent profiles when the station is new,
// rebooted, or the site's numbers moved.
func (a *Agent) ocppCommission(ctx context.Context, c csms.ChargerState, planableKw float64, safe lastmgmt.SafeDefault, now time.Time) {
	rt := a.ocpp
	if !safe.Computable {
		return // nothing honest to install yet; the snapshot carries the reason
	}
	maxKw := ocppStationCeilingKw(c, planableKw)
	// The fingerprint includes the BOOT generation, so a station that rebooted
	// and may have lost its profiles is set up again. The connection is
	// deliberately not in it (W-07): a station that only lost its socket kept
	// its profiles, and setting it up again would cap its car at 0 W first.
	fp := fmt.Sprintf("%d|%s|%.3f|%.3f", c.BootedAt.UnixNano(), rt.srv.ControlPolicy().SafetyKey(), maxKw, safe.PerConnectorKw)
	rt.mu.Lock()
	same := rt.commissioned[c.ID] == fp && c.ProfilesInForce()
	retry := rt.commissionRetry[c.ID]
	rt.mu.Unlock()
	if same {
		return
	}
	if retry.fp != fp {
		retry = ocppCommissionRetry{fp: fp}
	} else if now.Before(retry.next) {
		return
	}

	cctx, cancel := context.WithTimeout(ctx, ocppCommissionTimeout)
	defer cancel()
	if err := rt.srv.Commission(cctx, c.ID, maxKw, safe.PerConnectorKw, csms.DefaultMeterInterval); err != nil {
		retry.fails++
		retry.next = now.Add(ocppCommissionBackoff(retry.fails))
		rt.mu.Lock()
		rt.commissionRetry[c.ID] = retry
		rt.mu.Unlock()
		rt.logThrottled("commission:"+c.ID, now, func() {
			slog.Warn("Ladesäule konnte nicht eingerichtet werden", "charge_point_id", c.ID, "err", err,
				"fails", retry.fails, "retry_in", ocppCommissionBackoff(retry.fails).String())
		})
		return
	}
	rt.mu.Lock()
	rt.commissioned[c.ID] = fp
	delete(rt.commissionRetry, c.ID)
	rt.mu.Unlock()
}

// ocppStationCeilingKw is the station's TxDefault maximum: its declared rating
// across all its connectors, never above the planable connection budget; the
// budget alone without a rating. Shared with consumerOnKw, so a plan's „an"
// means exactly what the station was set up with.
func ocppStationCeilingKw(c csms.ChargerState, planableKw float64) float64 {
	maxKw := planableKw
	if c.RatedKw > 0 {
		n := len(c.Connectors)
		if c.Connectors2Declared() > n {
			n = c.Connectors2Declared()
		}
		if n < 1 {
			n = 1
		}
		if r := c.RatedKw * float64(n); r < maxKw || maxKw <= 0 {
			maxKw = r
		}
	}
	return maxKw
}

// ocppFloorKw is the physical floor of one plug (W-11, Audit
// vp-ocpp-haushalt-audit): 6 A on every phase the operator wired
// (`ocppcontrol.Electrical`), at its declared voltage. Without a wiring entry
// the plug counts as THREE-phase - the household 11/22 kW wallbox - unless its
// rating lies below the three-phase floor, which only a single-phase station
// can have.
//
// ⚠ Three-phase is the conservative guess for „Nur Sonne": a single-phase
// station read as three-phase waits for 4,1 kW of sun instead of 1,4 kW (sun
// lost), the other way round it would be handed limits under 6 A and fill the
// gap from the grid (the promise broken). The wiring entry ends the guess.
func ocppFloorKw(control ocppcontrol.Policy, c csms.ChargerState, connector int) float64 {
	phases, volts := 3, lastmgmt.FloorVoltageV
	if e, ok := control.Wiring(c.ID, connector); ok && len(e.Phases) > 0 {
		phases = len(e.Phases)
		if e.VoltageV > 0 {
			volts = e.VoltageV
		}
	} else if c.RatedKw > 0 && c.RatedKw+1e-9 < lastmgmt.ChargeFloorKw(3, volts) {
		phases = 1
	}
	return lastmgmt.ChargeFloorKw(phases, volts)
}

// ocppApply hands the live allocation to the server on every pass.
//
// ⚠ The tick passes carry csms.WithRefresh and so write even an unchanged
// profile: that write is what keeps the dead man's switch armed. Other passes
// (MeterValues, status) write only a changed profile or one that ran short
// (csms.ApplyLimitPhases). The pacing of the VALUE itself happens one layer up
// (lastmgmt.Pacing).
func (a *Agent) ocppApply(ctx context.Context, plan lastmgmt.Plan, byKey map[string]ocppClaim, banded map[string]bool, now time.Time) {
	rt := a.ocpp
	seen := map[string]int{}
	for _, alloc := range plan.Allocations {
		claim, ok := byKey[alloc.Key]
		if !ok {
			continue
		}
		seen[alloc.Key] = claim.connectorID
		phases := rt.ocppPhasesFor(alloc, banded)
		cctx, cancel := context.WithTimeout(ctx, ocppCallTimeout)
		err := rt.srv.ApplyLimitPhases(cctx, claim.chargerID, claim.connectorID, claim.transactionID, alloc.Kw, phases)
		cancel()
		if err == nil {
			rt.ocppPhaseSwitched(alloc.Key, phases, now)
		}
		if err != nil {
			rt.logThrottled("apply:"+alloc.Key, now, func() {
				slog.Warn("Ladegrenze konnte nicht gesetzt werden",
					"charge_point_id", claim.chargerID, "connector", claim.connectorID,
					"kw", alloc.Kw, "err", err)
			})
		}
	}

	// A session that ended keeps no profile behind: clearing costs one message
	// and stops the next vehicle inheriting the previous one's limit.
	rt.mu.Lock()
	gone := map[string]int{}
	for key, connector := range rt.active {
		if _, still := seen[key]; !still {
			gone[key] = connector
		}
	}
	rt.active = seen
	rt.mu.Unlock()
	for key, connector := range gone {
		rt.ocppForgetPhases(key)
		chargerID := key
		if i := strings.LastIndex(key, "#"); i > 0 {
			chargerID = key[:i]
		}
		cctx, cancel := context.WithTimeout(ctx, ocppCallTimeout)
		if err := rt.srv.ClearLimit(cctx, chargerID, connector); err != nil {
			slog.Debug("Ladegrenze einer beendeten Sitzung konnte nicht entfernt werden",
				"charge_point_id", chargerID, "connector", connector, "err", err)
		}
		cancel()
	}
}

// ocppReadback asks each active connector, on a slower cadence, what it will
// actually do - the D3 evidence rung between "we commanded it" and "we
// measured it".
func (a *Agent) ocppReadback(ctx context.Context, snap csms.Snapshot, now time.Time) {
	rt := a.ocpp
	test := rt.srv.ControlPolicy().Test
	for _, c := range snap.Chargers {
		if !c.Connected {
			continue
		}
		for _, con := range c.ActiveConnectors() {
			key := c.ID + "#" + fmt.Sprint(con.ID)
			rt.mu.Lock()
			last := rt.lastReadback[key]
			due := now.Sub(last) >= ocppReadbackInterval
			if test != nil && test.ChargePointID == c.ID && test.ConnectorID == con.ID && !now.Before(test.RequestedAt) && now.Before(test.RequestedAt.Add(180*time.Second)) {
				due = true
			}
			if due {
				rt.lastReadback[key] = now
			}
			rt.mu.Unlock()
			if !due {
				continue
			}
			cctx, cancel := context.WithTimeout(ctx, ocppCallTimeout)
			_, _, err := rt.srv.ReadBack(cctx, c.ID, con.ID)
			cancel()
			if err != nil {
				rt.logThrottled("readback:"+key, now, func() {
					slog.Debug("Rückfrage nach dem Ladeplan fehlgeschlagen",
						"charge_point_id", c.ID, "connector", con.ID, "err", err)
				})
			}
		}
	}
}

// ocppObserve feeds the dynamic budget from the ONE telemetry choke point
// (agent.onLocalTelemetry), with the SAME gated composite `power_kw` every
// other guard on this box reads — so the charge-point budget and the export
// watchdog can never disagree about what the connection point is doing.
//
// ⚠ The two halves of the control law are paired HERE, at telemetry cadence,
// not at decision time: the grid sample already CONTAINS the charge points'
// draw, so it has to be paired with the charging power of the same moment. Ask
// again 20 s later and a ramping vehicle would make the rest of the site look
// smaller than it is.
//
// It costs nothing on a box without charge points: a.ocpp is nil then.
func (a *Agent) ocppObserve(ts time.Time, measurements map[string]float64, battKw *float64) {
	rt := a.ocpp
	if rt == nil {
		return
	}
	// ⚠ Only a REPORTED §14a envelope is passed on. A `grid_limit_kw` of 0
	// means zero kilowatts (the documented guards.Reading footgun) — only an
	// ABSENT channel means unknown, and inventing one would cap a site the grid
	// operator never capped.
	if kw, ok := measurements["grid_limit_kw"]; ok {
		rt.budget.ObserveGridLimit(kw)
	}
	grid, ok := measurements["power_kw"]
	if !ok {
		return
	}
	// ⚠ P6: a WALLBOX that takes part in the Ladepark-Rahmen is a charge point
	// of this law too - its measured power sits inside `grid` exactly like a
	// station's, so it has to be added back or the budget would shrink by the
	// very power it just handed out (the oscillation this law exists to
	// prevent). Only a CLAIMING wallbox is added back: what we cannot cap must
	// stay building load, see ocpp_wallbox.go.
	wallboxKw := a.wallboxChargingKw(rt.currentSettings(), ts)
	// ⚠ The battery's MEASURED power is the third channel of the Stufe-4
	// surplus split (surplus.go): it is already inside `grid`, so handing it
	// to the cars means taking it back out. It goes in SIGNED: a DISCHARGE
	// must stay negative, or a battery feeding the cars reads as sunshine
	// (lastmgmt.Measurement.BatteryKw). A site whose flows never publish the
	// channel reports nothing and both priorities collapse into the measured
	// status quo.
	//
	// ⚠ It is handed in EXPLICITLY, never read out of `measurements`: the
	// battery channel is deliberately NOT a published measurement (see the
	// parse in onLocalTelemetry), so a map lookup would silently always miss
	// and the storage arbitration would be dead on every real box. Found by
	// the rig, not by a unit test - the tests fed the map by hand.
	m := ocppMeasurement(rt.srv.Snapshot(), ts, grid, wallboxKw, battKw)
	if rt.budget.ObserveM(ts, m) {
		rt.nudge()
	}
}

// ocppMeasurement pairs one grid reading with the charging power of the same
// moment - or says why it cannot.
//
// ⚠ While a charge point settles after it started or stopped on its own
// (csms.Connector.PowerSettled), no pair is formed at all: its samples trail
// the ramp, and one mispaired reading would govern both lanes for a minute.
// The sample is marked Settling, so the source lane holds its last surplus
// instead of going blind; the budget holds as for any short gap. A building
// load step in that window reaches the executor once the draw has settled -
// at most csms.DrawSettleTimeout later.
func ocppMeasurement(snap csms.Snapshot, ts time.Time, gridKw, wallboxKw float64, battKw *float64) lastmgmt.Measurement {
	charging, complete := snap.ChargingTotal(ts, ocppMeterMaxAge)
	settling := snap.DrawSettling(ts)
	m := lastmgmt.Measurement{GridKw: gridKw, ChargingKw: charging + wallboxKw,
		Complete: complete && !settling, Settling: settling}
	if battKw != nil {
		m.HaveBattery, m.BatteryKw, m.BatteryPowerKw = true, *battKw, battKw
	}
	return m
}

// watchLimits judges every charging plug against the limit it was given and
// hands the allocator the measured draw of one that does not keep it.
func (rt *ocppRuntime) watchLimits(now time.Time, snap csms.Snapshot, sessions []lastmgmt.Session, byKey map[string]ocppClaim) {
	for i := range sessions {
		claim, ok := byKey[sessions[i].Key]
		if !ok {
			continue
		}
		c, ok := snap.ChargerByID(claim.chargerID)
		if !ok {
			continue
		}
		for _, con := range c.Connectors {
			if con.ID != claim.connectorID {
				continue
			}
			ignored := rt.limits.Observe(sessions[i].Key, lastmgmt.LimitSample{
				BootedAt: c.BootedAt,
				LimitKw:  con.CommandedKw, LimitSince: con.CommandedChangedAt,
				PowerKw: con.PowerKw, MeteredAt: con.MeteredAt,
			})
			if ignored && con.PowerKw != nil && now.Sub(con.MeteredAt) <= ocppMeterMaxAge {
				kw := math.Max(0, *con.PowerKw)
				sessions[i].HeldKw = &kw
			}
		}
	}
}

// ocppClaim links an allocator key back to the station it belongs to.
type ocppClaim struct {
	chargerID     string
	connectorID   int
	transactionID int
	// tagRef is the PSEUDONYM of the card driving this session, "" when there
	// is none (no session, or a station that authorised without a tag). It
	// rides here because a claim is exactly "who holds this allocator slot",
	// and since P7 the answer has a second half: which CARD (Fahrzeug-Profile).
	tagRef string
}

// ocppSessions turns the CSMS snapshot into allocator input. budgetKw is the
// allocatable budget, used only as the honest ceiling for a station that
// declares no rating of its own.
func ocppSessions(snap csms.Snapshot, budgetKw float64, set lastmgmt.Settings) ([]lastmgmt.Session, map[string]ocppClaim) {
	var out []lastmgmt.Session
	byKey := map[string]ocppClaim{}
	budget := budgetKw
	for _, c := range snap.Chargers {
		if !c.Connected {
			// ⚠ A station we cannot reach gets no allocation - but it is NOT
			// treated as drawing nothing either: it is holding its own safe
			// default, which the budget already accounts for through the
			// emergency-default arithmetic. Handing its share to the others
			// would double-spend it.
			continue
		}
		for _, con := range c.ActiveConnectors() {
			key := c.ID + "#" + fmt.Sprint(con.ID)
			maxKw := c.RatedKw
			if maxKw <= 0 {
				// No declared rating: the budget itself is the only honest
				// ceiling. Inventing a nameplate would be a guess about
				// somebody's hardware.
				maxKw = budget
			}
			s := lastmgmt.Session{
				Key: key, Priority: c.Priority, MinKw: c.MinKw, MaxKw: maxKw,
				// P5: the station's OWN source lane. "" = follow the site.
				Source: lastmgmt.SurplusPolicy(c.Source),
				// P6: the customer's Rangliste. Rank 0 = unranked (and then
				// `Priority` decides as it always did); BeforeStorage comes
				// from the ONE derivation, shared with the battery cap.
				Rank: c.Rank,
				BeforeStorage: lastmgmt.BeforeStorage(
					c.Rank, set.StorageRank, set.StoragePriority),
				// „Sonne + Speicher" (release.go): only meaningful next to the
				// lane word nur_sonne, which csms already enforces.
				StorageRelease: c.StorageRelease,
			}
			if con.Session != nil {
				s.Since = con.Session.StartedAt
				byKey[key] = ocppClaim{c.ID, con.ID, con.Session.TransactionID, con.Session.TagRef}
			} else {
				byKey[key] = ocppClaim{c.ID, con.ID, 0, ""}
			}
			out = append(out, s)
		}
	}
	return out, byKey
}

// ocppUncontrolledConnectors counts plugs that may draw their safe default
// without receiving a live allocation: disconnected stations and connected
// sessions whose persisted transaction has not yet been reconciled.
func ocppUncontrolledConnectors(snap csms.Snapshot) int {
	total := 0
	for _, c := range snap.Chargers {
		if c.Connected {
			for _, con := range c.Connectors {
				if con.Session != nil && con.Session.Reconciling {
					total++
				}
			}
			continue
		}
		n := len(c.Connectors)
		if c.Connectors2Declared() > n {
			n = c.Connectors2Declared()
		}
		if n < 1 {
			// A station that has never reported a plug still has at least one.
			n = 1
		}
		total += n
	}
	return total
}

// effectiveMaxHouseLoad falls back to the statically reserved building load
// when no measured worst case was maintained: it is the only figure we have,
// and using 0 there would make the emergency default far too generous.
func effectiveMaxHouseLoad(set lastmgmt.Settings) float64 {
	if set.MaxHouseLoadKw > 0 {
		return set.MaxHouseLoadKw
	}
	return set.HouseReserveKw
}

// ocppControlAllowed reports whether the LIVE allocation may be written, and
// says why not when it may not.
func (a *Agent) ocppControlAllowed() (bool, string) {
	if !a.Cfg.ControlEnabled {
		return false, "Die Steuerung ist an dieser Box abgeschaltet (Not-Aus). Die Ladesäulen halten ihr hinterlegtes Sicherheitsprofil."
	}
	if a.ocpp != nil {
		if enabled := a.ocpp.srv.ControlPolicy().Enabled; enabled != nil {
			if !*enabled {
				return false, "Die OCPP-Steuerung wurde in der Einrichtung abgeschaltet."
			}
			return true, ""
		}
	}
	if !a.Cfg.ConsumerControlEnabled {
		return false, "Die Verbrauchersteuerung ist an dieser Box noch nicht freigegeben. Die Ladesäulen halten ihr hinterlegtes Sicherheitsprofil."
	}
	return true, ""
}

// --- settings access (the :8484 surface writes them) ---

func (rt *ocppRuntime) currentSettings() lastmgmt.Settings {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	return rt.settings
}

func (rt *ocppRuntime) previousPlan() *lastmgmt.Plan {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	return rt.plan
}

func (rt *ocppRuntime) setPlan(p *lastmgmt.Plan) {
	rt.mu.Lock()
	rt.plan = p
	rt.mu.Unlock()
}

// setPlanAuf stores the plan together with the sample it was decided on.
func (rt *ocppRuntime) setPlanAuf(p *lastmgmt.Plan, stichprobe time.Time) {
	rt.mu.Lock()
	rt.plan, rt.planStichprobe = p, stichprobe
	rt.mu.Unlock()
}

// planUndStichprobe is the current plan and the sample it was decided on.
func (rt *ocppRuntime) planUndStichprobe() (*lastmgmt.Plan, time.Time) {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	return rt.plan, rt.planStichprobe
}

// nudge asks the executor to re-decide out of band. Non-blocking: the channel
// coalesces, so a burst of measurements costs one extra pass.
func (rt *ocppRuntime) nudge() {
	select {
	case rt.wake <- struct{}{}:
	default:
	}
}

// logThrottled runs fn at most once per ocppLogInterval per key. A station
// unreachable for an hour must not write 180 identical lines.
func (rt *ocppRuntime) logThrottled(key string, now time.Time, fn func()) {
	rt.mu.Lock()
	last := rt.lastErrLog[key]
	if now.Sub(last) < ocppLogInterval {
		rt.mu.Unlock()
		return
	}
	rt.lastErrLog[key] = now
	rt.mu.Unlock()
	fn()
}

// --- the state snapshot the :8484 surface renders ---

func (a *Agent) publishOcppState() {
	info := a.ocppInfo()
	a.State.Update(func(s *state.Snapshot) { s.Ocpp = info })
}

func (a *Agent) ocppInfo() *state.OcppInfo {
	rt := a.ocpp
	if rt == nil {
		return nil
	}
	snap := rt.srv.Snapshot()
	set := rt.currentSettings()
	plan := rt.previousPlan()
	allowed, note := a.ocppControlAllowed()
	safe := lastmgmt.DeriveSafeDefault(set.GridLimitKw, effectiveMaxHouseLoad(set), a.safeConnectors(snap))
	now := time.Now().UTC()
	verdict, reserved := a.ocppBudget(now, set, snap, safe)
	// The SAME derivation the executor ran above (ocppSurplus): the heartbeat
	// must report the lane the stations were given, not the site default.
	surplus := a.ocppSurplus(now, set, snap)
	boosted := map[string]bool{}
	paused := map[string]bool{}
	fullKeys, pausedKeys := rt.boostKeys(now)
	for _, k := range fullKeys {
		boosted[k] = true
	}
	for _, k := range pausedKeys {
		paused[k] = true
	}

	controlStatus, _ := json.Marshal(rt.srv.ControlStatus(allowed, now))
	info := &state.OcppInfo{
		ControlStatus: controlStatus,
		Enabled:       snap.Enabled, Listening: snap.Listening, Error: snap.Error,
		Endpoint: rt.srv.Endpoint(a.ocppHost()),
		Port:     snap.Port, URLPath: snap.URLPath,
		ControlEnabled: allowed, ControlNote: note,
		GridLimitKw: set.GridLimitKw, HouseReserveKw: set.HouseReserveKw,
		MarginPct: set.MarginPct, MinPowerKw: set.MinPowerKw,
		BudgetKw:       verdict.Kw,
		ReservedKw:     reserved,
		MaxHouseLoadKw: effectiveMaxHouseLoad(set),
		ConnectorCount: snap.ConnectorCount(),
		SafeDefaultKw:  safe.PerConnectorKw, SafeDefaultNote: safe.Reason,
		SafeDefaultHolds: safe.Holds, SafeWorstCaseKw: safe.WorstCaseKw,
		StaticBudget:   set.StaticBudget,
		BudgetMode:     string(verdict.Mode),
		BudgetNote:     verdict.Reason,
		BudgetBlind:    verdict.Blind,
		EffLimitKw:     verdict.LimitKw,
		Grid14aKw:      verdict.Section14aKw,
		Grid14aBinds:   verdict.Section14aBinds,
		PlanLimitKw:    verdict.PlanLimitKw,
		PlanLimitBinds: verdict.PlanLimitBinds,
		SiteLoadKw:     verdict.SiteLoadKw,
		SiteGridKw:     verdict.GridKw,

		SurplusPolicy:    string(set.SurplusPolicy),
		StoragePriority:  string(set.StoragePriority),
		SurplusActive:    surplus.Active,
		SurplusMode:      string(surplus.Mode),
		SurplusNote:      surplus.Reason,
		SurplusBlind:     surplus.Blind,
		SurplusTotalKw:   surplus.TotalKw,
		SurplusBatteryKw: surplus.BatteryKw,

		Chargers: []state.OcppCharger{},
	}
	if surplus.Active {
		kw := surplus.Kw
		info.SurplusKw = &kw
	}
	if verdict.MeasurementAge > 0 {
		info.MeasurementAgeS = int(verdict.MeasurementAge / time.Second)
	}
	if plan != nil {
		info.AllocatedKw = plan.AllocatedKw
		info.SourceAllocatedKw = plan.SourceAllocatedKw
		info.StorageReleaseUsedKw = plan.StorageReleaseUsedKw
	}
	// „Sonne + Speicher": the LAST executor verdict, never a fresh one.
	if rv, at := rt.release.Last(); !at.IsZero() {
		info.StorageReleaseActive = rv.Active
		if rv.Active {
			kw := rv.Kw
			info.StorageReleaseKw = &kw
		}
		info.StorageReleaseFloorPct = rv.FloorPct
		info.StorageReleaseSocPct = rv.SocPct
		info.StorageReleaseMode = string(rv.Mode)
		info.StorageReleaseNote = rv.Reason
	}

	var measured float64
	haveMeasured := false
	for _, c := range snap.Chargers {
		oc := state.OcppCharger{
			ID: c.ID, Label: c.Label, Priority: c.Priority, Connected: c.Connected,
			Vendor: c.Vendor, Model: c.Model, Firmware: c.Firmware, Serial: c.Serial,
			Ready: c.ProfilesInForce(), Note: c.CommissionError, NoteCode: c.CommissionCode,
			// Der AUFGELÖSTE Wert (abwesend = hinter dem Haus): die Karte und
			// der Herzschlag sollen nicht beide dieselbe Vorgabe-Regel führen.
			Connection: c.ConnectionOrHaus(),
		}
		// Konzept k1 Regel 4: die Bahn, die die Box für diese Säule FÄHRT -
		// aufgelöst wie die Entscheidung (eigene Wahl, sonst die der Anlage,
		// ein unbekanntes Wort als „schnell"; lastmgmt.sessionPolicy).
		lane := lastmgmt.NormalizePolicy(lastmgmt.SurplusPolicy(c.SourceOrSite(string(set.SurplusPolicy))))
		oc.Source = string(lane)
		if lane == lastmgmt.PolicySolarFirst {
			oc.MinKw = c.MinKw
		}
		oc.StorageRelease = lane == lastmgmt.PolicySolarOnly && c.StorageRelease
		if !c.LastSeen.IsZero() {
			oc.LastSeenMs = c.LastSeen.UnixMilli()
		}
		if oc.Note == "" && !oc.Ready && !c.Connected {
			oc.Note = "Diese Ladesäule hat sich noch nicht gemeldet."
		}
		if oc.Note != "" && oc.NoteCode == "" {
			oc.NoteCode = csms.NoteNeverReported
		}
		for _, con := range c.Connectors {
			ocn := state.OcppConnector{
				ID: con.ID, Status: con.Status,
				Charging:      con.Session != nil && !con.Session.Reconciling && (con.Status == "" || csms.ChargingStatus(con.Status)),
				PowerKw:       con.PowerKw,
				EnergyKwh:     freshOcppValue(con.EnergyKwh, con.EnergyMeasuredAt, now),
				SocPct:        freshOcppValue(con.SocPct, con.SocMeasuredAt, now),
				CommandStatus: con.CommandStatus,
				Readback:      con.Readback,
				ReadbackNote:  con.ReadbackNote,
			}
			if !con.MeteredAt.IsZero() {
				ocn.MeteredAtMs = con.MeteredAt.UnixMilli()
			}
			if con.Session != nil {
				ocn.SessionSince = con.Session.StartedAt.UnixMilli()
				// P7: WHICH card is charging. The pseudonym is carried, never
				// the plaintext - the session minted it once at
				// StartTransaction (`csms.Server.tagRefOf`).
				ocn.TagRef = con.Session.TagRef
				// Cockpit Phase 1 / E2: the session's OWN delivered energy.
				// The station reports a CUMULATIVE register, so the balance is
				// register minus the reading at StartTransaction - derivable
				// here and nowhere else without a second data source (the
				// cloud had to join the Slice-10 journal for it). Absent
				// register = absent balance, never a fabricated 0.
				if ocn.EnergyKwh != nil {
					kwh := *ocn.EnergyKwh - float64(con.Session.MeterStartWh)/1000
					// A negative balance is a register that moved backwards
					// (a reset, a swapped meter): we do not know what was
					// delivered, so we say nothing instead of a wrong number.
					if kwh >= 0 {
						ocn.SessionKwh = &kwh
					}
				}
			}
			if con.PowerKw != nil {
				measured += *con.PowerKw
				haveMeasured = true
			}
			ocn.Boost = boosted[c.ID+"#"+fmt.Sprint(con.ID)]
			// ⚠ Der Handeingriff „Laden pausieren" steht NEBEN dem Boost, nie
			// in ihm: die zwei sagen Gegenteiliges, und eine Fläche, die nur
			// „ein Eingriff läuft" wüsste, schriebe „lädt voll" über eine
			// Ladung, die gerade gestoppt wurde (P3b).
			ocn.HandPaused = paused[c.ID+"#"+fmt.Sprint(con.ID)]
			ocn.Phases, ocn.PhaseNote = rt.ocppPhaseView(c.ID, con.ID)
			ocn.LimitIgnored = allowed && rt.limits.Ignored(c.ID+"#"+fmt.Sprint(con.ID))
			if plan != nil {
				if alloc, ok := plan.Get(c.ID + "#" + fmt.Sprint(con.ID)); ok {
					kw := alloc.Kw
					ocn.AllocatedKw = &kw
					ocn.Reason = alloc.Reason
					// TextFor names the customer's own priority where the
					// sentence is ABOUT that priority - a waiting vehicle
					// whose owner cannot see WHICH setting holds it is a riddle.
					// ⚠ The station's OWN lane (P5): a plug on „Nur Sonnenstrom" at a
					// site defaulting to „Schnell laden" must not read „(Ihre
					// Priorität: Schnell laden)".
					// W-11: AllocationText names what a vehicle the sun cannot
					// start needs („braucht 4,1 kW").
					ocn.ReasonText = lastmgmt.AllocationText(alloc,
						lastmgmt.NormalizePolicy(lastmgmt.SurplusPolicy(c.SourceOrSite(string(set.SurplusPolicy)))))
					if alloc.Reason == lastmgmt.ReasonNoSurplus {
						ocn.NeedKw = alloc.StartKw
					}
					ocn.Boost = alloc.Boost
					if !alloc.NextTurnAt.IsZero() {
						ocn.NextTurnMs = alloc.NextTurnAt.UnixMilli()
					}
				}
			}
			// A car is plugged in but the box knows no transaction: name it,
			// instead of leaving a bare SuspendedEVSE that every surface reads
			// as „wartet" (lastmgmt.ReasonNoSession). Not while a start is
			// waiting for the station's set-up - that one is about to begin.
			if ocpConnectorWithoutSession(con) && !rt.srv.StartPending(c.ID, con.ID) {
				ocn.Reason = lastmgmt.ReasonNoSession
				ocn.ReasonText = lastmgmt.Text(lastmgmt.ReasonNoSession)
			}
			// Reporting only: a plug that waits for sun from the moment of
			// plug-in. It changes no allocation and no limit sent.
			if need, ok := ocppPreparingNeed(c, con, lane, allowed, surplus, set, rt.srv.ControlPolicy()); ok && ocn.Reason == "" && !ocn.Boost && !ocn.HandPaused {
				ocn.Reason = lastmgmt.ReasonNoSurplus
				ocn.NeedKw = need
				sun := 0.0
				if surplus.Active {
					sun = surplus.Kw
				}
				text := lastmgmt.Allocation{Reason: lastmgmt.ReasonNoSurplus}
				if sun > 1e-9 {
					text.NeedKw = need
				}
				ocn.ReasonText = lastmgmt.AllocationText(text, lane)
			}
			oc.Connectors = append(oc.Connectors, ocn)
		}
		sort.Slice(oc.Connectors, func(i, j int) bool { return oc.Connectors[i].ID < oc.Connectors[j].ID })
		info.Chargers = append(info.Chargers, oc)
	}
	sort.Slice(info.Chargers, func(i, j int) bool { return info.Chargers[i].ID < info.Chargers[j].ID })
	if haveMeasured {
		info.MeasuredKw = &measured
	}
	return info
}

// ocppPreparingNeed is the start threshold of a plug that is plugged in
// (Preparing, no transaction yet) on a station whose own lane is „Nur
// Sonnenstrom", while the sun does not reach it. ok=false = say nothing:
// another lane, a station the box does not steer, an unreachable station, or
// sun that already suffices (the start is then a moment away).
//
// ⚠ The bridge's own caps (plan, rule) are not part of the plug's minimum
// here: no session exists yet, so none of them can have been formed.
func ocppPreparingNeed(c csms.ChargerState, con csms.Connector, lane lastmgmt.SurplusPolicy, controlAllowed bool,
	surplus lastmgmt.SurplusVerdict, set lastmgmt.Settings, control ocppcontrol.Policy) (float64, bool) {
	if con.Session != nil || con.Status != csms.StatusPreparing || !c.Connected || !controlAllowed || lane != lastmgmt.PolicySolarOnly {
		return 0, false
	}
	maxKw := c.RatedKw
	need := lastmgmt.StartKw(lastmgmt.Session{MinKw: c.MinKw, MaxKw: maxKw, FloorKw: ocppFloorKw(control, c, con.ID)}, set)
	if need <= 0 || (surplus.Active && surplus.Kw+1e-9 >= need) {
		return 0, false
	}
	return math.Round(need*1000) / 1000, true
}

// ocpConnectorWithoutSession: the station says a car is plugged in and a
// charge should run (Charging, SuspendedEV, SuspendedEVSE), but the box holds
// no transaction for that connector.
func ocpConnectorWithoutSession(con csms.Connector) bool {
	return con.Session == nil && csms.ChargingStatus(con.Status)
}

// ocppHost is the host an operator types into a station. The box does not
// know its own LAN name, so this is a PLACEHOLDER the surface replaces with
// the address the browser reached it on - inventing a hostname here would put
// a wrong string on a copy field.
func (a *Agent) ocppHost() string { return "" }

// --- web.OcppController: the :8484 "Ladepunkte" surface ---
//
// READ + SETUP only. There is deliberately no method here that commands a
// charging limit: limits come from the load management alone, so the surface
// can never become a second, unarbitrated writer to a customer's charge point.

// OcppView is everything the page renders (nil = the feature is off).
func (a *Agent) OcppView() *state.OcppInfo { return a.ocppInfo() }

// OcppChargers is the persisted allowlist.
func (a *Agent) OcppChargers() []csms.Charger {
	if a.ocpp == nil {
		return []csms.Charger{}
	}
	return a.ocpp.srv.List()
}

// OcppSettings is the site's load-management configuration.
func (a *Agent) OcppSettings() lastmgmt.Settings {
	if a.ocpp == nil {
		return lastmgmt.Settings{}.WithDefaults()
	}
	return a.ocpp.currentSettings()
}

// OcppAddCharger registers a ChargePointId so a station carrying it is
// admitted (the "Säule anbinden" step).
func (a *Agent) OcppAddCharger(req csms.AddRequest) (csms.Charger, error) {
	if a.ocpp == nil {
		return csms.Charger{}, csms.ErrDisabled
	}
	c, err := a.ocpp.srv.Add(req)
	if err == nil {
		a.publishOcppState()
	}
	return c, err
}

// OcppUpdateCharger edits the operator-editable fields (PATCH semantics).
func (a *Agent) OcppUpdateCharger(id string, req csms.UpdateRequest) (csms.Charger, error) {
	if a.ocpp == nil {
		return csms.Charger{}, csms.ErrDisabled
	}
	c, err := a.ocpp.srv.Update(id, req)
	if err == nil {
		a.ocppForget(id)
		a.publishOcppState()
	}
	return c, err
}

// OcppRemoveCharger revokes a station: it is dropped from the allowlist and
// disconnected, and a reconnect is refused.
func (a *Agent) OcppRemoveCharger(id string) error {
	if a.ocpp == nil {
		return csms.ErrDisabled
	}
	err := a.ocpp.srv.Remove(id)
	if err == nil {
		a.ocppForget(id)
		a.publishOcppState()
	}
	return err
}

// OcppSaveSettings stores the site's load-management configuration.
//
// ⚠ It FORGETS every commissioning fingerprint: the site limits feed the two
// permanent profiles, so a changed connection limit must be re-deposited at
// every station rather than waiting for the next reconnect. A safety default
// nobody refreshed is a stale promise.
func (a *Agent) OcppSaveSettings(req lastmgmt.SettingsRequest) (lastmgmt.Settings, error) {
	if a.ocpp == nil {
		return lastmgmt.Settings{}, csms.ErrDisabled
	}
	rt := a.ocpp
	rt.mu.Lock()
	next, err := rt.settings.Apply(req)
	if err != nil {
		rt.mu.Unlock()
		return lastmgmt.Settings{}, err
	}
	rt.settings = next
	rt.commissioned = map[string]string{}
	rt.commissionRetry = map[string]ocppCommissionRetry{}
	rt.mu.Unlock()

	if err := rt.store.Save(next); err != nil {
		return lastmgmt.Settings{}, err
	}
	a.publishOcppState()
	return next, nil
}

// ocppForget drops a station's commissioning fingerprint so the next pass
// sets it up again with the current numbers.
func (a *Agent) ocppForget(id string) {
	rt := a.ocpp
	rt.mu.Lock()
	delete(rt.commissioned, id)
	delete(rt.commissionRetry, id)
	rt.mu.Unlock()
}

// Legacy heartbeat consumers have only a power timestamp. Do not let that
// clock make an older energy/SoC value look like a fresh measurement.
func freshOcppValue(value *float64, sampled, now time.Time) *float64 {
	if sampled.IsZero() || sampled.After(now) || now.Sub(sampled) > ocppMeterMaxAge {
		return nil
	}
	return value
}
