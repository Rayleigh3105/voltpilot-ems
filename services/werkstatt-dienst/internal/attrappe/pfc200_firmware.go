package attrappe

import (
	"archive/zip"
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// FirmwareSoll ist die Firmware, die die Freigabe der Tests nennt: FW30, wie
// die Gerätebeschreibung 6.4.5.11 des Basisprojekts sie verlangt.
const FirmwareSoll = "04.08.09(30)"

var wupFassung = regexp.MustCompile(`^([0-9]{2})\.([0-9]{2})\.([0-9]{2})\(([0-9]{2})\)$`)

// wupSteuer ist die Steuerdatei package-info.xml eines Update-Pakets, gebaut
// wie die der ausgelieferten Datei PFC-G2-Linux_update_V040809_30_rb45af5c7a3.wup
// (FW30; das Erzeugerskript ist ptxproj/scripts/wago/create_wup_controlfile.sh
// im SDK WAGO/pfc-firmware-sdk-G2): Bestellnummern gekürzt auf eine Auswahl,
// Bereiche und Ziel nach derselben Regel.
const wupSteuer = `<?xml version="1.0" encoding="utf-8"?>
<!-- Caution! Elements and attributes in this file are case sensitive! -->
<FirmwareUpdateFile StructureVersion="1.0" Revision="1" System="PFC-Linux">
  <FirmwareDescription Revision="%[1]s" ReleaseIndex="%[2]s">
    <AssociatedFiles>
      <File RefID="RAUC-File" Type="rauc" Name="%[3]s" TargetPath="/tmp/fwupdate/update_%[2]s_%[4]s.raucb"/>
    </AssociatedFiles>
  </FirmwareDescription>
  <ArticleList>
    <Article OrderNo="0750-8110" GroupRef="PFC-Common"/>
    <Article OrderNo="0750-8210" GroupRef="PFC-Common"/>
    <Article OrderNo="0750-8212" GroupRef="PFC-Common"/>
    <Article OrderNo="0750-8212/0040-0000" GroupRef="PFC-Common"/>
  </ArticleList>
  <GroupList>
    <Group RefID="PFC-Common">
      <Upgrade>
        <VersionList>
          <VersionRange SoftwareRevision="3.0.0-%[5]s.99"/>
        </VersionList>
      </Upgrade>
      <Downgrade>
        <VersionList>
          <VersionRange SoftwareRevision="3.0.0-99.99.99"/>
        </VersionList>
      </Downgrade>
    </Group>
  </GroupList>
</FirmwareUpdateFile>
`

// WupPFC200 baut ein Update-Paket der WAGO-Firmware wie das echte (.wup: ZIP
// aus package-info.xml und dem RAUC-Bündel) für eine Fassung in der Form des
// Geräts ("04.08.09(30)"), mit einem kleinen Bündel der Attrappe. Gibt den
// Dateinamen (wie WAGO ihn vergibt) und den Inhalt zurück.
func WupPFC200(t testing.TB, fassung string) (datei string, inhalt []byte) {
	t.Helper()
	datei, inhalt, _ = WupPFC200Mit(t, fassung, nil)
	return datei, inhalt
}

// WupPFC200Mit ist WupPFC200 mit einer Änderung an der Steuerdatei (nil: keine)
// und gibt zusätzlich den Inhalt des Bündels zurück.
func WupPFC200Mit(t testing.TB, fassung string, steuer func(string) string) (datei string, inhalt, buendel []byte) {
	t.Helper()
	m := wupFassung.FindStringSubmatch(fassung)
	if m == nil {
		t.Fatalf("Fassung %q: Form 04.08.09(30)", fassung)
	}
	lang := m[1] + m[2] + m[3]
	name := "PFC-G2-Linux_update_V" + lang + "_" + m[4] + "_r0attrappe"
	n := func(s string) string { x, _ := strconv.Atoi(s); return strconv.Itoa(x) }
	revision := n(m[1]) + "." + n(m[2]) + "." + n(m[3])
	x := fmt.Sprintf(wupSteuer, revision, m[4], name+".raucb", lang, n(m[1])+"."+n(m[2]))
	if steuer != nil {
		x = steuer(x)
	}
	buendel = []byte("RAUC-Buendel der Attrappe fuer " + fassung)
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, d := range []struct {
		name   string
		inhalt []byte
	}{{"package-info.xml", []byte(x)}, {name + ".raucb", buendel}} {
		w, err := zw.Create(d.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(d.inhalt); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return name + ".wup", buf.Bytes(), buendel
}

// buendelVorsatz steht vor der Fassung im Bündel der Attrappe (WupPFC200Mit).
const buendelVorsatz = "RAUC-Buendel der Attrappe fuer "

// Was ein Test am Firmware-Update der Attrappe einstellen kann (Setze):
//
//	fwupdate/scheitert      das Gerät nimmt das Bündel nicht an: Zustand error, alte Firmware
//	fwupdate/ohne-adresse   das neue System kommt ohne die dauerhafte Adresse hoch
//	                        (nur DHCP: an der Werkbank keine Adresse), bis es zurückkehrt
//	fwupdate/haengt         das Gerät bleibt nach dem Start weg

// SetzeNeustartdauer und SetzeFirmwareBestaetigen stellen die Zeiten des
// Geräts um, während die Attrappe läuft (ihr Wächter liest sie nebenher).
func (p *PFC200) SetzeNeustartdauer(d time.Duration) {
	p.mu.Lock()
	p.Neustartdauer = d
	p.mu.Unlock()
}

func (p *PFC200) SetzeFirmwareBestaetigen(d time.Duration) {
	p.mu.Lock()
	p.FirmwareBestaetigen = d
	p.mu.Unlock()
}

// zeiten liest beide Zeiten unter der Sperre.
func (p *PFC200) zeiten() (neustart, bestaetigen time.Duration) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.Neustartdauer, p.FirmwareBestaetigen
}

func (p *PFC200) firmwareImGang() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.fwImGang
}

func (p *PFC200) setzeImGang(an bool) {
	p.mu.Lock()
	p.fwImGang = an
	p.mu.Unlock()
}

// neustartFolgen: was jeder Neustart mit sich bringt (wie beim Befehl reboot).
func (p *PFC200) neustartFolgen() {
	_ = os.RemoveAll(filepath.Join(p.w, "tmp"))
	_ = os.MkdirAll(filepath.Join(p.w, "tmp"), 0o755)
	for _, m := range []string{"netz/fest", "ssh/gestoppt", "codesys/laeuft", "edge.laeuft", "tunnel.laeuft"} {
		_ = os.Remove(filepath.Join(p.z, m))
	}
}

func (p *PFC200) firmwareZeile() string {
	return strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(p.Datei("/etc/REVISIONS")), "FIRMWARE="))
}

// firmwareUpdate spielt nach, was nach fwupdate start auf dem Gerät von selbst
// geschieht (Hooks des Bündels, WAGO/pfc-firmware-sdk-G2): Es schreibt das
// neue System, startet neu und wartet unbestätigt; Netz, Host-Schlüssel,
// Benutzer, Passwörter und /home bleiben, alles andere unter /etc und /root
// kommt neu. Ohne finish binnen FirmwareBestaetigen kehrt es zur alten
// Firmware zurück.
func (p *PFC200) firmwareUpdate() {
	if p.firmwareImGang() {
		return
	}
	if pfad := p.Lies("fwupdate/start"); pfad != "" {
		_ = os.Remove(filepath.Join(p.z, "fwupdate/start"))
		inhalt, _ := os.ReadFile(pfad)
		ziel := strings.TrimSpace(strings.TrimPrefix(string(inhalt), buendelVorsatz))
		p.setzeImGang(true)
		p.mu.Lock()
		p.neustarts++
		p.mu.Unlock()
		p.Abziehen()
		neustart, _ := p.zeiten()
		go func() {
			defer p.setzeImGang(false)
			time.Sleep(2 * neustart)
			if exists(filepath.Join(p.z, "fwupdate/haengt")) {
				return // bleibt weg
			}
			p.neustartFolgen()
			if exists(filepath.Join(p.z, "fwupdate/scheitert")) {
				p.Setze("fwupdate/status", "error")
				p.Setze("fwupdate/errcode", "112")
				p.Setze("fwupdate/info", "Hook slot-install exited with error")
				p.Einstecken()
				return
			}
			p.Setze("fwupdate/vorher", p.firmwareZeile())
			p.SetzeFirmware(ziel)
			// Das neue Root-Dateisystem: was die Werkstatt unter /etc und /root
			// eingerichtet hätte, ist weg.
			for _, muster := range []string{"etc/init.d/vp-*", "etc/rc.d/S99_vp-*"} {
				treffer, _ := filepath.Glob(filepath.Join(p.w, muster))
				for _, x := range treffer {
					_ = os.Remove(x)
				}
			}
			p.schreibe(filepath.Join(p.w, "root/.ssh/authorized_keys"), "", 0o600)
			if exists(filepath.Join(p.z, "fwupdate/ohne-adresse")) {
				p.Setze("fwupdate/ip.br0", p.Lies("netz/ip.br0"))
				_ = os.Remove(filepath.Join(p.z, "netz/ip.br0"))
			}
			p.Setze("fwupdate/status", "unconfirmed")
			p.Setze("fwupdate/info", "waiting for confirmation")
			p.Setze("fwupdate/unbestaetigt_seit", strconv.FormatInt(time.Now().UnixNano(), 10))
			p.Einstecken()
		}()
		return
	}
	seit, err := strconv.ParseInt(p.Lies("fwupdate/unbestaetigt_seit"), 10, 64)
	neustart, bestaetigen := p.zeiten()
	if err != nil || p.Lies("fwupdate/status") != "unconfirmed" || time.Since(time.Unix(0, seit)) < bestaetigen {
		return
	}
	// Kein finish: zurück zur alten Firmware (das alte System im anderen Slot).
	p.setzeImGang(true)
	p.Abziehen()
	go func() {
		defer p.setzeImGang(false)
		time.Sleep(2 * neustart)
		p.neustartFolgen()
		p.SetzeFirmware(p.Lies("fwupdate/vorher"))
		if ip := p.Lies("fwupdate/ip.br0"); ip != "" {
			p.Setze("netz/ip.br0", ip)
		}
		_ = os.Remove(filepath.Join(p.z, "fwupdate/unbestaetigt_seit"))
		p.Setze("fwupdate/status", "error")
		p.Setze("fwupdate/errcode", "100")
		p.Setze("fwupdate/info", "FW-Update was not confirmed: reverted to previous firmware")
		p.Einstecken()
	}()
}
