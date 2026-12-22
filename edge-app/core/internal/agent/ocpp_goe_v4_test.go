package agent

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/lorenzodonini/ocpp-go/ocppj"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppcontrol"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppsim"
)

// The audit of the go-e Charger V4 (firmware 59.4) on a customer site found
// that it sends a BootNotification on every websocket connect, takes limits in
// amperes only and answers GetCompositeSchedule with NotImplemented. On the
// real box that meant 315 zero caps in 14 days, about 550 identical
// SetChargingProfile an hour and a readback asked every minute. The OCPP path
// is the same Go code on both box types; each case runs once per type.
func TestAGoeV4OnBothBoxTypesIsNotSetUpOverAndOverAgain(t *testing.T) {
	for _, art := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(art, func(t *testing.T) {
			a := ocppAgent(t, func(c *config.Config) { c.BoxArt = art })
			set := lastmgmt.Settings{GridLimitKw: 24, MarginPct: 10, RotationPeriod: 15 * time.Minute, MinPowerKw: 4.2,
				SurplusPolicy: lastmgmt.PolicySolarOnly, StoragePriority: lastmgmt.CarsBeforeStorage}.WithDefaults()
			a.ocpp.mu.Lock()
			a.ocpp.settings = set
			a.ocpp.mu.Unlock()
			if err := a.ocpp.store.Save(set); err != nil {
				t.Fatal(err)
			}
			if _, err := a.ocpp.srv.Add(csms.AddRequest{ID: "GOE", Connectors: 1, RatedKw: 11, MinKw: 4.2}); err != nil {
				t.Fatal(err)
			}
			st := ocppsim.New(ocppsim.GoEV4("GOE"))
			t.Cleanup(st.Stop)
			connect := func(redial func() error) {
				for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(20 * time.Millisecond) {
					if err := redial(); err == nil {
						return
					} else if !time.Now().Before(deadline) {
						t.Fatal(err)
					}
				}
			}
			connect(func() error { return st.Connect(ocppEndpoint(a)) })
			if err := a.ocpp.srv.SetControlPolicy(ocppcontrol.Policy{Revision: 1,
				Authorization: ocppcontrol.Authorization{Mode: "free"}, PhaseLimitsA: []float64{16, 16, 16},
				Electrical: []ocppcontrol.Electrical{{ChargePointID: "GOE", ConnectorID: 1, VoltageV: 230,
					Phases: []int{1, 2, 3}, MaxCurrentA: 16}}}); err != nil {
				t.Fatal(err)
			}
			commissioned := func() bool {
				c, _ := a.ocpp.srv.Snapshot().ChargerByID("GOE")
				a.ocpp.mu.Lock()
				fp := a.ocpp.commissioned["GOE"]
				a.ocpp.mu.Unlock()
				return c.ProfilesInForce() && fp != "" && c.CommissionError == ""
			}
			a.ocppStep(context.Background())
			waitUntil(t, "the go-e is set up", commissioned)
			if st.ZeroCaps() != 1 {
				t.Fatalf("first set-up: %d zero caps, want 1", st.ZeroCaps())
			}
			authKey := "ChangeConfiguration:AuthorizationCacheEnabled"
			if st.Count(authKey) != 1 {
				t.Fatalf("first set-up sent the authorization keys %d times, want 1", st.Count(authKey))
			}

			fallbacks := func() (int, int) {
				return st.Count("SetChargingProfile:" + ocppsim.PurposeTxDefault), st.Count("SetChargingProfile:" + ocppsim.PurposeMax)
			}
			for i := 0; i < 5; i++ {
				defaults0, max0 := fallbacks()
				before := a.ocpp.srv.Snapshot()
				c0, _ := before.ChargerByID("GOE")
				st.Drop()
				waitUntil(t, "the CSMS saw the socket drop", func() bool { c, _ := a.ocpp.srv.Snapshot().ChargerByID("GOE"); return !c.Connected })
				connect(func() error { return st.Connect(ocppEndpoint(a)) })
				waitUntil(t, "the reconnect booted", func() bool {
					c, _ := a.ocpp.srv.Snapshot().ChargerByID("GOE")
					return c.Connected && c.BootedAt.After(c0.BootedAt)
				})
				a.ocppStep(context.Background())
				waitUntil(t, "the go-e is set up behind the reconnect", func() bool {
					c, _ := a.ocpp.srv.Snapshot().ChargerByID("GOE")
					return commissioned() && c.CommissionedAt.After(c0.CommissionedAt)
				})
				if d, m := fallbacks(); d <= defaults0 || m <= max0 {
					t.Fatalf("reconnect %d: the fallback (%d->%d) and the maximum (%d->%d) must be installed again", i+1, defaults0, d, max0, m)
				}
			}
			if n := st.ZeroCaps(); n != 1 {
				t.Fatalf("5 reconnects with a BootNotification each: %d zero caps, want 1", n)
			}
			if n := st.Count(authKey); n != 1 {
				t.Fatalf("5 reconnects sent the authorization keys %d times in total, want 1", n)
			}
			// A new firmware is another station behind the same ID: the stack is taken again.
			st.Drop()
			waitUntil(t, "the CSMS saw the socket drop", func() bool { c, _ := a.ocpp.srv.Snapshot().ChargerByID("GOE"); return !c.Connected })
			st.Reboot("59.5")
			connect(func() error { return st.Connect(ocppEndpoint(a)) })
			a.ocppStep(context.Background())
			waitUntil(t, "set up after the firmware change", func() bool { return st.ZeroCaps() == 2 && commissioned() })
			if n := st.Count(authKey); n != 2 {
				t.Fatalf("the firmware change must take the station over again, authorization keys sent %d times, want 2", n)
			}
		})
	}
}

// A go-e that is charging gets its limit written on every 20 s tick, but a pass
// woken by a change signal (every MeterValues) writes only a changed limit or
// one running short (S4: about 550 identical writes an hour). The dead man's
// switch stays: the tick refreshes well inside the profile's 120 s.
func TestAnUnchangedLimitIsNotWrittenOnEveryChangePass(t *testing.T) {
	for _, art := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(art, func(t *testing.T) {
			a, st := goeRigWith(t, false, func(c *config.Config) { c.BoxArt = art }, ocppsim.GoEV4("GOE"))
			tx := func() int { return st.Count("SetChargingProfile:" + ocppsim.PurposeTx) }

			for i := 0; i < 9; i++ {
				sunStep(t, a, st, 0.5, 7.5)
			}
			writes := st.TxLimitsW()
			if len(writes) == 0 {
				t.Fatal("the limit was never written")
			}
			// The whole run takes about a second against a profile that stays
			// valid for 120 s: a write that repeats the previous value is the
			// bug (the value itself may still settle while the sun averages).
			for i := 1; i < len(writes); i++ {
				if writes[i] == writes[i-1] {
					t.Fatalf("the unchanged limit %.0f W was written again: %v", writes[i], writes)
				}
			}

			before := tx()
			sunStep(t, a, st, 0.5, 5.5)
			sunStep(t, a, st, 0.5, 5.5)
			if tx() <= before {
				t.Fatal("a changed limit must be written at once")
			}
		})
	}
}

// S5: a go-e answers GetCompositeSchedule with NotImplemented. The box asks
// once, keeps that across a reconnect, asks again only for new firmware, and
// the surface says the readback is not supported instead of "Keine Antwort".
func TestANotImplementedReadbackIsAskedOnceAndNamed(t *testing.T) {
	for _, art := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(art, func(t *testing.T) {
			a, st := goeRigWith(t, false, func(c *config.Config) { c.BoxArt = art }, ocppsim.GoEV4("GOE"))
			sunStep(t, a, st, 0.5, 7.5)
			ask := func() {
				for i := 0; i < 3; i++ {
					_, verdict, err := a.ocpp.srv.ReadBack(context.Background(), "GOE", 1)
					if err != nil || verdict != csms.ReadbackUnknown {
						t.Fatalf("readback: verdict %q err %v", verdict, err)
					}
				}
			}
			ask()
			if n := st.Count("GetCompositeSchedule"); n != 1 {
				t.Fatalf("GetCompositeSchedule asked %d times, want once", n)
			}
			note := goeView(t, a).ReadbackNote
			if !strings.Contains(note, "nicht unterstützt") || strings.Contains(note, "Keine Antwort") {
				t.Fatalf("the note must say the readback is not supported: %q", note)
			}
			redial := func() {
				st.Drop()
				waitUntil(t, "the CSMS saw the socket drop", func() bool { c, _ := a.ocpp.srv.Snapshot().ChargerByID("GOE"); return !c.Connected })
				for deadline := time.Now().Add(5 * time.Second); st.Connect(ocppEndpoint(a)) != nil; time.Sleep(20 * time.Millisecond) {
					if time.Now().After(deadline) {
						t.Fatal("redial failed")
					}
				}
			}
			redial()
			ask()
			if n := st.Count("GetCompositeSchedule"); n != 1 {
				t.Fatalf("after a reconnect the box asked again (%d), want once in total", n)
			}
			st.Reboot("59.5")
			redial()
			ask()
			if n := st.Count("GetCompositeSchedule"); n != 2 {
				t.Fatalf("new firmware must be asked once more: %d, want 2", n)
			}
		})
	}
}

// S5 adverse: a readback that fails for another reason than a missing feature
// is no "not supported". It must say "Keine Antwort" and be asked again, or a
// passing fault would silence the readback until the next firmware change.
func TestAFailedReadbackIsNotRememberedAsNotSupported(t *testing.T) {
	for _, art := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(art, func(t *testing.T) {
			sim := ocppsim.GoEV4("GOE")
			sim.CompositeNotImplemented = false
			sim.CompositeError = ocppj.InternalError
			a, st := goeRigWith(t, false, func(c *config.Config) { c.BoxArt = art }, sim)
			sunStep(t, a, st, 0.5, 7.5)
			base := st.Count("GetCompositeSchedule")
			for i := 1; i <= 2; i++ {
				if _, _, err := a.ocpp.srv.ReadBack(context.Background(), "GOE", 1); err == nil {
					t.Fatal("a station error must be returned")
				}
				if n := st.Count("GetCompositeSchedule") - base; n != i {
					t.Fatalf("after %d readbacks the station was asked %d times, want %d", i, n, i)
				}
			}
			note := goeView(t, a).ReadbackNote
			if !strings.Contains(note, "Keine Antwort") || strings.Contains(note, "nicht unterstützt") {
				t.Fatalf("the note must stay Keine Antwort: %q", note)
			}
		})
	}
}
