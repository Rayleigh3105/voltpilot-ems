package geraeteprofil

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// VOE-609: a shipped meter gives the grid point with its direction, both energy
// counters and current and voltage per phase, and the box accepts its profile.
// The per-phase values are read every 5 s, the cadence the phase protection
// (docs/contracts/status-phase-protection.md) needs.
func TestEveryShippedMeterProfileGivesWhatAGridMeterNeeds(t *testing.T) {
	files, err := filepath.Glob("../../../../services/api/src/main/resources/componenttemplates/profile/*.json")
	if err != nil {
		t.Fatal(err)
	}
	meters := 0
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		var shipped struct {
			DeviceType string          `json:"device_type"`
			Profile    json.RawMessage `json:"profile"`
		}
		if err := json.Unmarshal(raw, &shipped); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
		if shipped.DeviceType != "meter" {
			continue
		}
		meters++
		name := filepath.Base(file)
		profile, fehler := Lies(shipped.Profile)
		if len(fehler) > 0 {
			t.Errorf("%s: %v", name, fehler)
			continue
		}
		channels := map[string]Channel{}
		grid := false
		for _, c := range profile.Channels {
			channels[c.Slug] = c
			grid = grid || c.Meaning == Grid
		}
		if !grid {
			t.Errorf("%s: no value for the grid point", name)
		}
		for _, slug := range []string{"energy_kwh", "energy_export_kwh"} {
			if c, ok := channels[slug]; !ok || c.Unit != "kWh" {
				t.Errorf("%s: counter %s missing or not in kWh", name, slug)
			}
		}
		for _, slug := range []string{
			"power_l1_kw", "power_l2_kw", "power_l3_kw",
			"grid_current_l1_a", "grid_current_l2_a", "grid_current_l3_a",
			"grid_voltage_l1_v", "grid_voltage_l2_v", "grid_voltage_l3_v",
		} {
			if c, ok := channels[slug]; !ok || c.MinReadInterval != 5 {
				t.Errorf("%s: %s missing or not read every 5 s", name, slug)
			}
		}
	}
	if meters == 0 {
		t.Fatal("no shipped meter profile found")
	}
}
