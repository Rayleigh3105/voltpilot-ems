package biogasbild

import "strings"

// Segment is the answer to one read: the words from address Ab on.
type Segment struct {
	Ab      int
	Woerter []uint16
}

// Kopf is the readable head of an image.
type Kopf struct {
	VersionHaupt int
	VersionNeben int
	Zahlen       Zahlen
	Herzschlag   int
}

// Zahlen is how many blocks the head announces.
type Zahlen struct {
	Behaelter, Antriebe, Motoren int
}

// Wert is one field of one block read from an image.
type Wert struct {
	Punkt string
	Feld  Feld
	N     int
	// Roh is the number in the field's own unit (nil: no value, see Grund).
	Roh   *int64
	Grund string
	// Flags names the bits of a bitfield with a value: true or false, and
	// nil where the bitfield itself is none.
	Flags map[string]*bool
}

// Lesung is what one image says.
type Lesung struct {
	Ergebnis string
	Grund    string
	Kopf     *Kopf
	Werte    []Wert
}

func wortAn(segs []Segment, adr int) (uint16, bool) {
	for _, s := range segs {
		if adr >= s.Ab && adr < s.Ab+len(s.Woerter) {
			return s.Woerter[adr-s.Ab], true
		}
	}
	return 0, false
}

func hat(segs []Segment, ab, n int) bool {
	for a := ab; a < ab+n; a++ {
		if _, ok := wortAn(segs, a); !ok {
			return false
		}
	}
	return true
}

// KopfZahlen reads only the counts of an image's head; ok=false when the head
// is not readable or a count is out of range.
func KopfZahlen(segs []Segment) (Zahlen, bool) {
	l := Lies(segs)
	if l.Kopf == nil {
		return Zahlen{}, false
	}
	return l.Kopf.Zahlen, true
}

// Lies judges raw words in the order of contract §10: head, signature,
// version, word order, counts, then every block the counts announce must be
// there in full - never half an image.
func Lies(segs []Segment) Lesung {
	nicht := func(grund string, k *Kopf) Lesung {
		return Lesung{Ergebnis: ErgebnisNichtLesbar, Grund: grund, Kopf: k}
	}
	if !hat(segs, Basis, KopfWoerter) {
		return nicht(GrundZuWenigWoerter, nil)
	}
	w := func(a int) int64 { v, _ := wortAn(segs, a); return int64(v) }
	if w(3000) != signaturEins || w(3001) != signaturZwei {
		return nicht(GrundSignaturFremd, nil)
	}
	if int(w(3004))>>8 != hauptVersion {
		return nicht(GrundVersionFremd, nil)
	}
	if w(3002) != pruefwertEins || w(3003) != pruefwertZwei {
		return nicht(GrundWortfolge, nil)
	}
	z := Zahlen{int(w(3005)), int(w(3006)), int(w(3007))}
	if z.Behaelter > MaxBehaelter || z.Antriebe > MaxAntriebe || z.Motoren > MaxMotoren {
		return nicht(GrundAnzahl, nil)
	}
	kopf := &Kopf{VersionHaupt: int(w(3004)) >> 8, VersionNeben: int(w(3004)) & 0xFF, Zahlen: z,
		Herzschlag: int(w(3008))}
	if !hat(segs, Basis, KopfWoerter+GasWoerter) ||
		(z.Behaelter > 0 && !hat(segs, BehaelterStart, BehaelterBlock*z.Behaelter)) ||
		(z.Antriebe > 0 && !hat(segs, AntriebStart, AntriebBlock*z.Antriebe)) ||
		(z.Motoren > 0 && !hat(segs, MotorStart, MotorBlock*z.Motoren)) {
		return nicht(GrundZuWenigWoerter, kopf)
	}
	gueltig := uint16(w(3009))
	out := Lesung{Ergebnis: ErgebnisLesbar, Kopf: kopf}
	for _, f := range Felder {
		if f.Abschnitt == Gas {
			out.Werte = append(out.Werte, lies1(segs, f, 1, gueltig))
		}
	}
	for _, a := range []struct {
		abschnitt string
		n         int
	}{{Behaelter, z.Behaelter}, {Antrieb, z.Antriebe}, {Motor, z.Motoren}} {
		for k := 1; k <= a.n; k++ {
			for _, f := range Felder {
				if f.Abschnitt == a.abschnitt {
					out.Werte = append(out.Werte, lies1(segs, f, k, gueltig))
				}
			}
		}
	}
	return out
}

func lies1(segs []Segment, f Feld, n int, gueltigKopf uint16) Wert {
	v := Wert{Punkt: f.Punkt(n), Feld: f, N: n}
	if f.Abschnitt == Gas {
		v.N = 0
	}
	adr := f.Adresse(n)
	var roh int64
	for i := 0; i < f.Typ.woerter(); i++ {
		x, _ := wortAn(segs, adr+i)
		roh = roh<<16 | int64(x)
	}
	if f.Typ.vorzeichen() {
		bits := uint(16 * f.Typ.woerter())
		if roh >= 1<<(bits-1) {
			roh -= 1 << bits
		}
	}
	switch {
	case !gedeckt(segs, f, n, gueltigKopf):
		v.Grund = GrundGueltigkeit
	case roh == f.Typ.ungueltig():
		v.Grund = GrundUngueltig
	case f.Vokabular != nil && !f.Vokabular[roh]:
		v.Grund = GrundFremd
	case f.Bereich != nil && (roh < f.Bereich[0] || roh > f.Bereich[1]):
		v.Grund = GrundFremd
	default:
		r := roh
		v.Roh = &r
	}
	if f.Bits != nil {
		v.Flags = map[string]*bool{}
		for i, b := range f.Bits {
			if v.Roh == nil {
				v.Flags[b] = nil
				continue
			}
			x := *v.Roh>>uint(i)&1 == 1
			v.Flags[b] = &x
		}
	}
	return v
}

// gedeckt: a validity bit that is 0 - or whose word is the type maximum -
// leaves the covered words unknown, whatever they hold.
func gedeckt(segs []Segment, f Feld, n int, gueltigKopf uint16) bool {
	if f.DecktDurch == "" {
		return true
	}
	wort := gueltigKopf
	if f.Abschnitt != Gas {
		x, _ := wortAn(segs, Feld{Abschnitt: f.Abschnitt}.Adresse(n)+bitWort[f.Abschnitt])
		wort = x
	}
	if wort == 0xFFFF {
		return false
	}
	i := indexVon(bitListe(f.Abschnitt), f.DecktDurch)
	return i >= 0 && wort>>uint(i)&1 == 1
}

// LiesText reads one name: two ISO 8859-1 characters a word, high byte first,
// ending at the first 0 byte; nil is "none" (empty text).
func LiesText(w []uint16) *string {
	var b strings.Builder
text:
	for _, x := range w {
		for _, c := range []byte{byte(x >> 8), byte(x)} {
			if c == 0 {
				break text
			}
			b.WriteRune(rune(c))
		}
	}
	if b.Len() == 0 {
		return nil
	}
	s := b.String()
	return &s
}
