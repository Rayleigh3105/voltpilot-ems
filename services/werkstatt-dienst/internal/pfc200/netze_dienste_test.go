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
	if !strings.Contains(s.Grund, "am Kundennetz X1 offen: ftp, ftps, https, ssh, Soll codesysr, ftp, ftps, https, ssh") {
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
	if !strings.Contains(s.Grund, "am Kundennetz X1 offen: codesysr, ftp, ftps, https, modbus_tcp, ssh") {
		t.Fatalf("Grund %q", s.Grund)
	}
}

// Bleibt FTP am Kundennetz (X1) zu, wie es bis zum 06.12.2026 das Soll war,
// hält der Lauf in netze an: Der Kapitän spielt Firmware mit WAGOupload über
// FTP aus dem Netz des Kunden auf.
func TestNetzeHaeltAnWennFTPAmKundennetzZuBleibt(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.Setze("fw/dienst/ftp/br0", "off")
	a.p.Setze("fw/fest/ftp/br0", "1")
	l, z := a.fahre(t, pfc200.AbWerk)
	s := l.Stand()
	if z != lauf.Angehalten || s.Schritt != "netze" {
		t.Fatalf("Zustand %s im Schritt %s (Fall %s): %s", z, s.Schritt, s.Fall, s.Grund)
	}
	if !strings.Contains(s.Grund, "am Kundennetz X1 offen: codesysr, ftps, https, ssh, Soll codesysr, ftp, ftps, https, ssh") {
		t.Fatalf("Grund %q", s.Grund)
	}
}

// Ab Werk läuft der FTP-Dienst nicht, und die Firewall lässt die Regeln von
// ftp und ftps nur zu, solange er läuft: Offen in der Firewall reicht nicht.
// Springt er nicht an, hält der Lauf in netze an.
func TestNetzeHaeltAnWennFTPNichtAnspringt(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.Setze("ftp/fest", "1")
	l, z := a.fahre(t, pfc200.AbWerk)
	s := l.Stand()
	if z != lauf.Angehalten || s.Schritt != "netze" {
		t.Fatalf("Zustand %s im Schritt %s (Fall %s): %s", z, s.Schritt, s.Fall, s.Grund)
	}
	if !strings.Contains(s.Grund, "FTP disabled, FTPS disabled, Soll beide enabled") {
		t.Fatalf("Grund %q", s.Grund)
	}
	if a.p.FTPAn() {
		t.Fatal("die Attrappe meldet FTP an")
	}
}
