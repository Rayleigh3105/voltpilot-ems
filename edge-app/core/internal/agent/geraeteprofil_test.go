package agent

// A device read by its Geräteprofil (docs/contracts/v2/geraeteprofil.md): the
// customer's ask was that it counts in the energy balance without manual work,
// on both box kinds, without any write, and not at all after "Nein". Simulator
// evidence, no hardware acceptance.

import (
	"context"
	"encoding/json"
	"math"
	"net"
	"os"
	"strconv"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

const (
	gpHybrid = "5b0c1e0a-0000-4000-8000-000000000001"
	gpNetz   = "5b0c1e0a-0000-4000-8000-000000000002"
	gpHaus   = "5b0c1e0a-0000-4000-8000-000000000003"
)

// gpSim is the device of the shared vectors at its midday reading.
func gpSim(t *testing.T) (*geraetsim.Geraet, map[string]any) {
	t.Helper()
	raw, err := os.ReadFile("../../../../docs/contracts/v2/geraeteprofil-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Profile map[string]any `json:"profile"`
		Decode  []struct {
			Answers []struct {
				Kind    string
				Address uint16
				Words   []uint16
			}
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	sim, err := geraetsim.Start("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sim.Close() })
	for _, answer := range v.Decode[0].Answers {
		for i, word := range answer.Words {
			if answer.Kind == "input" {
				sim.Input(answer.Address+uint16(i), word)
			} else {
				sim.Holding(answer.Address+uint16(i), word)
			}
		}
	}
	return sim, v.Profile
}

func gpPush(t *testing.T, sim *geraetsim.Geraet, profil map[string]any, vergleich string) entities.Registry {
	t.Helper()
	host, portS, _ := net.SplitHostPort(sim.Addr())
	port, _ := strconv.Atoi(portS)
	driver, err := json.Marshal(map[string]any{"communication": "modbus_profil", "brand": "sungrow", "model": "SH10RT",
		"connection": map[string]any{"ip": host, "port": port, "unit_id": 1, "vergleich": vergleich, "profil": profil}})
	if err != nil {
		t.Fatal(err)
	}
	return portalPush("2027-01-01T12:00:00Z",
		applyEntity(gpHybrid, entities.TypeBatteryHybrid, string(driver)),
		applyEntity(gpNetz, entities.TypeGridMeter, ""),
		applyEntity(gpHaus, entities.TypeHouseLoad, ""))
}

func gpBox(t *testing.T, boxArt string, reg entities.Registry) *Agent {
	t.Helper()
	a := newGateTestAgent(t)
	a.Cfg.BoxArt = boxArt
	a.Cfg.ControlEnabled, a.Cfg.ConsumerControlEnabled = false, false
	a.applyEntityRegistry(reg)
	if rec := a.componentRecord(); rec.Held != "" || rec.Refused != "" {
		t.Fatalf("Push nicht angewandt: %+v", rec)
	}
	return a
}

func TestAProfileDeviceFormsTheSiteSampleOnBothBoxKinds(t *testing.T) {
	for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtDocker} {
		t.Run(boxArt, func(t *testing.T) {
			sim, profil := gpSim(t)
			a := gpBox(t, boxArt, gpPush(t, sim, profil, "ja"))

			a.runGeraeteprofilPoll(context.Background(), time.Now())

			m := entnimm(t, a)
			for channel, want := range map[string]float64{"pv_power_kw": 6.4, "power_kw": -3.2, "load_kw": 1.1, "soc_pct": 64} {
				if got, has := m[channel]; !has || !nahe(got, want) {
					t.Errorf("%s = %v (present=%v), want %v; sample %v", channel, got, has, want, m)
				}
			}
			if w := sim.Geschrieben(); len(w) != 0 {
				t.Errorf("a profile device was written to: %v", w)
			}
		})
	}
}

// Beside an inverter a profile grid meter is the grid point: the inverter's own
// phase currents must not guard the main fuse. After "Nein" the meter does not
// count and the inverter's stay in charge.
func TestAProfileGridMeterTakesTheGridPointFromTheInverter(t *testing.T) {
	for vergleich, zaehlt := range map[string]bool{"ja": true, "nein": false} {
		t.Run(vergleich, func(t *testing.T) {
			sim, profil := gpSim(t)
			reg := gpPush(t, sim, profil, vergleich)
			reg.Entities = []entities.Entity{applyEntity(gpNetz, entities.TypeGridMeter, string(reg.Entities[0].Driver))}
			a := gpBox(t, geraetesuche.BoxArtEdgeLight, reg)
			a.invMu.Lock()
			a.inv = &inverter.Selection{Brand: "kostal", Model: "plenticore-plus", Family: "kostal_plenticore"}
			a.invMu.Unlock()
			statement := sources.BalanceSettings{PrimaryMeterLocation: guards.MeterAtGridPoint}
			if _, err := a.SetBalance(statement); err != nil {
				t.Fatal(err)
			}
			a.runGeraeteprofilPoll(context.Background(), time.Now())

			a.onLocalTelemetry("edge/telemetry", []byte(`{"power_kw":9.9,"grid_current_l1_a":31.4,`+
				`"grid_current_l2_a":5,"grid_current_l3_a":7}`))

			sum := a.phaseProtectionSummary()
			if phases := sum != nil && sum.Peak != nil; phases == zaehlt {
				t.Errorf("inverter phases counted = %v beside a meter that counts = %v", phases, zaehlt)
			}
			_, info := a.leaderVerdict(time.Now())
			if hint := info.Hint == guards.LeaderHintOneTimeTest; hint == zaehlt {
				t.Errorf("one-time-test hint = %v with a counting meter = %v", hint, zaehlt)
			}
			// The two meters disagree for minutes: the inverter must not lead.
			later := time.Now()
			for s := 15; s <= 180; s += 15 {
				later = time.Now().Add(time.Duration(s) * time.Second)
				a.foldSiteSample(later.UTC(), map[string]float64{"power_kw": 9.9},
					map[string]float64{"power_kw": 9.9}, nil, nil)
			}
			v, compared := a.leaderVerdict(later)
			if mismatch := compared.Plausibility == guards.MeterPlausibilityMismatch; v.Leads == zaehlt || mismatch != zaehlt {
				t.Errorf("inverter leads = %v, plausibility %s, against a differing meter that counts = %v",
					v.Leads, compared.Plausibility, zaehlt)
			}
			// Without the inverter's own reading only the meter is left.
			statement.PrimaryGridNotSiteTotal = true
			if _, err := a.SetBalance(statement); err != nil {
				t.Fatal(err)
			}
			if got := a.ownGridPointConfigured(); got != zaehlt {
				t.Errorf("own grid point = %v, want %v", got, zaehlt)
			}
		})
	}
}

// An unreadable battery leaves the house unknown - it is not 0.
func TestAProfileBatteryWithoutReadingLeavesTheHouseUnknown(t *testing.T) {
	sim, profil := gpSim(t)
	sim.Input(13021, 0xFFFF) // the profile's no-value word of the battery
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "ja"))

	a.runGeraeteprofilPoll(context.Background(), time.Now())

	m := entnimm(t, a)
	if load, has := m["load_kw"]; has {
		t.Errorf("load_kw = %v although the battery has no reading", load)
	}
	if !nahe(m["pv_power_kw"], 6.4) || !nahe(m["power_kw"], -3.2) {
		t.Errorf("the other values stay: %v", m)
	}
}

// "Nein": the values reach the component, never the site sample.
func TestAProfileDeviceAnsweredNeinStaysOutOfTheBalance(t *testing.T) {
	sim, profil := gpSim(t)
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "nein"))

	a.runGeraeteprofilPoll(context.Background(), time.Now())

	if e, ok := a.buf.Next(); ok {
		t.Fatalf("a sample was formed from values the customer rejected: %+v", e)
	}
	g := a.syncGeraeteprofile()[0]
	if got := g.frisch(time.Now())["pv"]; !nahe(got, 6.4) {
		t.Errorf("the component still shows its reading, got %v", got)
	}
}

// A profile meter at the connection point replaces the inverter's own grid
// reading, and a profile producer adds to its PV.
func TestAProfileMeterAndProducerJoinAnInvertersSample(t *testing.T) {
	sim, profil := gpSim(t)
	reg := gpPush(t, sim, profil, "ja")
	driver := string(reg.Entities[0].Driver)
	reg.Entities = []entities.Entity{
		applyEntity(gpNetz, entities.TypeGridMeter, driver),
		applyEntity(gpHybrid, entities.TypeProducer, driver),
	}
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, reg)
	a.runGeraeteprofilPoll(context.Background(), time.Now())
	for _, ok := a.buf.Next(); ok; _, ok = a.buf.Next() {
		entnimm(t, a)
	}

	inverter := map[string]float64{"pv_power_kw": 1, "power_kw": 5, "load_kw": 2}
	a.foldSiteSample(time.Now().UTC(), inverter, map[string]float64{"power_kw": 5}, nil, nil)

	m := entnimm(t, a)
	if !nahe(m["pv_power_kw"], 7.4) || !nahe(m["power_kw"], -3.2) {
		t.Errorf("PV = inverter + producer, grid = meter: %v", m)
	}
}

// The wizard's connection test shows what the device reads right now, in the
// balance's units, before anything is saved.
func TestTheConnectionTestReadsAnUnsavedProfileDevice(t *testing.T) {
	sim, profil := gpSim(t)
	reg := gpPush(t, sim, profil, "")
	var driver struct{ Connection json.RawMessage }
	if err := json.Unmarshal(reg.Entities[0].Driver, &driver); err != nil {
		t.Fatal(err)
	}
	a := newGateTestAgent(t)

	res := a.runProbeTestConnection(probe.Op{ID: "t1", Op: probe.OpTestConnection, Brand: "sungrow", Connection: driver.Connection})

	if !res.OK || res.Reading == nil {
		t.Fatalf("test failed: %+v", res)
	}
	got, _ := json.Marshal(res.Reading)
	want := `{"pv_kw":6.4,"load_kw":1.1,"grid_kw":-3.2,"soc_pct":64,"battery_kw":2.1,"temperature_c":21.5}`
	if string(got) != want {
		t.Errorf("reading = %s, want %s", got, want)
	}
}

// "Nein" and the later comparison: the portal reads the values of a device the
// box is already reading, and the device takes only one connection.
func TestTheConnectionTestOfAReadDeviceUsesItsReadersConnection(t *testing.T) {
	sim, profil := gpSim(t)
	sim.NurEineVerbindung()
	reg := gpPush(t, sim, profil, "nein")
	var driver struct{ Connection json.RawMessage }
	if err := json.Unmarshal(reg.Entities[0].Driver, &driver); err != nil {
		t.Fatal(err)
	}
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, reg)
	a.runGeraeteprofilPoll(context.Background(), time.Now())

	res := a.runProbeTestConnection(probe.Op{ID: "t2", Op: probe.OpTestConnection, Brand: "sungrow", Connection: driver.Connection})

	if !res.OK || res.Reading == nil || res.Reading.PvKw == nil || !nahe(*res.Reading.PvKw, 6.4) {
		t.Fatalf("test failed: %+v", res)
	}
	if n := sim.Abgewiesen(); n != 0 {
		t.Errorf("%d second connections to a one-connection device", n)
	}
	sim.Input(13021, 0xFFFF)
	a.runGeraeteprofilPoll(context.Background(), time.Now().Add(gpReadInterval))
	if v := sim.Verbindungen(); v != 1 {
		t.Errorf("connections = %d, want the reader's one to stay open", v)
	}
}

// The inverter the box already holds (chosen on its setup page) is changed to a
// profile device in the portal: the profile counts, without manual work.
func TestAProfileInverterReplacesTheStoredSelection(t *testing.T) {
	sim, profil := gpSim(t)
	a := newGateTestAgent(t)
	a.Cfg.BoxArt = geraetesuche.BoxArtEdgeLight
	if _, err := a.SetInverter(inverter.SelectionRequest{Brand: "generic_modbus", Model: "sunspec",
		Connection: inverter.Connection{IP: "192.168.178.40", Port: 502}}); err != nil {
		t.Fatal(err)
	}

	a.applyEntityRegistry(gpPush(t, sim, profil, "ja"))
	a.runGeraeteprofilPoll(context.Background(), time.Now())

	if sel, ok := a.GetInverter(); ok {
		t.Fatalf("the replaced selection is still held: %+v", sel)
	}
	if _, ok, err := a.invStore.Load(); ok || err != nil {
		t.Errorf("a restart would bring the replaced selection back: ok=%v err=%v", ok, err)
	}
	if m := entnimm(t, a); !nahe(m["pv_power_kw"], 6.4) {
		t.Errorf("sample = %v", m)
	}
}

// "No reading" ends the last value even when another register of the same round
// failed.
func TestNoReadingEndsTheValueThoughAnotherRequestFailed(t *testing.T) {
	sim, profil := gpSim(t)
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "ja"))
	now := time.Now()
	a.runGeraeteprofilPoll(context.Background(), now)
	g := a.syncGeraeteprofile()[0]

	sim.Input(13021, 0xFFFF)
	// The block is answered, the request after it is not: the round ends while
	// waiting for the minimum distance.
	g.def.Profile.MinRequestGapMs, g.zuletzt = 10000, time.Time{}
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	a.leseProfil(ctx, g, now.Add(11*time.Second))

	if g.fehler == "" {
		t.Fatal("precondition: a request of this round failed")
	}
	if v, has := g.frisch(time.Now())["batterie"]; has {
		t.Errorf("batterie = %v after the device said it has no reading", v)
	}
}

// A named state of charge is a battery: without a power value it is unknown.
func TestAProfileWithOnlyTheStateOfChargeLeavesTheHouseUnknown(t *testing.T) {
	sim, profil := gpSim(t)
	channels := profil["channels"].([]any)
	var ohne []any
	for _, c := range channels {
		if c.(map[string]any)["meaning"] != "battery" {
			ohne = append(ohne, c)
		}
	}
	profil["channels"] = ohne
	a := gpBox(t, geraetesuche.BoxArtEdgeLight, gpPush(t, sim, profil, "ja"))

	a.runGeraeteprofilPoll(context.Background(), time.Now())

	m := entnimm(t, a)
	if load, has := m["load_kw"]; has {
		t.Errorf("load_kw = %v although the battery power is unknown", load)
	}
	if !nahe(m["soc_pct"], 64) {
		t.Errorf("sample = %v", m)
	}
}

// The device search must not connect a second time to what the box reads.
func TestTheSearchKnowsAProfileDeviceTheBoxReads(t *testing.T) {
	sim, profil := gpSim(t)
	reg := gpPush(t, sim, profil, "ja")
	reg.Entities[0].Driver = json.RawMessage(`{"communication":"modbus_profil","brand":"sungrow","model":"SH10RT",` +
		`"connection":{"ip":"192.168.178.70","port":502,"unit_id":1,"vorlage":"sungrow-sh-rt"}}`)
	a := newGateTestAgent(t)
	a.entRegistry = reg

	b := a.geraetesucheBekannt()

	if len(b) != 1 || b[0].Vorlage != "sungrow-sh-rt" || b[0].Zaehler || b[0].Modell != "SH10RT" {
		t.Fatalf("known: %+v", b)
	}
}

// Intent (VOE-608): a logger's PV total of the site beside an inverter that is
// read on its own - nothing counts twice, and reading one of the logger's
// inverters directly must not shrink the site to that one inverter.
func TestASiteTotalBesideADirectlyReadInverterNeverAddsUp(t *testing.T) {
	for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtDocker} {
		for name, f := range map[string]struct {
			primary, want float64
		}{
			"one of the logger's inverters": {primary: 4, want: 6.4},
			"all of them":                   {primary: 6.4, want: 6.4},
			"an idle inverter":              {primary: 0, want: 6.4},
		} {
			t.Run(boxArt+"/"+name, func(t *testing.T) {
				sim, profil := gpSim(t)
				for _, c := range profil["channels"].([]any) {
					if channel := c.(map[string]any); channel["meaning"] == "solar" {
						channel["site_total"] = true
					}
				}
				push := gpPush(t, sim, profil, "ja")
				logger := applyEntity(gpHybrid, entities.TypeProducer, string(push.Entities[0].Driver))
				push.Entities = []entities.Entity{logger, applyEntity(gpHaus, entities.TypeHouseLoad, "")}
				a := gpBox(t, boxArt, push)

				a.runGeraeteprofilPoll(context.Background(), time.Now())
				for {
					e, ok := a.buf.Next()
					if !ok {
						break
					}
					_ = a.buf.Ack(e.Seq)
				}
				a.foldSiteSample(time.Now().UTC(), map[string]float64{"pv_power_kw": f.primary},
					map[string]float64{"pv_power_kw": f.primary}, nil, nil)

				if got := entnimm(t, a)["pv_power_kw"]; !nahe(got, f.want) {
					t.Errorf("site PV = %v, want %v", got, f.want)
				}
			})
		}
	}
}

// VOE-609: a profile grid meter guards the main fuse like any meter that reads
// per phase. Register layout and values: Janitza's address list, UMG 604
// (float32 at 19000..19027), a house that exports on L2.
func TestAProfileGridMeterFeedsThePhaseProtectionOnTheGoCoreBoxes(t *testing.T) {
	var profil map[string]any
	if err := json.Unmarshal([]byte(`{"schema_version":"1.0","min_request_gap_ms":0,
		"blocks":[{"kind":"holding","address":19000,"count":28}],
		"channels":[
		{"slug":"grid_voltage_l1_v","label":"Spannung L1","unit":"V","min_read_interval_s":5,"register":{"kind":"holding","address":19000,"data_type":"float32"}},
		{"slug":"grid_voltage_l2_v","label":"Spannung L2","unit":"V","min_read_interval_s":5,"register":{"kind":"holding","address":19002,"data_type":"float32"}},
		{"slug":"grid_voltage_l3_v","label":"Spannung L3","unit":"V","min_read_interval_s":5,"register":{"kind":"holding","address":19004,"data_type":"float32"}},
		{"slug":"grid_current_l1_a","label":"Strom L1","unit":"A","min_read_interval_s":5,"register":{"kind":"holding","address":19012,"data_type":"float32"}},
		{"slug":"grid_current_l2_a","label":"Strom L2","unit":"A","min_read_interval_s":5,"register":{"kind":"holding","address":19014,"data_type":"float32"}},
		{"slug":"grid_current_l3_a","label":"Strom L3","unit":"A","min_read_interval_s":5,"register":{"kind":"holding","address":19016,"data_type":"float32"}},
		{"slug":"power_l1_kw","label":"Leistung L1","unit":"kW","scale":0.001,"min_read_interval_s":5,"register":{"kind":"holding","address":19020,"data_type":"float32"}},
		{"slug":"power_l2_kw","label":"Leistung L2","unit":"kW","scale":0.001,"min_read_interval_s":5,"register":{"kind":"holding","address":19022,"data_type":"float32"}},
		{"slug":"power_l3_kw","label":"Leistung L3","unit":"kW","scale":0.001,"min_read_interval_s":5,"register":{"kind":"holding","address":19024,"data_type":"float32"}},
		{"slug":"netz","label":"Netzleistung","unit":"kW","scale":0.001,"meaning":"grid","positive":"import","register":{"kind":"holding","address":19026,"data_type":"float32"}}]}`), &profil); err != nil {
		t.Fatal(err)
	}
	for _, boxArt := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie, geraetesuche.BoxArtDocker} {
		t.Run(boxArt, func(t *testing.T) {
			sim, err := geraetsim.Start("127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sim.Close() })
			for address, v := range map[uint16]float32{
				19000: 231, 19002: 232, 19004: 229,
				19012: 10, 19014: 2, 19016: 4,
				19020: 2300, 19022: -460, 19024: 920,
				19026: 2760,
			} {
				bits := math.Float32bits(v)
				sim.Holding(address, uint16(bits>>16))
				sim.Holding(address+1, uint16(bits))
			}
			reg := gpPush(t, sim, profil, "ja")
			raw, _ := json.Marshal(profil)
			if _, fehler := geraeteprofil.Lies(raw); len(fehler) > 0 {
				t.Fatal(fehler)
			}
			reg.Entities = []entities.Entity{applyEntity(gpNetz, entities.TypeGridMeter, string(reg.Entities[0].Driver))}
			a := gpBox(t, boxArt, reg)

			a.runGeraeteprofilPoll(context.Background(), time.Now())

			p := a.phaseProtection()
			p.mu.Lock()
			defer p.mu.Unlock()
			if !geraetesuche.GoKern(boxArt) {
				if p.gridSeen {
					t.Error("the Docker box reads no phases for the protection")
				}
				return
			}
			if !p.gridSeen || p.gridV != [3]float64{231, 232, 229} {
				t.Fatalf("Phasenschutz ohne Zählerwerte: gesehen=%v Spannung=%v", p.gridSeen, p.gridV)
			}
			if p.peak == nil || p.peak.ImportA[0] == nil || *p.peak.ImportA[0] != 10 || p.peak.ImportA[2] == nil || *p.peak.ImportA[2] != 4 {
				t.Errorf("Bezugsspitze je Phase = %+v, want L1 10 A, L3 4 A", p.peak)
			}
			if p.peak != nil && p.peak.ImportA[1] != nil && *p.peak.ImportA[1] > 0 {
				t.Errorf("L2 speist ein, steht aber als Bezug von %v A", *p.peak.ImportA[1])
			}
		})
	}
}
