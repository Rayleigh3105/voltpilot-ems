package wallbox

import (
	"math"
	"time"
)

// Modus is what the box wants from a wallbox.
type Modus int

const (
	// Keiner: nothing is commanded; a wallbox the box steered is given the
	// sheet's highest current and is enabled.
	Keiner Modus = iota
	Aus
	Laden
)

// Soll is one decision.
type Soll struct {
	Modus Modus
	// StromMa is the charging current for Laden.
	StromMa int
	// AusfallMa is the current the wallbox holds on its own once the box is
	// silent; 0 = it does not charge then.
	AusfallMa int
}

// Ist is what the box knows about the wallbox.
type Ist struct {
	// The failsafe the wallbox reports as active; nil = not read.
	AusfallMa, AusfallS *int
	// Gespeichert is the failsafe the box last made permanent in this wallbox.
	Gespeichert *Ausfallwert
	// What the box last wrote, and when; nil = nothing yet.
	StromMa *int
	Ein     *bool
	StromAm time.Time
	EinAm   time.Time
	// Offen: the wallbox holds a failsafe from before this run, so an earlier
	// one may have left it stopped or throttled.
	Offen bool
}

// Ausfallwert is a failsafe setting.
type Ausfallwert struct {
	Ma int
	S  int
}

// Auftrag is one register write.
type Auftrag struct {
	Register int
	Wert     uint16
	Rolle    string
}

// The roles of a write.
const (
	RolleAusfallStrom = "ausfall_strom"
	RolleAusfallZeit  = "ausfall_zeit"
	RolleSpeichern    = "ausfall_speichern"
	RolleStrom        = "strom"
	RolleFreigabe     = "freigabe"
)

// The current and the enable state are written again after this, so that they
// count as a sign of life even where reading alone does not, and a restarted
// wallbox takes them up again. It stays well below the failsafe time of a sheet.
const erneut = 20 * time.Second

// Ampere maps a power limit onto the current per phase, floored so the charge
// never exceeds it. Below the sheet's minimum it is 0: do not charge.
func (b Blatt) Ampere(kw float64, ceilingA ...*int) int {
	if math.IsNaN(kw) || kw <= 0 {
		return 0
	}
	ma := int(math.Min(float64(b.Stromgrenze.MaxMa), math.Floor(kw*1000/(float64(b.Phasen)*230))*1000))
	for _, c := range ceilingA {
		if c != nil {
			ma = min(ma, *c*1000)
		}
	}
	if ma < b.Stromgrenze.MinMa {
		return 0
	}
	return ma
}

// AusfallAus clamps a wanted failsafe current into what the wallbox takes;
// less than its minimum means it must not charge.
func (b Blatt) AusfallAus(ma int) int {
	if ma < b.Ausfall.MinMa {
		return 0
	}
	return min(ma, b.Ausfall.MaxMa)
}

// AusfallSteht reports whether the wallbox holds this failsafe, permanently.
func (b Blatt) AusfallSteht(ist Ist, ma int) bool {
	want := Ausfallwert{Ma: ma, S: b.Ausfall.ZeitS}
	return ist.AusfallMa != nil && *ist.AusfallMa == want.Ma && ist.AusfallS != nil && *ist.AusfallS == want.S &&
		ist.Gespeichert != nil && *ist.Gespeichert == want
}

// Naechster is the ONE write due now, nil when none is. The caller keeps the
// sheet's distance between writes.
//
// The order is the safety argument: the first current and start go out only
// after the wallbox holds the failsafe. Stopping and lowering never make a
// wallbox draw more, so on one that already runs a failsafe they do not wait
// for a changed one.
func (b Blatt) Naechster(ist Ist, soll Soll, now time.Time) *Auftrag {
	if soll.Modus == Keiner {
		if ist.StromMa == nil && ist.Ein == nil && !ist.Offen {
			return nil // never steered: nothing to give back
		}
		// Given back is the sheet's highest current: the wallbox bounds it by its
		// own setting and cable, and what stood before may be the box's own.
		if ist.StromMa == nil || *ist.StromMa != b.Stromgrenze.MaxMa {
			return b.strom(b.Stromgrenze.MaxMa)
		}
		if ist.Ein == nil || !*ist.Ein {
			return b.ein(true)
		}
		return nil
	}
	if ist.AusfallS != nil && *ist.AusfallS > 0 {
		if soll.Modus == Aus && (ist.Ein == nil || *ist.Ein) {
			return b.ein(false)
		}
		if soll.Modus == Laden && ist.StromMa != nil && soll.StromMa < *ist.StromMa {
			return b.strom(soll.StromMa)
		}
	}
	ausfall := b.AusfallAus(soll.AusfallMa)
	switch {
	case ist.AusfallMa == nil || *ist.AusfallMa != ausfall:
		return &Auftrag{b.Ausfall.StromRegister, uint16(ausfall), RolleAusfallStrom}
	case ist.AusfallS == nil || *ist.AusfallS != b.Ausfall.ZeitS:
		return &Auftrag{b.Ausfall.ZeitRegister, uint16(b.Ausfall.ZeitS), RolleAusfallZeit}
	case ist.Gespeichert == nil || *ist.Gespeichert != Ausfallwert{ausfall, b.Ausfall.ZeitS}:
		return &Auftrag{b.Ausfall.SpeichernRegister, 1, RolleSpeichern}
	}
	if soll.Modus == Aus {
		if ist.Ein == nil || *ist.Ein || now.Sub(ist.EinAm) >= erneut {
			return b.ein(false)
		}
		return nil
	}
	if ist.StromMa == nil || *ist.StromMa != soll.StromMa || now.Sub(ist.StromAm) >= erneut {
		return b.strom(soll.StromMa)
	}
	if ist.Ein == nil || !*ist.Ein || now.Sub(ist.EinAm) >= erneut {
		return b.ein(true)
	}
	return nil
}

func (b Blatt) strom(ma int) *Auftrag {
	return &Auftrag{b.Stromgrenze.Register, uint16(ma), RolleStrom}
}

func (b Blatt) ein(on bool) *Auftrag {
	v := b.FreigabeRegister.Aus
	if on {
		v = b.FreigabeRegister.Ein
	}
	return &Auftrag{b.FreigabeRegister.Register, uint16(v), RolleFreigabe}
}
