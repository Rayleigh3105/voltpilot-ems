package froniusapi

import (
	"strconv"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/gridphases"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/jsnum"
)

// MeterPath is the Solar API v1 meter endpoint, every meter at once
// (Fronius Solar API V1, 42,0410,2012, section 3.8).
const MeterPath = "/solar_api/v1/GetMeterRealtimeData.cgi?Scope=System"

// meterAtFeedInPoint is Meter_Location_Current 0: the meter sits at the grid
// interconnection point. 1 is the consumption path.
const meterAtFeedInPoint = 0

// MeterURL is the meter endpoint next to PowerFlowURL.
func MeterURL(scheme, host string, port int) string {
	s := "http"
	if scheme == "https" {
		s = "https"
	}
	return s + "://" + host + ":" + strconv.Itoa(port) + MeterPath
}

// DecodeMeterPhases is the connection point per phase out of a
// GetMeterRealtimeData answer: the ONE enabled meter at the feed-in point
// (with two the site has no single reading), its phases adding up to its
// PowerReal_P_Sum. nil otherwise - a value the meter did not send is unknown.
func DecodeMeterPhases(body []byte, o Options) *gridphases.Phases {
	v, ok := jsnum.ParseJSON(body)
	if !ok {
		return nil
	}
	root := object(v)
	if code, ok := num(object(object(root["Head"])["Status"])["Code"]); ok && code != 0 {
		return nil
	}
	var meter map[string]any
	for _, entry := range object(object(root["Body"])["Data"]) {
		m := object(entry)
		loc, ok := num(m["Meter_Location_Current"])
		if !ok || loc != meterAtFeedInPoint {
			continue
		}
		if on, ok := num(m["Enable"]); ok && on == 0 {
			continue
		}
		if meter != nil {
			return nil
		}
		meter = m
	}
	total, ok := num(meter["PowerReal_P_Sum"])
	if !ok {
		return nil
	}
	sign := 1.0
	if o.InvertGridSign {
		sign = -1
	}
	var amps, watts, volts [3]float64
	for p := range amps {
		n := strconv.Itoa(p + 1)
		a, okA := num(meter["Current_AC_Phase_"+n])
		w, okW := num(meter["PowerReal_P_Phase_"+n])
		if !okA || !okW {
			return nil
		}
		amps[p], watts[p] = a, sign*w
		if u, ok := num(meter["Voltage_AC_Phase_"+n]); ok {
			volts[p] = u
		}
	}
	return gridphases.Checked(amps, watts, sign*total, volts)
}
