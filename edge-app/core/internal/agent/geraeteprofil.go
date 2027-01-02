package agent

// Devices read by a Geräteprofil (docs/contracts/v2/geraeteprofil.md): the CORE
// reads them itself on both box kinds - Node-RED has no flow for them - and
// only ever reads. Their values reach the site sample through the one fold
// (foldSiteSample) and the component through its entity telemetry.

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/gridphases"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/guards"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbustcp"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/wallbox"
)

// gpReadInterval is the interval of a value that enters the balance and has
// none of its own: the cadence of the site sample (sourcesSampleEvery).
const gpReadInterval = 5 * time.Second

type profilGeraet struct {
	entityID   string
	entityType string
	def        geraeteprofil.Definition
	quelle     string // entity type + driver.connection: a change starts over

	// mu serializes the exchanges on the one connection; it is held across
	// network I/O, so the fold never takes it.
	mu      sync.Mutex
	client  *modbustcp.Client
	gelesen map[string]time.Time // channel slug -> last read attempt
	zuletzt time.Time            // last request, for min_request_gap_ms
	fehler  string

	// blatt is the control sheet of a wallbox without OCPP (wallbox_treiber.go),
	// nil for every other device.
	blatt  *wallbox.Blatt
	steuer wallboxSteuerung
	// bereit: the wallbox holds the box's failsafe.
	bereit atomic.Bool

	busy, steuert atomic.Bool
	zu            atomic.Bool // left the registry or changed: never connect again

	wertMu sync.Mutex
	werte  map[string]logikMesswert // channel slug -> value
}

// frisch is the values no older than mbStale.
func (g *profilGeraet) frisch(now time.Time) map[string]float64 {
	g.wertMu.Lock()
	defer g.wertMu.Unlock()
	out := map[string]float64{}
	for slug, w := range g.werte {
		if now.Sub(w.at) <= mbStale {
			out[slug] = w.v
		}
	}
	return out
}

// seit is the read time of the oldest value with this meaning.
func (g *profilGeraet) seit(meaning string) (oldest time.Time) {
	g.wertMu.Lock()
	defer g.wertMu.Unlock()
	for _, c := range g.def.Profile.Channels {
		if at := g.werte[c.Slug].at; c.Meaning == meaning && (oldest.IsZero() || at.Before(oldest)) {
			oldest = at
		}
	}
	return oldest
}

func (g *profilGeraet) schliesse() {
	g.zu.Store(true)
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.client != nil {
		_ = g.client.Close()
		g.client = nil
	}
}

// syncGeraeteprofile follows the registry like syncModbusGeraete.
func (a *Agent) syncGeraeteprofile() []*profilGeraet {
	a.entMu.Lock()
	reg := a.entRegistry
	a.entMu.Unlock()
	a.gpMu.Lock()
	if a.gpGeraete == nil {
		a.gpGeraete = map[string]*profilGeraet{}
		a.gpAbgelehnt = map[string]string{}
	}
	da := map[string]bool{}
	changed := false
	for _, e := range reg.Entities {
		def, connection, fehler, ok := geraeteprofil.AusEntity(e)
		if !ok {
			if len(fehler) > 0 && a.gpAbgelehnt[e.ID] != connection {
				a.gpAbgelehnt[e.ID] = connection
				slog.Warn("Geräteprofil: Definition verletzt die Regeln - das Gerät wird nicht gelesen",
					"entity", e.ID, "fehler", fmt.Sprint(fehler))
			}
			continue
		}
		delete(a.gpAbgelehnt, e.ID)
		da[e.ID] = true
		quelle := e.Type + "\n" + connection
		old := a.gpGeraete[e.ID]
		if old != nil && old.quelle == quelle {
			continue
		}
		if old != nil {
			go old.schliesse()
		}
		changed = true
		a.gpGeraete[e.ID] = &profilGeraet{entityID: e.ID, entityType: e.Type, def: def, quelle: quelle,
			blatt: wallboxBlatt(e.Type, connection), gelesen: map[string]time.Time{}, werte: map[string]logikMesswert{}}
		slog.Info("Geräteprofil: Gerät wird gelesen", "entity", e.ID,
			"ziel", net.JoinHostPort(def.IP, strconv.Itoa(def.Port)), "zaehlt", def.Counts())
	}
	for id, g := range a.gpGeraete {
		if !da[id] {
			go g.schliesse()
			delete(a.gpGeraete, id)
			changed = true
		}
	}
	out := make([]*profilGeraet, 0, len(a.gpGeraete))
	for _, g := range a.gpGeraete {
		out = append(out, g)
	}
	a.gpMu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].entityID < out[j].entityID })
	if changed {
		a.reapplyEnvelope()
	}
	return out
}

// hatSpeicher: a state of charge proves a battery even where the profile names
// no power for it, and that power is then unknown, not 0.
func hatSpeicher(p geraeteprofil.Profile) bool {
	return p.Has(geraeteprofil.Battery) || p.Has(geraeteprofil.Soc)
}

// profilBilanz is what all profile devices together add to the site sample.
type profilBilanz struct {
	pv, battery, meterGrid, hybridGrid, soc *float64
	pvAdds                                  map[string]float64 // entity -> its part of pv
	pvMix, meterMix                         []string
	meterAt                                 time.Time // of meterGrid
	// storageUnknown: a battery of a profile device is not accounted for (no
	// reading, or the device does not count), so the house is not measurable.
	storageUnknown bool
}

func addKw(sum, v *float64) *float64 {
	if v == nil {
		return sum
	}
	total := *v
	if sum != nil {
		total += *sum
	}
	return &total
}

// otherPvKw is what the inverter and the further sources deliver (see SolarSum).
func (a *Agent) profilBeitrag(now time.Time, otherPvKw float64) profilBilanz {
	var out profilBilanz
	var solar []geraeteprofil.Beitrag
	var solarID []string
	geraete := a.syncGeraeteprofile()
	// The hybrid's own site total before a further logger's.
	sort.SliceStable(geraete, func(i, j int) bool {
		return geraete[i].entityType == entities.TypeBatteryHybrid && geraete[j].entityType != entities.TypeBatteryHybrid
	})
	for _, g := range geraete {
		b := g.def.Balance(g.entityType, g.frisch(now))
		if g.entityType == entities.TypeBatteryHybrid && hatSpeicher(g.def.Profile) &&
			(!g.def.Counts() || !g.def.Profile.Has(geraeteprofil.Battery) || b.Missing[geraeteprofil.Battery]) {
			out.storageUnknown = true
		}
		out.battery = addKw(out.battery, b.BatteryKw)
		solar, solarID = append(solar, b), append(solarID, g.entityID)
		if out.soc == nil {
			out.soc = b.SocPct
		}
		switch {
		case b.GridKw == nil:
		case g.entityType == entities.TypeGridMeter && out.meterGrid == nil:
			out.meterGrid = b.GridKw
			out.meterAt = g.seit(geraeteprofil.Grid)
			out.meterMix = []string{"gp:" + g.entityID}
		case g.entityType == entities.TypeBatteryHybrid && out.hybridGrid == nil:
			out.hybridGrid = b.GridKw
		}
	}
	var adds []*float64
	out.pv, adds = geraeteprofil.SolarSum(solar, otherPvKw)
	out.pvAdds = map[string]float64{}
	for i, v := range adds {
		if v != nil {
			out.pvAdds[solarID[i]] = *v
			out.pvMix = append(out.pvMix, "gp:"+solarID[i])
		}
	}
	return out
}

// profilEnergie reports which of PV and storage the counting profile devices
// bring: their ratings are unknown, so the envelope must not bound them.
func (a *Agent) profilEnergie() (pv, storage bool) {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	for _, g := range a.gpGeraete {
		if !g.def.Counts() {
			continue
		}
		switch g.entityType {
		case entities.TypeBatteryHybrid:
			pv = pv || g.def.Profile.Has(geraeteprofil.Solar)
			storage = storage || hatSpeicher(g.def.Profile)
		case entities.TypeProducer:
			pv = pv || g.def.Profile.Has(geraeteprofil.Solar)
		}
	}
	return pv, storage
}

// profilNetzzaehler: a profile device is the plant's grid meter.
func (a *Agent) profilNetzzaehler() bool {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	for _, g := range a.gpGeraete {
		if g.entityType == entities.TypeGridMeter && g.def.Counts() && g.def.Profile.Has(geraeteprofil.Grid) {
			return true
		}
	}
	return false
}

// startGeraeteprofilPoll reads each device in its own goroutine, so a silent
// one does not delay the others.
func (a *Agent) startGeraeteprofilPoll(ctx context.Context) {
	a.done.Add(1)
	go func() {
		defer a.done.Done()
		t := time.NewTicker(mbPollTick)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				for _, g := range a.syncGeraeteprofile() {
					g.schliesse()
				}
				return
			case now := <-t.C:
				for _, g := range a.syncGeraeteprofile() {
					if !g.busy.CompareAndSwap(false, true) {
						continue
					}
					a.done.Add(1)
					go func() {
						defer a.done.Done()
						defer g.busy.Store(false)
						a.leseProfil(ctx, g, now)
					}()
				}
			}
		}
	}()
}

// runGeraeteprofilPoll reads every device once, one after the other.
func (a *Agent) runGeraeteprofilPoll(ctx context.Context, now time.Time) {
	for _, g := range a.syncGeraeteprofile() {
		a.leseProfil(ctx, g, now)
	}
}

func (a *Agent) leseProfil(ctx context.Context, g *profilGeraet, now time.Time) {
	kanaele, ok := a.liesKanaele(ctx, g, now)
	if !ok {
		return
	}
	if len(kanaele) > 0 && a.Bus != nil {
		raw, _ := json.Marshal(map[string]any{
			"schema_version": entities.SchemaVersion,
			"entity_id":      g.entityID,
			"ts":             now.UTC().Format(time.RFC3339),
			"channels":       kanaele,
		})
		if err := a.Bus.Publish(entities.TelemetryTopic(g.entityID), raw, false); err != nil {
			slog.Warn("Geräteprofil: Messwerte nicht veröffentlicht", "entity", g.entityID, "err", err)
		}
	}
	a.profilPhasen(g, now, kanaele)
	a.sourcesSiteSample(now)
}

var phasenLeistung = [3]string{sources.MeterPowerL1Kw, sources.MeterPowerL2Kw, sources.MeterPowerL3Kw}

// profilPhasen feeds the phase protection from a profile grid meter. Only
// currents and powers of one round go in: an older phase power would give its
// current the wrong direction. The Docker box never reports the word
// phasenschutz (status-phase-protection.md), so it takes no phases here either.
func (a *Agent) profilPhasen(g *profilGeraet, now time.Time, kanaele map[string]float64) {
	if !geraetesuche.GoKern(a.Cfg.BoxArt) || g.entityType != entities.TypeGridMeter || !g.def.Counts() {
		return
	}
	total, ok, known := g.def.Profile.Sum(geraeteprofil.Grid, kanaele)
	if !ok || !known {
		return
	}
	var currentA, wattW, voltageV [3]float64
	for n := range currentA {
		current, hasCurrent := kanaele[sources.GridCurrentChannels[n]]
		kw, hasPower := kanaele[phasenLeistung[n]]
		if !hasCurrent || !hasPower {
			return
		}
		currentA[n], wattW[n], voltageV[n] = current, kw*1000, kanaele[sources.GridVoltageChannels[n]]
	}
	if p := gridphases.Checked(currentA, wattW, total*1000, voltageV); p != nil {
		a.notePhaseGrid(now.UTC(), p.CurrentA, p.VoltageV)
	}
}

// liesKanaele reads the due channels and returns what the component reports;
// ok=false when nothing was due.
func (a *Agent) liesKanaele(ctx context.Context, g *profilGeraet, now time.Time) (map[string]float64, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	var due []geraeteprofil.Channel
	for _, c := range g.def.Profile.Channels {
		iv := mbDefaultReadInterval
		if c.Meaning != "" {
			iv = gpReadInterval
		}
		if c.MinReadInterval > 0 {
			iv = time.Duration(c.MinReadInterval) * time.Second
		}
		if now.Sub(g.gelesen[c.Slug]) >= iv {
			due = append(due, c)
			g.gelesen[c.Slug] = now
		}
	}
	if len(due) == 0 {
		return nil, false
	}
	answers, fehler := a.frage(ctx, g, g.def.Profile.Plan(due))
	a.notiereProfilFehler(g, fehler)

	kanaele := map[string]float64{}
	g.wertMu.Lock()
	for _, c := range due {
		v, ok := c.Value(answers)
		switch {
		case ok:
			g.werte[c.Slug] = logikMesswert{v: v, at: now}
			kanaele[c.Slug] = v
		case c.Answered(answers):
			// The device answered "no reading": the last value is over.
			delete(g.werte, c.Slug)
		}
	}
	g.wertMu.Unlock()
	a.bilanzKanaele(g, now, kanaele)
	return kanaele, true
}

// bilanzKanaele adds the canonical channel of the component where the box
// reports it itself; a hybrid, producer with an inverter and grid meter get
// theirs from the site sample, and a second source would count them twice.
func (a *Agent) bilanzKanaele(g *profilGeraet, now time.Time, kanaele map[string]float64) {
	if !g.def.Counts() || len(kanaele) == 0 {
		return
	}
	fresh := g.frisch(now)
	switch g.entityType {
	case entities.TypeWallbox:
		g.def.Profile.WallboxChannels(kanaele, fresh)
		a.noteProfilPhasen(g.entityID, kanaele, now)
	case entities.TypeBatteryHybrid, entities.TypeGridMeter:
	case entities.TypeProducer:
		v, _, known := g.def.Profile.Sum(geraeteprofil.Solar, fresh)
		// The cloud adds the components' PV, so a device with a site total
		// reports only its part of the balance.
		if g.def.Profile.HasSiteTotal() {
			other, _ := a.aggregateSourcePv()
			v, known = a.profilBeitrag(now, other).pvAdds[g.entityID]
		}
		if known && a.producerEntityTelemetryEnabled(now) {
			kanaele["pv_power_kw"] = v
		}
	default:
		for _, meaning := range []string{geraeteprofil.Consumption, geraeteprofil.HeatingPower} {
			if v, ok, known := g.def.Profile.Sum(meaning, fresh); ok {
				if known {
					kanaele["power_kw"] = v
				}
				return
			}
		}
	}
}

// frage sends the requests with the profile's minimum distance. A register the
// device does not have (a Modbus exception) costs only its request; a broken
// connection ends the round. Caller holds g.mu.
func (a *Agent) frage(ctx context.Context, g *profilGeraet, plan []geraeteprofil.Request) (geraeteprofil.Answers, error) {
	answers := geraeteprofil.Answers{}
	var fehler error
	for _, r := range plan {
		if err := a.warte(ctx, g); err != nil {
			return answers, err
		}
		if g.client == nil {
			c, err := a.verbindeProfil(ctx, g)
			if err != nil {
				return answers, err
			}
			g.client = c
		}
		var regs []uint16
		var err error
		if r.Kind == "input" {
			regs, err = g.client.ReadInput(uint16(r.Address), uint16(r.Count))
		} else {
			regs, err = g.client.ReadHolding(uint16(r.Address), uint16(r.Count))
		}
		g.zuletzt = time.Now()
		if err != nil {
			fehler = fmt.Errorf("%s %d (%d Register): %w", r.Kind, r.Address, r.Count, err)
			if !modbustcp.IsException(err) {
				_ = g.client.Close()
				g.client = nil
				break
			}
			continue
		}
		answers[r] = regs
	}
	return answers, fehler
}

// warte keeps the profile's minimum distance to the last request; a wallbox
// sheet's distance holds even where the component's profile names less.
func (a *Agent) warte(ctx context.Context, g *profilGeraet) error {
	gap := time.Duration(g.def.Profile.MinRequestGapMs) * time.Millisecond
	if g.blatt != nil {
		gap = max(gap, time.Duration(g.blatt.Anschluss.LeseAbstandMs)*time.Millisecond)
	}
	wait := gap - time.Since(g.zuletzt)
	if wait <= 0 {
		return nil
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(wait):
		return nil
	}
}

// verbindeProfil re-checks the LAN rule at the one place that opens the socket.
func (a *Agent) verbindeProfil(ctx context.Context, g *profilGeraet) (*modbustcp.Client, error) {
	if g.zu.Load() {
		return nil, fmt.Errorf("Gerät nicht mehr in der Registry")
	}
	if !probe.IsPrivateHost(g.def.IP) {
		return nil, fmt.Errorf("Ziel %q liegt nicht im lokalen Netz", g.def.IP)
	}
	dial := a.mbDial
	if dial == nil {
		dial = modbustcp.DefaultDialer
	}
	return modbustcp.Dial(ctx, dial, net.JoinHostPort(strings.TrimSpace(g.def.IP), strconv.Itoa(g.def.Port)),
		byte(g.def.UnitID), mbConnectTimeout, mbIOTimeout)
}

// notiereProfilFehler logs a changed error once; caller holds g.mu.
func (a *Agent) notiereProfilFehler(g *profilGeraet, err error) {
	text := ""
	if err != nil {
		text = err.Error()
	}
	if text == g.fehler {
		return
	}
	if text == "" {
		slog.Info("Geräteprofil: wieder vollständig gelesen", "entity", g.entityID)
	} else {
		slog.Warn("Geräteprofil: Lesen fehlgeschlagen", "entity", g.entityID, "err", text)
	}
	g.fehler = text
}

// nenntProfilgeraet reports whether the push carries a profile device the box
// can read.
func nenntProfilgeraet(reg entities.Registry) bool {
	for _, e := range reg.Entities {
		if _, _, _, ok := geraeteprofil.AusEntity(e); ok {
			return true
		}
	}
	return false
}

// profilErsetztWechselrichter: the push's only battery-hybrids are profile
// devices, so a selection the box still holds is the device they replaced.
func profilErsetztWechselrichter(reg entities.Registry) bool {
	profile := false
	for _, e := range reg.Entities {
		if e.Type != entities.TypeBatteryHybrid {
			continue
		}
		if _, _, _, ok := geraeteprofil.AusEntity(e); !ok {
			return false
		}
		profile = true
	}
	return profile
}

// gpTestTimeout and gpPruefTimeout bound the portal's one-off read, without and
// with a wallbox's control check, below its own wait. The check may have to sit
// out the distance to the last write.
const (
	gpTestTimeout  = 10 * time.Second
	gpPruefTimeout = 18 * time.Second
)

// profilLeser is the running reader of the device at def's address, if any.
func (a *Agent) profilLeser(def geraeteprofil.Definition) *profilGeraet {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	for _, g := range a.gpGeraete {
		if !g.zu.Load() && g.def.IP == def.IP && g.def.Port == def.Port && g.def.UnitID == def.UnitID {
			return g
		}
	}
	return nil
}

// testeProfil reads a profile device once for the portal's connection test,
// saved or not; ok=false when the connection names no profile. A device the box
// already reads is asked over that reader's connection: many accept only one.
func (a *Agent) testeProfil(op probe.Op) (probe.OpResult, bool) {
	var named struct {
		Profil json.RawMessage `json:"profil"`
	}
	if json.Unmarshal(op.Connection, &named) != nil || len(named.Profil) == 0 {
		return probe.OpResult{}, false
	}
	def, fehler := geraeteprofil.LiesDefinition(op.Connection)
	if len(fehler) > 0 {
		slog.Warn("Geräteprofil: Verbindungstest abgelehnt", "op", op.ID, "fehler", fmt.Sprint(fehler))
		return probe.Failed(op.ID, probe.ErrInvalidRequest, "Die Gerätebeschreibung oder die Adresse ist ungültig."), true
	}
	var auftrag struct {
		ControlTest bool `json:"control_test"`
	}
	pruefen := json.Unmarshal(op.Connection, &auftrag) == nil && auftrag.ControlTest
	frist := gpTestTimeout
	if pruefen {
		frist = gpPruefTimeout
	}
	ctx, cancel := context.WithTimeout(context.Background(), frist)
	defer cancel()
	g := a.profilLeser(def)
	eigen := g == nil
	if eigen {
		g = &profilGeraet{def: def, blatt: wallboxBlatt(entities.TypeWallbox, string(op.Connection))}
	}
	g.mu.Lock()
	answers, err := a.frage(ctx, g, def.Profile.Plan(def.Profile.Channels))
	var geprueft *probe.Switched
	hinweis := ""
	if pruefen && len(answers) > 0 {
		var pruefErr error
		if geprueft, pruefErr = a.pruefeSteuerung(ctx, g); pruefErr != nil {
			slog.Warn("Wallbox: Prüfung der Steuerung fehlgeschlagen", "op", op.ID, "err", pruefErr)
			grund := pruefErr.Error()
			if ctx.Err() != nil {
				grund = "Die Wallbox hat zu langsam geantwortet"
			}
			hinweis = "Die Steuerung ist nicht geprüft: " + grund
		}
	}
	if eigen && g.client != nil {
		_ = g.client.Close()
	}
	g.mu.Unlock()
	values := map[string]float64{}
	for _, c := range def.Profile.Channels {
		if v, ok := c.Value(answers); ok {
			values[c.Slug] = v
		}
	}
	if len(values) == 0 {
		switch {
		case len(answers) == 0 && err != nil && !modbustcp.IsException(err):
			return probe.Failed(op.ID, probe.ErrUnreachable, probeTestMessage(probe.ErrUnreachable)), true
		default:
			return probe.Failed(op.ID, probe.ErrInvalidResponse, probeTestMessage(probe.ErrInvalidResponse)), true
		}
	}
	reading := &probe.Reading{}
	for meaning, field := range map[string]**float64{
		geraeteprofil.Solar: &reading.PvKw, geraeteprofil.Consumption: &reading.LoadKw,
		geraeteprofil.Grid: &reading.GridKw, geraeteprofil.Soc: &reading.SocPct,
		geraeteprofil.Battery: &reading.BatteryKw, geraeteprofil.HeatingPower: &reading.HeatingKw,
		geraeteprofil.Temperature: &reading.TemperatureC, geraeteprofil.ChargingPower: &reading.LoadKw,
	} {
		if v, _, known := def.Profile.Sum(meaning, values); known {
			*field = &v
		}
	}
	if soc := reading.SocPct; soc != nil && !guards.SocPlausible(*soc) {
		return probe.FailedReading(op.ID, probe.ErrImplausible, probeTestMessage(probe.ErrImplausible), reading, nil), true
	}
	out := probe.SucceededReading(op.ID, reading)
	out.Switched, out.Message = geprueft, hinweis
	out.Samples = wallboxSamples(def.Profile, values)
	return out, true
}

// wallboxSamples are the rows a wallbox test adds to its reading: state, plug
// and meter have no place in the four-channel Reading.
func wallboxSamples(p geraeteprofil.Profile, values map[string]float64) []probe.Sample {
	named := map[string]float64{}
	p.WallboxChannels(named, values)
	var out []probe.Sample
	for _, ch := range []string{"charge_state", "plug_state", "energy_kwh"} {
		if v, ok := named[ch]; ok {
			out = append(out, probe.Sample{Channel: ch, Value: &v, Count: 1})
		}
	}
	return out
}
