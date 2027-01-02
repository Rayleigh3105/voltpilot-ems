package suche

import (
	"context"
	"errors"
	"slices"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
)

// profilPorts are the ports the order's profiles listen on.
func (l *Lauf) profilPorts() []int {
	var out []int
	if !l.erkenner[geraetesuche.ErkennerProfil] {
		return nil
	}
	for _, b := range l.u.Baureihen {
		if !slices.Contains(out, b.Erkennung.Port) {
			out = append(out, b.Erkennung.Port)
		}
	}
	return out
}

type profilLesung struct {
	fc, unit       byte
	address, count int
}

// erkenneProfil asks the device for the checks of every profile on this port,
// each register once. A device that stops answering ends the recogniser.
func (l *Lauf) erkenneProfil(ctx context.Context, g *geraet, port int) (geraetesuche.Fund, bool) {
	if !g.offen[port] || !slices.Contains(l.profilPorts(), port) {
		return geraetesuche.Fund{}, false
	}
	mb := g.modbus(port)
	defer mb.schliesse()
	gelesen := map[profilLesung][]uint16{}
	stumm := map[byte]bool{} // unit id that did not answer
	lies := func(unit int, kind string, address, count int) []uint16 {
		key := profilLesung{fcHolding, byte(unit), address, count}
		if kind == "input" {
			key.fc = fcInput
		}
		if regs, ok := gelesen[key]; ok || stumm[key.unit] || ctx.Err() != nil {
			return regs
		}
		if len(gelesen) > 0 && !ruhe(ctx, l.u.Takt.profilRuhe()) {
			return nil
		}
		regs, err := mb.liesArt(ctx, g.budget(), key.fc, key.unit, uint16(address), uint16(count))
		var ausnahme *modbusAusnahme
		if err != nil && !errors.As(err, &ausnahme) {
			stumm[key.unit] = true
		}
		gelesen[key] = regs
		return regs
	}
	for _, b := range l.u.Baureihen {
		d := b.Erkennung
		if d.Port != port {
			continue
		}
		trifft := len(d.Checks) > 0
		for _, c := range d.Checks {
			regs := lies(d.UnitID, c.Kind, c.Address, c.Words())
			trifft = trifft && regs != nil && c.Matches(regs)
			if !trifft {
				break
			}
		}
		if !trifft {
			continue
		}
		text := func(t *geraeteprofil.TextRegister) string {
			if t == nil {
				return ""
			}
			return strings.TrimSpace(geraeteprofil.Text(lies(d.UnitID, t.Kind, t.Address, t.Count)))
		}
		modell := sauber(text(d.Model))
		if modell == "" {
			modell = b.Modell
		}
		sn := seriennr(text(d.Serial))
		unit := d.UnitID
		return geraetesuche.Fund{Schluessel: schluessel(geraetesuche.ErkennerProfil, sn, g, port),
			Erkenner: geraetesuche.ErkennerProfil, Art: b.Art, Hersteller: b.Hersteller, Modell: modell,
			Seriennummer: sn, Erkennung: geraetesuche.ErkennungSicher, Merkmale: []string{"geraeteprofil"},
			Vorlage: b.Vorlage,
			Verbindung: geraetesuche.Verbindung{Communication: geraeteprofil.Communication, IP: g.ip.String(),
				Port: port, UnitID: &unit}}, true
	}
	return geraetesuche.Fund{}, false
}
