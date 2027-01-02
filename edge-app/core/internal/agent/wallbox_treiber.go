package agent

// Wallboxes without OCPP (catalog/wallboxes): READING is the Geräteprofil poll
// (geraeteprofil.go), STEERING is this file on that same connection, driven by
// the model's control sheet (internal/wallbox) and the same granted command the
// go-e executor follows. A model that is not unlocked never sees a write.

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/csms"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraeteprofil"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/goe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/lastmgmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/probe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/wallbox"
)

// wallboxSteuerung is what the box knows about one steered wallbox. It belongs
// to the connection's reader and is guarded by its mu.
type wallboxSteuerung struct {
	ist         wallbox.Ist
	geschrieben time.Time
	// stromBefohlen: the last current written came from a command, not from
	// giving the wallbox back.
	stromBefohlen bool
	// geprueft is the connection on which model and firmware were confirmed; a
	// new one may reach a restarted or exchanged wallbox.
	geprueft any
	// nachgesehen: the failsafe the wallbox already held was read once.
	nachgesehen bool
	hinweis     string
}

// wallboxBlatt is the control sheet of a wallbox component, by its template.
func wallboxBlatt(entityType, connection string) *wallbox.Blatt {
	if entityType != entities.TypeWallbox {
		return nil
	}
	var c struct {
		Vorlage string `json:"vorlage"`
	}
	if json.Unmarshal([]byte(connection), &c) != nil {
		return nil
	}
	b, ok := wallbox.ByVorlage(c.Vorlage)
	if !ok {
		return nil
	}
	return &b
}

// wallboxSteuerbar: the model is unlocked, both control switches are on and the
// device's measurement counts.
func (a *Agent) wallboxSteuerbar(g *profilGeraet) bool {
	if g.blatt == nil || g.blatt.Kennung == nil || !g.def.Counts() {
		return false
	}
	_, steuern := g.blatt.Darf()
	return steuern && a.Cfg.ControlEnabled && a.Cfg.ConsumerControlEnabled
}

// direktWallboxen counts the wallboxes without OCPP the box may steer. Each is
// one more share of the emergency power next to the station plugs.
func (a *Agent) direktWallboxen() int {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	n := 0
	for _, g := range a.gpGeraete {
		if a.wallboxSteuerbar(g) {
			n++
		}
	}
	return n
}

// safeConnectors is the number of charge points that share the emergency power.
func (a *Agent) safeConnectors(snap csms.Snapshot) int {
	return snap.ConnectorCount() + a.direktWallboxen()
}

// wallboxNurGemessen: a wallbox read by a Geräteprofil that does not hold the
// box's failsafe. The load management must not hand it budget; it stays house
// load.
func (a *Agent) wallboxNurGemessen(entityID string) bool {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	g := a.gpGeraete[entityID]
	return g != nil && g.entityType == entities.TypeWallbox && !g.bereit.Load()
}

// wallboxSichererStromMa is the current per phase the wallbox may draw while the
// box is silent: its share of the load management's safe default, lowered by the
// main fuse. ok=false while no safe default can be derived.
func (a *Agent) wallboxSichererStromMa(b *wallbox.Blatt) (int, bool) {
	if a.ocpp == nil {
		return 0, false
	}
	set := a.ocpp.currentSettings()
	total := a.safeConnectors(a.ocpp.srv.Snapshot())
	safe := lastmgmt.DeriveSafeDefault(set.GridLimitKw, effectiveMaxHouseLoad(set), total)
	if !safe.Computable {
		return 0, false
	}
	amps := math.Floor(safe.PerConnectorKw * 1000 / (float64(b.Phasen) * lastmgmt.FloorVoltageV))
	p := a.phaseProtection()
	p.mu.Lock()
	free, known := p.guard.SafeA()
	p.mu.Unlock()
	if known {
		amps = math.Min(amps, math.Floor(free/float64(total)))
	}
	return b.AusfallAus(int(amps) * 1000), true
}

// wallboxSoll turns the granted command into what this wallbox should do.
func (a *Agent) wallboxSoll(g *profilGeraet, cmd goe.Command) wallbox.Soll {
	safe, ok := a.wallboxSichererStromMa(g.blatt)
	if cmd.Stale || !ok {
		return wallbox.Soll{Modus: wallbox.Keiner}
	}
	soll := wallbox.Soll{Modus: wallbox.Aus, AusfallMa: safe}
	if cmd.OnOff != nil && !*cmd.OnOff {
		return soll
	}
	var ma int
	switch {
	case cmd.SetpointKw != nil:
		ma = g.blatt.Ampere(*cmd.SetpointKw, cmd.MaxCurrentA, cmd.MaxThreePhaseA)
	case cmd.OnOff != nil:
		ma = g.blatt.Ampere(math.Inf(1), cmd.MaxCurrentA, cmd.MaxThreePhaseA)
	default:
		return wallbox.Soll{Modus: wallbox.Keiner}
	}
	// A wallbox the load management has no allocation for gets at most its
	// emergency share: nothing else bounds it against the connection.
	if _, managed := a.WallboxCapKw(g.entityID); !managed {
		ma = min(ma, safe)
	}
	if ma >= g.blatt.Stromgrenze.MinMa {
		soll.Modus, soll.StromMa = wallbox.Laden, ma
	}
	return soll
}

func (a *Agent) wallboxGeraete() []*profilGeraet {
	a.gpMu.Lock()
	defer a.gpMu.Unlock()
	var out []*profilGeraet
	for _, g := range a.gpGeraete {
		if g.blatt != nil {
			out = append(out, g)
		}
	}
	return out
}

// steuereWallbox writes at most one register.
func (a *Agent) steuereWallbox(ctx context.Context, g *profilGeraet, now time.Time) {
	if !a.wallboxSteuerbar(g) {
		g.bereit.Store(false)
		return
	}
	// now is when the pass was started; the reads before a write take seconds.
	beginn := time.Now()
	jetzt := func() time.Time { return now.Add(time.Since(beginn)) }
	cmd := a.wallboxCommandFor(g.entityID)
	soll := a.wallboxSoll(g, cmd)
	g.mu.Lock()
	defer g.mu.Unlock()
	s := &g.steuer
	// Never steered and nothing to do: after the one look at the failsafe, not
	// even a read beyond the profile's.
	if s.nachgesehen && soll.Modus == wallbox.Keiner && s.ist.StromMa == nil && s.ist.Ein == nil && !s.ist.Offen {
		g.bereit.Store(false)
		return
	}
	b := g.blatt
	err := a.pruefeGeraet(ctx, g)
	if err == nil {
		err = a.liesAusfall(ctx, g)
	}
	if err != nil {
		g.bereit.Store(false)
		notiereWallbox(g, err.Error())
		return
	}
	notiereWallbox(g, "")
	if !s.nachgesehen {
		// A running failsafe was set by an earlier run of the box (a restart, a
		// changed connection), which may have left the wallbox stopped.
		s.nachgesehen, s.ist.Offen = true, *s.ist.AusfallS > 0
	}
	ausfall := b.AusfallAus(soll.AusfallMa)
	if soll.Modus != wallbox.Keiner {
		g.bereit.Store(b.AusfallSteht(s.ist, ausfall))
	}
	a.meldeRueckmeldung(ctx, g, soll, now)
	auftrag := b.Naechster(s.ist, soll, jetzt())
	abstand := time.Duration(b.Anschluss.SchreibAbstandS) * time.Second
	if auftrag == nil || jetzt().Sub(s.geschrieben) < abstand {
		return
	}
	err = a.schreibe(ctx, g, auftrag.Register, auftrag.Wert)
	// Also after a failure: the wallbox may have received it.
	am := jetzt()
	s.geschrieben = am
	if err != nil {
		notiereWallbox(g, err.Error())
		if soll.Modus != wallbox.Keiner {
			a.publiziereRueckmeldung(g, soll.Modus, false, now)
		}
		return
	}
	slog.Info("Wallbox: Register geschrieben", "entity", g.entityID, "rolle", auftrag.Rolle,
		"register", auftrag.Register, "wert", auftrag.Wert)
	switch auftrag.Rolle {
	case wallbox.RolleSpeichern:
		s.ist.Gespeichert = &wallbox.Ausfallwert{Ma: ausfall, S: b.Ausfall.ZeitS}
	case wallbox.RolleStrom:
		v := int(auftrag.Wert)
		s.ist.StromMa, s.ist.StromAm = &v, am
		s.stromBefohlen = soll.Modus == wallbox.Laden
		a.noteWallboxSetting(g.entityID, cmd, v/1000, 0)
	case wallbox.RolleFreigabe:
		on := int(auftrag.Wert) == b.FreigabeRegister.Ein
		s.ist.Ein, s.ist.EinAm = &on, am
		if !on {
			a.noteWallboxSetting(g.entityID, cmd, 0, 0)
		}
	}
}

// pruefeGeraet confirms series and firmware before anything is written.
func (a *Agent) pruefeGeraet(ctx context.Context, g *profilGeraet) error {
	s := &g.steuer
	if g.client != nil && s.geprueft == any(g.client) {
		return nil
	}
	b := g.blatt
	produkt, err := a.liesU32(ctx, g, b.Kennung.Register)
	if err != nil {
		return err
	}
	if !b.Passt(produkt) {
		return fmt.Errorf("Das Gerät ist keine %s %s (Produktkennung %d)", b.Hersteller, b.Modell, produkt)
	}
	fw, err := a.liesU32(ctx, g, b.Firmware.Register)
	if err != nil {
		return err
	}
	if !b.FirmwareReicht(fw) {
		return fmt.Errorf("Die Firmware der Wallbox ist älter als %s", b.Firmware.Mindestens)
	}
	s.geprueft = g.client
	s.ist.Gespeichert = nil
	return nil
}

// liesAusfall reads the failsafe the wallbox reports as active.
func (a *Agent) liesAusfall(ctx context.Context, g *profilGeraet) error {
	s := &g.steuer
	s.ist.AusfallMa, s.ist.AusfallS = nil, nil
	ma, err := a.liesU32(ctx, g, g.blatt.Ausfall.StromRueck)
	if err != nil {
		return err
	}
	sek, err := a.liesU32(ctx, g, g.blatt.Ausfall.ZeitRueck)
	if err != nil {
		return err
	}
	m, t := int(ma), int(sek)
	s.ist.AusfallMa, s.ist.AusfallS = &m, &t
	return nil
}

// meldeRueckmeldung judges what was last written for the command's mode: the
// charging current, or for a stop the charging state. While nothing is written
// or readable for it, nothing is published; false means the wallbox contradicts.
func (a *Agent) meldeRueckmeldung(ctx context.Context, g *profilGeraet, soll wallbox.Soll, now time.Time) {
	s := &g.steuer
	if s.ist.Ein == nil {
		return
	}
	switch {
	case soll.Modus == wallbox.Aus && !*s.ist.Ein:
		if v, err := a.liesU32(ctx, g, g.blatt.Zustand.Register); err == nil {
			a.publiziereRueckmeldung(g, soll.Modus, int(v) != g.blatt.Zustand.Laedt, now)
		}
	case soll.Modus == wallbox.Laden && *s.ist.Ein && s.stromBefohlen:
		// The wallbox reports the lower of our figure and its own cable limit.
		if v, err := a.liesU32(ctx, g, g.blatt.Stromgrenze.RueckRegister); err == nil {
			a.publiziereRueckmeldung(g, soll.Modus, v > 0 && int(v) <= *s.ist.StromMa, now)
		}
	}
}

func (a *Agent) publiziereRueckmeldung(g *profilGeraet, modus wallbox.Modus, match bool, now time.Time) {
	if a.Bus == nil {
		return
	}
	mode := "charge"
	if modus == wallbox.Aus {
		mode = "pause"
	}
	raw, _ := json.Marshal(map[string]any{
		"schema_version": "1.0", "entity_id": g.entityID, "ts": now.UTC().Format(time.RFC3339),
		"adapter": geraeteprofil.Communication, "mode": mode, "control_enabled": true,
		"all_match": match,
	})
	if err := a.Bus.Publish(entities.ReadbackTopic(g.entityID), raw, false); err != nil {
		slog.Warn("Wallbox: Rückmeldung nicht veröffentlicht", "entity", g.entityID, "err", err)
	}
}

// liesU32 reads one 32-bit value; caller holds g.mu.
func (a *Agent) liesU32(ctx context.Context, g *profilGeraet, register int) (uint32, error) {
	r := geraeteprofil.Request{Kind: "holding", Address: register, Count: 2}
	answers, err := a.frage(ctx, g, []geraeteprofil.Request{r})
	regs, ok := answers[r]
	if !ok || len(regs) != 2 {
		if err == nil {
			err = fmt.Errorf("Register %d ohne Antwort", register)
		}
		return 0, err
	}
	return uint32(regs[0])<<16 | uint32(regs[1]), nil
}

// schreibe writes one register, keeping the profile's distance between
// requests; caller holds g.mu and has just read from the wallbox.
func (a *Agent) schreibe(ctx context.Context, g *profilGeraet, register int, wert uint16) error {
	if g.client == nil {
		return fmt.Errorf("keine Verbindung")
	}
	if err := a.warte(ctx, g); err != nil {
		return err
	}
	err := g.client.WriteSingleRegister(uint16(register), wert)
	g.zuletzt = time.Now()
	if err != nil {
		_ = g.client.Close()
		g.client = nil
		return fmt.Errorf("Register %d schreiben: %w", register, err)
	}
	return nil
}

func notiereWallbox(g *profilGeraet, text string) {
	if text == g.steuer.hinweis {
		return
	}
	g.steuer.hinweis = text
	if text != "" {
		slog.Warn("Wallbox: wird nicht gesteuert", "entity", g.entityID, "grund", text)
	}
}

// pruefeSteuerung is the check stage of a connection test: it writes the active
// failsafe current back unchanged, which starts no failsafe (the timeout does)
// and changes nothing at the wallbox. nil without error = the model is not
// checked; caller holds g.mu.
func (a *Agent) pruefeSteuerung(ctx context.Context, g *profilGeraet) (*probe.Switched, error) {
	b := g.blatt
	if b == nil || b.Kennung == nil {
		return nil, nil
	}
	if pruefen, _ := b.Darf(); !pruefen {
		return nil, nil
	}
	if !a.Cfg.ControlEnabled || !a.Cfg.ConsumerControlEnabled {
		return nil, fmt.Errorf("Die Steuerung ist an der Box ausgeschaltet")
	}
	if err := a.pruefeGeraet(ctx, g); err != nil {
		return nil, err
	}
	if wait := time.Duration(b.Anschluss.SchreibAbstandS)*time.Second - time.Since(g.steuer.geschrieben); wait > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(wait):
		}
	}
	vorher, err := a.liesU32(ctx, g, b.Ausfall.StromRueck)
	if err != nil {
		return nil, err
	}
	if vorher > math.MaxUint16 {
		return nil, fmt.Errorf("Ausfallstrom %d ist nicht zurückschreibbar", vorher)
	}
	if err := a.schreibe(ctx, g, b.Ausfall.StromRegister, uint16(vorher)); err != nil {
		return nil, err
	}
	g.steuer.geschrieben = time.Now()
	out := &probe.Switched{Written: int(vorher)}
	if nachher, err := a.liesU32(ctx, g, b.Ausfall.StromRueck); err == nil {
		v, gleich := int(nachher), nachher == vorher
		out.Readback, out.ReadbackMatches = &v, &gleich
	}
	return out, nil
}
