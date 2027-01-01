package csms

import "testing"

// The phase protection (VOE-597) subtracts the car's current from the meter's,
// phase by phase: Current.Import has to arrive on its own L1..L3.
func TestCurrentImportIsKeptPerPhase(t *testing.T) {
	got := ParseMeterValues([]SampledReading{
		{Value: "15.9", Measurand: MeasurandCurrentImport, Unit: "A", Phase: "L1"},
		{Value: "16.1", Measurand: MeasurandCurrentImport, Unit: "A", Phase: "L2"},
		{Value: "0", Measurand: MeasurandCurrentImport, Unit: "A", Phase: "L3"},
	})
	if got.PhaseCurrentA == nil || *got.PhaseCurrentA != [3]float64{15.9, 16.1, 0} {
		t.Fatalf("per phase = %v", got.PhaseCurrentA)
	}
	// A total without a phase says nothing about any single one.
	got = ParseMeterValues([]SampledReading{{Value: "16", Measurand: MeasurandCurrentImport, Unit: "A"}})
	if got.PhaseCurrentA != nil {
		t.Errorf("a total current was read as phases: %v", *got.PhaseCurrentA)
	}
}
