package layer1

import (
	"maps"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/smaemeter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// Intent: VOE-609 asks for power per phase and in total with an unambiguous
// direction, both counters, and current and voltage per phase, so that grid
// voltage and phase protection get them without a second change.
func TestSmaEmeterValues(t *testing.T) {
	importWh, exportWh := 12_345_600.0, 7_000.0
	phase := func(w, a, v float64) smaemeter.Phase {
		return smaemeter.Phase{PowerW: w, CurrentA: a, VoltageV: v, HasPower: true, HasCurrent: true}
	}
	m := smaemeter.Telegram{PowerW: -1500, ImportWh: &importWh, ExportWh: &exportWh,
		Phases: [3]smaemeter.Phase{phase(-2000, 8.7, 231), phase(300, 1.4, 229.5), phase(200, 0.9, 230.2)}}

	got, why := smaEmeterValues(m, sources.RoleNetz, false)
	want := map[string]float64{
		"power_kw": -1.5, "energy_kwh": 12345.6, "energy_export_kwh": 7,
		"power_l1_kw": -2, "power_l2_kw": 0.3, "power_l3_kw": 0.2,
		"grid_current_l1_a": -8.7, "grid_current_l2_a": 1.4, "grid_current_l3_a": 0.9,
		"grid_voltage_l1_v": 231, "grid_voltage_l2_v": 229.5, "grid_voltage_l3_v": 230.2,
	}
	if why != "" || !maps.Equal(got, want) {
		t.Errorf("netz: %v %q", got, why)
	}

	got, _ = smaEmeterValues(m, sources.RoleNetz, true)
	if got["power_kw"] != 1.5 || got["energy_kwh"] != 7 || got["grid_current_l1_a"] != 8.7 {
		t.Errorf("inverted: %v", got)
	}

	sub, _ := smaEmeterValues(m, sources.RoleConsumer, false)
	if sub["load_kw"] != -1.5 || sub["grid_current_l1_a"] != 0 {
		t.Errorf("sub-meter: %v", sub)
	}
	if got, why := smaEmeterValues(m, sources.RoleErzeuger, false); got != nil || why == "" {
		t.Errorf("producer: %v %q", got, why)
	}
}
