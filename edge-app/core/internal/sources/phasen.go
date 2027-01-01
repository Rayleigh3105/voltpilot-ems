package sources

// The channels of the connection point per phase on the local bus: signed
// current (+ import, - feed-in) and the phase voltage where the meter has one.
// They feed the box's phase protection only and are no cloud measurement.
var (
	GridCurrentChannels = [3]string{"grid_current_l1_a", "grid_current_l2_a", "grid_current_l3_a"}
	GridVoltageChannels = [3]string{"grid_voltage_l1_v", "grid_voltage_l2_v", "grid_voltage_l3_v"}
)

// CarCurrentChannels are a wallbox source's charge currents on its own L1..L3.
var CarCurrentChannels = [3]string{"charge_current_l1_a", "charge_current_l2_a", "charge_current_l3_a"}

// PutGridPhases writes the channels of one reading. A 0 V voltage is absent.
func PutGridPhases(into map[string]float64, currentA, voltageV [3]float64) {
	for p := range currentA {
		into[GridCurrentChannels[p]] = currentA[p]
		if voltageV[p] > 0 {
			into[GridVoltageChannels[p]] = voltageV[p]
		}
	}
}

// PhaseValues reads the three current channels of a payload. ok=false unless all
// three are there: a missing phase is never 0 A.
func PhaseValues(currentA [3]*float64) (out [3]float64, ok bool) {
	for p, v := range currentA {
		if v == nil {
			return [3]float64{}, false
		}
		out[p] = *v
	}
	return out, true
}
