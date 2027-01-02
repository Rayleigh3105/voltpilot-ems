// Hochlast guard: what the battery does inside a time window with its own
// import limit, and before one while the box has no fresh plan. The limit
// itself is defended by PeakShave against the tighter target; these functions
// keep the charge for it.
package guards

import "math"

// HoldForWindow reduces a discharge to what the window limit really needs:
// self-consumption below the limit would spend the charge a later load jump
// needs, and the import would then exceed the limit before the window ends.
// allowedImportKw is the quarter budget; it never relaxes the limit, so a quiet
// start of a quarter does not leave a late jump without headroom. It runs after
// the compliance clamp and raises the value, so the observed §14a limit binds
// here too.
func HoldForWindow(kw, allowedImportKw, limitKw float64, r Reading) float64 {
	if !known(r.LoadKw) || !known(r.PvKw) {
		return kw
	}
	allowedImportKw = math.Min(allowedImportKw, limitKw)
	if known(r.GridLimitKw) {
		allowedImportKw = math.Min(allowedImportKw, math.Abs(r.GridLimitKw))
	}
	need := math.Max(r.LoadKw-r.PvKw-allowedImportKw, 0)
	if kw >= -need {
		return kw
	}
	if need == 0 {
		return 0
	}
	return -math.Round(need*1000) / 1000
}

// windowReadyBandPct is how far above the ready level discharge stays withheld:
// without it a battery reporting whole percent swings between charging just
// below the level and discharging at it.
const windowReadyBandPct = 1.0

// PrepareForWindow brings the battery to readySocPct ahead of a window: no
// discharge up to windowReadyBandPct above it, and - only with chargeImportKw, which the caller passes
// where grid charging is allowed - charging while the import stays at or below
// that value. The caller re-clamps the result (rated band, SoC ceiling, §14a).
func PrepareForWindow(kw, readySocPct float64, chargeImportKw *float64, l Limits, r Reading) float64 {
	ready := math.Min(readySocPct, l.SocMaxPct)
	if !known(r.SocPct) || r.SocPct > ready+windowReadyBandPct {
		return kw
	}
	kw = math.Max(kw, 0)
	if r.SocPct >= ready || chargeImportKw == nil || !known(r.LoadKw) || !known(r.PvKw) {
		return kw
	}
	charge := math.Min(*chargeImportKw-r.LoadKw+r.PvKw, l.MaxChargeKw)
	if charge > kw {
		kw = math.Round(charge*1000) / 1000
	}
	return kw
}

// Window states as the heartbeat reports them.
const (
	WindowHolds   = "haelt"
	WindowTight   = "knapp"
	WindowBroken  = "gerissen"
	WindowIdle    = "nicht_aktiv"
	WindowUnknown = "unbekannt"
	WindowWaiting = "wartet"
)

const (
	// a deficit this close to the rated discharge leaves no room for a jump
	windowPowerShare = 0.9
	// usable share of the stored energy on the way out
	windowDischargeEff = 0.95
	// SoC above the floor below which the battery counts as empty
	windowEmptyMarginPct = 5.0
	// without a known capacity: the SoC margin that still counts as enough
	windowSocMarginPct = 15.0
	// an empty battery only matters once the house runs this close to the limit
	windowNearLimitShare = 0.8
)

// WindowRisk says BEFORE the limit breaks whether the battery can hold it to
// the window end at the load it measures now.
func WindowRisk(limitKw, remainingHours float64, capacityKwh *float64, l Limits, r Reading) string {
	if !known(r.LoadKw) || !known(r.PvKw) || !known(r.SocPct) {
		return WindowUnknown
	}
	house := r.LoadKw - r.PvKw
	need := math.Max(house-limitKw, 0)
	margin := r.SocPct - l.SocMinPct
	if margin <= windowEmptyMarginPct && house > windowNearLimitShare*limitKw {
		return WindowTight
	}
	if need == 0 {
		return WindowHolds
	}
	if need > windowPowerShare*l.MaxDischargeKw {
		return WindowTight
	}
	if capacityKwh != nil {
		if math.Max(margin, 0)/100**capacityKwh*windowDischargeEff < need*remainingHours {
			return WindowTight
		}
	} else if margin <= windowSocMarginPct {
		return WindowTight
	}
	return WindowHolds
}
