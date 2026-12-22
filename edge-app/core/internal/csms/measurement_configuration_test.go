package csms_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/lorenzodonini/ocpp-go/ocpp"
	"github.com/lorenzodonini/ocpp-go/ocppj"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
)

// Both measurement runtimes (Edge Light/Edge Industrie in messwerte, the
// Docker box in Node-RED) keep the first result of a revision: Applied false
// drops the OCPP points from the plan and reports them incompatible to the
// portal. These tests own when the CSMS may send that result: before, every
// failed call made it Applied false, a station's drop included.

const messSaeule = "SAEULE-MESSUNG"

func messKonfiguration() csms.MeasurementConfiguration {
	return csms.MeasurementConfiguration{Revision: 7, Values: map[string]string{
		"MeterValuesSampledData": "Voltage", "StopTxnSampledData": "Voltage"}}
}

func messServer(t *testing.T) (*csms.Server, string, chan csms.MeasurementConfigurationResult) {
	t.Helper()
	results := make(chan csms.MeasurementConfigurationResult, 8)
	s, err := csms.New(csms.Options{Enabled: true, DataDir: t.TempDir(), Log: quiet(),
		OnMeasurementConfigurationResult: func(r csms.MeasurementConfigurationResult) { results <- r }})
	if err != nil {
		t.Fatalf("new CSMS: %v", err)
	}
	if _, err := s.Add(csms.AddRequest{ID: messSaeule}); err != nil {
		t.Fatalf("add: %v", err)
	}
	if err := s.Start(context.Background()); err != nil {
		t.Fatalf("start: %v", err)
	}
	t.Cleanup(s.Stop)
	snap := s.Snapshot()
	return s, fmt.Sprintf("ws://127.0.0.1:%d%s", snap.Port, snap.URLPath), results
}

// keinErgebnis fails when a result is waiting. SetMeasurementConfiguration
// reports synchronously, so once it returned, none can follow without a new
// connect.
func keinErgebnis(t *testing.T, results chan csms.MeasurementConfigurationResult) {
	t.Helper()
	select {
	case r := <-results:
		t.Fatalf("result without a station answer: %+v", r)
	default:
	}
}

// The station leaves after it took MeterValuesSampledData and before it
// answered StopTxnSampledData - before any readback, the drop that used to
// disable its measurement points. Its return is checked with a second station
// in TestMeasurementResultComesFromTheStationsThatStayed: returning at once
// here could overtake ocpp-go's handling of the drop, which then holds back
// every call to the returned station.
func TestMeasurementResultWaitsForAStationThatLeftBeforeItsReadback(t *testing.T) {
	s, endpoint, results := messServer(t)
	_, first, stop := connectStoppableStation(t, s, endpoint, messSaeule, time.Now)
	release := make(chan struct{})
	first.onChange = func(key string) error {
		if key == "StopTxnSampledData" {
			stop()
			<-release
		}
		return nil
	}
	err := s.SetMeasurementConfiguration(ctx5(t), messKonfiguration())
	close(release)
	if err == nil {
		t.Fatal("the update reported success although the station left before it answered")
	}
	keinErgebnis(t, results)
}

// Of two stations, the one that leaves before it answered counts as one that
// was not connected: the one that stayed decides the result, and the one that
// left gets the keys when it returns. The leaving station sorts first, and the
// CSMS works through stations in ID order, so the calls to the one that stayed
// pass ocpp-go's dispatcher after the drop and the return cannot overtake it.
func TestMeasurementResultComesFromTheStationsThatStayed(t *testing.T) {
	const blieb = "SAEULE-ZWEITE"
	s, endpoint, results := messServer(t)
	if _, err := s.Add(csms.AddRequest{ID: blieb}); err != nil {
		t.Fatalf("add: %v", err)
	}
	_, ging, stop := connectStoppableStation(t, s, endpoint, messSaeule, time.Now)
	_, stayed := connectStation(t, s, endpoint, blieb, time.Now)
	release := make(chan struct{})
	ging.onChange = func(key string) error {
		if key == "StopTxnSampledData" {
			stop()
			<-release
		}
		return nil
	}
	err := s.SetMeasurementConfiguration(ctx5(t), messKonfiguration())
	close(release)
	if err != nil {
		t.Fatalf("the station that stayed confirmed, but the update failed: %v", err)
	}
	want := csms.MeasurementConfigurationResult{Revision: 7, Applied: true}
	select {
	case r := <-results:
		if r != want {
			t.Fatalf("result: %+v, want %+v", r, want)
		}
	default:
		t.Fatal("the station that stayed confirmed, but no result was reported")
	}

	waitFor(t, "the CSMS recorded "+messSaeule+" as gone", func() bool {
		c, ok := s.Snapshot().ChargerByID(messSaeule)
		return ok && !c.Connected
	})
	_, back := connectStation(t, s, endpoint, messSaeule, time.Now)
	select {
	case r := <-results:
		if r != want {
			t.Fatalf("result after the station came back: %+v", r)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the station came back, but its connect confirmed nothing")
	}
	for name, st := range map[string]*station{"returned": back, "stayed": stayed} {
		st.mu.Lock()
		if st.config["MeterValuesSampledData"] != "Voltage" || st.config["StopTxnSampledData"] != "Voltage" ||
			st.targetedConfigurationReads == 0 {
			t.Errorf("%s station: %+v reads=%d", name, st.config, st.targetedConfigurationReads)
		}
		st.mu.Unlock()
	}
}

// What still counts as the station's refusal: its Rejected answer and its own
// CALLERROR.
func TestMeasurementResultStaysFinalForTheStationsOwnRefusal(t *testing.T) {
	for _, tc := range []struct {
		name   string
		refuse func(*station)
	}{
		{"Rejected", func(st *station) { st.readOnly = map[string]bool{"StopTxnSampledData": true} }},
		{"CALLERROR", func(st *station) {
			st.onChange = func(key string) error {
				if key == "StopTxnSampledData" {
					return ocpp.NewError(ocppj.PropertyConstraintViolation, "measurand not supported", "")
				}
				return nil
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, endpoint, results := messServer(t)
			_, st := connectStation(t, s, endpoint, messSaeule, time.Now)
			tc.refuse(st)
			if err := s.SetMeasurementConfiguration(ctx5(t), messKonfiguration()); err == nil {
				t.Fatal("a refused update reported success")
			}
			select {
			case r := <-results:
				want := csms.MeasurementConfigurationResult{Revision: 7, Applied: false,
					Reason: "ocpp_configuration_incompatible"}
				if r != want {
					t.Fatalf("result: %+v, want %+v", r, want)
				}
			default:
				t.Fatal("the station refused, but no result was reported")
			}
		})
	}
}

// A station on a WLAN that dropped silently looks connected until the socket
// times out; until then its calls go unanswered.
func TestMeasurementResultWaitsForAStationThatDoesNotAnswer(t *testing.T) {
	s, endpoint, results := messServer(t)
	_, st := connectStation(t, s, endpoint, messSaeule, time.Now)
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	st.onChange = func(key string) error {
		if key == "StopTxnSampledData" {
			<-release
		}
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if err := s.SetMeasurementConfiguration(ctx, messKonfiguration()); err == nil {
		t.Fatal("the update reported success although the station never answered")
	}
	keinErgebnis(t, results)
	if c, ok := s.Snapshot().ChargerByID(messSaeule); !ok || !c.Connected {
		t.Fatalf("the station is expected to be still connected: %+v", c)
	}
}
