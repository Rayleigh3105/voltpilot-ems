package anlagentag

import (
	"testing"
	"time"
)

// The plant clock is Berlin's wall clock, read from instants in the zone the
// box hands in (UTC, its device clock): around Berlin midnight in winter and
// summer time, and on both days the clocks change.
func TestThePlantClockIsBerlinsWallClockOnAUTCDeviceClock(t *testing.T) {
	utc := func(mo time.Month, d, h, mi int) time.Time { return time.Date(2026, mo, d, h, mi, 0, 0, time.UTC) }
	for _, tt := range []struct {
		name   string
		at     time.Time
		tag    string
		minute int
		beginn time.Time
	}{
		{"last minute of a winter day", utc(12, 22, 22, 59), "2026-12-22", 23*60 + 59, utc(12, 21, 23, 0)},
		{"after Berlin midnight, before UTC midnight (CET)", utc(12, 22, 23, 30), "2026-12-23", 30, utc(12, 22, 23, 0)},
		{"after Berlin midnight, before UTC midnight (CEST)", utc(6, 30, 22, 30), "2026-07-01", 30, utc(6, 30, 22, 0)},
		{"summer time begins: before the switch", utc(3, 29, 0, 30), "2026-03-29", 60 + 30, utc(3, 28, 23, 0)},
		{"summer time begins: after the switch", utc(3, 29, 1, 30), "2026-03-29", 3*60 + 30, utc(3, 28, 23, 0)},
		{"summer time ends: 02:30 the first time", utc(10, 25, 0, 30), "2026-10-25", 2*60 + 30, utc(10, 24, 22, 0)},
		{"summer time ends: 02:30 the second time", utc(10, 25, 1, 30), "2026-10-25", 2*60 + 30, utc(10, 24, 22, 0)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := Tag(tt.at); got != tt.tag {
				t.Errorf("Tag = %s, want %s", got, tt.tag)
			}
			if got := Minute(tt.at); got != tt.minute {
				t.Errorf("Minute = %d, want %d", got, tt.minute)
			}
			if got := Beginn(tt.at); !got.Equal(tt.beginn) {
				t.Errorf("Beginn = %s, want %s", got.UTC(), tt.beginn)
			}
		})
	}
}
