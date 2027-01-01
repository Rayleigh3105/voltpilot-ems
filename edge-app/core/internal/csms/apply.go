package csms

import (
	"context"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/ocppcontrol"
	"time"
)

// This file holds the STATE TRANSITIONS the OCPP handlers cause. It has no
// ocpp-go import on purpose: the mapping from library types to these plain
// arguments lives in ocppmap.go, and everything that DECIDES lives here, so
// the behaviour is testable without a websocket.

// admitted reports whether id is on the allowlist. This is the ONE pairing
// rule (Konzept §7.4): only a charge point the operator registered may connect.
// An unknown id is refused and loudly logged — never silently accepted, and
// never silently dropped.
func (s *Server) admitted(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.chargers[id]
	return ok
}

// onConnect records that a registered station opened its websocket.
func (s *Server) onConnect(id string) {
	now := s.opts.Now()
	s.mu.Lock()
	c, ok := s.chargers[id]
	// Decided in the critical section that marks the station connected: a
	// SetMeasurementConfiguration that stores its desired state after this
	// point already finds the station connected and reconciles it itself.
	// Deciding any later would send the same keys a second time, and that
	// second reconcile reports the station incompatible when it leaves
	// before the readback.
	reconcile := false
	if ok {
		c.Connected = true
		c.ConnectedAt = now
		c.LastSeen = now
		reconcile = s.measurementDesired.Revision > 0
	}
	retry := s.refusedPolicy != nil
	s.mu.Unlock()
	if !ok {
		return
	}
	if retry {
		go s.retryRefusedPolicy()
	}
	s.log.Info("Ladesäule verbunden", "charge_point_id", id)
	s.journal.RecordConnection(id, "Connected", now)
	s.notifyChanged()
	if reconcile {
		s.reconcileMeasurementConfigurationAsync()
	}
}

// onDisconnect records the loss of a station's websocket.
//
// ⚠ The RECORDED session and connector state is deliberately KEPT: a dropped
// socket says nothing about what the station is physically doing, and the
// OCPP dead-man's-switch (the TxProfile's duration, Konzept §3.1) is exactly
// what makes that safe — the station falls back to its own stored default on
// its own. Inventing "everything stopped" here would be a claim nobody
// measured. What DOES change is Connected, which every surface keys on.
func (s *Server) onDisconnect(id string) {
	now := s.opts.Now()
	s.mu.Lock()
	c, ok := s.chargers[id]
	var reason closeNote
	var silent, connected time.Duration
	if ok {
		silent, connected = now.Sub(c.LastSeen), now.Sub(c.ConnectedAt)
		reason = s.classifyCloseLocked(id, silent)
		c.Connected = false
		s.noteSocketGone(id, now)
		s.wakeStartWaitersLocked()
	}
	s.mu.Unlock()
	if !ok {
		return
	}
	s.log.Warn("Ladesäule getrennt — sie fällt auf ihr hinterlegtes Sicherheitsprofil zurück",
		"charge_point_id", id, "reason", reason.code, "detail", reason.detail,
		"silent_s", int(silent.Seconds()), "connected_s", int(connected.Seconds()))
	s.journal.RecordConnectionReason(id, "Disconnected", now, reason.code, reason.detail, silent, connected)
	s.notifyChanged()
}

// touch records "we heard from this station just now" for any message.
func (s *Server) touch(id string, now time.Time) {
	s.mu.Lock()
	if c, ok := s.chargers[id]; ok {
		c.LastSeen = now
		c.Connected = true
	}
	s.mu.Unlock()
}

// bootInfo is what a BootNotification tells us about a station. Every field is
// display-only — see the package doc: no mechanism branches on any of them.
type bootInfo struct {
	Vendor, Model, Firmware, Serial string
}

// onBoot records the station's self-description.
func (s *Server) onBoot(id string, b bootInfo, now time.Time) {
	s.mu.Lock()
	c, ok := s.chargers[id]
	if ok {
		c.Vendor, c.Model = b.Vendor, b.Model
		c.Firmware, c.Serial = b.Firmware, b.Serial
		c.BootedAt = now
		c.LastSeen = now
		c.Connected = true
	}
	s.mu.Unlock()
	if !ok {
		return
	}
	s.log.Info("Ladesäule gestartet (BootNotification)",
		"charge_point_id", id, "vendor", b.Vendor, "model", b.Model, "firmware", b.Firmware)
	s.notifyChanged()
}

// onStatus records a StatusNotification. connectorID 0 is the STATION, not a
// plug. A status word outside the OCPP vocabulary is DROPPED (the connector
// keeps its last known one) rather than stored — a word we do not understand
// must not become a sentence.
func (s *Server) onStatus(id string, connectorID int, status, errorCode string, now time.Time) {
	if !KnownStatus(status) {
		s.log.Warn("unbekannter Ladepunkt-Status verworfen",
			"charge_point_id", id, "connector", connectorID, "status", status)
		return
	}
	s.mu.Lock()
	c, ok := s.chargers[id]
	if ok {
		c.LastSeen = now
		c.Connected = true
		if connectorID <= 0 {
			c.Status = status
		} else {
			con := c.connector(connectorID)
			// The station started or stopped drawing on its own: what it
			// metered before no longer describes its draw (PowerSettled).
			if (con.Status == StatusCharging) != (status == StatusCharging) {
				con.DrawChangedAt = now
			}
			con.Status = status
			con.ErrorCode = errorCode
			// A connector that becomes Available/Unavailable/Faulted after a
			// transaction ended without a StopTransaction (a station reboot
			// mid-session) has no live session any more. Only these three
			// terminal states clear it: Preparing/Finishing are part of a
			// normal cycle and must not drop a running transaction.
			if con.Session != nil && (status == StatusAvailable || status == StatusUnavailable || status == StatusFaulted) {
				con.Session = nil
				con.PowerKw, con.PhaseCurrentA = nil, nil
				if err := s.persistLocked(); err != nil {
					s.log.Error("Transaktionsende konnte nicht gespeichert werden", "err", err)
				}
			}
		}
	}
	retry := ok && s.refusedPolicy != nil
	s.mu.Unlock()
	if ok {
		s.notifyChanged()
	}
	if retry {
		go s.retryRefusedPolicy()
	}
}

// MaxStationClockSkew is how far a station's clock may be off the box clock
// and its messages still count as live (W-09). A station's clock is its own:
// two seconds ahead used to drop every meter value as "from the future". Within
// the skew a message's times are moved onto the box clock (stationClock), so
// every freshness rule downstream measures in ONE clock.
const MaxStationClockSkew = 120 * time.Second

// stationClock maps the times of ONE station message onto the box clock. The
// anchor is the message's newest station time; it was "now" at the station
// when the message left, so the offset between anchor and arrival is the
// station clock's error, and every time in the message moves by it. Relative
// ages inside the message survive, so an older sample in a batch stays older.
type stationClock struct {
	offset time.Duration
	ok     bool
}

func newStationClock(anchor, received time.Time) stationClock {
	if anchor.IsZero() {
		return stationClock{}
	}
	off := anchor.Sub(received)
	if off < -MaxStationClockSkew || off > MaxStationClockSkew {
		return stationClock{}
	}
	return stationClock{offset: off, ok: true}
}

// boxTime is t on the box clock; zero when the message is not live (no
// anchor, or the station clock is further off than MaxStationClockSkew).
func (c stationClock) boxTime(t time.Time) time.Time {
	if !c.ok || t.IsZero() {
		return time.Time{}
	}
	return t.Add(-c.offset)
}

// startBoxTime is the box-clock time of a StartTransaction. A start within the
// skew, or AHEAD of the box clock however far, began now: a station clock that
// runs hours ahead (no clock after a power cut, local time without a zone)
// must not date a session into the future. A start further in the past is one
// the station queued while offline and keeps its own time.
func startBoxTime(stationAt, received time.Time) time.Time {
	if stationAt.IsZero() {
		return time.Time{}
	}
	if received.Sub(stationAt) > MaxStationClockSkew {
		return stationAt
	}
	return received
}

// clockResyncSkew is the station clock error from which the box asks the
// station to set its clock again; clockResyncEvery paces the asking per
// station. A second of skew is the wire's own rounding, not an error.
const (
	clockResyncSkew  = 5 * time.Second
	clockResyncEvery = 10 * time.Minute
)

// observeStationClock compares a station's own "now" with the box clock and,
// when they differ, has the station set its clock from a Heartbeat answer
// (W-09). A station that sends meter values keeps skipping its heartbeat
// (OCPP allows that), so the heartbeat interval alone does not correct it.
// Asynchronous and best-effort: a station without RemoteTrigger just says so.
func (s *Server) observeStationClock(id string, stationNow, received time.Time) {
	if stationNow.IsZero() {
		return
	}
	skew := stationNow.Sub(received)
	if skew < clockResyncSkew && skew > -clockResyncSkew {
		return
	}
	s.mu.Lock()
	if last, ok := s.clockResyncAt[id]; ok && received.Sub(last) < clockResyncEvery {
		s.mu.Unlock()
		return
	}
	s.clockResyncAt[id] = received
	s.mu.Unlock()
	s.log.Info("Uhr der Ladesäule weicht von der Box ab — die Säule wird gebeten, sie zu stellen",
		"charge_point_id", id, "skew", skew.Round(time.Second).String())
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), CallTimeout)
		defer cancel()
		t, err := s.liveTransport(id)
		if err != nil {
			return
		}
		if st, err := t.triggerHeartbeat(ctx, id); err != nil || st != "Accepted" {
			s.log.Info("Ladesäule stellt ihre Uhr nicht auf Anfrage — sie folgt erst dem nächsten Herzschlag",
				"charge_point_id", id, "status", st, "err", err)
		}
	}()
}

// onStartTransaction opens a session and returns the transaction id assigned.
// Ids are monotonic and PERSISTED, so a box reboot never re-issues an id a
// station still holds for a running session. stationAt is the station's own
// start time: it identifies a repeated start, while the session and the
// start watermark run on the box clock (W-09).
func (s *Server) onStartTransaction(id string, connectorID int, idTag string, meterStartWh int, stationAt time.Time) int {
	at := startBoxTime(stationAt, s.opts.Now())
	s.mu.Lock()
	c, ok := s.chargers[id]
	if !ok || connectorID < 1 || connectorID > maxConnectors {
		s.mu.Unlock()
		s.refuseStart(id, connectorID, "unbekannte Ladesäule oder ungültiger Stecker")
		return 0
	}
	con := c.connector(connectorID)
	key := ocppcontrol.Key(id, connectorID)
	previousStart := s.startWatermarks[key]
	if tx := con.Session; tx != nil {
		// A repeated StartTransaction (lost confirmation / reconnect) keeps
		// its durable ID. Different evidence cannot silently replace a live car.
		// The live session's start is the connector's watermark.
		if previousStart.stationTime().Equal(stationAt) && tx.MeterStartWh == meterStartWh && tx.TagRef == s.tagRefOf(idTag) {
			txID := tx.TransactionID
			s.mu.Unlock()
			return txID
		}
		s.mu.Unlock()
		s.refuseStart(id, connectorID, "am Stecker läuft schon ein anderer Ladevorgang")
		return 0
	}
	if !s.control.Allows(s.tagRefOf(idTag)) {
		s.mu.Unlock()
		s.refuseStart(id, connectorID, "Karte nicht freigegeben")
		return 0
	}
	if !s.startReadyLocked(id) {
		why := s.startBlockReasonLocked(id)
		s.mu.Unlock()
		s.refuseStart(id, connectorID, why)
		return 0
	}
	if at.IsZero() || at.Before(previousStart.At) || (stationAt.Equal(previousStart.stationTime()) && previousStart.MeterStartWh == meterStartWh && previousStart.TagRef == s.tagRefOf(idTag)) {
		s.mu.Unlock()
		s.refuseStart(id, connectorID, "Start ist nicht neuer als der zuletzt angenommene (Wiederholung eines beendeten Ladevorgangs)")
		return 0
	}
	s.startWatermarks[key] = startWatermark{At: at, StationAt: stationAt, MeterStartWh: meterStartWh, TagRef: s.tagRefOf(idTag)}
	txID := s.nextTxID
	s.nextTxID++
	con.Session = &Session{
		TransactionID: txID,
		IDTag:         idTag,
		StartedAt:     at,
		MeterStartWh:  meterStartWh,
		// The pseudonym is minted HERE, where the privacy key lives, so no
		// caller ever needs the plaintext to recognise a returning card (P7).
		// A station that authorised without a tag gets NO pseudonym - hashing
		// the empty string would mint one stable "card" that every tagless
		// session on this box shares, and a profile on it would steer charges
		// that have nothing in common (the journal's own rule, `redactValue`).
		TagRef: s.tagRefOf(idTag),
	}
	c.LastSeen = s.opts.Now()
	c.Connected = true
	err := s.persistLocked()
	if err != nil {
		s.startWatermarks[key] = previousStart
		con.Session = nil
	}
	s.mu.Unlock()

	if err != nil {
		s.log.Error("Ladevorgang konnte nicht dauerhaft gespeichert werden", "err", err)
		return 0
	}
	s.log.Info("Ladevorgang gestartet",
		"charge_point_id", id, "connector", connectorID, "transaction_id", txID)
	s.notifyChanged()
	return txID
}

// refuseStart logs WHY a StartTransaction got no transaction id. A refused
// start is the station's last word on that charge - it ends it and does not
// try again while the car stays plugged in - so it must never be silent.
func (s *Server) refuseStart(id string, connectorID int, why string) {
	s.log.Warn("Ladevorgang abgelehnt", "charge_point_id", id, "connector", connectorID, "reason", why)
}

// onStopTransaction closes the session carrying txID, wherever it sits.
func (s *Server) onStopTransaction(id string, txID int, now time.Time) error {
	var persistErr error
	s.mu.Lock()
	c, ok := s.chargers[id]
	if ok {
		c.LastSeen = now
		c.Connected = true
		for i := range c.Connectors {
			if sess := c.Connectors[i].Session; sess != nil && sess.TransactionID == txID {
				c.Connectors[i].Session = nil
				// The connector's own power reading is now meaningless: no
				// vehicle is drawing. Clear it rather than leave a stale kW
				// standing next to "kein Ladevorgang".
				c.Connectors[i].PowerKw, c.Connectors[i].PhaseCurrentA = nil, nil
			}
		}
		if err := s.persistLocked(); err != nil {
			persistErr = err
			s.log.Error("Transaktionsende konnte nicht gespeichert werden", "err", err)
		}
	}
	s.mu.Unlock()
	if !ok {
		return nil
	}
	s.log.Info("Ladevorgang beendet", "charge_point_id", id, "transaction_id", txID)
	s.notifyChanged()
	return persistErr
}

// MaxLiveMeterAge bounds admission into the realtime loop. The protocol
// journal still retains every original sample, including historical batches.
// The sample time is on the box clock (stationClock), never the station's.
const MaxLiveMeterAge = 30 * time.Second

func liveMeterTime(sampled, received time.Time) bool {
	return !sampled.IsZero() && !sampled.After(received) && received.Sub(sampled) <= MaxLiveMeterAge
}

func (s *Server) onMeterSample(id string, connectorID int, r MeterReading, sampled, received time.Time, transactionID *int) {
	s.mu.Lock()
	c, ok := s.chargers[id]
	if ok {
		c.LastSeen = received
		c.Connected = true
		if connectorID > 0 && !r.Empty() {
			con := c.connector(connectorID)
			con.MeterReceivedAt = received
			if !liveMeterTime(sampled, received) {
				s.mu.Unlock()
				return
			}
			if tx := con.Session; tx != nil && transactionID != nil {
				if sampled.Before(tx.StartedAt) || sampled.Before(tx.EvidenceAt) {
					s.mu.Unlock()
					return
				}
				tx.EvidenceAt = sampled
				if *transactionID != tx.TransactionID {
					tx.Reconciling = true
					con.PowerKw, con.PhaseCurrentA = nil, nil
					s.mu.Unlock()
					s.notifyChanged()
					return
				}
				tx.Reconciling = false
			}
			if r.PowerKw != nil && (con.MeteredAt.IsZero() || sampled.After(con.MeteredAt)) {
				con.PrevPowerKw, con.PrevMeteredAt = con.PowerKw, con.MeteredAt
				con.PowerKw = r.PowerKw
				con.MeteredAt = sampled
			}
			if r.PhaseCurrentA != nil && (con.PhasedAt.IsZero() || sampled.After(con.PhasedAt)) {
				con.PhaseCurrentA, con.PhasedAt = r.PhaseCurrentA, sampled
			}
			if r.EnergyKwh != nil && (con.EnergyMeasuredAt.IsZero() || sampled.After(con.EnergyMeasuredAt)) {
				con.EnergyKwh = r.EnergyKwh
				con.EnergyMeasuredAt = sampled
			}
			if r.SocPct != nil && (con.SocMeasuredAt.IsZero() || sampled.After(con.SocMeasuredAt)) {
				con.SocPct = r.SocPct
				con.SocMeasuredAt = sampled
			}
		}
	}
	s.mu.Unlock()
	if ok {
		s.notifyChanged()
	}
}

// connector returns the connector with id, creating it on first sight. Caller
// holds s.mu.
func (c *ChargerState) connector(id int) *Connector {
	for i := range c.Connectors {
		if c.Connectors[i].ID == id {
			return &c.Connectors[i]
		}
	}
	c.Connectors = append(c.Connectors, Connector{ID: id})
	sortConnectors(c.Connectors)
	for i := range c.Connectors {
		if c.Connectors[i].ID == id {
			return &c.Connectors[i]
		}
	}
	return &c.Connectors[len(c.Connectors)-1]
}

// tagRefOf is the box's pseudonym for one idTag, or "" when there is no tag.
// It delegates to the journal so the value a vehicle profile is matched
// against is byte-for-byte the value written to disk and uploaded - one
// pseudonym per card, not two.
func (s *Server) tagRefOf(idTag string) string {
	if idTag == "" {
		return ""
	}
	return s.journal.tagRef(idTag)
}
