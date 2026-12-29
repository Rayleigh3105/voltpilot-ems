package layer1

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/simnetz"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/solarmanv5/v5sim"
)

// DialMQTTForTest reaches the local bus of a box in memory (startLightBox).
func DialMQTTForTest(netz *simnetz.Speicher, clientID string) (*MQTTBus, error) {
	return dialMQTT(BusAdresseForTest, clientID, netz)
}

// BusAdresseForTest is where the local bus of a test listens.
const BusAdresseForTest = "127.0.0.1:1883"

// StartDeyeForTest is a Solarman logger on netz.
func StartDeyeForTest(t *testing.T, netz *simnetz.Speicher) *v5sim.Sim {
	t.Helper()
	ln, err := netz.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	return v5sim.StartOn(ln, testSerial)
}

// StartHTTPForTest is httptest.NewServer on netz.
func StartHTTPForTest(t *testing.T, netz *simnetz.Speicher, h http.HandlerFunc) *httptest.Server {
	t.Helper()
	srv := httptest.NewUnstartedServer(h)
	_ = srv.Listener.Close()
	ln, err := netz.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv.Listener = ln
	srv.Start()
	t.Cleanup(srv.Close)
	return srv
}

// SetPruefstandForTest opens (true) or closes the Edge Light release like the
// bench build does - for the integration tests of package layer1_test only.
func SetPruefstandForTest(on bool) { pruefstandBuild.Store(on) }

// SetVermarkterForTest points the partner interface at a test address instead
// of the tunnel device, moves its port and shrinks the profile's watchdog
// deadline - for the integration tests of package layer1_test only. The
// returned func restores everything.
func SetVermarkterForTest(adresse string, port int, frist time.Duration) func() {
	alteAdresse, alterPort, alteFrist := vermarkterTunnelAdresse, vermarkterPort, vermarkterFristOverride
	vermarkterTunnelAdresse = func() string { return adresse }
	vermarkterPort, vermarkterFristOverride = port, frist
	return func() {
		vermarkterTunnelAdresse, vermarkterPort, vermarkterFristOverride = alteAdresse, alterPort, alteFrist
	}
}
