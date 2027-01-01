package windbild

import "git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"

// Kopf is the readable head of an image.
type Kopf struct {
	VersionHaupt int
	VersionNeben int
	Windraeder   int
	Herzschlag   int
}

// Wert is one field read from an image.
type Wert struct {
	Punkt string
	Feld  Feld
	N     int // 0: park
	// Roh is the number in the field's own unit (nil: no value, see Grund).
	Roh   *int64
	Grund string
}

// Lesung is what one image says; Grund is "" when it is readable.
type Lesung struct {
	Grund string
	Kopf  *Kopf
	Werte []Wert
}

// Lies judges raw words in the order of contract §8: head, signature, version,
// word order, count, then every block the count announces must be there in
// full - never half an image.
func Lies(segs []bildlaufzeit.Segment) Lesung {
	wort := func(a int) (uint16, bool) {
		for _, s := range segs {
			if a >= s.Ab && a < s.Ab+len(s.Woerter) {
				return s.Woerter[a-s.Ab], true
			}
		}
		return 0, false
	}
	hat := func(ab, n int) bool {
		for a := ab; a < ab+n; a++ {
			if _, ok := wort(a); !ok {
				return false
			}
		}
		return true
	}
	w := func(a int) int { v, _ := wort(a); return int(v) }
	if !hat(Basis, KopfWoerter) {
		return Lesung{Grund: GrundZuWenigWoerter}
	}
	if w(Basis) != signaturEins || w(Basis+1) != signaturZwei {
		return Lesung{Grund: GrundSignaturFremd}
	}
	version := w(Basis + 4)
	if version>>8 != hauptVersion {
		return Lesung{Grund: GrundVersionFremd}
	}
	if w(Basis+2) != pruefwertEins || w(Basis+3) != pruefwertZwei {
		return Lesung{Grund: GrundWortfolge}
	}
	n := w(Basis + 5)
	if n > MaxWindraeder {
		return Lesung{Grund: GrundAnzahl}
	}
	out := Lesung{Kopf: &Kopf{VersionHaupt: version >> 8, VersionNeben: version & 0xFF, Windraeder: n,
		Herzschlag: w(Basis + 8)}}
	if !hat(Basis, KopfWoerter+ParkWoerter) || !hat(RadStart, RadBlock*n) {
		out.Grund = GrundZuWenigWoerter
		return out
	}
	lies := func(f Feld, k int) {
		v := Wert{Punkt: f.Punkt(k), Feld: f, N: k}
		var roh int64
		for i := 0; i < f.Typ.woerter(); i++ {
			roh = roh<<16 | int64(w(f.Adresse(k)+i))
		}
		if f.Typ == S32 && roh >= 1<<31 {
			roh -= 1 << 32
		}
		bits, bitWort := parkBits, w(Basis+9)
		if f.Abschnitt == Rad {
			bits, bitWort = radBits, w(RadStart+(k-1)*RadBlock+radBitWort)
		}
		switch {
		case !gesetzt(bitWort, bits, f.DecktDurch):
			v.Grund = GrundGueltigkeit
		case roh == f.Typ.ungueltig():
			v.Grund = GrundUngueltig
		case f.Vokabular != nil && !f.Vokabular[roh]:
			v.Grund = GrundFremd
		default:
			v.Roh = &roh
		}
		out.Werte = append(out.Werte, v)
	}
	for _, f := range Felder {
		if f.Abschnitt == Park {
			lies(f, 0)
		}
	}
	for k := 1; k <= n; k++ {
		for _, f := range Felder {
			if f.Abschnitt == Rad {
				lies(f, k)
			}
		}
	}
	return out
}

// gesetzt: a validity word that is the type maximum covers nothing.
func gesetzt(wort int, bits []string, name string) bool {
	if wort == 0xFFFF {
		return false
	}
	for i, b := range bits {
		if b == name {
			return wort>>i&1 == 1
		}
	}
	return false
}
