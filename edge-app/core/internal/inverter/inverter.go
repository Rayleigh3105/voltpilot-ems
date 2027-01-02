// Package inverter models the customer's ONE inverter choice made in the local
// Edge-App web UI (brand -> family/type -> communication -> connection params)
// and turns it into the retained `edge/inverter/config` message that Layer 1
// (Node-RED) reads to self-wire the right read adapter.
//
// The captain's rule fixes the communication method per brand: a Deye behind
// its WiFi datalogger is the special Solarman-V5 case (TCP 8899); every other
// brand is generic Modbus-TCP (502). So the customer never picks a transport
// by hand - it follows from the brand.
//
// Read/monitoring only: NOTHING here controls the inverter.
//
// Contract for the Node-RED tranche: edge-app/INVERTER-CONFIG.md (kept in sync
// with the Catalog + Selection here). The retained payload is versioned by
// SchemaVersion; the catalog is data-driven so more brands/fields are additive.
package inverter

import (
	"encoding/json"
	"errors"
	"fmt"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/smaemeter"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// SchemaVersion is the version of the edge/inverter/config payload shape.
const SchemaVersion = "1.0"

// Communication methods.
const (
	CommSolarmanV5 = "solarman_v5" // Deye WiFi datalogger, Modbus-RTU over TCP 8899
	// CommDeyeModbusTCP reads a Deye through the Modbus TCP of its logger stick
	// (plain MBAP frames, port 502, unit 1): the newer sticks (field 25.11.2026,
	// DYDA_WiBLE) offer no Solarman V5 on 8899; Modbus TCP is switched on in the
	// stick's web page. Same register map, decoder and control as solarman_v5 -
	// only the transport differs. Edge Light only (Go core); the Docker box's
	// Node-RED does not read it.
	CommDeyeModbusTCP   = "deye_modbus_tcp"
	CommModbusTCP       = "modbus_tcp"        // generic Modbus/SunSpec over TCP 502
	CommFroniusSolarAPI = "fronius_solar_api" // Fronius Solar API (local HTTP/JSON), like HA
	// CommFroniusSunSpec reads a Fronius inverter over real SunSpec Modbus TCP
	// (dynamic model discovery, port 502) - the path for a Fronius Eco 27.0-3-S
	// whose Solar API does not work. Read-only (telemetry); control is a separate
	// bench-gated increment. See nodered/sunspec/sunspec-live.js + FRONIUS.md.
	CommFroniusSunSpec = "fronius_sunspec"
	// CommGoeHTTP reads a go-e Charger (wallbox) over its local HTTP API v2 (LAN
	// HTTP/JSON, keyless, port 80): ONE GET to /api/status returns the charging
	// power, which VoltPilot maps onto the CONSUMER load channel. Read-only by
	// construction (no charge/current control). See nodered/goe/goe-api.js.
	CommGoeHTTP = "goe_http_api"
	// CommShellyHTTP is a Shelly relay/plug switching a consumer (heating rod,
	// pump, generic load) over its local HTTP API (LAN, keyless, port 80).
	// The generation dialect (Gen1 REST vs Gen2+ RPC) and the metering
	// capability (1PM/Plug-S class vs plain relay) are DETECTED once by the
	// CORE and persisted - never configured by the operator. Unlike every
	// other transport the CORE owns the whole socket (source poll, connection
	// test AND the consumer-control executor, internal/shelly) - single
	// writer, no Node-RED read path. See nodered/SHELLY.md.
	CommShellyHTTP = "shelly_http"
	// CommShellyEMHTTP reads a Shelly ENERGY METER of the Gen2+ line (Pro 3EM,
	// Pro 3EM-400 in the profile "triphase") over its local HTTP RPC: ONE GET
	// of Shelly.GetStatus per cycle, the total and per-phase active power of
	// em:0 and the energy counters of emdata:0. READ-ONLY - a meter has nothing
	// to switch, so no Switch.* or *.SetConfig call is ever made. Its own
	// communication (not shelly_http) because shelly_http is the CORE's relay
	// executor: a meter there would be polled with Switch.GetStatus and has no
	// switch. Edge Light reads it in Layer 1 (internal/shellyem, a grid meter
	// at the connection point or a sub-meter as a consumer source); the Docker
	// box does not read it yet (follow-up), its Node-RED names it as unknown.
	CommShellyEMHTTP = "shelly_em_http"
	// CommSmaEmeter listens to the multicast an SMA Energy Meter or Sunny Home
	// Manager sends by itself (internal/smaemeter); the serial number names it.
	CommSmaEmeter = "sma_emeter"
	// CommEbyteModbusTCP is an Ebyte M31-U distributed I/O host (digital
	// inputs + relay outputs, expandable by U-series modules) over Modbus TCP.
	// Like Shelly the CORE owns the whole socket (source poll, connection test
	// and the per-channel consumer executor, internal/ebyte) - no Node-RED
	// read path. The module stack is DISCOVERED from the device, never
	// configured. See nodered/EBYTE.md.
	CommEbyteModbusTCP = "ebyte_modbus_tcp"
	// CommKostalModbus reads a KOSTAL PLENTICORE battery inverter over the
	// vendor's own Modbus-TCP server (TCP 1502, Unit-ID 71 - NOT the generic 502/1
	// defaults, which is why this is its own communication like fronius_sunspec):
	// fixed register map per the official interface description (Rev. 2.9), see
	// nodered/kostal/kostal-decode.js + the scout report
	// data/vp-kostal-plenticore-s5. Read-only in this increment; the control path
	// (external battery management, Tier 2) is a separate gated increment.
	CommKostalModbus = "kostal_modbus"
	// CommSunSpecTCP is the NEUTRAL name of the real SunSpec-live read path over
	// Modbus TCP (dynamic model discovery, port 502) - the same adapter
	// CommFroniusSunSpec runs, under an id that does not name a brand.
	//
	// ⚠ WARUM EINE ZWEITE KENNUNG UND KEIN UMBENENNEN: `fronius_sunspec` ist eine
	// PERSISTIERTE Kennung (Selection, Quellen-Config, Vorlagen-Schluessel, die
	// zwei Fronius Eco der Anlage Herzogau). Sie bleibt BYTE-GLEICH; jeder
	// Konsument akzeptiert beide Werte als denselben Weg (die Alias-Regel der
	// Katalog-Neustruktur, PR 473). Neue Marken auf diesem Weg - KACO ist die
	// erste - tragen die neutrale Kennung, damit auf einer Betreiber-Flaeche
	// nie „Fronius SunSpec" ueber einem KACO steht.
	CommSunSpecTCP = "sunspec_tcp"
	// CommKacoHTTP reads the AISWEI/Solplanet platform KACO sells as blueplanet
	// NX1/NX3 and hybrid NH3 over the local HTTP-JSON API on port 8484 of its
	// communication unit (`getdevdata.cgi?device=2|3|4`).
	//
	// ⚠ WARUM DAS DER VORGABE-WEG DIESER PLATTFORM IST: der Stick kennt die
	// Modi „Datenupload/SmartCloud" ODER „Modbus TCP IP Server", NIE beides -
	// wer Modbus einschaltet, nimmt dem Kunden seine KACO-App. Die 8484-API
	// laeuft PARALLEL zur Cloud. Siehe nodered/kaco/kaco-http.js.
	CommKacoHTTP = "kaco_http"
	// CommKacoModbus reads a KACO hybrid NH3 over the AISWEI-NATIVE register map
	// on the inverter's OWN Ethernet port (TCP 502, Unit-ID 1) - the expert way
	// out for a device whose communication unit does not serve the 8484 API. It
	// bypasses the stick, so it costs no cloud connection either.
	// See nodered/kaco/aiswei-decode.js.
	CommKacoModbus = "kaco_modbus"
	// CommHuaweiModbus reads a Huawei SUN2000 (L1/M1/MB0/MAP0) over the vendor's
	// own fixed Modbus-TCP register map (TCP 502; the LUNA2000 battery has no
	// communication path of its own and rides the SAME connection's storage
	// registers - one device, one socket). Modbus TCP must be enabled on the
	// inverter via an installer account, and only ONE client may hold the
	// connection at a time (the internal WiFi AP in particular drops the
	// FusionSolar app while a Modbus client is attached; a Smart Dongle allows
	// both in parallel) - catalog/control-profiles/profiles/huawei.json `fallen`.
	// See nodered/huawei/huawei-decode.js.
	CommHuaweiModbus = "huawei_modbus"
	// CommKacoSerial reads a KACO Powador device from BEFORE the TL3/Ethernet
	// generation (e.g. 2500xi...8000xi and older non-"xi" single-phase models
	// such as the Powador 3200 - INT) over KACO's own serial ASCII protocol
	// (RS232/RS485, 9600 8N1, bus address 1-32) - NOT Modbus, no
	// discovery walk. The device itself has no network port; VoltPilot
	// reaches it through a TRANSPARENT RS485-to-Ethernet converter (e.g.
	// Waveshare "RS485 TO ETH", USR-TCP232 class) in TCP-server mode: the
	// converter passes the serial bytes through unchanged, so the adapter
	// dials a plain TCP socket and speaks the exact same protocol it would
	// over a local /dev/ttyUSB*. Read-only - this generation has no
	// documented remote-control register at all. See
	// nodered/kaco/kaco-serial-decode.js + nodered/KACO.md.
	CommKacoSerial = "kaco_serial"
	// CommKostalDxs reads a classic KOSTAL PIKO (3.0-20 / 10-20, web UI from
	// UI 06) over its local HTTP-JSON API `/api/dxs.json` (port 80, no
	// authentication for measurement values - same device class/discipline as
	// kaco_http). This is the VORGABE-weg (report data/vp-kostal-piko20-anbindung
	// §0/§2.4): it runs already (the field precedent reads one id every 5 s
	// without a login), needs no hardware and no intervention at the inverter.
	// String device, no battery. See nodered/kostal/kostal-dxs-decode.js.
	CommKostalDxs = "kostal_dxs"
	// CommKostalPikoRtu reads the SAME PIKO line over Modbus RTU on its RS485
	// terminal, protocol switched to "Modbus" at the device, through a
	// TRANSPARENT RS485-to-Ethernet gateway (the kaco_serial hardware class -
	// VoltPilot already runs a Waveshare "RS485 TO ETH (B)" for the Powador
	// serial path, nodered/KACO.md:249-264). 19200 Baud, 8E1, function 03
	// (read holding registers) from register 30001.
	//
	// ⚠ DIE REGISTERKARTE IST NICHT HERSTELLERDOKUMENTIERT. KOSTAL gibt sie nur
	// über den Service heraus (siehe nodered/KOSTAL.md Abschnitt 7.2); die hier
	// genutzte Karte stammt aus einem Community-Treiber (thenebu/dbus-kostal-piko,
	// „reverse-engineered and verified against the Piko's HTTP API"), siehe
	// Scout-Bericht §3.2. Deshalb ist dieser Weg der AUSWEG, nie die Vorgabe
	// (Model.Transports[0] bleibt kostal_dxs), und „Verbindung testen" führt auf
	// diesem Weg zusaetzlich die Gegenprobe gegen die Web-API, wenn beide Adressen
	// erreichbar sind (Connection.CrossCheckIP) - die eingebaute Absicherung
	// gegen eine unbelegte Registerzuordnung.
	CommKostalPikoRtu = "kostal_piko_rtu"
)

// IsSunSpecTCP reports whether a communication id names the SunSpec-live read
// path over Modbus TCP. It is the ONE place that knows the two ids are the same
// way - every consumer asks here instead of comparing strings twice.
func IsSunSpecTCP(comm string) bool {
	return comm == CommFroniusSunSpec || comm == CommSunSpecTCP
}

// macPattern is the normalized MAC form a connection pins.
var macPattern = regexp.MustCompile(`^[0-9a-f]{2}(:[0-9a-f]{2}){5}$`)

// KeepsMAC reports whether a connection of this communication keeps a pinned
// MAC through normalization. Every other communication has it cleared there,
// so a MAC the portal stored for such a device would never reach the box's
// running configuration - the Wiederfinden of a portal-managed plant
// (agent/wiederfinden.go) therefore only reports MACs for these.
func KeepsMAC(comm string) bool {
	switch comm {
	case CommEbyteModbusTCP, CommHuaweiModbus, CommKacoSerial:
		return true
	}
	return false
}

// normalizeOptionalMAC brings a configured MAC into its pinned form
// ("00:54:2c:84:9b:90") or refuses a malformed one. Empty stays empty - the
// device search's Wiederfinden (geraetesuche/suche/wiederfinden.go) learns it
// itself at the next successful read, the same way the box already pins
// ebyte's on first contact (internal/ebyte store); this is only the gate that
// keeps whatever gets pinned in one normalized shape across every
// communication, not just that one.
func normalizeOptionalMAC(mac string) (string, error) {
	mac = strings.TrimSpace(mac)
	if mac == "" {
		return "", nil
	}
	mac = strings.ReplaceAll(strings.ToLower(mac), "-", ":")
	if !macPattern.MatchString(mac) {
		return "", invalid("Die MAC-Adresse hat nicht die Form 00:54:2c:84:9b:90.")
	}
	return mac, nil
}

// IsCoreOwned reports whether the CORE owns the whole device socket for a
// communication (reads, connection test and control): such a source never
// reaches the Node-RED readers, the generic register tools or the measurement
// runtime - a second path to the same device would break single-writer.
func IsCoreOwned(comm string) bool {
	return comm == CommShellyHTTP || comm == CommEbyteModbusTCP
}

// Brand ids.
const (
	BrandDeye          = "deye"
	BrandGenericModbus = "generic_modbus"
	BrandFronius       = "fronius"
	// BrandFroniusSunSpec is a separate catalog entry (not a second communication
	// on BrandFronius) so the per-brand-fixed-communication model stays unchanged:
	// "Fronius" = Solar API (HTTP), "Fronius (Modbus / SunSpec)" = SunSpec Modbus.
	BrandFroniusSunSpec = "fronius_sunspec"
	// BrandSMA and BrandSolarEdge are read over SunSpec only, and only as PV
	// inverters without a battery.
	BrandSMA       = "sma"
	BrandSolarEdge = "solaredge"
	// BrandGoe is the go-e Charger wallbox (a read-only CONSUMER measurement
	// point). Added as a source in the "Weitere Energiequellen" flow, not as a
	// primary inverter.
	BrandGoe = "go-e"
	// BrandShelly is a Shelly relay/plug switching a consumer (heating rod or
	// another switchable load). Added as a source with the Verbraucher role,
	// never as a primary inverter; the control path is the core executor
	// (internal/shelly).
	BrandShelly = "shelly"
	// BrandEbyte is Chengdu Ebyte's M31-U distributed I/O host: an I/O module
	// whose relay outputs switch consumers channel by channel and whose digital
	// inputs are read as device states. Never a primary inverter; the control
	// path is the core executor (internal/ebyte).
	BrandEbyte = "ebyte"
	// BrandKostal is the KOSTAL PLENTICORE BI battery inverter (AC-coupled,
	// battery-only - the DC side IS the battery, no MPPTs). It is a PRIMARY
	// inverter: it measures battery power + SoC and, via an attached KOSTAL
	// Smart Energy Meter, the grid power; the site's PV rides on other
	// inverters as Erzeuger sources. The hybrid PLENTICORE plus is deliberately
	// NOT offered yet (its PV DC registers are not decoded, and a battery-only
	// read of a PV-carrying hybrid would understate the house balance).
	BrandKostal = "kostal"
	// BrandKaco is KACO new energy (Neckarsulm; official short brand form
	// "KACO", the product lines are written lowercase - "blueplanet"). The
	// brand spans TWO device platforms, which is why its models carry their own
	// transports: the KACO-OWN line (blueplanet TL1/TL3, Powador TL3 with
	// Ethernet, NX3 M8/M10, gridsave) speaks real SunSpec Modbus TCP on port
	// 502, while the NX1/NX3 M2/M3/M5 and hybrid NH3 lines are an AISWEI/
	// Solplanet OEM behind a communication stick. See nodered/KACO.md.
	BrandKaco = "kaco"
	// BrandHuawei is Huawei's SUN2000 string inverter family (L1/M1/MB0/MAP0)
	// with the LUNA2000 battery attached to it. It is a PRIMARY inverter: PV,
	// battery SoC/power and (via an optional Huawei Smart Power Sensor) the
	// grid point all read through the SAME Modbus-TCP connection to the
	// inverter - the LUNA2000 has no communication path of its own. The
	// register map is fully documented (Huawei's own "SUN2000MA Modbus
	// Interface Definitions" Issue 08 + field sources, see huawei.json), but
	// NO device has ever been measured, so control stays bench_pending/
	// uncertified until a real-hardware certification run (scout report
	// data/vp-kundenanlage-huawei-s1).
	BrandHuawei = "huawei"
)

// Default ports per communication.
const (
	defaultSolarmanPort       = 8899
	defaultDeyeModbusPort     = 502 // Modbus TCP of a Deye logger stick (switched on in the stick)
	defaultDeyeModbusUnitID   = 1   // the inverter behind the stick answers at unit 1 (unit 0 stays silent, field 25.11.2026)
	defaultModbusPort         = 502
	defaultFroniusPort        = 80 // Fronius Solar API (HTTP); GEN24 self-signed HTTPS uses insecure_tls
	defaultFroniusSunSpecPort = 502
	defaultGoePort            = 80   // go-e Charger local HTTP API v2
	defaultShellyPort         = 80   // Shelly local HTTP API (both generations)
	defaultEbytePort          = 502  // Ebyte M31 Modbus TCP server
	defaultEbyteUnitID        = 1    // Ebyte M31 factory Modbus address
	defaultKostalPort         = 1502 // KOSTAL PLENTICORE Modbus-TCP server
	defaultKostalUnitID       = 71   // KOSTAL default Modbus Unit-ID (changeable on the device)
	defaultSunSpecTCPPort     = 502  // neutral SunSpec Modbus TCP (KACO and every later SunSpec brand)
	defaultSMAUnitID          = 126  // SMA answers SunSpec at its SMA unit id plus 123
	defaultSolarEdgePort      = 1502 // SolarEdge with SetApp; devices with a display use 502
	defaultKacoHTTPPort       = 8484 // KACO/AISWEI communication unit, local HTTP-JSON API
	defaultKacoNH3Port        = 502  // KACO hybrid NH3, own Ethernet port (AISWEI register map)
	defaultKacoNH3UnitID      = 1    // evcc `solplanet-modbus` reads the NH3 at unit 1
	defaultHuaweiPort         = 502  // Huawei SUN2000 own Modbus-TCP server
	defaultHuaweiUnitID       = 0    // Huawei factory slave id (direct WLAN/LAN); a Smart Dongle commonly uses 1
	defaultKacoSerialPort     = 8899 // common TCP-server-mode port of RS485-to-Ethernet converters (not a KACO norm - the converter sets its own)
	defaultKacoSerialAddress  = 1    // the lowest valid bus address (KACO operating manual 31001135-06: addresses are 1-32, never 0)
	defaultKostalDxsPort      = 80   // KOSTAL PIKO local HTTP-JSON API (/api/dxs.json)
	defaultKostalRtuPort      = 8899 // same converter hardware class as kaco_serial (RS485-to-Ethernet gateway, transparent TCP-server mode)
	defaultKostalRtuUnitID    = 1    // the Modbus device address is set at the inverter (Kommunikation -> RS485); 1 is the common field default, not a KOSTAL factory value
)

// Control tiers - the battery-control PRIMITIVE a brand exposes, decoupled from
// the read communication (design data/vp-battery-control-deepdive/report.md §1).
// The Node-RED control adapter (nodered/inverter-control-routing.js controlRoute)
// dispatches on this, so a new hybrid's control surface is catalog data, exactly
// like the read side. Higher tier = more real-time, higher risk. This is the
// declared surface; whether a live write ever happens is still gated end-to-end
// by the kill-switch (Config.ControlEnabled) AND per-model certification
// (Config.ControlCertified), never by the tier.
const (
	ControlTierReadOnly  = 0 // no certified control surface (read + monitor only)
	ControlTierSunSpec   = 1 // SunSpec Model 124 storage / Immediate Controls (RAM rate window + hold)
	ControlTierVendorEMS = 2 // vendor external-EMS: a true forced-watts RAM setpoint (Sungrow/SolarEdge)
	ControlTierToU       = 3 // vendor Time-of-Use window (EEPROM) - Deye/Sunsynk
)

// Geraetetypen - die DIMENSION, mit der der Anlege-Weg beginnt („Was moechten
// Sie anbinden?", Konzept data/vp-anlegen-rework/konzept.md, Captain-Entscheid 2).
//
// Sie ist eine Eigenschaft des GERAETS, nie des Verbindungswegs: eine go-e ist
// eine Wallbox, egal ob sie per HTTP oder spaeter anders gelesen wird, und ein
// Deye bleibt ein Wechselrichter. Vor dieser Dimension ordneten sich go-e und
// Shelly als Pseudo-MARKEN in die Herstellerliste ein („go-e (Wallbox)"), was
// eine Kategorie in eine Marke verwandelte und den Klammer-Zusatz im Namen
// erzwang.
//
// Das Vokabular ist VOLLSTAENDIG, auch wenn der eingebaute Katalog heute nur
// drei davon belegt - dieselbe Disziplin wie beim `kind`-Vokabular der
// Vorlagen-Tabelle. Ein Typ ohne Eintrag ist kein Versaeumnis, sondern die
// ehrliche Aussage „dafuer bringt die Box (noch) kein Lese-Profil mit":
//   - DeviceTypeChargePoint: eine OCPP-Ladesaeule verbindet sich SELBST zur Box
//     (internal/csms); sie wird nie aus diesem Katalog gewaehlt.
//   - DeviceTypeMeter: fuer einen reinen Zaehler gibt es kein eigenes
//     Decode-Profil - ein generischer Eintrag waere eine unbelegte Behauptung.
//   - DeviceTypeCustom: der Selbstbau-Baukasten definiert seine Kanaele selbst
//     (Cloud-Tabelle site_component_template), er hat keine Katalog-Vorlage.
const (
	DeviceTypeInverter    = "inverter"     // Wechselrichter / Speicher
	DeviceTypeWallbox     = "wallbox"      // Wallbox mit eigener lokaler Schnittstelle
	DeviceTypeSwitch      = "switch"       // schaltbarer Verbraucher (Relais/Schaltaktor)
	DeviceTypeIOModule    = "io_module"    // I/O-Modul: Eingaenge lesen, Ausgaenge je Kanal einem Verbraucher zuordnen
	DeviceTypeMeter       = "meter"        // Zaehler (reserviert, siehe oben)
	DeviceTypeChargePoint = "charge_point" // OCPP-Ladesaeule (reserviert, siehe oben)
	DeviceTypeCustom      = "custom"       // Eigenbau/Baukasten (reserviert, siehe oben)
)

// Transport ist EIN Verbindungsweg, ueber den die Geraete einer Marke gelesen
// werden. Er ist eine Eigenschaft des GERAETS, nie des Markennamens - die Regel,
// die den zweiten Fronius-Eintrag („Fronius (Modbus / SunSpec)") aufgeloest hat:
// ein Fronius Eco 27 spricht SunSpec Modbus, ein GEN24 die Solar API, und beide
// sind ein Fronius.
//
// Family ist das Decode-Profil DIESES Wegs. Es gilt nur dort, wo das MODELL
// keine eigene Registerkarte deklariert (Fronius/generisch: ein Profil je Weg);
// bei Deye/KOSTAL gehoert die Familie dem Modell (SG04LP3 != SG01HP3) und der
// Weg traegt keine.
type Transport struct {
	Communication string  `json:"communication"`
	Label         string  `json:"label"`
	Family        string  `json:"family,omitempty"`
	Note          string  `json:"note,omitempty"`
	Fields        []Field `json:"fields"`
	// EigeneVorlage: a way that is not the model's default still gets its own
	// built-in template (BuiltinTemplates) - the cloud keeps ONE communication
	// per template, so a way the portal must offer needs its own row. Today
	// only the Deye over its stick's Modbus TCP.
	EigeneVorlage bool `json:"-"`
	// ReadOnly: nothing is written over this way, whatever the brand's control
	// tier says.
	ReadOnly bool `json:"-"`
	// Verdeckt: no model lists this way, so no form offers it; a stored
	// request that names it still resolves.
	Verdeckt bool `json:"-"`
}

// numberDefault is the default the form shows for a number field, so that a
// request leaving it out means the same as the form.
func (t Transport) numberDefault(key string, fallback int) int {
	for _, f := range t.Fields {
		if v, ok := f.Default.(int); ok && f.Key == key {
			return v
		}
	}
	return fallback
}

// ValidationError carries a customer-facing German message; the web layer maps
// it to HTTP 400 (a bad request), everything else to 500.
type ValidationError struct{ Msg string }

func (e *ValidationError) Error() string { return e.Msg }

func invalid(format string, a ...any) error {
	return &ValidationError{Msg: fmt.Sprintf(format, a...)}
}

// --- Catalog: the selectable options, data-driven so the UI needs no per-brand
// JavaScript and new brands/fields are additive. ---

// Opt is one choice of a select field.
type Opt struct {
	Value any    `json:"value"`
	Label string `json:"label"`
}

// Field describes one connection parameter the chosen communication needs, so
// the front-end can render the form generically.
type Field struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Type     string `json:"type"` // "text" | "number" | "checkbox" | "select"
	Required bool   `json:"required,omitempty"`
	Default  any    `json:"default,omitempty"`
	Help     string `json:"help,omitempty"`
	Options  []Opt  `json:"options,omitempty"`
}

// Family is one register-map / decode profile within a brand. It is the INTERNAL
// mechanism the Node-RED read adapter self-wires from (the config `family`
// field, see edge/inverter/config): it selects the register map + scaling +
// capabilities in nodered/deye/deye-decode.js. Families are exposed for
// reference/traceability; the UI selects a Model (below), never a family.
type Family struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Note  string `json:"note,omitempty"`
}

// Model is one concrete inverter product the UI offers for individual selection
// (the captain's rule: every model is pickable on its own, NO grouping into
// families). Each model maps to exactly one register-map Family, so the customer
// picks e.g. "SUN-12K-SG04LP3" and the edge internally reads it with the correct
// map/scaling - a 12k LV can never be read with an HV profile.
type Model struct {
	ID     string `json:"id"`     // stable selection id, e.g. "sun-12k-sg04lp3"
	Label  string `json:"label"`  // product name, e.g. "SUN-12K-SG04LP3"
	Family string `json:"family"` // the register-map Family this model reads with
	Note   string `json:"note,omitempty"`
	// RatedKw is the inverter's nameplate AC power in kW (0 = unknown). It is the
	// authoritative physical bound the edge derives a per-channel plausibility
	// envelope from (guards.Envelope): a 12 kW inverter can neither generate nor
	// move ~26 kW, so a beyond-rating reading is garbage regardless of the
	// operator's despike sensitivity preset. Only PV and battery charge/discharge
	// are inverter-bounded; pure grid import follows the house connection, not the
	// inverter (see guards.Envelope).
	RatedKw float64 `json:"rated_kw,omitempty"`

	// DeviceType uebersteuert den Geraetetyp der Marke fuer DIESES Modell (leer =
	// der der Marke). Vorgesehen fuer eine Marke, die mehrere Typen baut; heute
	// nutzt es kein eingebautes Modell.
	DeviceType string `json:"device_type,omitempty"`

	// CustomerSelectable false locks the model for customers - on the box page
	// and, through the template export, in the portal. Absent = selectable. The
	// platform can still configure it, so Normalize accepts it.
	CustomerSelectable *bool `json:"customer_selectable,omitempty"`

	// ControlTierOverride uebersteuert den Steuer-Tier der Marke fuer DIESES
	// Modell (nil = der der Marke). Ein Zeiger, weil ControlTierReadOnly (0)
	// selbst ein gueltiger, ausdruecklicher Tier ist - "kein Feld gesetzt" muss
	// von "Tier 0 gesetzt" unterscheidbar bleiben.
	//
	// ⚠ WOFUER ES EXISTIERT: die PIKO-Plattform der Marke KOSTAL hat UEBER DIE
	// WEB-API/RTU-WEGE KEINEN Schreibweg (Report Abschnitt 2.8), waehrend
	// dieselbe Marke fuer die PLENTICORE-BI-Linie Tier 2 (Vendor-EMS) traegt.
	// Ohne diese Uebersteuerung erbte ein PIKO den PLENTICORE-Tier und
	// behauptete damit faelschlich eine Steuerfaehigkeit, die es nicht hat -
	// genau der Fehler, den `TestNormalizeKostalPikoDxs` nagelt.
	ControlTierOverride *int `json:"-"`

	// Aliases sind weitere TYPENSCHILD-Namen DESSELBEN Produkts - die
	// Varianten-Bezeichnungen, unter denen der Kunde sein Geraet wiederfindet
	// (z. B. „SUN-30K-SG01HP3-EU-BM3" fuer das Modell „SUN-30K-SG01HP3-EU").
	//
	// ⚠ EIN ALIAS IST NUR EIN NAME, NIE EINE ZWEITE KENNUNG. Er erzeugt kein
	// eigenes Modell: `ID`, `Family`, `RatedKw` und der Vorlagen-Schluessel
	// bleiben die des Modells. Genau darum ist er die richtige Form fuer eine
	// Typenschild-Variante und ein zweiter Katalog-Eintrag die falsche:
	//
	//   - Die Steuerungs-Zertifizierung ist auf brand+MODELL geschluesselt
	//     (`inverter_control_certification`, V20260814000000: „ein
	//     Familien-Schluessel wuerde von einem geprueften Geraet auf ungepruefte
	//     Geschwister schliessen"). Ein zweiter Eintrag „…-BM3" waere ein
	//     UNZERTIFIZIERTES Modell - der Kunde, der sein Typenschild waehlt,
	//     verloere die Freigabe, die sein Geraet laengst hat.
	//   - Eine Bestandsanlage haelt ihre gespeicherte Modell-Kennung. Ein Alias
	//     dazuzuschreiben entwertet sie nicht (Alias-Kontinuitaet), ein zweiter
	//     Eintrag daneben luede dazu ein, sie „richtigzustellen".
	//
	// Verwendung: die Modell-SUCHE des Portals durchsucht sie mit (der Kunde
	// tippt, was auf dem Geraet steht), und die Oberflaeche darf sie als
	// Varianten nennen. Nichts leitet daraus ein Verhalten ab.
	Aliases []string `json:"aliases,omitempty"`

	// Transports sind die Verbindungswege, ueber die DIESES Modell gelesen werden
	// kann - der ERSTE ist der Vorgabeweg. Leer = der einzige Weg der Marke.
	//
	// ⚠ Der Vorgabeweg ist die Aussage; die weiteren sind der Experten-Ausweg
	// („die Solar API dieses GEN24 antwortet nicht"). Er wird NIE geraten: hat ein
	// Modell nur einen Weg, gibt es kein Auswahlfeld und nichts zu uebersteuern.
	Transports []string `json:"transports,omitempty"`

	// Fields sind die AUFGELOESTEN Formularfelder dieses Modells auf seinem
	// Vorgabeweg, samt dem Auswahlfeld „Verbindungsweg" davor. Gesetzt NUR bei
	// mehreren Wegen (sonst gelten die Felder der Marke) - siehe resolveCatalog.
	Fields []Field `json:"fields,omitempty"`

	// FamilyPerTransport nennt die Registerkarte DIESES Modells auf EINEM
	// bestimmten Weg - der Fall, den weder `Family` (Produkt-Eigenschaft) noch
	// `Transport.Family` (Weg-Eigenschaft) allein ausdruecken kann.
	//
	// ⚠ WOFUER ES EXISTIERT (und warum nicht `Family`): der hybride KACO NH3
	// wird ueber DENSELBEN HTTP-Weg gelesen wie die String-Geraete derselben
	// Plattform, braucht dort aber ein anderes Decode-Profil, weil seine
	// AC-Leistung PV + Entladung - Ladung ist (siehe FamKacoHTTPHybrid). Ein
	// gesetztes `Family` haette dagegen den Experten-Ausweg still wirkungslos
	// gemacht - die Warnung, die schon an froniusModels steht.
	//
	// Aufloesungs-Reihenfolge in Normalize: FamilyPerTransport[Weg] > Family >
	// Transport.Family. Leer = das bisherige Verhalten, Zeichen fuer Zeichen.
	FamilyPerTransport map[string]string `json:"family_per_transport,omitempty"`
}

// familyFor ist die EINE Aufloesung der Registerkarte eines Modells auf einem
// Weg. Jeder Abnehmer (Normalize, der Vorlagen-Export) fragt hier, damit die
// Reihenfolge nicht zweimal geschrieben steht.
func familyFor(m Model, t Transport) string {
	if m.FamilyPerTransport != nil {
		if f, ok := m.FamilyPerTransport[t.Communication]; ok && f != "" {
			return f
		}
	}
	if m.Family != "" {
		return m.Family
	}
	return t.Family
}

// Brand groups a manufacturer with its fixed communication method, the concrete
// models it offers (the UI selection unit), the register-map families those
// models resolve to, and the connection fields that method needs.
type Brand struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// DeviceType ist die Typ-Dimension (siehe DeviceType*): was fuer ein Geraet
	// die Marke baut. Sie steuert, unter welcher Typ-Karte die Marke im
	// Anlege-Weg erscheint - und ersetzt damit die frueheren Klammer-Zusaetze im
	// Markennamen („go-e (Wallbox)").
	DeviceType string `json:"device_type"`
	// Communication/CommLabel/Fields SPIEGELN den VORGABE-Transport (Transports[0]).
	// Sie bleiben, weil aeltere Abnehmer sie lesen und weil eine Marke mit genau
	// einem Weg dadurch unveraendert aussieht; die Wahrheit steht in Transports.
	Communication string   `json:"communication"`
	CommLabel     string   `json:"comm_label"`
	Note          string   `json:"note,omitempty"`
	Models        []Model  `json:"models"`
	Families      []Family `json:"families"`
	Fields        []Field  `json:"fields"`
	// Transports sind ALLE Verbindungswege dieser Marke, der erste ist die
	// Vorgabe. Genau ein Eintrag = das bisherige Verhalten.
	Transports []Transport `json:"transports"`
	// Hidden markiert eine ALIAS-Marke: sie bleibt vollstaendig aufloesbar (eine
	// Bestandsanlage referenziert ihre Kennung), wird aber NICHT mehr angeboten.
	//
	// ⚠ Das ist die Alias-Ebene der harten Kompatibilitaets-Regel: eine
	// Praesentations-Neuordnung darf keine gespeicherte Kennung entwerten. Eine
	// versteckte Marke behaelt ihren Inhalt BYTE-GLEICH - Modelle, Familien,
	// Felder, Transport - damit `Normalize`/`Backfill`/`RatedKw` und die
	// cloud-seitige Vorlagen-Aufloesung (brand+model) unveraendert antworten.
	Hidden bool `json:"hidden,omitempty"`
	// SupersededBy nennt die SICHTBARE Marke, die diese abgeloest hat (leer, wenn
	// die Marke selbst sichtbar ist). Sie ist die Bruecke fuer jede Oberflaeche,
	// die einen Nachfolger zeigen will - nie ein Grund, die alte Kennung
	// umzuschreiben.
	SupersededBy string `json:"superseded_by,omitempty"`
	// ControlTier is the battery-control PRIMITIVE the brand exposes (see the
	// ControlTier* constants). It is decoupled from Communication on purpose: a
	// future Tier-2 vendor (Sungrow/SolarEdge) reads over modbus_tcp yet must
	// dispatch to the external-EMS adapter, which a communication-only dispatch
	// could not express. Stamped onto the published Selection so controlRoute can
	// dispatch on it. 0 (read-only) is the honest default for uncertified brands.
	ControlTier int `json:"control_tier"`
}

// Catalog is the whole option tree the UI renders.
type Catalog struct {
	SchemaVersion string  `json:"schema_version"`
	Brands        []Brand `json:"brands"`
}

func solarmanFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Datenloggers", Type: "text", Required: true,
			Help: "Die IP des WiFi-Sticks (LSW3) im lokalen Netz, z. B. 192.168.0.28."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultSolarmanPort,
			Help: "Solarman-V5-Port, üblicherweise 8899."},
		{Key: "serial", Label: "Datenlogger-Seriennummer", Type: "text", Required: true,
			Help: "Die Seriennummer des Datenloggers (nicht des Wechselrichters!) - z. B. aus dem WLAN-Namen AP_<Seriennummer> oder der Logger-Statusseite."},
		{Key: "mb_slave_id", Label: "Modbus-Slave-ID", Type: "number", Default: 1,
			Help: "Meist 1."},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur setzen, wenn Netzbezug/-einspeisung bei der Kalibrierung vertauscht sind."},
		{Key: "invert_batt_sign", Label: "Batterie-Vorzeichen invertieren (Messung)", Type: "checkbox",
			Help: "Nur setzen, wenn die gemessene Batterieleistung verkehrt herum ist: bei Ladung muss der Wert positiv sein. Zeigt die Kalibrierung/das Cockpit die Batterie beim Laden negativ, hier setzen (firmwareabhängig, z. B. bei manchen SG01HP3-HV-Geräten)."},
		{Key: "power_scale", Label: "Leistungsskalierung", Type: "select", Default: 0,
			Help: "Wird bei 3-phasigen Hybriden (SG04LP3/SG01HP3) automatisch aus dem Gerät erkannt (Niedervolt = Watt, Hochvolt = Dekawatt ×10). Nur als manuelle Übersteuerung ändern, wenn die automatische Erkennung nicht greift.",
			Options: []Opt{
				{Value: 0, Label: "Automatisch (empfohlen)"},
				{Value: 1, Label: "Watt (×1)"},
				{Value: 10, Label: "Dekawatt (×10)"},
			}},
		{Key: "control_write_fc", Label: "Schreib-Funktionscode (Steuerung)", Type: "select", Default: 0,
			Help: "Modbus-Funktion für Steuerungs-Schreibbefehle. Viele Deye-Hybride nehmen einen Einzelregister-Schreibbefehl (FC6) zwar an, der Wechselrichter antwortet aber nicht und übernimmt den Wert nicht - deshalb ist FC16 (mehrere Register) die Voreinstellung, wie sie die funktionierenden Deye-Integrationen nutzen. Nur auf FC6 zurückstellen, wenn eine abweichende Firmware ausschließlich FC6 beantwortet.",
			Options: []Opt{
				{Value: 0, Label: "Automatisch (FC16, empfohlen)"},
				{Value: 16, Label: "FC16 – mehrere Register (0x10)"},
				{Value: 6, Label: "FC6 – einzelnes Register (0x06)"},
			}},
		{Key: "remote_mode", Label: "Fernsteuerung (Remote Mode)", Type: "select", Default: "auto",
			Help: "Neuere Deye-Firmware (Protokoll V105.1+) bietet eine echte Fernsteuerung: ein vorzeichenbehafteter Leistungssollwert für die Batterie, abgesichert durch einen Totmannschalter im Wechselrichter. VoltPilot erkennt automatisch, ob Ihr Gerät sie hat, und nutzt sonst die Zeitfenster-Steuerung. Nur auf \"Aus\" stellen, wenn die Fernsteuerung auf Ihrem Gerät Probleme macht.",
			Options: []Opt{
				{Value: "auto", Label: "Automatisch erkennen (empfohlen)"},
				{Value: "off", Label: "Aus – immer Zeitfenster-Steuerung"},
			}},
		{Key: "remote_watchdog_s", Label: "Totmannschalter der Fernsteuerung (Sekunden)", Type: "number", Default: 0,
			Help: "Wie lange der Wechselrichter einen Sollwert ohne neue Nachricht von VoltPilot hält, bevor er die Fernsteuerung von selbst verlässt und normal weiterläuft. Leer/0 = 60 Sekunden (empfohlen, ca. 6 Sollwert-Takte Reserve). Erlaubt sind 10 bis 18000 Sekunden."},
		{Key: "remote_battery_strategy", Label: "Batterie-Strategie der Fernsteuerung", Type: "select", Default: 0,
			Help: "Standard: „Nur Leistung\" - der Wechselrichter bekommt ausschließlich den Leistungssollwert, ohne SoC-Ziel im Gerät. Bei „Leistung + SoC-Grenze\" wird zusätzlich eine SoC-Grenze im Gerät gesetzt; auf manchen Firmwares (z. B. SUN-30K-SG01HP3-EU) wurde diese Grenze aber als ZIEL statt als Grenze ausgelegt, sodass die Batterie ein Vielfaches der befohlenen Leistung lieferte. Nur zum Nachtesten umstellen. Die SoC-Grenzen von VoltPilot greifen in beiden Fällen (guards.Clamp).",
			Options: []Opt{
				{Value: 0, Label: "Nur Leistung (empfohlen)"},
				{Value: 5, Label: "Leistung + SoC-Grenze (nur zum Test)"},
			}},
	}
}

// deyeModbusFields is the Deye over the Modbus TCP of its logger stick: the
// address of the stick, port 502 and the inverter's unit, then every Deye
// option of the Solarman way (same decoder, same control).
func deyeModbusFields() []Field {
	out := []Field{
		{Key: "ip", Label: "IP-Adresse des Datenloggers", Type: "text", Required: true,
			Help: "Die IP des Deye-Datenloggers (WiFi-Stick) im lokalen Netz. Modbus TCP muss in seiner Weboberfläche eingeschaltet sein: „Aktivieren“ wählen, als Protokoll „Modbus Tcp“ und „Default“ einstellen, bestätigen - der Logger startet danach neu."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultDeyeModbusPort,
			Help: "Modbus-TCP-Port des Datenloggers, üblicherweise 502."},
		{Key: "unit_id", Label: "Geräteadresse (Modbus-Unit-ID)", Type: "number", Default: defaultDeyeModbusUnitID,
			Help: "Die Modbus-Adresse des Wechselrichters hinter dem Datenlogger, meist 1."},
	}
	for _, f := range solarmanFields() {
		switch f.Key {
		case "ip", "port", "serial", "mb_slave_id":
		default:
			out = append(out, f)
		}
	}
	return out
}

func modbusFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des Wechselrichters bzw. Modbus-TCP-Gateways im lokalen Netz."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultModbusPort,
			Help: "Modbus-TCP-Port, üblicherweise 502."},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: 1,
			Help: "Die Modbus-Adresse des Geräts, meist 1."},
	}
}

// froniusFields describes the Fronius Solar API (local HTTP/JSON) connection.
// Unlike the Modbus/Solarman transports it needs NO serial, NO unit id and NO
// auth (the Solar API is unauthenticated on the LAN, like Home Assistant reads
// it). Only the host, the port (80 by default) and an escape hatch for the GEN24
// self-signed-cert firmware and the rare inverted grid sign.
func froniusFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des Fronius-Wechselrichters im lokalen Netz (z. B. 192.168.0.20). Die Solar API muss in der Weboberfläche des Wechselrichters aktiviert sein."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultFroniusPort,
			Help: "HTTP-Port der Solar API, üblicherweise 80."},
		{Key: "insecure_tls", Label: "Selbstsigniertes Zertifikat akzeptieren (HTTPS)", Type: "checkbox",
			Help: "Nur setzen, wenn Ihre GEN24-Firmware auf HTTPS mit selbstsigniertem Zertifikat umleitet."},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Normalerweise NICHT nötig (Fronius-Vorzeichen passt bereits). Nur setzen, wenn Netzbezug/-einspeisung bei der Kalibrierung vertauscht sind."},
	}
}

// Register-map family ids (the INTERNAL decode profiles in
// nodered/deye/deye-decode.js). Every selectable Deye Model resolves to one of
// these; the generic-Modbus brand uses "sunspec".
const (
	FamHybrid3p = "hybrid_3p" // SG04LP3 LV + SG01HP3 HV high map (battery, 2-4 MPPT)
	FamHybrid1p = "hybrid_1p" // SG03LP1 single-phase low map (battery)
	FamString   = "string"    // G03/G04 grid-tie AC output (no battery)
	FamMicro    = "micro"     // SUN*G3 micro AC output (no battery)
	FamSunSpec  = "sunspec"   // generic Modbus/SunSpec profile
	// FamFroniusSolarAPI is the single decode profile for the Fronius Solar API
	// (HTTP/JSON). The Solar API is self-describing (GetPowerFlowRealtimeData
	// returns PV+grid+load+battery+SoC in one call), so there is no per-model
	// register map to pick - one family covers every Fronius line.
	FamFroniusSolarAPI = "fronius_solar_api"
	// FamSunSpecLive is the register profile for the real SunSpec-live read path
	// (dynamic model discovery). Addresses are discovered per device, so - like
	// the Solar API - there is one family, not a per-model register map. The
	// Node-RED routing keys on communication=fronius_sunspec + this profile.
	FamSunSpecLive = "sunspec_live"
	// FamGoeHTTP is the single decode profile for the go-e HTTP API v2. The API is
	// self-describing (one GET returns the charging power), so there is no
	// per-model register map - one family covers every go-e Charger model.
	FamGoeHTTP = "goe_http_api"
	// FamShellyHTTP is the single decode profile for the Shelly local HTTP API.
	// The GENERATION dialect (Gen1 REST vs Gen2+ RPC) is NOT a family: the
	// core detects it per device and persists it (internal/shelly Store), so
	// one family covers every Shelly relay/plug model.
	FamShellyHTTP = "shelly_http"
	// FamShellyEMTriphase is the decode profile of a Shelly three-phase meter
	// in the profile "triphase" (em:0 + emdata:0, internal/shellyem). The
	// single-channel profiles (em1: "monophase", Pro EM) are not read yet.
	FamShellyEMTriphase = "shelly_em_triphase"
	// FamSmaEmeter is the EMETER telegram.
	FamSmaEmeter = "sma_emeter"
	// FamEbyteM31 is the single profile of the Ebyte M31-U host: the register
	// map is documented and identical across the host line, and the module
	// stack (how many inputs/outputs) is discovered from the device.
	FamEbyteM31 = "ebyte_m31"
	// FamKostalPlenticore is the register profile of the KOSTAL PLENTICORE BI
	// battery-inverter line (official Modbus map, G1/G2 identical for the read
	// registers used) - nodered/kostal/kostal-decode.js owns the map + decode.
	FamKostalPlenticore = "kostal_plenticore"
	// FamKacoHTTP / FamKacoHTTPHybrid sind die ZWEI Decode-Profile der
	// KACO/AISWEI-HTTP-Schnittstelle. Sie unterscheiden sich in genau EINER,
	// aber tragenden Frage - der PV-QUELLE:
	//
	//   - FamKacoHTTP (NX1/NX3, String): keine Batterie, die AC-Ausgangsleistung
	//     `pac` IST die Erzeugung.
	//   - FamKacoHTTPHybrid (NH3): `pac` = PV + Entladung - Ladung. Die PV kommt
	//     deshalb aus der DC-Seite (Summe der Strings); `pac` als PV zu
	//     veroeffentlichen bliese die Erzeugung um die Entladung auf.
	//
	// Es ist woertlich die Regel, die `sunspec-live.js` fuer Fronius-Hybride
	// aufgeschrieben hat. Sie ist der Grund, warum die NH3-Modelle eine
	// Registerkarte JE WEG deklarieren (siehe Model.FamilyPerTransport).
	FamKacoHTTP       = "kaco_http"
	FamKacoHTTPHybrid = "kaco_http_hybrid"
	// FamKacoNH3 ist die AISWEI-NATIVE Registerkarte des hybriden NH3
	// (Input 31xxx / Holding 4xxxx) - nodered/kaco/aiswei-decode.js.
	FamKacoNH3 = "kaco_nh3"
	// FamHuaweiSun2000Luna is the single fixed register profile of the
	// SUN2000 L1/M1/MB0/MAP0 family with an attached LUNA2000: one Modbus-TCP
	// connection to the inverter carries PV, battery and (optional Smart Power
	// Sensor) grid readings - nodered/huawei/huawei-decode.js.
	FamHuaweiSun2000Luna = "huawei_sun2000_luna"
	// FamKacoSerial ist die dritte KACO-Plattform: die Powador-Altgeraete
	// (vor TL3/Ethernet) ueber ihr eigenes serielles ASCII-Protokoll - kein
	// Speicher, die AC-Ausgangsleistung IST die Erzeugung (dieselbe Lehre wie
	// FamKacoHTTP). Siehe nodered/kaco/kaco-serial-decode.js.
	FamKacoSerial = "kaco_serial"
	// FamKostalPiko is the decode profile of the classic KOSTAL PIKO 3.0-20 /
	// 10-20 line read over the Web-API (`/api/dxs.json`): no battery, the
	// AC-Ausgangsleistung IST die Erzeugung (dieselbe Lehre wie FamKacoHTTP).
	// See nodered/kostal/kostal-dxs-decode.js.
	FamKostalPiko = "kostal_piko"
	// FamKostalPikoRtu is the SAME device line's Modbus-RTU decode profile
	// (community register map, report §3.2) - a SEPARATE family from
	// FamKostalPiko because the wire format differs (registers, not dxs ids),
	// even though both resolve the same physical channels. See
	// nodered/kostal/kostal-piko-rtu-decode.js.
	FamKostalPikoRtu = "kostal_piko_rtu"
)

// deyeFamilies is the register-map reference list (what each Model decodes with).
func deyeFamilies() []Family {
	return []Family{
		{ID: FamHybrid3p, Label: "Hybrid, 3-phasig", Note: "SUN-*-SG04LP3 (LV) oder SG01HP3/SG02HP3 (HV)"},
		{ID: FamHybrid1p, Label: "Hybrid, 1-phasig", Note: "SUN-*-SG03LP1"},
		{ID: FamString, Label: "String-Wechselrichter", Note: "SUN-*-G03/G04 (nur Erzeugung)"},
		{ID: FamMicro, Label: "Micro-Wechselrichter", Note: "SUN600..2000G3 (nur Erzeugung)"},
	}
}

// deyeModels is the COMPLETE per-model list the UI offers for individual
// selection (no grouping into families - the captain's explicit requirement).
// Each entry maps to its correct register-map Family. Model coverage follows
// ha-solarman's supported Deye lines (deye_sg04lp3 / deye_hybrid / deye_string /
// deye_2mppt+deye_4mppt); adding a model is a one-line edit here, no code change.
func deyeModels() []Model {
	// Every Deye reads over Solarman V5 (the default) or over the Modbus TCP of
	// a newer logger stick - the same register map, only the transport.
	m := func(id, label, family string, ratedKw float64, note string) Model {
		return Model{ID: id, Label: label, Family: family, RatedKw: ratedKw, Note: note,
			Transports: []string{CommSolarmanV5, CommDeyeModbusTCP}}
	}
	// mv ist dasselbe Modell MIT seinen Typenschild-Varianten (Model.Aliases):
	// derselbe Eintrag, dieselbe Kennung, dieselbe Registerkarte - nur weitere
	// Namen, unter denen der Kunde es findet. Siehe Model.Aliases, warum eine
	// Variante NIE ein zweiter Katalog-Eintrag wird.
	mv := func(id, label, family string, ratedKw float64, note string, aliases ...string) Model {
		out := m(id, label, family, ratedKw, note)
		out.Aliases = aliases
		return out
	}
	return []Model{
		// --- 3-phase hybrid, LOW-VOLTAGE battery (SG04LP3, 2 MPPT) --------------
		m("sun-5k-sg04lp3", "SUN-5K-SG04LP3-EU", FamHybrid3p, 5, "5 kW · Hybrid · 3-phasig · Niedervolt-Speicher (LV)"),
		m("sun-6k-sg04lp3", "SUN-6K-SG04LP3-EU", FamHybrid3p, 6, "6 kW · Hybrid · 3-phasig · Niedervolt-Speicher (LV)"),
		m("sun-8k-sg04lp3", "SUN-8K-SG04LP3-EU", FamHybrid3p, 8, "8 kW · Hybrid · 3-phasig · Niedervolt-Speicher (LV)"),
		m("sun-10k-sg04lp3", "SUN-10K-SG04LP3-EU", FamHybrid3p, 10, "10 kW · Hybrid · 3-phasig · Niedervolt-Speicher (LV)"),
		m("sun-12k-sg04lp3", "SUN-12K-SG04LP3-EU", FamHybrid3p, 12, "12 kW · Hybrid · 3-phasig · Niedervolt-Speicher (LV)"),
		// --- 3-phase hybrid, HIGH-VOLTAGE battery (SG01HP3, 3-4 MPPT) -----------
		// ⚠ Deye liefert diese Reihe unter den Typenschild-Varianten „-BM3" und
		// „-BM4" aus (deye-decode.js: „SUN-29.9/30/35/40/50K-SG01HP3-EU-BM3/BM4");
		// die Registerkarte ist dieselbe (hybrid_3p, ha-solarman deye_p3.yaml),
		// nur die MPPT-Zahl unterscheidet sich, und die summiert der Decoder
		// ohnehin. Deshalb sind es ALIASE des einen Modells, kein zweiter
		// Eintrag - siehe Model.Aliases.
		mv("sun-29.9k-sg01hp3", "SUN-29.9K-SG01HP3-EU", FamHybrid3p, 29.9, "29,9 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV)",
			"SUN-29.9K-SG01HP3-EU-BM3", "SUN-29.9K-SG01HP3-EU-BM4"),
		mv("sun-30k-sg01hp3", "SUN-30K-SG01HP3-EU", FamHybrid3p, 30, "30 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV)",
			"SUN-30K-SG01HP3-EU-BM3", "SUN-30K-SG01HP3-EU-BM4"),
		mv("sun-35k-sg01hp3", "SUN-35K-SG01HP3-EU", FamHybrid3p, 35, "35 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV)",
			"SUN-35K-SG01HP3-EU-BM3", "SUN-35K-SG01HP3-EU-BM4"),
		mv("sun-40k-sg01hp3", "SUN-40K-SG01HP3-EU", FamHybrid3p, 40, "40 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV)",
			"SUN-40K-SG01HP3-EU-BM3", "SUN-40K-SG01HP3-EU-BM4"),
		mv("sun-50k-sg01hp3", "SUN-50K-SG01HP3-EU", FamHybrid3p, 50, "50 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV)",
			"SUN-50K-SG01HP3-EU-BM3", "SUN-50K-SG01HP3-EU-BM4"),
		// --- 3-phase hybrid, HIGH-VOLTAGE battery, new generation (SG02HP3-EU-AM3, 3 MPPT) ---
		m("sun-25k-sg02hp3", "SUN-25K-SG02HP3-EU-AM3", FamHybrid3p, 25, "25 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV) · neue Generation"),
		m("sun-29.9k-sg02hp3", "SUN-29.9K-SG02HP3-EU-AM3", FamHybrid3p, 29.9, "29,9 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV) · neue Generation"),
		m("sun-30k-sg02hp3", "SUN-30K-SG02HP3-EU-AM3", FamHybrid3p, 30, "30 kW · Hybrid · 3-phasig · Hochvolt-Speicher (HV) · neue Generation"),
		// --- single-phase hybrid (SG03LP1) -------------------------------------
		m("sun-3.6k-sg03lp1", "SUN-3.6K-SG03LP1-EU", FamHybrid1p, 3.6, "3,6 kW · Hybrid · 1-phasig"),
		m("sun-5k-sg03lp1", "SUN-5K-SG03LP1-EU", FamHybrid1p, 5, "5 kW · Hybrid · 1-phasig"),
		m("sun-6k-sg03lp1", "SUN-6K-SG03LP1-EU", FamHybrid1p, 6, "6 kW · Hybrid · 1-phasig"),
		m("sun-7.6k-sg03lp1", "SUN-7.6K-SG03LP1-EU", FamHybrid1p, 7.6, "7,6 kW · Hybrid · 1-phasig"),
		m("sun-8k-sg03lp1", "SUN-8K-SG03LP1-EU", FamHybrid1p, 8, "8 kW · Hybrid · 1-phasig"),
		// --- string grid-tie, no battery (G03 / G04) ---------------------------
		m("sun-4k-g03", "SUN-4K-G03", FamString, 4, "4 kW · String · nur Erzeugung"),
		m("sun-5k-g03", "SUN-5K-G03", FamString, 5, "5 kW · String · nur Erzeugung"),
		m("sun-6k-g03", "SUN-6K-G03", FamString, 6, "6 kW · String · nur Erzeugung"),
		m("sun-7k-g03", "SUN-7K-G03", FamString, 7, "7 kW · String · nur Erzeugung"),
		m("sun-8k-g03", "SUN-8K-G03", FamString, 8, "8 kW · String · nur Erzeugung"),
		m("sun-10k-g03", "SUN-10K-G03", FamString, 10, "10 kW · String · nur Erzeugung"),
		m("sun-12k-g03", "SUN-12K-G03", FamString, 12, "12 kW · String · nur Erzeugung"),
		m("sun-15k-g04", "SUN-15K-G04", FamString, 15, "15 kW · String · 3-phasig · nur Erzeugung"),
		m("sun-20k-g04", "SUN-20K-G04", FamString, 20, "20 kW · String · 3-phasig · nur Erzeugung"),
		m("sun-25k-g04", "SUN-25K-G04", FamString, 25, "25 kW · String · 3-phasig · nur Erzeugung"),
		m("sun-30k-g04", "SUN-30K-G04", FamString, 30, "30 kW · String · 3-phasig · nur Erzeugung"),
		m("sun-33k-g04", "SUN-33K-G04", FamString, 33, "33 kW · String · 3-phasig · nur Erzeugung"),
		m("sun-50k-g04", "SUN-50K-G04", FamString, 50, "50 kW · String · 3-phasig · nur Erzeugung"),
		// --- micro-inverter, no battery (SUN*G3) -------------------------------
		m("sun600g3", "SUN600G3-EU-230", FamMicro, 0.6, "600 W · Mikro · 2 MPPT · nur Erzeugung"),
		m("sun800g3", "SUN800G3-EU-230", FamMicro, 0.8, "800 W · Mikro · 2 MPPT · nur Erzeugung"),
		m("sun1000g3", "SUN1000G3-EU-230", FamMicro, 1.0, "1000 W · Mikro · 2 MPPT · nur Erzeugung"),
		m("sun1300g3", "SUN1300G3-EU-230", FamMicro, 1.3, "1300 W · Mikro · 4 MPPT · nur Erzeugung"),
		m("sun1600g3", "SUN1600G3-EU-230", FamMicro, 1.6, "1600 W · Mikro · 4 MPPT · nur Erzeugung"),
		m("sun2000g3", "SUN2000G3-EU-230", FamMicro, 2.0, "2000 W · Mikro · 4 MPPT · nur Erzeugung"),
	}
}

// froniusFamilies is the register-map reference list for Fronius. Since the
// brand became ONE entry it lists BOTH decode profiles - which one a model reads
// with follows its TRANSPORT (see froniusTransports), not its name.
func froniusFamilies() []Family {
	return []Family{
		{ID: FamFroniusSolarAPI, Label: "Fronius Solar API", Note: "Lokale HTTP/JSON-Schnittstelle (GetPowerFlowRealtimeData, v1)"},
		{ID: FamSunSpecLive, Label: "SunSpec über Modbus", Note: "Dynamische SunSpec-Modellerkennung über Modbus TCP"},
	}
}

// froniusTransports sind die ZWEI Verbindungswege der Marke Fronius. Die
// Reihenfolge ist die Vorgabe-Reihenfolge der Marke; welcher Weg fuer EIN Modell
// gilt, sagt `Model.Transports` (erster Eintrag = Vorgabe).
func froniusTransports() []Transport {
	return []Transport{
		{Communication: CommFroniusSolarAPI, Label: "Solar API (HTTP)", Family: FamFroniusSolarAPI,
			Note:   "Die lokale Solar API des Wechselrichters muss in seiner Weboberfläche aktiviert sein.",
			Fields: froniusFields()},
		{Communication: CommFroniusSunSpec, Label: "SunSpec über Modbus TCP", Family: FamSunSpecLive,
			Note:   "Modbus TCP muss in der Weboberfläche des Wechselrichters aktiviert sein (\"Wechselrichter-Steuerung über Modbus\").",
			Fields: froniusSunspecFields()},
	}
}

// froniusModels ist die EINE Modell-Liste der Marke. Jedes Modell nennt seine
// Verbindungswege selbst - Eco liest ueber SunSpec, GEN24/Symo/Primo ueber die
// Solar API -, und der jeweils zweite Eintrag ist der Experten-Ausweg fuer den
// Fall, dass der uebliche Weg auf diesem Geraet nicht antwortet.
//
// ⚠ KEIN Modell setzt hier `Family`: bei Fronius folgt das Decode-Profil dem
// WEG (Solar API -> fronius_solar_api, SunSpec -> sunspec_live), nicht dem
// Produkt. Ein gesetztes `Family` wuerde den Ausweg still wirkungslos machen.
//
// ⚠ Die Kennungen `fronius_solar_api` und `sunspec_live` sind PERSISTIERTE
// Modell-Kennungen (sie stammen aus der Zeit, als die Familie als Modell-Id
// diente) - sie bleiben, damit jede Bestandsanlage und jeder Vorlagen-Schluessel
// weiter aufloest.
func froniusModels() []Model {
	solarFirst := []string{CommFroniusSolarAPI, CommFroniusSunSpec}
	sunspecFirst := []string{CommFroniusSunSpec, CommFroniusSolarAPI}
	return []Model{
		{ID: FamFroniusSolarAPI, Label: "Fronius GEN24 / Symo / Primo", Transports: solarFirst,
			Note: "GEN24, Symo, Primo, Symo Hybrid u. a."},
		{ID: "fronius-eco-27-3-s", Label: "Fronius Eco 27.0-3-S", Transports: sunspecFirst, RatedKw: 27,
			Note: "27 kW · 3-phasig · String (nur Erzeugung)"},
		{ID: "fronius-eco-25-3-s", Label: "Fronius Eco 25.0-3-S", Transports: sunspecFirst, RatedKw: 25,
			Note: "25 kW · 3-phasig · String (nur Erzeugung)"},
		{ID: FamSunSpecLive, Label: "Anderes Fronius-Modell", Transports: sunspecFirst,
			Note: "Weiteres Fronius-Modell, Nennleistung unbekannt"},
	}
}

// froniusSunspecFields describes the Fronius SunSpec-Modbus (TCP 502) read
// connection: host + Modbus unit id + an optional model-type hint (the walker
// auto-detects float vs int+SF, so this is advisory) + the grid-sign escape
// hatch. No serial, no auth. unit_id is a first-class field: on TCP the inverter
// is typically unit 1; a second inverter / a Smart Meter may sit at another unit
// id (that multi-unit modelling is a later increment - here it is configurable).
func froniusSunspecFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des Fronius-Wechselrichters bzw. Datamanagers im lokalen Netz (z. B. 192.168.210.40). Modbus TCP muss in der Weboberfläche des Wechselrichters aktiviert sein (\"Wechselrichter-Steuerung über Modbus\")."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultFroniusSunSpecPort,
			Help: "Modbus-TCP-Port, üblicherweise 502."},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: 1,
			Help: "Die Modbus-Adresse des Wechselrichters, per TCP meist 1."},
		{Key: "model_type", Label: "SunSpec-Modelltyp", Type: "select", Default: "auto",
			Help: "Wird normalerweise automatisch erkannt. Nur ändern, wenn die automatische Erkennung nicht greift.",
			Options: []Opt{
				{Value: "auto", Label: "Automatisch (empfohlen)"},
				{Value: "float", Label: "Float (111/112/113)"},
				{Value: "int_sf", Label: "Integer + Skalierung (101/102/103)"},
			}},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur relevant mit separatem Zähler; auf echtem Gerät prüfen."},
		{Key: "curtail_write_fc", Label: "Schreib-Funktionscode (Abregelung)", Type: "select", Default: 0,
			Help: "Modbus-Funktion für die Einspeise-Begrenzung. Der Datamanager übernimmt die Begrenzung nur als geschlossenen Satz: einzelne FC6-Schreibbefehle landen zwar im Register, werden aber nie zum aktiven Befehl (am 09.08.2026 an einer echten Anlage gemessen). Deshalb ist FC16 (mehrere Register in einem Vorgang) die Voreinstellung - so beschreibt es auch das Fronius-Handbuch und so macht es die erprobte Victron-Umsetzung. Nur auf FC6 zurückstellen, wenn eine abweichende Firmware ausschließlich FC6 beantwortet.",
			Options: []Opt{
				{Value: 0, Label: "Automatisch (FC16, empfohlen)"},
				{Value: 16, Label: "FC16 – mehrere Register (0x10)"},
				{Value: 6, Label: "FC6 – einzelne Register (0x06)"},
			}},
	}
}

// froniusSunspecFamilies is the single decode profile (discovery is dynamic).
//
// ⚠ ALIAS-EBENE, EINGEFROREN. Diese drei Funktionen beschreiben die frueher
// eigenstaendige Marke „Fronius (Modbus / SunSpec)". Sie ist seit der
// Katalog-Neustruktur VERSTECKT (Brand.Hidden) und bleibt inhaltlich
// unveraendert, damit jede Bestandsanlage - allen voran die zwei Fronius Eco der
// Anlage Herzogau - ihre gespeicherte Marken-/Modell-Kennung, ihren
// Vorlagen-Schluessel (`builtin:fronius_sunspec:…`) und ihr Verhalten BEHAELT.
// Hier nichts „aufraeumen": jede Aenderung hier ist eine Aenderung an einer
// laufenden Kundenanlage.
func froniusSunspecFamilies() []Family {
	return []Family{
		{ID: FamSunSpecLive, Label: "SunSpec (Live-Messwerte)", Note: "Dynamische SunSpec-Modellerkennung über Modbus TCP"},
	}
}

// froniusSunspecModels offers the concrete Fronius Modbus/SunSpec inverters. The
// Eco 27.0-3-S carries RatedKw=27 so the physical-envelope guard engages; a
// generic entry (no rating) covers other SunSpec-conformant Fronius inverters.
// Siehe froniusSunspecFamilies: EINGEFROREN.
func froniusSunspecModels() []Model {
	return []Model{
		{ID: "fronius-eco-27-3-s", Label: "Fronius Eco 27.0-3-S", Family: FamSunSpecLive, RatedKw: 27,
			Note: "27 kW · 3-phasig · String (nur Erzeugung) · SunSpec Modbus TCP"},
		{ID: "fronius-eco-25-3-s", Label: "Fronius Eco 25.0-3-S", Family: FamSunSpecLive, RatedKw: 25,
			Note: "25 kW · 3-phasig · String (nur Erzeugung) · SunSpec Modbus TCP"},
		{ID: FamSunSpecLive, Label: "Fronius (SunSpec, generisch)", Family: FamSunSpecLive,
			Note: "Anderes SunSpec-fähiges Fronius-Modell (Nennleistung unbekannt)"},
	}
}

// goeFields describes the go-e Charger (HTTP API v2) connection: only the host +
// the HTTP port (80 by default). Keyless on the LAN, self-describing, no serial /
// unit id / auth - the leanest of all transports (like the Fronius Solar API but
// without even the HTTPS escape hatch, since go-e is plain HTTP). The go-e's HTTP
// API must be enabled once in the go-e app.
func goeFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse der Wallbox", Type: "text", Required: true,
			Help: "Die IP der go-e-Wallbox im lokalen Netz (z. B. 192.168.0.50). Die lokale HTTP-API (v2) muss in der go-e-App aktiviert sein."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultGoePort,
			Help: "HTTP-Port der go-e-API, üblicherweise 80."},
	}
}

// goeFamilies is the single decode profile (the go-e HTTP API is self-describing).
func goeFamilies() []Family {
	return []Family{
		{ID: FamGoeHTTP, Label: "go-e HTTP API (v2)", Note: "Lokale HTTP/JSON-Schnittstelle (/api/status)"},
	}
}

// goeModels offers one generic go-e entry (like the Fronius Solar API single
// entry): /api/status returns the same shape across the go-e Charger lines, so no
// per-model register map is needed. No RatedKw is set, so the physical-envelope
// guard stays inactive (a wallbox's load has no fixed nameplate ceiling here).
func goeModels() []Model {
	return []Model{
		{ID: FamGoeHTTP, Label: "go-e Charger", Family: FamGoeHTTP,
			Note: "HOME, HOMEfix, Gemini u. a. - nur lesen"},
	}
}

// shellyFields describes the Shelly connection: host + HTTP port + the switch
// channel on multi-channel devices. Generation and metering capability are
// detected, never asked - the customer cannot know their "Gen".
func shellyFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Shelly", Type: "text", Required: true,
			Help: "Die IP des Shelly im lokalen Netz (z. B. 192.168.0.60). Feste IP/DHCP-Reservierung empfohlen; der Passwortschutz der Shelly-Weboberfläche muss AUS sein."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultShellyPort,
			Help: "HTTP-Port des Shelly, üblicherweise 80."},
		{Key: "channel", Label: "Schaltkanal", Type: "number", Default: 0,
			Help: "Nur bei Mehrkanal-Geräten (z. B. Shelly 2PM): 0 = erster Kanal, 1 = zweiter."},
	}
}

// shellyEMFields describes a Shelly meter: host + HTTP port + the sign hatch
// for transformers mounted against the arrow. No channel: the three-phase
// meter is ONE measurement (em:0).
func shellyEMFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Shelly-Zählers", Type: "text", Required: true,
			Help: "Die IP des Shelly Pro 3EM im lokalen Netz (z. B. 192.168.0.62). Feste IP/DHCP-Reservierung empfohlen; der Passwortschutz der Shelly-Weboberfläche muss AUS sein. Der Zähler muss im Profil „dreiphasig“ (triphase) laufen."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultShellyPort,
			Help: "HTTP-Port des Shelly, üblicherweise 80."},
		{Key: "invert_grid_sign", Label: "Vorzeichen umkehren", Type: "checkbox",
			Help: "Nur wenn die Stromwandler gegen die Pfeilrichtung eingebaut sind. Richtig eingebaut zeigt ein Zähler am Netzanschluss Bezug positiv und Einspeisung negativ, ein Unterzähler seinen Verbrauch positiv."},
	}
}

// shellyFamilies: the relay profile (dialect + metering are detected) and the
// three-phase meter profile.
func shellyFamilies() []Family {
	return []Family{
		{ID: FamShellyHTTP, Label: "Shelly HTTP API", Note: "Lokale HTTP-Schnittstelle; Generation (Gen1/Gen2+) wird automatisch erkannt"},
		{ID: FamShellyEMTriphase, Label: "Shelly-Zähler (dreiphasig)",
			Note: "Lokale HTTP-Schnittstelle (Shelly.GetStatus), Profil „triphase“: Gesamt- und Phasenleistung, Zählerstände; nur lesend"},
	}
}

// shellyModels offers one generic entry: whether the device measures power
// (1PM/Plug-S class) is DETECTED from the device itself, not picked from a
// list - a picked-but-wrong metering claim would fabricate a capability. No
// RatedKw (the consumer's Nennleistung lives in the cloud consumer profile).
//
// The meter is its OWN model with its own device type and way: a Pro 3EM is a
// Zaehler, not a Schaltaktor, and it is read over shelly_em_http. The relay
// names its way explicitly, so the brand's second transport never becomes a
// choice for it.
func shellyModels() []Model {
	return []Model{
		{ID: FamShellyHTTP, Label: "Shelly Relais / Schaltaktor", Family: FamShellyHTTP,
			Transports: []string{CommShellyHTTP},
			Note:       "Shelly 1/1PM, Plus 1/1PM, Plug S u. a., alle Generationen · Generation und Leistungsmessung werden automatisch erkannt"},
		{ID: ModelShellyPro3EM, Label: "Shelly Pro 3EM / Pro 3EM-400 (Zähler)", Family: FamShellyEMTriphase,
			DeviceType: DeviceTypeMeter, Transports: []string{CommShellyEMHTTP},
			Note: "Dreiphasiger Zähler mit Stromwandlern (120 A oder 400 A), Profil „dreiphasig“ · am Netzanschluss als Netz-Zähler oder in einer Unterverteilung als Unterzähler · nur lesend"},
	}
}

// ModelShellyPro3EM is the catalog model of the Shelly three-phase meter.
const ModelShellyPro3EM = "shelly-pro-3em"

// smaMeterFields: the meter is found by its serial number; the address is what
// the network shows for it.
func smaMeterFields() []Field {
	return []Field{
		{Key: "serial", Label: "Seriennummer des Zählers", Type: "text", Required: true,
			Help: "Steht auf dem Typenschild. Daran erkennt die Box die Messwerte dieses Zählers."},
		{Key: "ip", Label: "IP-Adresse des Zählers", Type: "text", Required: true,
			Help: "Die Adresse des Zählers im lokalen Netz, wie sie der Router anzeigt. Die Box hört nur zu und sendet nichts an den Zähler."},
		{Key: "invert_grid_sign", Label: "Vorzeichen umkehren", Type: "checkbox",
			Help: "Nur wenn der Zähler gegen die Flussrichtung angeschlossen ist. Richtig angeschlossen ist Bezug positiv und Einspeisung negativ."},
	}
}

// ModelSmaEnergyMeter is the catalog model of SMA's meter.
const ModelSmaEnergyMeter = "sma-energy-meter"

// ebyteFields describes the M31 connection: host, Modbus-TCP port and unit id.
// No channel field: the DEVICE is one component, its outputs are assigned to
// consumers channel by channel afterwards; the stack is discovered.
func ebyteFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des I/O-Moduls", Type: "text", Required: true,
			Help: "Die IP des M31 im lokalen Netz (z. B. 192.168.0.70). Werkseinstellung ohne DHCP: 192.168.3.7. Bei DHCP eine Reservierung im Router empfohlen; die Box erkennt das Gerät zusätzlich an seiner MAC-Adresse."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultEbytePort,
			Help: "Modbus-TCP-Port, werkseitig 502."},
		{Key: "unit_id", Label: "Modbus-Adresse", Type: "number", Default: defaultEbyteUnitID,
			Help: "Geräteadresse (DIP-Schalter + Software-Adresse), werkseitig 1."},
	}
}

// ebyteFamilies is the single documented M31-U register profile.
func ebyteFamilies() []Family {
	return []Family{
		{ID: FamEbyteM31, Label: "Ebyte M31 Modbus TCP", Note: "Dokumentierte Registerkarte; Erweiterungsmodule werden automatisch erkannt"},
	}
}

// ebyteModels offers the bench-proven host. Other M31-U hosts share the
// register map, but only this one was switched on a real device.
func ebyteModels() []Model {
	return []Model{
		{ID: "m31_axax8080g_u", Label: "M31-AXAX8080G-U (8 Eingänge, 8 Relais)", Family: FamEbyteM31,
			Note: "Erweiterbar mit U-Serien-Modulen · Eingänge und Ausgänge der Module werden automatisch erkannt"},
	}
}

// kostalFields describes the KOSTAL PLENTICORE Modbus-TCP connection: the
// vendor server on TCP 1502 with Unit-ID 71 (both device-changeable), plus the
// float byte-order setting (device register 5: factory default little/CDAB;
// "auto" reads it live each cycle) and the two READ-sign escape hatches. The
// grid sign hangs on the CONFIGURED energy-meter position (Sensorposition 2 =
// Netzanschlusspunkt matches VoltPilot's +Bezug/-Einspeisung; Position 1 needs
// the invert hatch) - verified on the device, never guessed.
func kostalFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des PLENTICORE im lokalen Netz. Modbus (TCP) muss im Webserver des Wechselrichters aktiviert sein (Servicemenü)."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultKostalPort,
			Help: "Modbus-TCP-Port des PLENTICORE, werksseitig 1502."},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: defaultKostalUnitID,
			Help: "Die Modbus-Adresse des Geräts, werksseitig 71."},
		{Key: "byte_order", Label: "Byte-Reihenfolge (Float-Register)", Type: "select", Default: "auto",
			Help: "Wird automatisch aus dem Gerät gelesen (Register 5; Werkseinstellung Little-Endian/CDAB). Nur ändern, wenn die automatische Erkennung nicht greift.",
			Options: []Opt{
				{Value: "auto", Label: "Automatisch (empfohlen)"},
				{Value: "little", Label: "Little-Endian (CDAB, Werk)"},
				{Value: "big", Label: "Big-Endian (ABCD)"},
			}},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur setzen, wenn Netzbezug/-einspeisung bei der Kalibrierung vertauscht sind (Energiezähler in Sensorposition 1 statt am Netzanschlusspunkt)."},
		{Key: "invert_batt_sign", Label: "Batterie-Vorzeichen invertieren (Messung)", Type: "checkbox",
			Help: "Nur setzen, wenn die gemessene Batterieleistung verkehrt herum ist: bei Ladung muss der Wert positiv sein."},
	}
}

// kostalFamilies is the register-map reference list (one family - the official
// map covers the BI line).
func kostalFamilies() []Family {
	return []Family{
		{ID: FamKostalPlenticore, Label: "PLENTICORE BI (Batterie-Wechselrichter)",
			Note: "Offizielle Modbus-TCP-Registerkarte (Port 1502, Unit-ID 71)"},
	}
}

// kostalModels offers the PLENTICORE BI models individually (the captain's
// per-model rule). RatedKw is the nameplate AC power (S_ac,r) - the physical
// envelope bound; the generic entry has none.
//
// ⚠ `Transports` ist seit der PIKO-Plattform PFLICHT: die Marke hat jetzt DREI
// Wege (kostal_modbus, kostal_dxs, kostal_piko_rtu); ohne eigene Angabe wuerde
// ein PLENTICORE-Modell den ERSTEN Markenweg erben, der nicht mehr zwangslaeufig
// kostal_modbus ist (siehe DefaultCatalog, familyFor).
func kostalModels() []Model {
	t := []string{CommKostalModbus}
	return []Model{
		{ID: "plenticore-bi-10-26", Label: "PLENTICORE BI 10/26", Family: FamKostalPlenticore, Transports: t, RatedKw: 10,
			Note: "10 kVA · Batterie-Wechselrichter (AC-gekoppelt, Hochvolt-Batterie, 26 A)"},
		{ID: "plenticore-bi-5.5-13", Label: "PLENTICORE BI 5.5/13", Family: FamKostalPlenticore, Transports: t, RatedKw: 5.5,
			Note: "5,5 kVA · Batterie-Wechselrichter (AC-gekoppelt, Hochvolt-Batterie, 13 A)"},
		{ID: "kostal-plenticore-bi-generic", Label: "Anderes PLENTICORE-BI-Modell", Family: FamKostalPlenticore, Transports: t,
			Note: "Weiteres Modell der Baureihe, auch G2 (Nennleistung unbekannt)"},
	}
}

// --- KOSTAL PIKO (klassische Baureihe mit Weboberflaeche ab UI 06) -------------
//
// Zweite Plattform der Marke KOSTAL, neben der PLENTICORE BI: die dreiphasigen
// String-Wechselrichter PIKO 10-20 (und die kleinere PIKO 3.0-20, dieselbe
// Baureihe unter aelterer Bezeichnung) - kein Speicher, die AC-Leistung IST die
// Erzeugung. Scout-Bericht data/vp-kostal-piko20-anbindung.
//
// ⚠ ZWEI WEGE, BEIDE GEBAUT (Captain-Entscheid E2 = C): Web-API `dxs.json`
// (`kostal_dxs`) ist die Vorgabe - sie laeuft beim Kunden schon, ohne Anmeldung,
// ohne Eingriff am Geraet (fuenf unabhaengige Feldprojekte, Bericht §2.4). Modbus
// RTU ueber einen RS485-zu-Ethernet-Wandler (`kostal_piko_rtu`) ist der Ausweg:
// die Registerkarte ist NICHT herstellerdokumentiert (nur Community, Bericht
// §3.2), deshalb bleibt sie der zweite Weg und die Verbindungstest-Gegenprobe
// gegen die Web-API ist eingebaut (siehe testKostalPikoRtu).
//
// ⚠ BEWUSST NICHT AUFGENOMMEN (Captain-Entscheid E3, ehrlich begruendet statt
// stumm ausgelassen):
//   - PIKO BA (Batterie-Variante): die Community-Quellen widersprechen sich
//     ueber die Batterie-Registerbedeutung, und ein Hybrid meldet seine
//     AC-Leistung als PV + Entladung - Ladung (dieselbe Lehre wie FamKacoHTTPHybrid) -
//     ohne ein belegtes Vorzeichen liesse sich die PV eines BA NICHT zuverlaessig
//     von der Batteriewirkung trennen, und eine falsche PV-Zahl ist schlimmer als
//     keine. Mit dieser Fassung noch nicht anbindbar.
//   - Altgeraete mit Weboberflaeche vor UI 06 (HTML `index.fhtml`, Login
//     `pvserver`): kein stabiles Kennungs-Schema wie dxs.json, Platzhalterwerte
//     „x x x" bei fehlenden Feldern, HTML-Struktur nicht vertraglich stabil - das
//     Wartungsrisiko eines Scrapers steht in keinem Verhaeltnis zum Nutzen eines
//     Altgeraets. Mit dieser Fassung noch nicht anbindbar.

// kostalDxsFields beschreibt die Web-API-Verbindung: nur Host + Port, keine
// Anmeldung, keine Unit-ID (dieselbe Form wie kacoHTTPFields/froniusFields -
// die Messwerte von `/api/dxs.json` brauchen laut Bericht §2.4 keinen Login).
func kostalDxsFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des PIKO im lokalen Netz (z. B. 192.168.1.122). Die Web-API antwortet ohne Anmeldung, es ist keine Einrichtung am Gerät nötig."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultKostalDxsPort,
			Help: "HTTP-Port der Web-API, üblicherweise 80."},
	}
}

// kostalRtuFields beschreibt den Ausweg ueber einen RS485-zu-Ethernet-Wandler:
// die Adresse DES WANDLERS (nicht des Wechselrichters, wie bei kacoSerialFields)
// plus die Modbus-Geraeteadresse (am Wechselrichter unter Kommunikation -> RS485
// eingestellt) plus die OPTIONALE IP des Wechselrichters selbst fuer die
// eingebaute Gegenprobe des Verbindungstests gegen die Web-API (Bericht §7/§9 -
// „die Werte-Zuordnung muss beim Verbindungstest gegen die Web-API gegengeprueft
// werden koennen").
func kostalRtuFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des RS485-zu-Ethernet-Wandlers", Type: "text", Required: true,
			Help: "Die IP des Wandlers im lokalen Netz - NICHT die des Wechselrichters. Der Wandler muss im transparenten TCP-Server-Modus laufen (19200 Baud, 8E1, keine Protokoll-Umsetzung); am Wechselrichter muss unter Kommunikation -> RS485 das Protokoll auf \"Modbus\" gestellt sein."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultKostalRtuPort,
			Help: "TCP-Port des Wandlers im Server-Modus. Herstellerabhängig (z. B. 8899) - am Wandler selbst nachsehen."},
		{Key: "unit_id", Label: "Modbus-Geräteadresse (RS485)", Type: "number", Default: defaultKostalRtuUnitID,
			Help: "Die Adresse, auf die der Wechselrichter unter Kommunikation -> RS485 eingestellt ist."},
		{Key: "cross_check_ip", Label: "IP-Adresse des Wechselrichters (für die Gegenprobe, optional)", Type: "text",
			Help: "Wenn der PIKO zusätzlich über sein eigenes Netzwerk erreichbar ist (Web-API, Port 80), vergleicht \"Verbindung testen\" die über Modbus gelesenen Werte damit - die Registerkarte dieses Wegs ist nicht herstellerdokumentiert. Leer lassen, wenn keine Gegenprobe möglich ist."},
	}
}

// kostalPikoFamilies ist die Registerkarten-Referenz der PIKO-Plattform: zwei
// Decode-Profile, eines je Weg (siehe kostalPikoTransports) - keine Karte je
// Modell, dieselbe Dekodierung bedient PIKO 10 bis 20.
func kostalPikoFamilies() []Family {
	return []Family{
		{ID: FamKostalPiko, Label: "PIKO (Web-API)",
			Note: "Lokale HTTP/JSON-Schnittstelle `/api/dxs.json`, ohne Anmeldung (Port 80)"},
		{ID: FamKostalPikoRtu, Label: "PIKO (Modbus RTU, Ausweg)",
			Note: "Community-Registerkarte über Modbus RTU (19200 Baud, 8E1, FC03 ab Register 30001), per RS485-zu-Ethernet-Wandler - nicht herstellerdokumentiert"},
	}
}

// kostalPikoTransports sind die zwei Wege der PIKO-Plattform. dxs ist die
// Vorgabe (Transports[0]) - RTU ist der benannte Ausweg (Bericht §0, §5.5).
func kostalPikoTransports() []Transport {
	return []Transport{
		{Communication: CommKostalDxs, Label: "Web-API (HTTP, Port 80)", Family: FamKostalPiko,
			Note:   "Läuft ohne Anmeldung und ohne Eingriff am Gerät - der Vorgabeweg.",
			Fields: kostalDxsFields()},
		{Communication: CommKostalPikoRtu, Label: "Modbus RTU über einen RS485-zu-Ethernet-Wandler", Family: FamKostalPikoRtu,
			Note:   "Ausweg: zusätzliche Hardware nötig, Protokoll am Gerät auf \"Modbus\" umstellen. Die Registerkarte ist nicht herstellerdokumentiert - \"Verbindung testen\" prüft sie deshalb gegen die Web-API gegen, wenn beide erreichbar sind.",
			Fields: kostalRtuFields()},
	}
}

// kostalPikoModels ist die Modell-Liste der klassischen PIKO-Baureihe
// (dreiphasig, Weboberflaeche ab UI 06) - jedes Modell einzeln waehlbar, mit
// beiden Wegen. RatedKw folgt der KOSTAL-Modellbezeichnung (PIKO <kW>).
func kostalPikoModels() []Model {
	t := []string{CommKostalDxs, CommKostalPikoRtu}
	// ⚠ Tier-UEBERSTEUERUNG: die Marke KOSTAL traegt Tier 2 (Vendor-EMS) fuer
	// die PLENTICORE-BI-Linie - ueber die PIKO-Web-API/RTU-Wege gibt es aber
	// KEINEN Schreibweg (Bericht Abschnitt 2.8). Ohne diese Uebersteuerung
	// erbte jedes PIKO-Modell faelschlich den PLENTICORE-Tier.
	readOnly := ControlTierReadOnly
	m := func(id, label string, kw float64) Model {
		return Model{ID: id, Label: label, Transports: t, RatedKw: kw, ControlTierOverride: &readOnly,
			Note: fmt.Sprintf("%g kW · String · 3-phasig · nur Erzeugung · Weboberfläche ab UI 06", kw)}
	}
	return []Model{
		m("piko-10", "PIKO 10", 10),
		m("piko-12", "PIKO 12", 12),
		m("piko-15", "PIKO 15", 15),
		m("piko-17", "PIKO 17", 17),
		m("piko-20", "PIKO 20", 20),
		{ID: "piko-generic", Label: "Anderes PIKO-Modell (dreiphasig, Weboberfläche ab UI 06)", Transports: t,
			ControlTierOverride: &readOnly,
			Note:                "Weiteres dreiphasiges PIKO-Modell mit Weboberfläche ab UI 06, Nennleistung unbekannt"},
	}
}

// kostalTransports sind ALLE Verbindungswege der Marke KOSTAL ueber beide
// Plattformen. `kostal_modbus` (PLENTICORE) steht ZUERST, damit der
// Marken-Spiegel (Brand.Communication/CommLabel/Fields, siehe
// resolveCatalog/transportField) unveraendert bleibt - diese Reihenfolge ist
// kein Vorgabeweg-Signal fuer die PIKO-Modelle, die ihre eigenen Transports
// nennen (kostalPikoModels: kostal_dxs zuerst).
func kostalTransports() []Transport {
	return append([]Transport{{
		Communication: CommKostalModbus,
		Label:         "Modbus TCP (TCP 1502, Unit-ID 71)",
		Fields:        kostalFields(),
	}}, kostalPikoTransports()...)
}

// --- Huawei --------------------------------------------------------------------
//
// SUN2000 (L1/M1/MB0/MAP0) + LUNA2000: one Modbus-TCP connection to the
// inverter's own server (TCP 502) carries everything - PV, the LUNA2000
// battery (it has no communication path of its own, it rides the inverter's
// storage registers) and, if a Smart Power Sensor is installed, the grid
// point. Register map: catalog/control-profiles/profiles/huawei.json
// (Herstellerquelle `huawei_if`, Huawei "SUN2000MA Modbus Interface
// Definitions" Issue 08); decode: nodered/huawei/huawei-decode.js.
//
// ⚠ NUR EINE MODBUS-VERBINDUNG GLEICHZEITIG. Ueber das interne WLAN
// unterbricht ein Modbus-Client laut mehreren unabhaengigen Quellen die
// FusionSolar-App; ein Smart Dongle (WLAN-FE/LAN/4G) erlaubt beide parallel.
// Modbus TCP muss am Geraet ueber ein Installateur-Konto freigeschaltet
// werden - ohne das antwortet das Geraet gar nicht.

// huaweiFields beschreibt die Modbus-TCP-Verbindung zum SUN2000. Anders als
// bei KOSTAL/KACO gibt es kein Byte-Order-Register am Geraet - die 32-Bit-
// Register sind laut Herstellerquelle IMMER Big-Endian mit dem High-Word
// zuerst (die in huawei.json dokumentierte Falle), deshalb kein Auswahlfeld
// dafuer.
func huaweiFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des SUN2000 im lokalen Netz (internes WLAN oder Smart Dongle). Modbus TCP muss am Gerät über ein Installateur-Konto freigeschaltet sein - ohne diese Freischaltung antwortet das Gerät nicht."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultHuaweiPort,
			Help: "Modbus-TCP-Port des SUN2000, werksseitig 502."},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: defaultHuaweiUnitID,
			Help: "Die Modbus-Adresse des Geräts. Werksseitig 0 bei direkter Verbindung (WLAN/LAN); hinter einem Smart Dongle vergibt der Hersteller häufig 1."},
		{Key: "invert_batt_sign", Label: "Batterie-Vorzeichen invertieren (Messung)", Type: "checkbox",
			Help: "Nur setzen, wenn die gemessene Batterieleistung verkehrt herum ist: bei Ladung muss der Wert positiv sein."},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur relevant mit installiertem Smart Power Sensor (DTSU666-H/DDSU666-H). Die Box dreht das Huawei-Vorzeichen (Register 37113: positiv = Einspeisung) bereits auf Bezug positiv; nur setzen, wenn das Cockpit Bezug und Einspeisung vertauscht zeigt (z. B. Sensor verkehrt herum angeschlossen)."},
	}
}

// huaweiFamilies ist die Registerkarten-Referenz der Marke - eine einzige, da
// L1/M1/MB0/MAP0 dieselbe Karte teilen (huawei.json `modelle`).
func huaweiFamilies() []Family {
	return []Family{
		{ID: FamHuaweiSun2000Luna, Label: "SUN2000 + LUNA2000", Note: "Feste Modbus-TCP-Registerkarte (Port 502); die LUNA2000-Batterie hat keinen eigenen Kommunikationsweg"},
	}
}

// huaweiModels bietet die beim Kunden tatsaechlich vorkommenden Baureihen
// einzeln an (huawei.json `modelle`), dazu einen Auffang-Eintrag. RatedKw
// bleibt unbelegt: die L1/M1-Baureihe deckt mehrere Leistungsklassen (2-6 kTL)
// ab, ohne dass huawei.json eine Zuordnung Modell -> Nennleistung dokumentiert.
func huaweiModels() []Model {
	return []Model{
		{ID: "sun2000-l1", Label: "SUN2000-L1", Family: FamHuaweiSun2000Luna,
			Note: "String-Wechselrichter, einphasig · mit LUNA2000-Speicher"},
		{ID: "sun2000-m1", Label: "SUN2000-M1", Family: FamHuaweiSun2000Luna,
			Note: "String-Wechselrichter, dreiphasig (z. B. 3KTL-M1) · mit LUNA2000-Speicher"},
		{ID: "sun2000-mb0", Label: "SUN2000-MB0", Family: FamHuaweiSun2000Luna,
			Note: "String-Wechselrichter, dreiphasig · mit LUNA2000-Speicher"},
		{ID: "sun2000-map0", Label: "SUN2000-MAP0", Family: FamHuaweiSun2000Luna,
			Note: "String-Wechselrichter, dreiphasig · mit LUNA2000-Speicher"},
		{ID: "huawei-sun2000-generic", Label: "Anderes SUN2000-Modell", Family: FamHuaweiSun2000Luna,
			Note: "Weiteres SUN2000-Modell derselben Registerkarte (Nennleistung unbekannt)"},
	}
}

// --- KACO new energy ----------------------------------------------------------
//
// Zwei Plattformen unter einer Marke (Scout data/vp-kaco-palette-y6 §0/§2):
//
//   1. Die KACO-EIGENE Linie (blueplanet TL1/TL3, Powador TL3 mit Ethernet,
//      NX3 M8/M10, gridsave) spricht echtes SunSpec Modbus TCP auf Port 502 mit
//      Basisadresse 40001 - also GENAU den Lesepfad, den `sunspec_live` schon
//      faehrt (nodered/sunspec/sunspec-live.js). Es entsteht dafuer KEIN neuer
//      Decoder, nur eine neue Marke im Katalog.
//   2. Die AISWEI/Solplanet-OEM-Linie (NX1/NX3 M2, NX3 M3/M5, hybrid NH3) haengt
//      hinter einer Kommunikationseinheit und wird ueber deren HTTP-JSON-API
//      bzw. die AISWEI-eigene Registerkarte gelesen - siehe KACO.md; sie kommt
//      in einer eigenen Stufe dazu.
//
// ⚠ BELEGTER FALLSTRICK, der die ganze TL1-Reihe betrifft: die EINPHASIGEN TL1
// melden das SunSpec-Modell **102 (Split-Phase)**, nicht 101. Das ist KACOs
// eigene Wahl (App Note „Tx1 and Tx3 Series" listet 001/102/103) und kein
// Defekt; evcc fiel genau daran („sunspec model not found: 101/111/103/113").
// Unser Walker kennt 102 - `sunspec-live.js` decodiert es mit demselben
// Punkt-Layout wie 101/103, weshalb die TL1 ohne Sonderfall liest. Die
// Klassifikation `phases: 'split'` beschreibt das MODELL, nie das Geraet: ein
// TL1 ist und bleibt ein Einphaser.
//
// ⚠ AKTIVIERUNG AM GERAET ist Pflicht und hat ZWEI Schalter: „Netzwerk - Modbus
// TCP - Betriebsmodus" (lesen) und getrennt davon „Schreibzugriff erlauben"
// (Vorgabe AUS, bei Firmware < V4.00 gar nicht vorhanden). Ohne den ersten
// antwortet das Geraet gar nicht; der zweite ist fuer den reinen Lesebetrieb
// NICHT noetig - und VoltPilot verlangt ihn auch nicht (die Steuerung bleibt
// gesperrt, siehe CONTROL-BENCH.md).

// sunspecFields is the brand-neutral SunSpec connection form.
func sunspecFields() []Field {
	return sunspecFieldsFor(defaultSunSpecTCPPort, "Modbus-TCP-Port, üblicherweise 502.",
		1, "Die Modbus-Adresse des Geräts, meist 1.")
}

func sunspecFieldsFor(port int, portHelp string, unitID int, unitHelp string) []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des Wechselrichters im lokalen Netz."},
		{Key: "port", Label: "Port", Type: "number", Default: port, Help: portHelp},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: unitID, Help: unitHelp},
		{Key: "model_type", Label: "SunSpec-Modelltyp", Type: "select", Default: "auto",
			Help: "Wird normalerweise automatisch erkannt. Nur ändern, wenn das nicht greift.",
			Options: []Opt{
				{Value: "auto", Label: "Automatisch (empfohlen)"},
				{Value: "float", Label: "Float (111/112/113)"},
				{Value: "int_sf", Label: "Integer + Skalierung (101/102/103)"},
			}},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur setzen, wenn Netzbezug und Einspeisung vertauscht angezeigt werden."},
	}
}

// kacoSunspecFields beschreibt die SunSpec-Modbus-TCP-Verbindung der
// KACO-eigenen Linie. Gleiche Form wie bei Fronius (der Walker ist derselbe),
// aber mit KACOs eigenen Hinweisen: Aktivierungs-Menue, die Unit-ID-Konvention
// und der Schreib-Funktionscode, weil KACOs offizielles Model-123-Beispiel
// EINZELNE FC6-Schreibbefehle zeigt, waehrend Fronius den FC16-Block braucht.
func kacoSunspecFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des KACO-Wechselrichters im lokalen Netz. Modbus TCP muss am Gerät bzw. in seiner Weboberfläche eingeschaltet sein: „Netzwerk – Modbus TCP – Betriebsmodus\" (bei manchen Baureihen „Netzwerkdienste – Modbus TCP\")."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultSunSpecTCPPort,
			Help: "Modbus-TCP-Port, üblicherweise 502."},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: 1,
			Help: "Die Modbus-Adresse des Geräts. Bei den älteren blueplanet-TL- und Powador-TL3-Geräten wird sie über TCP ignoriert – 1 passt immer. Steht Ihr Gerät hinter einer Kommunikationseinheit (WLAN-/LAN-Stick), ist die Vorgabe des Herstellers 3."},
		{Key: "model_type", Label: "SunSpec-Modelltyp", Type: "select", Default: "auto",
			Help: "Wird normalerweise automatisch erkannt (KACO liefert je nach Firmware die Integer-Modelle 102/103 oder zusätzlich die Float-Modelle 112/113). Nur ändern, wenn die automatische Erkennung nicht greift.",
			Options: []Opt{
				{Value: "auto", Label: "Automatisch (empfohlen)"},
				{Value: "float", Label: "Float (111/112/113)"},
				{Value: "int_sf", Label: "Integer + Skalierung (101/102/103)"},
			}},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur relevant mit separatem Zähler; auf echtem Gerät prüfen."},
		{Key: "curtail_write_fc", Label: "Schreib-Funktionscode (Abregelung)", Type: "select", Default: 0,
			Help: "Modbus-Funktion für die Einspeise-Begrenzung. KACOs eigenes Beispiel zur Wirkleistungsbegrenzung schreibt die Register 40295/40299 EINZELN (FC6), Fronius verlangt dagegen den geschlossenen FC16-Block. Voreinstellung bleibt FC16; auf FC6 stellen, wenn Ihr KACO den Block nicht übernimmt. Die Abregelung ist derzeit ohnehin gesperrt (nicht freigegeben) – die Einstellung wird erst mit der Freigabe wirksam.",
			Options: []Opt{
				{Value: 0, Label: "Automatisch (FC16, empfohlen)"},
				{Value: 16, Label: "FC16 – mehrere Register (0x10)"},
				{Value: 6, Label: "FC6 – einzelne Register (0x06)"},
			}},
	}
}

// kacoFamilies ist die Registerkarten-Referenz der Marke. Auf der KACO-eigenen
// Linie gibt es genau EINE: die Adressen werden je Geraet entdeckt, es gibt also
// keine Karte je Modell (dieselbe Lage wie bei Fronius SunSpec).
func kacoFamilies() []Family {
	return []Family{
		{ID: FamSunSpecLive, Label: "SunSpec über Modbus",
			Note: "Dynamische SunSpec-Modellerkennung über Modbus TCP (Port 502, Basisadresse 40001)"},
		{ID: FamKacoHTTP, Label: "KACO NX (App-Schnittstelle)",
			Note: "Lokale HTTP/JSON-Schnittstelle der Kommunikationseinheit (Port 8484)"},
		{ID: FamKacoHTTPHybrid, Label: "KACO hybrid NH3 (App-Schnittstelle)",
			Note: "Wie oben, aber mit Speicher: die Erzeugung kommt von der DC-Seite, weil die AC-Leistung eines Hybriden die Entladung enthält"},
		{ID: FamKacoNH3, Label: "KACO hybrid NH3 (Registerkarte)",
			Note: "AISWEI-eigene Modbus-Registerkarte über den Ethernet-Port des Wechselrichters"},
		{ID: FamKacoSerial, Label: "Powador (seriell, vor der Ethernet-Generation)",
			Note: "KACOs eigenes serielles ASCII-Protokoll (RS232/RS485, 9600 8N1) über einen RS485-zu-Ethernet-Wandler"},
	}
}

// kacoTransports sind die Verbindungswege der Marke. Heute genau einer; die
// AISWEI-Wege (HTTP 8484, AISWEI-Registerkarte) kommen additiv dazu.
func kacoTransports() []Transport {
	return []Transport{
		{Communication: CommKacoHTTP, Label: "App-Schnittstelle der Kommunikationseinheit (HTTP 8484)", Family: FamKacoHTTP,
			Note:   "Läuft parallel zur KACO-App und zur SmartCloud - es muss am Gerät nichts umgestellt werden.",
			Fields: kacoHTTPFields()},
		{Communication: CommSunSpecTCP, Label: "SunSpec Modbus TCP (TCP 502)", Family: FamSunSpecLive,
			Note:   "Modbus TCP muss am Gerät eingeschaltet sein („Netzwerk – Modbus TCP – Betriebsmodus\").",
			Fields: kacoSunspecFields()},
		{Communication: CommKacoModbus, Label: "Registerkarte über den Ethernet-Port (TCP 502)", Family: FamKacoNH3,
			Note:   "Nur beim hybriden NH3: der Wechselrichter selbst hat einen Ethernet-Anschluss.",
			Fields: kacoNH3Fields()},
		{Communication: CommKacoSerial, Label: "Seriell über einen RS485-zu-Ethernet-Wandler", Family: FamKacoSerial,
			Note:   "Nur für Powador-Altgeräte ohne eigenen Netzwerk-Anschluss. Braucht zusätzliche Hardware: einen transparenten RS485-zu-Ethernet-Wandler im TCP-Server-Modus (9600 8N1).",
			Fields: kacoSerialFields()},
	}
}

// kacoSerialFields beschreibt die Verbindung zum RS485-zu-Ethernet-Wandler
// der Powador-Altgeraete-Plattform: die IP/den Port DES WANDLERS (nicht des
// Wechselrichters - der hat gar keinen Netzwerk-Anschluss) und die
// RS485-Bus-Adresse des Wechselrichters (1-32, je Geraet eindeutig einzustellen).
func kacoSerialFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des RS485-zu-Ethernet-Wandlers", Type: "text", Required: true,
			Help: "Die IP des Wandlers im lokalen Netz (z. B. 192.168.0.50) - NICHT die des Wechselrichters, der hat keinen eigenen Netzwerk-Anschluss. Der Wandler muss im transparenten TCP-Server-Modus laufen (9600 8N1, keine Protokoll-Umsetzung)."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultKacoSerialPort,
			Help: "TCP-Port des Wandlers im Server-Modus. Herstellerabhängig (z. B. 8899 oder 4196) - am Wandler selbst nachsehen."},
		{Key: "address", Label: "RS485-Adresse des Wechselrichters", Type: "number", Default: defaultKacoSerialAddress,
			Help: "Die Busadresse (1-32), auf die der Wechselrichter im Einstellungsmenü eingestellt ist – jedes Gerät am Bus braucht eine eigene. Am Bus-Endgerät muss außerdem der Abschlusswiderstand aktiviert sein."},
	}
}

// kacoHTTPFields beschreibt die lokale HTTP-Schnittstelle der
// Kommunikationseinheit (Port 8484) - der VORGABE-Weg der AISWEI-Plattform.
//
// ⚠ Die Seriennummer ist OPTIONAL und wird vom Verbindungstest gefuellt: sie
// ist zwar Pflicht-Parameter jedes Messwert-Abrufs, steht aber im Inventar
// (`getdev.cgi?device=2`) und muss deshalb nie abgetippt werden - Abtippen ist
// die haeufigste Fehlerquelle dieser Plattform.
func kacoHTTPFields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse der Kommunikationseinheit", Type: "text", Required: true,
			Help: "Die IP des WLAN-/LAN-Sticks am Wechselrichter (nicht die des Wechselrichters selbst). Feste IP bzw. DHCP-Reservierung empfohlen."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultKacoHTTPPort,
			Help: "Port der lokalen Schnittstelle, üblicherweise 8484."},
		{Key: "serial", Label: "Seriennummer des Wechselrichters", Type: "text",
			Help: "Wird beim Verbindungstest automatisch ermittelt - nur ausfüllen, wenn an der Kommunikationseinheit mehrere Wechselrichter hängen und Sie einen bestimmten meinen."},
		{Key: "insecure_tls", Label: "Selbstsigniertes Zertifikat akzeptieren (HTTPS)", Type: "checkbox",
			Help: "Nur setzen, wenn Ihre Kommunikationseinheit auf HTTPS umleitet (neuere Dongle-Generationen)."},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur setzen, wenn Netzbezug/-einspeisung bei der Kalibrierung vertauscht sind."},
		{Key: "invert_batt_sign", Label: "Batterie-Vorzeichen invertieren (Messung)", Type: "checkbox",
			Help: "Nur beim Hybriden relevant und nur setzen, wenn die gemessene Batterieleistung verkehrt herum ist: bei Ladung muss der Wert positiv sein."},
	}
}

// kacoNH3Fields beschreibt den AISWEI-nativen Modbus-Weg ueber den EIGENEN
// Ethernet-Port des hybriden NH3 (TCP 502, Unit-ID 1 laut evcc).
func kacoNH3Fields() []Field {
	return []Field{
		{Key: "ip", Label: "IP-Adresse des Wechselrichters", Type: "text", Required: true,
			Help: "Die IP des NH3 im lokalen Netz - der Ethernet-Anschluss AM WECHSELRICHTER (nicht die Kommunikationseinheit)."},
		{Key: "port", Label: "Port", Type: "number", Default: defaultKacoNH3Port,
			Help: "Modbus-TCP-Port, üblicherweise 502."},
		{Key: "unit_id", Label: "Modbus-Unit-ID", Type: "number", Default: defaultKacoNH3UnitID,
			Help: "Die Modbus-Adresse. Über den eigenen Ethernet-Port antwortet der NH3 auf 1; die am Display gepflegte „Modbus-Adresse\" (Vorgabe 3) gilt für den RS485-Bus."},
		{Key: "invert_grid_sign", Label: "Netz-Vorzeichen invertieren", Type: "checkbox",
			Help: "Nur setzen, wenn Netzbezug/-einspeisung bei der Kalibrierung vertauscht sind."},
		{Key: "invert_batt_sign", Label: "Batterie-Vorzeichen invertieren (Messung)", Type: "checkbox",
			Help: "Nur setzen, wenn die gemessene Batterieleistung verkehrt herum ist: bei Ladung muss der Wert positiv sein."},
	}
}

// kacoModels ist die Modell-Liste der KACO-EIGENEN Linie, in Deye-Dichte: jedes
// Modell einzeln waehlbar, mit offizieller Schreibweise, Nennleistung, Phasen
// und der ehrlichen Angabe, ob es einen Speicher gibt.
//
// ⚠ `RatedKw` ist die AC-NENNLEISTUNG. Bei den Powador-TL3-Geraeten weicht sie
// von der Produktzahl ab (die nennt die DC-Seite): ein „Powador 20.0 TL3" hat
// 17 kW AC laut KACOs eigener Typtabelle. Die Zahl ist die physikalische
// Schranke, aus der `guards.Envelope` sein Plausibilitaets-Fenster ableitet -
// eine zu grosse Zahl macht den Waechter blind.
//
// ⚠ NICHT gelistet, mit Begruendung (Scout §2.9): blueplanet hybrid 10.0 TL3
// (proprietaeres EDCOM-Protokoll mit Partner-Identkey, kein Modbus, kein
// Webinterface), Nordamerika-Varianten, blueplanet 360 NX3 (Utility-Park,
// Transport unbelegt) und die Powador 30.0-40.0 TL3 ERSTgeneration (laut
// KACOs Schnittstellen-Uebersicht nur RS232/RS485 - erst mit Nachweis eines
// Ethernet-Ports listen). Die Powador-Legacy-Reihen xi/supreme/2002 und
// Powador TR3 (RS232/RS485 mit KACO-ASCII-Protokoll, kein Modbus) sind NICHT
// mehr ausgeschlossen - siehe kacoSerialModels() unten: sie sind ueber einen
// RS485-zu-Ethernet-Wandler als eigene, dritte Plattform anbindbar.
func kacoModels() []Model {
	// ⚠ Jedes Modell der KACO-EIGENEN Linie nennt seinen Weg AUSDRUECKLICH.
	// Ohne diese Angabe erbte es die Wege der MARKE - und deren Vorgabe ist die
	// App-Schnittstelle der AISWEI-Plattform, die ein TL3 gar nicht hat.
	sun := []string{CommSunSpecTCP}
	m := func(id, label string, kw float64, note string) Model {
		return Model{ID: id, Label: label, Family: FamSunSpecLive, Transports: sun, RatedKw: kw, Note: note}
	}
	return []Model{
		// --- blueplanet TL3 (KACO-eigen, Ethernet + Webserver) ------------------
		m("bp-3.0-tl3", "blueplanet 3.0 TL3", 3, "3 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-4.0-tl3", "blueplanet 4.0 TL3", 4, "4 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-5.0-tl3", "blueplanet 5.0 TL3", 5, "5 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-6.5-tl3", "blueplanet 6.5 TL3", 6.5, "6,5 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-7.5-tl3", "blueplanet 7.5 TL3", 7.5, "7,5 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-8.6-tl3", "blueplanet 8.6 TL3", 8.6, "8,6 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-9.0-tl3", "blueplanet 9.0 TL3", 9, "9 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-10.0-tl3", "blueplanet 10.0 TL3", 10, "10 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("bp-15.0-tl3", "blueplanet 15.0 TL3", 15, "15 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-20.0-tl3", "blueplanet 20.0 TL3", 20, "20 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-29.0-tl3", "blueplanet 29.0 TL3", 29, "29 kW · String · 3-phasig · nur Erzeugung · Weboberfläche (M1)"),
		m("bp-50.0-tl3", "blueplanet 50.0 TL3", 50, "50 kW · String · 3-phasig · nur Erzeugung · Varianten M1/M3/S/RPonly"),
		m("bp-60.0-tl3", "blueplanet 60.0 TL3", 60, "60 kW · String · 3-phasig · nur Erzeugung · Varianten M1/M3"),
		m("bp-87.0-tl3", "blueplanet 87.0 TL3", 87, "87 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-92.0-tl3", "blueplanet 92.0 TL3", 92, "92 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-100-tl3", "blueplanet 100 TL3", 100, "100 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-105-tl3", "blueplanet 105 TL3", 105, "105 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-110-tl3", "blueplanet 110 TL3", 110, "110 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-125-tl3", "blueplanet 125 TL3", 125, "125 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-137-tl3", "blueplanet 137 TL3", 137, "137 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-150-tl3", "blueplanet 150 TL3", 150, "150 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-155-tl3", "blueplanet 155 TL3", 155, "155 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		m("bp-165-tl3", "blueplanet 165 TL3", 165, "165 kW · String · 3-phasig · nur Erzeugung · 2× Ethernet"),
		// --- blueplanet TL1 (einphasig; meldet SunSpec-Modell 102) --------------
		m("bp-2.0-tl1", "blueplanet 2.0 TL1", 2.0, "2 kW · String · 1-phasig · nur Erzeugung · Ethernet"),
		m("bp-2.6-tl1", "blueplanet 2.6 TL1", 2.0, "2,6 kW (AC-Nennleistung 2,0 kW) · String · 1-phasig · nur Erzeugung · Ethernet"),
		m("bp-3.0-tl1", "blueplanet 3.0 TL1", 3.0, "3 kW · String · 1-phasig · nur Erzeugung · Ethernet (M1/M2)"),
		m("bp-3.5-tl1", "blueplanet 3.5 TL1", 3.5, "3,5 kW · String · 1-phasig · nur Erzeugung · Ethernet"),
		m("bp-3.7-tl1", "blueplanet 3.7 TL1", 3.68, "3,7 kW (AC-Nennleistung 3,68 kW) · String · 1-phasig · nur Erzeugung · Ethernet"),
		m("bp-4.0-tl1", "blueplanet 4.0 TL1", 4.0, "4 kW · String · 1-phasig · nur Erzeugung · Ethernet"),
		m("bp-4.6-tl1", "blueplanet 4.6 TL1", 4.6, "4,6 kW · String · 1-phasig · nur Erzeugung · Ethernet"),
		m("bp-5.0-tl1", "blueplanet 5.0 TL1", 5.0, "5 kW · String · 1-phasig · nur Erzeugung · Ethernet"),
		// --- blueplanet NX3 M8 / M10 (C&I, eigene Weboberflaeche) ---------------
		m("bp-100-nx3-m8", "blueplanet 100 NX3 M8", 100, "100 kW · String · 3-phasig · 8 MPPT · nur Erzeugung · Weboberfläche"),
		m("bp-125-nx3-m10", "blueplanet 125 NX3 M10", 125, "125 kW · String · 3-phasig · 10 MPPT · nur Erzeugung · Weboberfläche"),
		// --- Powador TL3, Ethernet-Generation -----------------------------------
		m("powador-10.0-tl3", "Powador 10.0 TL3", 10, "10 kW · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-12.0-tl3", "Powador 12.0 TL3", 10, "12 kW (AC-Nennleistung 10 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-14.0-tl3", "Powador 14.0 TL3", 12, "14 kW (AC-Nennleistung 12 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-18.0-tl3", "Powador 18.0 TL3", 15, "18 kW (AC-Nennleistung 15 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-20.0-tl3", "Powador 20.0 TL3", 17, "20 kW (AC-Nennleistung 17 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-30.0-tl3-m1", "Powador 30.0 TL3 M1", 25, "30 kW (AC-Nennleistung 25 kW) · String · 3-phasig · nur Erzeugung · Ethernet (M1-Revision)"),
		m("powador-36.0-tl3-m1", "Powador 36.0 TL3 M1", 30, "36 kW (AC-Nennleistung 30 kW) · String · 3-phasig · nur Erzeugung · Ethernet (M1-Revision)"),
		m("powador-39.0-tl3-m1", "Powador 39.0 TL3 M1", 33.3, "39 kW (AC-Nennleistung 33,3 kW) · String · 3-phasig · nur Erzeugung · Ethernet (M1-Revision)"),
		m("powador-48.0-tl3", "Powador 48.0 TL3", 40, "48 kW (AC-Nennleistung 40 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-60.0-tl3", "Powador 60.0 TL3", 49.9, "60 kW (AC-Nennleistung 49,9 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		m("powador-72.0-tl3", "Powador 72.0 TL3", 60, "72 kW (AC-Nennleistung 60 kW) · String · 3-phasig · nur Erzeugung · Ethernet"),
		// --- blueplanet gridsave (Batterie-Wechselrichter, NUR LESEND) ----------
		//
		// ⚠ Ein gridsave ist ein reiner BATTERIE-Wechselrichter ohne PV und
		// braucht zwingend ein externes EMS. VoltPilot liest ihn hier ueber die
		// AC-Leistung des SunSpec-Modells 103 - der SPEICHERSTAND kommt darueber
		// NICHT (er steht im KACO-Vendor-Modell 64203, das das EMS selbst
		// beschreibt). Der EMS-Steuer-Adapter (Vendor 64201-64204 mit
		// Zustandsmaschine und Pflicht-Watchdog) ist bewusst spaeter; deshalb
		// steht „nur lesen" in jeder Zeile.
		m("bp-gridsave-50.0-tl3-s", "blueplanet gridsave 50.0 TL3-S", 50, "50 kW · Batterie-Wechselrichter (kein PV) · 3-phasig · nur lesen (Ladestand und Steuerung brauchen den EMS-Weg)"),
		m("bp-gridsave-92.0-tl3-s", "blueplanet gridsave 92.0 TL3-S", 92, "92 kVA · Batterie-Wechselrichter (kein PV) · 3-phasig · nur lesen (Ladestand und Steuerung brauchen den EMS-Weg)"),
		m("bp-gridsave-110-tl3-s", "blueplanet gridsave 110 TL3-S", 110, "110 kVA · Batterie-Wechselrichter (kein PV) · 3-phasig · nur lesen (Ladestand und Steuerung brauchen den EMS-Weg)"),
		m("bp-gridsave-137-tl3-s", "blueplanet gridsave 137 TL3-S", 137, "137 kVA · Batterie-Wechselrichter (kein PV) · 3-phasig · nur lesen (Ladestand und Steuerung brauchen den EMS-Weg)"),
		// --- Auffang-Eintrag ----------------------------------------------------
		{ID: "kaco-sunspec-generic", Label: "Anderes KACO-Modell (SunSpec)", Family: FamSunSpecLive,
			Transports: sun,
			Note:       "Weiteres KACO-Gerät mit SunSpec Modbus TCP, Nennleistung unbekannt"},
	}
}

// kacoAisweiModels ist die Modell-Liste der AISWEI/Solplanet-Plattform, die
// KACO als blueplanet NX1/NX3 und hybrid NH3 verkauft.
//
// ⚠ DIE REIHENFOLGE DER WEGE IST DIE AUSSAGE (Report §0.3): der VORGABE-Weg ist
// die App-Schnittstelle auf Port 8484, weil sie PARALLEL zur KACO-App und zur
// SmartCloud laeuft. Der Stick kennt „Datenupload/SmartCloud" ODER „Modbus TCP
// IP Server" - NIE beides -, also nimmt der SunSpec-Ausweg dem Kunden seine
// App. Das steht deshalb woertlich in der Notiz jedes betroffenen Modells: der
// Experten-Ausweg soll niemanden ueberraschen.
//
// ⚠ Der NH3 traegt zusaetzlich `FamilyPerTransport`, weil sein HTTP-Profil ein
// anderes ist als das der String-Geraete auf demselben Weg (die PV kommt bei
// ihm von der DC-Seite - siehe FamKacoHTTPHybrid).
func kacoAisweiModels() []Model {
	// Der Ausweg ueber den Stick kostet die Cloud - deshalb steht er in der Notiz.
	const stickNote = " · Ausweg SunSpec Modbus: nur, wenn die App-Schnittstelle nicht antwortet - er schaltet die KACO-App/Cloud ab"
	nx := []string{CommKacoHTTP, CommSunSpecTCP}
	nh3 := []string{CommKacoHTTP, CommKacoModbus, CommSunSpecTCP}
	nh3Fam := map[string]string{CommKacoHTTP: FamKacoHTTPHybrid}
	m := func(id, label string, kw float64, note string) Model {
		return Model{ID: id, Label: label, Transports: nx, RatedKw: kw, Note: note + stickNote}
	}
	h := func(id, label string, kw float64, note string) Model {
		return Model{ID: id, Label: label, Transports: nh3, FamilyPerTransport: nh3Fam,
			RatedKw: kw, Note: note + stickNote}
	}
	return []Model{
		// --- hybrid NH3 (2025, Hochvolt-Speicher, Notstrom) ---------------------
		h("bp-hybrid-6.0-nh3-m2", "blueplanet hybrid 6.0 NH3 M2", 6, "6 kW · Hybrid · 3-phasig · Hochvolt-Speicher (BYD HVS/HVM, Pylontech Force H1) · 2 MPPT · Notstrom"),
		h("bp-hybrid-8.0-nh3-m3", "blueplanet hybrid 8.0 NH3 M3", 8, "8 kW · Hybrid · 3-phasig · Hochvolt-Speicher · 3 MPPT · Notstrom"),
		h("bp-hybrid-10.0-nh3-m3", "blueplanet hybrid 10.0 NH3 M3", 10, "10 kW · Hybrid · 3-phasig · Hochvolt-Speicher · 3 MPPT · Notstrom"),
		h("bp-hybrid-12.0-nh3-m3", "blueplanet hybrid 12.0 NH3 M3", 12, "12 kW · Hybrid · 3-phasig · Hochvolt-Speicher · 3 MPPT · Notstrom"),
		// --- NX1 M2 (1-phasig, Kommunikationseinheit) ---------------------------
		m("bp-3.0-nx1-m2", "blueplanet 3.0 NX1 M2", 3.0, "3 kW · String · 1-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-3.7-nx1-m2", "blueplanet 3.7 NX1 M2", 3.7, "3,7 kW · String · 1-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-4.0-nx1-m2", "blueplanet 4.0 NX1 M2", 4.0, "4 kW · String · 1-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-5.0-nx1-m2", "blueplanet 5.0 NX1 M2", 5.0, "5 kW · String · 1-phasig · 2 MPPT · nur Erzeugung"),
		// --- NX3 M2 (3-phasig, kein Ethernet am Geraet) -------------------------
		m("bp-3.0-nx3-m2", "blueplanet 3.0 NX3 M2", 3, "3 kW · String · 3-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-5.0-nx3-m2", "blueplanet 5.0 NX3 M2", 5, "5 kW · String · 3-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-8.0-nx3-m2", "blueplanet 8.0 NX3 M2", 8, "8 kW · String · 3-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-10.0-nx3-m2", "blueplanet 10.0 NX3 M2", 10, "10 kW · String · 3-phasig · 2 MPPT · nur Erzeugung"),
		m("bp-12.0-nx3-m2", "blueplanet 12.0 NX3 M2", 12, "12 kW · String · 3-phasig · nur Erzeugung · Regionalvariante (nicht im deutschen Portfolio)"),
		m("bp-15.0-nx3-m2", "blueplanet 15.0 NX3 M2", 15, "15 kW · String · 3-phasig · 3 MPPT · nur Erzeugung"),
		m("bp-20.0-nx3-m2", "blueplanet 20.0 NX3 M2", 20, "20 kW · String · 3-phasig · 4 MPPT · nur Erzeugung"),
		// --- NX3 M3 / M5 (C&I, LAN/WLAN/RS485) ----------------------------------
		m("bp-25.0-nx3-m3", "blueplanet 25.0 NX3 M3", 25, "25 kW · String · 3-phasig · 3 MPPT · nur Erzeugung"),
		m("bp-30.0-nx3-m3", "blueplanet 30.0 NX3 M3", 30, "30 kW · String · 3-phasig · 3 MPPT · nur Erzeugung"),
		m("bp-33.0-nx3-m3", "blueplanet 33.0 NX3 M3", 33, "33 kW · String · 3-phasig · 3 MPPT · nur Erzeugung"),
		m("bp-50.0-nx3-m5", "blueplanet 50.0 NX3 M5", 50, "50 kW · String · 3-phasig · 5 MPPT · nur Erzeugung"),
		m("bp-60.0-nx3-m5", "blueplanet 60.0 NX3 M5", 60, "60 kW · String · 3-phasig · 5 MPPT · nur Erzeugung"),
		// --- Auffang-Eintrag ----------------------------------------------------
		{ID: "kaco-nx-generic", Label: "Anderes KACO-NX-Modell", Transports: nx,
			Note: "Weiteres NX1-/NX3-Modell hinter der Kommunikationseinheit, Nennleistung unbekannt" + stickNote},
	}
}

// kacoSerialModels ist die Modell-Liste der dritten KACO-Plattform: die
// Powador-Altgeraete VOR der TL3/Ethernet-Generation, die KACOs eigenes
// serielles ASCII-Protokoll sprechen (RS232/RS485, 9600 8N1) - siehe
// nodered/kaco/kaco-serial-decode.js + nodered/KACO.md.
//
// ⚠ Der Powador 3200 - INT ist der konkrete Anlass (Kundenanlage, Baujahr
// Q1/2014): eine Altanlage ohne Netzwerk-Schnittstelle. Weitere Modelle dieser
// Generation (z. B. die "xi"-Baureihe 2500xi...8000xi) sprechen nach
// oeffentlicher Dokumentation dasselbe Kommando-"0"-Frame, sind aber NICHT
// einzeln gelistet, solange kein Modell davon an einer echten Anlage
// verifiziert wurde - der Auffang-Eintrag deckt sie ab, ohne eine
// Nennleistung zu erfinden.
func kacoSerialModels() []Model {
	serial := []string{CommKacoSerial}
	return []Model{
		{ID: "powador-3200-int", Label: "Powador 3200 - INT", Family: FamKacoSerial,
			Transports: serial, RatedKw: 3.2,
			Note: "3,2 kW · String · 1-phasig · nur Erzeugung · seriell (RS232/RS485), kein eigener Netzwerk-Anschluss"},
		{ID: "kaco-serial-generic", Label: "Anderes Powador-Altgerät (seriell)", Family: FamKacoSerial,
			Transports: serial,
			Note:       "Weiteres Powador-Altgerät mit KACOs seriellem ASCII-Protokoll (RS232/RS485, 9600 8N1), Nennleistung unbekannt"},
	}
}

// DefaultCatalog returns the built-in option tree.
//
// Der Baum hat seit der Katalog-Neustruktur (Konzept
// data/vp-anlegen-rework/konzept.md, Captain-Entscheide 22.08.2026) DREI
// Dimensionen: GERAETETYP (was fuer ein Geraet), MARKE (Hersteller, exakt in
// seiner offiziellen Schreibweise) und MODELL (das Produkt vom Typenschild).
// Der VERBINDUNGSWEG ist eine Eigenschaft des Modells (`Model.Transports`), nie
// ein Bestandteil des Markennamens - deshalb gibt es genau EINEN Fronius, und
// deshalb steht in keinem Label mehr ein Technik-Zusatz in Klammern (die Technik
// wohnt in `Note` und in `Transport.Label`).
func DefaultCatalog() Catalog {
	cat := Catalog{
		SchemaVersion: SchemaVersion,
		Brands: []Brand{
			{
				ID:         BrandDeye,
				Label:      "Deye",
				DeviceType: DeviceTypeInverter,
				Note:       "Deye-Wechselrichter werden über ihren WiFi-Datenlogger ausgelesen. Wählen Sie Ihr genaues Modell.",
				Models:     deyeModels(),
				Families:   deyeFamilies(),
				Transports: []Transport{{
					Communication: CommSolarmanV5,
					Label:         "Solarman-V5 (WiFi-Datenlogger, TCP 8899)",
					Fields:        solarmanFields(),
				}, {
					// Newer logger sticks without Solarman V5: the same Deye over the
					// stick's Modbus TCP (switched on in the stick). Second way, so
					// Solarman stays the default of every Deye model.
					Communication: CommDeyeModbusTCP,
					EigeneVorlage: true,
					Label:         "Modbus TCP (Datenlogger mit Modbus TCP, Port 502)",
					Note:          "Neuere Deye-Datenlogger ohne Solarman V5: Modbus TCP in der Weboberfläche des Loggers einschalten („Aktivieren“, Protokoll „Modbus Tcp“, „Default“).",
					Fields:        deyeModbusFields(),
				}},
				// Tier 3: Deye's only control lever is the Time-of-Use window in EEPROM
				// (write-on-change). The register map is bench-pending, so an actual
				// live write is still blocked by the certification allowlist.
				ControlTier: ControlTierToU,
			},
			{
				ID:    BrandGenericModbus,
				Label: "Anderes Modell",
				// Frueher „Anderer Hersteller (Modbus / SunSpec)" - eine PSEUDO-MARKE,
				// die in der Herstellerliste stand, als waere sie ein Fabrikat. Sie ist
				// jetzt der ehrliche Auffang-Eintrag ihres Typs; die Kennung bleibt,
				// weil Bestandsanlagen sie tragen.
				DeviceType: DeviceTypeInverter,
				Note:       "Für jeden Wechselrichter, der SunSpec über Modbus TCP spricht und dessen Hersteller hier nicht steht.",
				Models: []Model{
					// ⚠ Modell- und Familien-Bezeichnung sind bewusst VERSCHIEDEN: sie
					// hiessen beide „SunSpec (Standard)" und standen damit zweimal
					// gleich im Baum (der Duplikat-Befund des Konzepts). Die Kennung
					// `sunspec` bleibt - sie ist persistiert.
					// No Family of its own: it follows the way (sunspec_live on the
					// reader, "sunspec" on the hidden register image).
					{ID: FamSunSpec, Label: "SunSpec-kompatibler Wechselrichter",
						Transports: []string{CommSunSpecTCP},
						Note:       "Ohne Speicher. Modbus TCP muss am Gerät eingeschaltet sein."},
				},
				Families: []Family{
					{ID: FamSunSpecLive, Label: "SunSpec über Modbus",
						Note: "Dynamische SunSpec-Modellerkennung über Modbus TCP"},
					{ID: FamSunSpec, Label: "Feste Testregister", Note: "Neun feste Register des Testgeräts"},
				},
				Transports: []Transport{{
					Communication: CommSunSpecTCP,
					Label:         "SunSpec Modbus TCP (TCP 502)",
					Family:        FamSunSpecLive,
					Fields:        sunspecFields(),
					ReadOnly:      true,
				}, {
					// The test device's fixed register image (modbusprofil). The
					// battery control proven against it stays on this way.
					Communication: CommModbusTCP,
					Label:         "Modbus TCP (TCP 502)",
					Family:        FamSunSpec,
					Fields:        modbusFields(),
					Verdeckt:      true,
				}},
				// Tier 1: SunSpec Model 124 / Immediate Controls, on the test
				// device's way only (proven against edge/sim).
				ControlTier: ControlTierSunSpec,
			},
			{
				ID:         BrandFronius,
				Label:      "Fronius",
				DeviceType: DeviceTypeInverter,
				Note:       "Fronius-Wechselrichter. Der Verbindungsweg ergibt sich aus dem Modell; unter „Verbindungsweg\" lässt er sich im Ausnahmefall umstellen.",
				Models:     froniusModels(),
				Families:   froniusFamilies(),
				Transports: froniusTransports(),
				// Tier 1: Fronius battery/curtailment control is SunSpec Model 123/124.
				// Uncertified (planned-only until a bench pass); the control adapter is
				// wired via this brand's selection (report §7.9 / froniusControl).
				ControlTier: ControlTierSunSpec,
			},
			{
				ID:    BrandFroniusSunSpec,
				Label: "Fronius",
				// ⚠ VERSTECKTE ALIAS-MARKE (die frueher zweite Fronius-Zeile). Sie wird
				// nicht mehr angeboten, bleibt aber vollstaendig aufloesbar - siehe
				// Brand.Hidden. Inhalt EINGEFROREN.
				Hidden:       true,
				SupersededBy: BrandFronius,
				DeviceType:   DeviceTypeInverter,
				Note:         "Frühere zweite Fronius-Zeile (Auslesen über SunSpec Modbus TCP). Wird nicht mehr angeboten - bestehende Geräte behalten sie unverändert.",
				Models:       froniusSunspecModels(),
				Families:     froniusSunspecFamilies(),
				Transports: []Transport{{
					Communication: CommFroniusSunSpec,
					Label:         "SunSpec Modbus TCP (TCP 502)",
					Fields:        froniusSunspecFields(),
				}},
				// Tier 1: also a SunSpec control surface. Control via this read-brand is
				// not wired in controlRoute today (it routes Fronius control through the
				// Solar-API brand's selection); this read-only brand idles there.
				ControlTier: ControlTierSunSpec,
			},
			{
				ID:         BrandKostal,
				Label:      "KOSTAL",
				DeviceType: DeviceTypeInverter,
				Note:       "KOSTAL PLENTICORE BI (Batterie-Wechselrichter, Modbus TCP) oder die klassische PIKO-Baureihe 10-20 (String, Weboberfläche ab UI 06, Web-API ohne Anmeldung oder Modbus RTU als Ausweg). Der Verbindungsweg ergibt sich aus dem Modell.",
				Models:     append(kostalModels(), kostalPikoModels()...),
				Families:   append(kostalFamilies(), kostalPikoFamilies()...),
				Transports: kostalTransports(),
				// Tier 2: the PLENTICORE's external battery management is a true
				// forced-watts RAM setpoint (register 1034) behind the inverter's own
				// configurable watchdog - the vendor external-EMS primitive. The Tier-2
				// control adapter is a separate gated increment (scout report
				// data/vp-kostal-plenticore-s5 §3.3); until then controlRoute's Tier-2
				// stub honestly refuses, and certification stays per-device/First-Light
				// regardless.
				ControlTier: ControlTierVendorEMS,
			},
			{
				ID:         BrandKaco,
				Label:      "KACO",
				DeviceType: DeviceTypeInverter,
				Note:       "KACO-Wechselrichter. Der Verbindungsweg ergibt sich aus dem Modell: bei den SunSpec-Modellen muss Modbus TCP am Gerät eingeschaltet sein („Netzwerk – Modbus TCP – Betriebsmodus\"), bei den Powador-Altgeräten wird ein zusätzlicher RS485-zu-Ethernet-Wandler benötigt.",
				Models:     append(append(kacoAisweiModels(), kacoModels()...), kacoSerialModels()...),
				Families:   kacoFamilies(),
				Transports: kacoTransports(),
				// Tier 1: KACO dokumentiert die Wirkleistungsbegrenzung SELBST ueber
				// SunSpec Model 123 (`WMaxLimPct` + `WMaxLim_Ena`, offizielles
				// Beispiel 40295/40299) - dasselbe Primitiv, das der Fronius-Adapter
				// faehrt. Der Tier ist ein DISPATCH-Fakt und autorisiert nichts: die
				// Familie `sunspec_live` steht NICHT in CERTIFIED_CONTROL_FAMILIES,
				// also plant der Adapter hoechstens (`planned`, bench_pending) und
				// schreibt nie - genau wie bei Fronius heute. Scharf wird es erst
				// nach einem Bench-Lauf am echten Geraet (CONTROL-BENCH.md).
				ControlTier: ControlTierSunSpec,
			},
			smaMitZaehler(sunspecPVBrand(BrandSMA, "SMA",
				"Nur Wechselrichter ohne Speicher. "+neuBeiVoltPilot,
				Model{ID: "sma-sunspec", Label: "Sunny Boy / Sunny Tripower (ohne Speicher)",
					Note: "Modbus ist ab Werk aus: im Installationsassistenten der Weboberfläche unter „Netzwerkkonfiguration“ im Reiter „Modbus“ einschalten."},
				sunspecFieldsFor(defaultSunSpecTCPPort, "Modbus-TCP-Port, üblicherweise 502.",
					defaultSMAUnitID, "SMA-Wechselrichter antworten unter SunSpec ab Werk auf 126 (SMA-Unit-ID plus 123)."))),
			sunspecPVBrand(BrandSolarEdge, "SolarEdge",
				"Nur Wechselrichter ohne Speicher. Es ist nur eine Modbus-Verbindung gleichzeitig möglich. "+neuBeiVoltPilot,
				Model{ID: "solaredge-sunspec", Label: "Wechselrichter (ohne Speicher)",
					Note: "Modbus TCP ist ab Werk aus: mit SetApp unter „Site Communication > Modbus TCP“ einschalten (Port 1502), am Display unter „Communication > LAN Conf > Modbus TCP“ (Port 502)."},
				sunspecFieldsFor(defaultSolarEdgePort, "1502 bei Geräten mit SetApp, 502 bei Geräten mit Display.",
					1, "Die Modbus-Adresse des Geräts, ab Werk 1.")),
			{
				ID:         BrandHuawei,
				Label:      "Huawei",
				DeviceType: DeviceTypeInverter,
				Note:       "Huawei SUN2000 mit LUNA2000-Speicher. Modbus TCP muss am Wechselrichter über ein Installateur-Konto freigeschaltet sein.",
				Models:     huaweiModels(),
				Families:   huaweiFamilies(),
				Transports: []Transport{{
					Communication: CommHuaweiModbus,
					Label:         "Modbus TCP (TCP 502)",
					Fields:        huaweiFields(),
				}},
				// Tier 2: Huaweis "Forcible Charge/Discharge" ist ein echter
				// forced-watts RAM-Sollwert (Register 47100/47247/47249, mit
				// Dauer 47083/Modus 47246) - dieselbe Primitiv-Klasse wie
				// KOSTAL/Sungrow/SolarEdge. Der Adapter ist vorbereitet und
				// HART gesperrt (writes bleibt immer leer): kein Huawei-Geraet
				// wurde je gemessen, siehe huawei.json `firmware_bedingung`/
				// `schreibbudget`/`daempfung` (alle Sicherheit D) und den
				// Scout-Bericht data/vp-kundenanlage-huawei-s1.
				ControlTier: ControlTierVendorEMS,
			},
			{
				ID:         BrandGoe,
				Label:      "go-e",
				DeviceType: DeviceTypeWallbox,
				Note:       "go-e-Wallbox - wird über ihre lokale HTTP-API ausgelesen (nur lesen). Die API muss in der go-e-App aktiviert sein.",
				Models:     goeModels(),
				Families:   goeFamilies(),
				Transports: []Transport{{
					Communication: CommGoeHTTP,
					Label:         "go-e HTTP API v2 (HTTP/JSON)",
					Fields:        goeFields(),
				}},
				// Tier 0 for the inverter control-path: a go-e wallbox is a CONSUMER,
				// controlled by the certified Go core executor (internal/goe), not the
				// Node-RED battery controlRoute.
				ControlTier: ControlTierReadOnly,
			},
			{
				ID:         BrandShelly,
				Label:      "Shelly",
				DeviceType: DeviceTypeSwitch,
				Note:       "Shelly-Relais vor einem Verbraucher (z. B. Heizstab). Generation und Leistungsmessung werden automatisch erkannt.",
				Models:     shellyModels(),
				Families:   shellyFamilies(),
				Transports: []Transport{{
					Communication: CommShellyHTTP,
					Label:         "Shelly HTTP API (lokal)",
					Fields:        shellyFields(),
				}, {
					Communication: CommShellyEMHTTP,
					Label:         "Shelly-Zähler über die lokale HTTP-Schnittstelle",
					Family:        FamShellyEMTriphase,
					Note:          "Nur lesend. Der Passwortschutz der Shelly-Weboberfläche muss aus sein.",
					Fields:        shellyEMFields(),
				}},
				// Tier 0 for the inverter control-path: a Shelly switches a
				// CONSUMER, driven by the core executor (internal/shelly), not
				// the Node-RED battery controlRoute.
				ControlTier: ControlTierReadOnly,
			},
			{
				ID:         BrandEbyte,
				Label:      "Ebyte",
				DeviceType: DeviceTypeIOModule,
				Note:       "Ebyte-M31-I/O-Modul: digitale Eingänge lesen, Relais-Ausgänge einzeln Verbrauchern zuordnen. Erweiterungsmodule werden automatisch erkannt.",
				Models:     ebyteModels(),
				Families:   ebyteFamilies(),
				Transports: []Transport{{
					Communication: CommEbyteModbusTCP,
					Label:         "Modbus TCP (lokal)",
					Fields:        ebyteFields(),
				}},
				// Tier 0 for the inverter control-path: the outputs switch
				// CONSUMERS through the core executor (internal/ebyte).
				ControlTier: ControlTierReadOnly,
			},
		},
	}
	return resolveCatalog(cat)
}

const neuBeiVoltPilot = "Neu bei VoltPilot: Vergleichen Sie beim Einrichten die Werte mit der Anzeige am Gerät."

// sunspecPVBrand is a maker whose PV inverters the box reads over SunSpec and
// that stays locked for customers until one was checked on real hardware.
func sunspecPVBrand(id, label, note string, m Model, fields []Field) Brand {
	locked := false
	m.Family, m.CustomerSelectable = FamSunSpecLive, &locked
	return Brand{
		ID:         id,
		Label:      label,
		DeviceType: DeviceTypeInverter,
		Note:       note,
		Models:     []Model{m},
		Families: []Family{{ID: FamSunSpecLive, Label: "SunSpec über Modbus",
			Note: "Dynamische SunSpec-Modellerkennung über Modbus TCP"}},
		Transports: []Transport{{
			Communication: CommSunSpecTCP,
			Label:         "SunSpec Modbus TCP",
			Family:        FamSunSpecLive,
			Fields:        fields,
			ReadOnly:      true,
		}},
		ControlTier: ControlTierReadOnly,
	}
}

// smaMitZaehler adds SMA's meter to the brand: its own model with its own
// device type and way, which the inverter never offers.
func smaMitZaehler(b Brand) Brand {
	locked := false // until a real device has been checked (VOE-612)
	b.Models[0].Transports = []string{CommSunSpecTCP}
	b.Models = append(b.Models, Model{ID: ModelSmaEnergyMeter, Label: "Energy Meter / Sunny Home Manager (Zähler)",
		Family: FamSmaEmeter, DeviceType: DeviceTypeMeter, Transports: []string{CommSmaEmeter},
		CustomerSelectable: &locked,
		Note:               "Die Box hört die Messwerte mit, die der Zähler selbst ins Netzwerk sendet · nur lesend"})
	b.Families = append(b.Families, Family{ID: FamSmaEmeter, Label: "SMA EMETER-Protokoll",
		Note: "Öffentliches Protokoll von SMA (Multicast): Wirkleistung gesamt und je Phase, Zählerstände, Strom und Spannung; nur lesend"})
	b.Transports = append(b.Transports, Transport{Communication: CommSmaEmeter, Label: "SMA EMETER (Multicast, nur hörend)",
		Family: FamSmaEmeter, Fields: smaMeterFields(), ReadOnly: true})
	return b
}

// resolveCatalog fuellt die ABGELEITETEN Felder des Baums, damit jeder Abnehmer
// (die `:8484`-Seite, der Vorlagen-Export, die Cloud) DENSELBEN aufgeloesten
// Baum sieht statt die Ableitung je Seite nachzubauen:
//
//   - Brand.Communication/CommLabel/Fields spiegeln den VORGABE-Transport
//     (Transports[0]) - die Rueckwaerts-kompatible Sicht einer Marke mit genau
//     einem Weg.
//   - Model.Fields wird NUR bei mehreren Wegen gesetzt (sonst waere es eine
//     Kopie der Marken-Felder je Modell und blaehte den Baum um ein Vielfaches
//     auf): der Vorgabeweg + das Auswahlfeld „Verbindungsweg" davor.
func resolveCatalog(cat Catalog) Catalog {
	for i := range cat.Brands {
		b := &cat.Brands[i]
		if len(b.Transports) == 0 {
			continue
		}
		def := b.Transports[0]
		b.Communication, b.CommLabel, b.Fields = def.Communication, def.Label, def.Fields
		for j := range b.Models {
			m := &b.Models[j]
			if len(m.Transports) < 2 {
				continue
			}
			t, ok := b.transport(m.Transports[0])
			if !ok {
				continue
			}
			m.Fields = append([]Field{transportField(*b, *m)}, t.Fields...)
		}
	}
	return cat
}

// transportField baut das Experten-Auswahlfeld „Verbindungsweg" eines Modells
// mit mehreren Wegen. Es traegt die Beschriftungen der Marke, ist also weiterhin
// vollstaendig datengetrieben - die Oberflaeche kennt keine Marke.
func transportField(b Brand, m Model) Field {
	opts := make([]Opt, 0, len(m.Transports))
	for k, comm := range m.Transports {
		t, ok := b.transport(comm)
		if !ok {
			continue
		}
		label := t.Label
		if k == 0 {
			label += " – üblich für dieses Modell"
		}
		opts = append(opts, Opt{Value: comm, Label: label})
	}
	return Field{
		Key: "transport", Label: "Verbindungsweg", Type: "select", Default: m.Transports[0],
		Help:    "Wird automatisch aus dem Modell abgeleitet. Nur ändern, wenn der übliche Weg auf Ihrem Gerät nicht funktioniert - zum Beispiel bei abgeschalteter Solar API.",
		Options: opts,
	}
}

func (c Catalog) brand(id string) (Brand, bool) {
	for _, b := range c.Brands {
		if b.ID == id {
			return b, true
		}
	}
	return Brand{}, false
}

func (b Brand) family(id string) (Family, bool) {
	for _, f := range b.Families {
		if f.ID == id {
			return f, true
		}
	}
	return Family{}, false
}

func (b Brand) model(id string) (Model, bool) {
	for _, m := range b.Models {
		if m.ID == id {
			return m, true
		}
	}
	return Model{}, false
}

// transport findet einen Verbindungsweg der Marke.
func (b Brand) transport(comm string) (Transport, bool) {
	for _, t := range b.Transports {
		if t.Communication == comm {
			return t, true
		}
	}
	return Transport{}, false
}

// TransportsFor nennt die Verbindungswege EINES Modells, erster = Vorgabe. Ein
// Modell ohne eigene Angabe erbt die der Marke (der Normalfall: genau einer).
func (b Brand) TransportsFor(m Model) []string {
	if len(m.Transports) > 0 {
		return m.Transports
	}
	out := make([]string, 0, len(b.Transports))
	for _, t := range b.Transports {
		out = append(out, t.Communication)
	}
	return out
}

// DeviceTypeOf ist der Geraetetyp eines Modells: seine eigene Angabe, sonst die
// der Marke.
func (b Brand) DeviceTypeOf(m Model) string {
	if t := strings.TrimSpace(m.DeviceType); t != "" {
		return t
	}
	return b.DeviceType
}

// ControlTierOf ist der Steuer-Tier EINES Modells: seine eigene Uebersteuerung
// (siehe Model.ControlTierOverride), sonst der der Marke. Jeder Abnehmer
// (Normalize, Backfill, der Vorlagen-Export) fragt hier, damit eine Marke mit
// mehreren Plattformen unterschiedlicher Steuerfaehigkeit (KOSTAL: PLENTICORE
// Tier 2, PIKO Tier 0) nie den falschen Tier erbt.
func (b Brand) ControlTierOf(m Model) int {
	if m.ControlTierOverride != nil {
		return *m.ControlTierOverride
	}
	return b.ControlTier
}

// resolveTransport waehlt den Verbindungsweg eines Modells: den ausdruecklich
// gewuenschten (nur aus der Liste DIESES Modells - ein Weg, den das Modell nicht
// nennt, ist keine Auswahl, sondern ein Fehler) oder den Vorgabeweg.
func (b Brand) resolveTransport(m Model, want string) (Transport, error) {
	allowed := b.TransportsFor(m)
	if len(allowed) == 0 {
		return Transport{}, invalid("Für %s ist kein Verbindungsweg hinterlegt.", b.Label)
	}
	pick := allowed[0]
	if want = strings.TrimSpace(want); want != "" {
		if t, ok := b.transport(want); ok && t.Verdeckt {
			return t, nil
		}
		found := false
		for _, c := range allowed {
			if c == want {
				found, pick = true, c
				break
			}
		}
		if !found {
			return Transport{}, invalid("Dieser Verbindungsweg steht für %s nicht zur Verfügung.", m.Label)
		}
	}
	t, ok := b.transport(pick)
	if !ok {
		return Transport{}, invalid("Für %s ist kein Verbindungsweg hinterlegt.", b.Label)
	}
	return t, nil
}

// FieldsFor sind die Formularfelder EINES Modells auf EINEM Weg - genau das, was
// die Oberflaeche rendert, wenn der Kunde den Verbindungsweg umstellt.
func (b Brand) FieldsFor(m Model, comm string) []Field {
	t, err := b.resolveTransport(m, comm)
	if err != nil {
		return b.Fields
	}
	if len(b.TransportsFor(m)) < 2 {
		return t.Fields
	}
	return append([]Field{transportField(b, m)}, t.Fields...)
}

// VisibleBrands sind die Marken, die eine Oberflaeche anbieten darf - die
// versteckten Alias-Marken bleiben aufloesbar, aber unsichtbar.
func (c Catalog) VisibleBrands() []Brand {
	out := make([]Brand, 0, len(c.Brands))
	for _, b := range c.Brands {
		if !b.Hidden {
			out = append(out, b)
		}
	}
	return out
}

// RatedKw returns the nameplate AC power (kW) of the given brand+model, ok=false
// when the model is unknown or has no rating (e.g. the generic SunSpec entry).
// The physical-envelope guard (guards.Envelope) uses this to bound PV and
// battery power regardless of the operator's despike preset.
func (c Catalog) RatedKw(brandID, modelID string) (float64, bool) {
	b, ok := c.brand(strings.TrimSpace(brandID))
	if !ok {
		return 0, false
	}
	m, ok := b.model(strings.TrimSpace(modelID))
	if !ok || m.RatedKw <= 0 {
		return 0, false
	}
	return m.RatedKw, true
}

// FamilyHasBattery reports whether a register-map family models a battery
// (hybrids do; string/micro grid-tie inverters do not). Only battery families
// have a physically-bounded battery charge/discharge, so the envelope's
// derived-battery consistency check applies to them alone.
func FamilyHasBattery(family string) bool {
	switch family {
	case FamHybrid1p, FamHybrid3p, FamKostalPlenticore, FamKacoHTTPHybrid, FamKacoNH3:
		return true
	default:
		return false
	}
}

// FamilyBatteryless reports whether a register-map family PROVABLY has no
// battery (pure grid-tie generation: Deye string/micro AC output, the Fronius
// Eco SunSpec-live read). For these, "battery power = 0" is a physical fact -
// the Netz-meter house-load balance may treat a missing battery reading as
// zero there. NOT the complement of FamilyHasBattery: families that MAY carry
// a battery without publishing its power in every sample (the generic Modbus
// profile, Fronius Solar API) return false from BOTH - a missing battery
// reading there means "unknown", never a fabricated 0.
func FamilyBatteryless(family string) bool {
	switch family {
	case FamString, FamMicro, FamSunSpecLive, FamKostalPiko, FamKostalPikoRtu:
		return true
	default:
		return false
	}
}

// --- Selection: the persisted + published choice. ---

// Connection holds the transport parameters. Only the fields relevant to the
// chosen communication are validated and published (see BusPayload).
type Connection struct {
	IP   string `json:"ip"`
	Port int    `json:"port"`

	// solarman_v5
	Serial         string  `json:"serial,omitempty"`
	MbSlaveID      int     `json:"mb_slave_id,omitempty"`
	InvertGridSign bool    `json:"invert_grid_sign,omitempty"`
	PowerScale     float64 `json:"power_scale,omitempty"`

	// InvertControlSign flips the battery-power WRITE direction (charge<->discharge)
	// for the control adapter. It is SEPARATE from InvertGridSign (a READ-path sign):
	// the write sign is firmware-dependent (sunsynk inverts vs ha-solarman raw) and is
	// proven on the real inverter by the First-Light calibration step, never guessed.
	// Read by the Node-RED control adapter (conn.invert_control_sign) on the control
	// transports (solarman_v5 / modbus_tcp / fronius_sunspec).
	InvertControlSign bool `json:"invert_control_sign,omitempty"`

	// ControlWriteFc pins the Modbus WRITE function code the Deye control adapter
	// uses for a control register write: 16 = write-multiple-registers (FC16 / 0x10,
	// the DEFAULT and firmware-robust path), 6 = write-single-register (FC6 / 0x06,
	// the legacy path). Many Deye hybrid firmwares (LSW3/Solarman logger) ACCEPT an
	// FC6 write frame at the transport but the inverter never answers it and the
	// register does not change - the live Pilsting symptom (a 2-byte stub where the
	// FC6 echo belongs). The demonstrably-working Deye integrations (deye-controller,
	// ha-solarman via pysolarmanv5) write every register - even a single one - via
	// FC16, so FC16 is the default for Deye. This is an operator escape hatch mirroring
	// PowerScale/InvertBattSign: 0 = auto (-> FC16 for Deye), 16 explicit, 6 to flip
	// back to FC6 if a different firmware only answers FC6. Solarman-V5 (Deye) only -
	// the SunSpec/Modbus control path always uses its own FC6 register writes. The
	// Node-RED control adapter reads conn.control_write_fc (0/absent -> FC16).
	ControlWriteFc int `json:"control_write_fc,omitempty"`

	// RemoteMode is the operator hatch for the Deye REMOTE-MODE control path
	// (protocol V105.1+ registers 1100-1121: a true signed watt setpoint for the
	// battery, armed behind the inverter's OWN watchdog). "auto" (default/empty) =
	// the edge PROBES the block and uses remote mode when the firmware has it,
	// falling back to the Time-of-Use path when it does not - a Deye firmware update
	// has removed the feature from a user's inverter before and a later one restored
	// it, so it is detected, never assumed. "off" forces the ToU path. Solarman-V5
	// (Deye) only. Read by the Node-RED control adapter as conn.remote_mode.
	RemoteMode string `json:"remote_mode,omitempty"`

	// RemoteWatchdogS is the dead-man's timeout (seconds) written to register 1101
	// while remote mode drives the battery: if VoltPilot goes silent for this long
	// the inverter LEAVES remote mode by itself and reverts to its own behaviour with
	// nothing changed. 0/absent = 60 s (the documented recommendation, ~6 setpoint
	// ticks of slack); the protocol allows 10..18000. It can never be disabled from
	// config - the whole safety argument of this path is that the timer exists.
	RemoteWatchdogS int `json:"remote_watchdog_s,omitempty"`

	// RemoteBatteryStrategy selects the battery-side strategy (register 1105) the Deye
	// REMOTE-MODE control path arms: 0/absent = the DEFAULT "Power only" (2) - the signed
	// setpoint (1109) is the only instruction, NO on-device SoC target in 1108; 5 =
	// "Power + SOC" (opt-in), which additionally writes an on-device SoC belt in 1108.
	// The default flipped to Power because on the live SUN-30K-SG01HP3-EU the 1108 SoC
	// value was driven toward as a TARGET (a ~8x over-delivery on a commanded -1 kW), not
	// as a floor - so strategy 5 + 1108 is a re-testable variant, not the default, and
	// guards.Clamp remains the SoC authority either way (it clamps a charge to 0 at/above
	// SocMax and a discharge to 0 at/below SocMin, every tick). Solarman-V5 (Deye) only.
	// Read by the Node-RED control adapter as conn.remote_battery_strategy (see
	// inverter-control-routing.js resolveDeyeRemoteStrategy).
	RemoteBatteryStrategy int `json:"remote_battery_strategy,omitempty"`

	// InvertBattSign flips the battery-power READ sign so the decoded
	// `battery_power_kw` honors the documented convention (+ charge / - discharge),
	// which the cloud's balance-derived battery_kw and the First-Light verdict both
	// assume. Like InvertGridSign it is a READ-path sign and, per DEYE.md, the raw
	// Deye battery register (0x024E) sign is FIRMWARE-DEPENDENT (the captain's live
	// SUN-30K-SG01HP3-EU HV firmware reports charge as NEGATIVE) - so it is an
	// operator-set escape hatch, NOT a silent universal flip. It is the read-side
	// twin of InvertControlSign (which is the write side). The Node-RED Deye reader
	// already forwards conn.invert_batt_sign into deye/deye-decode.js; this field is
	// what carries it through the self-wiring path (BusPayload below). Solarman-V5
	// (Deye) only - the other transports have no hybrid battery register here.
	InvertBattSign bool `json:"invert_batt_sign,omitempty"`

	// AllowMissingSoc is the NARROW operator opt-in for a battery whose BMS is not
	// coupled to the inverter: the SoC register then reads a permanent, perfectly
	// stable 0 while voltage/current/power are all readable, and the decoder's
	// documented drop-don't-fabricate gate (deye/deye-decode.js socPlausible)
	// discards EVERY sample - so such a plant delivers nothing at all and cannot
	// even be added (live case Muehlfeldweg 2, 21.08.2026).
	//
	// With the opt-in the decoder keeps the reading WITHOUT its soc_pct - never a
	// fabricated 0, so no SoC sample is ever published and the July-2026
	// axis-spike symptom stays structurally impossible - and ONLY for the exact-0
	// value on a demonstrably ALIVE register block. The logger's all-zero empty
	// answer and an out-of-range value still drop the whole read, opt-in or not.
	//
	// It is set by the PORTAL wizard's "Trotzdem fortfahren (nur Lesen)" and
	// travels in the component's connection; there is deliberately no :8484 form
	// field for it (an operator hatch that reads like a normal setting invites
	// switching it on where it does not belong). Solarman-V5 (Deye) only - the
	// other decoders already omit an implausible SoC instead of dropping the read.
	//
	// A plant carrying it is NOT controllable: without a SoC the guards.Clamp SoC
	// window would be blind, so the platform refuses to arm control for it.
	AllowMissingSoc bool `json:"allow_missing_soc,omitempty"`

	// SocFromVoltage lets a plant that carries AllowMissingSoc show an ESTIMATED
	// state of charge instead of none at all: the operator states the pack's two
	// ends (from its datasheet) and the decoder interpolates the MEASURED
	// terminal voltage between them (deye/deye-decode.js estimateSocFromVoltage).
	//
	// It is a companion of AllowMissingSoc, never a replacement: it applies ONLY
	// to the "the BMS reports nothing" case, never rescues the logger's empty
	// answer or a broken frame, and never overwrites a real BMS value.
	//
	// ⚠ It is an ESTIMATE, and on LiFePO4 a coarse one (the cell curve is nearly
	// flat between ~20 % and ~90 %, and load shifts the terminal voltage further),
	// so it stays a DISPLAY value: the connection test keeps reporting the missing
	// channel, so the plant keeps its cloud-side reading_override stamp and stays
	// refused for battery control - guards.Clamp is never armed on a guess.
	//
	// Like AllowMissingSoc there is deliberately NO :8484 form field for it (an
	// operator hatch that looks like a normal setting invites switching it on
	// where it does not belong); it is a portal-only setting. Solarman-V5 (Deye)
	// only - the other decoders omit an implausible SoC instead of dropping the
	// read, so there is nothing to rescue.
	SocFromVoltage *SocFromVoltage `json:"soc_from_voltage,omitempty"`

	// modbus_tcp
	UnitID  int    `json:"unit_id,omitempty"`
	Profile string `json:"profile,omitempty"`

	// shelly_http: the switch/relay output on multi-channel devices (0 = the
	// first). Generation + metering are DETECTED per device (internal/shelly),
	// never configured.
	Channel int `json:"channel,omitempty"`
	// Channels is the OUTPUT SET of one shelly_http device over several
	// outputs (a heating rod with one element per phase - shelly.Config.Channels;
	// docs/contracts/v2/heizstab-shelly.md). Absent = the single output above.
	Channels ChannelSet `json:"channels,omitempty"`

	// kaco_serial: the RS485 bus address (1-32) of the Powador device behind
	// the RS485-to-Ethernet converter - NOT a Modbus unit id (this platform
	// has no Modbus). Per KACO's own operating manual (31001135-06), 0 is
	// NEVER a valid address - unlike UnitID there is no "0 means absent"
	// sentinel here; an absent/zero value falls back to defaultKacoSerialAddress.
	Address int `json:"address,omitempty"`

	// ebyte_modbus_tcp: the MAC the device answered with at setup
	// ("00:54:2c:84:9b:90"). With DHCP an address proves no device identity;
	// the core refuses to read or switch when another MAC answers. Empty =
	// pinned by the box on first contact (internal/ebyte store). Carried
	// through generically to the device search's Wiederfinden (S6,
	// geraetesuche/suche/wiederfinden.go): whichever communication a MAC ends
	// up pinned for, the search uses it the same way to look for a moved
	// device, never only this one.
	MAC string `json:"mac,omitempty"`

	// fronius_solar_api (InvertGridSign above is shared as the sign escape hatch)
	InsecureTLS bool `json:"insecure_tls,omitempty"`

	// fronius_sunspec (SunSpec-live over Modbus; reuses UnitID + InvertGridSign).
	// ModelType is an optional hint ("auto"|"float"|"int_sf"); the walker
	// auto-detects, so "auto" is the default.
	ModelType string `json:"model_type,omitempty"`

	// CurtailWriteFc pins the Modbus WRITE function code the Fronius CURTAILMENT
	// adapter uses for the Model-123 limit block. 0/absent = auto = FC16
	// (0x10, write-multiple), the only form Fronius documents for these five
	// registers and the one Victron's production Fronius limiter uses; 6 flips
	// back to the legacy per-register FC6 writes, which were measured at
	// Pilsting (09.08.2026) to be ACCEPTED and then ignored by the Datamanager.
	// The sibling of ControlWriteFc above, for the OTHER control path.
	// Node-RED reads conn.curtail_write_fc (sunspec/model-discovery.js
	// resolveCurtailWriteFc).
	CurtailWriteFc int `json:"curtail_write_fc,omitempty"`

	// Transport ist der EXPERTEN-AUSWEG: der Verbindungsweg, den der Kunde
	// ABWEICHEND vom Vorgabeweg seines Modells waehlt (Captain-Entscheid 3 des
	// Anlegen-Reworks: „Transport automatisch je Modell + Experten-Override").
	//
	// ⚠ Er ist ein reines ANFRAGE-Feld: `Normalize` loest ihn zu
	// `Selection.Communication` auf und LOESCHT ihn danach (die `Channel`-Regel an
	// derselben Stelle). Er wird nie persistiert, nie veroeffentlicht und steht in
	// keinem `BusPayload` - der Verbindungsweg IST `communication`, und zwei
	// Wahrheiten ueber dieselbe Angabe waeren eine zu viel. Beim Wiederanzeigen
	// leitet die Oberflaeche ihn aus `Selection.Communication` ab.
	Transport string `json:"transport,omitempty"`

	// kostal_modbus (reuses IP/Port/UnitID/InvertGridSign/InvertBattSign).
	// ByteOrder is the float word order of the PLENTICORE's two-word registers
	// (device register 5): "auto" (default - read live from the device each
	// cycle), or an explicit "little" (CDAB, the factory default) / "big"
	// (ABCD) override for when the auto-detect cannot be read.
	ByteOrder string `json:"byte_order,omitempty"`

	// kostal_piko_rtu: the PIKO's OWN LAN IP (dxs.json, port 80), OPTIONAL and
	// used ONLY by "Verbindung testen" for its built-in cross-check against the
	// Web-API Vorgabeweg - never by the regular poll, which reads the RS485
	// gateway named by IP/Port above. Empty = no cross-check (still a valid,
	// honestly-labelled test). See CommKostalPikoRtu.
	CrossCheckIP string `json:"cross_check_ip,omitempty"`
}

// SelectionRequest is what the web form POSTs: the client picks brand + the
// concrete model and fills the connection params. Communication, register-map
// family and label are DERIVED from the catalog server-side, so a client can
// never send an inconsistent transport or read a model with the wrong map.
//
// `Model` is the primary selector. `Family` is accepted as a backward-compatible
// fallback (a register-map family given directly, e.g. by an older client or an
// integration) when Model is empty.
type SelectionRequest struct {
	Brand      string     `json:"brand"`
	Model      string     `json:"model"`
	Family     string     `json:"family,omitempty"`
	Connection Connection `json:"connection"`
}

// Selection is the validated, normalized choice. `Family` stays the internal
// register-map key the Node-RED adapter self-wires from (unchanged contract);
// `Model` is the concrete product the customer picked (empty for a legacy
// family-only request).
type Selection struct {
	Brand         string     `json:"brand"`
	Label         string     `json:"label"`
	Model         string     `json:"model,omitempty"`
	Family        string     `json:"family"`
	Communication string     `json:"communication"`
	Connection    Connection `json:"connection"`
	UpdatedAt     time.Time  `json:"updated_at"`
	// ControlTier is the brand's battery-control primitive (see ControlTier*),
	// carried through so the Node-RED control adapter can dispatch on it. Purely a
	// dispatch/documentation fact - it never authorises a write on its own.
	ControlTier int `json:"control_tier"`
	// RatedKw is the selected model's catalog nameplate AC power in kW (0 =
	// unknown, e.g. the generic entries). Published so Layer 1 can turn a kW
	// setpoint into a rated-relative register value (Deye remote mode 1109 is
	// 0.1 % of rated; the string/micro active-power limit is a percentage).
	RatedKw float64 `json:"rated_kw,omitempty"`
}

// Normalize validates a request against the catalog and returns the normalized
// Selection (communication + label derived, defaults filled). A validation
// failure is a *ValidationError with a German customer-facing message.
func (c Catalog) Normalize(req SelectionRequest, now time.Time) (Selection, error) {
	b, ok := c.brand(strings.TrimSpace(req.Brand))
	if !ok {
		return Selection{}, invalid("Unbekannte Marke.")
	}

	// Resolve the concrete model -> its TRANSPORT + register-map family + label.
	// Model is the primary selector; a bare Family is accepted for backward
	// compatibility.
	//
	// ⚠ Die Familie folgt bei mehreren Wegen dem WEG, nicht dem Produkt: ein
	// Modell ohne eigenes `Family` erbt das Decode-Profil seines Transports
	// (Fronius/generisch), ein Modell MIT `Family` behaelt seine Registerkarte
	// (Deye/KOSTAL - dort ist sie eine Produkt-Eigenschaft).
	var modelID, registerFamily, typeLabel string
	var ratedKw float64
	controlTier := b.ControlTier
	transport := Transport{}
	wantTransport := strings.TrimSpace(req.Connection.Transport)
	if m := strings.TrimSpace(req.Model); m != "" {
		mod, ok := b.model(m)
		if !ok {
			return Selection{}, invalid("Bitte wählen Sie ein gültiges Modell für %s.", b.Label)
		}
		t, err := b.resolveTransport(mod, wantTransport)
		if err != nil {
			return Selection{}, err
		}
		transport = t
		modelID = mod.ID
		registerFamily = familyFor(mod, t)
		typeLabel = mod.Label
		ratedKw = mod.RatedKw
		controlTier = b.ControlTierOf(mod)
	} else if fID := strings.TrimSpace(req.Family); fID != "" {
		fam, ok := b.family(fID)
		if !ok {
			return Selection{}, invalid("Bitte wählen Sie einen gültigen Typ für %s.", b.Label)
		}
		registerFamily = fam.ID
		typeLabel = fam.Label
		// Eine reine Familien-Anfrage (aelterer Client / Integration) waehlt den
		// Weg, dessen Decode-Profil sie nennt - sonst den Vorgabeweg der Marke.
		transport = b.Transports[0]
		for _, t := range b.Transports {
			if t.Family == fam.ID {
				transport = t
				break
			}
		}
	} else {
		return Selection{}, invalid("Bitte wählen Sie ein Modell für %s.", b.Label)
	}
	if registerFamily == "" {
		return Selection{}, invalid("Für %s ist kein Registerprofil hinterlegt.", b.Label)
	}
	if transport.ReadOnly {
		controlTier = ControlTierReadOnly
	}

	conn := req.Connection
	conn.IP = strings.TrimSpace(conn.IP)
	if conn.IP == "" {
		return Selection{}, invalid("Bitte geben Sie die IP-Adresse an.")
	}
	if strings.ContainsAny(conn.IP, " \t") {
		return Selection{}, invalid("Die IP-Adresse darf keine Leerzeichen enthalten.")
	}
	if conn.Port != 0 && (conn.Port < 1 || conn.Port > 65535) {
		return Selection{}, invalid("Der Port muss zwischen 1 und 65535 liegen.")
	}

	sel := Selection{
		Brand:         b.ID,
		Label:         b.Label + " · " + typeLabel,
		Model:         modelID,
		Family:        registerFamily,
		Communication: transport.Communication,
		UpdatedAt:     now.UTC(),
		ControlTier:   controlTier,
		RatedKw:       ratedKw,
	}

	// Der gewaehlte Weg IST `sel.Communication` - das Anfrage-Feld hat seine
	// Aufgabe erfuellt und wird hier geloescht (siehe Connection.Transport).
	conn.Transport = ""

	// The Shelly switch channel belongs to shelly_http only (cleared here
	// once instead of per-case; the shelly case validates it below).
	if transport.Communication != CommShellyHTTP {
		conn.Channel = 0
		conn.Channels = ""
	}
	// The pinned MAC is only ever meaningful on a network device with an
	// address that can move under it (validated per communication below);
	// everywhere else it is cleared here once, the Channel pattern above.
	if !KeepsMAC(transport.Communication) {
		conn.MAC = ""
	}

	// The Deye SoC-gate opt-in belongs to the Solarman read path and nowhere else:
	// only deye-decode drops a WHOLE reading over an implausible SoC, every other
	// decoder simply omits the channel. Cleared here once (the Channel pattern
	// above) so a transport added later cannot silently inherit it.
	if transport.Communication != CommSolarmanV5 && transport.Communication != CommDeyeModbusTCP {
		conn.AllowMissingSoc = false
		conn.SocFromVoltage = nil
	}
	// The estimate is only meaningful together with the opt-in it complements:
	// without AllowMissingSoc the decoder drops the whole read anyway, so bounds
	// on their own would be a setting that looks active and changes nothing.
	// Kept (not refused) so the two can be sent in any order by any caller.
	if err := conn.SocFromVoltage.validate(); err != nil {
		return Selection{}, invalid("%s", err.Error())
	}

	switch transport.Communication {
	case CommSolarmanV5, CommDeyeModbusTCP:
		if transport.Communication == CommDeyeModbusTCP {
			// The stick's Modbus TCP: no logger serial, the unit is the inverter's
			// address. mb_slave_id mirrors it - the Deye control reads that key.
			conn.Serial = ""
			if conn.Port == 0 {
				conn.Port = defaultDeyeModbusPort
			}
			if conn.UnitID == 0 {
				conn.UnitID = defaultDeyeModbusUnitID
			}
			if conn.UnitID < 1 || conn.UnitID > 247 {
				return Selection{}, invalid("Die Geräteadresse muss zwischen 1 und 247 liegen.")
			}
			conn.MbSlaveID = conn.UnitID
		} else {
			conn.Serial = strings.TrimSpace(conn.Serial)
			if conn.Serial == "" {
				return Selection{}, invalid("Für Deye ist die Datenlogger-Seriennummer erforderlich.")
			}
			if conn.Port == 0 {
				conn.Port = defaultSolarmanPort
			}
			if conn.MbSlaveID == 0 {
				conn.MbSlaveID = 1
			}
			if conn.MbSlaveID < 1 || conn.MbSlaveID > 247 {
				return Selection{}, invalid("Die Modbus-Slave-ID muss zwischen 1 und 247 liegen.")
			}
		}
		// 0 = auto-detect the LV/HV scale from the device register 0x0000 (the
		// default); 1 or 10 is a manual override. See deye/deye-decode.js.
		if conn.PowerScale != 0 && conn.PowerScale != 1 && conn.PowerScale != 10 {
			return Selection{}, invalid("Die Leistungsskalierung muss automatisch (0), 1 oder 10 sein.")
		}
		// 0 = auto (-> FC16, the default), 16 = FC16, 6 = FC6. See the ControlWriteFc
		// doc: Deye firmwares commonly ignore an FC6 write, so FC16 is the default and
		// FC6 is the flip-back escape hatch. The Node-RED control adapter reads it.
		if conn.ControlWriteFc != 0 && conn.ControlWriteFc != 6 && conn.ControlWriteFc != 16 {
			return Selection{}, invalid("Der Schreib-Funktionscode muss automatisch (0), 16 oder 6 sein.")
		}
		// Remote mode (registers 1100-1121): "auto" (the default) probes the device,
		// "off" forces the Time-of-Use path. See Connection.RemoteMode.
		switch strings.TrimSpace(conn.RemoteMode) {
		case "", "auto":
			conn.RemoteMode = "auto"
		case "off":
			// explicit opt-out, keep as-is
		default:
			return Selection{}, invalid("Die Fernsteuerung muss automatisch oder aus sein.")
		}
		// 0 = the documented 60 s default; anything else must be inside the protocol's
		// [10, 18000] s range. It can never be turned off from config.
		if conn.RemoteWatchdogS != 0 && (conn.RemoteWatchdogS < 10 || conn.RemoteWatchdogS > 18000) {
			return Selection{}, invalid("Der Totmannschalter der Fernsteuerung muss zwischen 10 und 18000 Sekunden liegen.")
		}
		// 0 = the default "Power only" battery-side strategy (register 1105 <- 2), no
		// on-device SoC target; 5 = the opt-in "Power + SOC" strategy that also writes an
		// on-device SoC belt in 1108. See Connection.RemoteBatteryStrategy. The Node-RED
		// control adapter reads it (0/anything but 5 -> Power).
		if conn.RemoteBatteryStrategy != 0 && conn.RemoteBatteryStrategy != 5 {
			return Selection{}, invalid("Die Batterie-Strategie der Fernsteuerung muss „Nur Leistung\" (0) oder „Leistung + SoC-Grenze\" (5) sein.")
		}
		// fields of the other transports are not part of this one.
		if transport.Communication == CommSolarmanV5 {
			conn.UnitID = 0
		}
		conn.Profile, conn.InsecureTLS, conn.ModelType = "", false, ""
		conn.CurtailWriteFc = 0 // the Fronius curtailment write-FC is not part of this transport
		conn.ByteOrder = ""
	case CommModbusTCP:
		if conn.Port == 0 {
			conn.Port = defaultModbusPort
		}
		if conn.UnitID == 0 {
			conn.UnitID = 1
		}
		if conn.UnitID < 1 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Unit-ID muss zwischen 1 und 247 liegen.")
		}
		conn.Profile = registerFamily // the register-map family IS the Modbus/SunSpec profile
		// fields of the other transports are not part of this one.
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale, conn.InsecureTLS, conn.ModelType = "", 0, false, 0, false, ""
		conn.InvertBattSign = false // the Deye read-side battery sign is not part of this transport
		conn.ControlWriteFc = 0     // the Deye control write-FC is not part of this transport
		conn.CurtailWriteFc = 0     // the Fronius curtailment write-FC is not part of this transport
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommFroniusSolarAPI:
		// The Solar API (HTTP/JSON) needs only host + port; no serial, unit id or
		// auth. `insecure_tls` and `invert_grid_sign` (shared) are the only extras.
		if conn.Port == 0 {
			conn.Port = defaultFroniusPort
		}
		// fields of the other transports are not part of this one (Fronius Solar API
		// is read-only, so the control sign is meaningless here).
		conn.Serial, conn.MbSlaveID, conn.PowerScale, conn.ModelType = "", 0, 0, ""
		conn.UnitID, conn.Profile, conn.InvertControlSign, conn.InvertBattSign = 0, "", false, false
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0 // the Fronius curtailment write-FC is not part of this transport
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommFroniusSunSpec, CommSunSpecTCP:
		// Real SunSpec over Modbus TCP: host + unit id + an optional model-type
		// hint + the grid-sign escape hatch. The register-map profile is the single
		// sunspec_live family (discovery is dynamic). model_type "auto" (default)
		// lets the walker classify float vs int+SF.
		if conn.Port == 0 {
			conn.Port = transport.numberDefault("port", defaultSunSpecTCPPort)
		}
		if conn.UnitID == 0 {
			conn.UnitID = transport.numberDefault("unit_id", 1)
		}
		if conn.UnitID < 1 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Unit-ID muss zwischen 1 und 247 liegen.")
		}
		switch conn.ModelType {
		case "", "auto":
			conn.ModelType = "auto"
		case "float", "int_sf":
			// explicit override, keep as-is
		default:
			return Selection{}, invalid("Der SunSpec-Modelltyp muss automatisch, float oder int_sf sein.")
		}
		// 0 = auto (-> FC16, the default), 16 = FC16, 6 = FC6. See CurtailWriteFc.
		if conn.CurtailWriteFc != 0 && conn.CurtailWriteFc != 6 && conn.CurtailWriteFc != 16 {
			return Selection{}, invalid("Der Schreib-Funktionscode der Abregelung muss automatisch, FC16 oder FC6 sein.")
		}
		conn.Profile = registerFamily // sunspec_live
		// fields of the other transports are not part of this one.
		conn.Serial, conn.MbSlaveID, conn.PowerScale, conn.InsecureTLS = "", 0, 0, false
		conn.InvertBattSign = false // the Deye read-side battery sign is not part of this transport
		conn.ControlWriteFc = 0     // the Deye control write-FC is not part of this transport
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommKostalModbus:
		// KOSTAL PLENTICORE vendor Modbus server: port 1502 / Unit-ID 71 factory
		// defaults (both device-changeable), float byte order "auto" = read live
		// from device register 5 each cycle ("little" CDAB is the factory
		// setting; an explicit value overrides for an unreadable register 5).
		if conn.Port == 0 {
			conn.Port = defaultKostalPort
		}
		if conn.UnitID == 0 {
			conn.UnitID = defaultKostalUnitID
		}
		if conn.UnitID < 1 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Unit-ID muss zwischen 1 und 247 liegen.")
		}
		switch conn.ByteOrder {
		case "", "auto":
			conn.ByteOrder = "auto"
		case "little", "big":
			// explicit override, keep as-is
		default:
			return Selection{}, invalid("Die Byte-Reihenfolge muss automatisch, little oder big sein.")
		}
		conn.Profile = registerFamily // kostal_plenticore
		// fields of the other transports are not part of this one. InvertControlSign
		// is kept: it is the shared WRITE-path sign the future Tier-2 control
		// adapter reads (the modbus_tcp precedent).
		conn.Serial, conn.MbSlaveID, conn.PowerScale, conn.InsecureTLS, conn.ModelType = "", 0, 0, false, ""
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0 // the Fronius curtailment write-FC is not part of this transport
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
	case CommKacoHTTP:
		// KACO/AISWEI communication unit, local HTTP-JSON on 8484. Host + port,
		// the OPTIONAL inverter serial (the connection test fills it from
		// `getdev.cgi?device=2` - it is never typed) and the two sign hatches;
		// insecure_tls covers the newer dongles that redirect to HTTPS.
		if conn.Port == 0 {
			conn.Port = defaultKacoHTTPPort
		}
		conn.Serial = strings.TrimSpace(conn.Serial)
		conn.Profile = registerFamily // kaco_http | kaco_http_hybrid
		// fields of the other transports are not part of this one.
		conn.MbSlaveID, conn.PowerScale, conn.ModelType = 0, 0, ""
		conn.UnitID = 0
		conn.InvertControlSign = false
		conn.ControlWriteFc, conn.CurtailWriteFc = 0, 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommKacoModbus:
		// KACO hybrid NH3 over its OWN Ethernet port with the AISWEI-native
		// register map (TCP 502, unit 1 per evcc). Host + unit id + both sign
		// hatches; no serial, no model type (the map is fixed, not discovered).
		if conn.Port == 0 {
			conn.Port = defaultKacoNH3Port
		}
		if conn.UnitID == 0 {
			conn.UnitID = defaultKacoNH3UnitID
		}
		if conn.UnitID < 1 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Unit-ID muss zwischen 1 und 247 liegen.")
		}
		conn.Profile = registerFamily // kaco_nh3
		conn.Serial, conn.MbSlaveID, conn.PowerScale, conn.InsecureTLS, conn.ModelType = "", 0, 0, false, ""
		conn.InvertControlSign = false
		conn.ControlWriteFc, conn.CurtailWriteFc = 0, 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommHuaweiModbus:
		// Huawei SUN2000 (+ LUNA2000) ueber den eigenen Modbus-TCP-Server
		// (TCP 502). Unit-ID 0 ist bei Huawei eine GUELTIGE Adresse (direkte
		// WLAN-/LAN-Verbindung, Werkswert) - hinter einem Smart Dongle meist 1;
		// deshalb kein "0 = Vorgabe"-Rueckfall wie bei KACO NH3. Beide
		// Vorzeichen-Klappen bleiben (Netz: Huawei meldet + = Einspeisung,
		// Batterie: + = Laden), alles andere gehoert nicht zu diesem Weg.
		if conn.Port == 0 {
			conn.Port = defaultHuaweiPort
		}
		if conn.UnitID < 0 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Unit-ID muss zwischen 0 und 247 liegen.")
		}
		conn.Profile = registerFamily // huawei_sun2000_luna
		conn.Serial, conn.MbSlaveID, conn.PowerScale, conn.InsecureTLS, conn.ModelType = "", 0, 0, false, ""
		conn.InvertControlSign = false
		conn.ControlWriteFc, conn.CurtailWriteFc = 0, 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
		mac, err := normalizeOptionalMAC(conn.MAC)
		if err != nil {
			return Selection{}, err
		}
		conn.MAC = mac
	case CommKacoSerial:
		// Powador-Altgeraete ueber den RS485-zu-Ethernet-Wandler: host + port
		// DES WANDLERS + die RS485-Busadresse des Wechselrichters (1-32,
		// KEINE Modbus-Unit-ID, dieses Protokoll kennt kein Modbus). Nur
		// lesen - es gibt keinen Steuerweg, also auch keinen Sollwert-/
		// Sollwert-Vorzeichen-Hatch.
		if conn.Port == 0 {
			conn.Port = defaultKacoSerialPort
		}
		if conn.Address == 0 {
			conn.Address = defaultKacoSerialAddress
		}
		if conn.Address < 1 || conn.Address > 32 {
			return Selection{}, invalid("Die RS485-Adresse muss zwischen 1 und 32 liegen.")
		}
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale = "", 0, false, 0
		conn.UnitID, conn.Profile, conn.InsecureTLS, conn.ModelType = 0, "", false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
		conn.Channel = 0
		mac, err := normalizeOptionalMAC(conn.MAC)
		if err != nil {
			return Selection{}, err
		}
		conn.MAC = mac
	case CommKostalDxs:
		// KOSTAL PIKO Web-API: host + port only, no auth, no unit id, no sign
		// hatch (a string device's AC output is unsigned generation). Same
		// shape as CommFroniusSolarAPI/CommKacoHTTP.
		if conn.Port == 0 {
			conn.Port = defaultKostalDxsPort
		}
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale = "", 0, false, 0
		conn.UnitID, conn.Profile, conn.InsecureTLS, conn.ModelType = 0, "", false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc, conn.CurtailWriteFc = 0, 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
		conn.Channel, conn.Channels, conn.MAC = 0, "", ""
		conn.Address = 0
		conn.CrossCheckIP = "" // the cross-check address belongs to kostal_piko_rtu only
	case CommKostalPikoRtu:
		// KOSTAL PIKO Modbus RTU over a transparent RS485-to-Ethernet gateway:
		// host + port OF THE GATEWAY, the Modbus device address (UnitID, set at
		// the inverter) and the optional cross-check IP (the inverter's OWN
		// network address, used only by "Verbindung testen" - see
		// Connection.CrossCheckIP).
		if conn.Port == 0 {
			conn.Port = defaultKostalRtuPort
		}
		if conn.UnitID == 0 {
			conn.UnitID = defaultKostalRtuUnitID
		}
		if conn.UnitID < 1 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Geräteadresse muss zwischen 1 und 247 liegen.")
		}
		conn.CrossCheckIP = strings.TrimSpace(conn.CrossCheckIP)
		if strings.ContainsAny(conn.CrossCheckIP, " \t") {
			return Selection{}, invalid("Die IP-Adresse für die Gegenprobe darf keine Leerzeichen enthalten.")
		}
		conn.Profile = registerFamily // kostal_piko_rtu
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale = "", 0, false, 0
		conn.InsecureTLS, conn.ModelType = false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc, conn.CurtailWriteFc = 0, 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
		conn.Channel, conn.Channels, conn.MAC = 0, "", ""
		conn.Address = 0
	case CommGoeHTTP:
		// go-e HTTP API v2: host + port only. No serial, unit id, auth or sign
		// escape hatch (charging power is unsigned load).
		if conn.Port == 0 {
			conn.Port = defaultGoePort
		}
		// fields of the other transports are not part of this one (go-e is a read-only
		// consumer source, no control sign).
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale = "", 0, false, 0
		conn.UnitID, conn.Profile, conn.InsecureTLS, conn.ModelType = 0, "", false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0 // the Fronius curtailment write-FC is not part of this transport
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommShellyHTTP:
		// Shelly local HTTP: host + port + switch channel. Generation dialect
		// and metering are DETECTED by the core (internal/shelly), never
		// configured; no serial/unit id/sign hatch.
		if conn.Port == 0 {
			conn.Port = defaultShellyPort
		}
		if conn.Channel < 0 || conn.Channel > 3 {
			return Selection{}, invalid("Der Schaltkanal muss zwischen 0 und 3 liegen.")
		}
		if conn.Channels != "" {
			// One device over several outputs: the set replaces the single
			// channel (shelly.ChannelsError has the same three rules).
			if msg := conn.Channels.Problem(); msg != "" {
				return Selection{}, invalid("%s", msg)
			}
			conn.Channel = 0
		}
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale = "", 0, false, 0
		conn.UnitID, conn.Profile, conn.InsecureTLS, conn.ModelType = 0, "", false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	case CommShellyEMHTTP:
		// Shelly meter over local HTTP: host + port + the sign hatch. One
		// three-phase measurement - no channel, serial, unit id or control.
		if conn.Port == 0 {
			conn.Port = defaultShellyPort
		}
		conn.Channel, conn.Channels = 0, ""
		conn.Serial, conn.MbSlaveID, conn.PowerScale = "", 0, 0
		conn.UnitID, conn.Profile, conn.InsecureTLS, conn.ModelType = 0, "", false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
		conn.MAC = ""
	case CommSmaEmeter:
		// Listened to, never asked: the serial number is the identity.
		conn.Serial = strings.TrimSpace(conn.Serial)
		if n, err := strconv.ParseUint(conn.Serial, 10, 32); err != nil || n == 0 {
			return Selection{}, invalid("Bitte geben Sie die Seriennummer des Zählers an.")
		}
		conn = Connection{IP: conn.IP, Port: smaemeter.Port, Serial: conn.Serial, InvertGridSign: conn.InvertGridSign}
	case CommEbyteModbusTCP:
		// Ebyte M31 Modbus TCP: host + port + unit id (+ the pinned MAC). The
		// module stack is DISCOVERED by the core (internal/ebyte), never
		// configured; no serial/profile/sign hatch.
		if conn.Port == 0 {
			conn.Port = defaultEbytePort
		}
		if conn.UnitID == 0 {
			conn.UnitID = defaultEbyteUnitID
		}
		if conn.UnitID < 1 || conn.UnitID > 247 {
			return Selection{}, invalid("Die Modbus-Adresse muss zwischen 1 und 247 liegen.")
		}
		mac, err := normalizeOptionalMAC(conn.MAC)
		if err != nil {
			return Selection{}, err
		}
		conn.MAC = mac
		conn.Serial, conn.MbSlaveID, conn.InvertGridSign, conn.PowerScale = "", 0, false, 0
		conn.Profile, conn.InsecureTLS, conn.ModelType = "", false, ""
		conn.InvertControlSign, conn.InvertBattSign = false, false
		conn.ControlWriteFc = 0
		conn.CurtailWriteFc = 0
		conn.RemoteMode, conn.RemoteWatchdogS, conn.RemoteBatteryStrategy = "", 0, 0
		conn.ByteOrder = ""
	default:
		return Selection{}, invalid("Unbekannte Kommunikationsmethode.")
	}

	sel.Connection = conn
	return sel, nil
}

// Backfill re-derives the CATALOG-owned metadata of a PERSISTED selection - the
// model's nameplate (RatedKw) and the brand's control primitive (ControlTier) -
// WITHOUT touching any operator-owned setting (the connection fields ip/port/
// serial/slave/invert_*/power_scale/control_write_fc, the label, family, model id,
// communication or updated_at all survive byte-identical). It re-derives strictly
// from the catalog by brand+model.
//
// Why it exists: a selection persisted before those fields were added (RatedKw
// #248, ControlTier #238) reloads with them at 0, and the retained
// edge/inverter/config the agent re-publishes on boot then carries rated_kw:0 /
// control_tier:0. The Deye REMOTE-MODE setpoint is 0.1 % of the nameplate, so an
// unknown rating makes the control adapter refuse every tick (deyeRemoteControl's
// `if (!(ratedKw > 0))` guard) - the exact live-pilot symptom. Backfilling on load
// fixes every existing field device with no operator "re-save the inverter" step.
//
// changed=true when a field was actually filled or corrected (so the caller can
// re-persist + log once). resolved=false when brand+model no longer resolve in the
// catalog - the selection is then returned BYTE-IDENTICAL (a renamed/removed model
// must never have its metadata silently cleared; the caller logs instead).
func (c Catalog) Backfill(sel Selection) (out Selection, changed bool, resolved bool) {
	b, ok := c.brand(strings.TrimSpace(sel.Brand))
	if !ok {
		return sel, false, false
	}
	// RatedKw AND ControlTier (since a model may override it, see
	// Model.ControlTierOverride) come from the concrete MODEL. A legacy
	// family-only selection (no model) has no rating to derive and inherits
	// the brand's tier as before - that is correct, not a failure, so it
	// still resolves.
	var mod Model
	hasModel := false
	if mID := strings.TrimSpace(sel.Model); mID != "" {
		m, mok := b.model(mID)
		if !mok {
			// Brand known but the model was renamed/removed: leave EVERYTHING
			// untouched (the "brand+model no longer resolve" case).
			return sel, false, false
		}
		mod, hasModel = m, true
	}
	out = sel
	wantTier := b.ControlTier
	if hasModel {
		wantTier = b.ControlTierOf(mod)
	}
	if t, ok := b.transport(sel.Communication); ok && t.ReadOnly {
		wantTier = ControlTierReadOnly
	}
	if out.ControlTier != wantTier {
		out.ControlTier = wantTier
		changed = true
	}
	if hasModel && out.RatedKw != mod.RatedKw {
		out.RatedKw = mod.RatedKw
		changed = true
	}
	return out, changed, true
}

// BusPayload builds the retained edge/inverter/config message: a clean object
// carrying only the connection fields the chosen communication actually uses,
// so Node-RED sees a predictable shape per transport.
func (s Selection) BusPayload() []byte {
	conn := map[string]any{
		"ip":   s.Connection.IP,
		"port": s.Connection.Port,
	}
	switch s.Communication {
	case CommSolarmanV5, CommDeyeModbusTCP:
		if s.Communication == CommDeyeModbusTCP {
			// No logger serial; the unit rides as unit_id and as mb_slave_id (the
			// key the Deye read and control paths take).
			conn["unit_id"] = s.Connection.UnitID
		} else {
			conn["serial"] = s.Connection.Serial
		}
		conn["mb_slave_id"] = s.Connection.MbSlaveID
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		// invert_batt_sign is the READ-path battery sign (firmware-dependent per
		// DEYE.md): with it the decoded battery_power_kw honors the documented
		// + charge / - discharge convention the balance-derived battery_kw and the
		// First-Light verdict assume. The Deye reader already forwards it into
		// deye/deye-decode.js; publishing it here is what lets the SELF-WIRING path
		// carry it (without this the field was unreachable and every self-wired Deye
		// used the raw register sign, inverted on the captain's HV firmware). Absent
		// = false.
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
		// allow_missing_soc is the narrow "the BMS reports no SoC" opt-in. It must
		// reach the DECODER (that is where the plausibility gate lives), so it rides
		// the retained config into the self-wiring reader exactly like
		// invert_batt_sign. Absent = false = the unchanged drop rule.
		conn["allow_missing_soc"] = s.Connection.AllowMissingSoc
		// The pack's two ends for the voltage-based SoC estimate. It must reach
		// the DECODER (that is where the SoC gate lives), so it rides the retained
		// config exactly like allow_missing_soc. Absent = no estimate.
		if s.Connection.SocFromVoltage != nil {
			conn["soc_from_voltage"] = map[string]any{
				"v_empty": s.Connection.SocFromVoltage.VEmpty,
				"v_full":  s.Connection.SocFromVoltage.VFull,
			}
		}
		conn["power_scale"] = s.Connection.PowerScale
		// invert_control_sign is the WRITE-path sign the calibration step proves; the
		// Deye control adapter reads it. Absent = false (no inversion).
		conn["invert_control_sign"] = s.Connection.InvertControlSign
		// control_write_fc is the Modbus WRITE function code the Deye control adapter
		// uses (0/absent -> FC16, the firmware-robust default; 6 flips back to FC6).
		// Publishing it here is what lets the SELF-WIRING path carry it (like
		// invert_batt_sign) - without it every self-wired Deye would fall back to the
		// adapter's own FC16 default with no way to flip back. See ControlWriteFc.
		conn["control_write_fc"] = s.Connection.ControlWriteFc
		// remote_mode / remote_watchdog_s drive the Tier-2 REMOTE-MODE control path
		// (registers 1100-1121). "auto" = probe the device; "off" = force ToU. The
		// watchdog is the inverter's own dead-man's switch (0 -> the adapter's 60 s
		// default). Publishing them here is what lets the SELF-WIRING path carry them.
		conn["remote_mode"] = s.Connection.RemoteMode
		conn["remote_watchdog_s"] = s.Connection.RemoteWatchdogS
		// remote_battery_strategy selects the remote-mode battery-side strategy (1105):
		// 0/absent = "Power only" (2, the default - no on-device 1108 target), 5 = the
		// opt-in "Power + SOC" belt. Publishing it here is what lets the SELF-WIRING path
		// carry it (like remote_mode) - without it a self-wired Deye always used the
		// adapter default. See Connection.RemoteBatteryStrategy.
		conn["remote_battery_strategy"] = s.Connection.RemoteBatteryStrategy
	case CommModbusTCP:
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		conn["invert_control_sign"] = s.Connection.InvertControlSign
	case CommFroniusSolarAPI:
		conn["insecure_tls"] = s.Connection.InsecureTLS
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
	case CommFroniusSunSpec, CommSunSpecTCP:
		// ⚠ ALIAS: `sunspec_tcp` ist derselbe Weg wie `fronius_sunspec` (siehe
		// IsSunSpecTCP) - dieselben Felder, derselbe Adapter. Zwei Kennungen
		// existieren nur, damit die persistierte Fronius-Kennung unangetastet
		// bleibt und eine neue Marke nicht „Fronius" heissen muss.
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		conn["model_type"] = s.Connection.ModelType
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_control_sign"] = s.Connection.InvertControlSign
		// curtail_write_fc: die Schreib-FORM der Abregelung. KACOs offizielles
		// Model-123-Beispiel schreibt einzeln (FC6), Fronius verlangt den
		// FC16-Block - ohne dieses Feld waere der Ausweg auf dem PRIMAER-Geraet
		// unerreichbar (die BusPayload-Lehre aus fm/vp-deye-sign-fix-v6: eine
		// Klappe, die nicht veroeffentlicht wird, erreicht den Leser nie).
		conn["curtail_write_fc"] = s.Connection.CurtailWriteFc
	case CommKacoHTTP:
		// The serial is the KEY of every measurement call - without it the stick
		// answers nothing, so it must ride the retained config into the reader.
		conn["serial"] = s.Connection.Serial
		conn["profile"] = s.Connection.Profile
		conn["insecure_tls"] = s.Connection.InsecureTLS
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
	case CommKacoModbus:
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
	case CommKostalModbus:
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		// byte_order: the float word order of the PLENTICORE's two-word registers
		// ("auto" = read device register 5 live each cycle; the reader needs it).
		conn["byte_order"] = s.Connection.ByteOrder
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		// invert_batt_sign: READ-path battery sign hatch (the BusPayload lesson of
		// fm/vp-deye-sign-fix-v6 - a hatch that is not published never reaches the
		// self-wiring reader).
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
		// invert_control_sign: the WRITE-path sign the future Tier-2 control
		// adapter reads (published now so the control increment is JS-side only).
		conn["invert_control_sign"] = s.Connection.InvertControlSign
	case CommHuaweiModbus:
		// Unit-ID (0 = Werkswert direkt, 1 = hinter dem Smart Dongle) und die
		// beiden Lese-Vorzeichen-Klappen - ohne sie erreicht die Auswahl den
		// Huawei-Leser (nodered/huawei/huawei-decode.js) nicht.
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		conn["invert_grid_sign"] = s.Connection.InvertGridSign
		conn["invert_batt_sign"] = s.Connection.InvertBattSign
	case CommKacoSerial:
		// The RS485 bus address (1-32) - the reader's one addressing field on
		// this platform (no Modbus unit id, no serial, no sign hatch: the
		// device has no battery and no control path).
		conn["address"] = s.Connection.Address
	case CommKostalDxs:
		// host + port only - no auth, no unit id, no sign hatch.
	case CommKostalPikoRtu:
		// host + port of the GATEWAY, the Modbus device address and the
		// optional cross-check IP - without it the self-wiring reader could
		// never reach the Verbindungstest's built-in Gegenprobe.
		conn["unit_id"] = s.Connection.UnitID
		conn["profile"] = s.Connection.Profile
		conn["cross_check_ip"] = s.Connection.CrossCheckIP
	}
	payload := map[string]any{
		"schema_version": SchemaVersion,
		"brand":          s.Brand,
		"label":          s.Label,
		// `model` is the concrete product (additive, forward-compatible); `family`
		// stays the register-map key the Node-RED adapter routes on (unchanged).
		"model":         s.Model,
		"family":        s.Family,
		"communication": s.Communication,
		// `control_tier` is the battery-control primitive the Node-RED controlRoute
		// dispatches on (additive; controlRoute falls back to communication-inference
		// when it is absent, so an older core stays byte-compatible).
		"control_tier": s.ControlTier,
		// `rated_kw` is the selected MODEL's catalog nameplate (kW), 0 when unknown.
		// The WRITE side needs it: the Deye remote-mode setpoint is 0.1 % of RATED
		// power and the string/micro active-power limit is a percentage of it, so
		// without it the control adapter refuses rather than guessing a rating.
		"rated_kw":   s.RatedKw,
		"connection": conn,
		"updated_at": s.UpdatedAt.UTC().Format(time.RFC3339),
	}
	raw, _ := json.Marshal(payload)
	return raw
}

// --- Store: persist the selection across restarts (data-dir/inverter.json),
// mirroring plan.Store's atomic write. ---

// Store persists the last selection.
type Store struct{ path string }

// NewStore stores the selection under dir (created if needed).
func NewStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &Store{path: filepath.Join(dir, "inverter.json")}, nil
}

// Save writes the selection atomically.
func (s *Store) Save(sel Selection) error {
	raw, err := json.Marshal(sel)
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// Delete forgets the selection; none stored is not an error.
func (s *Store) Delete() error {
	if err := os.Remove(s.path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// Load returns the persisted selection, ok=false if none exists yet.
func (s *Store) Load() (Selection, bool, error) {
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return Selection{}, false, nil
	}
	if err != nil {
		return Selection{}, false, err
	}
	var sel Selection
	if err := json.Unmarshal(raw, &sel); err != nil {
		return Selection{}, false, fmt.Errorf("gespeicherte Wechselrichter-Auswahl beschädigt: %w", err)
	}
	return sel, true, nil
}
