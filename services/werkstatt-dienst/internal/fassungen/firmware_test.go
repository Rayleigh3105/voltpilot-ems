package fassungen_test

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/attrappe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/fassungen"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/freigabe"
)

func wupAblegen(t *testing.T, name string, inhalt []byte) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, inhalt, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func firmwareDerFreigabe(datei string) freigabe.Firmware {
	return freigabe.Firmware{Fassung: attrappe.FirmwareSoll, Datei: datei, Sha256: strings.Repeat("0", 64), Quelle: "https://x/"}
}

// Das Update-Paket wird wie von WAGOupload gelesen: Steuerdatei und Bündel,
// Fassung gegen die Freigabe, das Bündel ausgepackt mit Prüfsumme und dem Ziel
// auf dem Gerät.
func TestFirmwarePaket(t *testing.T) {
	name, inhalt, buendel := attrappe.WupPFC200Mit(t, attrappe.FirmwareSoll, nil)
	p, err := fassungen.PruefeFirmware(wupAblegen(t, name, inhalt), firmwareDerFreigabe(name))
	if err != nil {
		t.Fatal(err)
	}
	s := sha256.Sum256(buendel)
	if p.Stand.String() != "4.8.9" || p.Index != "30" || p.Ziel != "/tmp/fwupdate/update_30_040809.raucb" ||
		p.BuendelSha256 != hex.EncodeToString(s[:]) || p.Groesse != int64(len(buendel)) {
		t.Fatalf("%+v", p)
	}
	r, err := p.Buendel()
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(r)
	if err := r.Close(); err != nil || string(b) != string(buendel) {
		t.Fatalf("Bündel gelesen: %q %v", b, err)
	}
	// Der Sprung des Testgeräts (FW22 -> FW30) liegt im Upgrade-Bereich 3.0.0-4.8.99.
	for _, ok := range []struct{ artikel, ist string }{
		{"750-8212", "03.10.08(22)"},
		{"750-8212", "04.02.13(24)"},
		{"750-8212/040-000", "03.10.08(22)"},
		{"750-8212", "04.08.09(30)"}, // gleicher Stand: kein Wechsel, kein Fehler
		{"750-8212", "04.09.01(31)"}, // hinunter aus 3.0.0-99.99.99
	} {
		if err := p.Erlaubt(ok.artikel, ok.ist); err != nil {
			t.Errorf("%s von %s: %v", ok.artikel, ok.ist, err)
		}
	}
	for _, nein := range []struct{ artikel, ist string }{
		{"750-8213", "03.10.08(22)"}, // nicht im Paket
		{"750-8212", "02.08.35(11)"}, // vor 3.0.0
		{"750-8212", "kaputt"},
	} {
		if err := p.Erlaubt(nein.artikel, nein.ist); err == nil {
			t.Errorf("%s von %s: angenommen", nein.artikel, nein.ist)
		}
	}
}

func TestBestellnummer(t *testing.T) {
	for ein, aus := range map[string]string{"750-8212": "0750-8212", "750-8212/040-000": "0750-8212/0040-0000", "750-8212/000-100": "0750-8212/0000-0100"} {
		if got := fassungen.Bestellnummer(ein); got != aus {
			t.Errorf("%s: %s, erwartet %s", ein, got, aus)
		}
	}
}

// Ein Paket, das nicht genau das der Freigabe ist oder mehr enthält, als WAGO
// hineinlegt, wird nicht ausgepackt.
func TestFirmwarePaketAbgelehnt(t *testing.T) {
	name, gut, _ := attrappe.WupPFC200Mit(t, attrappe.FirmwareSoll, nil)
	faelle := map[string]struct {
		f      freigabe.Firmware
		inhalt []byte
	}{
		"andere Fassung als die Freigabe": {freigabe.Firmware{Fassung: "04.08.14(30)", Datei: name}, gut},
		"andere Firmware-Nummer":          {freigabe.Firmware{Fassung: "04.08.09(31)", Datei: name}, gut},
		"kein ZIP":                        {firmwareDerFreigabe(name), []byte("kein zip")},
	}
	steuer := map[string]func(string) string{
		"Ziel außerhalb von /tmp/fwupdate": func(s string) string {
			return strings.Replace(s, `TargetPath="/tmp/fwupdate/`, `TargetPath="/etc/`, 1)
		},
		"anderes System":   func(s string) string { return strings.Replace(s, `System="PFC-Linux"`, `System="TP-Linux"`, 1) },
		"anderes Bündel":   func(s string) string { return strings.Replace(s, `Name="PFC-G2`, `Name="X-PFC-G2`, 1) },
		"Bereich unlesbar": func(s string) string { return strings.Replace(s, `"3.0.0-4.8.99"`, `"drei-vier"`, 1) },
	}
	for n, aendern := range steuer {
		_, inhalt, _ := attrappe.WupPFC200Mit(t, attrappe.FirmwareSoll, aendern)
		faelle[n] = struct {
			f      freigabe.Firmware
			inhalt []byte
		}{firmwareDerFreigabe(name), inhalt}
	}
	faelle["eine Datei mehr"] = struct {
		f      freigabe.Firmware
		inhalt []byte
	}{firmwareDerFreigabe(name), mitZusatz(t, gut, "../../etc/passwd")}
	for n, x := range faelle {
		t.Run(n, func(t *testing.T) {
			if _, err := fassungen.PruefeFirmware(wupAblegen(t, name, x.inhalt), x.f); err == nil {
				t.Fatal("angenommen")
			}
		})
	}
}

// mitZusatz legt eine weitere Datei in ein ZIP.
func mitZusatz(t *testing.T, zipInhalt []byte, name string) []byte {
	t.Helper()
	p := wupAblegen(t, "a.zip", zipInhalt)
	r, err := zip.OpenReader(p)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	out := filepath.Join(t.TempDir(), "b.zip")
	f, _ := os.Create(out)
	w := zip.NewWriter(f)
	for _, e := range r.File {
		if err := w.Copy(e); err != nil {
			t.Fatal(err)
		}
	}
	x, _ := w.Create(name)
	_, _ = x.Write([]byte("root::0:0"))
	_ = w.Close()
	_ = f.Close()
	b, _ := os.ReadFile(out)
	return b
}

// Die Steuerdatei des echten Pakets (FW30, 04.08.09, PFC-G2-Linux_update_V040809_30_rb45af5c7a3.wup,
// SHA-256 0f95225a53c2d19df7588cc043f004f0ae5d4ac036d24a5b3596d414781161f9, unverändert aus dem
// ZIP genommen): Der Leser versteht sie, und sie erlaubt dem Testgerät (750-8212, 03.10.08(22))
// den Sprung auf FW30 in einem Schritt.
func TestFirmwarePaketWieAusgeliefert(t *testing.T) {
	steuer, err := os.ReadFile("testdata/package-info-fw30-040809.xml")
	if err != nil {
		t.Fatal(err)
	}
	const name = "PFC-G2-Linux_update_V040809_30_rb45af5c7a3"
	p := filepath.Join(t.TempDir(), name+".wup")
	f, _ := os.Create(p)
	w := zip.NewWriter(f)
	for n, inhalt := range map[string][]byte{"package-info.xml": steuer, name + ".raucb": []byte("Buendel")} {
		x, _ := w.Create(n)
		_, _ = x.Write(inhalt)
	}
	_ = w.Close()
	_ = f.Close()
	pk, err := fassungen.PruefeFirmware(p, freigabe.Firmware{Fassung: "04.08.09(30)", Datei: name + ".wup"})
	if err != nil {
		t.Fatal(err)
	}
	if pk.Ziel != "/tmp/fwupdate/update_30_040809.raucb" {
		t.Fatalf("Ziel %q", pk.Ziel)
	}
	if err := pk.Erlaubt("750-8212", "03.10.08(22)"); err != nil {
		t.Fatalf("03.10.08(22) -> 04.08.09(30): %v", err)
	}
	if err := pk.Erlaubt("750-8213", "02.07.07(10)"); err == nil {
		t.Fatal("vor 3.0.0 angenommen")
	}
}
