package agent

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"net/netip"
	"sort"
	"strings"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche/suche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// Wiederfinden (S6, vp-edge-light-wlan-konzept §6) keeps the box's own
// READING working after an address change, not only the device search's
// report of one: in the WLAN way (relayd) the customer router hands out the
// addresses of the devices behind the box, and a lease can move at any time.
// geraetesuche/suche/wiederfinden.go already finds a moved, MAC-pinned device
// again and verifies it there by its own protocol; what happens here is the
// other half - adopting that confirmed address into the ONE configuration
// the box actually reads from (durably, on disk, republished so the running
// Layer 1 or the core's own poll picks it up immediately), logging it, and
// learning a MAC for a configured device that does not have one pinned yet
// (at setup through normalizeOptionalMAC, and retroactively here for devices
// configured before this existed).
//
// Never on an address or a MAC alone (AGENTS.md "Verträge und Identitäten"):
// the candidate suche.Lauf names is only ever something its OWN recogniser
// already confirmed there, in the normal probe/recognise pass, before
// anything here writes a single byte.
//
// On a PORTAL-managed plant the box writes nothing: its configuration is
// derived from the portal's push, and every local edit is refused
// (refuseIfPortalManaged). There the same findings - a learned MAC, a
// confirmed new address - travel to the portal in the heartbeat
// (component_apply.wiederfinden, cloud.WiederfindenMeldung), the portal
// adopts them into the component on an unambiguous MAC match, and the next
// push brings them back. Before this, the refused write was logged every two
// minutes and a device with a new DHCP lease was never found again (the
// Huawei dongle at Seegmüller, 07.12.2026).

// wiederfindenIntervall paces the watchdog; a var so a test can shrink it.
// Mostly a near-free single-IP ARP check (nudge + read, no sweep) - the full
// network search only ever runs when that check actually finds something
// wrong.
var wiederfindenIntervall = 2 * time.Minute

// wiederfindenEinzelsondeWartezeit is how long the single-IP check waits
// between its nudge and reading the ARP table for an answer.
var wiederfindenEinzelsondeWartezeit = 300 * time.Millisecond

// bekannteQuelle is one configured, network-reachable device with enough
// origin information to write an adopted address (or a newly learned MAC)
// back into the ONE store it actually came from. suche.Bekannt itself stays
// free of this - it only ever carries what the search needs (DP-3 A keeps it
// free of agent-internal plumbing).
type bekannteQuelle struct {
	b suche.Bekannt
	// id is "" for the one inverter selection, the source id otherwise.
	id string
	// portal: the plant's device configuration belongs to the portal, so the
	// findings are reported (cloud.WiederfindenMeldung), never written here.
	portal bool
	// entity is, on a portal-managed plant, the registry entity the device was
	// derived from - the component the portal changes. "" when none claims it
	// (then there is nothing to report it under).
	entity string
}

// schluessel names the device for the once-per-device WARN lines.
func (q bekannteQuelle) schluessel() string {
	switch {
	case q.entity != "":
		return "entity:" + q.entity
	case q.id == "":
		return "wechselrichter"
	}
	return "quelle:" + q.id
}

// wiederfindenQuellen lists the inverter selection and the additional
// sources - never the v2 entity registry itself: componentapply.Derive
// re-derives the selection and the sources FROM it on every push. On a
// portal-managed plant each entry also names the entity it was derived from,
// because that is where a finding has to go (wiederfindenMelden).
func (a *Agent) wiederfindenQuellen() []bekannteQuelle {
	portal := a.PortalManagedComponents()
	var invEntity string
	var srcEntities map[string]string
	if portal {
		invEntity, srcEntities = a.wiederfindenEntitaeten()
	}
	var out []bekannteQuelle
	if a.invStore != nil {
		if sel, ok, err := a.invStore.Load(); err == nil && ok && sel.Connection.IP != "" {
			out = append(out, bekannteQuelle{portal: portal, entity: invEntity, b: suche.Bekannt{
				Communication: sel.Communication, IP: sel.Connection.IP, Port: sel.Connection.Port,
				Serial: sel.Connection.Serial, UnitID: sel.Connection.MbSlaveID, Familie: sel.Family,
				Hersteller: sel.Brand, Modell: sel.Model, MAC: sel.Connection.MAC,
			}})
		}
	}
	for _, s := range a.ListSources() {
		if s.Connection.IP == "" {
			continue
		}
		out = append(out, bekannteQuelle{id: s.ID, portal: portal, entity: srcEntities[s.ID], b: suche.Bekannt{
			Communication: s.Communication, IP: s.Connection.IP, Port: s.Connection.Port,
			Serial: s.Connection.Serial, UnitID: s.Connection.MbSlaveID, Familie: s.Family,
			Hersteller: s.Brand, Modell: s.Model, Rolle: s.Role, MAC: s.Connection.MAC,
		}})
	}
	return out
}

// wiederfindenEntitaeten names the registry entity behind the inverter
// selection and behind each running source - by the same derivation that
// wrote them (componentapply.Plan.InverterEntity, sourceEntityIDs), never by
// order, label or address.
func (a *Agent) wiederfindenEntitaeten() (string, map[string]string) {
	a.entMu.Lock()
	reg := a.entRegistry
	a.entMu.Unlock()
	a.srcMu.Lock()
	running := append([]sources.Source(nil), a.srcs...)
	a.srcMu.Unlock()
	inv := ""
	if plan, err := a.deriveComponents(reg, running); err == nil {
		inv = plan.InverterEntity
	}
	return inv, a.sourceEntityIDs()
}

// wiederfindenUmgebung mirrors neueGeraetesuche's Edge Light environment
// (interfaces, routing table, ARP table, the UDP nudge), kept as its own copy
// rather than a shared refactor so the cloud-ordered search's existing,
// already-proven wiring stays untouched. netzSchnittstellen/netzRouten are
// the SAME test seams network.go already defines; netzNachbarn/netzAnstoss
// are their Wiederfinden-only siblings (agent.go) - a unit test sends nothing
// into a real network, same discipline throughout this package.
func (a *Agent) wiederfindenUmgebung() suche.Umgebung {
	u := suche.Umgebung{BoxArt: a.boxArt(), Dial: a.geraetesucheDial, Takt: a.netzTakt}
	if !geraetesuche.GoKern(u.BoxArt) {
		return u
	}
	u.Schnittstellen, u.Routen, u.Nachbarn = suche.SystemSchnittstellen, suche.SystemRouten, suche.SystemNachbarn
	u.Anstoss = func(_ context.Context, ip netip.Addr) error { return suche.UDPAnstoss(ip) }
	if a.netzSchnittstellen != nil {
		u.Schnittstellen = a.netzSchnittstellen
	}
	if a.netzRouten != nil {
		u.Routen = a.netzRouten
	}
	if a.netzNachbarn != nil {
		u.Nachbarn = a.netzNachbarn
	}
	if a.netzAnstoss != nil {
		u.Anstoss = a.netzAnstoss
	}
	return u
}

// startWiederfindenWatch ticks the watchdog; a no-op loop (cheap: nothing
// configured carries a pinned MAC and nothing is missing one) on the Docker
// box and on a freshly set up Edge Light box alike.
func (a *Agent) startWiederfindenWatch(ctx context.Context) {
	a.done.Add(1)
	go func() {
		defer a.done.Done()
		t := time.NewTicker(wiederfindenIntervall)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
			a.wiederfindenTick(ctx)
		}
	}()
}

// wiederfindenTick is one pass: learn a MAC for every configured device that
// does not have one yet, then - only if a single-IP check finds a pinned one
// missing - run ONE full search (the FULL Bekannt list, so every OTHER
// already-configured device stays excluded from re-probing, the "Ein-Client-
// Geräte" rule) and adopt what it confirms for each device found missing.
func (a *Agent) wiederfindenTick(ctx context.Context) {
	if !geraetesuche.GoKern(a.boxArt()) {
		return
	}
	quellen := a.wiederfindenQuellen()
	a.wiederfindenAbgleichen(quellen)
	if len(quellen) == 0 {
		return
	}
	u := a.wiederfindenUmgebung()
	if u.Schnittstellen == nil {
		return
	}
	var kaputt []bekannteQuelle
	for _, q := range quellen {
		if q.b.MAC == "" {
			a.wiederfindenLernen(ctx, u, q)
			continue
		}
		if ok, err := a.wiederfindenNochDa(ctx, u, q.b); err != nil || !ok {
			kaputt = append(kaputt, q)
			continue
		}
		a.wiederfindenWiederDa(q)
	}
	if len(kaputt) == 0 {
		return
	}
	u.Bekannt = a.geraetesucheBekannt()
	l, grund := suche.Neu(u, nil)
	if grund != "" {
		slog.Warn("wiederfinden: Suche konnte nicht starten", "grund", grund)
		return
	}
	aus := l.Suche(ctx)
	// The same ARP picture the sweep itself just populated - read once, after
	// the sweep, so every device's candidate comes from its OWN MAC, never
	// from matching by communication alone (two devices of the same kind
	// could otherwise be confused with each other on a simultaneous move).
	nachbarn, _ := u.Nachbarn()
	for _, q := range kaputt {
		a.wiederfindenAnwenden(q, aus.Funde, nachbarn)
	}
}

// wiederfindenNochDa is the cheap precheck: nudge exactly the configured
// address and read this run's own ARP answer for it - never a sweep, so a
// healthy device costs nothing beyond what a single ARP lookup always did.
// true when the pinned MAC answers there, or when nothing is pinned at all
// (nothing to doubt the address with).
func (a *Agent) wiederfindenNochDa(ctx context.Context, u suche.Umgebung, b suche.Bekannt) (bool, error) {
	mac := wiederfindenNormMAC(b.MAC)
	if mac == "" {
		return true, nil
	}
	ip, err := netip.ParseAddr(strings.TrimSpace(b.IP))
	if err != nil {
		return false, err
	}
	if err := wiederfindenSonde(ctx, u, ip); err != nil {
		return false, err
	}
	nachbarn, err := u.Nachbarn()
	if err != nil {
		return false, err
	}
	for _, n := range nachbarn {
		if n.IP == ip {
			return wiederfindenNormHW(n.MAC) == mac, nil
		}
	}
	return false, nil
}

// wiederfindenLernen tries to learn a MAC for a configured device that does
// not have one pinned yet, at its OWN configured address (never elsewhere -
// learning is not re-finding: without a MAC there is nothing yet to doubt the
// address with, so this never triggers the full search).
func (a *Agent) wiederfindenLernen(ctx context.Context, u suche.Umgebung, q bekannteQuelle) {
	if q.portal && !a.wiederfindenMacMeldbar(q) {
		return
	}
	ip, err := netip.ParseAddr(strings.TrimSpace(q.b.IP))
	if err != nil {
		return
	}
	if err := wiederfindenSonde(ctx, u, ip); err != nil {
		return
	}
	nachbarn, err := u.Nachbarn()
	if err != nil {
		return
	}
	for _, n := range nachbarn {
		if n.IP != ip {
			continue
		}
		mac := wiederfindenNormHW(n.MAC)
		if mac == "" {
			return
		}
		if q.portal {
			if a.wiederfindenMelden(cloud.WiederfindenMeldung{EntityID: q.entity, MAC: mac, IP: q.b.IP}) {
				slog.Info("wiederfinden: MAC fuer ein Geraet gelernt, dem Portal gemeldet",
					"communication", q.b.Communication, "ip", q.b.IP, "mac", mac, "entity", q.entity)
			}
			return
		}
		if err := a.wiederfindenUebernehmen(q, q.b.IP, mac); err != nil {
			a.wiederfindenWarnen(q, "wiederfinden: MAC konnte nicht hinterlegt werden",
				"communication", q.b.Communication, "ip", q.b.IP, "err", err)
			return
		}
		a.wiederfindenWiederDa(q)
		slog.Info("wiederfinden: MAC fuer ein eingerichtetes Geraet gelernt",
			"communication", q.b.Communication, "ip", q.b.IP, "mac", mac)
		return
	}
}

// wiederfindenSonde nudges one address and waits long enough for the ARP
// table to carry the answer, if there is one.
func wiederfindenSonde(ctx context.Context, u suche.Umgebung, ip netip.Addr) error {
	if u.Anstoss != nil {
		if err := u.Anstoss(ctx, ip); err != nil {
			return err
		}
	}
	select {
	case <-time.After(wiederfindenEinzelsondeWartezeit):
	case <-ctx.Done():
		return ctx.Err()
	}
	return nil
}

// wiederfindenAnwenden adopts the candidate THIS run's own Wiederfinden
// already confirmed for q - never on an address or a MAC alone, and never by
// matching communication alone either (two devices of the same kind must
// never be told apart by anything but their OWN MAC): q's pinned MAC first
// names the ONE address it answers under now in nachbarn, and only a Fund at
// EXACTLY that address, liest_box_schon and of the right communication,
// counts as confirmed. Without that the device is reported missing by
// staying out of the result, logged instead of repeating a stale "already
// reading" claim.
func (a *Agent) wiederfindenAnwenden(q bekannteQuelle, funde []geraetesuche.Fund, nachbarn []suche.Nachbar) {
	mac := wiederfindenNormMAC(q.b.MAC)
	var kandidatIP string
	for _, n := range nachbarn {
		if wiederfindenNormHW(n.MAC) == mac {
			kandidatIP = n.IP.String()
			break
		}
	}
	if kandidatIP == "" || kandidatIP == q.b.IP {
		a.wiederfindenWarnen(q, "wiederfinden: Geraet unter seiner MAC nirgends mehr gefunden",
			"communication", q.b.Communication, "ip", q.b.IP)
		return
	}
	for _, f := range funde {
		if !f.LiestBoxSchon || f.Verbindung.Communication != q.b.Communication || f.Verbindung.IP != kandidatIP {
			continue
		}
		if q.portal {
			a.wiederfindenAdresseMelden(q, mac, kandidatIP)
			return
		}
		if err := a.wiederfindenUebernehmen(q, kandidatIP, ""); err != nil {
			a.wiederfindenWarnen(q, "wiederfinden: Adresse konnte nicht uebernommen werden",
				"communication", q.b.Communication, "alte_ip", q.b.IP, "neue_ip", kandidatIP, "err", err)
			return
		}
		a.wiederfindenWiederDa(q)
		slog.Info("wiederfinden: Geraet unter neuer Adresse wiedergefunden, Lesen laeuft weiter",
			"communication", q.b.Communication, "alte_ip", q.b.IP, "neue_ip", kandidatIP)
		return
	}
	a.wiederfindenWarnen(q, "wiederfinden: MAC gefunden, aber die Identitaet dort nicht bestaetigt",
		"communication", q.b.Communication, "ip", q.b.IP, "kandidat", kandidatIP)
}

// wiederfindenAdresseMelden reports a confirmed new address of a device on a
// portal-managed plant. The box keeps reading the configured address until
// the portal's push names the new one: one writer of the Soll, as everywhere
// on such a plant.
func (a *Agent) wiederfindenAdresseMelden(q bekannteQuelle, mac, neueIP string) {
	if q.entity == "" {
		a.wiederfindenWarnen(q, "wiederfinden: Geraet unter neuer Adresse wiedergefunden, aber keiner Komponente im Portal zugeordnet",
			"communication", q.b.Communication, "alte_ip", q.b.IP, "neue_ip", neueIP)
		return
	}
	if a.wiederfindenMelden(cloud.WiederfindenMeldung{EntityID: q.entity, MAC: mac, IP: q.b.IP, NewIP: neueIP}) {
		slog.Info("wiederfinden: Geraet unter neuer Adresse wiedergefunden, dem Portal gemeldet",
			"communication", q.b.Communication, "alte_ip", q.b.IP, "neue_ip", neueIP, "entity", q.entity)
	}
}

// wiederfindenMacMeldbar is the gate before a MAC is learned for the portal.
// Three conditions, each one load-bearing:
//   - an entity claims the device (otherwise the report has no component);
//   - its communication keeps a MAC through the box's own normalization
//     (inverter.KeepsMAC) - any other MAC the portal stored would be dropped
//     again on the way back, and the box would learn and report it forever;
//   - the box is READING the device right now. A MAC sent to the portal is a
//     claim about which device answers at the configured address; only the
//     device's own fresh reading makes it a claim about THIS device rather
//     than whatever took the address over after a move (exactly the state at
//     Seegmüller, where the dongle had moved before anything was pinned).
func (a *Agent) wiederfindenMacMeldbar(q bekannteQuelle) bool {
	return q.entity != "" && inverter.KeepsMAC(q.b.Communication) && a.wiederfindenLiest(q)
}

// wiederfindenLiest reports whether the box has a fresh reading of the device:
// a source by its own staleness window (sourceFresh), the inverter by its last
// primary sample within the heartbeat's liveness window.
func (a *Agent) wiederfindenLiest(q bekannteQuelle) bool {
	now := time.Now()
	a.srcMu.Lock()
	defer a.srcMu.Unlock()
	if q.id == "" {
		return !a.lastPrimaryAt.IsZero() && now.Sub(a.lastPrimaryAt) <= entityHealthWindow
	}
	for _, s := range a.srcs {
		if s.ID == q.id {
			_, ok := a.sourceFresh(s, now)
			return ok
		}
	}
	return false
}

// wiederfindenMelden records one report for the heartbeat; true when it is
// new (so the caller logs it once, not every two minutes).
func (a *Agent) wiederfindenMelden(m cloud.WiederfindenMeldung) bool {
	a.wfMu.Lock()
	defer a.wfMu.Unlock()
	if a.wfMeldungen == nil {
		a.wfMeldungen = map[string]cloud.WiederfindenMeldung{}
	}
	if alt, ok := a.wfMeldungen[m.EntityID]; ok && alt == m {
		return false
	}
	a.wfMeldungen[m.EntityID] = m
	return true
}

// wiederfindenAbgleichen drops every report the pushed Soll has answered: a
// learned MAC once the device's configuration carries one, a new address once
// the configuration names it - and any report whose starting point is gone
// (the portal changed the address some other way, the device was deleted, the
// plant is box-managed again). What stays is sent again with every heartbeat,
// so a lost message or a portal that could not adopt yet costs nothing.
func (a *Agent) wiederfindenAbgleichen(quellen []bekannteQuelle) {
	aktuell := map[string]suche.Bekannt{}
	for _, q := range quellen {
		if q.portal && q.entity != "" {
			aktuell[q.entity] = q.b
		}
	}
	a.wfMu.Lock()
	defer a.wfMu.Unlock()
	for id, m := range a.wfMeldungen {
		b, ok := aktuell[id]
		if !ok || !wiederfindenMeldungOffen(m, b) {
			delete(a.wfMeldungen, id)
		}
	}
}

// wiederfindenMeldungOffen: does the configuration still stand where the
// report started, without what the report asks for?
func wiederfindenMeldungOffen(m cloud.WiederfindenMeldung, b suche.Bekannt) bool {
	if strings.TrimSpace(b.IP) != m.IP {
		return false
	}
	if m.NewIP == "" {
		return wiederfindenNormMAC(b.MAC) == ""
	}
	return wiederfindenNormMAC(b.MAC) == m.MAC
}

// wiederfindenMeldungen is the heartbeat's list (component_apply.wiederfinden),
// sorted by entity id so two heartbeats with the same reports carry the same
// bytes. nil when there is nothing to report.
func (a *Agent) wiederfindenMeldungen() []cloud.WiederfindenMeldung {
	a.wfMu.Lock()
	defer a.wfMu.Unlock()
	if len(a.wfMeldungen) == 0 {
		return nil
	}
	out := make([]cloud.WiederfindenMeldung, 0, len(a.wfMeldungen))
	for _, m := range a.wfMeldungen {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].EntityID < out[j].EntityID })
	return out
}

// wiederfindenWarnen logs a Wiederfinden WARN line once per device and text:
// the watchdog runs every two minutes, and the same refusal every two minutes
// buries everything else in the box's log (Befund 3, 26.11.2026). The device
// warns again once it was fine in between (wiederfindenWiederDa).
func (a *Agent) wiederfindenWarnen(q bekannteQuelle, msg string, args ...any) {
	key := q.schluessel() + "\n" + msg
	a.wfMu.Lock()
	if a.wfGewarnt == nil {
		a.wfGewarnt = map[string]bool{}
	}
	schon := a.wfGewarnt[key]
	a.wfGewarnt[key] = true
	a.wfMu.Unlock()
	if !schon {
		slog.Warn(msg, args...)
	}
}

// wiederfindenWiederDa marks a device as fine: it answers under its pinned MAC
// at its configured address, or its finding was just written. Its next
// failure warns again.
func (a *Agent) wiederfindenWiederDa(q bekannteQuelle) {
	prefix := q.schluessel() + "\n"
	a.wfMu.Lock()
	defer a.wfMu.Unlock()
	for key := range a.wfGewarnt {
		if strings.HasPrefix(key, prefix) {
			delete(a.wfGewarnt, key)
		}
	}
}

// wiederfindenUebernehmen writes a confirmed address (and, if not pinned yet,
// a learned MAC) back into the ONE store the device actually came from,
// republishing the retained config exactly as any other edit would (so the
// running Layer 1, or the core's own poll, picks it up without a restart).
// Box-managed plants only: a portal-managed one reports instead
// (wiederfindenMelden), and SetInverter/setSourceConnection keep their usual
// refuseIfPortalManaged gate for the rare tick that crosses a takeover.
func (a *Agent) wiederfindenUebernehmen(q bekannteQuelle, neueIP, neueMAC string) error {
	if q.id == "" {
		sel, ok, err := a.invStore.Load()
		if err != nil || !ok {
			return fmt.Errorf("inverter selection unavailable: %w", err)
		}
		req := inverter.SelectionRequest{Brand: sel.Brand, Model: sel.Model, Family: sel.Family, Connection: sel.Connection}
		req.Connection.IP = neueIP
		if req.Connection.MAC == "" && neueMAC != "" {
			req.Connection.MAC = neueMAC
		}
		_, err = a.SetInverter(req)
		return err
	}
	_, err := a.setSourceConnection(q.id, neueIP, neueMAC)
	return err
}

func wiederfindenNormMAC(s string) string {
	hw, err := net.ParseMAC(strings.TrimSpace(s))
	if err != nil {
		return ""
	}
	return hw.String()
}

func wiederfindenNormHW(hw net.HardwareAddr) string {
	if len(hw) == 0 {
		return ""
	}
	return hw.String()
}
