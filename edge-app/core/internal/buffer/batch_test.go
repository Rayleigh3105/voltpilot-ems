package buffer

import (
	"fmt"
	"testing"
	"time"
)

// Intent (VOE-158 messwerte-buendeln): v2 entries leave as one bundle, and a
// slot is freed only by an explicit ack of that bundle - also across the
// segment boundary, where the cursor has to step into the next file.

func appendEntities(t *testing.T, b *Buffer, n int) {
	t.Helper()
	// Inside the 48 h retention horizon whenever the test runs: a fixed date
	// made the segment eviction drop the entries once two days had passed.
	base := time.Now().UTC().Add(-time.Hour).Truncate(time.Second)
	for i := 0; i < n; i++ {
		if _, err := b.AppendEntity(fmt.Sprintf("dev-%d", i), base.Add(time.Duration(i)*time.Second),
			map[string]float64{"power_kw": float64(i)}); err != nil {
			t.Fatal(err)
		}
	}
}

func takeUpTo(n int) func([]Entry, Entry) bool {
	return func(batch []Entry, _ Entry) bool { return len(batch) < n }
}

func TestNextBatchDoesNotMoveCursorUntilAcked(t *testing.T) {
	b := openT(t, t.TempDir(), 48*time.Hour)
	appendEntities(t, b, 5)
	batch := b.NextBatch(takeUpTo(3))
	if len(batch) != 3 || batch[0].Seq != 0 || batch[2].Seq != 2 {
		t.Fatalf("batch = %+v, want seq 0..2", batch)
	}
	if again := b.NextBatch(takeUpTo(3)); len(again) != 3 || again[0].Seq != 0 {
		t.Fatalf("unacked batch must be offered again from the start, got %+v", again)
	}
	if b.Pending() != 5 {
		t.Fatalf("pending = %d before ack, want 5", b.Pending())
	}
	if err := b.AckBatch(batch); err != nil {
		t.Fatal(err)
	}
	if b.Pending() != 2 {
		t.Fatalf("pending = %d after ack, want 2", b.Pending())
	}
	if e, _ := b.Next(); e.Seq != 3 {
		t.Fatalf("next after ack = seq %d, want 3", e.Seq)
	}
}

func TestBatchAcrossSegmentBoundary(t *testing.T) {
	b := openT(t, t.TempDir(), 48*time.Hour)
	appendEntities(t, b, segmentEntries+10)
	for i := 0; i < segmentEntries-4; i++ {
		e, _ := b.Next()
		if err := b.Ack(e.Seq); err != nil {
			t.Fatal(err)
		}
	}
	batch := b.NextBatch(takeUpTo(8))
	if len(batch) != 8 || batch[0].Seq != segmentEntries-4 || batch[7].Seq != segmentEntries+3 {
		t.Fatalf("batch over the segment end = %d entries, first %d", len(batch), batch[0].Seq)
	}
	if err := b.AckBatch(batch); err != nil {
		t.Fatal(err)
	}
	if e, _ := b.Next(); e.Seq != segmentEntries+4 {
		t.Fatalf("next after cross-segment ack = seq %d, want %d", e.Seq, segmentEntries+4)
	}
	if b.Pending() != 6 {
		t.Fatalf("pending = %d, want 6", b.Pending())
	}
}

func TestBatchStopsAtV1AndRefusal(t *testing.T) {
	b := openT(t, t.TempDir(), 48*time.Hour)
	appendEntities(t, b, 2)
	if _, err := b.Append(time.Now(), map[string]float64{"pv_power_kw": 1}); err != nil {
		t.Fatal(err)
	}
	appendEntities(t, b, 1)
	v2Only := func(_ []Entry, e Entry) bool { return e.EntityID != "" }
	if got := b.NextBatch(v2Only); len(got) != 2 {
		t.Fatalf("batch must end before the v1 entry, got %d entries", len(got))
	}
}

func TestAckBatchAfterPurgeDoesNotSkipSurvivor(t *testing.T) {
	b := openT(t, t.TempDir(), 48*time.Hour)
	appendEntities(t, b, 4)
	batch := b.NextBatch(takeUpTo(4))
	// A purge removes the first two entries while the bundle is in flight.
	if _, err := b.PurgeThrough(batch[1].Ts); err != nil {
		t.Fatal(err)
	}
	if err := b.AckBatch(batch); err != nil {
		t.Fatal(err)
	}
	if e, ok := b.Next(); !ok || e.Seq != 2 {
		t.Fatalf("survivor seq 2 must stay unacked, got %+v ok=%v", e, ok)
	}
}
