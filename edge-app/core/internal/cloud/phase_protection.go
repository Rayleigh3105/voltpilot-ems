package cloud

// PhaseProtectionSummary is the `phase_protection` heartbeat block
// (docs/contracts/status-phase-protection.md). Every list is L1, L2, L3; an
// absent field is unknown, never 0.
type PhaseProtectionSummary struct {
	// State is aus | aktiv | wird_geprueft | nur_summe |
	// wallbox_ohne_phasenwerte | klemme_verkehrt.
	State string  `json:"state"`
	FuseA float64 `json:"fuse_a,omitempty"`
	// ReversedPhases are the clamps that measure the wrong way round.
	ReversedPhases []int `json:"reversed_phases,omitempty"`
	// GridA is signed (+ import); HouseA is GridA without the charge points.
	GridA  []float64 `json:"grid_a,omitempty"`
	HouseA []float64 `json:"house_a,omitempty"`
	CarA   []float64 `json:"car_a,omitempty"`
	// FreeA is what may be handed to charging, Stage how fresh its basis is.
	FreeA         []float64         `json:"free_a,omitempty"`
	Stage         string            `json:"stage,omitempty"`
	LimitingPhase int               `json:"limiting_phase,omitempty"`
	Assignments   []PhaseAssignment `json:"assignments,omitempty"`
	// Peak is the highest import current of the plant day, PreviousPeak the one
	// of the day before it that was measured.
	Peak         *PhaseDayPeak `json:"peak,omitempty"`
	PreviousPeak *PhaseDayPeak `json:"previous_peak,omitempty"`
}

// PhaseAssignment is the house phases a charge point was seen to use.
type PhaseAssignment struct {
	Key    string `json:"key"`
	Phases []int  `json:"phases"`
}

// PhaseDayPeak is one day (Europe/Berlin).
type PhaseDayPeak struct {
	Day     string     `json:"day"`
	ImportA []*float64 `json:"import_a"`
}
