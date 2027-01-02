// Package wallbox is the PURE half of the driver for wallboxes without OCPP:
// what a model's control sheet says, who may use it, and which register to
// write next. agent/wallbox_treiber.go owns the connection.
//
// A model is described twice (catalog/wallboxes): reading is an ordinary
// Geräteprofil (internal/geraeteprofil), which cannot name a write address;
// steering is the sheet of this package. The sheet ships WITH the box program
// and never arrives from the cloud, so only a box release can change what is
// written or unlock a model.
package wallbox

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// Capability is the word of a box that reads and steers these wallboxes: it
// knows the profile meanings of a wallbox (edge-supports.md).
const Capability = "wallbox_treiber"

//go:embed datenblatt/*.json
var embedded embed.FS

// Blatt is the control sheet of one model.
type Blatt struct {
	SchemaVersion string   `json:"schema_version"`
	ID            string   `json:"id"`
	Hersteller    string   `json:"hersteller"`
	Modell        string   `json:"modell"`
	Vorlage       []string `json:"vorlage"`
	Freigabe      struct {
		Pruefen bool `json:"pruefen"`
		Steuern bool `json:"steuern"`
	} `json:"freigabe"`
	Anschluss struct {
		Port            int `json:"port"`
		UnitID          int `json:"unit_id"`
		LeseAbstandMs   int `json:"lese_abstand_ms"`
		SchreibAbstandS int `json:"schreib_abstand_s"`
	} `json:"anschluss"`
	Firmware struct {
		Register   int    `json:"register"`
		Mindestens string `json:"mindestens"`
	} `json:"firmware"`
	// Kennung identifies the series from the product register; without it the
	// box cannot tell what it would write to and never writes.
	Kennung *struct {
		Register int `json:"register"`
		Produkt  int `json:"produkt"`
		Baureihe int `json:"baureihe"`
	} `json:"kennung,omitempty"`
	Stromgrenze struct {
		Register      int `json:"register"`
		RueckRegister int `json:"rueck_register"`
		MinMa         int `json:"min_ma"`
		MaxMa         int `json:"max_ma"`
	} `json:"stromgrenze"`
	FreigabeRegister struct {
		Register int `json:"register"`
		Aus      int `json:"aus"`
		Ein      int `json:"ein"`
	} `json:"freigabe_register"`
	// Zustand is the charging state; Laedt is its word for a running charge.
	Zustand struct {
		Register int `json:"register"`
		Laedt    int `json:"laedt"`
	} `json:"zustand"`
	Ausfall struct {
		// OhneSignal is what the wallbox does on its own while no failsafe is set.
		OhneSignal        string `json:"ohne_signal"`
		StromRegister     int    `json:"strom_register"`
		StromRueck        int    `json:"strom_rueck"`
		ZeitRegister      int    `json:"zeit_register"`
		ZeitRueck         int    `json:"zeit_rueck"`
		SpeichernRegister int    `json:"speichern_register"`
		ZeitS             int    `json:"zeit_s"`
		MinMa             int    `json:"min_ma"`
		MaxMa             int    `json:"max_ma"`
	} `json:"ausfall"`
	Phasenumschaltung struct {
		Moeglich bool   `json:"moeglich"`
		Hinweis  string `json:"hinweis"`
	} `json:"phasenumschaltung"`
	Ladepunkte int `json:"ladepunkte"`
	Phasen     int `json:"phasen"`
	Quellen    []struct {
		Titel   string `json:"titel"`
		Fassung string `json:"fassung"`
		Link    string `json:"link"`
		Seiten  string `json:"seiten"`
	} `json:"quellen"`
	// Sicherheit is A to D per topic (catalog/wallboxes/README.md).
	Sicherheit map[string]string `json:"sicherheit"`
}

var blaetter = mustLoad()

func mustLoad() []Blatt {
	files, err := embedded.ReadDir("datenblatt")
	if err != nil {
		panic(err)
	}
	var out []Blatt
	for _, f := range files {
		raw, err := embedded.ReadFile("datenblatt/" + f.Name())
		if err != nil {
			panic(err)
		}
		b, err := Lies(raw)
		if err != nil {
			panic(fmt.Sprintf("wallbox: %s: %v", f.Name(), err))
		}
		out = append(out, b)
	}
	return out
}

// Lies reads and checks a control sheet.
func Lies(raw []byte) (Blatt, error) {
	var b Blatt
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil {
		return b, err
	}
	return b, b.pruefe()
}

func (b Blatt) pruefe() error {
	register := func(r ...int) bool {
		return !slices.ContainsFunc(r, func(v int) bool { return v <= 0 || v > 65535 })
	}
	switch {
	case b.SchemaVersion != "1.0" || b.ID == "" || len(b.Vorlage) == 0:
		return fmt.Errorf("Kopf unvollständig")
	case b.Anschluss.SchreibAbstandS < 1 || b.Anschluss.LeseAbstandMs < 0:
		return fmt.Errorf("Takte fehlen")
	case !register(b.Firmware.Register, b.Stromgrenze.Register, b.Stromgrenze.RueckRegister,
		b.FreigabeRegister.Register, b.Ausfall.StromRegister, b.Ausfall.StromRueck,
		b.Ausfall.ZeitRegister, b.Ausfall.ZeitRueck, b.Ausfall.SpeichernRegister, b.Zustand.Register):
		return fmt.Errorf("Register fehlt")
	case b.Stromgrenze.MinMa < 6000 || b.Stromgrenze.MaxMa < b.Stromgrenze.MinMa || b.Stromgrenze.MaxMa > 63000:
		return fmt.Errorf("Stromgrenze unplausibel")
	case b.Ausfall.MinMa < 6000 || b.Ausfall.MaxMa < b.Ausfall.MinMa || b.Ausfall.ZeitS < 1:
		return fmt.Errorf("Ausfallverhalten unplausibel")
	case b.Phasen != 1 && b.Phasen != 3 || b.Ladepunkte < 1:
		return fmt.Errorf("Ladepunkte oder Phasen fehlen")
	case len(b.Quellen) == 0:
		return fmt.Errorf("ohne Quelle")
	case b.Freigabe.Steuern && !b.Freigabe.Pruefen:
		return fmt.Errorf("Steuern ohne Prüfen freigegeben")
	}
	for _, v := range b.Sicherheit {
		if !slices.Contains([]string{"A", "B", "C", "D"}, v) {
			return fmt.Errorf("Sicherheit %q ist nicht A bis D", v)
		}
	}
	return nil
}

// ByVorlage finds the sheet of a component template reference.
func ByVorlage(ref string) (Blatt, bool) {
	for _, b := range blaetter {
		if slices.Contains(b.Vorlage, ref) {
			return b, true
		}
	}
	return Blatt{}, false
}

// Passt reports whether the device answering is the series of the sheet:
// product and series digit of the product register (KEBA: product, cable,
// current, series, meter, authorization).
func (b Blatt) Passt(produkt uint32) bool {
	return b.Kennung != nil && int(produkt/100000) == b.Kennung.Produkt && int(produkt/100%10) == b.Kennung.Baureihe
}

// FirmwareReicht reads the firmware register, whose bytes are major, minor,
// patch and build.
func (b Blatt) FirmwareReicht(fw uint32) bool {
	var need uint32
	for i, part := range strings.SplitN(b.Firmware.Mindestens, ".", 3) {
		n, err := strconv.Atoi(part)
		if err != nil {
			return false
		}
		need |= uint32(n) << (24 - 8*i)
	}
	return fw >= need
}
