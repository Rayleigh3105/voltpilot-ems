package agent

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"os"
	"path/filepath"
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
	at       time.Time
	settled  bool
}

// phaseDraw is the share of its phases a session was last seen drawing on.
type phaseDraw struct {
	transaction int
	count       int
}

type phaseRuntime struct {
	once  sync.Once
	guard *lastmgmt.PhaseGuard
	path  string

	mu        sync.Mutex
	peak      *phaseDayPeak
	previous  *phaseDayPeak
	gridSeen  bool
	gridV     [3]float64
	wallbox   map[string]wallboxPhases
	draws     map[string]phaseDraw
	maxA      map[string]int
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

// hasGridSource reports whether a dedicated grid meter is configured. Then the
// primary inverter's own CT never stands in for it, not even while it is
// silent: the two need not sit at the same point.
func (a *Agent) hasGridSource() bool {
	a.srcMu.Lock()
	defer a.srcMu.Unlock()
	for _, s := range a.srcs {
		if s.Role == sources.RoleNetz {
			return true
		}
	}
	return false
}

// noteWallboxPhases takes one reading of a wallbox source's charge currents.
func (a *Agent) noteWallboxPhases(sourceID string, payload []byte, at time.Time) {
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
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	prev, had := p.wallbox[entityID]
	settled := had && at.Sub(prev.at) <= wallboxMeterMaxAge
	for n := range current {
		settled = settled && math.Abs(current[n]-prev.currentA[n]) <= wallboxPhaseSettledA
	}
	p.wallbox[entityID] = wallboxPhases{currentA: current, at: at, settled: settled}
}

func drawCount(currentA [3]float64) int {
	n := 0
	for _, a := range currentA {
		if a >= 1 {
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
		if n := drawCount(currentA); n > 0 {
			p.draws[key] = phaseDraw{transaction: transaction, count: n}
		}
	}
	claims, _ := a.wallboxClaims(rt.currentSettings(), at)
	claimed := map[string]bool{}
	for _, c := range claims {
		claimed[c.cfg.EntityID] = true
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	for _, c := range snap.Chargers {
		if !c.Connected || c.OwnConnection() {
			continue
		}
		for _, con := range c.Connectors {
			car := lastmgmt.CarPhases{Key: c.ID + "#" + fmt.Sprint(con.ID), Drawing: con.Status == csms.StatusCharging}
			current, ok := con.PhaseCurrents(at, ocppMeterMaxAge)
			if ok {
				car.CurrentA, car.Known = current, con.PowerSettled(at)
			}
			if car.Drawing && con.PhaseCurrentA == nil &&
				(con.PowerKw != nil || at.Sub(con.DrawChangedAt) > phaseMeterlessAfter) {
				meterless = true
			}
			if car.Known && con.Session != nil {
				noteDraw(car.Key, con.Session.TransactionID, current)
			}
			cars = append(cars, car)
		}
	}
	// A wallbox the box does not command is building load; while idle it still
	// gives the baseline its first charge start is judged against.
	for _, w := range rt.currentSettings().Wallboxes {
		reading, has := p.wallbox[w.EntityID]
		car := lastmgmt.CarPhases{Key: lastmgmt.WallboxKey(w.EntityID)}
		fresh := has && at.Sub(reading.at) <= wallboxMeterMaxAge
		idle := fresh && drawCount(reading.currentA) == 0
		switch {
		case claimed[w.EntityID] && fresh:
			car.CurrentA, car.Known, car.Drawing = reading.currentA, reading.settled, !idle
			if car.Known {
				noteDraw(car.Key, 0, car.CurrentA)
			}
		case claimed[w.EntityID]:
			car.Drawing = true
			meterless = meterless || !has
		case idle:
			car.CurrentA, car.Known = reading.currentA, true
		default:
			continue
		}
		cars = append(cars, car)
	}
	p.meterless = meterless
	return cars
}

// phaseLimit lowers each session to what its fullest phase leaves, and hands a
// wallbox the same figure as a current ceiling. Without a statement of the
// guard nothing changes.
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
	roomA := math.Min(free.A[0], math.Min(free.A[1], free.A[2]))

	type plug struct {
		session *lastmgmt.Session
		volts   float64
		// phases converts amps into kW the way the command path converts back.
		phases int
	}
	plugs := map[string]plug{}
	var claims []lastmgmt.PhaseClaim
	byOrder := map[string]*lastmgmt.Session{}
	for i := range sessions {
		byOrder[sessions[i].Key] = &sessions[i]
	}
	for _, key := range lastmgmt.PhaseOrder(sessions, set, now) {
		s := byOrder[key]
		claim, isStation := byKey[key]
		drawn := p.draws[key]
		if drawn.transaction != claim.transactionID {
			drawn = phaseDraw{}
		}
		mask, n, volts := lastmgmt.AllPhases, 3, lastmgmt.FloorVoltageV
		if drawn.count > 0 && drawn.count < 3 {
			mask, n = p.guard.PhasesOf(key), drawn.count
		}
		var con csms.Connector
		if isStation {
			if w, ok := rt.srv.ControlPolicy().Wiring(claim.chargerID, claim.connectorID); ok && w.VoltageV > 0 {
				volts = w.VoltageV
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
		switching := banded[key]
		if entityID, ok := lastmgmt.WallboxEntityID(key); ok {
			cfg := a.wallboxDriver(entityID)
			switching = cfg.PhaseSwitching
			// go-e converts kW at its configured phase count.
			if cfg.Phases > 0 {
				n = cfg.Phases
			}
			if switching && drawn.count == 1 {
				n = 1
			}
		}
		// A full phase never makes a switching plug drop to one phase: while
		// it charges on three, all three count. One that charges on one phase
		// may only go to three when all have room.
		onOne := switching && (active[key] == 1 || (!isStation && drawn.count == 1))
		if switching && !onOne {
			mask = lastmgmt.AllPhases
		}
		if onOne && roomA >= lastmgmt.FloorCurrentA {
			mask = lastmgmt.AllPhases
		}

		maxKw := s.MaxKw
		if s.CapKw != nil {
			maxKw = math.Min(maxKw, *s.CapKw)
		}
		perA := volts * float64(n) / 1000
		if onOne {
			perA = volts / 1000
		}
		maxA := math.Floor(maxKw/perA + 1e-6)
		// A hold (zero cap) claims nothing; a car that does not take current
		// keeps its place with the minimum.
		if con.Status == csms.StatusSuspendedEV {
			maxA = math.Min(maxA, lastmgmt.FloorCurrentA)
		}
		claims = append(claims, lastmgmt.PhaseClaim{Key: key, Phases: mask, MaxA: maxA})
		plugs[key] = plug{session: s, volts: volts, phases: n}
	}

	amps, limiting := lastmgmt.SharePhases(free.A, claims)
	p.maxA = map[string]int{}
	for _, claim := range claims {
		pl, allowed := plugs[claim.Key], amps[claim.Key]
		s := pl.session
		if _, ok := lastmgmt.WallboxEntityID(claim.Key); ok {
			p.maxA[claim.Key] = int(allowed)
		}
		cut := allowed < claim.MaxA || claim.MaxA < lastmgmt.FloorCurrentA
		if !cut {
			continue
		}
		p.limiting = limiting
		capKw := allowed * pl.volts * float64(pl.phases) / 1000
		if banded[claim.Key] {
			oneKw := allowed * pl.volts / 1000
			if active[claim.Key] == 1 && roomA < lastmgmt.FloorCurrentA {
				s.Ranges = s.Ranges.OnlyActive(1)
				capKw = oneKw
			}
			for i := range s.Ranges {
				if s.Ranges[i].Phases == 1 {
					s.Ranges[i].MaxKw = math.Min(s.Ranges[i].MaxKw, oneKw)
				}
			}
		}
		if pl.phases == 1 {
			one := lastmgmt.ChargeFloorKw(1, pl.volts)
			if s.FloorKw > one {
				s.FloorKw = one
			}
		}
		if s.CapKw == nil || capKw < *s.CapKw {
			s.CapKw, s.CapReason = &capKw, lastmgmt.ReasonPhaseFull
		}
	}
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

// wallboxMaxA is the phase ceiling of a wallbox's current, nil = none.
func (a *Agent) wallboxMaxA(entityID string) *int {
	p := a.phaseProtection()
	p.mu.Lock()
	defer p.mu.Unlock()
	if v, ok := p.maxA[lastmgmt.WallboxKey(entityID)]; ok {
		return &v
	}
	return nil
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
		for key, m := range p.guard.Memory().Mapping {
			if !strings.HasPrefix(key, chargerID+"#") {
				continue
			}
			n := 0
			for _, on := range m.Own {
				if on {
					n++
				}
			}
			phases = min(phases, n)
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
	for key, m := range memory.Mapping {
		out.Assignments = append(out.Assignments, cloud.PhaseAssignment{Key: key, Phases: phaseList(m.Grid)})
	}
	sort.Slice(out.Assignments, func(i, j int) bool { return out.Assignments[i].Key < out.Assignments[j].Key })
	if out.State == phaseActive && p.free != nil {
		out.FreeA = []float64{p.free.A[0], p.free.A[1], p.free.A[2]}
		out.Stage, out.LimitingPhase = string(p.free.Stage), p.limiting
	}
	return out
}
