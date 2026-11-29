package csms

import (
	"context"
	"io"
	"log/slog"
	"testing"
)

// Port 0 (Tests, Entwicklung): transport.start narrows the gap between
// choosing a free port and the library binding it to the smallest window
// reachable without a listener hand-off the library does not support (see
// its comment) - but that gap is not zero, so a concurrent process can still
// win the chosen port under the full suite's parallel load (Flake
// 28.11.2026, "Port belegt?", the connection was refused). Start then opens
// with a fresh port instead of failing. Reproduced here with a port number
// that can never bind.
func TestStartWaehltBeiUnbindbaremPortEinenNeuen(t *testing.T) {
	const unbindbar = 70000
	vorher := waehleFreienPort
	t.Cleanup(func() { waehleFreienPort = vorher })
	erster := true
	waehleFreienPort = func() (int, error) {
		if erster {
			erster = false
			return unbindbar, nil
		}
		return freePort()
	}

	s, err := New(Options{Enabled: true, DataDir: t.TempDir(), Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Stop()
	if err := s.Start(context.Background()); err != nil {
		t.Fatalf("Start mit einem frischen Port: %v", err)
	}
	s.mu.Lock()
	port := s.port
	s.mu.Unlock()
	if port == unbindbar || port == 0 || erster {
		t.Fatalf("port = %d - der zweite Versuch muss einen frischen Port nehmen", port)
	}
}
