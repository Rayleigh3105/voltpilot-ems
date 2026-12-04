package pfc200_test

import (
	"strings"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
)

// Bleibt CODESYS am Kundennetz (X1) zu, wie es bis zum 04.12.2026 das Soll
// war (Entscheid E5 A), hält der Lauf in netze an: Der Kapitän programmiert
// die Anlage aus dem Netz des Kunden oder per VPN dorthin. Die Attrappe hält
// dafür den Stand ab Werk fest und meldet ihn als „zu“, wie ein Gerät, das
// die Einstellung nicht übernimmt.
func TestNetzeHaeltAnWennCodesysAmKundennetzZuBleibt(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.Setze("fw/dienst/codesysr/br0", "off")
	a.p.Setze("fw/fest/codesysr/br0", "1")
	l, z := a.fahre(t, pfc200.AbWerk)
	s := l.Stand()
	if z != lauf.Angehalten || s.Schritt != "netze" {
		t.Fatalf("Zustand %s im Schritt %s (Fall %s): %s", z, s.Schritt, s.Fall, s.Grund)
	}
	if !strings.Contains(s.Grund, "am Kundennetz X1 offen: https, ssh, Soll codesysr, https, ssh") {
		t.Fatalf("Grund %q", s.Grund)
	}
}

// Ein Dienst, der nicht zum Soll gehört (hier Modbus TCP), darf am
// Kundennetz nicht offen bleiben: „alles offen“ heißt Zugang und
// Programmierung, nicht Modbus 502 der Steuerung.
func TestNetzeHaeltAnWennModbusAmKundennetzOffenBleibt(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.Setze("fw/dienst/modbus_tcp/br0", "on")
	a.p.Setze("fw/fest/modbus_tcp/br0", "1")
	l, z := a.fahre(t, pfc200.AbWerk)
	s := l.Stand()
	if z != lauf.Angehalten || s.Schritt != "netze" {
		t.Fatalf("Zustand %s im Schritt %s (Fall %s): %s", z, s.Schritt, s.Fall, s.Grund)
	}
	if !strings.Contains(s.Grund, "am Kundennetz X1 offen: codesysr, https, modbus_tcp, ssh") {
		t.Fatalf("Grund %q", s.Grund)
	}
}
