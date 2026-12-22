// Package anlagentag is the plant's wall clock: the day and the time of day a
// box counts in wherever someone outside the box reads the result by the
// clock on the wall. That is Europe/Berlin - the day the cloud keeps its day
// counters under, the day whose midnight the readback of a write budget names
// ("bis Mitternacht"), and the clock a Deye inverter's Time-of-Use programs
// start by (its clock is set to the plant's local time).
//
// The device clock never decides it: no box program gets a TZ, and
// /etc/localtime is missing or UTC (Alpine of the Docker box, OpenWrt of Edge
// Light, the BusyBox userland of Edge Industrie), so time.Local is UTC there
// and a day or minute read from time.Now() would run one hour behind Berlin
// (two in summer time).
package anlagentag

import (
	"time"

	// The zone database travels inside the program, so loading the plant's
	// zone never depends on the device: the Docker box's Alpine image and
	// Edge Light's OpenWrt carry none.
	_ "time/tzdata"
)

// Zone is the plant's zone, the v1 site time (flexfallback.DefaultTimezone).
const Zone = "Europe/Berlin"

var ort = func() *time.Location {
	loc, err := time.LoadLocation(Zone)
	if err != nil {
		// Only reachable without the embedded zone database imported above.
		panic("anlagentag: " + Zone + ": " + err.Error())
	}
	return loc
}()

// Ort is the plant's zone as a location.
func Ort() *time.Location { return ort }

// Tag is the plant day of t as YYYY-MM-DD.
func Tag(t time.Time) string { return t.In(ort).Format("2006-01-02") }

// Beginn is the midnight that starts the plant day of t.
func Beginn(t time.Time) time.Time {
	l := t.In(ort)
	return time.Date(l.Year(), l.Month(), l.Day(), 0, 0, 0, 0, ort)
}

// Minute is the plant's wall-clock minute of the day of t, 0..1439 (on the
// day summer time ends, the hour from 02:00 to 03:00 comes twice).
func Minute(t time.Time) int {
	l := t.In(ort)
	return l.Hour()*60 + l.Minute()
}
