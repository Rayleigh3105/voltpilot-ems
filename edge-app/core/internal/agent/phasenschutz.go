package agent

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/anlagentag"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/goe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// This file wires lastmgmt.PhaseGuard: the meter's and the charge points'
// currents per phase go in, a ceiling per charge point comes out. It only ever
// lowers what the other limits already allow.
//
// A meter or a wallbox that delivers per-phase currents feeds notePhaseGrid /
// noteWallboxPhases; nothing else here knows the device behind a reading.

const (
	phaseFile = "phasenschutz.json"
	// phaseMeterlessAfter is how long a charging plug may run without any
	// current per phase before the station counts as not reporting it.
	phaseMeterlessAfter = 60 * time.Second
	// wallboxPhaseSettledA: two readings of a wallbox must agree this closely
	// before one is paired with the meter; a ramping car would otherwise count
	// as building load.
	wallboxPhaseSettledA = 1.0
)

// The states the heartbeat reports (docs/contracts/status-phase-protection.md).
const (
	phaseOff      = "aus"
	phaseActive   = "aktiv"
	phaseChecking = "wird_geprueft"
	phaseSumOnly  = "nur_summe"
	phaseNoCar    = "wallbox_ohne_phasenwerte"
	phaseReversed = "klemme_verkehrt"
)

type phaseDayPeak struct {
	Day     string      `json:"day"`
	ImportA [3]*float64 `json:"import_a"`
}

type phaseStored struct {
	Memory   lastmgmt.PhaseMemory `json:"memory"`
	Peak     *phaseDayPeak        `json:"peak,omitempty"`
	Previous *phaseDayPeak        `json:"previous_peak,omitempty"`
}

type wallboxPhases struct {
	currentA [3]float64
	// kw is the same reading's power, nil when it has none.
	kw      *float64
	at      time.Time
	settled bool
}

// phaseDraw is what a session was last seen drawing: on which of its station's
// phases, and the highest of those currents.
type phaseDraw struct {
	transaction int
	mask        lastmgmt.PhaseMask
	count       int
	amps        float64
	// forced: the station itself was on one phase, so the pattern says nothing
	// about the car.
	forced bool
}

type phaseRuntime struct {
	once  sync.Once
	guard *lastmgmt.PhaseGuard
	path  string

	mu       sync.Mutex
	peak     *phaseDayPeak
	previous *phaseDayPeak
	gridSeen bool
	gridV    [3]float64
	wallbox  map[string]wallboxPhases
	draws    map[string]phaseDraw
	maxA     map[string]wallboxCeiling
	// since is the first look at the charge points, claimed the last time each
	// wallbox was one of ours.
	since   time.Time
	claimed map[string]time.Time
	// given is the last setting each wallbox was sent.
	given map[string]wallboxSetting
	// late names the wallboxes the distribution holds at that setting.
	late      map[string]bool
	meterless bool
	limiting  int
	free      *lastmgmt.PhaseFree
}

func (a *Agent) phaseProtection() *phaseRuntime {
	p := &a.phasen
	p.once.Do(func() {
		var stored phaseStored
		if a.Cfg.DataDir != "" {
			p.path = filepath.Join(a.Cfg.DataDir, phaseFile)
			raw, err := os.ReadFile(p.path)
			if err == nil {
				if err := json.Unmarshal(raw, &stored); err != nil {
					// Without the memory the guard proves the clamps again; it
					// never acts on a half-read one.
					slog.Warn("Phasenschutz: gemerkter Stand unlesbar - er wird neu gelernt", "err", err)
					stored = phaseStored{}
				}
			}
		}
		p.guard = lastmgmt.NewPhaseGuard(stored.Memory)
		p.peak, p.previous = stored.Peak, stored.Previous
		p.wallbox = map[string]wallboxPhases{}
		p.draws = map[string]phaseDraw{}
		p.given = map[string]wallboxSetting{}
		p.late = map[string]bool{}
	})
	return p
}

func (p *phaseRuntime) save() {
	if p.path == "" {
		return
	}
	memory := p.guard.Memory()
	p.mu.Lock()
	defer p.mu.Unlock()
	raw, err := json.Marshal(phaseStored{Memory: memory, Peak: p.peak, Previous: p.previous})
	if err == nil {
		tmp := p.path + ".tmp"
		if err = os.WriteFile(tmp, raw, 0o600); err == nil {
			err = os.Rename(tmp, p.path)
		}
	}
	if err != nil {
		slog.Warn("Phasenschutz: Stand nicht gespeichert", "err", err)
	}
}

// notePeak keeps the highest import current per phase of the plant day.
// true = a phase reached a new whole ampere, worth a write.
func (p *phaseRuntime) notePeak(at time.Time, currentA [3]float64) (changed bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	day := anlagentag.Tag(at)
	if p.peak == nil || p.peak.Day < day {
		p.previous, p.peak = p.peak, &phaseDayPeak{Day: day}
		changed = true
	}
	if p.peak.Day != day {
		return false // a late reading of an earlier day
	}
	for i, c := range currentA {
		v := math.Round(math.Max(0, c)*10) / 10
		old := p.peak.ImportA[i]
		if old != nil && v <= *old {
			continue
		}
		changed = changed || old == nil || math.Ceil(v) > math.Ceil(*old)
		p.peak.ImportA[i] = &v
	}
	return changed
}

// mainFuse is the fuse in force, 0 while the customer has the protection off
// or the box runs no charge points.
func (a *Agent) mainFuse() float64 {
	if a.ocpp == nil {
		return 0
	}
	return a.ocpp.currentSettings().MainFuseA
}

// notePhaseGrid takes one reading of the connection point per phase (signed,
// + import). voltageV 0 = the meter reports none.
func (a *Agent) notePhaseGrid(at time.Time, currentA, voltageV [3]float64) {
	p := a.phaseProtection()
	changed := p.notePeak(at, currentA)
	p.mu.Lock()
	p.gridSeen, p.gridV = true, voltageV
	p.mu.Unlock()
	p.guard.SetFuse(a.mainFuse())
	urgent := false
	if p.guard.Fuse() > 0 {
		var learned bool
		// The charge points are read as of now: a value that arrived after the
		// meter read its own is still the draw of this moment.
		urgent, learned = p.guard.Observe(lastmgmt.GridPhases{At: at, CurrentA: currentA}, a.phaseCars(time.Now().UTC()))
		changed = changed || learned
	}
	if changed {
		p.save()
	}
	if urgent {
		a.ocpp.nudge()
	}
}

// gridPhasesFromPayload reads the per-phase channels of a bus payload.
func gridPhasesFromPayload(payload []byte) (currentA, voltageV [3]float64, ok bool) {
	var m map[string]json.RawMessage
	if json.Unmarshal(payload, &m) != nil {
		return currentA, voltageV, false
	}
	number := func(key string) *float64 {
		var v *float64
		if raw, has := m[key]; !has || json.Unmarshal(raw, &v) != nil || v == nil ||
			math.IsNaN(*v) || math.IsInf(*v, 0) {
			return nil
		}
		return v
	}
	var i, u [3]*float64
	for n := range i {
		i[n], u[n] = number(sources.GridCurrentChannels[n]), number(sources.GridVoltageChannels[n])
	}
	currentA, ok = sources.PhaseValues(i)
	for n, v := range u {
		if v != nil {
			voltageV[n] = *v
		}
	}
	return currentA, voltageV, ok
}

// hasGridMeter reports whether a dedicated grid meter is configured: a Netz
// source or a counting profile device. Then the primary inverter's own CT never
// stands in for it, not even while it is silent: the two need not sit at the
// same point.
func (a *Agent) hasGridMeter() bool {
	a.srcMu.Lock()
	for _, s := range a.srcs {
		if s.Role == sources.RoleNetz {
			a.srcMu.Unlock()
			return true
		}
	}
	a.srcMu.Unlock()
	return a.profilNetzzaehler()
}

// noteWallboxPhases takes one reading of a wallbox source's charge currents.
func (a *Agent) noteWallboxPhases(sourceID string, payload []byte, kw *float64, at time.Time) {
	var m map[string]json.RawMessage
	if json.Unmarshal(payload, &m) != nil {
		return
	}
	var i [3]*float64
	for n := range i {
		raw, has := m[sources.CarCurrentChannels[n]]
		if !has || json.Unmarshal(raw, &i[n]) != nil {
			return
		}
	}
	current, ok := sources.PhaseValues(i)
	if !ok {
		return
	}
	entityID := a.sourceEntityIDs()[sourceID]
	if entityID == "" {
		return
	}
	a.notePhasen(entityID, current, kw, at)
}

// noteProfilPhasen takes the same from a wallbox read by a Geräteprofil.
func (a *Agent) noteProfilPhasen(entityID string, kanaele map[string]float64, at time.Time) {
	var i [3]*float64
	for n, channel := range sources.CarCurrentChannels {
		v, ok := kanaele[channel]
		if !ok {
			return
		}
		i[n] = &v
	}
	current, ok := sources.PhaseValues(i)
	if !ok {
		return
	}
	var kw *float64
	if v, ok := kanaele["power_kw"]; ok {
		kw = &v
	}
	a.notePhasen(entityID, current, kw, at)
}

func (a *Agent) notePhasen(entityID string, current [3]float64, kw *float64, at time.Time) {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	prev, had := p.wallbox[entityID]
	settled := had && at.Sub(prev.at) <= wallboxMeterMaxAge
	for n := range current {
		settled = settled && math.Abs(current[n]-prev.currentA[n]) <= wallboxPhaseSettledA
	}
	p.wallbox[entityID] = wallboxPhases{currentA: current, kw: kw, at: at, settled: settled}
}

// wallboxPhaseKw is the power of the reading that gave a wallbox's currents.
// No program records a measured power_kw for a go-e, so this is what lets the
// phase protection count and limit one.
func (a *Agent) wallboxPhaseKw(entityID string, now time.Time) (float64, bool) {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	r, ok := p.wallbox[entityID]
	if !ok || r.kw == nil || *r.kw < 0 || now.Sub(r.at) > wallboxMeterMaxAge {
		return 0, false
	}
	return *r.kw, true
}

// wallboxCeiling is a wallbox's current ceiling per phase; Three binds it
// while it charges on three.
type wallboxCeiling struct{ One, Three *int }

// wallboxResumeUnseen: after the box lets a go-e start again, the grid meter
// sees the car before the go-e's next reading does. Taken as 0 A, that car would
// count as house current and pause the go-e again.
const wallboxResumeUnseen = 15 * time.Second

// wallboxRunOut is how long a go-e may still draw on our command after we
// stopped commanding it, or before the first command after a restart.
const wallboxRunOut = time.Minute

// stationPlugs is what a station's plugs say at the moment of one meter reading.
// meterless: a plug charges and its station reports no current per phase.
func stationPlugs(c csms.ChargerState, at time.Time) (cars []lastmgmt.CarPhases, meterless bool) {
	if !c.Connected {
		// A station that was here before, or holds a transaction from before a
		// restart, may still be charging on its fixed profile.
		if !c.LastSeen.IsZero() || slices.ContainsFunc(c.Connectors,
			func(con csms.Connector) bool { return con.Session != nil }) {
			cars = append(cars, lastmgmt.CarPhases{Key: c.ID, Unsure: true})
		}
		return cars, false
	}
	confirmed := map[int]bool{}
	for _, con := range c.ActiveConnectors() {
		confirmed[con.ID] = true
	}
	for _, con := range c.Connectors {
		car := lastmgmt.CarPhases{Key: c.ID + "#" + fmt.Sprint(con.ID), Drawing: con.Status == csms.StatusCharging}
		current, ok := con.PhaseCurrents(at, ocppMeterMaxAge)
		// A plug that charges without a confirmed transaction gets no share, so
		// its current stays house load, as in the sum budget.
		if !confirmed[con.ID] && (car.Drawing || ok && drawCount(current) > 0) {
			cars = append(cars, lastmgmt.CarPhases{Key: car.Key, Unsure: true})
			continue
		}
		if ok {
			car.CurrentA, car.Known = current, con.PowerSettled(at)
		}
		if car.Drawing && con.PhaseCurrentA == nil &&
			(con.PowerKw != nil || at.Sub(con.DrawChangedAt) > phaseMeterlessAfter) {
			meterless = true
		}
		car.Unsure = !car.Known && (!con.PowerSettled(at) ||
			con.Session != nil && (con.Status == "" || con.Status == csms.StatusCharging))
		cars = append(cars, car)
	}
	return cars, meterless
}

func drawCount(currentA [3]float64) int {
	n := 0
	for _, on := range lastmgmt.DrawMask(currentA) {
		if on {
			n++
		}
	}
	return n
}

// phaseCars is every charge point of the site connection at the moment of one
// meter reading.
func (a *Agent) phaseCars(at time.Time) []lastmgmt.CarPhases {
	rt := a.ocpp
	if rt == nil {
		return nil
	}
	p := a.phaseProtection()
	snap := rt.srv.Snapshot()
	var cars []lastmgmt.CarPhases
	meterless := false
	noteDraw := func(key string, transaction int, currentA [3]float64) {
		d := phaseDraw{transaction: transaction, mask: lastmgmt.DrawMask(currentA), count: drawCount(currentA),
			amps: max(currentA[0], currentA[1], currentA[2])}
		if d.count == 0 {
			// The pattern outlives a pause, the current does not.
			d.mask, d.count, d.forced = p.draws[key].mask, p.draws[key].count, p.draws[key].forced
			if p.draws[key].transaction != transaction {
				d.mask, d.count, d.forced = lastmgmt.PhaseMask{}, 0, false
			}
		}
		p.draws[key] = d
	}
	claims, _ := a.wallboxClaims(rt.currentSettings(), at)
	claimed := map[string]bool{}
	for _, c := range claims {
		claimed[c.cfg.EntityID] = true
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	if p.since.IsZero() {
		p.since, p.claimed = at, map[string]time.Time{}
	}
	for _, c := range snap.Chargers {
		if c.OwnConnection() {
			continue
		}
		plugs, blind := stationPlugs(c, at)
		meterless = meterless || blind
		for _, car := range plugs {
			for _, con := range c.Connectors {
				if car.Known && con.Session != nil && car.Key == c.ID+"#"+fmt.Sprint(con.ID) {
					noteDraw(car.Key, con.Session.TransactionID, car.CurrentA)
				}
			}
		}
		cars = append(cars, plugs...)
	}
	// A wallbox the box does not command is building load; while idle it still
	// gives the baseline its first charge start is judged against.
	for _, w := range rt.currentSettings().Wallboxes {
		reading, has := p.wallbox[w.EntityID]
		car := lastmgmt.CarPhases{Key: lastmgmt.WallboxKey(w.EntityID)}
		fresh := has && at.Sub(reading.at) <= wallboxMeterMaxAge
		idle := fresh && drawCount(reading.currentA) == 0
		if claimed[w.EntityID] {
			p.claimed[w.EntityID] = at
		}
		last := p.claimed[w.EntityID]
		if last.Before(p.since) {
			last = p.since
		}
		runningOut := at.Sub(last) < wallboxRunOut
		switch {
		case claimed[w.EntityID] && fresh:
			car.CurrentA, car.Known, car.Drawing = reading.currentA, reading.settled, !idle
			car.Unsure = !reading.settled
			if idle && at.Sub(p.given[w.EntityID].resumed) < wallboxResumeUnseen {
				car.Known, car.Drawing, car.Unsure = false, true, true
			}
			if car.Known {
				noteDraw(car.Key, 0, car.CurrentA)
			}
		case claimed[w.EntityID]:
			car.Drawing, car.Unsure = true, true
			meterless = meterless || !has
		case has && !fresh && drawCount(reading.currentA) > 0 && a.wallboxCommanded(w.EntityID):
			// Its reading is late while our command stands: nobody knows what of
			// the meter's current is the car, as for a station without currents.
			car.Drawing, car.Unsure = true, true
		case idle:
			car.CurrentA, car.Known = reading.currentA, true
		case fresh && !runningOut:
			// It charges in its own Steuerart: building load.
			continue
		case has || runningOut:
			car.Unsure = true
		default:
			continue
		}
		cars = append(cars, car)
	}
	p.meterless = meterless
	return cars
}

// phasePlug is what phaseLimit needs to turn a share of amps back into the
// session's kW.
type phasePlug struct {
	session *lastmgmt.Session
	volts   float64
	// phases converts the claimed amps into kW the way the command path
	// converts back.
	phases int
	// ceilA is what the plug could take per phase in the claimed mode, oneA
	// and threeA what it could take in the other modes of a switching plug.
	ceilA, oneA, threeA float64
	oneMask             lastmgmt.PhaseMask
	switching, three    bool
	drawA               float64
}

// phaseRoom is the whole amps every phase of the mask has left once the other
// charge points took their share, 0 below what an AC vehicle needs.
func phaseRoom(free [3]float64, mask lastmgmt.PhaseMask, claims []lastmgmt.PhaseClaim,
	amps map[string]float64, self string) float64 {
	room := math.Inf(1)
	for p := range free {
		if !mask[p] {
			continue
		}
		rest := free[p]
		for _, c := range claims {
			if c.Key != self && c.Phases[p] {
				rest -= amps[c.Key]
			}
		}
		room = math.Min(room, rest)
	}
	if room < lastmgmt.FloorCurrentA {
		return 0
	}
	return math.Floor(room)
}

// phaseLimit lowers each session where a phase lacks room for what its plug
// could take, and hands a wallbox the same figure as a current ceiling. Without
// a statement of the guard nothing changes.
func (a *Agent) phaseLimit(sessions []lastmgmt.Session, byKey map[string]ocppClaim, banded map[string]bool,
	snap csms.Snapshot, set lastmgmt.Settings, now time.Time) {
	rt := a.ocpp
	p := a.phaseProtection()
	p.guard.SetFuse(set.MainFuseA)
	free, ok := p.guard.Free(now)
	active := map[string]int{}
	for key := range banded {
		rt.mu.Lock()
		if pacer := rt.phases[key]; pacer != nil {
			active[key] = pacer.Active
		}
		rt.mu.Unlock()
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	p.free, p.limiting, p.maxA = nil, 0, nil
	if !ok || p.meterless {
		return
	}
	p.free = &free

	plugs := map[string]phasePlug{}
	var claims []lastmgmt.PhaseClaim
	byOrder := map[string]*lastmgmt.Session{}
	for i := range sessions {
		byOrder[sessions[i].Key] = &sessions[i]
	}
	// First, because they are drawing already.
	claims = a.lateWallboxClaims(set, byOrder)
	late := map[string]bool{}
	for _, c := range claims {
		late[c.Key] = true
	}
	for _, key := range lastmgmt.PhaseOrder(sessions, set, now) {
		s := byOrder[key]
		claim, isStation := byKey[key]
		drawn := p.draws[key]
		if drawn.transaction != claim.transactionID {
			drawn = phaseDraw{}
		}
		if active[key] == 1 && drawn.count > 0 {
			drawn.forced = true
			p.draws[key] = drawn
		}
		mask, n, volts := lastmgmt.AllPhases, 3, lastmgmt.FloorVoltageV
		if drawn.count > 0 && drawn.count < 3 {
			mask, n = p.guard.PhasesOf(key, drawn.mask), drawn.count
		}
		var con csms.Connector
		wiredA := math.Inf(1)
		if isStation {
			if w, ok := rt.srv.ControlPolicy().Wiring(claim.chargerID, claim.connectorID); ok {
				if w.VoltageV > 0 {
					volts = w.VoltageV
				}
				if w.MaxCurrentA > 0 {
					wiredA = w.MaxCurrentA
				}
			}
			if amps := rt.srv.AmpPhases(claim.chargerID, claim.connectorID); amps > 0 {
				n = amps
			} else {
				// A station told watts splits them at the real voltage.
				for _, u := range p.gridV {
					if u > 0 {
						volts = math.Min(volts, u)
					}
				}
			}
			if c, ok := snap.ChargerByID(claim.chargerID); ok {
				if found := c.ConnectorByID(claim.connectorID); found != nil {
					con = *found
				}
			}
		}
		pl := phasePlug{session: s, volts: volts, switching: banded[key], drawA: drawn.amps}
		onOne := active[key] == 1
		if entityID, ok := lastmgmt.WallboxEntityID(key); ok {
			cfg := a.wallboxDriver(entityID)
			if hoechst := a.profilWallboxMaxA(entityID); hoechst > 0 {
				cfg.MaxCurrentA = hoechst
			}
			pl.switching = cfg.PhaseSwitching
			// go-e converts kW at its configured phase count.
			if cfg.Phases > 0 {
				n = cfg.Phases
			}
			wiredA = float64(goe.DefaultMaxCurrentA)
			if cfg.MaxCurrentA > 0 {
				wiredA = float64(cfg.MaxCurrentA)
			}
			// The position the go-e reports, not what its car happens to draw.
			onOne = pl.switching && p.given[entityID].position == 1
			if onOne && drawn.count > 0 {
				drawn.forced = true
				p.draws[key] = drawn
			}
		}

		maxKw := s.MaxKw
		if s.CapKw != nil {
			maxKw = math.Min(maxKw, *s.CapKw)
		}
		ampsAt := func(phases int) float64 {
			return math.Min(wiredA, maxKw/(volts*float64(phases)/1000))
		}
		if pl.switching {
			pl.oneA, pl.threeA = ampsAt(1), ampsAt(3)
			pl.oneMask = p.guard.PhasesOf(key, lastmgmt.PhaseMask{true, false, false})
			// A limit too small for three phases leaves the plug its one.
			pl.three = !onOne && pl.threeA >= lastmgmt.FloorCurrentA-1e-6
			if pl.three {
				mask, n = lastmgmt.AllPhases, 3
				// A car seen to use fewer phases than the station offers takes
				// only those.
				if drawn.count > 0 && drawn.count < 3 && !drawn.forced {
					mask = p.guard.PhasesOf(key, drawn.mask)
				}
			} else {
				mask, n = pl.oneMask, 1
			}
		}
		pl.phases, pl.ceilA = n, ampsAt(n)
		// A hold or a limit below the minimum claims nothing: the plug cannot
		// draw, whatever the phases have left.
		if pl.ceilA < lastmgmt.FloorCurrentA-1e-6 {
			continue
		}
		maxA := math.Ceil(pl.ceilA - 1e-6)
		// A car that does not take current keeps its place with the minimum.
		if con.Status == csms.StatusSuspendedEV {
			maxA = math.Min(maxA, lastmgmt.FloorCurrentA)
		}
		claims = append(claims, lastmgmt.PhaseClaim{Key: key, Phases: mask, MaxA: maxA})
		plugs[key] = pl
	}

	amps := lastmgmt.SharePhases(free.A, claims)
	p.maxA = map[string]wallboxCeiling{}
	var held []lastmgmt.PhaseMask
	for _, claim := range claims {
		if late[claim.Key] {
			n := int(amps[claim.Key])
			p.maxA[claim.Key] = wallboxCeiling{One: &n, Three: &n}
			continue
		}
		pl, allowed := plugs[claim.Key], amps[claim.Key]
		s := pl.session
		cut := allowed < math.Min(claim.MaxA, pl.ceilA-1e-6)
		// The ceilings of both modes of a switching plug; +Inf = not cut.
		one, three := math.Inf(1), math.Inf(1)
		switch {
		case !pl.switching:
			if cut {
				one = allowed
			}
		case pl.three:
			// A full phase never makes the plug drop to one phase.
			if cut {
				three = allowed
			}
			room := phaseRoom(free.A, pl.oneMask, claims, amps, claim.Key)
			if phaseRoom(free.A, claim.Phases, claims, amps, claim.Key) == 0 {
				room = 0
			}
			if room < pl.oneA-1e-6 {
				one = room
			}
		default:
			if cut {
				one = allowed
			}
			if room := phaseRoom(free.A, lastmgmt.AllPhases, claims, amps, claim.Key); room < pl.threeA-1e-6 {
				three = room
			}
		}
		if _, ok := lastmgmt.WallboxEntityID(claim.Key); ok {
			whole := func(v float64) *int {
				if math.IsInf(v, 1) {
					return nil
				}
				n := int(v)
				return &n
			}
			p.maxA[claim.Key] = wallboxCeiling{One: whole(one), Three: whole(three)}
		}
		kw := func(a float64, phases int) float64 { return a * pl.volts * float64(phases) / 1000 }
		if banded[claim.Key] {
			for i := range s.Ranges {
				limit := one
				if s.Ranges[i].Phases == 3 {
					limit = three
				}
				if !math.IsInf(limit, 1) {
					s.Ranges[i].MaxKw = math.Min(s.Ranges[i].MaxKw, kw(limit, s.Ranges[i].Phases))
				}
			}
		}
		if !cut {
			continue
		}
		// Held back: paused, or drawing all it was given.
		isHeld := allowed < lastmgmt.FloorCurrentA || pl.drawA >= allowed-1
		if isHeld {
			held = append(held, claim.Phases)
		}
		capKw := kw(allowed, pl.phases)
		if pl.switching {
			// The session's cap must leave the other mode its own ceiling.
			if pl.three && !math.IsInf(one, 1) {
				capKw = math.Max(capKw, kw(one, 1))
			}
			if !pl.three {
				capKw = math.Max(capKw, kw(math.Min(three, pl.threeA), 3))
			}
		}
		if pl.phases == 1 {
			if floor := lastmgmt.ChargeFloorKw(1, pl.volts); s.FloorKw > floor {
				s.FloorKw = floor
			}
		}
		if s.CapKw == nil || capKw < *s.CapKw {
			s.CapKw = &capKw
			if isHeld {
				s.CapReason = lastmgmt.ReasonPhaseFull
			}
		}
	}
	p.limiting = lastmgmt.LimitingPhase(free.A, held)
}

// wallboxSetting is what a wallbox (go-e or read by a Geräteprofil) was last
// sent: the command, the whole amps it came to (0 = off) and the phase position
// a go-e reports (0 = unknown).
type wallboxSetting struct {
	cmd      goe.Command
	amps     int
	position int
	// resumed is when it last went from off to charging.
	resumed time.Time
}

func (a *Agent) noteWallboxSetting(entityID string, cmd goe.Command, amps, position int) {
	g := wallboxSetting{cmd: cmd, position: position, amps: amps}
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	last := p.given[entityID]
	g.resumed = last.resumed
	if g.amps > 0 && last.amps == 0 {
		g.resumed = time.Now()
	}
	p.given[entityID] = g
}

// holdLateWallboxes notes which wallbox the coming step has no reading of, and
// returns what the step calls once its caps and ceilings are noted. A wallbox is
// held from before a step takes its limits away until after one has given it
// new ones, so a reading that returns between two steps frees nothing.
func (a *Agent) holdLateWallboxes(set lastmgmt.Settings, now time.Time) (noted func()) {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	late := map[string]bool{}
	for _, w := range set.Wallboxes {
		if r, has := p.wallbox[w.EntityID]; has && set.MainFuseA > 0 && now.Sub(r.at) > wallboxMeterMaxAge {
			late[w.EntityID] = true
			p.late[w.EntityID] = true
		}
	}
	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.late = late
	}
}

// wallboxLate reports a wallbox the distribution holds for a late reading.
func (a *Agent) wallboxLate(entityID string) bool {
	// Switching the protection off frees at once.
	if a.mainFuse() <= 0 {
		return false
	}
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.late[entityID]
}

// holdLateSetting keeps a wallbox at no more than it was last sent while its
// reading is late: the sum budget and the phase rule have no session for it
// then, so their limits would otherwise fall away.
func (a *Agent) holdLateSetting(entityID string, cmd goe.Command) goe.Command {
	if !a.wallboxLate(entityID) {
		return cmd
	}
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	last := p.given[entityID].cmd
	if last.OnOff != nil && !*last.OnOff {
		cmd.OnOff = last.OnOff
	}
	cmd.SetpointKw = lower(cmd.SetpointKw, last.SetpointKw)
	cmd.MaxCurrentA = lower(cmd.MaxCurrentA, last.MaxCurrentA)
	cmd.MaxThreePhaseA = lower(cmd.MaxThreePhaseA, last.MaxThreePhaseA)
	return cmd
}

// lower is the smaller of two limits, nil = none.
func lower[T int | float64](a, b *T) *T {
	if a == nil || b != nil && *b < *a {
		return b
	}
	return a
}

// lateWallboxClaims keeps the phases of a late wallbox that was drawing: it claims
// what it was last sent, out of a free figure that ages like that of a silent
// meter. The caller holds p.mu.
func (a *Agent) lateWallboxClaims(set lastmgmt.Settings,
	sessions map[string]*lastmgmt.Session) (out []lastmgmt.PhaseClaim) {
	p := a.phaseProtection()
	for _, w := range set.Wallboxes {
		key := lastmgmt.WallboxKey(w.EntityID)
		r, has := p.wallbox[w.EntityID]
		amps := p.given[w.EntityID].amps
		if sessions[key] != nil || !has || !p.late[w.EntityID] || amps == 0 ||
			drawCount(r.currentA) == 0 || !a.wallboxCommanded(w.EntityID) {
			continue
		}
		mask := lastmgmt.AllPhases
		if drawCount(r.currentA) < 3 {
			mask = p.guard.PhasesOf(key, lastmgmt.DrawMask(r.currentA))
		}
		out = append(out, lastmgmt.PhaseClaim{Key: key, Phases: mask, MaxA: float64(amps)})
	}
	return out
}

// wallboxDriver is the go-e driver of a wallbox entity, zero for other ones.
func (a *Agent) wallboxDriver(entityID string) goe.Config {
	a.entMu.Lock()
	defer a.entMu.Unlock()
	e := a.entRegistry.Find(entityID)
	if e == nil {
		return goe.Config{}
	}
	cfg, _ := goe.ParseDriver(e.Driver)
	return cfg
}

// profilWallboxMaxA is the highest current of a wallbox read by a Geräteprofil,
// 0 for other ones.
func (a *Agent) profilWallboxMaxA(entityID string) int {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	if g := a.gpGeraete[entityID]; g != nil && g.blatt != nil {
		return g.blatt.Stromgrenze.MaxMa / 1000
	}
	return 0
}

// wallboxMaxA is the phase ceiling of a wallbox's current.
func (a *Agent) wallboxMaxA(entityID string) wallboxCeiling {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.maxA[lastmgmt.WallboxKey(entityID)]
}

// phaseSafeDefault lowers a station's permanent fallback to what holds without
// any measurement: 90 % of the fuse minus the highest house current, shared by
// all plugs.
func (a *Agent) phaseSafeDefault(chargerID string, safe lastmgmt.SafeDefault, connectors int) lastmgmt.SafeDefault {
	p := a.phaseProtection()
	p.mu.Lock()
	meterless := p.meterless
	p.mu.Unlock()
	free, ok := p.guard.SafeA()
	if !ok || meterless || connectors < 1 {
		return safe
	}
	per := math.Floor(free / float64(connectors))
	if per < lastmgmt.FloorCurrentA {
		per = 0
	}
	phases := a.ocpp.srv.AmpPhases(chargerID, 1)
	if phases == 0 {
		phases = 3
		for key, patterns := range p.guard.Memory().Mapping {
			if !strings.HasPrefix(key, chargerID+"#") {
				continue
			}
			for _, m := range patterns {
				n := 0
				for _, on := range m.Own {
					if on {
						n++
					}
				}
				phases = min(phases, n)
			}
		}
	}
	safe.PerConnectorKw = math.Min(safe.PerConnectorKw, per*lastmgmt.FloorVoltageV*float64(phases)/1000)
	return safe
}

func phaseList(m lastmgmt.PhaseMask) []int {
	var out []int
	for i, on := range m {
		if on {
			out = append(out, i+1)
		}
	}
	return out
}

// phaseProtectionSummary is the heartbeat block. nil while the box has nothing
// to say per phase: no such meter and the protection off.
func (a *Agent) phaseProtectionSummary() *cloud.PhaseProtectionSummary {
	p := a.phaseProtection()
	p.guard.SetFuse(a.mainFuse())
	snap := p.guard.State()
	memory := p.guard.Memory()

	p.mu.Lock()
	defer p.mu.Unlock()
	if snap.FuseA == 0 && p.peak == nil {
		return nil
	}
	out := &cloud.PhaseProtectionSummary{State: phaseOff}
	peak := func(d *phaseDayPeak) *cloud.PhaseDayPeak {
		if d == nil {
			return nil
		}
		return &cloud.PhaseDayPeak{Day: d.Day, ImportA: d.ImportA[:]}
	}
	out.Peak, out.PreviousPeak = peak(p.peak), peak(p.previous)
	if snap.FuseA == 0 {
		return out
	}
	out.FuseA = snap.FuseA
	switch {
	case snap.Reversed != (lastmgmt.PhaseMask{}):
		out.State, out.ReversedPhases = phaseReversed, phaseList(snap.Reversed)
	case p.meterless:
		out.State = phaseNoCar
	case !p.gridSeen && memory.HouseMax == [3]*float64{}:
		out.State = phaseSumOnly
	case !snap.Active:
		out.State = phaseChecking
	default:
		out.State = phaseActive
	}
	tenth := func(v *[3]float64) []float64 {
		if v == nil {
			return nil
		}
		return []float64{math.Round(v[0]*10) / 10, math.Round(v[1]*10) / 10, math.Round(v[2]*10) / 10}
	}
	// A reading older than the fresh window is not what flows now.
	if !snap.GridAt.IsZero() && time.Since(snap.GridAt) <= lastmgmt.BudgetFreshWindow {
		out.GridA, out.HouseA, out.CarA = tenth(snap.Grid), tenth(snap.House), tenth(snap.Car)
	}
	for key, patterns := range memory.Mapping {
		out.Assignments = append(out.Assignments,
			cloud.PhaseAssignment{Key: key, Phases: phaseList(patterns[len(patterns)-1].Grid)})
	}
	sort.Slice(out.Assignments, func(i, j int) bool { return out.Assignments[i].Key < out.Assignments[j].Key })
	if out.State == phaseActive && p.free != nil {
		out.FreeA = []float64{p.free.A[0], p.free.A[1], p.free.A[2]}
		out.Stage, out.LimitingPhase = string(p.free.Stage), p.limiting
	}
	return out
}
