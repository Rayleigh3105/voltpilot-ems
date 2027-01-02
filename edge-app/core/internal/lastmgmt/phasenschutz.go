package lastmgmt

import (
	"math"
	"slices"
	"sync"
	"time"
)

// PHASENSCHUTZ: der Hausanschluss je Phase. Die Summen-Regel (budget.go) sieht
// nur kW über alle drei Phasen; eine Hauptsicherung löst aber je Phase aus.
//
//	Hausstrom[p] = Netzstrom[p] (mit Vorzeichen) − Ladestrom auf p, zeitgleich
//	frei[p]      = 90 % der Sicherung − höchster Hausstrom[p] der letzten 60 s
//
// Sie senkt nur: das Ergebnis ist eine Obergrenze je Ladepunkt, alle anderen
// Grenzen gelten unverändert daneben.

const (
	// PhaseFuseShare is the share of the main fuse that is ever planned.
	PhaseFuseShare = 0.9
	// phaseDrawA: below it a phase of a charge point counts as not used.
	phaseDrawA = 1.0
	// phaseJumpA is the smallest charge current a start jump is judged on; a
	// smaller one drowns in the building's own noise.
	phaseJumpA = 5.0
	// phaseJumpShare is how much of the charge current the grid phase must
	// move, in either direction, to count as that car's doing.
	phaseJumpShare = 0.5
	// phaseBaselineMaxAge bounds the start jump: a baseline older than this
	// says nothing about what the car added.
	phaseBaselineMaxAge = 3 * time.Minute
	// phaseBaselineLag is how far behind the meter a charge point may report a
	// start. A reading this close before the report may already hold the car, so
	// it is no baseline. Above the 10 s meter value interval the box configures.
	phaseBaselineLag = 15 * time.Second
	// phaseHouseHeld is how long a house current must last to be remembered.
	// The meter sees a car before its charge point reports it, and the
	// remembered maximum never falls, so one such reading would count the car
	// as house current for good.
	phaseHouseHeld = 2 * phaseBaselineLag
)

// PhaseMask marks phases L1..L3.
type PhaseMask [3]bool

// AllPhases is the mask of a claimant whose phases are not known: the fullest
// phase then counts for it.
var AllPhases = PhaseMask{true, true, true}

func (m PhaseMask) count() int {
	n := 0
	for _, on := range m {
		if on {
			n++
		}
	}
	return n
}

// GridPhases is one reading of the connection point per phase, from whatever
// meter the box has. CurrentA is signed: + import, − feed-in.
type GridPhases struct {
	At       time.Time
	CurrentA [3]float64
}

// CarPhases is one charge point at the moment of a grid reading.
type CarPhases struct {
	Key string
	// CurrentA is what the station reports on ITS OWN phases L1..L3.
	CurrentA [3]float64
	// Known: CurrentA belongs to this moment. A drawing car without it leaves
	// the house current unknown.
	Known bool
	// Drawing: the station says it is charging. false with no current is the
	// baseline a start jump is measured against.
	Drawing bool
	// Unsure: the plug may carry a current this entry does not show, because
	// its station is out of reach or it has only just stopped.
	Unsure bool
}

// PhaseMapping is where a station's phases sit on the house connection. Own is
// the set of station phases that drew, Grid the house phases that rose with it.
type PhaseMapping struct {
	Own  PhaseMask `json:"own"`
	Grid PhaseMask `json:"grid"`
}

// PhaseMemory is what the guard learned about the site and must not forget
// over a restart: a clamp that was proven, a station's phase, and the worst
// house current (the only safe figure once the meter goes silent).
type PhaseMemory struct {
	Verified PhaseMask `json:"verified"`
	Reversed PhaseMask `json:"reversed"`
	// Suspect: a proven phase fell once. A load switching off at a charge
	// start looks the same, so a second start has to agree.
	Suspect  PhaseMask   `json:"suspect"`
	HouseMax [3]*float64 `json:"house_max_a"`
	// Mapping holds one entry per draw pattern of a plug, the newest last.
	Mapping map[string][]PhaseMapping `json:"mapping,omitempty"`
}

// PhaseStage mirrors the stages of the sum budget (budget.go).
type PhaseStage string

const (
	PhaseMeasured    PhaseStage = "gemessen"
	PhaseHolding     PhaseStage = "haelt"
	PhaseContracting PhaseStage = "zieht_zusammen"
	PhaseSafe        PhaseStage = "sicherheitswert"
)

// PhaseFree is what may be handed to charging on each phase, in whole amps.
type PhaseFree struct {
	A     [3]float64
	Stage PhaseStage
}

type houseSample struct {
	at    time.Time
	house [3]float64
}

type phaseBaseline struct {
	at     time.Time
	grid   [3]float64
	others [3]float64
}

// PhaseGuard holds the measured side of the rule. It has no I/O; the caller
// persists Memory when Observe says it changed.
type PhaseGuard struct {
	mu     sync.Mutex
	fuseA  float64
	memory PhaseMemory
	window []houseSample
	// last is the newest usable sample, frozen the free figure it allowed -
	// the ceiling of every blind stage.
	last   time.Time
	frozen [3]float64
	// baselines holds each plug's recent idle readings, started whether it has
	// reported a charge since the last of them.
	baselines map[string][]phaseBaseline
	started   map[string]bool
	// judged is the draw pattern already evaluated since a car's last idle.
	judged map[string]PhaseMask
	grid   *GridPhases
	house  *[3]float64
	car    [3]float64
}

// NewPhaseGuard starts from what was learned before.
func NewPhaseGuard(memory PhaseMemory) *PhaseGuard {
	if memory.Mapping == nil {
		memory.Mapping = map[string][]PhaseMapping{}
	}
	g := &PhaseGuard{memory: memory}
	g.forgetStarts()
	return g
}

// SetFuse switches the guard on with the main fuse in amps, or off with 0.
// Off forgets the running window so that switching on again never acts on it.
func (g *PhaseGuard) SetFuse(a float64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if a < 0 {
		a = 0
	}
	if a == g.fuseA {
		return
	}
	g.fuseA = a
	g.window, g.last, g.grid, g.house = nil, time.Time{}, nil, nil
	g.forgetStarts()
}

func (g *PhaseGuard) forgetStarts() {
	g.baselines, g.started, g.judged = map[string][]phaseBaseline{}, map[string]bool{}, map[string]PhaseMask{}
}

// Fuse returns the main fuse in amps, 0 while off.
func (g *PhaseGuard) Fuse() float64 {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.fuseA
}

// Memory is a copy of what the guard learned.
func (g *PhaseGuard) Memory() PhaseMemory {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := g.memory
	out.Mapping = make(map[string][]PhaseMapping, len(g.memory.Mapping))
	for k, v := range g.memory.Mapping {
		out.Mapping[k] = slices.Clone(v)
	}
	for p, v := range g.memory.HouseMax {
		if v != nil {
			c := *v
			out.HouseMax[p] = &c
		}
	}
	return out
}

// DrawMask is the set of a station's own phases that carry current.
func DrawMask(a [3]float64) PhaseMask {
	return PhaseMask{a[0] >= phaseDrawA, a[1] >= phaseDrawA, a[2] >= phaseDrawA}
}

// onGrid places a car's own currents on the house phases. ok=false: it draws
// on fewer than three phases and nobody knows which ones yet.
func (g *PhaseGuard) onGrid(c CarPhases) (out [3]float64, ok bool) {
	own := DrawMask(c.CurrentA)
	switch own.count() {
	case 0:
		return out, true
	case 3:
		// A rotated three-phase station draws about the same on every phase.
		return c.CurrentA, true
	}
	m, known := g.mappingLocked(c.Key, own)
	if !known {
		return out, false
	}
	next := 0
	for p := range out {
		if !m.Grid[p] {
			continue
		}
		for next < 3 && !own[next] {
			next++
		}
		if next < 3 {
			out[p] = c.CurrentA[next]
			next++
		}
	}
	return out, true
}

func (g *PhaseGuard) mappingLocked(key string, own PhaseMask) (PhaseMapping, bool) {
	for _, m := range g.memory.Mapping[key] {
		if m.Own == own {
			return m, true
		}
	}
	return PhaseMapping{}, false
}

// Observe folds one grid reading paired with the charge points of the same
// moment. urgent = some phase now has at least one amp less free than before;
// changed = Memory must be persisted.
func (g *PhaseGuard) Observe(grid GridPhases, cars []CarPhases) (urgent, changed bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.fuseA <= 0 {
		return false, false
	}
	sample := grid
	g.grid = &sample
	before, had := g.freeLocked(grid.At)
	changed = g.learn(grid, cars)

	var car [3]float64
	// unplaced is the draw of a car whose house phase is not known, the
	// smallest one when there are several.
	unplaced, complete := math.Inf(1), true
	for _, c := range cars {
		complete = complete && !c.Unsure
		if !c.Known {
			if c.Drawing {
				return false, changed
			}
			continue
		}
		on, ok := g.onGrid(c)
		if !ok {
			unplaced = math.Min(unplaced, max(c.CurrentA[0], c.CurrentA[1], c.CurrentA[2]))
			continue
		}
		for p := range car {
			car[p] += on[p]
		}
	}
	var house [3]float64
	for p := range house {
		house[p] = grid.CurrentA[p] - car[p]
	}
	g.car, g.house = car, &house
	if !math.IsInf(unplaced, 1) {
		// Every phase counts as the fullest one: the car may sit on any.
		worst := max(house[0], house[1], house[2]) - unplaced
		house = [3]float64{worst, worst, worst}
		g.house, complete = nil, false
	}
	g.window = append(g.window, houseSample{at: grid.At, house: house})
	g.trim(grid.At)
	g.last = grid.At
	// The remembered maximum never falls again, so only a reading that shows
	// every car may raise it.
	held, lasted := g.heldHouse(grid.At)
	complete = complete && lasted
	for p := range house {
		// Only a whole amp more is worth a write to the store.
		if old := g.memory.HouseMax[p]; complete && (old == nil || math.Ceil(held[p]) > *old) {
			v := math.Ceil(held[p])
			g.memory.HouseMax[p] = &v
			changed = true
		}
	}
	g.frozen = g.windowFree()
	if after, ok := g.freeLocked(grid.At); had && ok {
		for p := range house {
			if after.A[p] < before.A[p] {
				urgent = true
			}
		}
	}
	return urgent, changed
}

// learn evaluates charge starts: which house phases rose with the car, and
// which fell (a clamp mounted the wrong way round).
func (g *PhaseGuard) learn(grid GridPhases, cars []CarPhases) (changed bool) {
	for _, c := range cars {
		own := DrawMask(c.CurrentA)
		idle := own.count() == 0 && (!c.Drawing || c.Known)
		if !idle && !g.started[c.Key] {
			g.started[c.Key] = true
			// They may already hold the car and must not serve a later start either.
			g.baselines[c.Key] = slices.DeleteFunc(g.baselines[c.Key], func(b phaseBaseline) bool {
				return grid.At.Sub(b.at) < phaseBaselineLag
			})
			// Nor may they count it as house current. The free figure is set
			// here because a reading without the car's current ends Observe
			// early; with no reading left it stays as it was.
			g.window = slices.DeleteFunc(g.window, func(s houseSample) bool {
				return grid.At.Sub(s.at) < phaseBaselineLag
			})
			if len(g.window) > 0 {
				g.frozen = g.windowFree()
			}
		}
		if c.Unsure {
			continue
		}
		// Everything the OTHER cars draw: the jump only proves something about
		// this car while they stayed put.
		var others [3]float64
		for _, o := range cars {
			if o.Key == c.Key || !o.Known {
				continue
			}
			for p := range others {
				others[p] += o.CurrentA[p]
			}
		}
		if idle {
			recent := slices.DeleteFunc(g.baselines[c.Key], func(b phaseBaseline) bool {
				return grid.At.Sub(b.at) > phaseBaselineMaxAge
			})
			g.baselines[c.Key] = append(recent, phaseBaseline{at: grid.At, grid: grid.CurrentA, others: others})
			delete(g.started, c.Key)
			delete(g.judged, c.Key)
			continue
		}
		idles := g.baselines[c.Key]
		if !c.Known || len(idles) == 0 || g.judged[c.Key] == own {
			continue
		}
		base := idles[len(idles)-1]
		if grid.At.Sub(base.at) > phaseBaselineMaxAge {
			continue
		}
		n, sum, moved := own.count(), 0.0, false
		for p := range own {
			if own[p] {
				sum += c.CurrentA[p]
			}
			if math.Abs(others[p]-base.others[p]) > 1 {
				moved = true
			}
		}
		if n == 0 || sum/float64(n) < phaseJumpA || moved {
			continue
		}
		limit := phaseJumpShare * sum / float64(n)
		var rose, fell PhaseMask
		for p := range rose {
			d := grid.CurrentA[p] - base.grid[p]
			rose[p], fell[p] = d >= limit, d <= -limit
		}
		var on PhaseMask
		switch {
		case n == 3 && (rose.count() > 0 || fell.count() > 0):
			on = AllPhases
		case rose.count() == n && fell.count() == 0:
			on = rose
		case fell.count() == n && rose.count() == 0:
			on = fell
		default:
			continue
		}
		doubted := false
		for p := range on {
			if !on[p] {
				continue
			}
			switch {
			case rose[p]:
				g.memory.Verified[p], g.memory.Reversed[p], g.memory.Suspect[p] = true, false, false
			case fell[p] && g.memory.Verified[p] && !g.memory.Suspect[p]:
				g.memory.Suspect[p], doubted = true, true
			case fell[p]:
				g.memory.Verified[p], g.memory.Reversed[p], g.memory.Suspect[p] = false, true, false
			}
		}
		if !doubted {
			rest := slices.DeleteFunc(g.memory.Mapping[c.Key], func(m PhaseMapping) bool { return m.Own == own })
			g.memory.Mapping[c.Key] = append(rest, PhaseMapping{Own: own, Grid: on})
		}
		g.judged[c.Key] = own
		changed = true
	}
	return changed
}

// Active reports whether the guard may limit: every house phase a charge point
// is known to use was seen to rise with its charging, and none fell.
func (g *PhaseGuard) Active() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.activeLocked()
}

func (g *PhaseGuard) activeLocked() bool {
	if g.fuseA <= 0 || g.memory.Reversed.count() > 0 || g.memory.Verified.count() == 0 {
		return false
	}
	for _, patterns := range g.memory.Mapping {
		for _, m := range patterns {
			for p := range m.Grid {
				if m.Grid[p] && !g.memory.Verified[p] {
					return false
				}
			}
		}
	}
	return true
}

// PhasesOf is what a charge point claims while it draws on the own phases:
// the house phases learned for that pattern, else all three.
func (g *PhaseGuard) PhasesOf(key string, own PhaseMask) PhaseMask {
	g.mu.Lock()
	defer g.mu.Unlock()
	if m, ok := g.mappingLocked(key, own); ok {
		return m.Grid
	}
	return AllPhases
}

func (g *PhaseGuard) ceilingA() float64 { return math.Floor(g.fuseA*PhaseFuseShare + 1e-9) }

func (g *PhaseGuard) clampFree(v float64) float64 {
	return math.Max(0, math.Min(g.ceilingA(), math.Floor(v+1e-9)))
}

func (g *PhaseGuard) trim(now time.Time) {
	i := 0
	for i < len(g.window) && (now.Sub(g.window[i].at) > BudgetSmoothWindow || len(g.window)-i > budgetMaxSamples) {
		i++
	}
	g.window = g.window[i:]
}

// heldHouse is the house current every reading of the last phaseHouseHeld
// reached, per phase; ok is false while the readings do not go back that far.
func (g *PhaseGuard) heldHouse(now time.Time) (house [3]float64, ok bool) {
	house = [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}
	for i := len(g.window) - 1; i >= 0; i-- {
		for p := range house {
			house[p] = math.Min(house[p], g.window[i].house[p])
		}
		if now.Sub(g.window[i].at) >= phaseHouseHeld {
			return house, true
		}
	}
	return house, false
}

func (g *PhaseGuard) windowFree() (free [3]float64) {
	for p := range free {
		worst := math.Inf(-1)
		for _, s := range g.window {
			worst = math.Max(worst, s.house[p])
		}
		free[p] = g.clampFree(g.fuseA*PhaseFuseShare - worst)
	}
	return free
}

// safeLocked is the figure that holds without any measurement: 90 % of the
// fuse minus the highest house current ever seen on that phase.
func (g *PhaseGuard) safeLocked() (free [3]float64, ok bool) {
	for p := range free {
		m := g.memory.HouseMax[p]
		if m == nil {
			return [3]float64{}, false
		}
		free[p] = g.clampFree(g.fuseA*PhaseFuseShare - *m)
	}
	return free, true
}

// SafeA is the worst phase of safeLocked, the ceiling for the permanent
// profile of a station: it cannot know which phase a car will use there.
// ok=false while off or before anything was measured.
func (g *PhaseGuard) SafeA() (float64, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.activeLocked() {
		return 0, false
	}
	free, ok := g.safeLocked()
	return math.Min(free[0], math.Min(free[1], free[2])), ok
}

// Free is the free current per phase at now. ok=false = no statement, and then
// charging is limited exactly as without the guard.
func (g *PhaseGuard) Free(now time.Time) (PhaseFree, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.activeLocked() {
		return PhaseFree{}, false
	}
	return g.freeLocked(now)
}

func (g *PhaseGuard) freeLocked(now time.Time) (PhaseFree, bool) {
	out, ok := g.stagedLocked(now)
	// A doubted clamp: hand out no more than what holds without the meter, but
	// never so little that the second start which settles the doubt cannot
	// happen.
	if safe, have := g.safeLocked(); ok && have && g.memory.Suspect.count() > 0 {
		for p := range out.A {
			out.A[p] = math.Min(out.A[p], math.Max(safe[p], FloorCurrentA))
		}
		out.Stage = PhaseSafe
	}
	return out, ok
}

// stagedLocked ages the measured figure down to the safe one.
func (g *PhaseGuard) stagedLocked(now time.Time) (PhaseFree, bool) {
	safe, haveSafe := g.safeLocked()
	if g.last.IsZero() {
		// Restarted and nothing measured yet: only the safe figure is honest.
		return PhaseFree{A: safe, Stage: PhaseSafe}, haveSafe
	}
	age := now.Sub(g.last)
	switch {
	case age <= BudgetFreshWindow:
		return PhaseFree{A: g.frozen, Stage: PhaseMeasured}, true
	case age <= BudgetHoldWindow:
		return PhaseFree{A: g.frozen, Stage: PhaseHolding}, true
	}
	share := float64(age-BudgetHoldWindow) / float64(BudgetContractWindow)
	out := PhaseFree{Stage: PhaseContracting}
	if share >= 1 {
		share, out.Stage = 1, PhaseSafe
	}
	for p := range out.A {
		target := math.Min(g.frozen[p], safe[p])
		out.A[p] = g.clampFree(g.frozen[p] - share*(g.frozen[p]-target))
	}
	return out, true
}

// PhaseSnapshot is the guard's state for the surfaces.
type PhaseSnapshot struct {
	FuseA    float64
	Active   bool
	Reversed PhaseMask
	// Grid / House / Car are nil until a reading said them.
	Grid  *[3]float64
	House *[3]float64
	Car   *[3]float64
	// GridAt is when the meter last delivered a reading per phase.
	GridAt time.Time
}

// State returns the guard's view.
func (g *PhaseGuard) State() PhaseSnapshot {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := PhaseSnapshot{FuseA: g.fuseA, Active: g.activeLocked(), Reversed: g.memory.Reversed}
	if g.grid != nil {
		v := g.grid.CurrentA
		out.Grid, out.GridAt = &v, g.grid.At
	}
	if g.house != nil {
		h, c := *g.house, g.car
		out.House, out.Car = &h, &c
	}
	return out
}

// PhaseClaim is one charge point that wants current.
type PhaseClaim struct {
	Key    string
	Phases PhaseMask
	// MaxA is the connector's own ceiling per phase.
	MaxA float64
}

// SharePhases hands out the free current per phase in whole amps, in the order
// of claims: first 6 A to everybody it fits for, then one amp at a time in
// turns. A claim without 6 A on every phase it uses gets 0 (pause, never a
// lower value).
func SharePhases(free [3]float64, claims []PhaseClaim) (amps map[string]float64) {
	amps = make(map[string]float64, len(claims))
	rest := free
	fits := func(c PhaseClaim, a float64) bool {
		for p := range rest {
			if c.Phases[p] && rest[p] < a {
				return false
			}
		}
		return true
	}
	take := func(c PhaseClaim, a float64) {
		for p := range rest {
			if c.Phases[p] {
				rest[p] -= a
			}
		}
		amps[c.Key] += a
	}
	var admitted []PhaseClaim
	for _, c := range claims {
		amps[c.Key] = 0
		if c.MaxA >= FloorCurrentA && fits(c, FloorCurrentA) {
			take(c, FloorCurrentA)
			admitted = append(admitted, c)
		}
	}
	for moved := true; moved; {
		moved = false
		for _, c := range admitted {
			if amps[c.Key]+1 <= c.MaxA && fits(c, 1) {
				take(c, 1)
				moved = true
			}
		}
	}
	return amps
}

// LimitingPhase is the phase (1..3) with the least free current among those the
// held charge points use, 0 = none is held.
func LimitingPhase(free [3]float64, held []PhaseMask) (limiting int) {
	tightest := math.Inf(1)
	for _, m := range held {
		for p := range free {
			if m[p] && free[p] < tightest {
				tightest, limiting = free[p], p+1
			}
		}
	}
	return limiting
}

// PhaseOrder is the order claimants of a phase are served in: the Rangliste
// and rotation of the sum allocation, so nobody waits forever.
func PhaseOrder(sessions []Session, set Settings, now time.Time) []string {
	set = set.WithDefaults()
	var keys []string
	for _, g := range rankGroups(sessions, rotationEpoch(now, set.RotationPeriod)) {
		for _, s := range g.members {
			keys = append(keys, s.Key)
		}
	}
	return keys
}
