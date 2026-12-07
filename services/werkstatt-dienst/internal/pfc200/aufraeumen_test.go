package pfc200_test

import (
	"strings"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/attrappe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/portal"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/protokoll"
)

// halberLaufSeedPFC schreibt ins Protokoll einen Lauf dieser Werkstatt, der dem
// Gerät die Referenz ref gab und vor der Übergabe anhielt (wie Lauf
// 2026-12-03-135907-0293 am Werk): zugaenge gesetzt (Passwort dieser Werkstatt),
// programm belegt (Referenz), erkennen belegt (Host-Schlüssel), angehalten.
func halberLaufSeedPFC(t *testing.T, ablage *protokoll.Ablage, kennung, ref, host string) {
	t.Helper()
	for _, e := range []protokoll.Eintrag{
		{Lauf: kennung, Art: protokoll.LaufBegonnen, Angaben: map[string]string{"freigabe": "2026-11-pfc200-1", "box_art": "pfc200", "mac": attrappe.PFCMacX2}},
		{Lauf: kennung, Art: protokoll.SchrittBelegt, Schritt: "erkennen", Beleg: protokoll.Beleg{}.Mit("host_schluessel", "ssh-rsa "+host)},
		{Lauf: kennung, Art: protokoll.SchrittBelegt, Schritt: "zugaenge", Beleg: protokoll.Beleg{}.Mit("passwort_age", "age-verschluesselt")},
		{Lauf: kennung, Art: protokoll.SchrittBelegt, Schritt: "programm", Beleg: protokoll.Beleg{}.Mit("referenz", ref+" (Prüfzeichen gültig)")},
		{Lauf: kennung, Art: protokoll.LaufBeendet, Schritt: "netze", Zustand: "angehalten"},
	} {
		if err := ablage.Schreibe(e); err != nil {
			t.Fatal(err)
		}
	}
}

// checkSystemWago steht für /etc/check-system/configuration der Firmware
// (gekürzt): Das Aufräumen nimmt nur die Zeilen von vp-wurzel heraus.
const checkSystemWago = "#!/bin/bash\n# Configuration file for system analysis script \"check_system.sh\".\nSYSTEMCHECKS=\"enable\"\ndeclare -a CUSTOM_TEST\n\nCUSTOM_TEST[1]=/etc/check-system/custom_test_example.sh\n#CUSTOM_TEST[2]=/etc/check-system/custom_test_example.sh\n"

// Ein PFC200 im Werkszustand (Werkspasswort gilt), auf dem aber noch Edge
// Industrie und der Tunnel eines NICHT fertigen Laufs DIESER Werkstatt liegen
// (ein Werksreset der Steuerung ließ sie stehen), wird über die Referenz als
// eigenes, halb fertiges Gerät erkannt, vor dem Einspielen aufgeräumt und
// fertig eingerichtet - ohne dass jemand ihn noch einmal zurücksetzen muss.
// Vor dem Fix hielt erkennen hier als pfc_schon_eingerichtet an (Captain
// 03.12.2026: edge-awkky2d landete als Sackgasse auf der Werkbank).
func TestEigenesHalbFertigesGeraetWirdAufgeraeumtUndEingerichtet(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.k.Spuren = a.ablage
	ptl := &falschesPortal{} // stand leer: nicht abgenommen, nicht gekoppelt
	a.k.Portal = ptl
	probe := &falscheProbe{p: a.p}
	a.k.Probe = probe
	a.p.Anmelden = func(c, w, host string) (string, int) {
		probe.host = host
		return strings.ReplaceAll(antwortEinloesung, "\n", ""), 0
	}
	// Reste eines Laufs dieser Werkstatt, wie am echten Gerät nach dem
	// Controller-Reset vorgefunden (Firstmate-Befund 03.12.2026): Dienst-Skripte
	// und Start-Links von edge-industrie, vermarkter UND wartung, /home/voltpilot
	// komplett (daten/ref, device.key, konfig, wartung/wg.key), und der
	// authorized_keys überlebte den Reset mit dem Notfall- und dem Lauf-Schlüssel
	// des abgebrochenen Laufs.
	a.p.SchreibeDatei("/etc/init.d/vp-edge-industrie", "#!/bin/sh\n")
	a.p.SchreibeDatei("/etc/init.d/vp-vermarkter", "#!/bin/sh\n")
	a.p.SchreibeDatei("/etc/init.d/vp-wartung", "#!/bin/sh\n")
	a.p.SchreibeDatei("/etc/rc.d/S99_vp-edge-industrie", "../init.d/vp-edge-industrie\n")
	a.p.SchreibeDatei("/etc/rc.d/S99_vp-vermarkter", "../init.d/vp-vermarkter\n")
	a.p.SchreibeDatei("/etc/rc.d/S99_vp-wartung", "../init.d/vp-wartung\n")
	a.p.SchreibeDatei("/home/voltpilot/daten/ref", "edge-k7m2xq3\n")
	a.p.SchreibeDatei("/home/voltpilot/daten/identity/device.key", "alt\n")
	a.p.SchreibeDatei("/home/voltpilot/wartung/wg.key", "alt\n")
	a.p.SchreibeDatei("/home/voltpilot/libexec/boot.sh", "#!/bin/sh\n")
	a.p.SchreibeDatei("/root/.ssh/authorized_keys",
		a.k.Notfall+"\necdsa-sha2-nistp256 AAAAaltlauf voltpilot-werkstatt-lauf-2026-12-03-135907-0293\n")
	// vp-wurzel (edge-industrie/install.sh): Skript, Start-Link, Abbild und
	// seine zwei Zeilen in der Datei des Check-System der Firmware.
	a.p.SchreibeDatei("/etc/init.d/vp-wurzel", "#!/bin/sh\n")
	a.p.SchreibeDatei("/etc/rc.d/S99_vp-wurzel", "../init.d/vp-wurzel\n")
	a.p.SchreibeDatei("/home/voltpilot/wurzel/init.d/vp-edge-industrie", "#!/bin/sh\n")
	a.p.SchreibeDatei("/etc/check-system/configuration", checkSystemWago+
		"# VoltPilot: Start-Link von vp-wurzel, so traegt die Firmware ihn ueber ein Update; als Pruefung ohne Wirkung # vp-wurzel\n"+
		"CUSTOM_TEST[99]=/etc/rc.d/S99_vp-wurzel # vp-wurzel\n")
	halberLaufSeedPFC(t, a.ablage, "2026-12-03-135907-0293", "edge-k7m2xq3", a.p.Host())

	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s\n%s", z, l.Stand().Schritt, l.Stand().Grund, a.log.String())
	}
	b := a.belege(t, l)
	if e, _ := b["erkennen"].Wert("aufraeumen"); !strings.Contains(e, "2026-12-03-135907-0293") || !strings.Contains(e, "edge-k7m2xq3") {
		t.Fatalf("erkennen hat das Gerät nicht als eigenes halb fertiges erkannt: %v", b["erkennen"])
	}
	if e, _ := b["programm"].Wert("aufgeraeumt"); !strings.Contains(e, "entfernt") {
		t.Fatalf("der Schritt programm hat nicht aufgeräumt: %v", b["programm"])
	}
	// Der überlebende Lauf-Schlüssel des alten Laufs darf am Ende nicht mehr
	// stehen (zugaenge/notfall ersetzen authorized_keys komplett).
	if ak := a.p.Datei("/root/.ssh/authorized_keys"); strings.Contains(ak, "2026-12-03-135907-0293") {
		t.Fatalf("der alte Lauf-Schlüssel steht noch in authorized_keys:\n%s", ak)
	}
	// vp-wurzel ist weg, die Datei des Check-System wieder die der Firmware.
	if a.p.Datei("/etc/init.d/vp-wurzel") != "" || a.p.Datei("/etc/rc.d/S99_vp-wurzel") != "" || a.p.Datei("/home/voltpilot/wurzel/init.d/vp-edge-industrie") != "" {
		t.Fatal("vp-wurzel liegt nach dem Aufräumen noch auf dem Gerät")
	}
	if k := a.p.Datei("/etc/check-system/configuration"); k != checkSystemWago {
		t.Fatalf("die Datei des Check-System ist nach dem Aufräumen nicht die der Firmware:\n%s", k)
	}
	// Nach dem Lauf ist genau die neu eingespielte Fassung da (frische Referenz).
	if l.Stand().Box != "edge-k7m2xq3" {
		t.Fatalf("Stand nennt die Box nicht: %+v", l.Stand())
	}
}

// Ein PFC200 mit Edge Industrie, dessen Referenz KEIN Lauf dieser Werkstatt
// vergeben hat, bleibt pfc_schon_eingerichtet und zur Seite - der Dienst räumt
// nur nachweislich Eigenes weg.
func TestFremdesEingerichtetesGeraetBleibtZurSeite(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.k.Spuren = a.ablage
	a.k.Portal = &falschesPortal{}
	a.p.SchreibeDatei("/etc/init.d/vp-edge-industrie", "#!/bin/sh\n")
	a.p.SchreibeDatei("/home/voltpilot/daten/ref", "edge-fremd00\n") // in keinem Protokoll
	s := a.halt(t, "erkennen", faelle.PFCSchonEingerichtet)
	if !s.Loesung.ZurSeite {
		t.Fatal("ein fremdes eingerichtetes Gerät muss zur Seite")
	}
	a.unveraendert(t)
}

// Ein eigenes halb fertiges Gerät, dessen Referenz im Portal aber abgenommen
// ist, wird NICHT aufgeräumt: Die Sicherheitslinie hält ein abgenommenes oder
// gekoppeltes Gerät zurück.
func TestEigenesAberAbgenommenesGeraetBleibtZurSeite(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.k.Spuren = a.ablage
	a.k.Portal = &falschesPortal{stand: portal.BoxStand{EdgeRef: "edge-k7m2xq3", Abgenommen: true}}
	a.p.SchreibeDatei("/etc/init.d/vp-edge-industrie", "#!/bin/sh\n")
	a.p.SchreibeDatei("/home/voltpilot/daten/ref", "edge-k7m2xq3\n")
	halberLaufSeedPFC(t, a.ablage, "2026-12-03-135907-0293", "edge-k7m2xq3", a.p.Host())
	s := a.halt(t, "erkennen", faelle.PFCSchonEingerichtet)
	if !strings.Contains(s.Grund, "abgenommen") || !s.Loesung.ZurSeite {
		t.Fatalf("ein abgenommenes Gerät muss zur Seite bleiben: %q", s.Grund)
	}
	a.unveraendert(t)
}
