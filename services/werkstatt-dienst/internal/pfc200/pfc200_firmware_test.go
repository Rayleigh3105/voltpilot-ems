package pfc200_test

import (
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/attrappe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
)

// Die Firmware des Testgeräts der Werkstatt am 04.12.2026 (750-8212).
const fw22 = "03.10.08(22)"

func firmwareAufGeraet(a *aufbau) string {
	return strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(a.p.Datei("/etc/REVISIONS")), "FIRMWARE="))
}

// index gibt die Stelle der ersten Zeile der Aufrufe zurück, die das Stück
// enthält; -1 ohne.
func index(aufrufe []string, stueck string) int {
	for i, z := range aufrufe {
		if strings.Contains(z, stueck) {
			return i
		}
	}
	return -1
}

func zaehle(aufrufe []string, stueck string) int {
	n := 0
	for _, z := range aufrufe {
		if strings.Contains(z, stueck) {
			n++
		}
	}
	return n
}

// Ein PFC200 mit FW22 (das Testgerät) kommt im Lauf auf die Firmware der
// Freigabe, bevor etwas von VoltPilot auf ihn kommt: Adresse über die
// Neustarts halten, activate, Bündel mit Prüfsumme, start, dasselbe Gerät
// wiedererkennen, finish, CODESYS 3 statt des mitgebrachten CODESYS 2, Netz
// wie nach dem Handgriff. Danach läuft der Lauf bis zur Übergabe.
func TestFirmwareVonFW22AufDieDerFreigabe(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.SetzeFirmware(fw22)
	a.p.SchreibeDatei("/etc/specific/rtsversion", "2\n") // FW22 ab Werk: CODESYS 2
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s\n%s", z, l.Stand().Schritt, l.Stand().Grund, a.log.String())
	}
	b := a.belege(t, l)["firmware"]
	if v := wert(t, b, "firmware_vorher"); v != fw22 {
		t.Errorf("firmware_vorher %q", v)
	}
	if v := wert(t, b, "firmware"); !strings.HasPrefix(v, fw22+" -> "+attrappe.FirmwareSoll+", bestätigt") {
		t.Errorf("firmware %q", v)
	}
	if v := wert(t, b, "erlaubt"); !strings.Contains(v, "0750-8212 von "+fw22+" in einem Schritt") {
		t.Errorf("erlaubt %q", v)
	}
	if v := wert(t, b, "wiedererkannt"); !strings.Contains(v, attrappe.PFCMacWerk) || !strings.Contains(v, a.p.Host()) {
		t.Errorf("wiedererkannt %q", v)
	}
	if v := wert(t, b, "laufzeit"); !strings.Contains(v, "CODESYS 2") || !strings.Contains(v, "CODESYS 3") {
		t.Errorf("laufzeit %q", v)
	}
	if v := wert(t, b, "netz"); !strings.Contains(v, "zurück auf DHCP") {
		t.Errorf("netz %q", v)
	}
	paket := wert(t, b, "paket")
	if geraet := wert(t, b, "sha256_geraet"); !strings.Contains(paket, "sha256 "+geraet) {
		t.Errorf("Prüfsumme auf dem Gerät %s, Paket %s", geraet, paket)
	}
	if fw := firmwareAufGeraet(a); fw != attrappe.FirmwareSoll {
		t.Fatalf("Firmware auf dem Gerät %q", fw)
	}
	if s := a.p.Lies("fwupdate/status"); s != "finished" {
		t.Fatalf("fwupdate %q", s)
	}
	if lz := strings.TrimSpace(a.p.Datei("/etc/specific/rtsversion")); lz != "1" {
		t.Fatalf("Laufzeit %q", lz)
	}
	// Die Reihenfolge am Gerät: Adresse dauerhaft, activate, start, finish,
	// Laufzeit, Adresse zurück - alles vor den Zugängen und vor Edge Industrie.
	au := a.p.Aufrufe()
	reihe := []string{`"br0":{"source":"static","ipaddr":"192.168.1.17"`, "fwupdate activate", "fwupdate start --path", "fwupdate finish",
		"config_runtime runtime-version=1", `"br0":{"source":"dhcp"`, "usermod user=root"}
	vorher := -1
	for _, s := range reihe {
		i := index(au, s)
		if i <= vorher {
			t.Fatalf("%q an Stelle %d, nach Stelle %d erwartet:\n%s", s, i, vorher, strings.Join(au, "\n"))
		}
		vorher = i
	}
	if n := zaehle(au, "fwupdate start"); n != 1 {
		t.Fatalf("%d Mal fwupdate start", n)
	}
	// Edge Industrie liegt auf dem Gerät: eingespielt NACH dem Update, das
	// /etc neu bringt.
	if a.p.Datei("/etc/init.d/vp-edge-industrie") == "" {
		t.Fatal("Edge Industrie fehlt nach dem Lauf")
	}
}

// Hat das Gerät schon die Firmware der Freigabe, ändert der Schritt nichts.
func TestFirmwareSchonWieDieFreigabe(t *testing.T) {
	t.Parallel()
	a := neu(t)
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s", z, l.Stand().Schritt, l.Stand().Grund)
	}
	b := a.belege(t, l)["firmware"]
	if v := wert(t, b, "firmware"); v != attrappe.FirmwareSoll+" wie die Freigabe: nichts aufgespielt" {
		t.Fatalf("firmware %q", v)
	}
	if n := zaehle(a.p.Aufrufe(), "fwupdate"); n != 0 {
		t.Fatalf("fwupdate %d Mal aufgerufen", n)
	}
}

// Erlaubt die Steuerdatei des Pakets den Sprung nicht (wie WAGOupload es
// prüft), bleibt das Gerät unverändert und kommt zur Seite.
func TestFirmwarePaketErlaubtDenSprungNicht(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.SetzeFirmware("02.08.35(11)") // vor 3.0.0
	s := a.halt(t, "firmware", faelle.PFCFirmwareAbgelehnt)
	if !s.Loesung.ZurSeite || !strings.Contains(s.Grund, "Am Gerät ist nichts geändert") || !strings.Contains(s.Grund, "3.0.0-4.8.99") {
		t.Fatalf("Grund %q, Lösung %+v", s.Grund, s.Loesung)
	}
	a.unveraendert(t)
}

// Nimmt das Gerät das Bündel nicht an, kommt es mit der alten Firmware zurück:
// zur Seite, mit dem Grund des Geräts.
func TestFirmwareGeraetNimmtDasBuendelNichtAn(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.SetzeFirmware(fw22)
	a.p.Setze("fwupdate/scheitert", "1")
	s := a.halt(t, "firmware", faelle.PFCFirmwareAbgelehnt)
	if !strings.Contains(s.Grund, "Hook slot-install exited with error") || !strings.Contains(s.Grund, fw22) {
		t.Fatalf("Grund %q", s.Grund)
	}
	if fw := firmwareAufGeraet(a); fw != fw22 {
		t.Fatalf("Firmware %q", fw)
	}
}

// Bleibt der Lauf mitten im Update stehen (hier: seine Frist ist um, bevor
// das Gerät wieder antwortet), hält er mit einem Fall an, den „Nochmal
// versuchen“ fortsetzt. Das Gerät antwortet danach selbst wieder unter der
// festen Adresse, mit dem neuen System unbestätigt; der nächste Lauf
// bestätigt es und macht weiter, ohne noch einmal aufzuspielen.
func TestFirmwareUnterbrochenNaechsterLaufBestaetigt(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.SetzeFirmware(fw22)
	// Das Gerät bleibt 10 s weg, die Frist des Dienstes ist 300 ms: Der Lauf hält
	// sicher an, bevor das Gerät wieder antwortet (auch unter -race, wo eine
	// Abfrage der Brücke Sekunden dauern kann).
	a.p.SetzeNeustartdauer(5 * time.Second)
	a.k.Zeiten.Firmware = 300 * time.Millisecond
	s := a.halt(t, "firmware", faelle.PFCFirmwareUnterbrochen)
	if s.Loesung.Selbst || s.Loesung.ZurSeite || !faelle.Nochmal(s.Fall) || !strings.Contains(s.Handgriff, "SYS stetig grün") {
		t.Fatalf("Handgriff %q, Lösung %+v", s.Handgriff, s.Loesung)
	}
	ende := time.Now().Add(30 * time.Second)
	for a.p.Lies("fwupdate/status") != "unconfirmed" {
		if time.Now().After(ende) {
			t.Fatalf("das Gerät steht nicht unbestätigt da: %q", a.p.Lies("fwupdate/status"))
		}
		time.Sleep(20 * time.Millisecond)
	}
	// „Nochmal versuchen“: ein neuer Lauf.
	a.p.SetzeNeustartdauer(150 * time.Millisecond)
	a.k.Zeiten.Firmware = 2 * time.Minute
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s\n%s", z, l.Stand().Schritt, l.Stand().Grund, a.log.String())
	}
	b := a.belege(t, l)["firmware"]
	if v := wert(t, b, "fortsetzung"); !strings.Contains(v, "dieser Lauf bestätigt es") {
		t.Fatalf("fortsetzung %q", v)
	}
	if n := zaehle(a.p.Aufrufe(), "fwupdate start"); n != 1 {
		t.Fatalf("%d Mal fwupdate start:\n%s", n, strings.Join(a.p.Aufrufe(), "\n"))
	}
	if fw := firmwareAufGeraet(a); fw != attrappe.FirmwareSoll || a.p.Lies("fwupdate/status") != "finished" {
		t.Fatalf("Firmware %q, fwupdate %q", fw, a.p.Lies("fwupdate/status"))
	}
}

// Kommt das neue System ohne die dauerhafte Adresse hoch, findet der Dienst es
// nicht; ohne finish kehrt das Gerät selbst zur alten Firmware zurück und
// antwortet wieder unter der festen Adresse. Der Lauf hält mit
// pfc_firmware_unterbrochen an; der nächste versucht es neu.
func TestFirmwareNeuesSystemOhneAdresseKehrtSelbstZurueck(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.p.SetzeFirmware(fw22)
	a.p.Setze("fwupdate/ohne-adresse", "1")
	// Die Frist des Dienstes (500 ms) endet sicher vor der Rückkehr des Geräts
	// (15 s ohne finish), auch unter -race, wo eine Abfrage der Brücke Sekunden
	// dauern kann. Sähe der Dienst das zurückgekehrte Gerät noch im Schritt,
	// hieße der Fall pfc_firmware_abgelehnt (das Gerät meldet error).
	a.p.SetzeFirmwareBestaetigen(15 * time.Second)
	a.k.Zeiten.Firmware = 500 * time.Millisecond
	a.halt(t, "firmware", faelle.PFCFirmwareUnterbrochen)
	ende := time.Now().Add(time.Minute)
	for a.p.Lies("fwupdate/status") != "error" || len(a.p.Antworten()) == 0 {
		if time.Now().After(ende) {
			t.Fatalf("das Gerät kehrt nicht zurück: %q, Antworten %v", a.p.Lies("fwupdate/status"), a.p.Antworten())
		}
		time.Sleep(20 * time.Millisecond)
	}
	if fw := firmwareAufGeraet(a); fw != fw22 {
		t.Fatalf("Firmware nach der Rückkehr %q", fw)
	}
	// Der nächste Lauf: diesmal behält das neue System die Adresse.
	a.p.Entferne("fwupdate/ohne-adresse")
	a.p.SetzeFirmwareBestaetigen(10 * time.Minute)
	a.k.Zeiten.Firmware = 2 * time.Minute
	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s\n%s", z, l.Stand().Schritt, l.Stand().Grund, a.log.String())
	}
	if fw := firmwareAufGeraet(a); fw != attrappe.FirmwareSoll {
		t.Fatalf("Firmware %q", fw)
	}
}

// Ein eigenes, halb fertiges Gerät, das der Lauf mit dem Schlüssel eines
// früheren Laufs fortsetzt, bekommt keine Firmware: Das Update nähme den
// Schlüssel mit, und die Passwörter kennt der Dienst nicht. Werksreset statt
// Aussperren, und am Gerät läuft kein Update.
func TestFirmwareNieBeimFortsetzenOhneWerksreset(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.k.Spuren = a.ablage
	a.k.Portal = &falschesPortal{}
	a.p.SetzeFirmware(fw22)
	vor := ecdsaSigner(t)
	a.vorschluessel = vor
	for _, u := range []string{"root", "admin", "user"} {
		a.p.Setze("benutzer/"+u+".hash", "$6$fremd$"+strings.Repeat("a", 86))
	}
	a.p.SchreibeDatei("/root/.ssh/authorized_keys", a.k.Notfall+"\n"+strings.TrimSpace(string(ssh.MarshalAuthorizedKey(vor.PublicKey())))+" voltpilot-werkstatt-lauf-2026-12-03-135907-0293\n")
	a.p.SchreibeDatei("/etc/init.d/vp-edge-industrie", "#!/bin/sh\n")
	a.p.SchreibeDatei("/home/voltpilot/daten/ref", "edge-k7m2xq3\n")
	halberLaufSeedPFC(t, a.ablage, "2026-12-03-135907-0293", "edge-k7m2xq3", a.p.Host())
	s := a.halt(t, "firmware", faelle.PFCPasswort)
	if !strings.HasPrefix(s.Handgriff, "Werksreset:") || !strings.Contains(s.Grund, fw22) {
		t.Fatalf("Handgriff %q, Grund %q", s.Handgriff, s.Grund)
	}
	if n := zaehle(a.p.Aufrufe(), "fwupdate"); n != 0 {
		t.Fatalf("fwupdate %d Mal aufgerufen", n)
	}
}
