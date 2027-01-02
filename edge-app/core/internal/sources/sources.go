// Package sources models the ADDITIONAL, read-only measurement points a site
// can have beyond its ONE battery-hybrid inverter (the inverter package's
// Selection). Phase 1 of the multi-source Anlage: a customer with a
// battery-hybrid inverter PLUS a separate AC-coupled PV inverter adds the
// second PV as an "Erzeuger" (generation) source here; the core reads it
// through the one claimed edge and SUMS its PV into the composite site reading
// (agent.onLocalTelemetry), so the existing single edge/telemetry contract
// stays byte-for-byte unchanged downstream.
//
// A source is READ-ONLY in the data sense: it never feeds control state into
// the guard chain. Battery control targets the battery-hybrid inverter
// (inverter.Selection) ONLY. The ONE narrow write exception (Fronius
// Increment 3): PV CURTAILMENT (the Fahrplan's "Abregeln") writes SunSpec
// Model 123 WMaxLimPct on fronius_sunspec Erzeuger sources - behind the
// global kill-switch AND a per-UNIT First-Light grant (agent/curtail.go +
// edge-app/nodered/sunspec/curtail.js); an unreleased unit is only ever
// observed, never written.
//
// Design: report data/vp-multisource-edge-design/report.md §3.1/§3.2 (the
// role-tagged measurement-point tree; Phase 1 ships the Erzeuger role only).
// Config is reused from the inverter Catalog (brand -> model -> family ->
// connection), so a source needs no separate catalog and new brands are
// additive. The list is persisted (data-dir/sources.json) and re-published
// retained on the local bus (edge/sources/config) for the Node-RED read
// fan-out, mirroring inverter.Store + edge/inverter/config.
package sources

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
)

// SchemaVersion of the edge/sources/config payload shape.
const SchemaVersion = "1.0"

// Roles. Phase 1 shipped the Erzeuger (generation) role; Increment 1 adds the
// Netz (grid meter) role at the point of common coupling, which makes site_grid
// an authoritative measurement instead of the primary hybrid inverter's CT. The
// rest of the Luxone role vocabulary (Verbraucher / Wallbox) is later work. A
// source is always read-only, so there is no control role here by design.
const (
	RoleErzeuger = "pv-generation"
	RoleNetz     = "grid-meter"
	// RoleConsumer is a read-only Verbraucher measurement point (e.g. a go-e
	// wallbox read over its local HTTP API): its charging power is site LOAD,
	// forwarded as load_kw on the per-source topic. Its aggregation into the
	// house balance / a consumer entity is topology-layer work; here it is a
	// first-class source role so it can be added, read and published.
	RoleConsumer = "consumer"
	// RolePlantController is the transport of an Anlagensteuerung (UEMS EZ-21):
	// the address the palette reads the Erzeuger register image over, bound to
	// the component through its pin (edge_source_id). It only ever comes from a
	// portal plan (componentapply) - never from the local add path, which is why
	// isKnownRole does not list it. No fold reads it: it adds nothing to the PV
	// sum, the grid value, the envelope or the export backstop (each of those
	// asks for its own role), and the self-wiring tab does not poll it.
	RolePlantController = "plant-controller"
)

// FamilyErzeugerRegisterbild is the family a plant-controller source carries:
// the catalog family the palette reads over it. It is a label, not a register
// profile - nothing on the box looks it up.
const FamilyErzeugerRegisterbild = "voltpilot.erzeuger_registerbild_v1"

// isKnownRole reports whether role is one of the read-only source roles the edge
// can configure today. A meter (RoleNetz) and a consumer (RoleConsumer) carry no
// capacity_kwp; an Erzeuger (RoleErzeuger) may.
func isKnownRole(role string) bool {
	return role == RoleErzeuger || role == RoleNetz || role == RoleConsumer
}

// Read-cadence defaults + bounds (seconds). The primary inverter polls every 5 s
// in the dev flow; an additional PV source reuses that cadence by default.
const (
	defaultIntervalS = 5
	minIntervalS     = 1
	maxIntervalS     = 3600
)

// maxCapacityKwp is a sanity ceiling on a single source's nameplate (kWp) so a
// typo cannot make the physical-plausibility envelope uselessly wide.
const maxCapacityKwp = 10000

// ErrNotFound is returned when a source id does not exist (the web layer maps it
// to HTTP 404). Defined here so both the agent and the web layer reference it
// without an import cycle.
var ErrNotFound = errors.New("Energiequelle nicht gefunden")

// ValidationError carries a customer-facing German message; the web layer maps
// it to HTTP 400. It mirrors inverter.ValidationError so the two normalise
// paths surface the same way.
type ValidationError struct{ Msg string }

func (e *ValidationError) Error() string { return e.Msg }

func invalid(format string, a ...any) error {
	return &ValidationError{Msg: fmt.Sprintf(format, a...)}
}

// Source is one additional read-only measurement point (Phase 1: an Erzeuger).
// It reuses the inverter Catalog's transport/connection model; the core reads
// it and sums its PV into the site reading. CapacityKwp feeds both the
// aggregate site kWp (portal side) and the widened physical envelope (guards).
type Source struct {
	DataSourceID   string              `json:"data_source_id,omitempty"`
	ID             string              `json:"id"`
	Role           string              `json:"role"`
	Label          string              `json:"label"`
	Brand          string              `json:"brand"`
	Model          string              `json:"model,omitempty"`
	Family         string              `json:"family"`
	Communication  string              `json:"communication"`
	Connection     inverter.Connection `json:"connection"`
	IntervalS      int                 `json:"interval_s"`
	CapacityKwp    float64             `json:"capacity_kwp,omitempty"`
	RegistryUnitID string              `json:"registry_unit_id,omitempty"`
	CreatedAt      time.Time           `json:"created_at"`
}

// LastReading is a source's most recent accepted reading, surfaced read-only on
// the setup page's "Zuletzt gelesen" line: the per-channel values and the
// wall-clock time they arrived (epoch ms, comparable to the endpoint's
// server_now_ms so the page computes an honest "vor X" against the DEVICE
// clock). A channel the source never delivered stays absent - never a
// fabricated 0. Pure display data; it drives no aggregation or control.
type LastReading struct {
	PvKw    *float64 `json:"pv_kw,omitempty"`    // Erzeuger generation (kW)
	PowerKw *float64 `json:"power_kw,omitempty"` // Netz signed grid power (kW, +Bezug/-Einspeisung)
	LoadKw  *float64 `json:"load_kw,omitempty"`  // Consumer load (kW, >= 0)
	// RelayOn is the switch state of a relay consumer source (shelly). For a
	// NON-metering relay it is the only per-reading fact (a load value would
	// be fabricated); the metering class carries it next to LoadKw.
	RelayOn *bool `json:"relay_on,omitempty"`
	// Inputs/Outputs are the digital input and relay output states of an I/O
	// module source (ebyte), in channel order (index 0 = DI1/DO1). States, not
	// energy: they never enter an aggregation.
	Inputs   []bool `json:"inputs,omitempty"`
	Outputs  []bool `json:"outputs,omitempty"`
	ReadAtMs int64  `json:"read_at_ms"`
}

// Request is what POST /api/sources accepts (the local web form). Role defaults
// to Erzeuger; communication/family/label are DERIVED from the catalog, so a
// client can never send an inconsistent transport (same guarantee as the
// inverter selection).
type Request struct {
	Role           string              `json:"role"`
	Label          string              `json:"label"`
	Brand          string              `json:"brand"`
	Model          string              `json:"model"`
	Family         string              `json:"family,omitempty"`
	Connection     inverter.Connection `json:"connection"`
	IntervalS      int                 `json:"interval_s,omitempty"`
	CapacityKwp    float64             `json:"capacity_kwp,omitempty"`
	RegistryUnitID string              `json:"registry_unit_id,omitempty"`
}

// Normalize validates a request against the inverter catalog and returns a
// normalized Source (transport + label derived, defaults filled). The returned
// Source has NO id yet - the caller assigns one via NewID (kept separate so the
// idempotent re-validation of an existing source keeps its id). A validation
// failure is a *ValidationError with a German message.
func Normalize(cat inverter.Catalog, req Request, now time.Time) (Source, error) {
	role := strings.TrimSpace(req.Role)
	if role == "" {
		role = RoleErzeuger
	}
	if !isKnownRole(role) {
		return Source{}, invalid("Diese Art von Energiequelle wird nicht unterstützt (nur zusätzliche PV-Anlagen, ein Netz-Zähler oder ein Verbraucher).")
	}

	// Reuse the exact inverter validation (brand/model/family + connection). The
	// same transport rules apply to a read-only source.
	sel, err := cat.Normalize(inverter.SelectionRequest{
		Brand:      req.Brand,
		Model:      req.Model,
		Family:     req.Family,
		Connection: req.Connection,
	}, now)
	if err != nil {
		// Surface the inverter validation message as a sources ValidationError so
		// callers deal with one error type.
		var ve *inverter.ValidationError
		if errors.As(err, &ve) {
			return Source{}, &ValidationError{Msg: ve.Msg}
		}
		return Source{}, err
	}

	interval := req.IntervalS
	if interval == 0 {
		interval = defaultIntervalS
	}
	if interval < minIntervalS || interval > maxIntervalS {
		return Source{}, invalid("Das Mess-Intervall muss zwischen %d und %d Sekunden liegen.", minIntervalS, maxIntervalS)
	}

	cap := req.CapacityKwp
	if cap < 0 || cap > maxCapacityKwp {
		return Source{}, invalid("Die Anlagenleistung (kWp) ist ungültig.")
	}

	label := strings.TrimSpace(req.Label)
	if label == "" {
		label = sel.Label
	}

	src := Source{
		Role:           role,
		Label:          label,
		Brand:          sel.Brand,
		Model:          sel.Model,
		Family:         sel.Family,
		Communication:  sel.Communication,
		Connection:     sel.Connection,
		IntervalS:      interval,
		CapacityKwp:    cap,
		RegistryUnitID: strings.TrimSpace(req.RegistryUnitID),
		CreatedAt:      now.UTC(),
	}
	return src, nil
}

// idAlphabet has no 0/O/1/l/i lookalikes (same rationale as the device ref).
const idAlphabet = "abcdefghjkmnpqrstuvwxyz23456789"

// NewID returns a short random local source id. Since the deterministic ids
// below it is only the COLLISION fallback (a second source with the identical
// transport identity - not a valid setup, but never a crash).
func NewID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	for i := range b {
		b[i] = idAlphabet[int(b[i])%len(idAlphabet)]
	}
	return "src-" + string(b)
}

// DeterministicID derives the source id from the TRANSPORT IDENTITY (role +
// communication + ip/port + the per-transport device discriminator), so
// deleting and re-adding the SAME physical device converges on the SAME id.
//
// This is load-bearing for the cloud (scout vp-vier-erzeuger-p9): the portal
// pins an adopted entity to the source id (measurement_point.edge_source_id).
// With random ids, every delete + re-add - the only way to "rename" a source
// before the label PUT existed - minted a new id, orphaned the pin, made the
// same physical inverter reappear as "Neues Gerät gefunden", and the re-
// adoption created a SECOND entity for it (the Pilsting ghost producer). With
// deterministic ids the pin survives the churn.
//
// The role is part of the identity ON PURPOSE: re-adding the same box under a
// DIFFERENT role (Erzeuger -> Netz-Zähler) must NOT revive a pin whose entity
// carries the old role - that mismatch surfaces honestly as an orphaned pin
// instead. Labels/intervals/kWp are display/master data and deliberately NOT
// part of the identity.
func DeterministicID(s Source) string {
	sum := sha256.Sum256([]byte(TransportIdentity(s)))
	id := make([]byte, 8)
	for i := range id {
		id[i] = idAlphabet[int(sum[i])%len(idAlphabet)]
	}
	return "src-" + string(id)
}

// TransportIdentity is WHICH PHYSICAL DEVICE a source is: role + communication
// + address + the per-transport discriminator, rendered as one stable string.
// DeterministicID is nothing but its hash - the two can therefore never drift,
// which is why every "is this the same box?" question in this codebase is asked
// HERE and not by re-listing the fields somewhere else.
//
// It exists as its own exported function because a second consumer needs the
// question WITHOUT the answer: componentapply must recognise a device it
// already runs in order to KEEP that device's local id (see its Derive), and
// comparing derived ids alone cannot do that - a plant whose sources were
// created before the deterministic ids existed carries random ones, and
// re-minting them is exactly what tears a portal pin apart.
func TransportIdentity(s Source) string {
	parts := []string{s.Role, s.Communication, strings.TrimSpace(s.Connection.IP),
		strconv.Itoa(s.Connection.Port)}
	switch s.Communication {
	case inverter.CommSolarmanV5:
		parts = append(parts, strings.TrimSpace(s.Connection.Serial),
			strconv.Itoa(s.Connection.MbSlaveID))
	case inverter.CommModbusTCP, inverter.CommFroniusSunSpec, inverter.CommSunSpecTCP,
		inverter.CommKacoModbus, inverter.CommEbyteModbusTCP, inverter.CommDeyeModbusTCP:
		parts = append(parts, strconv.Itoa(s.Connection.UnitID))
	case inverter.CommSmaEmeter:
		parts = append(parts, strings.TrimSpace(s.Connection.Serial))
	case inverter.CommKacoHTTP:
		// Die Seriennummer adressiert EINEN Wechselrichter hinter der
		// Kommunikationseinheit - zwei Geraete an EINEM Stick sind zwei
		// Messpunkte unter derselben IP.
		parts = append(parts, strings.TrimSpace(s.Connection.Serial))
	case inverter.CommShellyHTTP:
		// A multi-channel Shelly (2PM) is one box with two independent relays:
		// each channel is its own physical measurement point. An output SET
		// (one heating rod over several outputs) is one device of its own -
		// "set:" keeps it apart from every single output.
		if s.Connection.Channels != "" {
			parts = append(parts, "set:"+string(s.Connection.Channels))
		} else {
			parts = append(parts, strconv.Itoa(s.Connection.Channel))
		}
	}
	return strings.Join(parts, "\n")
}

// TopicPrefix is the local-bus namespace additional sources publish their
// readings under: edge/sources/{id}/telemetry.
const TopicPrefix = "edge/sources/"

// TopicWildcard subscribes to every source's telemetry.
const TopicWildcard = TopicPrefix + "+/telemetry"

// TopicConfig is the retained selection array the core publishes for Node-RED
// (sibling of edge/inverter/config).
const TopicConfig = "edge/sources/config"

// The meter details a meter source (a Shelly three-phase meter as grid meter
// or sub-meter) carries next to its role channel on edge/sources/{id}/telemetry
// (Unterverteilungen, Konzept vp-unterzaehler-anzeige B1): the counters in kWh
// and the power per phase in kW. The names are the ENTITY channels of a meter
// (type catalog `sub-meter`; a grid meter read through a meter): energy_kwh is
// the import counter, so the house rule "the energy of a period is the
// counter's increase" applies to it unchanged.
const (
	MeterEnergyKwh       = "energy_kwh"
	MeterEnergyExportKwh = "energy_export_kwh"
	MeterPowerL1Kw       = "power_l1_kw"
	MeterPowerL2Kw       = "power_l2_kw"
	MeterPowerL3Kw       = "power_l3_kw"
)

// MeterDetailChannels are the meter details in a fixed order.
var MeterDetailChannels = []string{MeterEnergyKwh, MeterEnergyExportKwh, MeterPowerL1Kw, MeterPowerL2Kw, MeterPowerL3Kw}

// IDFromTopic extracts the source id from edge/sources/{id}/telemetry, or ""
// when the topic does not match that shape.
func IDFromTopic(topic string) string {
	if !strings.HasPrefix(topic, TopicPrefix) || !strings.HasSuffix(topic, "/telemetry") {
		return ""
	}
	mid := strings.TrimSuffix(strings.TrimPrefix(topic, TopicPrefix), "/telemetry")
	if mid == "" || strings.Contains(mid, "/") {
		return ""
	}
	return mid
}

// busEntry renders one source into the retained-config object Node-RED reads to
// self-wire the read adapter: only the connection fields the chosen transport
// uses (mirrors inverter.Selection.BusPayload).
func (s Source) busEntry() map[string]any {
	conn := map[string]any{
		"ip":   s.Connection.IP,
		"port": s.Connection.Port,
	}
	switch s.Communication {
	case inverter.CommSolarmanV5, inverter.CommDeyeModbusTCP:
		if s.Communication == inverter.CommDeyeModbusTCP {
			// The same Deye over its stick's Modbus TCP: the unit, no serial.
			conn["unit_id"] = s.Connection.UnitID
		} else {
			conn["serial"] = s.Connection.Serial
		}
		conn["mb_slave_id"] = s.Connection.MbSlaveID
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		// The narrow "the BMS reports no SoC" opt-in. A battery-family Deye is
		// normally the PRIMARY inverter, but it can sit here too (a second hybrid
		// as an Erzeuger source), and the same decode gate applies - so the flag
		// travels with the device wherever it is configured. Absent = false.
		conn["allow_missing_soc"] = s.Connection.AllowMissingSoc
		// Its companion, the voltage-based SoC estimate: same reasoning - a
		// battery-family Deye can sit here too (a second hybrid as an Erzeuger
		// source), and the SoC gate is in the same decoder.
		if s.Connection.SocFromVoltage != nil {
			conn["soc_from_voltage"] = map[string]any{
				"v_empty": s.Connection.SocFromVoltage.VEmpty,
				"v_full":  s.Connection.SocFromVoltage.VFull,
			}
		}
		conn["power_scale"] = s.Connection.PowerScale
	case inverter.CommModbusTCP:
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
	case inverter.CommFroniusSolarAPI:
		// Fronius Solar API over HTTP (mirrors inverter.Selection.BusPayload):
		// the per-source reader derives scheme + URL from these, so without them
		// a GEN24's insecure_tls redirect and the grid-sign escape hatch are lost.
		conn["insecure_tls"] = s.Connection.InsecureTLS
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
	case inverter.CommKacoHTTP:
		// KACO/AISWEI-App-Schnittstelle (spiegelt inverter.Selection.BusPayload):
		// ohne die Seriennummer beantwortet der Stick keinen Messwert-Abruf, und
		// ohne die zwei Vorzeichen-Klappen waere der Ausweg der Kalibrierung
		// unerreichbar (die BusPayload-Lehre aus fm/vp-deye-sign-fix-v6).
		conn["serial"] = s.Connection.Serial
		conn["insecure_tls"] = s.Connection.InsecureTLS
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
	case inverter.CommKacoModbus:
		// KACO hybrid NH3 ueber seinen eigenen Ethernet-Port.
		conn["unit_id"] = s.Connection.UnitID
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
	case inverter.CommHuaweiModbus:
		// Huawei SUN2000 (+ LUNA2000) over its own Modbus TCP server (mirrors
		// inverter.Selection.BusPayload): the unit id (0 direct, mostly 1
		// behind the Smart Dongle) and the two READ sign hatches - without them
		// a second SUN2000 as an Erzeuger or Netz source would be read at unit 0
		// with the factory signs, whatever the form said.
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
	case inverter.CommSmaEmeter:
		conn["serial"] = s.Connection.Serial
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
	case inverter.CommKacoSerial:
		// Powador behind an RS485-to-Ethernet converter: the RS485 bus address
		// (1-32) is the reader's one addressing field - without it every
		// Powador source would be asked as "#010" (scout vp-kundenanlage-drei-
		// geraete: the saved address never reached the bus config).
		conn["address"] = s.Connection.Address
	case inverter.CommFroniusSunSpec, inverter.CommSunSpecTCP:
		// SunSpec-live over Modbus TCP (mirrors inverter.Selection.BusPayload);
		// `sunspec_tcp` is the SAME way under a brand-neutral id (IsSunSpecTCP).
		// without these, Node-RED's per-source SunSpec reader falls back to
		// unit 1 / model_type auto and loses the grid-sign escape hatch.
		conn["unit_id"] = s.Connection.UnitID
		conn["model_type"] = s.Connection.ModelType
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		// The CURTAILMENT write form. It must ride the SOURCE config, because a
		// Fronius is curtailed as an Erzeuger SOURCE (sunspec/curtail.js), not as
		// the primary inverter - without it the flip-back is unreachable and the
		// plan node silently falls back to the FC16 default.
		conn["curtail_write_fc"] = s.Connection.CurtailWriteFc
	}
	out := map[string]any{
		"id":            s.ID,
		"role":          s.Role,
		"brand":         s.Brand,
		"model":         s.Model,
		"family":        s.Family,
		"communication": s.Communication,
		"connection":    conn,
		"interval_s":    s.IntervalS,
		"capacity_kwp":  s.CapacityKwp,
	}
	if s.DataSourceID != "" {
		out["data_source_id"] = s.DataSourceID
	}
	return out
}

// BusConfig builds the retained edge/sources/config payload: the schema version
// plus the array of sources (each carrying only its transport's connection
// fields). An empty list yields an empty array, which CLEARS the retained
// config for Node-RED.
//
// Core-owned sources (Shelly, Ebyte I/O module) are EXCLUDED: the CORE owns
// the whole device socket (source poll, connection test AND the consumer
// executor, internal/shelly + internal/ebyte - single-writer), so Node-RED
// must never see them - a forwarded entry would only produce the sources
// store's permanent NICHT-VERDRAHTET warning for a transport the flow
// deliberately has no reader for.
func BusConfig(list []Source) []byte {
	entries := make([]map[string]any, 0, len(list))
	for _, s := range list {
		if inverter.IsCoreOwned(s.Communication) {
			continue // core-owned transport, not flow-read
		}
		entries = append(entries, s.busEntry())
	}
	raw, _ := json.Marshal(map[string]any{
		"schema_version": SchemaVersion,
		"sources":        entries,
	})
	return raw
}

// --- Store: persist the source list across restarts (data-dir/sources.json),
// mirroring inverter.Store's atomic write. ---

// Store persists the additional-source list.
type Store struct{ path string }

// NewStore stores the list under dir (created if needed).
func NewStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &Store{path: filepath.Join(dir, "sources.json")}, nil
}

// Save writes the list atomically.
func (s *Store) Save(list []Source) error {
	if list == nil {
		list = []Source{}
	}
	raw, err := json.Marshal(list)
	if err != nil {
		return err
	}
	tmp := s.TempPath()
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// TempPath is the scratch file Save writes before the atomic rename.
//
// It is EXPORTED for exactly one caller shape: a test that needs the persist
// to FAIL (the rollback guards in agent.AddSource/DeleteSource). Put a
// DIRECTORY here and the write dies with EISDIR - a TYPE error, which no
// privilege can override; it is the same trick enroll's
// TestLocalInitFailureSurfacesDeviceError uses from the other side (a regular
// file where a directory belongs -> ENOTDIR).
//
// ⚠ NEVER force such a failure with file permissions instead. The CI runner
// is root, root bypasses the DAC write check, so `chmod 0500` on the data dir
// changes nothing there - the write succeeds, the "expected a failure"
// assertion fires and reds the release gate on a perfectly sound tree, while
// every developer machine stays green. That is precisely how the edge release
// gate failed on tag edge-2026.08.21 (agent.TestDeleteSourceRollsBackOnPersistFailure).
func (s *Store) TempPath() string { return s.path + ".tmp" }

// Load returns the persisted list, ok=false if none exists yet.
func (s *Store) Load() ([]Source, bool, error) {
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	var list []Source
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, false, fmt.Errorf("gespeicherte Energiequellen beschädigt: %w", err)
	}
	return list, true, nil
}

// --- Balance settings: operator-declared topology facts for the site power
// balance (persisted in data-dir/balance.json, edge-local only - never
// published on any bus/cloud contract). ---

// BalanceSettings holds what the operator DECLARED about the site's metering
// topology - facts the agent cannot measure itself but needs to derive the
// true house consumption.
type BalanceSettings struct {
	// PrimaryGridNotSiteTotal is the expert OPT-OUT from the house-consumption
	// standard (captain decree 2026-07-17: house = pv_total + grid − battery is
	// THE rule whenever a site grid value exists). By DEFAULT (false) the
	// primary inverter's own grid measurement (its CT) is taken to sit at the
	// point of common coupling and to measure the WHOLE site's grid exchange -
	// including the feed-in of any additional AC-coupled Erzeuger sources - so
	// the standard balance runs off it whenever no dedicated Netz meter is
	// authoritative (a single inverter with no sources trivially IS the
	// connection point). Setting true declares the genuinely different
	// topology "Die Netzmessung des Wechselrichters sitzt NICHT am
	// Hausanschluss": the primary's grid reading then never serves as the site
	// grid and the raw-load fallback path applies instead. A dedicated Netz
	// meter always takes precedence over both.
	PrimaryGridNotSiteTotal bool `json:"primary_grid_not_site_total"`

	// --- K6 (Führungsgerät je Netzpunkt, guards/leader.go) ---

	// PrimaryMeterLocation is WHERE the selection's own meter sits - the
	// Pflichtangabe for "Gerät regelt": "netzpunkt" | "woanders" | "unbekannt"
	// ("" = not stated = unbekannt). It is the same fact as the expert opt-out
	// above, stated positively: "woanders" and PrimaryGridNotSiteTotal are
	// kept in step by Normalize, so the house balance and the control path can
	// never disagree about the topology.
	PrimaryMeterLocation string `json:"primary_meter_location,omitempty"`
	// FurtherStorage is what a further storage at the same connection point
	// does: "keine" | "folger" (the manufacturer's master/slave) | "halten"
	// (holds / fixed setpoint / own self-consumption off) | "regelt_selbst"
	// (a second regulator on the same meter). "" = none declared.
	FurtherStorage string `json:"further_storage,omitempty"`
	// ExportBackstop is the installer's statement whether the site's feed-in
	// limit is held DEVICE-SIDE when the box fails: "vorhanden" | "keiner" |
	// "" (not stated). The box never writes that setting (E5 A).
	ExportBackstop string `json:"export_backstop,omitempty"`
}

// The closed vocabularies of the K6 fields (twins of the guards constants,
// which this package cannot import).
var (
	meterLocations  = map[string]bool{"": true, "netzpunkt": true, "woanders": true, "unbekannt": true}
	furtherStorages = map[string]bool{"": true, "keine": true, "folger": true, "halten": true, "regelt_selbst": true}
	exportBackstops = map[string]bool{"": true, "keiner": true, "vorhanden": true}
)

// Normalize validates the K6 words and keeps the meter location and the expert
// opt-out in step: "woanders" IS the opt-out, and a set opt-out makes an
// unstated or contradicting location "woanders". The opt-out is the older and
// the stronger statement (it already changes the house balance), so it wins a
// contradiction instead of being silently cleared.
func (b BalanceSettings) Normalize() (BalanceSettings, error) {
	if !meterLocations[b.PrimaryMeterLocation] {
		return b, fmt.Errorf("unbekannter Zählerort %q", b.PrimaryMeterLocation)
	}
	if !furtherStorages[b.FurtherStorage] {
		return b, fmt.Errorf("unbekannte Angabe zu weiteren Speichern %q", b.FurtherStorage)
	}
	if !exportBackstops[b.ExportBackstop] {
		return b, fmt.Errorf("unbekannte Angabe zum Rückhalt der Einspeisegrenze %q", b.ExportBackstop)
	}
	switch {
	case b.PrimaryMeterLocation == "woanders":
		b.PrimaryGridNotSiteTotal = true
	case b.PrimaryGridNotSiteTotal:
		b.PrimaryMeterLocation = "woanders"
	}
	return b, nil
}

// MeterLocation is the effective meter location: the stated one, "woanders"
// for a legacy opt-out, "unbekannt" when nothing is stated.
func (b BalanceSettings) MeterLocation() string {
	switch {
	case b.PrimaryMeterLocation != "":
		return b.PrimaryMeterLocation
	case b.PrimaryGridNotSiteTotal:
		return "woanders"
	default:
		return "unbekannt"
	}
}

// BalanceStore persists the balance settings, mirroring Store's atomic write.
type BalanceStore struct{ path string }

// NewBalanceStore stores the settings under dir (created if needed).
func NewBalanceStore(dir string) (*BalanceStore, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &BalanceStore{path: filepath.Join(dir, "balance.json")}, nil
}

// Save writes the settings atomically.
func (s *BalanceStore) Save(cfg BalanceSettings) error {
	raw, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// Load returns the persisted settings, ok=false if none exist yet.
//
// Migration of the pre-standard balance.json (opt-IN era): the file used to
// carry `primary_grid_is_site_total` (default false = the old estimate). Under
// the captain-decreed standard the balance is ON by default, so a legacy file
// migrates to opt-out=false REGARDLESS of the old value - an explicit legacy
// ON stays on, and a legacy false was almost always just the old default, not
// a topology statement (the genuinely different topology is re-declared once
// via the new expert opt-out on the setup page). A file that already carries
// the new key uses it verbatim.
func (s *BalanceStore) Load() (BalanceSettings, bool, error) {
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return BalanceSettings{}, false, nil
	}
	if err != nil {
		return BalanceSettings{}, false, err
	}
	// A legacy `primary_grid_is_site_total` key in the raw file is simply not
	// mapped (unknown keys are ignored): its value is deliberately NOT honored
	// as an opt-out - see the migration rule above.
	var stored struct {
		NotSiteTotal   *bool  `json:"primary_grid_not_site_total"`
		MeterLocation  string `json:"primary_meter_location"`
		FurtherStorage string `json:"further_storage"`
		ExportBackstop string `json:"export_backstop"`
	}
	if err := json.Unmarshal(raw, &stored); err != nil {
		return BalanceSettings{}, false, fmt.Errorf("gespeicherte Bilanz-Einstellungen beschädigt: %w", err)
	}
	cfg := BalanceSettings{PrimaryMeterLocation: stored.MeterLocation,
		FurtherStorage: stored.FurtherStorage, ExportBackstop: stored.ExportBackstop}
	if stored.NotSiteTotal != nil {
		cfg.PrimaryGridNotSiteTotal = *stored.NotSiteTotal
	}
	// A word this build does not know (a newer image wrote it, then a rollback)
	// must not become permission: the K6 fields fall back to "not stated",
	// which refuses "Gerät regelt" - the opt-out keeps its value.
	if norm, err := cfg.Normalize(); err == nil {
		cfg = norm
	} else {
		cfg = BalanceSettings{PrimaryGridNotSiteTotal: cfg.PrimaryGridNotSiteTotal}
		if cfg.PrimaryGridNotSiteTotal {
			cfg.PrimaryMeterLocation = "woanders"
		}
	}
	return cfg, true, nil
}
