package fassungen

// Das Update-Paket der WAGO-Firmware für den PFC200 (.wup), wie WAGO es
// veröffentlicht (Download Center, GitHub WAGO/pfc-firmware-sdk-G2): ein ZIP
// aus der Steuerdatei package-info.xml und einem RAUC-Bündel (.raucb). Die
// Steuerdatei nennt die Fassung, die Geräte, für die das Paket gilt, und von
// welchen Ständen aus es ein Gerät hinauf- oder hinunterbringen darf; WAGOupload
// prüft genau das, bevor es das Bündel nach TargetPath auf das Gerät legt und
// dort das Werkzeug fwupdate startet. Der Dienst tut dasselbe ohne WAGOupload
// (pfc200, Schritt firmware).
//
// Belegt an der ausgelieferten Datei PFC-G2-Linux_update_V040809_30_rb45af5c7a3.wup
// (FW30, 04.08.09): <Upgrade><VersionRange SoftwareRevision="3.0.0-4.8.99"/>,
// TargetPath="/tmp/fwupdate/update_30_040809.raucb"; das Erzeugerskript ist
// ptxproj/scripts/wago/create_wup_controlfile.sh im SDK.

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/freigabe"
)

const (
	// MaxFirmware begrenzt das Update-Paket (FW30: 97 MiB).
	MaxFirmware = 256 << 20
	// SteuerDatei ist die Steuerdatei im Update-Paket.
	SteuerDatei = "package-info.xml"
	maxSteuer   = 1 << 20
)

// Firmware gibt das Update-Paket einer Freigabe für den PFC200 zurück.
func Firmware(f freigabe.Freigabe) Datei {
	fw := f.Firmware
	return Datei{Name: fw.Datei, URL: verbinde(fw.Quelle, fw.Datei), Sha256: fw.Sha256, Max: MaxFirmware}
}

// FirmwareStand ist ein Firmware-Stand als Zahlen: 03.10.08(22) und 3.10.8 sind {3, 10, 8}.
type FirmwareStand [3]int

func (s FirmwareStand) String() string { return fmt.Sprintf("%d.%d.%d", s[0], s[1], s[2]) }

// vergleiche: <0, 0, >0 wie a gegen b.
func (a FirmwareStand) vergleiche(b FirmwareStand) int {
	for i := range a {
		if a[i] != b[i] {
			return a[i] - b[i]
		}
	}
	return 0
}

var firmwareStandMuster = regexp.MustCompile(`^([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{1,2})(\([0-9]{2}\))?$`)

// FirmwareStandAus liest einen Firmware-Stand aus der Form des Geräts ("03.10.08(22)") oder
// der Steuerdatei ("3.10.8"); ok=false für alles andere.
func FirmwareStandAus(s string) (FirmwareStand, bool) {
	m := firmwareStandMuster.FindStringSubmatch(strings.TrimSpace(s))
	if m == nil {
		return FirmwareStand{}, false
	}
	var st FirmwareStand
	for i := range st {
		st[i], _ = strconv.Atoi(m[i+1])
	}
	return st, true
}

// Bereich ist ein VersionRange der Steuerdatei, die Grenzen eingeschlossen.
type Bereich struct{ Von, Bis FirmwareStand }

func (b Bereich) enthaelt(s FirmwareStand) bool {
	return b.Von.vergleiche(s) <= 0 && s.vergleiche(b.Bis) <= 0
}

func (b Bereich) String() string { return b.Von.String() + "-" + b.Bis.String() }

// FirmwarePaket ist ein ausgepacktes, geprüftes Update-Paket.
type FirmwarePaket struct {
	Stand FirmwareStand // laut Steuerdatei (FirmwareDescription Revision)
	Index string        // Firmware-Nummer ("30")
	// Gruppen: je Bestellnummer, wie die Steuerdatei sie schreibt ("0750-8212"),
	// die Bereiche, aus denen das Paket hinauf- bzw. hinunterführen darf.
	hoch, runter map[string][]Bereich
	// wup ist das geprüfte Update-Paket; das RAUC-Bündel darin liest Buendel,
	// ohne es auszupacken (das /tmp des Dienstes ist klein). Ziel ist sein Pfad
	// auf dem Gerät (TargetPath), BuendelSha256 und Groesse seine Prüfsumme und
	// Größe.
	wup           string
	BuendelName   string
	Ziel          string
	BuendelSha256 string
	Groesse       int64
}

type steuer struct {
	XMLName      xml.Name `xml:"FirmwareUpdateFile"`
	System       string   `xml:"System,attr"`
	Beschreibung struct {
		Revision string `xml:"Revision,attr"`
		Index    string `xml:"ReleaseIndex,attr"`
		Dateien  []struct {
			Typ  string `xml:"Type,attr"`
			Name string `xml:"Name,attr"`
			Ziel string `xml:"TargetPath,attr"`
		} `xml:"AssociatedFiles>File"`
	} `xml:"FirmwareDescription"`
	Artikel []struct {
		Nummer string `xml:"OrderNo,attr"`
		Gruppe string `xml:"GroupRef,attr"`
	} `xml:"ArticleList>Article"`
	Gruppen []struct {
		Name  string `xml:"RefID,attr"`
		HochR []struct {
			Bereich string `xml:"SoftwareRevision,attr"`
		} `xml:"Upgrade>VersionList>VersionRange"`
		RunterR []struct {
			Bereich string `xml:"SoftwareRevision,attr"`
		} `xml:"Downgrade>VersionList>VersionRange"`
	} `xml:"GroupList>Group"`
}

var (
	buendelMuster = regexp.MustCompile(`^[A-Za-z0-9._-]+\.raucb$`)
	zielMuster    = regexp.MustCompile(`^/tmp/fwupdate/[A-Za-z0-9._-]+\.raucb$`)
)

func bereichAus(s string) (Bereich, error) {
	von, bis, ok := strings.Cut(strings.TrimSpace(s), "-")
	a, okA := FirmwareStandAus(von)
	b, okB := FirmwareStandAus(bis)
	if !ok || !okA || !okB {
		return Bereich{}, fmt.Errorf("Bereich %q ist nicht lesbar", s)
	}
	return Bereich{Von: a, Bis: b}, nil
}

// PruefeFirmware prüft das Update-Paket gegen die Freigabe und liest die
// Prüfsumme des RAUC-Bündels darin, ohne es auszupacken. Erlaubt sind genau
// die Steuerdatei und ein Bündel, ohne Verzeichnisse; Fassung und
// Firmware-Nummer der Steuerdatei müssen die der Freigabe sein.
func PruefeFirmware(wup string, f freigabe.Firmware) (FirmwarePaket, error) {
	soll, ok := FirmwareStandAus(f.Fassung)
	m := freigabe.FirmwareMuster.FindStringSubmatch(f.Fassung)
	if !ok || m == nil {
		return FirmwarePaket{}, fmt.Errorf("Firmware %q der Freigabe ist nicht lesbar", f.Fassung)
	}
	z, err := zip.OpenReader(wup)
	if err != nil {
		return FirmwarePaket{}, fmt.Errorf("%s ist kein Update-Paket (ZIP): %v", f.Datei, err)
	}
	defer z.Close()
	var steuerZ, buendelZ *zip.File
	for _, e := range z.File {
		switch {
		case e.Name == SteuerDatei && steuerZ == nil:
			steuerZ = e
		case buendelMuster.MatchString(e.Name) && buendelZ == nil:
			buendelZ = e
		default:
			return FirmwarePaket{}, fmt.Errorf("%s enthält %q: erwartet sind nur %s und ein .raucb", f.Datei, e.Name, SteuerDatei)
		}
		if !e.Mode().IsRegular() {
			return FirmwarePaket{}, fmt.Errorf("%s: %q ist keine gewöhnliche Datei", f.Datei, e.Name)
		}
	}
	if steuerZ == nil || buendelZ == nil {
		return FirmwarePaket{}, fmt.Errorf("%s: %s oder das RAUC-Bündel fehlt", f.Datei, SteuerDatei)
	}
	r, err := steuerZ.Open()
	if err != nil {
		return FirmwarePaket{}, err
	}
	roh, err := io.ReadAll(io.LimitReader(r, maxSteuer+1))
	_ = r.Close()
	if err != nil {
		return FirmwarePaket{}, err
	}
	if len(roh) > maxSteuer {
		return FirmwarePaket{}, fmt.Errorf("%s: %s ist zu groß", f.Datei, SteuerDatei)
	}
	var s steuer
	if err := xml.Unmarshal(roh, &s); err != nil {
		return FirmwarePaket{}, fmt.Errorf("%s: %s nicht lesbar: %v", f.Datei, SteuerDatei, err)
	}
	p := FirmwarePaket{Index: s.Beschreibung.Index, wup: wup, hoch: map[string][]Bereich{}, runter: map[string][]Bereich{}}
	if s.System != "PFC-Linux" {
		return p, fmt.Errorf("%s gilt für das System %q, nicht für PFC-Linux", f.Datei, s.System)
	}
	if p.Stand, ok = FirmwareStandAus(s.Beschreibung.Revision); !ok || p.Stand != soll || p.Index != m[4] {
		return p, fmt.Errorf("%s ist laut Steuerdatei Fassung %s(%s), die Freigabe nennt %s", f.Datei, s.Beschreibung.Revision, p.Index, f.Fassung)
	}
	for _, d := range s.Beschreibung.Dateien {
		if d.Typ == "rauc" {
			if p.BuendelName != "" {
				return p, fmt.Errorf("%s nennt mehr als ein RAUC-Bündel", f.Datei)
			}
			p.BuendelName, p.Ziel = d.Name, d.Ziel
		}
	}
	if p.BuendelName != buendelZ.Name {
		return p, fmt.Errorf("%s: die Steuerdatei nennt das Bündel %q, im Paket liegt %q", f.Datei, p.BuendelName, buendelZ.Name)
	}
	if !zielMuster.MatchString(p.Ziel) {
		return p, fmt.Errorf("%s: Ziel des Bündels %q liegt nicht unter /tmp/fwupdate", f.Datei, p.Ziel)
	}
	gruppen := map[string]int{}
	for i, g := range s.Gruppen {
		gruppen[g.Name] = i
	}
	for _, a := range s.Artikel {
		i, ok := gruppen[a.Gruppe]
		if !ok {
			return p, fmt.Errorf("%s: Gruppe %q der Bestellnummer %s fehlt", f.Datei, a.Gruppe, a.Nummer)
		}
		for _, x := range s.Gruppen[i].HochR {
			b, err := bereichAus(x.Bereich)
			if err != nil {
				return p, fmt.Errorf("%s: %v", f.Datei, err)
			}
			p.hoch[a.Nummer] = append(p.hoch[a.Nummer], b)
		}
		for _, x := range s.Gruppen[i].RunterR {
			b, err := bereichAus(x.Bereich)
			if err != nil {
				return p, fmt.Errorf("%s: %v", f.Datei, err)
			}
			p.runter[a.Nummer] = append(p.runter[a.Nummer], b)
		}
	}
	r, err = buendelZ.Open()
	if err != nil {
		return p, err
	}
	h := sha256.New()
	p.Groesse, err = io.Copy(h, io.LimitReader(r, MaxFirmware+1))
	_ = r.Close()
	if err == nil && p.Groesse > MaxFirmware {
		err = errors.New("größer als erlaubt")
	}
	if err != nil {
		return p, fmt.Errorf("%s: Bündel lesen: %v", f.Datei, err)
	}
	p.BuendelSha256 = hex.EncodeToString(h.Sum(nil))
	return p, nil
}

// Buendel öffnet das RAUC-Bündel im Update-Paket zum Lesen (Übertragung auf
// das Gerät). Der Aufrufer schließt es.
func (p FirmwarePaket) Buendel() (io.ReadCloser, error) {
	z, err := zip.OpenReader(p.wup)
	if err != nil {
		return nil, err
	}
	for _, e := range z.File {
		if e.Name == p.BuendelName {
			r, err := e.Open()
			if err != nil {
				_ = z.Close()
				return nil, err
			}
			return zipEintrag{r, z}, nil
		}
	}
	_ = z.Close()
	return nil, fmt.Errorf("das Bündel %s fehlt im Update-Paket", p.BuendelName)
}

type zipEintrag struct {
	io.ReadCloser
	z *zip.ReadCloser
}

func (e zipEintrag) Close() error {
	err := e.ReadCloser.Close()
	if zerr := e.z.Close(); err == nil {
		err = zerr
	}
	return err
}

// Bestellnummer schreibt eine Bestellnummer des Geräts ("750-8212",
// "750-8212/040-000") in der Form der Steuerdatei ("0750-8212",
// "0750-8212/0040-0000"): jede Zifferngruppe vierstellig.
func Bestellnummer(artikel string) string {
	var teile []string
	for _, t := range strings.Split(strings.TrimSpace(artikel), "/") {
		var g []string
		for _, z := range strings.Split(t, "-") {
			for len(z) < 4 {
				z = "0" + z
			}
			g = append(g, z)
		}
		teile = append(teile, strings.Join(g, "-"))
	}
	return strings.Join(teile, "/")
}

// Erlaubt sagt, ob das Paket ein Gerät dieser Bestellnummer vom Stand ist
// (Form des Geräts, "03.10.08(22)") auf seine Fassung bringen darf, so wie
// WAGOupload es nach der Steuerdatei entscheidet: hinauf nur aus einem
// Upgrade-, hinunter nur aus einem Downgrade-Bereich. Gleicher FirmwareStand: kein
// Wechsel, kein Fehler.
func (p FirmwarePaket) Erlaubt(artikel, ist string) error {
	nr := Bestellnummer(artikel)
	hoch, gilt := p.hoch[nr]
	if !gilt {
		if _, ok := p.runter[nr]; !ok {
			return fmt.Errorf("das Update-Paket gilt nicht für die Bestellnummer %s", artikel)
		}
	}
	st, ok := FirmwareStandAus(ist)
	if !ok {
		return fmt.Errorf("die Firmware des Geräts %q ist nicht lesbar", ist)
	}
	bereiche, richtung := hoch, "hinauf"
	switch c := p.Stand.vergleiche(st); {
	case c == 0:
		return nil
	case c < 0:
		bereiche, richtung = p.runter[nr], "hinunter"
	}
	var t []string
	for _, b := range bereiche {
		if b.enthaelt(st) {
			return nil
		}
		t = append(t, b.String())
	}
	return fmt.Errorf("das Update-Paket führt %s nur aus %s, das Gerät hat %s", richtung, orKeinBereich(t), ist)
}

func orKeinBereich(t []string) string {
	if len(t) == 0 {
		return "keinem FirmwareStand"
	}
	return strings.Join(t, ", ")
}
