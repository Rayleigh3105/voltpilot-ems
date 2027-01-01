package lastmgmt

import (
	"math"
	"sync"
	"time"
)

// Does a connector keep the limit it was given? A station can accept a charging
// profile and draw on regardless; only the meter shows it.

const (
	// LimitGrace is how long a station and vehicle get to follow a lowered
	// limit. Within it the higher of the old and the new value counts.
	LimitGrace = 60 * time.Second
	// LimitSustain and limitMinSamples make "dauerhaft" mean minutes of
	// separate measurements, never one spike.
	LimitSustain    = 3 * time.Minute
	limitMinSamples = 3
	// limitGap ends a run of samples: measurements this far apart are not one
	// continuous observation.
	limitGap = 2 * time.Minute
	// The tolerance covers a meter's accuracy and an ampere limit formed with
	// 230 V at a connection that runs nearer 253 V.
	limitToleranceKw  = 0.5
	limitToleranceRel = 0.12
)

// LimitSample is one connector's command and measurement at one moment.
type LimitSample struct {
	// BootedAt is the station's last boot: a restarted station is judged anew.
	BootedAt time.Time
	// LimitKw is the commanded limit (nil = none), in force since LimitSince.
	LimitKw    *float64
	LimitSince time.Time
	// PowerKw is the station's own measurement taken at MeteredAt.
	PowerKw   *float64
	MeteredAt time.Time
}

type limitAt struct {
	since time.Time
	kw    float64
}

type limitRun struct {
	since time.Time
	n     int
}

func (r *limitRun) add(t time.Time) bool {
	if r.n == 0 {
		r.since = t
	}
	r.n++
	return r.n >= limitMinSamples && t.Sub(r.since) >= LimitSustain
}

type limitState struct {
	boot       time.Time
	limits     []limitAt
	last       time.Time
	over, held limitRun
	// peakKw is the highest draw seen over a limit. Only a later limit below
	// it can prove the station obeys now: a car that simply draws less proves
	// nothing.
	peakKw  float64
	ignored bool
}

// LimitWatch remembers per connector whether its limit is kept. The zero value
// is ready to use.
type LimitWatch struct {
	mu    sync.Mutex
	state map[string]*limitState
}

func limitTolerance(kw float64) float64 { return math.Max(limitToleranceKw, limitToleranceRel*kw) }

// Observe takes one sample and reports whether the connector is currently
// judged as not keeping its limit.
func (w *LimitWatch) Observe(key string, s LimitSample) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.state == nil {
		w.state = map[string]*limitState{}
	}
	st := w.state[key]
	if st == nil || !st.boot.Equal(s.BootedAt) {
		st = &limitState{boot: s.BootedAt}
		w.state[key] = st
	}
	if s.LimitKw != nil {
		if n := len(st.limits); n == 0 || st.limits[n-1].kw != *s.LimitKw {
			st.limits = append(st.limits, limitAt{s.LimitSince, *s.LimitKw})
		}
	}
	if s.PowerKw == nil || !s.MeteredAt.After(st.last) {
		return st.ignored
	}
	if s.MeteredAt.Sub(st.last) > limitGap {
		st.over, st.held = limitRun{}, limitRun{}
	}
	st.last = s.MeteredAt
	from := s.MeteredAt.Add(-LimitGrace)
	// Drop limits that ended before the window.
	for len(st.limits) > 1 && !st.limits[1].since.After(from) {
		st.limits = st.limits[1:]
	}
	// Without a limit already in force a whole grace ago there is no test yet.
	if len(st.limits) == 0 || st.limits[0].since.After(from) {
		return st.ignored
	}
	allowed := 0.0
	for _, l := range st.limits {
		if !l.since.After(s.MeteredAt) {
			allowed = math.Max(allowed, l.kw)
		}
	}
	tol := limitTolerance(allowed)
	switch kw := *s.PowerKw; {
	case kw > allowed+tol:
		st.held = limitRun{}
		st.peakKw = math.Max(st.peakKw, kw)
		if st.over.add(s.MeteredAt) {
			st.ignored = true
		}
	default:
		st.over = limitRun{}
		if st.ignored && allowed+tol < st.peakKw && st.held.add(s.MeteredAt) {
			st.ignored, st.held, st.peakKw = false, limitRun{}, 0
		}
	}
	return st.ignored
}

// Ignored reports the current verdict of one connector.
func (w *LimitWatch) Ignored(key string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	st := w.state[key]
	return st != nil && st.ignored
}
