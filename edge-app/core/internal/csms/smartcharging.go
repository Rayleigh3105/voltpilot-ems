package csms

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"
)

// This file is the ORCHESTRATION of the Smart-Charging side: commissioning a
// station (read what it can do, then install the two permanent profiles) and
// pushing the live allocation. It speaks plain types only; the wire mapping is
// in ocppmap.go and every rule it applies is in profiles.go.

// ErrNotConnected is returned when a station is not on the websocket. It is a
// normal, expected state (a station reboots, a cable is unplugged), so it is
// its own error rather than a generic failure.
var ErrNotConnected = errors.New("die Ladesäule ist zurzeit nicht verbunden")

// ErrDisabled is returned when the feature flag is off.
var ErrDisabled = errors.New("die Ladepunkt-Anbindung ist nicht eingeschaltet")

// Commission prepares a station for load management, in the order that makes
// each step safe:
//
//  1. ASK what it can do (GetConfiguration) — never assume;
//  2. ask for meter values at a useful cadence — without measurements the
//     whole thing is blind;
//  3. block with a zero cap while reconciling foreign profile stacks;
//  4. install the safe default, then replace the whole-station cap.
//
// ⚠ Step 4 is what makes the box's own death harmless, so it runs after EVERY
// reboot of the station, not once at pairing: a station that rebooted may have
// lost its profiles, and a station whose site limits changed must learn the
// new ones. A reconnect without a reboot is no reason (W-07).
//
// Step 3 runs once per takeover (W-08): a retry after a failure, or new
// site limits in the same boot, resume behind it. The foreign stack is gone
// by then, and capping a charging car at 0 W on every attempt is what kept a
// slow station's car interrupted. A reconnect that announces itself with a
// BootNotification (a go-e does so on every connect) is no new takeover
// either: see stackStillOurs.
//
// A failure is recorded and RETURNED — it never leaves the station looking
// commissioned. Step 2 is best-effort on purpose: a firmware that refuses the
// meter-interval key still charges, and refusing to command it over that
// would be the tail wagging the dog.
func (s *Server) Commission(ctx context.Context, chargerID string, maxKw, defaultKw float64, meterInterval time.Duration) error {
	s.profileMu.Lock()
	defer s.profileMu.Unlock()
	if math.IsNaN(maxKw) || math.IsInf(maxKw, 0) || maxKw < 0 || math.IsNaN(defaultKw) || math.IsInf(defaultKw, 0) || defaultKw < 0 {
		return errors.New("Ungültige Sicherheitsgrenzen")
	}
	defaultKw = math.Min(defaultKw, maxKw)
	t, err := s.liveTransport(chargerID)
	if err != nil {
		s.recordCommission(chargerID, nil, nil, err)
		return err
	}
	now := s.opts.Now()
	s.mu.Lock()
	var bootedAt time.Time
	if c, ok := s.chargers[chargerID]; ok {
		bootedAt = c.BootedAt
	}
	var identity string
	var connectedAt time.Time
	if c, ok := s.chargers[chargerID]; ok {
		identity = c.bootIdentity()
		connectedAt = c.ConnectedAt
	}
	owned, ownedAuthSig := s.stackStillOurs(chargerID, bootedAt, connectedAt, identity, now)
	s.mu.Unlock()
	// Previous acknowledgements are no evidence for this connection/setup.
	s.recordCommission(chargerID, nil, nil, commissionRunningError())

	values, unknown, err := t.getConfiguration(ctx, chargerID, CapabilityKeys())
	if err != nil {
		e := withCode(NoteCapabilitiesAbsent, fmt.Errorf("die Ladesäule hat ihre Fähigkeiten nicht gemeldet: %w", err))
		s.recordCommission(chargerID, nil, nil, e)
		return e
	}
	caps := ParseCapabilities(values, unknown)
	s.mu.Lock()
	if c, ok := s.chargers[chargerID]; ok {
		c.Capabilities = caps
	}
	s.mu.Unlock()

	if e := unusableCapabilities(caps); e != nil {
		s.recordCommission(chargerID, nil, nil, e)
		return e
	}
	maximum, err := s.stationProfile(chargerID, 0, MaxProfile(maxKw, now))
	if err != nil {
		s.recordCommission(chargerID, nil, nil, err)
		return err
	}
	fallback, err := s.stationProfile(chargerID, 0, DefaultProfile(defaultKw, now))
	if err != nil {
		s.recordCommission(chargerID, nil, nil, err)
		return err
	}
	maxKw, defaultKw = maximum.LimitKw, fallback.LimitKw
	authSig := s.control.SafetyKey()
	// The authorization keys are persistent station settings: behind a
	// station that is still ours, with the same policy, they are not sent
	// again (a go-e re-sent about nine of them on every reconnect).
	if !owned || ownedAuthSig != authSig {
		if err := s.configureAuthorization(ctx, t, chargerID); err != nil {
			s.recordCommission(chargerID, nil, nil, err)
			return err
		}
		if owned {
			s.mu.Lock()
			if o, ok := s.stackOwned[chargerID]; ok {
				o.authSig = authSig
				s.stackOwned[chargerID] = o
			}
			s.mu.Unlock()
		}
	}

	// Best-effort: measurements make the loop see, but a firmware that refuses
	// the key still charges.
	if meterInterval > 0 {
		secs := int(meterInterval / time.Second)
		if _, err := t.changeConfiguration(ctx, chargerID, KeyMeterValueSampleInterval, fmt.Sprint(secs)); err != nil {
			s.log.Info("Ladesäule nimmt den Messtakt nicht an — es wird mit ihrer eigenen Kadenz gearbeitet",
				"charge_point_id", chargerID, "err", err)
		}
		s.configureSampledData(ctx, t, chargerID)
	}

	// Take ownership of the entire profile stack under a temporary zero cap.
	// Old foreign IDs, connector-specific defaults and higher Tx stacks must
	// not survive commissioning and defeat the 120-second fallback later.
	// Once per takeover (stackStillOurs): behind it the stack holds only our own profiles.
	if !owned {
		guard := maximum
		guard.LimitKw, guard.LimitA = 0, 0
		guard.StackLevel = caps.MaxStackLevel
		if st, err := t.setChargingProfile(ctx, chargerID, 0, guard); err != nil {
			e := withCode(NoteStationRefused, fmt.Errorf("die Höchstgrenze konnte nicht hinterlegt werden: %w", err))
			s.recordCommission(chargerID, nil, nil, e)
			return e
		} else if st != "Accepted" {
			e := withCode(NoteStationRefused, fmt.Errorf("die Ladesäule hat die Höchstgrenze abgelehnt (%s)", st))
			s.recordCommission(chargerID, nil, nil, e)
			return e
		}
		for _, purpose := range []string{PurposeTx, PurposeTxDefault} {
			if err := t.clearProfilePurpose(ctx, chargerID, purpose); err != nil {
				s.recordCommission(chargerID, nil, nil, err)
				return err
			}
		}
		s.mu.Lock()
		for key := range s.txSent {
			if strings.HasPrefix(key, chargerID+"#") {
				delete(s.txSent, key)
			}
		}
		s.stackOwned[chargerID] = stackOwnership{bootedAt: bootedAt, takenAt: now, identity: identity, authSig: authSig}
		s.mu.Unlock()
	}

	if st, err := t.setChargingProfile(ctx, chargerID, 0, fallback); err != nil {
		e := withCode(NoteStationRefused, fmt.Errorf("das Sicherheitsprofil konnte nicht hinterlegt werden: %w", err))
		s.recordCommission(chargerID, &maxKw, nil, e)
		return e
	} else if st != "Accepted" {
		e := withCode(NoteStationRefused, fmt.Errorf("die Ladesäule hat das Sicherheitsprofil abgelehnt (%s)", st))
		s.recordCommission(chargerID, &maxKw, nil, e)
		return e
	}
	// There are no Tx profiles left and the freshly installed connector-0
	// default bounds every plug while the old Max stack is replaced.
	if err := t.clearProfilePurpose(ctx, chargerID, PurposeMax); err != nil {
		s.recordCommission(chargerID, nil, nil, err)
		return err
	}
	if st, err := t.setChargingProfile(ctx, chargerID, 0, maximum); err != nil || st != "Accepted" {
		e := withCode(NoteStationRefused, fmt.Errorf("die Höchstgrenze wurde nicht bestätigt (%s): %v", st, err))
		s.recordCommission(chargerID, nil, &defaultKw, e)
		return e
	}

	// Separate best-effort inventory: a station that refuses the OCPP empty-key
	// form is still safely commissioned from the targeted capability read. The
	// full answer (when supported) is retained by the protocol journal and
	// normalized in the cloud; failure cannot unwind already-installed failsafes.
	inventory, _, err := t.getConfiguration(ctx, chargerID, InventoryKeys())
	if err != nil {
		s.log.Info("Ladesäule lehnt die vollständige Konfigurationsinventur ab — Sicherheitsprofile bleiben aktiv",
			"charge_point_id", chargerID, "err", err)
	}
	s.readPhaseSwitch(ctx, t, chargerID, inventory)

	s.recordCommission(chargerID, &maxKw, &defaultKw, nil)
	s.log.Info("Ladesäule eingerichtet",
		"charge_point_id", chargerID, "max_kw", maxKw, "default_kw", defaultKw)
	return nil
}

// readPhaseSwitch records whether the station can switch to one phase. The
// inventory usually answers it; a station that refused the inventory is asked
// for the one key, but only where the operator allowed switching. Best-effort:
// the safety profiles are already installed, and unknown means "no switching".
func (s *Server) readPhaseSwitch(ctx context.Context, t *transport, chargerID string, inventory map[string]string) {
	supported := ParsePhaseSwitch(inventory)
	if supported == nil && s.switchingAllowed(chargerID) {
		values, _, err := t.getConfiguration(ctx, chargerID, []string{KeyPhaseSwitch})
		if err != nil {
			s.log.Info("Ladesäule meldet nicht, ob sie auf eine Phase umschalten kann — sie lädt weiter dreiphasig",
				"charge_point_id", chargerID, "err", err)
		}
		supported = ParsePhaseSwitch(values)
	}
	s.mu.Lock()
	if c, ok := s.chargers[chargerID]; ok {
		c.Capabilities.PhaseSwitch = supported
	}
	s.mu.Unlock()
}

// RefreshPhaseSwitch asks a connected station for KeyPhaseSwitch again: for a
// switch the operator allowed after the station was set up, which changes no
// safety profile and therefore triggers no new commissioning.
func (s *Server) RefreshPhaseSwitch(ctx context.Context, chargerID string) error {
	s.profileMu.Lock()
	defer s.profileMu.Unlock()
	t, err := s.liveTransport(chargerID)
	if err != nil {
		return err
	}
	values, _, err := t.getConfiguration(ctx, chargerID, []string{KeyPhaseSwitch})
	if err != nil {
		return err
	}
	supported := ParsePhaseSwitch(values)
	s.mu.Lock()
	if c, ok := s.chargers[chargerID]; ok {
		c.Capabilities.PhaseSwitch = supported
	}
	s.mu.Unlock()
	return nil
}

// switchingAllowed reports whether the operator allowed one-phase charging on
// any connector of this station.
func (s *Server) switchingAllowed(chargerID string) bool {
	for _, e := range s.ControlPolicy().Electrical {
		if e.ChargePointID == chargerID && e.PhaseSwitching {
			return true
		}
	}
	return false
}

// SampledDataLists is WHAT commissioning asks a station to meter (W-06), most
// complete first. The cadence alone is not enough: many stations meter only
// the energy register by default, and without a power value the loop is
// blind. A station rejects the whole list when it lacks one measurand (an AC
// station rarely knows the car's SoC; MeterValuesSampledDataMaxLength may be
// short), so every refusal is answered with the next, shorter list.
var SampledDataLists = []string{
	"Power.Active.Import,Energy.Active.Import.Register,Current.Import,Voltage,SoC",
	"Power.Active.Import,Energy.Active.Import.Register,Current.Import,Voltage",
	"Power.Active.Import,Energy.Active.Import.Register",
}

// configureSampledData sets KeyMeterValuesSampledData and checks the answer.
// Best-effort like the cadence: a station that refuses every list keeps its
// own selection - then the box says that the wallbox reports no power rather
// than guessing one. The Node-RED measurement plan owns the key once it set
// one (measurement_configuration.go); commissioning never overrides it.
func (s *Server) configureSampledData(ctx context.Context, t *transport, chargerID string) {
	s.mu.Lock()
	_, planned := s.measurementDesired.Values[KeyMeterValuesSampledData]
	s.mu.Unlock()
	if planned {
		return
	}
	for _, list := range SampledDataLists {
		st, err := t.changeConfiguration(ctx, chargerID, KeyMeterValuesSampledData, list)
		switch {
		case st == "":
			s.log.Info("Ladesäule hat die Messgrößen nicht beantwortet — es bleibt bei ihrer eigenen Auswahl",
				"charge_point_id", chargerID, "err", err)
			return
		case st == "RebootRequired":
			s.log.Info("Ladesäule übernimmt die Messgrößen erst nach ihrem nächsten Neustart",
				"charge_point_id", chargerID, "measurands", list)
			return
		case err == nil:
			return
		}
		// Rejected / NotSupported: the next, shorter list.
	}
	s.log.Info("Ladesäule lehnt jede Messgrößen-Auswahl ab — meldet sie keine Leistung, bleibt die Sonnen-Steuerung blind",
		"charge_point_id", chargerID)
}

func commissionRunningError() error {
	return withCode(NoteCheckRunning, errors.New(commissionRunning))
}

// unusableCapabilities is the commission refusal for a station whose smart
// charging answer cannot carry a limit, nil when it can.
func unusableCapabilities(caps Capabilities) error {
	ok, why := caps.Usable()
	if ok {
		return nil
	}
	code := NoteCapabilitiesAbsent
	if caps.Read {
		code = NoteNoRateUnit
	}
	return withCode(code, errors.New(why))
}

func (s *Server) recordCommission(chargerID string, maxKw, defaultKw *float64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.chargers[chargerID]
	if !ok {
		return
	}
	defer s.wakeStartWaitersLocked()
	c.MaxKw, c.DefaultKw = maxKw, defaultKw
	if err != nil {
		c.CommissionError, c.CommissionCode = err.Error(), errCode(err)
		c.CommissionedAt = time.Time{}
		return
	}
	c.CommissionError, c.CommissionCode = "", ""
	c.CommissionedAt = s.opts.Now()
	c.SafetyKey = s.control.SafetyKey()
}

// ApplyLimit pushes the live allocation for ONE connector as a TxProfile with
// a duration — the dead man's switch (profiles.go). limitKw 0 is a legitimate
// command and means "pause": in OCPP that is how you stop a charge without
// ending its transaction.
//
// The station's own answer is recorded verbatim per connector. An
// unanswered request is recorded as a German reason, never as silence:
// silence is not agreement.
func (s *Server) ApplyLimit(ctx context.Context, chargerID string, connectorID, transactionID int, limitKw float64) error {
	return s.ApplyLimitPhases(ctx, chargerID, connectorID, transactionID, limitKw, 0)
}

// ApplyLimitPhases is ApplyLimit with an explicit phase count for a connector
// the operator allowed to switch (1 or 3; 0 = its wired phases, as always).
// One phase additionally needs the station's own ConnectorSwitch3to1PhaseSupported.
//
// An unchanged profile is NOT written again on every call: the executor ticks
// every 20 s and every MeterValues wakes it, which on a go-e was about 550
// identical writes an hour. It is written again when anything in it changed,
// after a reconnect or a failure, on every executor tick (WithRefresh), and
// once its remaining validity falls to txRefreshMargin. The station thus never
// holds a profile that expires later than TxProfileDuration after the box's
// last write, and a box that goes silent leaves it about 100 s of validity.
func (s *Server) ApplyLimitPhases(ctx context.Context, chargerID string, connectorID, transactionID int, limitKw float64, phases int) error {
	s.profileMu.Lock()
	defer s.profileMu.Unlock()
	sentKey := fmt.Sprintf("%s#%d", chargerID, connectorID)
	// Whatever fails below, the next good call writes again: a skip would
	// leave this failure standing as the connector's command status.
	s.mu.Lock()
	last, hadLast := s.txSent[sentKey]
	delete(s.txSent, sentKey)
	s.mu.Unlock()
	t, err := s.liveTransport(chargerID)
	if err != nil {
		s.recordCommand(chargerID, connectorID, nil, err.Error())
		return err
	}
	s.mu.Lock()
	c := s.chargers[chargerID]
	ready := c != nil && c.ProfilesInForce() && c.SafetyKey == s.control.SafetyKey() && s.startReadyLocked(chargerID)
	valid := ready && c.MaxKw != nil && limitKw >= 0 && !math.IsNaN(limitKw) && !math.IsInf(limitKw, 0)
	if valid {
		limitKw = math.Min(limitKw, *c.MaxKw)
	}
	s.mu.Unlock()
	if !valid {
		err := errors.New("Ladegrenze nicht gesendet: Sicherheitsprofile fehlen oder die Grenze ist ungültig")
		s.recordCommand(chargerID, connectorID, nil, err.Error())
		return err
	}
	policy := s.ControlPolicy()
	limitKw = policy.LimitKw(chargerID, connectorID, s.opts.Now(), limitKw)
	tx := TxProfile(connectorID, transactionID, limitKw, s.opts.Now(), policy.ProfileDuration(chargerID, connectorID, s.opts.Now(), TxProfileDuration))
	tx.NumberPhases = phases
	p, err := s.stationProfile(chargerID, connectorID, tx)
	if err != nil {
		s.recordCommand(chargerID, connectorID, nil, err.Error())
		return err
	}
	now := s.opts.Now()
	s.mu.Lock()
	var connection time.Time
	if c, ok := s.chargers[chargerID]; ok {
		connection = c.ConnectedAt
	}
	s.mu.Unlock()
	if refresh, _ := ctx.Value(refreshKey{}).(bool); hadLast && !refresh && last.stillHolds(p, connection, now) {
		s.mu.Lock()
		s.txSent[sentKey] = last
		s.mu.Unlock()
		return nil
	}
	status, err := t.setChargingProfile(ctx, chargerID, connectorID, p)
	if err != nil {
		s.recordCommand(chargerID, connectorID, nil, "Keine Antwort der Ladesäule: "+err.Error())
		return err
	}
	s.mu.Lock()
	if status == "Accepted" {
		s.txSent[sentKey] = txSent{profile: p, connectedAt: connection, expiresAt: now.Add(p.Duration)}
	}
	s.mu.Unlock()
	kw := p.LimitKw
	s.recordCommand(chargerID, connectorID, &kw, status)
	s.mu.Lock()
	if c, ok := s.chargers[chargerID]; ok && status == "Accepted" {
		c.connector(connectorID).CommandedPhases = p.NumberPhases
	}
	s.mu.Unlock()
	if status != "Accepted" {
		return fmt.Errorf("die Ladesäule hat die Ladegrenze abgelehnt (%s)", status)
	}
	return nil
}

func (s *Server) recordCommand(chargerID string, connectorID int, kw *float64, status string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.chargers[chargerID]
	if !ok {
		return
	}
	con := c.connector(connectorID)
	now := s.opts.Now()
	if kw != nil {
		// ⚠ CommandedChangedAt moves only on a REAL change of the value. The
		// executor re-writes an unchanged limit every tick (that write is what
		// re-arms the dead man's switch), so stamping it here unconditionally
		// would mark every connector "in transit" forever and starve the
		// dynamic budget of measurements (Connector.MeterInTransit).
		if con.CommandedKw == nil || math.Abs(*con.CommandedKw-*kw) > commandedChangeEpsilonKw {
			con.CommandedChangedAt = now
		}
		con.CommandedKw = kw
	}
	con.CommandStatus = status
	con.CommandedAt = now
}

// readbackNotSupported is the note of a station that does not implement
// GetCompositeSchedule: no answer is missing - there is none to give.
const readbackNotSupported = "Diese Wallbox meldet ihren Ladeplan nicht zurück (GetCompositeSchedule wird nicht unterstützt). Die Grenze wird angenommen, aber nicht zurückgelesen."

// ReadBack asks the station what it will ACTUALLY do (GetCompositeSchedule)
// and records the verdict against what we commanded. It is the D3 evidence
// ladder's middle rung and the reason the Deye lesson does not repeat here:
// an accepted command is not a command in force.
func (s *Server) ReadBack(ctx context.Context, chargerID string, connectorID int) (CompositeSchedule, string, error) {
	t, err := s.liveTransport(chargerID)
	if err != nil {
		return CompositeSchedule{}, ReadbackUnknown, err
	}
	s.mu.Lock()
	var identity string
	if c, ok := s.chargers[chargerID]; ok {
		identity = c.bootIdentity()
	}
	known := identity != "" && s.compositeUnsupported[chargerID] == identity
	s.mu.Unlock()
	if known {
		s.recordReadback(chargerID, connectorID, CompositeSchedule{}, ReadbackUnknown, readbackNotSupported)
		return CompositeSchedule{}, ReadbackUnknown, nil
	}
	cs, err := t.getCompositeSchedule(ctx, chargerID, connectorID, TxProfileDuration)
	if isNotImplemented(err) {
		s.mu.Lock()
		s.compositeUnsupported[chargerID] = identity
		s.mu.Unlock()
		s.log.Info("Ladesäule kann ihren Ladeplan nicht zurückmelden (GetCompositeSchedule nicht unterstützt), die Rückfrage entfällt",
			"charge_point_id", chargerID)
		s.recordReadback(chargerID, connectorID, CompositeSchedule{}, ReadbackUnknown, readbackNotSupported)
		return CompositeSchedule{}, ReadbackUnknown, nil
	}
	if err != nil {
		s.recordReadback(chargerID, connectorID, CompositeSchedule{}, ReadbackUnknown,
			"Keine Antwort auf die Rückfrage nach dem Ladeplan.")
		return CompositeSchedule{}, ReadbackUnknown, err
	}
	s.mu.Lock()
	var commanded *float64
	if c, ok := s.chargers[chargerID]; ok {
		if con := c.ConnectorByID(connectorID); con != nil {
			commanded = con.CommandedKw
		}
	}
	s.mu.Unlock()

	verdict, note := ReadbackUnknown, "Es wurde noch keine Ladegrenze vorgegeben."
	if commanded != nil {
		verdict, note = CompareReadback(*commanded, cs, 0.05)
	}
	s.recordReadback(chargerID, connectorID, cs, verdict, note)
	if verdict == ReadbackMismatch {
		s.log.Warn("die Ladesäule meldet eine andere Ladegrenze als vorgegeben",
			"charge_point_id", chargerID, "connector", connectorID, "note", note)
	}
	return cs, verdict, nil
}

func (s *Server) recordReadback(chargerID string, connectorID int, cs CompositeSchedule, verdict, note string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.chargers[chargerID]
	if !ok {
		return
	}
	con := c.connector(connectorID)
	con.Readback = verdict
	con.ReadbackNote = note
	con.ReadbackKw = clonePtr(cs.LimitKw)
	con.ReadbackAt = s.opts.Now()
}

// liveTransport returns the transport when the feature is on, the server is
// running and the station is connected — the three preconditions any command
// has, each with its own error so a surface can say which one is missing.
func (s *Server) liveTransport(chargerID string) (*transport, error) {
	if !s.opts.Enabled {
		return nil, ErrDisabled
	}
	s.mu.Lock()
	t := s.transport
	c, known := s.chargers[chargerID]
	connected := known && c.Connected
	s.mu.Unlock()
	if t == nil {
		return nil, ErrDisabled
	}
	if !known {
		return nil, ErrNotFound
	}
	if !connected {
		return nil, ErrNotConnected
	}
	return t, nil
}

// ClearLimit removes the live TxProfile of one connector.
//
// ⚠ It is called when a SESSION ENDS, and it matters more than the spec
// suggests: OCPP says a station discards a TxProfile with its transaction,
// but a firmware that keeps it would let the NEXT vehicle on that plug
// silently inherit the previous one's limit. Clearing costs one message and
// removes a whole class of "why is this car slow" from the field.
func (s *Server) ClearLimit(ctx context.Context, chargerID string, connectorID int) error {
	t, err := s.liveTransport(chargerID)
	if err != nil {
		return err
	}
	_, err = t.clearChargingProfile(ctx, chargerID, TxProfileID(connectorID))
	s.mu.Lock()
	delete(s.txSent, fmt.Sprintf("%s#%d", chargerID, connectorID))
	if c, ok := s.chargers[chargerID]; ok {
		if con := c.ConnectorByID(connectorID); con != nil {
			con.CommandedKw = nil
			con.CommandedPhases = 0
			con.CommandedChangedAt = time.Time{}
			con.CommandStatus = ""
			con.Readback = ""
			con.ReadbackKw = nil
			con.ReadbackNote = ""
		}
	}
	s.mu.Unlock()
	return err
}

// stackOwnership says that commissioning cleared this station's foreign
// profile stack under the 0-W guard, and what that claim was made about.
type stackOwnership struct {
	bootedAt time.Time // the BootNotification the takeover happened in, or the last one accepted behind it
	takenAt  time.Time
	goneAt   time.Time // when the socket dropped after bootedAt; zero while it has not
	identity string    // vendor|model|firmware|serial from the boot that was taken over
	authSig  string    // the policy the authorization keys were set for
}

// Stack ownership holds across reconnects only within these bounds. A
// reconnect is no reboot, and a reboot loses nothing the always-repeated
// installation of the fallback and maximum profile does not restore; what
// ownership guards against is a FOREIGN profile (vendor app, other CSMS) that
// arrived while the box was not looking, and that is exactly what a long
// absence, a new firmware or serial, or a boot on a live socket (a reset the
// station did not announce by dropping) can mean.
var (
	// stackTrustGap is how long a station may be away and still be trusted to
	// hold only our profiles.
	stackTrustGap = 10 * time.Minute
	// stackTrustAge bounds the claim in time: once a day the stack is taken
	// again, so a foreign profile cannot stay unnoticed for good.
	stackTrustAge = 24 * time.Hour
)

// stackStillOurs reports whether the station's profile stack is still the one
// commissioning took over, together with the policy its authorization keys
// were set for. Call with s.mu held. A BootNotification alone is no evidence
// of a reboot: a go-e sends one on every websocket connect (315 zero caps in
// 14 days on one site). It counts as a new boot of the same stack only when
// the socket dropped in between for at most stackTrustGap, the identity did
// not change and the takeover is younger than stackTrustAge.
func (s *Server) stackStillOurs(id string, bootedAt, connectedAt time.Time, identity string, now time.Time) (bool, string) {
	o, ok := s.stackOwned[id]
	if !ok {
		return false, ""
	}
	if o.bootedAt.Equal(bootedAt) {
		return true, o.authSig // a retry in the boot already taken over
	}
	if o.identity != identity || now.Sub(o.takenAt) >= stackTrustAge ||
		o.goneAt.IsZero() || connectedAt.Sub(o.goneAt) > stackTrustGap {
		delete(s.stackOwned, id)
		return false, ""
	}
	o.bootedAt, o.goneAt = bootedAt, time.Time{}
	s.stackOwned[id] = o
	return true, o.authSig
}

// noteSocketGone marks that a socket of a station whose stack we own dropped.
func (s *Server) noteSocketGone(id string, now time.Time) {
	if o, ok := s.stackOwned[id]; ok && o.goneAt.IsZero() {
		o.goneAt = now
		s.stackOwned[id] = o
	}
}

// txSent is the live profile a station accepted and until when it is valid.
type txSent struct {
	profile     ChargingProfile
	connectedAt time.Time
	expiresAt   time.Time
}

// txRefreshMargin is the remaining validity at or below which an unchanged
// profile is written even on a pass that did not ask for a refresh. The
// executor's tick passes always ask (WithRefresh), so the station gets its
// profile at least every 20 s tick; the margin only bounds what a stream of
// change signals could skip. A profile of 100 s or less is always written.
const txRefreshMargin = 100 * time.Second

type refreshKey struct{}

// WithRefresh marks a pass that must write the live profile even when it is
// unchanged: the executor's tick, which re-arms the dead man's switch.
func WithRefresh(ctx context.Context) context.Context {
	return context.WithValue(ctx, refreshKey{}, true)
}

// stillHolds reports whether the station already holds exactly this profile
// with enough validity left to skip a write: the same command on the same
// connection, and more than txRefreshMargin of it remaining.
func (t txSent) stillHolds(p ChargingProfile, connectedAt, now time.Time) bool {
	if !t.profile.SameAs(p) || !t.connectedAt.Equal(connectedAt) || p.Duration <= txRefreshMargin {
		return false
	}
	return t.expiresAt.Sub(now) > txRefreshMargin
}
