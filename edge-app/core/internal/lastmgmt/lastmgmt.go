// Package lastmgmt is the PURE load-management core of the OCPP charge-point
// feature (Konzept `vp-ocpp-lastmgmt-konzept-w4` §4.1): given a site charging
// budget and the running charge sessions, it decides how many kW each session
// may draw. It has no I/O, no clock of its own (every time-dependent function
// takes its `now`) and no OCPP import — the `Tagesprotokoll`/`FleetPflege`/
// `otaapply` discipline of the house, so every rule below is provable without
// a websocket, a station or a container.
//
// The four rules, and why each exists:
//
//   - WATER FILLING with floors: everyone charging shares the budget equally,
//     clamped to their own [min, max]. A head that cannot use its share hands
//     the rest back (a 3.7 kW car on a 50 kW share does not waste 46 kW).
//   - PAUSE INSTEAD OF STARVE: below a session's minimum nothing is allocated
//     at all. This is the D4 `power_ranges_kw` discipline on n vehicles — a
//     value between 0 and the minimum is not a slower charge, it is a charge
//     that never starts, so the budget would be spent on nothing.
//   - ROTATION: when the budget cannot serve everyone, who waits CHANGES on a
//     fixed cadence, so no vehicle stands forever.
//   - VORRANG (Captain decision): a priority charge point is served to its
//     full demand FIRST, and the rest share what remains — fairly, including
//     rotation. It is a rank ABOVE the fairness, never a bypass of a limit.
//
// ⚠ Mindestleistung and Ausfall-Profil are TWO different quantities and are
// kept apart on purpose (Mockups §2.8). The Mindestleistung (MinKw here) is
// ALLOCATION POLICY: below it we pause rather than starve. The Ausfall-Profil
// (SafeDefault below) is EMERGENCY OPERATION: what a station is allowed to do
// when the box is silent. Setting them equal makes the fallback arithmetic
// impossible — the emergency share must be small enough that ALL connectors
// running it simultaneously still fit under the connection limit, while the
// minimum must be large enough to actually move a car.
package lastmgmt

import (
	"math"
	"sort"
	"time"
)

// Reason vocabulary. Machine-readable, so no surface ever has to search a
// German sentence for keywords (the `target_verdict`-next-to-`state` rule);
// the German text lives next to it in Text() and nowhere else.
const (
	// ReasonCharging: the session has an allocation and may draw it.
	ReasonCharging = "laedt"
	// ReasonBudget: the budget cannot serve everyone right now; this session
	// waits its turn. NextTurnAt says when, when that is computable.
	ReasonBudget = "wartet_budget"
	// ReasonNoBudget: there is no charging budget at all (not configured, or
	// the building has eaten it). Named separately because the operator lever
	// is a different one.
	ReasonNoBudget = "kein_budget"
	// ReasonNoSurplus: the PHYSICAL budget would serve this session - the
	// SOURCE lane does not (Stufe 4). Named separately from ReasonBudget
	// because the lever is a different one: this is the customer's own
	// Ueberschuss-Priorität, not a full connection.
	ReasonNoSurplus = "kein_ueberschuss"
	// ReasonBelowMinimum: even the WHOLE budget is below this session's own
	// minimum useful power. Not a queue problem — the site is too small for
	// this charge point, and saying "wait" would be a promise nobody can keep.
	ReasonBelowMinimum = "unter_mindestleistung"
	// ReasonPlan: the CLOUD PLAN holds this charge point at 0 for this slot
	// (Verbrauchsmanagement v1 / K3 - the arbitration bridge, Session.CapKw).
	// Named separately from every budget word because the lever is a different
	// one again: it is the customer's own Steuerart, not a full connection.
	ReasonPlan = "plan"
	// ReasonRule: a RULE or a HANDEINGRIFF holds this charge point at 0 (K3,
	// the same bridge from a flow/override holder). Two words rather than one,
	// because "der Fahrplan" and "Ihre Regel" send a customer to two different
	// places.
	ReasonRule = "regel"
	// ReasonManual: a HANDEINGRIFF of this customer holds exactly THIS charge
	// at 0 („Laden pausieren", Verbrauchsmanagement v1 / P3b, Entscheid E5).
	//
	// ⚠ It is its OWN word next to ReasonRule, and that is not cosmetics: the
	// lever is a different one. „Eine Regel hält diese Säule" sends a customer
	// to the rule editor; this one is their own hand on this one charge, and
	// the way back is the „Automatik fortsetzen" one tap away in the same row.
	ReasonManual = "handeingriff"
	// ReasonNoSession is NOT an allocation: a car is plugged in (the station
	// reports Charging, SuspendedEV or SuspendedEVSE) but the box knows no
	// transaction on that connector - so there is nothing to allocate, boost
	// or pause, and „Smart" cannot charge it either. Seen at a pilot site: the
	// station reconnected exactly when the charge began, its refused start was
	// ended and never retried while the car stayed plugged in. The way out is
	// the customer's: unplug and plug in again (NoSessionText). The box
	// reports it next to the connector (agent.ocppInfo); the portal reads the
	// same case from older boxes' fields (`ladeRegel.ts`).
	ReasonNoSession = "kein_ladevorgang"
	// ReasonPhaseFull: one phase of the house connection has less than the 6 A
	// an AC vehicle needs left (phasenschutz.go).
	ReasonPhaseFull = "phase_voll"
)

// NoSessionText is the sentence of ReasonNoSession - the box's refusal of a
// boost or pause on such a connector says the same.
const NoSessionText = "Die Wallbox hat für dieses Auto keinen Ladevorgang begonnen. Stecker kurz ziehen und wieder einstecken."

// Text renders the customer-facing German sentence for a reason. Unknown
// reasons yield "" — a word we do not understand must not become a sentence.
func Text(reason string) string {
	switch reason {
	case ReasonCharging:
		return "lädt"
	case ReasonBudget:
		return "wartet — Budget vergeben"
	case ReasonNoBudget:
		return "wartet — zurzeit steht keine Ladeleistung zur Verfügung"
	case ReasonNoSurplus:
		return "wartet — kein Überschuss"
	case ReasonBelowMinimum:
		return "wartet — die verfügbare Leistung reicht für diesen Ladepunkt nicht aus"
	case ReasonPlan:
		return "pausiert — der Fahrplan lädt diese Säule gerade nicht"
	case ReasonRule:
		return "pausiert — eine Regel oder ein Handeingriff hält diese Säule"
	case ReasonManual:
		return "pausiert — Handeingriff"
	case ReasonNoSession:
		return NoSessionText
	case ReasonPhaseFull:
		return "wartet, eine Phase am Hausanschluss ist voll"
	}
	return ""
}

// TextFor is Text with the customer's SOURCE choice named where the sentence
// is ABOUT that choice (Mockups §2b: „wartet — kein Überschuss (Ihre
// Priorität: Nur Sonnenstrom)"). Naming the lever in the sentence that blocks
// is the same discipline as otaapply's Blocker/reason pair: a waiting vehicle
// whose owner cannot see WHICH of their own settings holds it is a riddle.
func TextFor(reason string, policy SurplusPolicy) string {
	base := Text(reason)
	if base == "" || reason != ReasonNoSurplus {
		return base
	}
	return base + " (Ihre Priorität: " + PolicyText(policy) + ")"
}

// AllocationText is TextFor for one allocation: a vehicle the sun cannot
// START names what it needs (W-11, Audit vp-ocpp-haushalt-audit) - „kein
// Überschuss" over 2 kW of sun reads like a defect when the wallbox simply
// needs 4,1 kW. The machine word stays `kein_ueberschuss`, so every surface
// that keys on it is unchanged; only the sentence says more.
func AllocationText(a Allocation, policy SurplusPolicy) string {
	if a.Reason == ReasonNoSurplus && a.NeedKw > 0 {
		return "wartet — für die Wallbox reicht die Sonne gerade nicht (braucht " + kwText(a.NeedKw) + " kW)"
	}
	return TextFor(a.Reason, policy)
}

// Session is ONE claimant on the budget: one connector with a live
// transaction. One connector = one vehicle (Konzept §3.5).
type Session struct {
	// Key identifies the claimant stably across decisions
	// ("<chargePointId>#<connectorId>").
	Key string
	// Priority marks a Vorrang charge point.
	Priority bool
	// MinKw is the minimum useful charging power. Below it we pause instead of
	// allocating: a value between 0 and the minimum starts no charge at all.
	MinKw float64
	// MaxKw is this connector's ceiling (station rating, cable, operator cap).
	MaxKw float64
	// FloorKw is the PHYSICAL lowest charging power of this connector: 6 A on
	// every wired phase (ChargeFloorKw - 1,4 kW single-phase, 4,1 kW
	// three-phase). Below it an AC vehicle does not charge slower, it does
	// not charge at all - or the station takes 6 A anyway and the rest comes
	// from the grid (W-11, Audit vp-ocpp-haushalt-audit). It binds ON TOP of
	// MinKw / the site minimum and is never clamped away by them. 0 = not
	// known, and then the configured minimum alone applies (byte-for-byte
	// the behaviour before).
	FloorKw float64
	// HeldKw is set when the connector does not keep its limit (LimitWatch):
	// what it is measured drawing. The others get only what is left beside it;
	// it is still allocated a limit, which keeps testing it. nil = it obeys.
	HeldKw *float64
	// Since is when this session became a claimant. It is the fairness anchor:
	// the queue order is by arrival, then rotated.
	Since time.Time
	// BoostUntil is the „Jetzt voll laden"-Übersteuerung (Stufe 4, Mockups
	// §2b): while it lies in the future this session is EXEMPT FROM THE SOURCE
	// CAP and may draw grid power.
	//
	// ⚠ It exempts from the ECONOMY, never from the PHYSICS. It changes
	// neither the Vorrang rank nor any budget: the connection limit, the
	// engineering margin, §14a and the failsafe bind a boosted session exactly
	// like every other one - which is what the dialog's fourth consequence
	// promises. The zero value = no override.
	BoostUntil time.Time
	// PauseUntil is the SIBLING of BoostUntil („Laden pausieren", P3b): while
	// it lies in the future this session is held at 0 kW with ReasonManual.
	//
	// ⚠ It is a RESTRICTION, so it composes with everything above it by being
	// the tightest: it never raises a limit, never frees anything from the
	// source lane and never touches another session. Every OTHER charge on the
	// site allocates byte-for-byte as it would without it - which is exactly
	// what the dialog's consequence list promises.
	//
	// ⚠ Boost and pause are MUTUALLY EXCLUSIVE by construction (the box keeps
	// ONE entry per connector), so there is no "both" case to arbitrate. Were
	// one ever set anyway, the pause wins: a customer who asked for a stop must
	// get a stop.
	PauseUntil time.Time

	// --- Verbrauchsmanagement v1 / P5 -----------------------------------
	//
	// Source is THIS station's own source lane (`charge_points[].source`).
	// "" = follow Input.Policy, which is byte-for-byte the behaviour before
	// P5 - a site whose customer never chose per station allocates exactly as
	// it did. The lane BUDGET stays a site-wide quantity (one sun, one
	// measurement, one pool); this field only decides how THIS session
	// relates to it.
	Source SurplusPolicy
	// SourceExempt frees this session from the SOURCE lane, never from the
	// physics - the K3 arbitration bridge sets it for a holder from class
	// deadline-fallback upwards (a due deadline, the plan, a rule, a
	// Handeingriff). It is exactly the mechanism the boost already uses; the
	// connection limit, the engineering margin, §14a and the failsafe bind an
	// exempt session like every other one.
	SourceExempt bool
	// CapKw is an EXTERNAL, RESTRICT-ONLY ceiling handed down by the K3
	// bridge: the arbitration holder's granted limit_kw. nil = no holder, and
	// then nothing about this session changes. It can only ever LOWER MaxKw.
	//
	// ⚠ 0 is a VALUE, not an absence: it means "this session must not charge
	// now" and pauses it with CapReason. That is why it is a pointer.
	CapKw *float64
	// CapReason is the machine word for a cap-induced pause (ReasonPlan /
	// ReasonRule). Empty falls back to ReasonRule - a pause we cannot name is
	// still a pause somebody has to be able to explain.
	CapReason string

	// --- Verbrauchsmanagement v1 / P6 -----------------------------------
	//
	// Rank is this session's POSITION in the customer's Rangliste
	// (`charge_points[].rank`, 1 = served first). 0 = UNRANKED, and that is
	// the compatibility promise of the whole Paket: with no session carrying
	// a rank this file allocates byte for byte as it did before P6.
	//
	// ⚠ EQUAL RANKS ARE EQUALS, and they ROTATE among themselves - that is
	// what makes a rank honest. The cloud gives the stations the customer
	// left side by side in one row the SAME rank, so a rank never claims an
	// order nobody chose (RanglisteProjektion's Säulen-Gruppe).
	Rank int
	// BeforeStorage says this session sits ABOVE the battery in that same
	// Rangliste: it draws from the WHOLE measured surplus
	// (Input.SourceBudgetAboveStorageKw), not from what the battery left over.
	//
	// ⚠ It is derived in the agent from `rank < storage_rank`, with the
	// site-wide StoragePriority as the fallback for an unranked site - so a
	// site that never ordered anything behaves exactly as it did.
	BeforeStorage bool

	// Ranges are the achievable bands of a charge point that may switch
	// between one and three phases (phases.go). The zero value = one
	// continuous band [minimum, MaxKw], byte-for-byte the behaviour before.
	Ranges Bands

	// --- „Sonne + Speicher" (06.10.2026, release.go) --------------------
	//
	// StorageRelease says THIS session runs „Sonne + Speicher"
	// (`charge_points[].storage_release` on top of the lane word
	// `nur_sonne`). It only matters while the input carries a release
	// verdict: with Input.StorageReleaseKw it may reach the WHOLE surplus plus
	// the released battery power, with Input.StorageFirst it is served after
	// the battery; with neither it is exactly the „Nur Sonne" session its lane
	// word says - byte-for-byte the behaviour of a box without this file.
	StorageRelease bool
}

// boosted reports whether this session's „Jetzt voll laden" is still running.
func (s Session) boosted(now time.Time) bool {
	return !s.BoostUntil.IsZero() && s.BoostUntil.After(now)
}

// pausedByHand reports whether this session's „Laden pausieren" is running.
func (s Session) pausedByHand(now time.Time) bool {
	return !s.PauseUntil.IsZero() && s.PauseUntil.After(now)
}

// capped is MaxKw after the K3 bridge's restrict-only ceiling. It never
// raises: a cap above the connector's own ceiling changes nothing.
func (s Session) capped() float64 {
	if s.CapKw == nil {
		return s.MaxKw
	}
	c := math.Max(0, *s.CapKw)
	if s.MaxKw > 0 && s.MaxKw < c {
		return s.MaxKw
	}
	return c
}

// capPauses reports whether the bridge's cap forbids charging altogether.
func (s Session) capPauses() bool {
	return s.CapKw != nil && *s.CapKw <= 1e-9
}

// capReason names the cap-induced pause; an unnamed one is still a rule.
func (s Session) capReason() string {
	if s.CapReason == ReasonPlan || s.CapReason == ReasonRule || s.CapReason == ReasonManual || s.CapReason == ReasonNoBudget || s.CapReason == ReasonPhaseFull {
		return s.CapReason
	}
	return ReasonRule
}

// Settings are the operator-maintained facts of the site. In Stufe 0+1 they
// are STATIC (the box's own setup surface); Stufe 2 replaces HouseReserveKw
// with the measured connection point, which changes nothing here.
type Settings struct {
	// GridLimitKw is the Anschlussgrenze — the contractual/physical ceiling at
	// the connection point. 0 = not configured, and then nothing charges: a
	// budget we cannot justify is not a budget.
	GridLimitKw float64
	// HouseReserveKw is statically held back for the building. Stufe 2 swaps
	// this for the measured house load.
	HouseReserveKw float64
	// MarginPct is the engineering margin never allocated (Konzept §4.2): OCPP
	// is a seconds-scale loop and vehicles follow it slowly, so the budget is
	// deliberately not spent to the last kW. Default DefaultMarginPct.
	MarginPct float64
	// MinPowerKw is the site-wide Mindestleistung (see the package doc).
	MinPowerKw float64
	// RotationPeriod is how long a waiting vehicle waits before the queue turns.
	RotationPeriod time.Duration
	// MaxHouseLoadKw is the HIGHEST building load known for this site. It is
	// used for the Ausfall-Profil arithmetic (see SafeDefault) and, since
	// Stufe 2, as the blind assumption of the dynamic budget (see budget.go).
	MaxHouseLoadKw float64
	// StaticBudget switches the Stufe-2 dynamic budget OFF for this site: the
	// budget then comes from HouseReserveKw alone, whatever the connection
	// point measures.
	//
	// SurplusPolicy / StoragePriority are the Stufe-4 SOURCE choice of the
	// customer (see surplus.go). Their zero values are the intended defaults
	// ("Sonne zuerst" / "Speicher vor Auto"), so a site that never chose
	// behaves exactly as it did before Stufe 4.
	SurplusPolicy   SurplusPolicy
	StoragePriority StoragePriority
	// ⚠ The flag is deliberately NEGATIVE so its zero value is the intended
	// default ("use the measurement when there is one"). It needs no pointer
	// and no WithDefaults entry, so an operator's explicit "off" can never be
	// overwritten by a defaulting pass — and a site with no measurement is
	// byte-identical either way (budget.go's BudgetStatic branch).
	StaticBudget bool

	// --- Verbrauchsmanagement v1 / P6 -----------------------------------
	//
	// StorageRank is the BATTERY's own position in the customer's Rangliste
	// (`storage_rank` of the charging-config document). 0 = the customer never
	// ordered one, and then StoragePriority decides as it always did.
	//
	// ⚠ It lives HERE, next to StoragePriority, because it answers the same
	// question one notch finer: StoragePriority is the site-wide "cars or
	// battery first", StorageRank is where the battery sits when the customer
	// ordered every claimant individually.
	StorageRank int
	// Wallboxes are the NON-OCPP charge points (go-e/Modbus) the portal put
	// into the Ladepark-Rahmen (`wallboxes[]`). They are consumers of the E2
	// entity path, not OCPP stations - the allocator reaches them through a
	// VIRTUAL session and the existing consumer setpoint, never through OCPP.
	//
	// ⚠ nil and an EMPTY list are the same thing here: no wallbox takes part.
	Wallboxes []Wallbox
	// VehicleProfiles are the per-CARD source lanes (Verbrauchsmanagement v1 /
	// P7). They live in Settings because a profile IS a source choice - the
	// same kind of statement as SurplusPolicy, one level finer - and because
	// that puts them on the one path that is already PATCH-applied, validated
	// and persisted (`Apply` + lastmgmt.json).
	//
	// ⚠ THE ALLOCATOR NEVER READS THIS FIELD. It is resolved one layer up, in
	// the agent, where a session's pseudonym is known: `Decide` is handed
	// sessions that ALREADY carry their effective Source/MinKw, so every rule
	// below (sessionPolicy, splitExempt, allowsMinimum, effectiveMin) keeps
	// asking the SESSION and nothing here changes shape. That is the whole
	// reason P7 needs no new rule in this package.
	VehicleProfiles []VehicleProfile
	// MainFuseA is the main fuse in A while phase protection is on, 0 = off
	// (phasenschutz.go). Decide never reads it: the guard hands it a CapKw.
	MainFuseA float64
}

// Wallbox is ONE go-e/Modbus wallbox that takes part in the Ladepark-Rahmen
// (Verbrauchsmanagement v1 / P6, Konzept §4.3).
//
// ⚠ IT IS IDENTIFIED BY ITS ENTITY, never by an OCPP ChargePointId: a go-e is
// a CONSUMER entity of the v2 registry, and the box drives it through the
// arbiter's granted command. The whole point of this type is that the customer
// sees ONE "Ladepunkt" while the two protocols stay what they are.
type Wallbox struct {
	// EntityID is the v2 entity of this wallbox. It is the key everywhere:
	// the measurement, the granted command and the allocation all hang off it.
	EntityID string
	// Label is what the customer calls it. Display only.
	Label string
	// RatedKw / MinKw mirror the OCPP fields: 0 = unknown, and then the site
	// budget resp. the site-wide Mindestleistung applies.
	RatedKw float64
	MinKw   float64
	// Rank / Source mirror charge_points[]: 0 = unranked, "" = follow the
	// site-wide surplus policy.
	Rank   int
	Source SurplusPolicy
}

// WallboxKeyPrefix marks a virtual wallbox session in the allocator, so no
// allocation key can ever collide with an OCPP "<chargePointId>#<connector>".
// A ChargePointId may not contain "/" (the box's own form check), which is why
// this prefix can never be produced by a station.
const WallboxKeyPrefix = "wallbox/"

// WallboxKey is the allocator key of one wallbox.
func WallboxKey(entityID string) string { return WallboxKeyPrefix + entityID }

// WallboxEntityID is the inverse of WallboxKey; ok=false for any other key.
func WallboxEntityID(key string) (string, bool) {
	if len(key) <= len(WallboxKeyPrefix) || key[:len(WallboxKeyPrefix)] != WallboxKeyPrefix {
		return "", false
	}
	return key[len(WallboxKeyPrefix):], true
}

// VehicleProfile is one card's own source lane (P7). The key is the box's own
// pseudonym of the OCPP idTag (`csms.Session.TagRef`); the plaintext tag never
// reaches this package - or any other outside csms.
type VehicleProfile struct {
	TagRef string
	Name   string
	Source SurplusPolicy
	MinKw  float64
}

// Defaults. Every one of them is a starting point the operator may move; none
// of them is a physical fact.
const (
	DefaultMarginPct      = 10.0
	DefaultRotationPeriod = 15 * time.Minute
	// DefaultMinChangeKw / DefaultMinHoldTime pace the profile writes: a
	// station's charging profile is not free to rewrite (the Deye EEPROM
	// lesson, generalised — never hammer a device).
	DefaultMinChangeKw = 1.0
	DefaultMinHoldTime = 30 * time.Second
	// DefaultSourceMinRun / DefaultSourceMinPause: Mindestlauf 5 min,
	// Mindestpause 2 min (W-11, see Pacing.MinRun).
	DefaultSourceMinRun   = 5 * time.Minute
	DefaultSourceMinPause = 2 * time.Minute
	// FloorCurrentA is the lowest current an AC vehicle charges with
	// (IEC 61851-1) - the twin of ocppcontrol.MinChargeCurrentA, repeated
	// because this package imports nothing of OCPP.
	FloorCurrentA = 6.0
	// FloorVoltageV is the nominal line-neutral voltage of ChargeFloorKw when
	// the operator declared none.
	FloorVoltageV = 230.0
)

// ChargeFloorKw is the physical floor of a connector: FloorCurrentA on each of
// `phases` wired phases (6 A × 230 V × 3 = 4,14 kW; single-phase 1,38 kW). A
// voltage <= 0 means the nominal 230 V; phases <= 0 = not known, floor 0.
func ChargeFloorKw(phases int, voltageV float64) float64 {
	if phases <= 0 {
		return 0
	}
	if voltageV <= 0 {
		voltageV = FloorVoltageV
	}
	return math.Round(FloorCurrentA*voltageV*float64(phases)) / 1000
}

// WithDefaults fills the unset knobs. It never invents a GridLimitKw: without
// a configured connection limit the honest budget is zero.
func (s Settings) WithDefaults() Settings {
	if s.MarginPct <= 0 || s.MarginPct >= 100 {
		s.MarginPct = DefaultMarginPct
	}
	if s.RotationPeriod <= 0 {
		s.RotationPeriod = DefaultRotationPeriod
	}
	if s.MinPowerKw < 0 {
		s.MinPowerKw = 0
	}
	s.SurplusPolicy = NormalizePolicy(s.SurplusPolicy)
	s.StoragePriority = NormalizeStorage(s.StoragePriority)
	return s
}

// BudgetKw is the charging budget.
//
// ⚠ The order of operations is the approved one and it is NOT commutative:
// the engineering margin comes off the CONNECTION LIMIT first, and only what
// is left after the building gets shared out (Mockups §1: 277 kW → nie über
// 249 kW geplant → Ladebudget 249 − 167 = 82 kW). Applying the margin to the
// remainder instead would hand the building's share of the margin back to the
// cars — on the mockups' own scenario that is 99 kW instead of 82 kW, i.e. a
// third car charging that must not be. The margin protects the CONNECTION, so
// it is taken at the connection.
func (s Settings) BudgetKw() float64 {
	s = s.WithDefaults()
	return budgetUnder(s.GridLimitKw, s)
}

// Allocation is what ONE session may draw.
type Allocation struct {
	Key    string  `json:"key"`
	Kw     float64 `json:"kw"`
	Paused bool    `json:"paused"`
	Reason string  `json:"reason"`
	// NextTurnAt is an ESTIMATE of when a waiting session gets its turn,
	// computed from the rotation cadence and the current queue. Zero = not
	// computable (the queue would have to change first) — never a made-up time.
	NextTurnAt time.Time `json:"next_turn_at,omitzero"`
	// Boost is true while this session's „Jetzt voll laden" is running: the
	// value was formed WITHOUT the source cap and may therefore contain grid
	// power. The surface says so - a full charge nobody asked for would be a
	// silent break of the customer's own priority.
	Boost bool `json:"boost,omitempty"`
	// Phases is the band a charging session with Ranges runs in (1 or 3);
	// 0 = paused, or a session without bands.
	Phases int `json:"phases,omitempty"`
	// ChangedAt is when this VALUE last changed. It carries the pacing across
	// decisions; the executor refreshes the profile on its own cadence
	// regardless (the dead-man's switch needs the refresh).
	ChangedAt time.Time `json:"changed_at,omitzero"`
	// HoldUntil is the instant before which the SOURCE lane may not switch
	// this session (W-11, Pacing.MinRun / MinPause): set when the lane starts
	// a charge (+MinRun) or stops a run it started (+MinPause), carried while
	// that state lasts - also once it passed. Zero = nothing held - an exempt
	// session, a pause with another reason, a site without a lane.
	HoldUntil time.Time `json:"hold_until,omitzero"`
	// NeedKw is the minimum a session paused for ReasonNoSurplus would need
	// while SOME surplus is there, just not enough (W-11). 0 = no sun at
	// all, or another reason. AllocationText names it.
	NeedKw float64 `json:"need_kw,omitempty"`
	// StartKw is the surplus a session paused for ReasonNoSurplus needs before
	// the sun may start it - set with or without any sun at all, unlike NeedKw,
	// which only changes the sentence. It is what the portal shows as
	// „Start ab X kW".
	StartKw float64 `json:"start_kw,omitempty"`
}

// StartKw is the surplus one plug needs before „Nur Sonnenstrom" may start it:
// the same minimum the allocator admits a session at.
func StartKw(s Session, set Settings) float64 { return effectiveMin(s, set) }

// Plan is one decision over the whole site.
type Plan struct {
	// BudgetKw is the usable budget the decision worked with.
	BudgetKw float64 `json:"budget_kw"`
	// SourceBudgetKw is the ECONOMIC cap the decision worked with (Stufe 4:
	// the surplus lane). nil = no source cap - either „Schnell laden" or a
	// site without the measurement to prove one.
	SourceBudgetKw *float64 `json:"source_budget_kw,omitempty"`
	// SourceBudgetAboveStorageKw is the same lane read ABOVE the battery (P6).
	// It equals SourceBudgetKw whenever no station sits above the storage, so
	// a surface can render it without a special case.
	SourceBudgetAboveStorageKw *float64 `json:"source_budget_above_storage_kw,omitempty"`
	// AllocatedKw is the sum of the allocations. It is <= BudgetKw by
	// construction; the difference is head room, not an error.
	AllocatedKw float64 `json:"allocated_kw"`
	// SourceAllocatedKw is the part of AllocatedKw that came OUT of the source
	// lane - i.e. what the sun is covering right now. It is a STANDORT
	// statement, never a per-vehicle solar quota (Mockups §1a: electricity is
	// not labelled at the hub). 0 without a source lane.
	SourceAllocatedKw float64      `json:"source_allocated_kw,omitempty"`
	Allocations       []Allocation `json:"allocations"`
	// StorageReleaseKw is the battery power the decision offered to
	// „Sonne + Speicher" sessions beyond the whole surplus (nil = no release),
	// StorageReleaseUsedKw how much of it the allocation actually handed out -
	// a STANDORT figure like SourceAllocatedKw, never a per-vehicle quota.
	StorageReleaseKw     *float64 `json:"storage_release_kw,omitempty"`
	StorageReleaseUsedKw float64  `json:"storage_release_used_kw,omitempty"`
}

// Get returns the allocation for a key.
func (p Plan) Get(key string) (Allocation, bool) {
	for _, a := range p.Allocations {
		if a.Key == key {
			return a, true
		}
	}
	return Allocation{}, false
}

// Pacing bounds how often an allocation's VALUE may move.
type Pacing struct {
	// MinChangeKw: a smaller increase is not worth a profile write.
	MinChangeKw float64
	// MinHold: how long a value is held before a small increase is accepted
	// anyway.
	MinHold time.Duration
	// MinRun / MinPause damp the SOURCE lane's on/off (W-11): a charge the sun
	// started keeps its minimum for MinRun even when a cloud takes the surplus
	// away, and a charge the missing sun paused waits MinPause before the sun
	// may start it again. Without them a passing cloud switched a vehicle on
	// and off every 20 s.
	//
	// ⚠ Only the ECONOMIC pause is damped. Budget, §14a, a cap of the plan or
	// a rule, a Handeingriff and the failsafe go through at once - a
	// protection you postpone is not one. During MinRun the minimum may come
	// from the grid, at most MinRun after the start (Captain-Entscheid W-11).
	MinRun   time.Duration
	MinPause time.Duration
}

// WithDefaults fills the unset pacing knobs.
func (p Pacing) WithDefaults() Pacing {
	if p.MinChangeKw <= 0 {
		p.MinChangeKw = DefaultMinChangeKw
	}
	if p.MinHold <= 0 {
		p.MinHold = DefaultMinHoldTime
	}
	if p.MinRun <= 0 {
		p.MinRun = DefaultSourceMinRun
	}
	if p.MinPause <= 0 {
		p.MinPause = DefaultSourceMinPause
	}
	return p
}

// Input is everything one decision needs.
type Input struct {
	Settings Settings
	Sessions []Session
	Pacing   Pacing
	// Previous is the last decision, for pacing continuity. nil on the first.
	Previous *Plan
	// BudgetKw overrides the budget derived from Settings. It is how Stufe 2
	// hands in the MEASURED budget (see budget.go) and how the executor
	// subtracts the share it holds back for stations it cannot reach. nil =
	// derive it from the settings, which is exactly Stufe 1.
	BudgetKw *float64
	// SourceBudgetKw is the ECONOMIC cap of the SOURCE lane (Stufe 4,
	// surplus.go): how many of the budget's kilowatts may come from the
	// customer's chosen source. nil = no source cap, and then this whole file
	// behaves byte-for-byte as it did in Stufe 1-3.
	//
	// ⚠ The two caps COMPOSE most-restrictive-wins and neither can widen the
	// other: BudgetKw protects the connection, SourceBudgetKw honours the
	// customer's priority.
	SourceBudgetKw *float64
	// SourceBudgetAboveStorageKw is the SECOND reading of the same lane
	// (Verbrauchsmanagement v1 / P6, Konzept §5): the WHOLE measured surplus,
	// before the battery took its share (`Surplus().TotalKw`). Only a session
	// marked BeforeStorage draws from it; everybody else keeps drawing from
	// SourceBudgetKw, which is the site's own storage-priority reading.
	//
	// ⚠ IT IS ONE PHYSICAL QUANTITY READ TWICE, NOT TWO POOLS. Every
	// source-bound allocation decrements BOTH counters, so the sum of what the
	// vehicles take can never exceed the whole surplus - the split only
	// decides WHO may reach past the battery. nil = no split (and then a
	// BeforeStorage session simply follows SourceBudgetKw), which is exactly
	// the pre-P6 behaviour.
	SourceBudgetAboveStorageKw *float64
	// SourceAllowsMinimum is the „Sonne zuerst"-concession: a session whose
	// MINIMUM does not fit into the source lane is still admitted at that
	// minimum, covered from the physical budget. „Nur Sonnenstrom" leaves it
	// false and the session waits instead.
	SourceAllowsMinimum bool
	// Policy is the customer's source choice. It is the SITE-wide lane every
	// session follows unless it declared one of its own (Session.Source), and
	// it is carried so a paused session's German sentence can NAME the lever.
	Policy SurplusPolicy
	// SourceBlind reports that the lane above could NOT be proven from a
	// measurement (Verbrauchsmanagement v1 / P5). It only ever matters while a
	// lane exists at all, which blind only does for „Nur Sonnenstrom" - and
	// there it is what lets a `sonne_zuerst` station on the SAME site keep
	// failing open, exactly as it does today when it is the only policy.
	SourceBlind bool
	// --- „Sonne + Speicher" (release.go) --------------------------------
	//
	// StorageReleaseKw is the battery power a StorageRelease session may take
	// BEYOND the whole surplus (ReleaseVerdict.Kw while Active). nil = no
	// release. It is the FOURTH reading of the ONE lane - every source-bound
	// allocation decrements it like the other three, so the release is
	// handed out at most once across all sessions.
	StorageReleaseKw *float64
	// StorageFirst: the battery floor is known and the SoC is at or below it
	// - StorageRelease sessions read the lane BELOW the battery
	// (SourceBudgetBelowStorageKw), whatever the site's priority.
	StorageFirst bool
	// SourceBudgetBelowStorageKw is that reading (SurplusVerdict.BelowStorageKw).
	SourceBudgetBelowStorageKw *float64
	Now                        time.Time
}

// Decide is THE allocation. Deterministic: the same input yields the same plan,
// down to the ordering.
func Decide(in Input) Plan {
	var held []Session
	var free []Session
	for _, s := range in.Sessions {
		if s.HeldKw != nil {
			held = append(held, s)
		} else {
			free = append(free, s)
		}
	}
	if len(held) == 0 {
		return decide(in)
	}
	// First as if everybody obeyed: that is the limit a held connector gets.
	asIfAll := decide(in)
	reserved := 0.0
	own := []Allocation{}
	ownKw := 0.0
	for _, s := range held {
		a, _ := asIfAll.Get(s.Key)
		own = append(own, a)
		ownKw += a.Kw
		// Never less than its own limit: it may use that at any moment.
		reserved += math.Max(*s.HeldKw, a.Kw)
	}
	less := func(p *float64) *float64 {
		if p == nil {
			return nil
		}
		v := math.Max(0, *p-reserved)
		return &v
	}
	budget := in.Settings.WithDefaults().BudgetKw()
	if in.BudgetKw != nil {
		budget = *in.BudgetKw
	}
	rest := in
	rest.Sessions = free
	rest.BudgetKw = less(&budget)
	rest.SourceBudgetKw = less(in.SourceBudgetKw)
	rest.SourceBudgetAboveStorageKw = less(in.SourceBudgetAboveStorageKw)
	rest.SourceBudgetBelowStorageKw = less(in.SourceBudgetBelowStorageKw)
	plan := decide(rest)
	// The plan keeps reporting the site's budgets, not the remainder.
	plan.BudgetKw = asIfAll.BudgetKw
	plan.SourceBudgetKw = asIfAll.SourceBudgetKw
	plan.SourceBudgetAboveStorageKw = asIfAll.SourceBudgetAboveStorageKw
	plan.Allocations = append(plan.Allocations, own...)
	sort.Slice(plan.Allocations, func(i, j int) bool { return plan.Allocations[i].Key < plan.Allocations[j].Key })
	plan.AllocatedKw = round3(plan.AllocatedKw + ownKw)
	return plan
}

// decide allocates among sessions that all keep their limit.
func decide(in Input) Plan {
	set := in.Settings.WithDefaults()
	pacing := in.Pacing.WithDefaults()
	budget := set.BudgetKw()
	if in.BudgetKw != nil {
		budget = round3(math.Max(0, *in.BudgetKw))
	}

	// The SOURCE lane (Stufe 4). nil = no economic cap at all, and then every
	// line below behaves byte-for-byte as it did in Stufe 1-3.
	var srcBudget, aboveBudget float64
	srcActive := in.SourceBudgetKw != nil
	plan := Plan{BudgetKw: budget, Allocations: []Allocation{}}
	if srcActive {
		srcBudget = round3(math.Max(0, *in.SourceBudgetKw))
		v := srcBudget
		plan.SourceBudgetKw = &v
		// The ABOVE-STORAGE reading of the same lane (P6). It can never be
		// SMALLER than the site reading - it is the same surplus before the
		// battery took its share - so a document that says otherwise is
		// clamped rather than believed.
		aboveBudget = srcBudget
		if in.SourceBudgetAboveStorageKw != nil {
			aboveBudget = round3(math.Max(srcBudget, math.Max(0, *in.SourceBudgetAboveStorageKw)))
		}
		a := aboveBudget
		plan.SourceBudgetAboveStorageKw = &a
	}
	// „Sonne + Speicher": two more readings of the same lane. The one BELOW
	// the battery can never exceed the site reading, the one WITH the battery
	// release never falls below the whole surplus - a document that says
	// otherwise is clamped rather than believed, like the above reading.
	var belowBudget, storageBudget float64
	releaseActive := srcActive && in.StorageReleaseKw != nil && *in.StorageReleaseKw > 0
	storageFirst := srcActive && in.StorageFirst && in.SourceBudgetBelowStorageKw != nil
	if storageFirst {
		belowBudget = round3(math.Min(srcBudget, math.Max(0, *in.SourceBudgetBelowStorageKw)))
	}
	if releaseActive {
		storageBudget = round3(aboveBudget + *in.StorageReleaseKw)
		r := round3(*in.StorageReleaseKw)
		plan.StorageReleaseKw = &r
	}
	if len(in.Sessions) == 0 {
		return plan
	}

	// 1) A stable base order: arrival first, then key. Everything downstream
	//    is a permutation of this, so two boxes with the same facts decide the
	//    same way.
	sessions := append([]Session(nil), in.Sessions...)
	sort.Slice(sessions, func(i, j int) bool {
		if !sessions[i].Since.Equal(sessions[j].Since) {
			return sessions[i].Since.Before(sessions[j].Since)
		}
		return sessions[i].Key < sessions[j].Key
	})

	// 2) THE RANGLISTE (P6). Sessions are partitioned by their RANK and the
	//    groups are served in that order. Two things make this the honest
	//    generalisation of Vorrang rather than a replacement:
	//
	//    - A session WITHOUT a rank keeps the old two-group reading: the
	//      Vorrang set first (rankLegacyPriority), everybody else last
	//      (rankUnranked). With no rank anywhere the partition below is
	//      byte-for-byte the two groups this file always had.
	//    - EQUAL RANKS ARE EQUALS. The cloud gives stations the customer left
	//      side by side in one row the same rank, so rotation - the mechanism
	//      that keeps a waiting vehicle from standing forever - applies WITHIN
	//      each rank group.
	//
	//    ⚠ The legacy Vorrang group is the ONE group that does NOT rotate, and
	//    that is deliberate: „Vorrang" is a standing statement of the operator
	//    („diese Säulen gewinnen immer, in Ankunftsreihenfolge"), never a
	//    position in a list, and P6 does not change what it means. An explicit
	//    RANK is a position, and equal positions rotate.
	epoch := rotationEpoch(in.Now, set.RotationPeriod)
	groups := rankGroups(sessions, epoch)
	queue := make([]Session, 0, len(sessions))
	for _, g := range groups {
		queue = append(queue, g.members...)
	}

	// 3) Each rank is served FIRST and to its FULL demand, then the next one
	//    shares what is left (Captain decision; Mockups §2b wording: "Vorrang-
	//    Säulen bekommen zuerst ihre volle Leistung — alle anderen teilen sich
	//    fair den Rest"). It is a rank above the fairness, never a bypass of a
	//    limit: every group is itself water-filled and itself capped by the
	//    budget, so a top-ranked station can no more overshoot the connection
	//    than any other. The consequence — a big top-ranked station makes the
	//    others wait longer — is real, and the surface is required to say so.
	//
	//    ⚠ Stufe 4 splits each rank ONCE MORE, into EXEMPT and BOUND. An
	//    exempt session (a boost, a K3 holder, „Schnell laden") does not
	//    compete for the source pool at all - and serving it first is exactly
	//    the "wirkt wie temporärer Vorrang mit Quelle-egal" the mockups
	//    promise (§2a), WITHOUT touching the rank itself. With no source lane
	//    the two sub-groups draw from one pool and the split is a no-op.
	give := map[string]float64{}
	pausedReason := map[string]string{}
	// ⚠ TWO sets, and keeping them apart is an honesty rule. `exemptOf` is who
	// drew from the physical pool (what SourceAllocatedKw must not count);
	// `boostOf` is who is running „Jetzt voll laden" (what the SURFACE says).
	// Since P5 those differ - a station on „Schnell laden" and a session the
	// K3 bridge freed are exempt without anybody having pressed a button, and
	// showing them as a boost would claim a full charge nobody asked for.
	exemptOf := map[string]bool{}
	boostOf := map[string]bool{}
	need := map[string]float64{}
	startKw := map[string]float64{}
	rest, srcRest, aboveRest := budget, srcBudget, aboveBudget
	belowRest, storageRest := belowBudget, storageBudget

	// The source lane's on/off damping (W-11, Pacing.MinRun/MinPause), read
	// from the previous decision - like pace(), so it needs no state of its own.
	prevOf := func(key string) (Allocation, bool) {
		if in.Previous == nil {
			return Allocation{}, false
		}
		return in.Previous.Get(key)
	}
	// ⚠ No Mindestlauf on a BLIND lane (without a measurement there is no sun
	// to claim, and missing PV never releases solar-only charging) and none
	// for a plug with phase bands: it has its own switch pacer and goes down
	// to one phase instead of holding three from the grid.
	runHeld := func(s Session) bool {
		old, ok := prevOf(s.Key)
		return ok && !in.SourceBlind && !s.Ranges.Any() && !old.Paused && old.Kw > 0 &&
			in.Now.Before(old.HoldUntil)
	}
	pauseHeld := func(s Session) (Allocation, bool) {
		old, ok := prevOf(s.Key)
		return old, ok && old.Paused && old.Reason == ReasonNoSurplus && in.Now.Before(old.HoldUntil)
	}
	// holdOf sets the next decision's hold. ⚠ Only the LANE's own switching
	// is held: a boost, a K3 holder or „Schnell laden" (exempt) never leave a
	// hold behind, so „Automatik fortsetzen" after a boost pauses at once, and
	// a vehicle that never ran (just plugged in, the lane still blind) starts
	// the moment the sun is there. A run the lane started keeps its HoldUntil
	// after it passed - that past stamp is what marks the run as the lane's
	// own, so only ITS stop earns a Mindestpause; a run of „Schnell laden"
	// that a newly chosen „Nur Sonne" stops (or a blind lane) restarts as soon
	// as the sun allows.
	holdOf := func(s Session, a Allocation, exempt bool) time.Time {
		if !srcActive || exempt || s.Ranges.Any() {
			return time.Time{}
		}
		old, ok := prevOf(a.Key)
		switch {
		case ok && old.Paused == a.Paused:
			if a.Paused && a.Reason != ReasonNoSurplus {
				return time.Time{}
			}
			return old.HoldUntil
		case !a.Paused:
			return in.Now.Add(pacing.MinRun)
		case a.Reason == ReasonNoSurplus && ok && !old.Paused && !old.HoldUntil.IsZero() && !in.SourceBlind:
			return in.Now.Add(pacing.MinPause)
		}
		return time.Time{}
	}

	// sourceRest is the lane a session may reach into: the site reading, or -
	// for a station the customer put ABOVE the battery - the whole surplus.
	// A „Sonne + Speicher" session reaches the whole surplus PLUS the battery
	// release while there is one, and only the reading below the battery
	// while it sits at its floor (release.go).
	sourceRest := func(s Session) float64 {
		if s.StorageRelease && releaseActive {
			return storageRest
		}
		if s.StorageRelease && storageFirst {
			return belowRest
		}
		if s.BeforeStorage {
			return aboveRest
		}
		return srcRest
	}
	// takeSource books a source-bound allocation. ⚠ It decrements EVERY
	// counter: they are one physical quantity read several times, so the
	// vehicles together can never take more than the whole surplus - plus,
	// with a release, the released battery power once.
	takeSource := func(kw float64) {
		srcRest = math.Max(0, srcRest-kw)
		aboveRest = math.Max(0, aboveRest-kw)
		belowRest = math.Max(0, belowRest-kw)
		storageRest = math.Max(0, storageRest-kw)
	}
	// lanesDiffer reports whether a group mixes sessions with different
	// lanes BECAUSE of „Sonne + Speicher". Only then does fill() serve the
	// group in tiers; every other group is filled exactly as before.
	lanesDiffer := func(adm []Session) bool {
		if !releaseActive && !storageFirst {
			return false
		}
		for _, s := range adm[1:] {
			if sourceRest(s) != sourceRest(adm[0]) {
				return true
			}
		}
		return false
	}

	// admit hands each session in a group its MINIMUM, or names why not.
	// exempt=true draws from the physical pool alone.
	admit := func(group []Session, exempt bool) []Session {
		var adm []Session
		for _, s := range group {
			minKw := effectiveMin(s, set)
			if s.Ranges.Any() && !s.pausedByHand(in.Now) && !s.capPauses() {
				// With bands the minimum is the smallest ACHIEVABLE value, and
				// a session whose ceiling or chosen minimum leaves no band at
				// all cannot charge - admitting it would allocate a value the
				// station turns into a pause anyway.
				m, ok := feasibleMin(s, chosenMin(s, in))
				if !ok {
					pausedReason[s.Key] = ReasonBelowMinimum
					if s.CapKw != nil {
						pausedReason[s.Key] = s.capReason()
					}
					continue
				}
				minKw = m
			}
			avail := rest
			if !exempt && srcActive && sourceRest(s) < avail {
				avail = sourceRest(s)
			}
			// ⚠ The K3 bridge's cap is checked FIRST and it is the only test
			// that can pause a session the physics would have served: a
			// holder that says 0 kW is a decision somebody made (the plan,
			// a rule, a Handeingriff), not a shortage - and naming it
			// „wartet — Budget vergeben" would send the customer to the wrong
			// lever entirely.
			// ⚠ The customer's OWN hand is checked before everything else,
			// including the K3 cap: both only ever pause, so the order decides
			// nothing but the WORD - and a pause somebody asked for by name
			// must be named after them, not after a plan they did not touch.
			if s.pausedByHand(in.Now) {
				pausedReason[s.Key] = ReasonManual
				continue
			}
			if s.capPauses() {
				pausedReason[s.Key] = s.capReason()
				continue
			}
			switch {
			case budget <= 0:
				pausedReason[s.Key] = ReasonNoBudget
			case budget+1e-9 < minKw:
				// Not a queue problem: even the WHOLE budget is below this
				// session's minimum. Saying "wait" would promise a turn that
				// never comes.
				pausedReason[s.Key] = ReasonBelowMinimum
			case s.FloorKw > 0 && !s.Ranges.Any() && s.capped()+1e-9 < s.FloorKw:
				// W-11: the ceiling lies below the physical floor - any value
				// under it is a pause at the station, so it is one here, named
				// after whoever set the ceiling.
				pausedReason[s.Key] = ReasonBelowMinimum
				if s.CapKw != nil && *s.CapKw+1e-9 < s.FloorKw {
					pausedReason[s.Key] = s.capReason()
				}
			case avail+1e-9 < minKw:
				// ⚠ The "Sonne zuerst"-concession: the SOURCE is short but the
				// connection is not, and the customer's policy allows a
				// running vehicle to keep its minimum from the grid rather
				// than stand still. It consumes the whole remaining source
				// lane and takes the rest from the physical budget.
				// ⚠ The Mindestlauf (W-11) takes the SAME path: a charge the
				// sun started within MinRun keeps its minimum through a cloud.
				if !exempt && srcActive && (allowsMinimum(s, in) || runHeld(s)) && rest+1e-9 >= minKw {
					takeSource(minKw)
					rest -= minKw
					give[s.Key] = minKw
					adm = append(adm, s)
					continue
				}
				if !exempt && srcActive && rest+1e-9 >= minKw {
					// The connection would serve this vehicle; the customer's
					// own source priority does not. A different lever, so a
					// different word.
					pausedReason[s.Key] = ReasonNoSurplus
					// W-11: SOME sun, just not enough - the sentence names
					// what the vehicle needs instead of „kein Überschuss".
					if avail > 1e-9 {
						need[s.Key] = minKw
					}
					startKw[s.Key] = minKw
					continue
				}
				pausedReason[s.Key] = ReasonBudget
			default:
				// The Mindestpause (W-11): a charge the missing sun paused
				// waits MinPause before the sun may start it again, and keeps
				// the sentence that explained the pause.
				if !exempt && srcActive {
					if old, held := pauseHeld(s); held {
						pausedReason[s.Key] = ReasonNoSurplus
						need[s.Key] = old.NeedKw
						startKw[s.Key] = minKw
						continue
					}
				}
				rest -= minKw
				if !exempt && srcActive {
					takeSource(minKw)
				}
				give[s.Key] = minKw
				adm = append(adm, s)
				continue
			}
		}
		return adm
	}

	fill := func(adm []Session, exempt bool) {
		if len(adm) == 0 {
			return
		}
		if !exempt && srcActive && lanesDiffer(adm) {
			// ⚠ TIERS („Sonne + Speicher"): the group is first filled under the
			// SMALLEST lane any member may reach - exactly the rule below -
			// and then every member whose lane reaches further gets the rest
			// of ITS lane. A release session never takes a „Nur Sonne"
			// neighbour's share of the sun (both draw from the same counters),
			// and the neighbour never reaches into the battery.
			members := adm
			for len(members) > 0 {
				lane := math.Inf(1)
				for _, s := range members {
					lane = math.Min(lane, sourceRest(s))
				}
				spare := math.Min(rest, lane)
				if spare <= 1e-9 {
					var next []Session
					for _, s := range members {
						if sourceRest(s) > lane+1e-9 {
							next = append(next, s)
						}
					}
					members = next
					continue
				}
				left := waterFill(members, give, spare)
				left = snapBands(members, give, left, in)
				moved := spare - left
				rest -= moved
				takeSource(moved)
				if moved <= 1e-9 {
					break
				}
				var next []Session
				for _, s := range members {
					if sourceRest(s) > 1e-9 {
						next = append(next, s)
					}
				}
				members = next
			}
			return
		}
		spare := rest
		if !exempt && srcActive {
			// ⚠ One fill pass, one lane: a group is filled under the SMALLEST
			// lane any of its members may reach into, so a below-storage
			// session can never be filled out of the battery's share. A rank
			// the customer split across the storage does not exist - the
			// storage IS a position - so this is the rare defensive case, and
			// being conservative there is the correct direction.
			// Starting from +Inf is byte-identical to the old start at
			// aboveRest for every pre-release session (each reading is <=
			// aboveRest) and lets a lone release session reach its own lane.
			lane := math.Inf(1)
			for _, s := range adm {
				if l := sourceRest(s); l < lane {
					lane = l
				}
			}
			if lane < spare {
				spare = lane
			}
		}
		left := waterFill(adm, give, spare)
		left = snapBands(adm, give, left, in)
		moved := spare - left
		rest -= moved
		if !exempt && srcActive {
			takeSource(moved)
		}
	}

	// The order is the whole rule: rank by rank, and within each rank the
	// exempt group first (it draws from a different pool), then the
	// source-bound one.
	for gi := range groups {
		boostG, boundG := splitExempt(groups[gi].members, in)
		for _, part := range []struct {
			group  []Session
			exempt bool
		}{{boostG, true}, {boundG, false}} {
			fill(admit(part.group, part.exempt), part.exempt)
			for _, s := range part.group {
				if part.exempt {
					exemptOf[s.Key] = true
					// ⚠ P3b: ein „Laden pausieren" schlaegt den Boost - wer
					// einen Stopp erbeten hat, bekommt einen Stopp.
					boostOf[s.Key] = s.boosted(in.Now) && !s.pausedByHand(in.Now)
				}
			}
		}
		admitted := 0
		for _, s := range groups[gi].members {
			if _, ok := give[s.Key]; ok {
				admitted++
			}
		}
		groups[gi].admitted = admitted
	}

	// 5) Pacing: hold a value that only moved a little, unless enough time has
	//    passed. A DECREASE is never paced — it protects the connection, and a
	//    protection you postpone is not one. A pause/resume is a decrease or
	//    the thing the customer is waiting for; both go through at once.
	total := 0.0
	sourceTotal := 0.0
	for _, s := range queue {
		a := Allocation{Key: s.Key, Boost: boostOf[s.Key]}
		if kw, ok := give[s.Key]; ok {
			a.Kw = round3(kw)
			a.Reason = ReasonCharging
			if s.Ranges.Any() {
				_, a.Phases = snapDown(s, chosenMin(s, in), a.Kw)
			}
		} else {
			a.Paused = true
			a.Kw = 0
			a.Reason = pausedReason[s.Key]
			if a.Reason == "" {
				a.Reason = ReasonBudget
			}
			if a.Reason == ReasonNoSurplus {
				a.NeedKw = round3(need[s.Key])
				a.StartKw = round3(startKw[s.Key])
			}
			if a.Reason == ReasonBudget {
				// ⚠ The turn is estimated within the session's OWN rank: the
				// rotation only ever turns that group, so a queue position
				// borrowed from another rank would promise a turn that group
				// never gives. A group that does not rotate (the legacy
				// Vorrang set) yields the zero time - and the surface then
				// says nothing rather than a made-up minute.
				if g, ok := groupOf(groups, s.Key); ok && g.rotates {
					a.NextTurnAt = nextTurn(s.Key, g.members, g.admitted, in.Now, set.RotationPeriod)
				}
			}
		}
		a = pace(a, in.Previous, pacing, in.Now)
		a.HoldUntil = holdOf(s, a, exemptOf[s.Key])
		total += a.Kw
		if !exemptOf[s.Key] {
			sourceTotal += a.Kw
		}
		plan.Allocations = append(plan.Allocations, a)
	}
	sort.Slice(plan.Allocations, func(i, j int) bool { return plan.Allocations[i].Key < plan.Allocations[j].Key })
	plan.AllocatedKw = round3(total)
	if srcActive {
		// What the SOURCE lane is covering right now. It is a STANDORT figure
		// (Mockups §1a: electricity is not labelled at the hub), never a
		// per-vehicle solar quota, and it can never exceed the lane itself.
		plan.SourceAllocatedKw = round3(math.Min(sourceTotal, srcBudget))
		// What the battery release is covering: everything source-bound
		// beyond the WHOLE surplus. Without a release nobody can reach past
		// the surplus, so this stays 0.
		if releaseActive {
			plan.StorageReleaseUsedKw = round3(math.Min(math.Max(0, sourceTotal-aboveBudget),
				*plan.StorageReleaseKw))
		}
	}
	return plan
}

// --- Die Rangliste (Verbrauchsmanagement v1 / P6) --------------------------

// The two implicit ranks. They exist so a session that carries NO rank keeps
// exactly the place it always had, without a second code path.
const (
	// rankLegacyPriority is the Vorrang set of a site that never ordered a
	// Rangliste. It sorts ABOVE every explicit rank on purpose: Vorrang is the
	// operator's standing statement at the box, and a document that ranks only
	// SOME stations must not silently demote it.
	rankLegacyPriority = -1
	// rankUnranked is everybody else - the rotating rest this file always had.
	rankUnranked = math.MaxInt32
)

// rankGroup is one rank of the Rangliste: the sessions that share a position,
// already rotated when the group rotates.
type rankGroup struct {
	key      int
	rotates  bool
	members  []Session
	admitted int
}

// rankKeyOf is the ordering key of one session (see the two constants above).
func rankKeyOf(s Session) int {
	if s.Rank > 0 {
		return s.Rank
	}
	if s.Priority {
		return rankLegacyPriority
	}
	return rankUnranked
}

// rankGroups partitions the (already arrival-ordered) sessions by rank and
// rotates every group EXCEPT the legacy Vorrang one.
//
// ⚠ THE COMPATIBILITY PROMISE LIVES HERE. With no session carrying a rank the
// result is exactly two groups - the Vorrang set (unrotated, in arrival order)
// and the rest (rotated) - which is byte for byte what this file did before
// P6. Every test of the pre-P6 behaviour is therefore also this function's
// test.
func rankGroups(sessions []Session, epoch int) []rankGroup {
	if len(sessions) == 0 {
		return nil
	}
	order := []int{}
	byKey := map[int][]Session{}
	for _, s := range sessions {
		k := rankKeyOf(s)
		if _, seen := byKey[k]; !seen {
			order = append(order, k)
		}
		byKey[k] = append(byKey[k], s)
	}
	sort.Ints(order)
	out := make([]rankGroup, 0, len(order))
	for _, k := range order {
		g := rankGroup{key: k, rotates: k != rankLegacyPriority, members: byKey[k]}
		if g.rotates {
			g.members = rotate(g.members, epoch)
		}
		out = append(out, g)
	}
	return out
}

// groupOf finds the rank group one session ended up in.
func groupOf(groups []rankGroup, key string) (rankGroup, bool) {
	for _, g := range groups {
		for _, s := range g.members {
			if s.Key == key {
				return g, true
			}
		}
	}
	return rankGroup{}, false
}

// BeforeStorage answers "does this station sit ABOVE the battery in the
// customer's Rangliste?" - the ONE derivation, shared by the allocator's
// session build and by the battery cap, so the two can never disagree.
//
// ⚠ The fallback IS the compatibility promise: without both ranks there is no
// order to read, and the site-wide StoragePriority decides exactly as it did
// before P6 („auto_vor_speicher" = the vehicles are above the battery).
func BeforeStorage(rank, storageRank int, site StoragePriority) bool {
	if rank > 0 && storageRank > 0 {
		return rank < storageRank
	}
	return NormalizeStorage(site) == CarsBeforeStorage
}

// splitExempt separates the sessions that draw from the PHYSICAL pool alone
// from the source-bound rest, preserving the group's order in both halves.
//
// Four things make a session exempt, and they are one idea in four dresses -
// „diese Ladung folgt der Quellen-Wahl des Kunden gerade nicht":
//
//  1. „Jetzt voll laden" is running (the Stufe-4 boost, unchanged).
//  2. The K3 bridge reports a holder from class deadline-fallback upwards -
//     a due deadline, the plan, a rule, a Handeingriff. Somebody decided this
//     vehicle charges NOW; the source lane is an economy, not a permission.
//  3. This station's OWN source is „Schnell laden" (P5, per-station lane).
//  4. The lane is BLIND and this station's OWN source is not „Nur
//     Sonnenstrom": that is literally what Surplus() does for a site-wide
//     `sonne_zuerst` today (Active=false = fail open), reproduced per session
//     so a MIXED site keeps both readings instead of forcing one on everybody.
//
// ⚠ REASONS 3 AND 4 ASK FOR THE SESSION'S EFFECTIVE SOURCE (sessionPolicy):
// its own choice, else the SITE default. The site default is what makes a
// MIXED site honest - one station on „Nur Sonnenstrom" makes the lane EXIST
// (the agent derives it from the most restrictive source present), and without
// this its neighbour on the site's „Schnell laden" would be dragged into an
// economy its customer never chose.
//
// ⚠ Exempt is exempt from the ECONOMY, never from the PHYSICS: the connection
// limit, the engineering margin, §14a and the failsafe bind an exempt session
// exactly like every other one.
func splitExempt(group []Session, in Input) (exempt, bound []Session) {
	for _, s := range group {
		free := s.boosted(in.Now) || s.SourceExempt
		if !free {
			if own, known := sessionPolicy(s, in); known {
				free = own == PolicyFast || (in.SourceBlind && own != PolicySolarOnly)
			}
		}
		if free {
			exempt = append(exempt, s)
			continue
		}
		bound = append(bound, s)
	}
	return exempt, bound
}

// sessionPolicy is the source lane THIS session follows: its own choice if it
// made one, else the site's.
//
// ⚠ known=false is the LEGACY reading and it is deliberately not the same as
// „schnell": a caller that opened a lane (`SourceBudgetKw != nil`) without
// naming a policy said nothing about who follows it, so everybody does -
// byte-for-byte the pre-P5 rule. `NormalizePolicy("")` resolves to
// PolicyFast, so collapsing the two would silently exempt every session of
// every pre-P5 caller. The agent always names the site policy
// (`Settings.WithDefaults` normalises it), so this branch is the tests' and
// never the product's.
func sessionPolicy(s Session, in Input) (SurplusPolicy, bool) {
	if s.Source != "" {
		return NormalizePolicy(s.Source), true
	}
	if in.Policy != "" {
		return NormalizePolicy(in.Policy), true
	}
	return "", false
}

// allowsMinimum is the „Sonne zuerst"-concession PER SESSION: a vehicle whose
// minimum does not fit into the surplus still gets it, from the grid, so it is
// never left standing. A station that declared its own source answers for
// itself; one that did not follows the site (Input.SourceAllowsMinimum), which
// is byte-for-byte the pre-P5 behaviour.
func allowsMinimum(s Session, in Input) bool {
	if s.Source == "" {
		return in.SourceAllowsMinimum
	}
	return NormalizePolicy(s.Source) == PolicySolarFirst
}

// effectiveMin is the session's own minimum, defaulting to the site-wide one
// and NEVER above the connector's own ceiling.
//
// ⚠ The clamp is the point: a site-wide Mindestleistung of 30 kW (a DC park
// figure) must not make an 11 kW AC box unservable — 11 kW IS that box's full
// power, and refusing it would be the site's policy overruling physics. A
// per-connector minimum (the D4 non-convex floor of a real charge point) is
// set on the Session by the caller and wins over the site default.
func effectiveMin(s Session, set Settings) float64 {
	m := s.MinKw
	if m <= 0 {
		m = set.MinPowerKw
	}
	if m < 0 {
		m = 0
	}
	// ⚠ The ceiling is the CAPPED one (P5/K3): a holder that allows 5 kW must
	// not have this session admitted at a 30 kW site minimum and then filled
	// down to 5 - the minimum IS the promise that a started charge is useful.
	if max := s.capped(); max > 0 && m > max {
		m = max
	}
	// ⚠ The PHYSICAL floor (W-11) is not a policy and is never clamped: a
	// ceiling below it leaves no charge at all, which Decide names instead of
	// allocating a value the station turns into a pause.
	if s.FloorKw > m {
		m = s.FloorKw
	}
	return m
}

// pace holds a small INCREASE until it is worth a profile write.
func pace(a Allocation, prev *Plan, p Pacing, now time.Time) Allocation {
	a.ChangedAt = now
	if prev == nil {
		return a
	}
	old, ok := prev.Get(a.Key)
	if !ok {
		return a
	}
	// A pause, a resume and every reduction go through immediately. So does a
	// change of band: the held value would belong to the other phase count.
	if a.Paused != old.Paused || a.Kw+1e-9 < old.Kw || a.Phases != old.Phases {
		return a
	}
	if a.Kw-old.Kw >= p.MinChangeKw {
		return a
	}
	if !old.ChangedAt.IsZero() && now.Sub(old.ChangedAt) >= p.MinHold {
		return a
	}
	// Hold the previous value AND its age, so the hold expires on schedule
	// instead of being renewed by every decision.
	a.Kw = old.Kw
	a.ChangedAt = old.ChangedAt
	return a
}

// rotationEpoch is the fixed-cadence counter the queue turn rides on.
func rotationEpoch(now time.Time, period time.Duration) int {
	if period <= 0 || now.IsZero() {
		return 0
	}
	e := now.UnixNano() / int64(period)
	if e < 0 {
		e = 0
	}
	return int(e)
}

// rotate turns a slice by n positions (left), leaving it untouched when there
// is nothing to turn.
func rotate[T any](in []T, n int) []T {
	if len(in) < 2 {
		return append([]T(nil), in...)
	}
	n = ((n % len(in)) + len(in)) % len(in)
	out := make([]T, 0, len(in))
	out = append(out, in[n:]...)
	out = append(out, in[:n]...)
	return out
}

// nextTurn estimates when a waiting session reaches an admitted slot, assuming
// the queue does not change. It is derived from the SAME rotation the decision
// itself used, so the "dran in ca. X Min." a customer reads is the mechanism's
// own arithmetic and not a decoration.
//
// Zero = not computable, and the surface must then say nothing rather than
// promise a time: with no admitted slot in the rotating tail (everything is
// eaten by Vorrang, or the budget serves nobody) the turn genuinely never comes.
func nextTurn(key string, tail []Session, admitted int, now time.Time, period time.Duration) time.Time {
	if admitted <= 0 || period <= 0 || len(tail) == 0 {
		return time.Time{}
	}
	idx := -1
	for i, s := range tail {
		if s.Key == key {
			idx = i
			break
		}
	}
	if idx < 0 {
		return time.Time{}
	}
	// The tail turns left by one position each epoch, so this session reaches
	// the last admitted slot after (idx - admitted + 1) turns.
	steps := idx - admitted + 1
	if steps <= 0 {
		return time.Time{}
	}
	epoch := rotationEpoch(now, period)
	return time.Unix(0, int64(epoch+steps)*int64(period)).UTC()
}

// waterFill raises the admitted sessions from their minimum toward their
// ceiling, sharing the spare equally and handing back what a head cannot use
// (a 3.7 kW car on a 50 kW share must not waste 46 kW). Returns what is left.
func waterFill(adm []Session, give map[string]float64, spare float64) float64 {
	open := append([]Session(nil), adm...)
	for spare > 1e-9 && len(open) > 0 {
		share := spare / float64(len(open))
		var next []Session
		moved := 0.0
		for _, s := range open {
			// ⚠ The CAPPED ceiling (P5/K3), never the raw one: filling a
			// session above the holder's limit_kw would turn a restrict-only
			// bridge into a widening one.
			head := s.capped() - give[s.Key]
			if head <= 1e-9 {
				continue
			}
			take := math.Min(share, head)
			give[s.Key] += take
			moved += take
			if head-take > 1e-9 {
				next = append(next, s)
			}
		}
		spare -= moved
		if moved <= 1e-9 {
			break
		}
		open = next
	}
	return spare
}
