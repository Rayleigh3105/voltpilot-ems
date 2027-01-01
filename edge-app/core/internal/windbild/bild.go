// Package windbild reads the VoltPilot Wind-Bild v1 of a plant controller
// (docs/contracts/v2/wind-bild.md): input registers from 4000 with the park's
// values and one block per turbine, up to 20. The box only reads it. Nothing
// here writes a register; the read loop is internal/bildlaufzeit.
package windbild

import (
	"regexp"
	"strconv"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"
)

// Faehigkeit is the heartbeat capability word (supports[]) of a box that reads
// the Wind image with this package. Only the Go-core box kinds report it; the
// server sends wind points and a wind plant kind to no other box
// (edge-supports.md).
const Faehigkeit = "wind_bild"

// The image as fixed by the contract (§2).
const (
	Basis         = 4000
	Funktionscode = 4
	KopfWoerter   = 10
	ParkStart     = 4010
	ParkWoerter   = 20
	RadStart      = 4030
	RadBlock      = 16
	MaxWindraeder = 20

	// MaxWoerterJeAnfrage is the Modbus limit of one FC4 read.
	MaxWoerterJeAnfrage = 125
	FrischeGrenzeS      = 180

	SchluesselPraefix = "wind."

	signaturEins  = 0x5650 // "VP"
	signaturZwei  = 0x5749 // "WI"
	pruefwertEins = 0x0102
	pruefwertZwei = 0x0304
	hauptVersion  = 1
	radBitWort    = 11
)

// Typ is a register type; the type maximum is "unknown" - never 0.
type Typ int

const (
	U16 Typ = iota
	U32
	S32
)

func (t Typ) woerter() int {
	if t == U16 {
		return 1
	}
	return 2
}

func (t Typ) ungueltig() int64 {
	switch t {
	case U16:
		return 0xFFFF
	case U32:
		return 0xFFFFFFFF
	}
	return 0x7FFFFFFF
}

// Sections of a field.
const (
	Park = "park"
	Rad  = "rad"
)

// Reasons a value is none (contract §8).
const (
	GrundGueltigkeit = "gueltigkeit"
	GrundUngueltig   = "ungueltig"
	GrundFremd       = "fremd"
)

// Reasons an image is not readable at all (contract §8).
const (
	GrundZuWenigWoerter = "zu_wenig_woerter"
	GrundSignaturFremd  = "signatur_fremd"
	GrundVersionFremd   = "version_fremd"
	GrundWortfolge      = "wortfolge_falsch"
	GrundAnzahl         = "anzahl_ungueltig"
)

// Feld is one field of the image.
type Feld struct {
	Abschnitt string
	Name      string
	Versatz   int
	Typ       Typ
	Art       string // gauge, state, counter
	Einheit   string
	Skala     float64
	KadenzS   int
	// DecktDurch names the validity bit that covers the field: in the head's
	// word for the park, in the block's own word for a turbine.
	DecktDurch string
	// Vokabular is the closed set of a state field (nil: none).
	Vokabular map[int64]bool
	// BeiAenderung: a changed value is sent at once.
	BeiAenderung bool
}

var (
	parkBits = []string{"werte_gueltig", "energie_gueltig", "vorgabe_netzbetreiber_gueltig", "vorgabe_direktvermarkter_gueltig"}
	radBits  = []string{"werte_gueltig", "zustand_gueltig", "stoerung_gueltig", "energie_gueltig"}

	// 0 is no state on purpose: a zeroed block never reads as one.
	zustaende = map[int64]bool{1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: true}
	gruende   = map[int64]bool{0: true, 1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: true}
)

// Felder is the image's one field table, in the order of the vectors file.
var Felder = []Feld{
	{Park, "leistung", 0, S32, "gauge", "W", 1, 60, "werte_gueltig", nil, false},
	{Park, "moegliche_leistung", 2, U32, "gauge", "W", 1, 60, "werte_gueltig", nil, false},
	{Park, "wind", 4, U16, "gauge", "m/s", 0.1, 60, "werte_gueltig", nil, false},
	{Park, "vorgabe_netzbetreiber", 5, U16, "gauge", "%", 0.1, 60, "vorgabe_netzbetreiber_gueltig", nil, false},
	{Park, "vorgabe_direktvermarkter", 6, U16, "gauge", "%", 0.1, 60, "vorgabe_direktvermarkter_gueltig", nil, false},
	{Park, "energie", 8, U32, "counter", "kWh", 10, 300, "energie_gueltig", nil, false},
	{Rad, "leistung", 0, S32, "gauge", "W", 1, 60, "werte_gueltig", nil, false},
	{Rad, "moegliche_leistung", 2, U32, "gauge", "W", 1, 60, "werte_gueltig", nil, false},
	{Rad, "wind", 4, U16, "gauge", "m/s", 0.1, 60, "werte_gueltig", nil, false},
	{Rad, "zustand", 5, U16, "state", "", 1, 60, "zustand_gueltig", zustaende, true},
	{Rad, "stoerung", 6, U32, "state", "", 1, 60, "stoerung_gueltig", nil, true},
	{Rad, "energie", 8, U32, "counter", "kWh", 10, 300, "energie_gueltig", nil, false},
	{Rad, "grund", 10, U16, "state", "", 1, 300, "zustand_gueltig", gruende, true},
}

// Punkt is the concrete point key of a field: wind.park.leistung,
// wind.rad[3].zustand.
func (f Feld) Punkt(n int) string {
	if f.Abschnitt == Park {
		return SchluesselPraefix + "park." + f.Name
	}
	return SchluesselPraefix + "rad[" + strconv.Itoa(n) + "]." + f.Name
}

// Vorlage is the catalog key: wind.rad[*].zustand.
func (f Feld) Vorlage() string {
	if f.Abschnitt == Park {
		return f.Punkt(0)
	}
	return SchluesselPraefix + "rad[*]." + f.Name
}

// Adresse is the register of the field of turbine n (from 1; the park has one).
func (f Feld) Adresse(n int) int {
	if f.Abschnitt == Park {
		return ParkStart + f.Versatz
	}
	return RadStart + (n-1)*RadBlock + f.Versatz
}

var punktMuster = regexp.MustCompile(`^wind\.(?:park\.([a-z0-9_]+)|rad\[(\d+|\*)]\.([a-z0-9_]+))$`)

// PunktTeile splits a point key into its field and turbine number; n -1 is the
// catalog template [*], 0 the park. ok=false: no point of this image.
func PunktTeile(punkt string) (f Feld, n int, ok bool) {
	m := punktMuster.FindStringSubmatch(punkt)
	if m == nil {
		return Feld{}, 0, false
	}
	abschnitt, name := Park, m[1]
	if m[2] != "" {
		abschnitt, name = Rad, m[3]
	}
	for _, c := range Felder {
		if c.Abschnitt != abschnitt || c.Name != name {
			continue
		}
		switch {
		case abschnitt == Park:
			return c, 0, true
		case m[2] == "*":
			return c, -1, true
		}
		k, err := strconv.Atoi(m[2])
		if err != nil || k < 1 || k > MaxWindraeder || strconv.Itoa(k) != m[2] {
			return Feld{}, 0, false
		}
		return c, k, true
	}
	return Feld{}, 0, false
}

// IstWindSchluessel: every key of the family starts with "wind.".
func IstWindSchluessel(punkt string) bool { return strings.HasPrefix(punkt, SchluesselPraefix) }

// PlaneAnfragen is the read plan for the announced number of turbines
// (contract §9): head and park first, then the turbine blocks. Blocks that
// touch share a request of at most 125 words; a block is never split, so one
// request never mixes two program cycles of one turbine.
func PlaneAnfragen(n int) []bildlaufzeit.Anfrage {
	out := []bildlaufzeit.Anfrage{{Start: Basis, Count: KopfWoerter + ParkWoerter}}
	for k := 0; k < n; k++ {
		start := RadStart + k*RadBlock
		if l := &out[len(out)-1]; l.Start+l.Count == start && l.Count+RadBlock <= MaxWoerterJeAnfrage {
			l.Count += RadBlock
			continue
		}
		out = append(out, bildlaufzeit.Anfrage{Start: start, Count: RadBlock})
	}
	return out
}
