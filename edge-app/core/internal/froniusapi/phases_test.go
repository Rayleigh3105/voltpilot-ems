package froniusapi

// VOE-597: the phase protection reads the connection point per phase from a
// Fronius meter, only the one at Meter_Location_Current 0. The answer is the
// example of Fronius Solar API V1 (42,0410,2012), Listing 32, reduced to the
// fields read here and their surroundings.

import (
	"os"
	"strings"
	"testing"
)

func meterExample(t *testing.T) string {
	t.Helper()
	raw, err := os.ReadFile("testdata/meter-system-response.json")
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestTheMeterAtTheFeedInPointGivesItsPhases(t *testing.T) {
	g := DecodeMeterPhases([]byte(meterExample(t)), Options{})
	if g == nil {
		t.Fatal("no phases from the maker's example")
	}
	// Meter "0" feeds in on all three phases; meter "1" in the consumption path
	// (1.019 A) must not show up.
	if g.CurrentA != [3]float64{-1.43, -1.522, -1.44} || g.VoltageV != [3]float64{233.1, 234.4, 233.8} {
		t.Errorf("got %+v", *g)
	}
}

func TestNoPhasesWithoutOneMeterAtTheFeedInPoint(t *testing.T) {
	both := meterExample(t)
	for name, body := range map[string]string{
		"only a meter in the consumption path": strings.Replace(both, `"Meter_Location_Current": 0`, `"Meter_Location_Current": 1`, 1),
		"two meters at the feed-in point":      strings.Replace(both, `"Meter_Location_Current": 1`, `"Meter_Location_Current": 0`, 1),
		"a phase power is missing":             strings.Replace(both, `"PowerReal_P_Phase_2": -296.26,`, ``, 1),
		"the request failed":                   strings.Replace(both, `"Code": 0`, `"Code": 8`, 1),
	} {
		if g := DecodeMeterPhases([]byte(body), Options{}); g != nil {
			t.Errorf("%s: got %+v, want unknown", name, *g)
		}
	}
}
