package layer1

// VOE-597: the meters of Huawei, KOSTAL PLENTICORE, Fronius and SunSpec hand
// the phase protection their current per phase, over the read paths Edge Light
// and Edge Industrie share. The register images are laid out as the makers
// document them; the Fronius answer is the example of Solar API V1,
// Listing 32.

import (
	"io"
	"math"
	"net/http"
	"os"
	"testing"
	"testing/synctest"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/localbus"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// wantCurrents checks the three phase channels of a bus message.
func wantCurrents(t *testing.T, name string, msg map[string]any, l1, l2, l3 float64) {
	t.Helper()
	if msg["grid_current_l1_a"] != l1 || msg["grid_current_l2_a"] != l2 || msg["grid_current_l3_a"] != l3 {
		t.Errorf("%s: want %v/%v/%v A, got %v", name, l1, l2, l3, msg)
	}
}

// huaweiMeter is kundenanlage with the sensor's per-phase registers.
func huaweiMeter() map[uint16]uint16 {
	m := kundenanlage()
	m[37100], m[37125] = 1, 1
	for a, v := range map[uint16]int32{37107: -1722, 37109: -1301, 37111: -1299,
		37132: -3950, 37134: -2980, 37136: -2978} {
		m[a], m[a+1] = i32regs(v)
	}
	return m
}

func TestTheHuaweiSensorPhasesReachTheBus(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		sim := startHuaweiSim(t, netz, huaweiMeter())
		r := newRig(t, netz, Options{})
		r.selectHuawei(sim, nil)
		wantCurrents(t, "inverter", decodeJSON(t, r.wait(localbus.TopicTelemetry, 1, 5*time.Second)[0]), 17.22, 13.01, 12.99)
	})
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		sim := startHuaweiSim(t, netz, huaweiMeter())
		r := newRig(t, netz, Options{Poll: time.Hour, FirstPoll: time.Hour, SourcesFirstPoll: 50 * time.Millisecond, SourcesPoll: time.Hour})
		r.collectSources()
		host, port := sim.addr()
		r.quellen(huaweiSource("src-netz", "grid-meter", host, port, nil))
		wantCurrents(t, "grid source", decodeJSON(t, r.wait(sources.TopicPrefix+"src-netz/telemetry", 1, 5*time.Second)[0]), 17.22, 13.01, 12.99)
	})
}

// A firmware without the phase block keeps everything read before it.
func TestAHuaweiRefusingThePhaseBlockKeepsItsOtherValues(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		sim := startHuaweiSim(t, netz, huaweiMeter())
		sim.refuse[37100] = true
		r := newRig(t, netz, Options{})
		r.selectHuawei(sim, nil)
		msg := decodeJSON(t, r.wait(localbus.TopicTelemetry, 1, 5*time.Second)[0])
		if _, has := msg["grid_current_l1_a"]; has || msg["power_kw"] != 9.908 || msg["soc_pct"] != 68.6 {
			t.Errorf("got %v", msg)
		}
	})
}

func plenticoreMitPhasen() map[int]uint16 {
	m := plenticoreBild()
	for a, v := range bereich(222, 253) {
		m[a] = v
	}
	for a, v := range map[int]float32{222: 2.61, 224: -600, 232: 2.7, 234: -620.5, 242: 2.65, 244: -610, 252: -1830.5} {
		b := math.Float32bits(v)
		m[a], m[a+1] = uint16(b), uint16(b>>16)
	}
	return m
}

func TestThePlenticorePowermeterPhasesReachTheBus(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		g := starteTabellenGeraet(t, netz, 71, map[byte]map[int]uint16{3: plenticoreMitPhasen()})
		r := newRig(t, netz, lesewegeOptionen())
		r.waehle(map[string]any{"brand": "kostal", "model": "plenticore-bi", "family": "kostal_plenticore",
			"communication": "kostal_modbus", "connection": map[string]any{"ip": "127.0.0.1", "port": g.port}})
		wantCurrents(t, "inverter", decodeJSON(t, r.wait(localbus.TopicTelemetry, 1, 5*time.Second)[0]), -2.61, -2.7, -2.65)
	})
}

func TestTheFroniusMeterPhasesReachTheBus(t *testing.T) {
	meter, err := os.ReadFile("../froniusapi/testdata/meter-system-response.json")
	if err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		srv := StartHTTPForTest(t, netz, func(w http.ResponseWriter, req *http.Request) {
			switch req.URL.Path {
			case "/solar_api/v1/GetPowerFlowRealtimeData.fcgi":
				_, _ = io.WriteString(w, `{"Head":{"Status":{"Code":0}},"Body":{"Data":{"Site":{"P_PV":5300,"P_Grid":-834.13,"P_Load":-4400}}}}`)
			case "/solar_api/v1/GetMeterRealtimeData.cgi":
				_, _ = w.Write(meter)
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		})
		host, port := hostPortOf(t, srv.URL)
		r := newRig(t, netz, lesewegeOptionen())
		r.collectSources()
		sel := map[string]any{"brand": "fronius", "model": "gen24", "family": "fronius_solar_api",
			"communication": "fronius_solar_api", "connection": map[string]any{"ip": host, "port": port}}
		r.waehle(sel)
		wantCurrents(t, "inverter", decodeJSON(t, r.wait(localbus.TopicTelemetry, 1, 5*time.Second)[0]), -1.43, -1.522, -1.44)

		r.quellen(map[string]any{"id": "src-netz", "role": "grid-meter", "family": "fronius_solar_api",
			"communication": "fronius_solar_api", "connection": map[string]any{"ip": host, "port": port}})
		wantCurrents(t, "grid source", decodeJSON(t, r.wait(sources.TopicPrefix+"src-netz/telemetry", 1, 5*time.Second)[0]), -1.43, -1.522, -1.44)
	})
}

// sunspecMeter is the common model and a float three-phase meter model (213).
func sunspecMeter() map[int]uint16 {
	m := bereich(40004, 40069)
	m[40000], m[40001], m[40002], m[40003] = 0x5375, 0x6e53, 1, 66
	m[40070], m[40071] = 213, 124
	for a, v := range bereich(40072, 40195) {
		m[a] = v
	}
	for at, v := range map[int]float32{2: 1.43, 4: 1.522, 6: 1.44, 26: -834.13, 28: -261.86, 30: -296.26, 32: -276.01} {
		b := math.Float32bits(v)
		m[40072+at], m[40072+at+1] = uint16(b>>16), uint16(b)
	}
	m[40196], m[40197] = 0xffff, 0
	return m
}

func TestASunSpecMeterPhasesReachTheBus(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		netz := simnetz.NeuerSpeicher()
		g := starteTabellenGeraet(t, netz, 1, map[byte]map[int]uint16{3: sunspecMeter()})
		r := newRig(t, netz, lesewegeOptionen())
		r.collectSources()
		r.quellen(map[string]any{"id": "src-sm", "role": "grid-meter", "family": "sunspec_live", "communication": "sunspec_tcp",
			"connection": map[string]any{"ip": "127.0.0.1", "port": g.port, "unit_id": 1, "model_type": "auto"}})
		wantCurrents(t, "grid source", decodeJSON(t, r.wait(sources.TopicPrefix+"src-sm/telemetry", 1, 5*time.Second)[0]), -1.43, -1.522, -1.44)
	})
}
