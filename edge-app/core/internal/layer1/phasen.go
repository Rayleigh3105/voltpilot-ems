package layer1

import (
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/gridphases"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// phaseChannels are a meter reading's per-phase channels, nil without one.
func phaseChannels(g *gridphases.Phases) map[string]float64 {
	if g == nil {
		return nil
	}
	out := map[string]float64{}
	sources.PutGridPhases(out, g.CurrentA, g.VoltageV)
	return out
}

// withPhases puts them beside power_kw in a telemetry message.
func withPhases(out map[string]any, g *gridphases.Phases) map[string]any {
	for k, v := range phaseChannels(g) {
		out[k] = v
	}
	return out
}
