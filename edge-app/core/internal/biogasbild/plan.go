package biogasbild

// Anfrage is one FC4 read: Count words from Start.
type Anfrage struct {
	Start int
	Count int
}

// PlaneAnfragen is the read plan for an image with the announced counts
// (contract §8): the head and gas first, then every block the counts name.
// Blocks that touch are one request as long as it stays within 125 words;
// a block is never split, so one request never mixes two program cycles of
// the same block.
func PlaneAnfragen(z Zahlen) []Anfrage {
	bloecke := []Anfrage{{Basis, KopfWoerter + GasWoerter}}
	for _, b := range []struct{ start, block, n int }{
		{BehaelterStart, BehaelterBlock, z.Behaelter},
		{AntriebStart, AntriebBlock, z.Antriebe},
		{MotorStart, MotorBlock, z.Motoren},
	} {
		if b.n > 0 {
			bloecke = append(bloecke, Anfrage{b.start, b.block * b.n})
		}
	}
	var out []Anfrage
	for _, b := range bloecke {
		if n := len(out); n > 0 && out[n-1].Start+out[n-1].Count == b.Start &&
			out[n-1].Count+b.Count <= MaxWoerterJeAnfrage {
			out[n-1].Count += b.Count
			continue
		}
		out = append(out, b)
	}
	return out
}

// NamenAnfragen reads the names of the announced blocks (contract §7): a
// text is 16 words, texts that touch share a request of at most 7.
func NamenAnfragen(z Zahlen) []Anfrage {
	var adressen []int
	for i := 0; i < z.Behaelter; i++ {
		adressen = append(adressen, NamenStart+NamenBlock*i)
	}
	for j := 0; j < z.Antriebe; j++ {
		adressen = append(adressen, NamenStart+NamenBlock*(MaxBehaelter+j))
	}
	for k := 0; k < z.Motoren; k++ {
		adressen = append(adressen, NamenStart+NamenBlock*(MaxBehaelter+MaxAntriebe+k))
	}
	var out []Anfrage
	for _, a := range adressen {
		if n := len(out); n > 0 && out[n-1].Start+out[n-1].Count == a && out[n-1].Count/NamenBlock < MaxTexteJeAnfrage {
			out[n-1].Count += NamenBlock
			continue
		}
		out = append(out, Anfrage{a, NamenBlock})
	}
	return out
}

// WerteJeMinute is what a plan of every point of an image with these counts
// costs: per point 60 s / cadence values a minute.
func WerteJeMinute(z Zahlen) float64 {
	summe := 0.0
	for _, f := range Felder {
		n := 1
		switch f.Abschnitt {
		case Behaelter:
			n = z.Behaelter
		case Antrieb:
			n = z.Antriebe
		case Motor:
			n = z.Motoren
		}
		summe += float64(n) * 60 / float64(f.KadenzS)
	}
	return summe
}
