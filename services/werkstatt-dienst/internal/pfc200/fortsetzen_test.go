package pfc200_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
)

func ecdsaSigner(t *testing.T) ssh.Signer {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// Ein Lauf brach nach dem Schritt zugaenge ab: Das Gerät trägt nun eigene
// Passwörter UND den Lauf-Schlüssel dieses Laufs in /root/.ssh/authorized_keys.
// „Nochmal versuchen" (oder Abziehen) beginnt einen neuen Lauf; der Dienst gibt
// ihm den Lauf-Schlüssel des alten mit. Dann kommt der neue Lauf ohne
// Werksreset hinein (der Schlüssel passt), erkennt das Gerät als eigenes halb
// fertiges, räumt auf und richtet fertig ein (Punkt 2).
// Ohne diesen Zugang verlangte der Dienst einen Werksreset (Captain 03.12.2026,
// Lauf 2026-12-03-140827-5e5e).
func TestFortsetzenMitLaufSchluesselOhneWerksreset(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.k.Spuren = a.ablage
	ptl := &falschesPortal{} // nicht abgenommen, nicht gekoppelt
	a.k.Portal = ptl
	probe := &falscheProbe{p: a.p}
	a.k.Probe = probe
	a.p.Anmelden = func(c, w, host string) (string, int) {
		probe.host = host
		return strings.ReplaceAll(antwortEinloesung, "\n", ""), 0
	}

	// Der Lauf-Schlüssel des abgebrochenen Laufs - vom Dienst mitgegeben und
	// noch in authorized_keys des Geräts.
	vor := ecdsaSigner(t)
	a.vorschluessel = vor
	vorZeile := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(vor.PublicKey()))) + " voltpilot-werkstatt-lauf-2026-12-03-135907-0293"

	// Gerät NICHT im Werkszustand: eigene Passwörter (Werkspasswort weist ab),
	// Lauf- und Notfall-Schlüssel in authorized_keys, Edge + Referenz liegen da.
	for _, u := range []string{"root", "admin", "user"} {
		a.p.Setze("benutzer/"+u+".hash", "$6$fremd$"+strings.Repeat("a", 86))
	}
	a.p.SchreibeDatei("/root/.ssh/authorized_keys", a.k.Notfall+"\n"+vorZeile+"\n")
	a.p.SchreibeDatei("/etc/init.d/vp-edge-industrie", "#!/bin/sh\n")
	a.p.SchreibeDatei("/etc/init.d/vp-wartung", "#!/bin/sh\n")
	a.p.SchreibeDatei("/home/voltpilot/daten/ref", "edge-k7m2xq3\n")
	// Ein Lauf vor dem 06.12.2026 schaltete in zugaenge die Anmeldung mit
	// Passwort aus; der fortgesetzte Lauf schaltet sie wieder ein.
	a.p.Setze("ssh/password-request-state", "disabled")
	halberLaufSeedPFC(t, a.ablage, "2026-12-03-135907-0293", "edge-k7m2xq3", a.p.Host())

	l, z := a.fahre(t, pfc200.AbWerk)
	if z != lauf.Fertig {
		t.Fatalf("Zustand %s im Schritt %s: %s\n%s", z, l.Stand().Schritt, l.Stand().Grund, a.log.String())
	}
	b := a.belege(t, l)
	if f, _ := b["erkennen"].Wert("fortsetzung"); !strings.Contains(f, "ohne Werksreset") || !strings.Contains(f, "2026-12-03-135907-0293") {
		t.Fatalf("erkennen hat nicht ohne Werksreset fortgesetzt: %v", b["erkennen"])
	}
	// Kein Werksreset-Handgriff unterwegs.
	if strings.Contains(a.log.String(), "Werksreset") {
		t.Fatalf("es wurde doch ein Werksreset verlangt:\n%s", a.log.String())
	}
	if l.Stand().Box != "edge-k7m2xq3" {
		t.Fatalf("Stand nennt die Box nicht: %+v", l.Stand())
	}
	if s := a.p.Lies("ssh/password-request-state"); s != "enabled" {
		t.Errorf("Anmeldung mit Passwort am Ende %q, Soll enabled", s)
	}
	if w, _ := b["zugaenge"].Wert("passwort_anmeldung"); !strings.HasPrefix(w, "wieder an, war disabled") {
		t.Errorf("Beleg passwort_anmeldung %q", w)
	}
	klar := a.entschluessle(t, wert(t, b["zugaenge"], "passwort_age"))
	for _, z := range strings.Split(strings.TrimSpace(klar), "\n") {
		u, pw, _ := strings.Cut(z, ": ")
		if !a.p.NimmtAnMitPasswortAnmeldung(u, pw) {
			t.Errorf("SSH nimmt %s mit dem neuen Passwort nicht an", u)
		}
	}
}

// Ohne mitgegebenen Lauf-Schlüssel (der Dienst hatte keinen) bleibt es beim
// alten Verhalten: Ein Gerät mit eigenen Passwörtern, zu dem der Dienst keinen
// Zugang mehr hat, kommt nicht ohne Weiteres hinein - der Lauf fortsetzt NICHT
// heimlich. (Hier: fremdes Passwort, kein Schlüssel, keine Spur → zur Seite.)
func TestOhneLaufSchluesselKeinHeimlichesFortsetzen(t *testing.T) {
	t.Parallel()
	a := neu(t)
	a.k.Spuren = a.ablage
	a.k.Portal = &falschesPortal{}
	for _, u := range []string{"root", "admin", "user"} {
		a.p.Setze("benutzer/"+u+".hash", "$6$fremd$"+strings.Repeat("a", 86))
	}
	// kein vorschluessel, kein Schlüssel in authorized_keys: Werkspasswort weist
	// ab, der Lauf kommt nicht hinein.
	a.halt(t, "erkennen", faelle.PasswortFremd)
	// Nichts geändert und NICHT heimlich fortgesetzt.
	if z := a.p.Lies("aufrufe"); z != "" {
		t.Fatalf("das Gerät wurde geändert:\n%s", z)
	}
}
