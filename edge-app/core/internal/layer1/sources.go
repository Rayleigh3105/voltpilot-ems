package layer1

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/aiswei"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/goeapi"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/kacohttp"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
)

// TopicSourcesConfig is the retained list of additional measurement points
// (edge/sources/config) the Node-RED "Energiequellen (automatisch)" tab reads.
const TopicSourcesConfig = sources.TopicConfig

// sourcePlan is one source Edge Light reads - the Go twin of a plan the
// flow's "sources-store" node builds (build-flows.js): a go-e over HTTP, a
// Huawei SUN2000 over Modbus TCP, a Powador behind its RS485 converter, a
// SunSpec inverter (sunspec_tcp / fronius_sunspec), a Shelly meter, a classic
// KOSTAL PIKO over its Web-API (kostal_dxs), a generic Modbus TCP device
// with a register profile (modbus_tcp), a Fronius over its Solar API, a KACO
// over its App-Schnittstelle or its NH3 register map and a Deye behind its
// Solarman logger - every transport the flow's source executor reads. A
// transport the CORE reads itself (inverter.IsCoreOwned: a Shelly relay, an
// Ebyte I/O module) has no plan here: the agent polls it, as on the Docker box.
// Every other transport is named in the log, never silently skipped - and
// ReadsAsSource tells the core the same before it applies a portal plan.
type sourcePlan struct {
	ID   string
	Role string
	Comm string
	IP   string
	Port int
	URL  string // goe_http_api: the status URL
	Addr string // the lane key: one request at a time per device

	Huawei    *huaweiPlan     // huawei_modbus
	Kaco      *kacoSerialPlan // kaco_serial
	Sunspec   *sunspecPlan    // sunspec_tcp / fronius_sunspec
	ShellyEM  *shellyEMPlan   // shelly_em_http
	SmaEmeter *smaEmeterPlan  // sma_emeter
	Kostal    *kostalDxsPlan  // kostal_dxs
	Modbus    *modbusPlan     // modbus_tcp
	Fronius   *froniusPlan    // fronius_solar_api
	KacoHTTP  *kacoHTTPPlan   // kaco_http
	NH3       *nh3Plan        // kaco_modbus
	Deye      *solarmanPlan   // solarman_v5

	// Conn is the source's connection as configured (sunspec: the curtailment
	// path reads curtail_write_fc off it).
	Conn map[string]any

	// DataSourceID is the assigned data source (DQ-…) the push named, the
	// identity of the read receipt (else the local id).
	DataSourceID string
}

// sourceNote is one line of the store node's log: warn = NICHT VERDRAHTET.
type sourceNote struct {
	warn bool
	text string
}

// ReadsAsSource is THE answer to "does Edge Light read this transport as an
// additional source in this role?" - "" when it does, else the German reason
// (without the source id). parseSourcesConfig wires nothing it refuses, and the
// core asks it before applying a portal plan (componentapply.Options), so a
// device the box cannot read is reported to the portal with this reason instead
// of waiting forever for its first value (Schramm, KOSTAL PIKO 20, 07.11.2026).
//
// It judges the transport and the role only; a connection the plan cannot use
// (no IP, a bad unit id) is the plan's own, per-device refusal.
//
// "This box" is the whole program, not Layer 1 alone: a transport the core
// reads itself (inverter.IsCoreOwned - the Shelly relay executor and the Ebyte
// I/O module own their whole socket, source poll included, on every box type)
// is read as a consumer. Leaving it out rejected every Shelly heating rod on
// Edge Light with „unbekannte Kommunikation "shelly_http"“, so the box reported
// no source set:0,1,2 and the cloud's first binding had nothing to bind (Anlage
// „Zuhause“, 26.11.2026). It publishes a switch state and a load (or I/O
// states), never a PV or grid value, so it is refused in those roles.
func ReadsAsSource(comm, role string) string {
	if inverter.IsCoreOwned(comm) {
		if role != sources.RoleConsumer {
			return coreOwnedRoleRefusal(comm)
		}
		return ""
	}
	switch comm {
	case goeapi.Family, CommHuaweiModbus, CommKacoSerial, CommSunSpecTCP, CommFroniusSunSpec, CommFroniusSolarAPI,
		CommKacoHTTP, CommKacoModbus, CommSolarmanV5, CommDeyeModbusTCP:
		return ""
	case CommShellyEM, CommSmaEmeter:
		if role == sources.RoleErzeuger {
			return "ein Zähler liefert keinen PV-Wert (als Netz-Zähler oder Unterzähler/Verbraucher anlegen)"
		}
		return ""
	case CommModbusTCP:
		return modbusSourceRefusal(role)
	case CommKostalDxs:
		if role != sources.RoleErzeuger {
			return "ein KOSTAL PIKO liefert nur seine Erzeugung (PV-Leistung), keinen Netz- oder Verbrauchswert (als Erzeuger anlegen)"
		}
		return ""
	}
	return "unbekannte Kommunikation \"" + comm + "\""
}

// coreOwnedRoleRefusal is ReadsAsSource's reason for a core-read transport in a
// role it delivers no value for.
func coreOwnedRoleRefusal(comm string) string {
	if comm == inverter.CommEbyteModbusTCP {
		return "ein I/O-Modul liefert nur Ein- und Ausgangszustände, keinen PV- oder Netzwert (als Verbraucher anlegen)"
	}
	return "ein Schaltausgang liefert nur seinen Schaltzustand und Verbrauch, keinen PV- oder Netzwert (als Verbraucher anlegen)"
}

// parseSourcesConfig is vp-sources-config (structural validation) followed by
// the sources-store planning. ok=false: the payload as a whole is unusable
// (bad JSON, wrong schema_version, no sources array) - the caller keeps the
// previous plans, like the node does. An empty payload is a cleared config.
func parseSourcesConfig(payload []byte) (plans []sourcePlan, notes []sourceNote, entries int, ok bool) {
	if len(payload) == 0 {
		return nil, nil, 0, true
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(payload, &obj); err != nil || obj == nil {
		return nil, nil, 0, false
	}
	var schema string
	if json.Unmarshal(obj["schema_version"], &schema) != nil || schema != sources.SchemaVersion {
		return nil, nil, 0, false
	}
	var list []json.RawMessage
	if json.Unmarshal(obj["sources"], &list) != nil || list == nil {
		return nil, nil, 0, false
	}
	dataSourceIDs := map[string]string{}
	for i, raw := range list {
		var s map[string]any
		label := "Eintrag #" + strconv.Itoa(i+1)
		if json.Unmarshal(raw, &s) != nil || s == nil {
			notes = append(notes, sourceNote{true, "Quelle verworfen - " + label + ": kein Objekt"})
			continue
		}
		id, _ := s["id"].(string)
		if strings.TrimSpace(id) != "" {
			label = strings.TrimSpace(id)
		}
		comm, _ := s["communication"].(string)
		family, _ := s["family"].(string)
		conn, _ := s["connection"].(map[string]any)
		ip, _ := conn["ip"].(string)
		switch {
		case strings.TrimSpace(id) == "":
			notes = append(notes, sourceNote{true, "Quelle verworfen - " + label + ": keine id"})
			continue
		case strings.TrimSpace(comm) == "":
			notes = append(notes, sourceNote{true, "Quelle verworfen - " + label + ": keine communication"})
			continue
		case strings.TrimSpace(family) == "":
			notes = append(notes, sourceNote{true, "Quelle verworfen - " + label + ": keine family"})
			continue
		case conn == nil || strings.TrimSpace(ip) == "":
			notes = append(notes, sourceNote{true, "Quelle verworfen - " + label + ": keine connection.ip"})
			continue
		}
		entries++
		if dq, _ := s["data_source_id"].(string); strings.TrimSpace(dq) != "" {
			dataSourceIDs[id] = strings.TrimSpace(dq)
		}
		// --- the store node (role, then the transport) ---
		role, _ := s["role"].(string)
		// Die Adresse einer Anlagensteuerung (EZ-21) liest der Messplan, nicht
		// die Selbstverdrahtung - benannt wie im Flow, nicht gewarnt.
		if role == sources.RolePlantController {
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role +
				"): Anlagensteuerung, liest der Messplan (Erzeuger-Bild) - keine Selbstverdrahtung"})
			continue
		}
		if role != sources.RoleErzeuger && role != sources.RoleNetz && role != sources.RoleConsumer {
			notes = append(notes, sourceNote{true, "Quelle " + id + " NICHT VERDRAHTET: unbekannte Rolle \"" + role + "\""})
			continue
		}
		if why := ReadsAsSource(comm, role); why != "" {
			notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
			continue
		}
		// The core publishes no core-read source on this topic
		// (sources.BusConfig); should one arrive anyway, the agent reads it -
		// named, not warned, and never a second reader on its socket.
		if inverter.IsCoreOwned(comm) {
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): " + comm +
				", liest der Kern selbst - keine Selbstverdrahtung"})
			continue
		}
		ip = strings.TrimSpace(ip)
		switch {
		case comm == goeapi.Family:
			port := int(num(conn["port"], 80))
			plans = append(plans, sourcePlan{
				ID: id, Role: role, Comm: comm, IP: ip, Port: port,
				// The store node always writes the port into the URL.
				URL:  "http://" + ip + ":" + strconv.Itoa(port) + goeapi.StatusPath + "?filter=" + goeapi.StatusFilter,
				Addr: ip + ":" + strconv.Itoa(port),
			})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): goe_http_api " + ip + ":" + strconv.Itoa(port) + " -> Leseplan (go-e /api/status)"})
		case comm == CommHuaweiModbus:
			// The same plan as for the primary inverter (the source entry
			// carries the same connection fields).
			hp, why := planHuawei(&selection{Family: family, Communication: comm, Connection: conn})
			if hp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: hp.IP, Port: hp.Port, Addr: hp.Addr, Huawei: hp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): huawei_modbus " + hp.Addr + " Unit " + strconv.Itoa(int(hp.UnitID)) + " -> Leseplan (Huawei SUN2000, 4 Bloecke)"})
		case comm == CommKacoSerial:
			kp, why := planKacoSerial(&selection{Family: family, Communication: comm, Connection: conn})
			if kp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: kp.IP, Port: kp.Port, Addr: kp.Addr, Kaco: kp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): kaco_serial " + kp.Addr + " Adresse " + strconv.Itoa(kp.Address) + " -> Leseplan (Powador #" + fmt.Sprintf("%02d", kp.Address) + "0)"})
		case comm == CommShellyEM:
			sp, why := planShellyEM(conn)
			if sp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: sp.IP, Port: sp.Port, Addr: sp.Addr, ShellyEM: sp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): shelly_em_http " + sp.Addr + " -> Leseplan (Shelly.GetStatus, em:0)"})
		case comm == CommSmaEmeter:
			ep, why := planSmaEmeter(conn)
			if ep == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, Addr: ep.Addr, SmaEmeter: ep})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): sma_emeter Seriennummer " + strconv.FormatUint(uint64(ep.Serial), 10) + " -> Leseplan (Multicast, nur hoerend)"})
		case isSunSpecComm(comm):
			// The flow's plan: port num(conn.port, 502), unit num(conn.unit_id, 1),
			// model_type auto unless float/int_sf.
			sp, why := planSunSpec(&selection{Family: family, Communication: comm, Connection: conn})
			if sp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: sp.IP, Port: sp.Port, Addr: sp.Addr, Sunspec: sp, Conn: conn})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): " + comm + " " + sp.Addr + " -> Leseplan sunspec_live (unit " + strconv.Itoa(int(sp.UnitID)) + ", model_type " + sp.ModelType + ")"})
		case comm == CommModbusTCP:
			// The flow's plan: port num(conn.port, 502), unit num(conn.unit_id, 1),
			// the family is the register profile.
			mp, why := planModbus(&selection{Family: family, Communication: comm, Connection: conn})
			if mp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: mp.IP, Port: mp.Port, Addr: mp.Addr, Modbus: mp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): modbus_tcp " + mp.Addr + " -> Leseplan (Profil " + mp.Profile + ")"})
		case comm == CommSolarmanV5 || comm == CommDeyeModbusTCP:
			// The store node: a Deye family with measurement registers, the
			// logger serial, port 8899 - the same plan as the primary inverter
			// (over the stick's Modbus TCP: port 502, the unit, no serial).
			dp, why := planSolarman(&selection{Family: family, Communication: comm, Connection: conn})
			if dp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: dp.IP, Port: dp.Port, Addr: dp.Addr, Deye: dp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): " + comm + " " + dp.Addr + " -> Leseplan (Deye-Familie " + family + ")"})
		case comm == CommFroniusSolarAPI:
			// The store node: no family check, port 80, https only with insecure_tls.
			fp, why := planFronius(&selection{Family: family, Communication: comm, Connection: conn})
			if fp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: fp.IP, Port: fp.Port, Addr: fp.Addr, Fronius: fp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): fronius_solar_api " + fp.IP + ":" + strconv.Itoa(fp.Port) + " -> Leseplan (Solar API v1)"})
		case comm == CommKacoHTTP:
			// The family decides whether the battery is asked (a source
			// without one must not run into a timeout).
			if !kacohttp.Known(family) {
				notes = append(notes, sourceNote{true, "Quelle " + id + " NICHT VERDRAHTET: unbekannte KACO-Familie \"" + family + "\""})
				continue
			}
			kp, why := planKacoHTTP(&selection{Family: family, Communication: comm, Connection: conn})
			if kp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: kp.IP, Port: kp.Port, Addr: kp.Addr, KacoHTTP: kp})
			notes = append(notes, sourceNote{false, kacoHTTPNote(id, role, kp)})
		case comm == CommKacoModbus:
			if !aiswei.Known(family) {
				notes = append(notes, sourceNote{true, "Quelle " + id + " NICHT VERDRAHTET: unbekannte KACO-Familie \"" + family + "\""})
				continue
			}
			np, why := planNH3(&selection{Family: family, Communication: comm, Connection: conn})
			if np == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: np.IP, Port: np.Port, Addr: np.Addr, NH3: np})
			notes = append(notes, sourceNote{false, nh3Note(id, role, np)})
		case comm == CommKostalDxs:
			kp, why := planKostalDxs(&selection{Family: family, Communication: comm, Connection: conn})
			if kp == nil {
				notes = append(notes, sourceNote{true, "Quelle " + id + " (" + role + ") NICHT VERDRAHTET: " + why})
				continue
			}
			plans = append(plans, sourcePlan{ID: id, Role: role, Comm: comm, IP: kp.IP, Port: kp.Port, Addr: kp.Addr, Kostal: kp})
			notes = append(notes, sourceNote{false, "Quelle " + id + " (" + role + "): kostal_dxs " + kp.Addr + " -> Leseplan (PIKO Web-API /api/dxs.json)"})
		}
	}
	for i := range plans {
		plans[i].DataSourceID = dataSourceIDs[plans[i].ID]
	}
	return plans, notes, entries, true
}

// onSourcesConfig takes the retained source list. The log names what is read
// and what is not (once per change), so a configured but silent source is
// visible in one device log - the core shows it as "keine aktuellen Daten".
func (r *Runtime) onSourcesConfig(_ string, payload []byte) {
	plans, notes, entries, ok := parseSourcesConfig(payload)
	if !ok {
		r.log.Warn("edge/sources/config: unbrauchbare Quellen-Konfiguration verworfen (JSON/Schema-Version/sources fehlt)")
		return
	}
	sig := strconv.Itoa(entries)
	for _, n := range notes {
		sig += "\n" + n.text
	}
	r.srcMu.Lock()
	r.srcPlans = plans
	r.srcRR = 0
	changed := sig != r.srcSig
	r.srcSig = sig
	r.srcMu.Unlock()
	// The connections behind the pins of the measurement binding (erzeuger.go).
	quellen := erzQuellenAus(payload)
	r.erzMu.Lock()
	r.erzQuellen = quellen
	r.erzMu.Unlock()
	mw := messwerteQuellenAus(payload)
	r.mwMu.Lock()
	r.mw.quellen = mw
	r.mwMu.Unlock()
	r.erzBindungGeaendert()
	r.messplanNeuBewerten()
	if !changed {
		return
	}
	r.log.Info("Quellen-Konfiguration: " + strconv.Itoa(entries) + " Eintrag/Eintraege -> " + strconv.Itoa(len(plans)) + " Leseplan/-plaene")
	for _, n := range notes {
		if n.warn {
			r.log.Warn(n.text)
		} else {
			r.log.Info(n.text)
		}
	}
}
