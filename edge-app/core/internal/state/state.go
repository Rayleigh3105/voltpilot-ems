// Package state is the shared runtime state the local web app renders.
// Every subsystem reports into it; readers get a consistent snapshot.
package state

import (
	"encoding/json"
	"sync"
	"time"
)

// Mode is the current control mode (what drives the battery setpoint).
type Mode string

const (
	ModeSchedule    Mode = "fahrplan"        // fresh cloud plan, active slot
	ModeSelfConsume Mode = "eigenverbrauch"  // self-consumption fallback
	ModeNoReading   Mode = "keine_messwerte" // no inverter reading -> no setpoint
	ModeDesired     Mode = "wunsch"          // a v2 desired (flow/override) holds the battery entity
	ModeCalibration Mode = "kalibrierung"    // a First-Light calibration test is driving the battery
)

// Snapshot is one consistent view of the agent for the UI / health endpoint.
type Snapshot struct {
	Ref          string `json:"ref"`
	PairingState string `json:"pairing_state"` // enroll.State + "verbunden" once cloud-linked
	DeviceID     string `json:"device_id,omitempty"`
	SiteID       string `json:"site_id,omitempty"`
	TenantID     string `json:"tenant_id,omitempty"`
	MqttHost     string `json:"mqtt_host,omitempty"`

	CloudConnected bool `json:"cloud_connected"`
	// PortalAnsweredAt is the last time the portal answered an enrollment
	// request (enroll.Enroller.OnAnswer) - how a box without a certificate
	// (waiting for its assignment) shows that it reaches the cloud.
	PortalAnsweredAt time.Time `json:"portal_answered_at,omitzero"`
	LastTelemetry    time.Time `json:"last_telemetry,omitzero"`
	LastCloudPub     time.Time `json:"last_cloud_publish,omitzero"`
	BufferPending    int       `json:"buffer_pending"`
	// BufferDataLoss is true while a long outage is discarding the oldest
	// buffered telemetry (retention horizon overrun) - the UI warns the customer
	// instead of the pending count silently plateauing.
	BufferDataLoss bool `json:"buffer_data_loss"`
	// BufferPaused is true while the device is in the geraet_entfernt state
	// (removed/unclaimed in the cloud): the store-and-forward buffer is NOT
	// grown - there is no claimed identity to deliver it to - and the UI says so
	// honestly instead of silently piling up data that can never be sent. The
	// local dashboard/history keeps running; buffering resumes on re-claim.
	BufferPaused bool `json:"buffer_paused"`

	Mode         Mode      `json:"mode"`
	SetpointKw   float64   `json:"setpoint_kw"`
	SlotStart    time.Time `json:"slot_start,omitzero"`
	PlanReceived time.Time `json:"plan_received,omitzero"`
	PlanSlots    int       `json:"plan_slots"`

	// Peak guard (PS-3 "Spitzen-Wache") - the :8484 "Betrieb" card. All nil/
	// false while the site's peak-shaving module is off (the plan never carried
	// grid_import_limit_kw). PeakTargetKw/PeakReserveSocPct echo the LAST
	// plan-carried values (they survive a stale plan - the guard keeps defending
	// the last known target on a dead cloud link); PeakGuardActive is true only
	// while the guard can actually regulate (target known AND a fresh grid
	// measurement feeds the quarter tracker); PeakQuarterMeanKw is the running
	// wall-clock quarter hour's mean grid import so far.
	PeakTargetKw         *float64 `json:"peak_target_kw,omitempty"`
	PeakReserveSocPct    *float64 `json:"peak_reserve_soc_pct,omitempty"`
	EffectiveFloorSocPct *float64 `json:"effective_floor_soc_pct,omitempty"`
	PeakGuardActive      bool     `json:"peak_guard_active"`
	// Hochlast is the running or next import window and whether it is held;
	// nil = the plan carries none.
	Hochlast          *HochlastInfo `json:"hochlast,omitempty"`
	PeakQuarterMeanKw *float64      `json:"peak_quarter_mean_kw,omitempty"`

	// Trim is the price-aware in-slot limitation (2026-07-30), non-nil ONLY while
	// it is actually lowering the commanded charge. It exists so the card can name
	// a DELIBERATE limitation: without it the customer would see a confirmed
	// setpoint far below the Fahrplan and no reason for it.
	Trim *TrimInfo `json:"trim,omitempty"`

	// ChargeHold is the NS-3 B hold (2026-10-16), non-nil ONLY while the slot's
	// planned charge is held against a surplus consumer (guards.ChargeHolder).
	// It names why the charge stands although the measured house load would
	// leave no surplus for it - the consumer is the one that steps down.
	ChargeHold *ChargeHoldInfo `json:"charge_hold,omitempty"`

	// NetzladenSperre is the last stage before the device write on a plant
	// whose grid charging is not allowed (EN-1 A, 2026-11-02), non-nil ONLY
	// while it is actually lowering the commanded charge: it names why the
	// battery charges less than the Fahrplan and the corrections asked for.
	NetzladenSperre *NetzladenSperreInfo `json:"netzladen_sperre,omitempty"`

	// Follow is the in-slot load following (2026-07-30), non-nil ONLY while it is
	// actually deepening the commanded discharge. Same reason as Trim: without it
	// the customer would see a confirmed setpoint far BELOW the Fahrplan value
	// (more discharge) and no reason for it. The two are mutually exclusive by
	// construction - one acts on charge, the other on discharge.
	Follow *FollowInfo `json:"follow,omitempty"`

	// DeficitHold (2026-10-10, additive, box-local) is non-nil ONLY while the
	// box is making a measured deficit WAIT: an authority to cover it stands,
	// but the discharge is raised only once the deficit has stood for the hold
	// time - in every slot kind since 2026-10-13. See DeficitHoldInfo.
	DeficitHold *DeficitHoldInfo `json:"deficit_hold,omitempty"`

	// Absorb is the in-slot surplus absorption (2026-08-02), non-nil ONLY while
	// it is actually RAISING the commanded charge to the measured PV surplus.
	// Same reason as Trim and Follow: without it the customer would see a
	// confirmed setpoint far ABOVE the Fahrplan value and no reason for it. It is
	// disjoint from both by construction - it only ever raises a NON-NEGATIVE
	// command, and only up to the surplus.
	Absorb *AbsorbInfo `json:"absorb,omitempty"`

	// Native is the native self-regulation (Selbstregel-Modus): in a covering
	// slot the SETPOINT itself was handed back to the inverter, which now decides
	// how many watts to pull from the battery. Non-nil ONLY while the intent
	// stands (pending or proven) - a plain covering slot on the 10-second
	// follower has no block at all. It carries the German sentence written once
	// in guards.NativeMode and the honest distinction between "wanted" and
	// "proven by the device", because "we stopped writing" and "we died" must
	// never look the same on a surface.
	Native *NativeInfo `json:"native,omitempty"`
	// NativeWithheld (K4b, additive) names why a slot that opens a window is
	// NOT regulated by the device right now - see NativeWithheldInfo.
	NativeWithheld *NativeWithheldInfo `json:"native_withheld,omitempty"`
	// Leader (K6, additive, box-local) says whether the selection is the
	// connection point's Führungsgerät and may regulate itself - see LeaderInfo.
	Leader *LeaderInfo `json:"leader,omitempty"`
	// GridTarget is the grid-side throttling slot (netzseitiger Drossel-Slot,
	// concept vp-deye-netzseitig-drossel-k2 P3): in a slot the plan curtails,
	// the hybrid inverter regulates the CONNECTION POINT itself and throttles
	// its own PV. Non-nil ONLY while the intent stands (pending or proven).
	GridTarget *GridTargetInfo `json:"grid_target,omitempty"`
	// GridTargetWithheld names why a curtailing slot is NOT regulated grid side
	// although this device carries the lever - a refusal or a take-back (latched
	// until the slot ends). nil in every other slot.
	GridTargetWithheld *GridTargetWithheldInfo `json:"grid_target_withheld,omitempty"`

	// ExportGuard is the live feed-in watchdog at the grid connection point
	// (dynamische Einspeisebegrenzung), non-nil whenever the site HAS a feed-in
	// limit configured - including while it is only watching, because a
	// compliance limit that is being observed is itself the news. It carries its
	// own German sentence (written once in guards.ExportLimiter and rendered
	// verbatim here and in the cloud heartbeat) plus the honest statement of
	// whether it can actually reach a device.
	ExportGuard *ExportGuardInfo `json:"export_guard,omitempty"`
	// CurtailTrack is the live curtailment tracker (Fix D, 2026-08-29): present
	// only while the plan actually curtails the active slot.
	CurtailTrack *CurtailTrackInfo `json:"curtail_track,omitempty"`

	// DeviceExportLimit is the feed-in limit the INVERTER ITSELF holds - a
	// foreign truth inside the customer's device that we READ (never write) from
	// its own register, at most once a day („Grenzen & Wächter" Stufe 0). nil =
	// not read: an older poll, a family whose register map has no trustworthy
	// feed-in cap, or simply not read yet. Never a fabricated 0, and never "the
	// device has no limit".
	DeviceExportLimit *DeviceExportLimitInfo `json:"device_export_limit,omitempty"`

	InverterLink     string    `json:"inverter_link"` // "up" | "down" | "" (unknown)
	InverterLinkSeen time.Time `json:"inverter_link_seen,omitzero"`

	// Inverter is the customer's inverter selection (brand/type/transport),
	// nil until one is chosen in the local web app.
	Inverter *InverterInfo `json:"inverter,omitempty"`

	// ControlEnabled is the global inverter-control kill-switch (VP_CONTROL_ENABLED,
	// default false). ControlCertified reflects whether the selected model's
	// register-map family is on the bench-certification allowlist. Together they
	// gate whether ANY setpoint is written to the inverter.
	ControlEnabled   bool `json:"control_enabled"`
	ControlCertified bool `json:"control_certified"`
	// ControlCertSource names WHICH source granted it: "env" (the fleet-wide
	// allowlist), "device" (this box's First-Light grant) or "platform" (the
	// cloud model register). Empty = not certified. Reported only.
	ControlCertSource string `json:"control_cert_source,omitempty"`
	// PlatformCert is what the PLATFORM register says about the selected model
	// (the cloud document on .../v2/control-certification). nil = no usable
	// document, which reads "unbekannt" and NEVER "nicht zertifiziert" - an
	// older cloud, a cleared retained slot and a genuinely uncertified model are
	// three different statements. It only ever ADDS a certification source next
	// to the env allowlist and the local First-Light grant.
	PlatformCert *PlatformCertInfo `json:"platform_cert,omitempty"`
	// Control is the latest per-register control readback (commanded vs actual),
	// nil until the first readback arrives. Read-only proof for the :8484
	// "Steuerung & Bestätigung" card + the cloud status heartbeat.
	Control *ControlInfo `json:"control,omitempty"`

	// CurtailUnits is the latest per-unit PV-curtailment readback state of the
	// fronius_sunspec Erzeuger sources (Fahrplan "Abregeln" executed on the
	// Fronius units): commanded-vs-actual registers, the applied cap, and the
	// EFFECT verdict (possible override - Modbus is the LOWEST Fronius control
	// priority, so a confirmed register alone proves nothing). Empty until the
	// first curtailment readback arrives; read-only display + heartbeat proof.
	CurtailUnits []CurtailUnit `json:"curtail_units,omitempty"`

	// Ocpp is the OCPP charge-point picture (nil while VP_OCPP_ENABLED is off,
	// which is the default - the box then behaves as it did before the
	// feature existed).
	Ocpp *OcppInfo `json:"ocpp,omitempty"`

	// CarsFirstCapKw is the „Auto vor Speicher"-Klemme currently limiting the
	// battery's CHARGE (OCPP-Lastmanagement Stufe 4): the customer decided
	// their vehicles get the PV surplus first, so the storage may only take
	// what is left of it. nil = the cap is not biting (no such choice, no
	// vehicle drawing, no fresh measurement, or the command was already below
	// it) - and then nothing on the control card claims one. A named
	// limitation is the whole point: an unnamed one reads as a defect.
	CarsFirstCapKw *float64 `json:"cars_first_cap_kw,omitempty"`

	// ReleaseCoverKw is the „Sonne + Speicher" release cover currently
	// lowering a planned CHARGE (agent/ocpp_release.go): cars draw released
	// battery power, so the battery follows pv - load instead of charging on.
	// nil = not biting. Named for the same reason as CarsFirstCapKw.
	ReleaseCoverKw *float64 `json:"release_cover_kw,omitempty"`

	// DataPurge tracks a data purge ("Datenaufzeichnungen löschen") triggered
	// on this device: nil when none is in flight or everything is confirmed.
	DataPurge *DataPurgeInfo `json:"data_purge,omitempty"`

	SocPct      float64 `json:"soc_pct"`
	PvKw        float64 `json:"pv_kw"`
	LoadKw      float64 `json:"load_kw"`
	GridLimitKw float64 `json:"grid_limit_kw"`

	// LastReading is the PRIMARY inverter's most recent accepted reading, per
	// channel (pv_power_kw / load_kw / power_kw / soc_pct / grid_limit_kw),
	// captured BEFORE the multi-source aggregation so the setup page's
	// "Zuletzt gelesen" line shows the device's OWN values, not the composite
	// site reading (with additional Erzeuger/Netz sources the composite would
	// misattribute their share to the primary). A channel the device never
	// delivered is absent - never a fabricated 0; a gated (despiked/envelope)
	// channel holds its last accepted value like every other display path.
	// Timestamp = LastTelemetry. Display-only; nothing consumes it downstream.
	LastReading map[string]float64 `json:"last_reading,omitempty"`

	// BmsReading is what the primary inverter reported about a battery COUPLED
	// TO IT over CAN (the Deye BMS block 0x00D2..0x00DF, P4): the pack's own
	// state of charge, voltage/current, the charge/discharge envelope it
	// permits, its alarm/fault codes and which BMS protocol answered - keyed by
	// the same `bms_*` channel names Layer 1 publishes on edge/telemetry.
	//
	// nil on every plant WITHOUT such a coupling, which is the normal case: an
	// all-zero BMS block is the documented "no coupling" signature and Layer 1
	// publishes nothing for it, so nothing arrives here either. Absent stays
	// absent - never a fabricated 0 %, 0 V or "BMS type PYLON". It carries the
	// LAST sample's view (no hold-last): a coupling that goes away must stop
	// claiming numbers, and LastTelemetry is its timestamp.
	//
	// Display + heartbeat visibility only. It is deliberately NOT a measurement
	// channel: the frozen v1 cloud telemetry contract stays untouched, and
	// nothing on the box CONTROLS from these values.
	BmsReading map[string]float64 `json:"bms_reading,omitempty"`

	// DespikedDropped is the running count of transient garbage samples the
	// despike gate has rejected (drop-don't-fabricate). Exposed for field
	// diagnosis - a steadily climbing count points at a flaky Layer-1 read.
	DespikedDropped int `json:"despiked_dropped"`

	StartedAt time.Time `json:"started_at"`
	Version   string    `json:"version"`

	// OtaState/OtaReason are the verdict of the last OTA release verification
	// (agent/ota.go, OTA Stufe 1) - the same two values the heartbeat's `update`
	// block carries. They live here so /health can answer "was das Release, das
	// ich abgelegt habe, in Ordnung?" WITHOUT a cloud link, which is exactly the
	// supervised on-box test. Verification only: nothing on the device applies
	// anything, so OtaState never leaves idle/verifying in this stage.
	OtaState  string `json:"ota_state,omitempty"`
	OtaReason string `json:"ota_reason,omitempty"`
}

// DataPurgeInfo is the UI-facing state of a device-triggered data purge.
// LocalState and CloudState expose the two independently retryable halves:
//
//	LocalState:
//	"ausstehend" - restart-safe intent exists; local cleanup must retry
//	"fehler"     - the latest local cleanup failed; intent remains durable
//	"bereinigt"  - local buffer/history/OCPP journal cleanup completed
//
//	CloudState:
//	"ausstehend"  - request not yet sent (device offline); re-sent on connect
//	"angefordert" - request published, waiting for the cloud's confirmation
//	"bestaetigt"  - the cloud's purge_data command arrived (then cleared soon after)
type DataPurgeInfo struct {
	RequestedAt time.Time `json:"requested_at"`
	LocalState  string    `json:"local_state,omitempty"`
	CloudState  string    `json:"cloud_state"`
	ConfirmedAt time.Time `json:"confirmed_at,omitzero"`
}

// TrimInfo is the UI-facing state of the price-aware in-slot trim: the cloud
// marked this slot's grid purchases uneconomic, so the commanded CHARGE is being
// held at the MEASURED surplus. Read-only display of a decision already taken -
// the limitation itself lives in guards.PriceTrimmer.
type TrimInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// PlannedKw is the setpoint BEFORE the trim - what the Fahrplan/holder asked
	// for, so the card can say "der Fahrplan wollte X kW".
	PlannedKw float64 `json:"planned_kw"`
	// SurplusKw is the measured surplus the charge is held at; nil when unknown
	// (then the trim would be inactive anyway - never regulate blind).
	SurplusKw *float64 `json:"surplus_kw,omitempty"`
}

// NetzladenSperreInfo is the UI-facing state of the Netzladen-Sperre
// (guards.NetzladenSperre): with grid charging not allowed the battery charges
// at most the measured surplus minus 1 kW, and nothing on an unknown or older
// than 30 s reading. Read-only display of a decision already taken.
type NetzladenSperreInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// PlannedKw is the charge the chain asked for before the lock.
	PlannedKw float64 `json:"planned_kw"`
	// CapKw is the bound in force (what the battery is held at).
	CapKw float64 `json:"cap_kw"`
	// SurplusKw is the measured surplus pv - load the bound rests on; nil when
	// the reading is unknown or too old (Blind).
	SurplusKw *float64 `json:"surplus_kw,omitempty"`
	// Blind is true when the bound is 0 for want of a fresh reading.
	Blind bool `json:"blind,omitempty"`
}

// ChargeHoldInfo is the UI-facing state of the NS-3 B hold: the cloud took a
// surplus consumer out of the load this slot's charge was planned against, so
// the box bounds the charge by the base load, not by the measured house load.
// Read-only display of a decision already taken - the hold itself lives in
// guards.ChargeHolder.
type ChargeHoldInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// PlanBaseLoadKw is the base load the plan sent (charge_hold_base_load_kw).
	PlanBaseLoadKw float64 `json:"plan_base_load_kw"`
	// BaseLoadKw is the base load in force: higher than the plan's once a load
	// above it did not yield within guards.HoldYieldDwell.
	BaseLoadKw float64 `json:"base_load_kw"`
	// ConsumerKw is the measured load above the base load - the consumer's share
	// that no longer bounds the charge.
	ConsumerKw float64 `json:"consumer_kw"`
}

// FollowInfo is the UI-facing state of the in-slot load following: the cloud
// marked this slot worth covering from the battery, so the commanded DISCHARGE
// is being TRACKED to the MEASURED house deficit - raised where the forecast
// watt value falls short of it, limited where it exceeds it - instead of being
// executed rigidly. The discharge-side mirror of TrimInfo, and read-only display
// of a decision already taken - the correction itself lives in
// guards.LoadFollower.
type FollowInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// Direction is guards.FollowDeepen ("deepen", the discharge was raised to
	// cover the house) or guards.FollowReduce ("reduce", it was limited to what
	// the house needs, at most down to zero). The card names it - an unnamed
	// correction reads as a defect.
	Direction string `json:"direction,omitempty"`
	// Path is "follow" for the established planned-discharge correction,
	// "idle_follow" when the additive idle-slot authorization started it,
	// "deficit_cover" for the local trust rule and "limit" for the cloud's
	// REDUCE-only right (limit_discharge_to_load) - it names the authority that
	// ACTUALLY acted, never merely one the slot also carries.
	Path string `json:"path,omitempty"`
	// PlannedKw is the setpoint BEFORE the correction - what the Fahrplan/holder
	// asked for, so the card can say "der Fahrplan wollte X kW".
	PlannedKw float64 `json:"planned_kw"`
	// DeficitKw is the measured house deficit max(load - pv, 0) the discharge
	// follows; nil when unknown (then the correction would be inactive anyway -
	// never regulate blind).
	DeficitKw *float64 `json:"deficit_kw,omitempty"`
	// FloorSocPct is the floor this correction actually applied. It differs
	// from the run-level reserve only for the full-battery top-band rule.
	FloorSocPct *float64 `json:"floor_soc_pct,omitempty"`
}

// DeficitHoldInfo is the box-local state of the hold
// (guards.DeficitCoverHold): a measured house deficit is bought for up to the
// hold time before the battery covers it - or covers more of it than it
// already does -, because a consumer shorter than the inverter's own follow
// time would otherwise be answered by a discharge that arrives after it and
// goes into the grid. Read-only display of a decision already taken, like its
// siblings.
type DeficitHoldInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// Since is the time the box first saw the deficit it waits for, at its
	// present height: a rise of a standing deficit is dated by the rise
	// (guards.DeficitHold.Since).
	Since *time.Time `json:"since,omitempty"`
	// HoldS is the hold time in seconds the deficit must stand.
	HoldS float64 `json:"hold_s"`
}

// AbsorbInfo is the UI-facing state of the in-slot surplus absorption: the
// commanded CHARGE is being RAISED to the MEASURED PV surplus instead of
// leaving a surplus the forecast never saw to be exported. Path says whether
// the authorization was the cloud-economic duty or the bounded upper PV
// buffer. The charge-side counterpart of TrimInfo (which only ever lowers), and
// read-only display of a decision already taken - the correction itself lives
// in guards.SurplusCharger.
type AbsorbInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// Path distinguishes the established economic absorption from the bounded
	// upper-buffer refill. Empty is the established path for compatibility.
	Path string `json:"path,omitempty"`
	// PlannedKw is the setpoint BEFORE the correction - what the Fahrplan/holder
	// asked for, so the card can say "der Fahrplan wollte X kW".
	PlannedKw float64 `json:"planned_kw"`
	// SurplusKw is the measured surplus the charge is raised to; nil when unknown
	// (then the correction would be inactive anyway - never regulate blind).
	SurplusKw *float64 `json:"surplus_kw,omitempty"`
}

// GridTargetInfo is the UI-facing state of the grid-side throttling slot. A
// read-only display of a decision already taken - the supervision itself lives
// in guards.GridTargetMode.
type GridTargetInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// Proven separates "we asked the device to regulate the connection point"
	// from "its registers confirm the grid side". Only a PROVEN mode is reported
	// to the cloud as execution.mode grid_target.
	Proven bool `json:"proven"`
	// TargetKw is the commanded grid target (+ import / - feed-in); 0 = the
	// null export of a negative-price slot. Never above +0,05 kW.
	TargetKw float64 `json:"target_kw"`
	// ReferenceKw is the battery setpoint the edge WOULD command right now on
	// the battery side - the value the take-back writes on the very next tick.
	ReferenceKw float64 `json:"reference_kw"`
	// Following is the measured EFFECT while proven: the connection point is
	// inside the band around the target. nil = not proven / not measured.
	Following *bool `json:"following,omitempty"`
	// GridKw is the measured connection point that verdict was formed on.
	GridKw *float64 `json:"grid_kw,omitempty"`
	// Reason is the closed-vocabulary code, Text its German sentence.
	Reason string `json:"reason"`
	Text   string `json:"text"`
	// Hint is an observation without take-back, HintText its sentence.
	Hint     string `json:"hint,omitempty"`
	HintText string `json:"hint_text,omitempty"`
}

// GridTargetWithheldInfo says why a curtailing slot is not regulated grid side
// right now. Closed vocabulary + German sentence, both from
// guards/gridtarget.go. Ended is true when the mode HAD been engaged in this
// slot and was taken back (then Reason is the take-back's own word).
type GridTargetWithheldInfo struct {
	Reason string `json:"reason"`
	Text   string `json:"text"`
	Ended  bool   `json:"ended,omitempty"`
}

// NativeWithheldInfo says why the device does NOT regulate itself right now
// although this slot opens a window (K4b): a take-back (latched until the slot
// ends) or a refusal (no lever, window closed, budget ...). Closed vocabulary +
// German sentence, both from guards/nativemode.go. nil when the slot opens no
// window or the operator switched the mode off.
type NativeWithheldInfo struct {
	Reason string `json:"reason"`
	Text   string `json:"text"`
	// Intent is the plan intent that was withheld ("" = the pre-existing duty).
	Intent string `json:"intent,omitempty"`
}

// NativeInfo is the UI-facing state of the native self-regulation: the cloud
// marked this slot worth covering from the battery, and instead of writing a
// recomputed watt value every 10 s the edge handed the setpoint back to the
// inverter's own self-consumption loop. Read-only display of a decision already
// taken - the supervision itself lives in guards.NativeMode.
type NativeInfo struct {
	// Active is always true when the block exists (it is omitted otherwise).
	Active bool `json:"active"`
	// Proven separates "we asked the device to regulate itself" from "the device
	// confirmed that it does". Only a PROVEN mode may be reported to the cloud
	// as autonomous_discharge; while it is false the card says the confirmation
	// is still outstanding rather than claiming a state nobody measured.
	Proven bool `json:"proven"`
	// Duty is guards.NativeDutyCoverLoad / NativeDutyUnplanned - which cloud
	// slot duty authorised it.
	Duty string `json:"duty,omitempty"`
	// ReferenceKw is the setpoint the edge WOULD command right now. It is still
	// computed and published (so the take-back is instant and the surfaces have
	// a number), it is simply not written to the inverter.
	ReferenceKw float64 `json:"reference_kw"`
	// Reason is the closed-vocabulary code, Text its German sentence.
	Reason string `json:"reason"`
	Text   string `json:"text"`

	// K4b (Absicht + Fenster), all additive. Intent is the wire word the device
	// regulates (cover_load | surplus_charge | self_consumption), Kind the
	// concept letter (E, E_up, E_down, E_tilde), Mode the battery_mode word.
	Intent string `json:"intent,omitempty"`
	Kind   string `json:"kind,omitempty"`
	Mode   string `json:"mode,omitempty"`
	// WindowMinKw / WindowMaxKw is the window the device regulates in
	// (+ charge, - discharge), after the guards.
	WindowMinKw float64 `json:"window_min_kw"`
	WindowMaxKw float64 `json:"window_max_kw"`
	// Hint is an observation without take-back, HintText its sentence.
	Hint     string `json:"hint,omitempty"`
	HintText string `json:"hint_text,omitempty"`
	// WritesToday counts the device's mode changes of this day (§6.6).
	WritesToday int `json:"writes_today"`
}

// ExportGuardInfo is the UI-facing state of the dynamic feed-in limitation: the
// site has a feed-in limit at the grid connection point, and the device is
// regulating its CONTROLLABLE producers against the MEASURED connection point so
// the limit holds while the house (and its wallboxes) move. Read-only display of
// a decision already taken - the loop itself lives in guards.ExportLimiter.
//
// The two honesty rules it exists for:
//   - Reason is ALWAYS filled, in every state, including the blind fallbacks: a
//     limitation nobody names reads as a defect, and "the measurement went away"
//     must never look like "everything is fine".
//   - Effective says whether the computed cap can reach a device at all. A
//     watchdog nobody wrote to is not a protection, and an operator who is about
//     to disconnect their own controller must be able to see that.
type ExportGuardInfo struct {
	// LimitKw is the configured feed-in limit at the connection point.
	LimitKw float64 `json:"limit_kw"`
	// State is the machine-readable verdict (guards.ExportState): aus |
	// ueberwacht | regelt | haelt | zieht_zusammen | sicherheitskappe.
	State string `json:"state"`
	// Reason is the German sentence for exactly that state.
	Reason string `json:"reason"`
	// CapKw is the plant-level PV cap currently commanded; nil only when no
	// limit is configured (then this whole block is absent).
	CapKw *float64 `json:"cap_kw,omitempty"`
	// Limiting is true while the cap actually holds the producers back.
	Limiting bool `json:"limiting"`
	// Blind is true whenever the verdict was NOT formed from a fresh
	// connection-point measurement (hold / contract / safe cap).
	Blind bool `json:"blind"`
	// ExportKw / PvKw are the measurements behind the verdict; nil when blind.
	ExportKw *float64 `json:"export_kw,omitempty"`
	PvKw     *float64 `json:"pv_kw,omitempty"`
	// MeasurementAgeSeconds is how old the newest usable connection-point
	// measurement is; nil when there has never been one.
	MeasurementAgeSeconds *int `json:"measurement_age_seconds,omitempty"`
	// Units / CertifiedUnits are the curtailment-capable inverters and how many
	// carry a First-Light release.
	Units          int `json:"units"`
	CertifiedUnits int `json:"certified_units"`
	// Effective is false when the cap cannot reach ANY device (no curtailable
	// inverter, the control kill-switch off, or no released unit). Reach names
	// the gap in German whenever the reach is not complete - including the
	// PARTIAL case, where the watchdog works but cannot pull back every inverter.
	Effective bool   `json:"effective"`
	Reach     string `json:"reach,omitempty"`

	// --- K6, box-local (never on the heartbeat: its State vocabulary is closed
	// at cloud ingest) ---

	// Cascade is the watchdog's role next to the leader's own regulation
	// (guards.Cascade*: innen | aussen | innen_versagt; absent without an
	// inner loop), CascadeText its German sentence.
	Cascade     string `json:"cascade,omitempty"`
	CascadeText string `json:"cascade_text,omitempty"`
	// BackstopCovered says whether the limit is held DEVICE-SIDE when the box
	// fails (guards.ExportBackstopFor); BackstopSource names why (gemeldet |
	// geraet), Backstop the German sentence - a warning when not covered.
	BackstopCovered bool   `json:"backstop_covered"`
	BackstopSource  string `json:"backstop_source,omitempty"`
	Backstop        string `json:"backstop,omitempty"`
}

// LeaderInfo is the K6 verdict "Genau ein Führungsgerät je Netzpunkt"
// (guards.LeaderFor) with the facts it was formed from.
type LeaderInfo struct {
	// Leads: the selection may regulate itself ("Gerät regelt"). Reason /
	// Text: the refusal code and sentence otherwise.
	Leads  bool   `json:"leads"`
	Reason string `json:"reason,omitempty"`
	Text   string `json:"text,omitempty"`
	// MeterLocation / FurtherStorage: what the operator declared
	// (netzpunkt | woanders | unbekannt; keine | folger | halten | regelt_selbst).
	MeterLocation  string `json:"meter_location"`
	FurtherStorage string `json:"further_storage"`
	// Plausibility is the measured comparison with the box's Netz meter
	// (passt | passt_nicht | ungeprueft), DeviationKw its median difference and
	// Pairs how many reading pairs it rests on.
	Plausibility string   `json:"plausibility"`
	DeviationKw  *float64 `json:"deviation_kw,omitempty"`
	Pairs        int      `json:"pairs"`
	// Hint / HintText: an observation without a refusal (guards.LeaderHint*).
	Hint     string `json:"hint,omitempty"`
	HintText string `json:"hint_text,omitempty"`
}

// CurtailTrackInfo is the UI-facing state of the LIVE curtailment: the plan
// curtails this slot, and the device follows the MEASUREMENT instead of standing
// on a quarter-hour-old watt value. Read-only display of a decision already
// taken - the law itself lives in guards.CurtailTracker.
//
// It exists for the same honesty rule as its compliance sibling: a cap that
// differs from the Fahrplan value with no reason next to it reads as a defect,
// in BOTH directions - a cap raised above the plan value just as much as one
// pulled below it.
type CurtailTrackInfo struct {
	// State is the machine-readable verdict (guards.CurtailState): aus | folgt |
	// haelt | planwert.
	State string `json:"state"`
	// Reason is the German sentence for exactly that state.
	Reason string `json:"reason"`
	// CapKw is the plant-level PV cap actually commanded, PlanCapKw the plan's
	// own static value - both, so a surface can show the correction instead of
	// two contradicting numbers.
	CapKw     float64 `json:"cap_kw"`
	PlanCapKw float64 `json:"plan_cap_kw"`
	// LoadKw / ChargeKw are the two terms the law was formed from; nil while the
	// tracker is blind - never a fabricated zero.
	LoadKw   *float64 `json:"load_kw,omitempty"`
	ChargeKw *float64 `json:"charge_kw,omitempty"`
	// Blind is true whenever the verdict was NOT formed from a fresh
	// measurement (hold / plan value).
	Blind bool `json:"blind"`
	// MeasurementAgeSeconds is how old the newest usable evaluation point is;
	// nil when there has never been one.
	MeasurementAgeSeconds *int `json:"measurement_age_seconds,omitempty"`
}

// DeviceExportLimitInfo is the feed-in limit the INVERTER ITSELF holds, read
// from its own register and never written („Grenzen & Wächter" Stufe 0, Vierer
// #4). At Anlage Herzogau the Deye held an installer cap of 33,0 kW in 0x00E7
// while 70 kW were configured in the portal - a discrepancy that stayed
// invisible through two investigation rounds because nobody read the register.
//
// It has its OWN timestamp because it ages on a completely different clock than
// everything else on this snapshot: the register is read at most once a day (one
// socket, no extra poll cadence), so borrowing another block's freshness would
// claim a recency it does not have.
type DeviceExportLimitInfo struct {
	// LimitKw is the limit the device currently holds, in kW at the grid
	// connection point. A value of 0 is a VALUE ("may not feed in at all").
	LimitKw float64 `json:"limit_kw"`
	// Register is WHERE it came from ("0x00e7") - a number without its origin is
	// not evidence, and the later raw view renders it.
	Register string `json:"register"`
	// ReadAt is when the poll delivered this word.
	ReadAt time.Time `json:"read_at"`
}

// PlatformCertInfo is the platform register's verdict for the SELECTED inverter
// (contract docs/contracts/mqtt-control-certification.schema.json). Read-only
// proof for the :8484 card and the heartbeat - it never widens a guard.
type PlatformCertInfo struct {
	// Verdict is one of controlcert.Verdict: "granted" | "covered_not_activated"
	// | "not_covered" | "unknown". The three non-granted answers are DIFFERENT
	// sentences and must never be collapsed: "a bench run is needed", "one click
	// is needed", "we do not know".
	Verdict string `json:"verdict"`
	// Model is the register entry that matched, when one did.
	Model string `json:"model,omitempty"`
	// CertifiedAt is the bench date of the matching entry, verbatim.
	CertifiedAt string `json:"certified_at,omitempty"`
	// Reason is the plain-German refusal cause where a covered-looking model
	// still gets nothing (today: a contradicted write-sign convention).
	Reason string `json:"reason,omitempty"`
	// SeenAt is when this device last applied a cloud document.
	SeenAt time.Time `json:"seen_at,omitzero"`
}

// ControlInfo is the UI-facing per-register control readback: what the schedule
// commanded vs. what the inverter reads back, with an accept/mismatch verdict.
// Fed by edge/control/readback (report §5). Read-only proof - it controls
// nothing.
type ControlInfo struct {
	CheckedAt      time.Time         `json:"checked_at"`
	Family         string            `json:"family,omitempty"`
	Source         string            `json:"source,omitempty"` // "schedule" | "default"
	SlotStart      string            `json:"slot_start,omitempty"`
	ControlEnabled bool              `json:"control_enabled"`
	Certified      bool              `json:"certified"`
	AllMatch       bool              `json:"all_match"`
	MismatchRoles  []string          `json:"mismatch_roles,omitempty"`
	Registers      []ControlRegister `json:"registers"`
	// --- the DEBOUNCED confirmation state (the flap fix, 2026-07-30) -----------
	// Verify is the RAW verdict of the NEWEST readback cycle as Layer 1 judged it
	// (readback-verify.js): "held" | "mismatch" | "unconfirmed". "unconfirmed" =
	// the inverter did not answer the readback, which is NOT evidence that it
	// refused the write. Empty for an older Layer-1 build (then derived from
	// AllMatch).
	Verify string `json:"verify,omitempty"`
	// UnreadRoles names the registers of the newest cycle that carried no value.
	UnreadRoles []string `json:"unread_roles,omitempty"`
	// Confirm is the OPERATOR-FACING state, and the ONLY thing a warning may key
	// on. One deviating cycle is a flicker, not a fault:
	//   "held"      - the last KNOWN cycle held (later unconfirmed cycles keep it)
	//   "checking"  - a deviation was seen but not yet confirmed N times
	//   "not_held"  - ControlMismatchAlarmCycles consecutive deviating cycles: the
	//                 inverter really is not holding what we command
	//   "no_answer" - ControlNoAnswerCycles consecutive cycles without an answer:
	//                 silence, honestly named - never dressed up as healthy
	//   "pending"   - no cycle has produced a verdict yet
	Confirm string `json:"confirm,omitempty"`
	// MismatchCycles / UnconfirmedCycles are the running consecutive counts behind
	// Confirm (0 after a held cycle). Shown as the technician's detail.
	MismatchCycles    int `json:"mismatch_cycles,omitempty"`
	UnconfirmedCycles int `json:"unconfirmed_cycles,omitempty"`
	// HeldAt is the CheckedAt of the newest cycle that HELD (zero = none yet),
	// FailedCycles the number of cycles since - mismatching and unanswered ones
	// alike, which the two counters above keep apart. Together they bound how
	// long a regulation the box started itself may ride out a failed readback
	// (agent.runningReadbackHealthy). Internal to the core: no surface reads
	// them, so they stay out of the JSON.
	HeldAt       time.Time `json:"-"`
	FailedCycles int       `json:"-"`
	// Mode is WHICH kind of plan Layer 1 executed for this cycle: "normal" (the
	// ordinary setpoint write), "release" (the neutral hand-back) or "native"
	// (the native self-regulation primitive: the device was handed its own
	// control and only its state registers were read back). It is the EVIDENCE
	// half of the native mode - without it "we stopped writing" and "we died"
	// are indistinguishable from the cloud, which is why the supervision keys on
	// it and withdraws an intent it never sees confirmed. Empty for an older
	// Layer-1 build.
	Mode string `json:"mode,omitempty"`
	// NativeGridChargeBlocked is the device's own answer to "can you charge from
	// the grid in your current configuration?", read back by the native
	// primitive. TRI-STATE on purpose: nil = the device did not say, which on an
	// EEG site counts as NOT proven - a compliance rule may not rest on silence.
	NativeGridChargeBlocked *bool `json:"native_grid_charge_blocked,omitempty"`
	// NativePreconditionGridChargeBlocked is the SAME question answered BEFORE the
	// hand-over: the executor reads the device's own grid-charge register while
	// a native intent stands and the device is not yet handed over (Deye:
	// Program-1 charging 0x00AC, deyeNativePrecondition). Kept apart from the
	// in-mode answer on purpose - it lets the intent stand on an EEG site, it
	// never stands in for the proof a device in its own mode owes. TRI-STATE
	// like its sibling.
	NativePreconditionGridChargeBlocked *bool `json:"native_precondition_grid_charge_blocked,omitempty"`
	// NativeIntent is the intent word a native cycle says its primitive
	// realises (readback native.intent, K4b); "" = not said (pre-K4b Layer 1).
	NativeIntent string `json:"native_intent,omitempty"`
	// NativeCurtailsOwnPv (K5) says the proven primitive throttles the device's
	// OWN PV when the storage cannot take more (Deye grid_zero, concept §6.3) -
	// the core then supervises it (guards.NativeOwnPvCurtailed).
	NativeCurtailsOwnPv bool `json:"native_curtails_own_pv,omitempty"`
	// NativeCandidate (K5) names the executed hand-over candidate (Deye:
	// grid_zero | own_config); "" on every other tier.
	NativeCandidate string `json:"native_candidate,omitempty"`
	// NativeRefusal (K5) is Layer 1's German reason why a wanted native mode did
	// not engage on this cycle ("" = none stated).
	NativeRefusal string `json:"native_refusal,omitempty"`
	// Wrote (K5) says this cycle wrote at least one register (the Deye
	// executor's `wrote`); the pilot window counts write cycles with it.
	Wrote bool `json:"wrote,omitempty"`
	// NativeCapabilities is Layer 1's report of its CERTIFIED levers for the
	// current selection (readback native_capabilities, K4b); nil = not reported.
	NativeCapabilities *NativeCapabilities `json:"native_capabilities,omitempty"`
	// ControlPath names WHICH surface drove the write on a Deye: "remote" = the
	// Tier-2 register block 1100-1121 (a true signed watt setpoint, armed behind the
	// inverter's own watchdog, touching no installer setting), "tou" = the legacy
	// Time-of-Use synthesis. Empty for other adapters / older Layer-1 builds. The
	// operator must always be able to see which surface is steering the inverter.
	ControlPath string `json:"control_path,omitempty"`
	// RemoteStatusRaw is the Deye remote-control STATUS register (1121) - a
	// read-only OBSERVATION, never part of the commanded-vs-actual comparison.
	RemoteStatusRaw *int `json:"remote_status_raw,omitempty"`
	// PossibleConflict is the dual-controller "only-controller" awareness (report
	// §9 #6): while actively controlling, a commanded register that does not hold
	// its value means a second controller (the inverter's own smart-control or
	// another EMS) may be steering it. Surfaced, never silently fought.
	PossibleConflict bool   `json:"possible_conflict,omitempty"`
	ConflictReason   string `json:"conflict_reason,omitempty"`
	// Blocked marks that the control plan was EMPTY because something is WRONG (an
	// unknown nameplate / power scale) rather than a real readback. Reason carries
	// the operator-facing cause. The :8484 card renders this instead of an eternal
	// "warte auf Rückmeldung"; a blocked info deliberately has no Registers and is
	// NOT folded into the status heartbeat (see controlSummary). Fed by a blocked
	// edge/control/readback (Defect 2).
	Blocked bool   `json:"blocked,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

// ControlRegister is one control register's commanded-vs-actual readback.
type ControlRegister struct {
	Role         string   `json:"role"`
	Fc           int      `json:"fc,omitempty"`
	Addr         int      `json:"addr"`
	CommandedRaw int      `json:"commanded_raw"`
	CommandedKw  *float64 `json:"commanded_kw,omitempty"`
	// ActualRaw is NIL when the register carried no answer (an empty payload, a
	// read error, or the Solarman all-zero non-answer). Never a fabricated 0: that
	// zero would otherwise reach the card, the Modbus mirror and the First-Light
	// evidence as if the inverter had reported it.
	ActualRaw *int     `json:"actual_raw"`
	ActualKw  *float64 `json:"actual_kw,omitempty"`
	Match     bool     `json:"match"`
	// Verdict is the per-register semantics result: "held" | "mismatch" | "unread"
	// (readback-verify.js). Empty for an older Layer-1 build - then Match is the
	// only truth and "unread" cannot occur. Note carries the plain-German detail
	// (e.g. a watchdog counting down).
	Verdict string `json:"verdict,omitempty"`
	Note    string `json:"note,omitempty"`
}

// CurtailUnit is the latest curtailment readback of ONE Fronius
// (fronius_sunspec) Erzeuger unit: what was commanded, what the registers
// actually hold, and whether the cap is ENFORCED (override detection by
// effect). Applied=false with registers = observed-only (uncertified /
// kill-switch off - the write gate held, the state is still shown honestly).
type CurtailUnit struct {
	SourceID       string    `json:"source_id"`
	UnitKey        string    `json:"unit_key"`
	Label          string    `json:"label,omitempty"`
	Target         string    `json:"target,omitempty"`
	CheckedAt      time.Time `json:"checked_at"`
	ControlEnabled bool      `json:"control_enabled"`
	Certified      bool      `json:"certified"`
	// Calibration marks a bounded First-Light curtailment test write.
	Calibration bool `json:"calibration,omitempty"`
	// Mode is "apply" (a cap is commanded) or "release" (limit lifted).
	Mode    string `json:"mode,omitempty"`
	Applied bool   `json:"applied"`
	// CapKw is this unit's share of the plant-level pv_limit_kw (nil on release).
	CapKw   *float64 `json:"cap_kw,omitempty"`
	RatedKw *float64 `json:"rated_kw,omitempty"`
	// AllMatch is nil for an observed-only readback (nothing was commanded).
	AllMatch      *bool    `json:"all_match,omitempty"`
	MismatchRoles []string `json:"mismatch_roles,omitempty"`
	// QuirkRoles/QuirkNote: register deviations recognised as a KNOWN, harmless
	// firmware behaviour (WMaxLim_Ena answering 1 to a commanded 0 on this
	// Datamanager). NOT mismatches, NOT a fault - naming them as one would send
	// an operator hunting a defect that does not exist.
	QuirkRoles []string          `json:"quirk_roles,omitempty"`
	QuirkNote  string            `json:"quirk_note,omitempty"`
	Registers  []ControlRegister `json:"registers,omitempty"`
	// EnforcementStatus: inactive|unknown|settling|ok|possible_override - the
	// EFFECT verdict comparing measured AC power against the commanded cap.
	EnforcementStatus string   `json:"enforcement_status,omitempty"`
	PossibleOverride  bool     `json:"possible_override,omitempty"`
	OverrideReason    string   `json:"override_reason,omitempty"`
	MeasuredKw        *float64 `json:"measured_kw,omitempty"`
	// Blocked: the executor could not act (gateway unreachable, no discovery,
	// no plan) - Reason carries the operator-facing cause, never silent.
	Blocked bool   `json:"blocked,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

// InverterInfo is the UI-facing summary of the selected inverter.
type InverterInfo struct {
	Brand         string `json:"brand"`
	Label         string `json:"label"`
	Model         string `json:"model,omitempty"`
	Family        string `json:"family"`
	Communication string `json:"communication"`
	Host          string `json:"host"`
	Configured    bool   `json:"configured"`
}

// Store is the concurrency-safe holder.
type Store struct {
	mu   sync.RWMutex
	snap Snapshot
}

func New(ref, version string) *Store {
	return &Store{snap: Snapshot{
		Ref:          ref,
		Version:      version,
		StartedAt:    time.Now().UTC(),
		Mode:         ModeNoReading,
		PairingState: "start",
	}}
}

// Update mutates the snapshot under the lock.
func (s *Store) Update(fn func(*Snapshot)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	fn(&s.snap)
}

// Get returns a copy of the current snapshot.
func (s *Store) Get() Snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.snap
}

// --- OCPP charge points (Ladepunkte) ---
//
// Plain mirror types, like CurtailUnit above: the state snapshot stays a
// dependency-light view every surface can render, and the agent maps the
// csms/lastmgmt facts into it.

// OcppInfo is the whole charge-point picture. nil on the snapshot = the
// feature flag is off and the box behaves as it did before it existed.
type OcppInfo struct {
	ControlStatus json.RawMessage `json:"control_status,omitempty"`
	Enabled       bool            `json:"enabled"`
	Listening     bool            `json:"listening"`
	Error         string          `json:"error,omitempty"`
	// Endpoint is the BASE url an operator types into a station; the full one
	// carries the station's own ChargePointId after it.
	Endpoint string `json:"endpoint,omitempty"`
	// Port / URLPath are the two halves of that endpoint the CLOUD needs to
	// render it (it knows the box's LAN address since D5, but not what the box
	// serves on). Port is 0 while the server is not listening - then there is
	// nothing to dial, and a surface must say so rather than name a port
	// nobody answers on.
	Port    int    `json:"ocpp_port,omitempty"`
	URLPath string `json:"url_path,omitempty"`

	// ControlEnabled reports whether the LIVE allocation may be written.
	//
	// ⚠ It is a SEPARATE gate from Enabled: the protective profiles (the
	// station cap and the safe default) are installed whenever the server
	// runs, because they only ever REDUCE. The live allocation additionally
	// needs the plant's control switches. When it is off, ControlNote says so
	// - a refusal nobody can see is a riddle (the OTA canary-soak lesson).
	ControlEnabled bool   `json:"control_enabled"`
	ControlNote    string `json:"control_note,omitempty"`

	// The site's own numbers, so a surface can show the arithmetic rather than
	// a bare budget.
	GridLimitKw    float64 `json:"grid_limit_kw"`
	HouseReserveKw float64 `json:"house_reserve_kw"`
	MarginPct      float64 `json:"margin_pct"`
	MinPowerKw     float64 `json:"min_power_kw"`
	BudgetKw       float64 `json:"budget_kw"`
	// ReservedKw is held back for disconnected charge points and connected
	// sessions still reconciling after restart. They may draw their safe
	// default without a live allocation. Measured budgets already account for
	// that draw as rest load. The allocatable budget is BudgetKw - ReservedKw.
	ReservedKw  float64 `json:"reserved_kw,omitempty"`
	AllocatedKw float64 `json:"allocated_kw"`
	// MeasuredKw is the sum of what the stations REPORT drawing right now.
	// nil = not one connector reported a measurement - never a fabricated 0.
	MeasuredKw *float64 `json:"measured_kw,omitempty"`

	// SafeDefaultKw is the emergency per-connector limit currently derived,
	// with the terms it came from so the customer can be shown the sum.
	SafeDefaultKw    float64 `json:"safe_default_kw"`
	SafeDefaultNote  string  `json:"safe_default_note,omitempty"`
	SafeDefaultHolds bool    `json:"safe_default_holds"`
	SafeWorstCaseKw  float64 `json:"safe_worst_case_kw"`
	MaxHouseLoadKw   float64 `json:"max_house_load_kw"`
	ConnectorCount   int     `json:"connector_count"`

	// --- Stufe 2: where BudgetKw came from (internal/lastmgmt/budget.go) ---

	// StaticBudget echoes the operator's switch: true = the dynamic budget is
	// off for this site and the maintained numbers decide alone.
	StaticBudget bool `json:"static_budget,omitempty"`
	// BudgetMode is the machine-readable stage (statisch | gemessen | haelt |
	// zieht_zusammen | sicherheitsbudget) and BudgetNote its German sentence,
	// written ONCE in the tracker so the card and the cloud cannot word the
	// same verdict differently.
	BudgetMode string `json:"budget_mode,omitempty"`
	BudgetNote string `json:"budget_note,omitempty"`
	// BudgetBlind is true whenever the budget was NOT formed from a fresh
	// measurement (holding / contracting / safe).
	BudgetBlind bool `json:"budget_blind,omitempty"`
	// EffLimitKw is the connection limit actually in force: the maintained
	// Anschlussgrenze, or the observed §14a envelope when that is tighter.
	EffLimitKw float64 `json:"eff_limit_kw,omitempty"`
	// Grid14aKw is that observed envelope; nil = never reported, which is NOT
	// a limit of zero. Grid14aBinds says whether it is what caps the site.
	Grid14aKw    *float64 `json:"grid_14a_kw,omitempty"`
	Grid14aBinds bool     `json:"grid_14a_binds,omitempty"`
	// PlanLimitKw is what the FAHRPLAN leaves the vehicles in the running
	// quarter hour (the cloud's peak target, projected); nil = kein
	// Fahrplan-Deckel - kein Plan, ein veralteter Plan, kein Ziel oder keine
	// Messung, und dann gilt die lokale Logik unverändert (fail-open).
	// PlanLimitBinds says whether it is what caps the vehicles.
	PlanLimitKw    *float64 `json:"plan_limit_kw,omitempty"`
	PlanLimitBinds bool     `json:"plan_limit_binds,omitempty"`
	// SiteLoadKw is the rest of the site (everything but the charge points) the
	// budget was computed from; SiteGridKw the newest measured grid power
	// (+ import). Both nil while the budget is static or blind - never a
	// fabricated measurement.
	SiteLoadKw *float64 `json:"site_load_kw,omitempty"`
	SiteGridKw *float64 `json:"site_grid_kw,omitempty"`
	// MeasurementAgeS is how old the newest usable measurement is (seconds).
	MeasurementAgeS int `json:"measurement_age_s,omitempty"`

	// --- Stufe 4: the SOURCE lane (internal/lastmgmt/surplus.go) ---
	//
	// It is the customer's ECONOMIC choice ("woher kommt der Strom?"), and it
	// can only ever NARROW what the connection above already allows. The two
	// numbers are shown TOGETHER on purpose (Mockups §1a): a plant throttled
	// while its connection is free would otherwise read like a defect.

	// SurplusPolicy / StoragePriority echo the customer's own choice.
	SurplusPolicy   string `json:"surplus_policy,omitempty"`
	StoragePriority string `json:"storage_priority,omitempty"`
	// SurplusActive is false when there is NO source cap at all (either
	// „Schnell laden", or a lane that cannot be proven and fails open).
	SurplusActive bool `json:"surplus_active"`
	// SurplusKw is the source cap in force; nil while inactive - never a 0
	// that would read as "the sun offers nothing".
	SurplusKw *float64 `json:"surplus_kw,omitempty"`
	// SurplusMode / SurplusNote are the machine word and the German sentence,
	// written ONCE in the tracker.
	SurplusMode  string `json:"surplus_mode,omitempty"`
	SurplusNote  string `json:"surplus_note,omitempty"`
	SurplusBlind bool   `json:"surplus_blind,omitempty"`
	// SurplusTotalKw is the WHOLE measured surplus before anybody took it;
	// SurplusBatteryKw what the storage is measured taking. Both nil without a
	// fresh measurement.
	SurplusTotalKw   *float64 `json:"surplus_total_kw,omitempty"`
	SurplusBatteryKw *float64 `json:"surplus_battery_kw,omitempty"`
	// SourceAllocatedKw is how much of the allocation the source lane is
	// covering - a STANDORT statement, never a per-vehicle solar quota.
	SourceAllocatedKw float64 `json:"source_allocated_kw,omitempty"`

	// --- „Sonne + Speicher" (internal/lastmgmt/release.go) ---
	//
	// The LAST executor verdict - never re-evaluated for a render, so the
	// surface cannot show a release the stations were not given. Mode "aus"
	// (and everything else empty) on a box where no station runs the source.
	StorageReleaseActive   bool     `json:"storage_release_active,omitempty"`
	StorageReleaseKw       *float64 `json:"storage_release_kw,omitempty"`
	StorageReleaseUsedKw   float64  `json:"storage_release_used_kw,omitempty"`
	StorageReleaseFloorPct *float64 `json:"storage_release_floor_soc_pct,omitempty"`
	StorageReleaseSocPct   *float64 `json:"storage_release_soc_pct,omitempty"`
	StorageReleaseMode     string   `json:"storage_release_mode,omitempty"`
	StorageReleaseNote     string   `json:"storage_release_note,omitempty"`

	Chargers []OcppCharger `json:"chargers"`
}

// HasReportedChargePoint reports whether at least one REGISTERED charge point
// has ever spoken to this box. It is the charge-point half of the
// commissioning gate (Lastmanagement Stufe 3, concept §5.1: a Ladepark box has
// no inverter, so the gate must ask "does SOME component deliver data").
//
// ⚠ It keys on "has ever been seen", not on the live socket: a station that
// flaps must not re-lock a commissioning step that was already passed, and a
// BootNotification IS the connection proof for a charge point. It lives HERE,
// on the snapshot, so the web gate and the heartbeat cannot drift into two
// answers to one question.
// CloudReachWindow is how long a portal answer counts as "reaches the cloud":
// longer than the slowest poll that produces one (the enrollment poll backs
// off to 60 s, the identity re-check of a box without a cloud link or a removed box runs every 5 min; with a link up it runs every 30 min and is not needed here).
const CloudReachWindow = 6 * time.Minute

// CloudReached says whether the box reaches the cloud right now: the cloud
// link is up, or the portal answered an enrollment request within
// CloudReachWindow (a box waiting for its assignment holds no certificate
// and so no link). /health reports it as cloud_erreicht; the setup-WLAN
// watchdog of Edge Light (einrichtung-wlan.sh) closes "VoltPilot-Einrichtung"
// only on this - an address on WAN or a WLAN without internet is not a
// connection.
func (s Snapshot) CloudReached(now time.Time) bool {
	if s.CloudConnected {
		return true
	}
	return !s.PortalAnsweredAt.IsZero() && now.Sub(s.PortalAnsweredAt) < CloudReachWindow
}

func (s Snapshot) HasReportedChargePoint() bool {
	if s.Ocpp == nil {
		return false
	}
	for _, c := range s.Ocpp.Chargers {
		if c.LastSeenMs > 0 || c.Connected {
			return true
		}
	}
	return false
}

// OcppCharger is one charge point for the surface.
type OcppCharger struct {
	ID        string `json:"id"`
	Label     string `json:"label,omitempty"`
	Priority  bool   `json:"priority,omitempty"`
	Connected bool   `json:"connected"`
	// Vendor/Model/Firmware are the station's own words. DISPLAY ONLY - no
	// mechanism anywhere branches on them (the herstellerneutral rule).
	Vendor   string `json:"vendor,omitempty"`
	Model    string `json:"model,omitempty"`
	Firmware string `json:"firmware,omitempty"`
	// Serial is the station's own serial (BootNotification). Display and
	// the portal's carry-over of a removed station's wiring to the same
	// physical wallbox under a new ID; the box never branches on it.
	Serial string `json:"serial,omitempty"`
	// Ready is true once the two permanent profiles are installed. Note names
	// the reason when it is not - never an unexplained "not ready".
	Ready bool   `json:"ready"`
	Note  string `json:"note,omitempty"`
	// NoteCode is the stable word behind Note (csms.Note*); empty only with
	// an empty Note.
	NoteCode   string `json:"note_code,omitempty"`
	LastSeenMs int64  `json:"last_seen_ms,omitempty"`
	// Connection is WHERE this station hangs: "haus" (behind the house
	// connection) or "eigen" (its own grid connection). Always one of the two -
	// the resolved value, never the raw absence.
	Connection string `json:"connection,omitempty"`
	// Source / MinKw / StorageRelease are the lane this box APPLIES to the
	// station (Konzept k1 „Gewählt ist nicht geladen", Regel 4): its own choice
	// or the site's, resolved like the decision (an unknown word runs as
	// "schnell"). StorageRelease is only ever true next to
	// "nur_sonne", MinKw only next to "sonne_zuerst" (0 = the frame's minimum).
	Source         string          `json:"source,omitempty"`
	MinKw          float64         `json:"min_kw,omitempty"`
	StorageRelease bool            `json:"storage_release,omitempty"`
	Connectors     []OcppConnector `json:"connectors,omitempty"`
}

// OcppConnector is one plug.
type OcppConnector struct {
	ID     int    `json:"id"`
	Status string `json:"status,omitempty"`
	// Charging reports whether this plug claims budget right now.
	Charging bool `json:"charging"`
	// AllocatedKw is what the load management granted (0 while paused);
	// nil = this plug is not part of the current decision at all.
	AllocatedKw *float64 `json:"allocated_kw,omitempty"`
	// Reason / ReasonText are the allocator's machine word and its German
	// sentence (see lastmgmt.Text).
	Reason     string `json:"reason,omitempty"`
	ReasonText string `json:"reason_text,omitempty"`
	// NeedKw is the surplus a plug waiting for ReasonNoSurplus needs before
	// the sun may start it (kW); 0 = not waiting for surplus.
	NeedKw float64 `json:"need_kw,omitempty"`
	// NextTurnMs is when a waiting plug is estimated to get its turn (0 = not
	// computable, and then the surface must say nothing).
	NextTurnMs int64 `json:"next_turn_ms,omitempty"`
	// PowerKw / EnergyKwh / SocPct are what the station MEASURED. Absent =
	// not reported, never a fabricated 0.
	PowerKw   *float64 `json:"power_kw,omitempty"`
	EnergyKwh *float64 `json:"energy_kwh,omitempty"`
	SocPct    *float64 `json:"soc_pct,omitempty"`
	// CommandStatus / Readback carry the station's own answers: an accepted
	// command is not a command in force.
	CommandStatus string `json:"command_status,omitempty"`
	Readback      string `json:"readback,omitempty"`
	ReadbackNote  string `json:"readback_note,omitempty"`
	SessionSince  int64  `json:"session_since_ms,omitempty"`
	// Phases is the phase count of a plug that may switch between one and
	// three phases (0 = fixed wiring); PhaseNote names a switch that is held
	// back by its pacing.
	Phases    int    `json:"phases,omitempty"`
	PhaseNote string `json:"phase_note,omitempty"`
	// LimitIgnored is true while this plug is judged as drawing over its
	// charging limit for minutes on end (lastmgmt.LimitWatch).
	LimitIgnored bool `json:"limit_ignored,omitempty"`
	// SessionKwh is the RUNNING session's own delivered energy (the cumulative
	// register minus its reading at StartTransaction). nil = no session, no
	// register, or a register that moved backwards - never a fabricated 0.
	SessionKwh *float64 `json:"session_kwh,omitempty"`
	// MeteredAtMs is when the station last reported MeterValues for this plug.
	// It is the AGE of PowerKw/EnergyKwh/SocPct: a value without it could be
	// minutes old and still read as current. 0 = never metered.
	MeteredAtMs int64 `json:"metered_at_ms,omitempty"`
	// TagRef is the PSEUDONYM of the card that started the running session
	// (Verbrauchsmanagement v1 / P7). Empty = no session, or a station that
	// authorised without a tag. It is the box's OWN pseudonym - the plaintext
	// idTag stays inside the process, here as everywhere.
	TagRef string `json:"tag_ref,omitempty"`
	// Boost is true while this plug's „Jetzt voll laden" is running: the value
	// was formed WITHOUT the source cap and may contain grid power. The
	// surface SAYS so - a full charge nobody asked for would be a silent
	// break of the customer's own priority.
	Boost bool `json:"boost,omitempty"`
	// HandPaused is true while this plug's „Laden pausieren" is running (P3b):
	// VoltPilot holds THIS charge at 0 kW because the customer asked it to.
	// It is a SEPARATE field from Boost on purpose - the two say opposite
	// things, and one flag for „an override runs" would let a surface put
	// „lädt voll" over a charge it just stopped.
	HandPaused bool `json:"hand_paused,omitempty"`
}

// NativeCapabilities is what Layer 1 can hand to the device itself: the intents
// it holds a certified lever for, whether that lever honours window bounds, and
// whether it writes persistent memory (the §6.6 write budget).
type NativeCapabilities struct {
	Intents    []string `json:"intents"`
	Window     bool     `json:"window"`
	Persistent bool     `json:"persistent"`
}

// HochlastInfo is one import window as the box judges it.
type HochlastInfo struct {
	State       string    `json:"state"`
	WindowStart time.Time `json:"window_start"`
	WindowEnd   time.Time `json:"window_end"`
	LimitKw     float64   `json:"limit_kw"`
}
