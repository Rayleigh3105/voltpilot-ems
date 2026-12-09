package pfc200_test

import (
	"strings"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
)

// codesysRtsCoreCfg als Literal, weil das Paket den Pfad nicht exportiert
// (wie codesysOrdner oben).
const codesysRtsCoreCfg = "/etc/codesys3.d/RtsCore.cfg"

// Der Schritt codesys_benutzer bindet CODESYS per PAM an admin: Gruppe
// codesyscontroladmin, admin darin Mitglied, Abschnitt [CmpUserMgr] in
// RtsCore.cfg mit dem PAM-Backend, CODESYS-Laufzeit neu gestartet.
func TestCodesysBenutzerAnbinden(t *testing.T) {
	t.Parallel()
	a := neu(t)
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s", z, l.Stand().Schritt, l.Stand().Grund)
	}
	g := wert(t, a.belege(t, l)["uebergabe"], "pruefung_codesys_benutzer")
	if !strings.Contains(g, "codesyscontroladmin") || !strings.Contains(g, "RtsCore.cfg") || !strings.Contains(g, "Linux-Passwort") {
		t.Fatalf("Beleg nennt nicht Gruppe, Datei oder Linux-Passwort: %q", g)
	}
	if strings.Contains(g, "$6$") {
		t.Fatalf("Beleg nennt einen Passwort-Hash: %q", g)
	}
	cfg := a.p.Datei(codesysRtsCoreCfg)
	if strings.Count(cfg, "[CmpUserMgr]") != 1 {
		t.Fatalf("RtsCore.cfg hat nicht genau einen Abschnitt [CmpUserMgr]: %q", cfg)
	}
	for _, zeile := range []string{"UserDBBackend=0x0000007A", "UserDBConfigBackend=0", "UserGroupsDBBackend=0x0000007A", "UserGroupsDBConfigBackend=0"} {
		if !strings.Contains(cfg, zeile) {
			t.Errorf("RtsCore.cfg nennt nicht %q: %q", zeile, cfg)
		}
	}
	if g := a.p.Lies("benutzer/admin.gruppen"); !strings.Contains(g, "codesyscontroladmin") {
		t.Fatalf("admin ist laut Attrappe nicht in der Gruppe codesyscontroladmin: %q", g)
	}
	// Kein Passwort geht über die Verbindung: kein "usermod -p" durch diesen
	// Schritt (der kommt nur vom Schritt zugaenge, einmal je Benutzer).
	n := 0
	for _, b := range a.p.Befehle() {
		if strings.Contains(b, "usermod -p") {
			n++
		}
	}
	if n != 3 {
		t.Fatalf("usermod -p kam nicht genau dreimal (nur aus dem Schritt zugaenge) vor: %d", n)
	}
}

// Ein früherer, nicht fertiger Lauf hat die Gruppe und einen (veralteten)
// Abschnitt schon angelegt, neben einem Abschnitt, der nicht zu dieser
// Anbindung gehört: Der Schritt ersetzt nur seinen eigenen Abschnitt, legt
// die Mitgliedschaft nicht doppelt an und verdoppelt den Abschnitt nicht.
func TestCodesysBenutzerIdempotent(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.SchreibeDatei(codesysRtsCoreCfg, "[SysFile]\nFilePath=/home/codesys\n\n[CmpUserMgr]\nUserDBBackend=0x00000000\n")
	a.p.Setze("benutzer/admin.gruppen", "codesyscontroladmin")
	a.p.Setze("gruppen/codesyscontroladmin", "1")
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s", z, l.Stand().Schritt, l.Stand().Grund)
	}
	cfg := a.p.Datei(codesysRtsCoreCfg)
	if strings.Count(cfg, "[CmpUserMgr]") != 1 {
		t.Fatalf("Abschnitt [CmpUserMgr] doppelt oder fehlt: %q", cfg)
	}
	if !strings.Contains(cfg, "[SysFile]") || !strings.Contains(cfg, "FilePath=/home/codesys") {
		t.Fatalf("anderer Abschnitt verloren: %q", cfg)
	}
	if !strings.Contains(cfg, "UserDBBackend=0x0000007A") {
		t.Fatalf("veralteter Abschnitt nicht durch den richtigen ersetzt: %q", cfg)
	}
	if g := a.p.Lies("benutzer/admin.gruppen"); strings.Count(g, "codesyscontroladmin") != 1 {
		t.Fatalf("Gruppenliste von admin verdoppelt: %q", g)
	}
}

// Firmware mit der CODESYS-V3.5-Laufzeit (04.xx), aber älter als 04.08.09:
// Die PAM-Anbindung gibt es dort noch nicht - Handgriff statt eines Versuchs
// ins Ungewisse, am Gerät ist nichts geändert.
func TestCodesysBenutzerFirmwareZuAltFuerPam(t *testing.T) {
	t.Parallel()
	a := neu(t, func(a *aufbau) { a.freigabeFirmware = "04.07.51(29)" })
	a.p.SetzeFirmware("04.07.51(29)")
	s := a.halt(t, "codesys_benutzer", faelle.PFCCodesysPamAlt)
	if !strings.Contains(s.Grund, "04.07.51(29)") || !strings.Contains(s.Grund, "04.08.09") {
		t.Fatalf("Grund nennt nicht Firmware und Mindeststand: %s", s.Grund)
	}
	if !s.Loesung.ZurSeite {
		t.Fatal("nicht zur Seite")
	}
	if cfg := a.p.Datei(codesysRtsCoreCfg); cfg != "" {
		t.Fatalf("RtsCore.cfg wurde trotz zu alter Firmware angefasst: %q", cfg)
	}
	if g := a.p.Lies("benutzer/admin.gruppen"); g != "" {
		t.Fatalf("admin wurde trotz zu alter Firmware einer Gruppe zugeordnet: %q", g)
	}
}

// Firmware vor der Hauptlinie 04.xx (keine CODESYS-V3.5-Laufzeit): Der
// Schritt übergeht sich sichtbar wie grundprogramm, statt mit einem
// Handgriff anzuhalten - sonst bliebe jeder Lauf auf dieser Linie stehen.
func TestCodesysBenutzerUebersprungenOhneCodesysV35(t *testing.T) {
	t.Parallel()
	a := neu(t, mitFW22)
	a.f.EdgeIndustrie.GrundprogrammSha256 = ""
	a.p.SetzeFirmware("03.10.08(22)")
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s", z, l.Stand().Schritt, l.Stand().Grund)
	}
	g := wert(t, a.belege(t, l)["codesys_benutzer"], "codesys_benutzer")
	if !strings.Contains(g, "übersprungen") {
		t.Fatalf("Beleg nennt nicht übersprungen: %q", g)
	}
	if cfg := a.p.Datei(codesysRtsCoreCfg); cfg != "" {
		t.Fatalf("RtsCore.cfg wurde trotz übersprungenem Schritt angefasst: %q", cfg)
	}
}
