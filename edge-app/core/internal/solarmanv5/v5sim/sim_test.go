package v5sim

import (
	"net"
	"testing"
)

// Bug fix (TestPollAndConnectionTestNeverOpenTwoSocketsToOneLogger went red
// under load, 09.12.2026): the logger refused a session that followed a closed
// one, because its place was only freed once its own goroutine had noticed the
// close.
func TestTheNextSessionAfterAClosedOneIsNeverRefused(t *testing.T) {
	sim, err := Start("127.0.0.1:0", 2985159064)
	if err != nil {
		t.Fatal(err)
	}
	defer sim.Close()
	for range 200 {
		c, err := net.Dial("tcp", sim.Addr())
		if err != nil {
			t.Fatal(err)
		}
		_ = c.Close()
	}
	if n := sim.RefusedConnections(); n != 0 {
		t.Fatalf("Sitzung nach Sitzung: %d-mal abgewiesen", n)
	}
}
