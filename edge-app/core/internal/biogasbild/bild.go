// Package biogasbild reads the VoltPilot Biogas-Bild v1 of a plant controller
// (docs/contracts/v2/biogas-bild.md): a second input-register image from 3000
// with gas, tanks, drives and engine values. The box only reads it. Nothing
// here writes a register.
//
// The Erzeuger-Bild v1 (internal/erzeugerbild) stays untouched; this package
// borrows its binding, sample and event shapes and nothing else.
package biogasbild

import (
	"regexp"
	"strconv"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"
)

// The image as fixed by the contract (§2).
const (
	Basis         = 3000
	Funktionscode = 4
	KopfWoerter   = 10
	GasWoerter    = 20
	GasStart      = 3010

	MaxBehaelter = 8
	MaxAntriebe  = 16
	MaxMotoren   = 4

	BehaelterStart = 3030
	BehaelterBlock = 8
	AntriebStart   = 3094
	AntriebBlock   = 6
	MotorStart     = 3190
	MotorBlock     = 16

	NamenStart = 3300
	NamenBlock = 16

	// MaxWoerterJeAnfrage is the Modbus limit of one FC4 read.
	MaxWoerterJeAnfrage = 125
	MaxTexteJeAnfrage   = 7

	LesetaktS         = bildlaufzeit.LesetaktS
	WerteGrenze       = bildlaufzeit.WerteGrenze
	FrischeGrenzeS    = 180
	StehtAbLesungen   = bildlaufzeit.StehtAbLesungen
	SchrittGrenze     = bildlaufzeit.SchrittGrenze
	signaturEins      = 0x5650 // "VP"
	signaturZwei      = 0x4247 // "BG"
	pruefwertEins     = 0x0102
	pruefwertZwei     = 0x0304
	hauptVersion      = 1
	KatalogFamilie    = "voltpilot.biogas_bild_v1"
	SchluesselPraefix = "biogas."
)

// Typ is a register type; the type maximum is "unknown" - never 0.
type Typ int

const (
	U16 Typ = iota
	S16
	U32
	S32
)

func (t Typ) woerter() int {
	if t == U32 || t == S32 {
		return 2
	}
	return 1
}

func (t Typ) ungueltig() int64 {
	switch t {
	case U16:
		return 0xFFFF
	case S16:
		return 0x7FFF
	case U32:
		return 0xFFFFFFFF
	}
	return 0x7FFFFFFF
}

func (t Typ) vorzeichen() bool { return t == S16 || t == S32 }

// Sections of a field.
const (
	Gas       = "gas"
	Behaelter = "b"
	Antrieb   = "a"
	Motor     = "m"
)

// Reasons a value is none (contract §10).
const (
	GrundGueltigkeit = "gueltigkeit"
	GrundUngueltig   = "ungueltig"
	GrundFremd       = "fremd"
)

// Reasons an image is not readable at all (contract §10).
const (
	GrundZuWenigWoerter = "zu_wenig_woerter"
	GrundSignaturFremd  = "signatur_fremd"
	GrundVersionFremd   = "version_fremd"
	GrundWortfolge      = "wortfolge_falsch"
	GrundAnzahl         = "anzahl_ungueltig"
)

// Results of Lies.
const (
	ErgebnisLesbar      = "lesbar"
	ErgebnisNichtLesbar = "nicht_lesbar"
)

// Feld is one field of the image.
type Feld struct {
	Abschnitt string
	Name      string
	Versatz   int
	Typ       Typ
	Art       string // gauge, state, counter, bitfield
	Einheit   string
	Skala     float64
	KadenzS   int
	// DecktDurch names the validity bit that covers the field ("" = always
	// readable): a head bit for gas, a bit of the block's own word otherwise.
	DecktDurch string
	// Vokabular is the closed set of a state field (nil: none).
	Vokabular map[int64]bool
	// Bereich bounds a reference field (Behaelter 0-8, Einheit 1-10).
	Bereich *[2]int64
	Bits    []string
}

func vok(codes ...int64) map[int64]bool {
	m := map[int64]bool{}
	for _, c := range codes {
		m[c] = true
	}
	return m
}

var (
	gueltigBits = []string{"analyse_gueltig", "fackel_gueltig", "druck_gueltig", "gasmeldung_gueltig"}
	bBits       = []string{"werte_gueltig", "sollwert_gueltig", "stoerung"}
	aBits       = []string{"zustand_gueltig", "strom_gueltig"}
	mBits       = []string{"temperaturen_gueltig", "zaehler_gueltig", "wartung_gueltig", "fehler_gueltig"}
)

// Felder is the image's one field table, in the order of the vectors file.
var Felder = []Feld{
	{Gas, "methan", 0, U16, "gauge", "%", 0.1, 60, "analyse_gueltig", nil, nil, nil},
	{Gas, "co2", 1, U16, "gauge", "%", 0.1, 60, "analyse_gueltig", nil, nil, nil},
	{Gas, "sauerstoff", 2, U16, "gauge", "%", 0.01, 60, "analyse_gueltig", nil, nil, nil},
	{Gas, "schwefelwasserstoff", 3, U16, "gauge", "ppm", 1, 60, "analyse_gueltig", nil, nil, nil},
	{Gas, "analyse_alter_s", 4, U16, "gauge", "s", 1, 60, "analyse_gueltig", nil, nil, nil},
	{Gas, "fackel", 5, U16, "state", "", 1, 60, "fackel_gueltig", vok(0, 1), nil, nil},
	{Gas, "fackel_stunden", 6, U32, "counter", "h", 0.1, 300, "fackel_gueltig", nil, nil, nil},
	{Gas, "fackel_starts", 8, U16, "counter", "", 1, 300, "fackel_gueltig", nil, nil, nil},
	{Gas, "gas_bits", 9, U16, "bitfield", "", 1, 60, "gasmeldung_gueltig", nil, nil, []string{"ueberdruck", "unterdruck", "gaswarnung"}},
	{Gas, "speicherdruck", 10, S16, "gauge", "mbar", 1, 60, "druck_gueltig", nil, nil, nil},
	{Behaelter, "art", 0, U16, "state", "", 1, 300, "", vok(1, 2, 3, 4), nil, nil},
	{Behaelter, "temperatur", 1, S16, "gauge", "°C", 0.1, 60, "werte_gueltig", nil, nil, nil},
	{Behaelter, "soll_temperatur", 2, S16, "gauge", "°C", 0.1, 60, "sollwert_gueltig", nil, nil, nil},
	{Behaelter, "fuellstand", 3, U16, "gauge", "%", 0.1, 60, "werte_gueltig", nil, nil, nil},
	{Behaelter, "volumen", 4, U16, "gauge", "m³", 1, 300, "", nil, nil, nil},
	{Behaelter, "bits", 5, U16, "bitfield", "", 1, 300, "", nil, nil, bBits},
	{Antrieb, "art", 0, U16, "state", "", 1, 300, "", vok(1, 2, 3, 4), nil, nil},
	{Antrieb, "behaelter", 1, U16, "state", "", 1, 300, "", nil, &[2]int64{0, MaxBehaelter}, nil},
	{Antrieb, "zustand", 2, U16, "state", "", 1, 60, "zustand_gueltig", vok(0, 1, 2, 3, 4), nil, nil},
	{Antrieb, "strom", 3, U16, "gauge", "A", 0.1, 60, "strom_gueltig", nil, nil, nil},
	{Antrieb, "laufzeit_heute", 4, U16, "counter", "min", 1, 300, "zustand_gueltig", nil, nil, nil},
	{Antrieb, "bits", 5, U16, "bitfield", "", 1, 300, "", nil, nil, aBits},
	{Motor, "einheit", 0, U16, "state", "", 1, 300, "", nil, &[2]int64{1, 10}, nil},
	{Motor, "kuehlwasser", 1, S16, "gauge", "°C", 0.1, 60, "temperaturen_gueltig", nil, nil, nil},
	{Motor, "abgas", 2, S16, "gauge", "°C", 1, 60, "temperaturen_gueltig", nil, nil, nil},
	{Motor, "oeldruck", 3, U16, "gauge", "bar", 0.01, 60, "temperaturen_gueltig", nil, nil, nil},
	{Motor, "betriebsstunden", 4, U32, "counter", "h", 1, 300, "zaehler_gueltig", nil, nil, nil},
	{Motor, "starts", 6, U32, "counter", "", 1, 300, "zaehler_gueltig", nil, nil, nil},
	{Motor, "energie", 8, U32, "counter", "kWh", 1, 300, "zaehler_gueltig", nil, nil, nil},
	{Motor, "wartung", 10, S16, "gauge", "h", 1, 300, "wartung_gueltig", nil, nil, nil},
	{Motor, "fehler1", 11, U16, "state", "", 1, 60, "fehler_gueltig", nil, nil, nil},
	{Motor, "fehler2", 12, U16, "state", "", 1, 60, "fehler_gueltig", nil, nil, nil},
	{Motor, "fehler3", 13, U16, "state", "", 1, 60, "fehler_gueltig", nil, nil, nil},
	{Motor, "fehler4", 14, U16, "state", "", 1, 60, "fehler_gueltig", nil, nil, nil},
	{Motor, "bits", 15, U16, "bitfield", "", 1, 300, "", nil, nil, mBits},
}

// bitWort is the offset of the word that carries a block's validity bits.
var bitWort = map[string]int{Behaelter: 5, Antrieb: 5, Motor: 15}

func bitListe(abschnitt string) []string {
	switch abschnitt {
	case Gas:
		return gueltigBits
	case Behaelter:
		return bBits
	case Antrieb:
		return aBits
	}
	return mBits
}

func indexVon(liste []string, name string) int {
	for i, n := range liste {
		if n == name {
			return i
		}
	}
	return -1
}

// Punkt is the concrete point key of a field: biogas.gas.methan,
// biogas.b[2].temperatur.
func (f Feld) Punkt(n int) string {
	if f.Abschnitt == Gas {
		return SchluesselPraefix + "gas." + f.Name
	}
	return SchluesselPraefix + f.Abschnitt + "[" + strconv.Itoa(n) + "]." + f.Name
}

// Vorlage is the catalog key: biogas.b[*].temperatur.
func (f Feld) Vorlage() string {
	if f.Abschnitt == Gas {
		return f.Punkt(0)
	}
	return SchluesselPraefix + f.Abschnitt + "[*]." + f.Name
}

// Adresse is the register of the field of block n (n counts from 1; gas has one).
func (f Feld) Adresse(n int) int {
	switch f.Abschnitt {
	case Gas:
		return GasStart + f.Versatz
	case Behaelter:
		return BehaelterStart + (n-1)*BehaelterBlock + f.Versatz
	case Antrieb:
		return AntriebStart + (n-1)*AntriebBlock + f.Versatz
	}
	return MotorStart + (n-1)*MotorBlock + f.Versatz
}

// Hoechstens is the largest block count of an section (1 for gas).
func Hoechstens(abschnitt string) int {
	switch abschnitt {
	case Behaelter:
		return MaxBehaelter
	case Antrieb:
		return MaxAntriebe
	case Motor:
		return MaxMotoren
	}
	return 1
}

var punktMuster = regexp.MustCompile(`^biogas\.(?:gas\.([a-z0-9_]+)|(b|a|m)\[(\d+|\*)]\.([a-z0-9_]+))$`)

// PunktTeile splits a point key into its field and block number; n -1 is the
// catalog template [*], 0 the gas section. ok=false: no point of this image.
func PunktTeile(punkt string) (f Feld, n int, ok bool) {
	m := punktMuster.FindStringSubmatch(punkt)
	if m == nil {
		return Feld{}, 0, false
	}
	abschnitt, name, nr := Gas, m[1], "0"
	if m[2] != "" {
		abschnitt, name, nr = m[2], m[4], m[3]
	}
	for _, c := range Felder {
		if c.Abschnitt == abschnitt && c.Name == name {
			switch {
			case abschnitt == Gas:
				return c, 0, true
			case nr == "*":
				return c, -1, true
			}
			k, err := strconv.Atoi(nr)
			if err != nil || k < 1 || k > Hoechstens(abschnitt) || strconv.Itoa(k) != nr {
				return Feld{}, 0, false
			}
			return c, k, true
		}
	}
	return Feld{}, 0, false
}

// IstBiogasSchluessel: every key of the family starts with "biogas.".
func IstBiogasSchluessel(punkt string) bool {
	return len(punkt) >= len(SchluesselPraefix) && punkt[:len(SchluesselPraefix)] == SchluesselPraefix
}
