package cloud

import (
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/buffer"
)

// Intent (VOE-158 messwerte-buendeln): at most one entry per entity in a
// bundle (the entities object is keyed by id), v2 only, capped in count and size.

func v2e(seq int64, id string, ch map[string]float64) buffer.Entry {
	return buffer.Entry{Seq: seq, EntityID: id, Ts: time.Unix(1_800_000_000+seq, 0), Measurements: ch}
}

func collect(entries []buffer.Entry) int {
	take := BundleV2()
	var batch []buffer.Entry
	for _, e := range entries {
		if !take(batch, e) {
			break
		}
		batch = append(batch, e)
	}
	return len(batch)
}

func TestBundleV2StopsBeforeSecondEntryOfSameEntity(t *testing.T) {
	got := collect([]buffer.Entry{
		v2e(0, "wr1", map[string]float64{"a": 1}), v2e(1, "wr2", map[string]float64{"a": 1}),
		v2e(2, "wr1", map[string]float64{"a": 2}), v2e(3, "wr3", map[string]float64{"a": 1}),
	})
	if got != 2 {
		t.Fatalf("bundle = %d entries, want 2 (stops at the repeated wr1)", got)
	}
}

func TestBundleV2StopsAtV1AndCapsCount(t *testing.T) {
	if got := collect([]buffer.Entry{v2e(0, "a", map[string]float64{"x": 1}), {Seq: 1, Measurements: map[string]float64{"x": 1}}}); got != 1 {
		t.Fatalf("v1 entry must end the bundle, got %d", got)
	}
	var many []buffer.Entry
	for i := 0; i < 40; i++ {
		many = append(many, v2e(int64(i), "e"+string(rune('A'+i%26))+string(rune('a'+i/26)), map[string]float64{"x": 1}))
	}
	if got := collect(many); got != BundleV2MaxEntities {
		t.Fatalf("bundle = %d, want cap %d", got, BundleV2MaxEntities)
	}
}

func TestBundleV2SizeCapStillTakesOneLargeEntry(t *testing.T) {
	wide := map[string]float64{}
	for i := 0; i < 1500; i++ {
		wide["reg_"+string(rune('a'+i%26))+string(rune('a'+i/26%26))+string(rune('a'+i/676))] = 1234.5678
	}
	if got := collect([]buffer.Entry{v2e(0, "sps", wide), v2e(1, "wr", map[string]float64{"x": 1})}); got != 1 {
		t.Fatalf("an oversized first entry goes alone, got %d", got)
	}
	if got := collect([]buffer.Entry{v2e(0, "wr", map[string]float64{"x": 1}), v2e(1, "sps", wide)}); got != 1 {
		t.Fatalf("an entry that exceeds the size cap must start the next bundle, got %d", got)
	}
}
