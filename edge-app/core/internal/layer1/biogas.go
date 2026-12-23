package layer1

import (
	"context"
	"encoding/json"
	"net"
	"strconv"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/biogasbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbustcp"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
)

// The Biogas image on the Go core (Edge Light and Edge Industrie run this one
// program; docs/contracts/v2/biogas-bild.md): a second input-register image of
// the plant controller from 3000, read once a minute, READ ONLY - the session
// below has no write call, and Sitzung (internal/biogasbild) has none either.
//
// It reports through the contracts that exist: samples on
// edge/measurements/samples, events on edge/events (frozen_source; the
// Erzeuger image reports restarts), receipts on edge/data-sources/poll and the plan's verdict
// merged into the one config status (messwerte.go). It owns no topic.
//
// The controller is the one the Erzeuger image is bound to: the selection names
// a component, and the binding of erzeuger.go resolves it to a source.

// biogasTakt paces the runtime; a controller is read when its minute is due.
const biogasTakt = time.Second

// planeBiogas judges the biogas part of a plan with the current binding.
func (r *Runtime) planeBiogas(k biogasbild.Konfig) erzeugerbild.PlanStatus {
	r.erzMu.Lock()
	bindung := r.erzBindung()
	r.erzMu.Unlock()
	r.bioMu.Lock()
	defer r.bioMu.Unlock()
	st := r.bio.Plane(k, bindung)
	r.log.Info("Biogas-Bild: Messplan", "revision", k.Revision, "gelesen", len(st.Accepted), "abgelehnt", len(st.Rejected))
	return st
}

// runBiogas reads the planned controllers until ctx ends.
func (r *Runtime) runBiogas(ctx context.Context) {
	t := time.NewTicker(biogasTakt)
	defer t.Stop()
	for {
		r.biogasTakt(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (r *Runtime) biogasTakt(ctx context.Context) {
	r.bioMu.Lock()
	runde := r.bio.Beginne(r.opts.Now())
	r.bioMu.Unlock()
	if runde == nil {
		return
	}
	antworten := make([]biogasbild.ZielAntwort, len(runde.Ziele))
	for i, z := range runde.Ziele {
		antworten[i] = biogasbild.LiesZiel(ctx, z, r.biogasSitzung)
	}
	r.bioMu.Lock()
	erg := r.bio.Beende(runde, antworten)
	r.bioMu.Unlock()
	for _, n := range erg.Nachrichten {
		raw, err := json.Marshal(n.Payload)
		if err != nil {
			continue
		}
		if err := r.bus.Publish(n.Topic, raw, false); err != nil {
			r.log.Warn("Biogas-Bild: Nachricht nicht auf den lokalen Bus", "topic", n.Topic, "err", err)
		}
	}
	r.biogasProtokoll(erg)
	r.erzBelege(erg.Belege)
}

// biogasProtokoll logs a controller's failure when its class changes and once
// when it reads again - not every minute, the box's log is a small RAM ring.
func (r *Runtime) biogasProtokoll(erg biogasbild.Ergebnis) {
	r.bioMu.Lock()
	defer r.bioMu.Unlock()
	if r.bioFehler == nil {
		r.bioFehler = map[string]string{}
	}
	for _, f := range erg.Fehlschlaege {
		if r.bioFehler[f.Ziel.Key] != f.Klasse {
			r.bioFehler[f.Ziel.Key] = f.Klasse
			r.log.Warn("Biogas-Bild: Lesung ohne Bild", "quelle", f.Ziel.DataSourceID, "grund", f.Klasse)
		}
	}
	for _, b := range erg.Belege {
		if _, da := r.bioFehler[b.Ziel.Key]; da && b.Requests > 0 {
			delete(r.bioFehler, b.Ziel.Key)
			r.log.Info("Biogas-Bild: Quelle wird wieder gelesen", "quelle", b.Ziel.DataSourceID)
		}
	}
}

// biogasSitzung opens one Modbus TCP session under the lane of the
// controller's address (a probe or the Erzeuger image of the same controller
// waits for it), after the LAN rule again at the opener.
func (r *Runtime) biogasSitzung(ctx context.Context, z erzeugerbild.Zielverbindung) (biogasbild.Sitzung, func(), string) {
	q := z.Quelle
	addr := net.JoinHostPort(q.IP, strconv.Itoa(q.Port))
	if !probe.IsPrivateHost(q.IP) {
		return nil, func() {}, "unreachable"
	}
	release, frei := r.lanes.acquire(ctx, addr, r.opts.LaneWait)
	if !frei {
		return nil, func() {}, "timeout"
	}
	c, err := modbustcp.Dial(ctx, r.dialTCP, addr, byte(q.UnitID), r.opts.ConnectTimeout, r.opts.ReadTimeout)
	if err != nil {
		release()
		return nil, func() {}, erzFehlerklasse(err)
	}
	return &biogasLeser{c: c}, func() { _ = c.Close(); release() }, ""
}

// biogasLeser is a Modbus session that can only read input registers.
type biogasLeser struct{ c *modbustcp.Client }

func (b *biogasLeser) LeseEingang(start, count int) ([]uint16, string) {
	w, err := b.c.ReadInput(uint16(start), uint16(count))
	switch {
	case err == nil:
		return w, ""
	case modbustcp.IsException(err):
		return nil, "no_answer"
	}
	return nil, erzFehlerklasse(err)
}
