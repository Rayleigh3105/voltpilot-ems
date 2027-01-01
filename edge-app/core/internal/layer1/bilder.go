package layer1

import (
	"context"
	"encoding/json"
	"net"
	"strconv"
	"sync"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/bildlaufzeit"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/erzeugerbild"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbustcp"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
)

// The value images on the Go core (Edge Light and Edge Industrie run this one
// program): further input-register images of the plant controller - Biogas
// from 3000 (docs/contracts/v2/biogas-bild.md), Wind from 4000
// (wind-bild.md) - read once a minute, READ ONLY: the session below has no
// write call, and bildlaufzeit.Sitzung has none either.
//
// They report through the contracts that exist: samples on
// edge/measurements/samples, events on edge/events (frozen_source; the
// Erzeuger image reports restarts), receipts on edge/data-sources/poll and the
// plan's verdict merged into the one config status (messwerte.go). They own no
// topic.
//
// The controller is the one the Erzeuger image is bound to: the selection names
// a component, and the binding of erzeuger.go resolves it to a source.

// bildTakt paces a runtime; a controller is read when its minute is due.
const bildTakt = time.Second

// bildLeser is one image family's runtime on this box.
type bildLeser[Z comparable, B bildlaufzeit.Bild[Z]] struct {
	name string // in the box's log
	mu   sync.Mutex
	lz   bildlaufzeit.Laufzeit[Z, B]
	// fehler is the last failure class logged per controller.
	fehler map[string]string
}

// plane judges the image's part of a plan with the current binding.
func (l *bildLeser[Z, B]) plane(r *Runtime, k bildlaufzeit.Konfig) erzeugerbild.PlanStatus {
	r.erzMu.Lock()
	bindung := r.erzBindung()
	r.erzMu.Unlock()
	l.mu.Lock()
	defer l.mu.Unlock()
	st := l.lz.Plane(k, bindung)
	r.log.Info(l.name+": Messplan", "revision", k.Revision, "gelesen", len(st.Accepted), "abgelehnt", len(st.Rejected))
	return st
}

// run reads the planned controllers until ctx ends.
func (l *bildLeser[Z, B]) run(ctx context.Context, r *Runtime) {
	t := time.NewTicker(bildTakt)
	defer t.Stop()
	for {
		l.takt(ctx, r)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (l *bildLeser[Z, B]) takt(ctx context.Context, r *Runtime) {
	l.mu.Lock()
	runde := l.lz.Beginne(r.opts.Now())
	l.mu.Unlock()
	if runde == nil {
		return
	}
	antworten := make([]bildlaufzeit.ZielAntwort, len(runde.Ziele))
	for i, z := range runde.Ziele {
		antworten[i] = l.lz.LiesZiel(ctx, z, r.eingangSitzung)
	}
	l.mu.Lock()
	erg := l.lz.Beende(runde, antworten)
	l.mu.Unlock()
	for _, n := range erg.Nachrichten {
		raw, err := json.Marshal(n.Payload)
		if err != nil {
			continue
		}
		if err := r.bus.Publish(n.Topic, raw, false); err != nil {
			r.log.Warn(l.name+": Nachricht nicht auf den lokalen Bus", "topic", n.Topic, "err", err)
		}
	}
	l.protokoll(r, erg)
	r.erzBelege(erg.Belege)
}

// protokoll logs a controller's failure when its class changes and once when
// it reads again - not every minute, the box's log is a small RAM ring.
func (l *bildLeser[Z, B]) protokoll(r *Runtime, erg bildlaufzeit.Ergebnis) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.fehler == nil {
		l.fehler = map[string]string{}
	}
	for _, f := range erg.Fehlschlaege {
		if l.fehler[f.Ziel.Key] != f.Klasse {
			l.fehler[f.Ziel.Key] = f.Klasse
			r.log.Warn(l.name+": Lesung ohne Bild", "quelle", f.Ziel.DataSourceID, "grund", f.Klasse)
		}
	}
	for _, b := range erg.Belege {
		if _, da := l.fehler[b.Ziel.Key]; da && b.Requests > 0 {
			delete(l.fehler, b.Ziel.Key)
			r.log.Info(l.name+": Quelle wird wieder gelesen", "quelle", b.Ziel.DataSourceID)
		}
	}
}

// eingangSitzung opens one Modbus TCP session under the lane of the
// controller's address (a probe or another image of the same controller waits
// for it), after the LAN rule again at the opener.
func (r *Runtime) eingangSitzung(ctx context.Context, z erzeugerbild.Zielverbindung) (bildlaufzeit.Sitzung, func(), string) {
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
	return &eingangLeser{c: c}, func() { _ = c.Close(); release() }, ""
}

// eingangLeser is a Modbus session that can only read input registers.
type eingangLeser struct{ c *modbustcp.Client }

func (b *eingangLeser) LeseEingang(start, count int) ([]uint16, string) {
	w, err := b.c.ReadInput(uint16(start), uint16(count))
	switch {
	case err == nil:
		return w, ""
	case modbustcp.IsException(err):
		return nil, "no_answer"
	}
	return nil, erzFehlerklasse(err)
}
