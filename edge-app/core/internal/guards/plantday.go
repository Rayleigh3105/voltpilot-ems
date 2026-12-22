package guards

import (
	"time"

	// The zone database travels inside the program, so loading the plant's
	// zone never depends on the device: the Docker box's Alpine image and
	// Edge Light's OpenWrt carry none.
	_ "time/tzdata"
)

// plantZone is the plant's day for the per-day counters: Europe/Berlin, the
// v1 site time (flexfallback.DefaultTimezone) and the day the cloud keeps
// runtime_seconds_today and stufe_energie_kwh_heute under. The device clock
// never decides it: the box programs get no TZ, and the Docker box and Edge
// Light have no /etc/localtime, so time.Local is UTC there and a day counted
// in it would roll over at 01:00 (02:00 in summer) Berlin time.
const plantZone = "Europe/Berlin"

var plantLocation = func() *time.Location {
	loc, err := time.LoadLocation(plantZone)
	if err != nil {
		// Only reachable without the embedded zone database imported above.
		panic("guards: plant zone " + plantZone + ": " + err.Error())
	}
	return loc
}()
