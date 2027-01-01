// Package cloud is the SINGLE outbound connection to the VoltPilot broker:
// one mTLS MQTT link (paho) using the enrolled device certificate.
//
// It publishes contract telemetry + status on the device's own topic path
// and subscribes the retained schedule topic
// (docs/contracts/mqtt-telemetry.schema.json x-topics /
// mqtt-schedule.schema.json). Username/clientid stay unset - the hardened
// broker derives both from the certificate CN (docs/connect-a-device.md).
package cloud

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"sync/atomic"
	"time"

	pahomqtt "github.com/eclipse/paho.mqtt.golang"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/buffer"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/direktvermarkter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/enroll"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/fernneustart"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
)

// Link is the cloud MQTT connection.
type Link struct {
	client      pahomqtt.Client
	identity    enroll.Identity
	downlinks   []downlinkRoute
	routesReady bool
	// version is the BUILD stamp (agent.Version). It is a link-level field on
	// purpose: OTA Stufe 0 requires the top-level `version` to ride EVERY
	// heartbeat, so it must not be a per-call argument a future caller could
	// forget or condition on something.
	version string
	// networkFn is the link-level reachability source (see Options.NetworkFn).
	networkFn func() *NetworkSummary
	// batteryControlFn is the link-level steering-state source (see
	// Options.BatteryControlFn).
	batteryControlFn func() *BatteryControlSummary
	// delta decides per heartbeat which blocks travel (status_delta.go).
	delta *statusDelta
	// onStatusRequest wakes the heartbeat after the portal asked for a full one.
	onStatusRequest func()

	onSchedule          func(payload []byte)
	onCommand           func(payload []byte) bool
	onEntities          func(payload []byte)
	onPlanV2            func(payload []byte)
	onVerbundAnteile    func(payload []byte)
	onSprungprobe       func(payload []byte)
	onGeraetesuche      func(payload []byte)
	onFernNeustart      func(payload []byte)
	onFlows             func(payload []byte)
	onUpdateTarget      func(payload []byte)
	onProbeRequest      func(payload []byte)
	onRegisterWrite     func(payload []byte)
	onDesiredDownlink   func(payload []byte)
	onMeasurementConfig func(payload []byte) bool
	onDirektvermarktung func(payload []byte)
	onDvZugang          func(payload []byte)
	onControlCert       func(payload []byte)
	onChargingConfig    func(payload []byte)
	onChargingBoost     func(payload []byte)
	onPriceCurrent      func(payload []byte)
	onConnect           func(connected bool)
	// verluste zählt jeden von Paho gemeldeten Verbindungsverlust. Die
	// Verbunden-Meldung liest ihn vorher und danach: ist dazwischen ein
	// Verlust gemeldet worden und die Verbindung jetzt zu, meldet sie
	// „getrennt" nach (siehe meldeVerbunden).
	verluste atomic.Uint64
}

type downlinkRoute struct {
	topic   string
	handler pahomqtt.MessageHandler
}

// Options configure the link.
type Options struct {
	Identity enroll.Identity
	// mTLS material (ignored when DevURL is set).
	KeyPath, CertPath, CAPath string
	// DevURL is the dev-only plain-MQTT escape hatch, e.g. "tcp://host:1883"
	// (mirrors tools/edge-simulator --insecure). Empty in production.
	DevURL string
	// DevInsecure skips server-cert verification (dev only).
	DevInsecure bool
	// OnSchedule receives every (retained) schedule payload.
	OnSchedule func(payload []byte)
	// OnCommand receives every (retained) ad-hoc command payload, e.g. the
	// purge_data command (docs/contracts/mqtt-data-purge.schema.json).
	// Return false only for a retryable failure that must remain unacknowledged
	// at MQTT QoS1. Terminal/handled outcomes return true.
	OnCommand func(payload []byte) bool
	// OnEntities receives the retained v2 entity-registry push on
	// .../v2/entities (docs/contracts/v2/edge-entity-config.md §1). An EMPTY
	// payload is delivered too - it clears the registry (retained-clear). nil
	// = the v2 entity layer is not wired (pure v1 build behavior).
	OnEntities func(payload []byte)
	// OnPlanV2 receives the retained multi-entity plan on .../v2/plan
	// (docs/contracts/v2/mqtt-schedule-2.0.md). Empty payload = retained
	// clear. nil = the v2 plan executor is not wired.
	OnPlanV2 func(payload []byte)
	// OnVerbundAnteile receives the retained share document of a Gemeinsame
	// Steuerung on .../v2/verbund-anteile (docs/contracts/v2/
	// mqtt-verbund-anteile.md, AP-15 IP-17). An EMPTY payload is delivered
	// too; the handler keeps the held share. nil = not wired.
	OnVerbundAnteile func(payload []byte)
	// OnSprungprobe receives a Sprungprobe order on .../v2/sprungprobe
	// (docs/contracts/v2/mqtt-sprungprobe.md, AP-15 IP-21). NOT retained, an
	// empty payload is never delivered. nil = not wired.
	OnSprungprobe func(payload []byte)
	// OnGeraetesuche receives a device-search order (starten, abbrechen) on
	// .../v2/geraetesuche (docs/contracts/v2/mqtt-geraetesuche.md). NOT
	// retained, an empty payload is never delivered. nil = not wired.
	OnGeraetesuche func(payload []byte)
	// OnFernNeustart receives a remote-restart order (programm, tunnel, box)
	// on .../v2/fern-neustart (docs/contracts/v2/mqtt-fern-neustart.md). NOT
	// retained, an empty payload is never delivered. nil = not wired: only
	// Edge Light carries the stages, every other box never subscribes.
	OnFernNeustart func(payload []byte)
	// OnFlows receives the retained flow deployment set on .../v2/flows
	// (docs/contracts/v2/flow-artifact.md §3). Empty payload = retained
	// clear (every artifact tab removed). nil = flow deployment not wired.
	OnFlows func(payload []byte)
	// OnUpdateTarget receives the retained OTA update assignment on
	// .../v2/update (docs/contracts/mqtt-ota-target.schema.json, OTA Stufe 2).
	// An EMPTY payload IS forwarded - it withdraws the assignment
	// (retained-clear, e.g. on unclaim). nil = the OTA downlink is not wired.
	//
	// This delivers the SIGNED manifest bytes; it does NOT authorize anything.
	// The device verifies against its own baked root before the assignment
	// means a thing, and applying stays supervised in this stage.
	OnUpdateTarget func(payload []byte)
	// OnControlCert receives the RETAINED platform control-certification
	// document on .../v2/control-certification (contract
	// docs/contracts/mqtt-control-certification.schema.json). An EMPTY payload
	// IS forwarded - it withdraws the document (retained-clear, e.g. on
	// unclaim). nil = the platform register is not wired (pure pre-register
	// behaviour: env allowlist + local First-Light only).
	//
	// It carries the register and the plant's activation; it does NOT authorize
	// a write. The DEVICE decides by comparing the register against its own
	// inverter selection, and every guard binds unchanged afterwards.
	OnControlCert func(payload []byte)
	// OnChargingConfig receives the RETAINED load-management configuration on
	// .../v2/charging-config (contract
	// docs/contracts/mqtt-charging-config.schema.json, Lastmanagement Stufe 3).
	// An EMPTY payload IS forwarded - it withdraws the document
	// (retained-clear, e.g. on unclaim). nil = the portal config path is not
	// wired, and the box keeps whatever :8484 maintains.
	//
	// It carries a WISH (the connection limit the customer maintains in the
	// portal, and which stations have priority); the distribution itself stays
	// on the box - the connection limit is a PHYSICAL limit, so its watchdog
	// must not hang off the WAN.
	OnChargingConfig func(payload []byte)
	// OnChargingBoost receives the NON-RETAINED one-shot override „Jetzt voll
	// laden" on .../v2/charging-boost (contract
	// docs/contracts/mqtt-charging-boost.schema.json, Lastmanagement Stufe 4).
	// nil = the portal override path is not wired.
	//
	// ⚠ NON-retained for the same reason as the apply approval: a retained
	// one-shot is not a one-shot - it would put a vehicle back on grid power
	// at every reconnect. An offline box therefore never gets a missed
	// override delivered late, and that is intended.
	OnChargingBoost func(payload []byte)
	// OnPriceCurrent receives the RETAINED current-spot-price document on
	// .../v2/price (contract docs/contracts/v2/mqtt-price-current.md). An
	// EMPTY payload IS forwarded - it withdraws the document (retained-clear,
	// e.g. on unclaim or a tariff change away from a time-variable price),
	// and the mirror then marks the local price explicitly unknown. nil =
	// the price feed is not wired.
	//
	// It carries DATA for customer rules, never a command: the dispatch
	// principle (internal/plan: the cloud decides the schedule) is untouched.
	OnPriceCurrent func(payload []byte)
	// OnProbeRequest receives the NON-RETAINED one-shot probe on .../v2/probe
	// (docs/contracts/mqtt-probe.schema.json, Einheitsmodell Stufe 0b). nil =
	// the probe channel is not wired.
	//
	// ⚠ NON-retained for the same reason as the apply approval, and with the
	// same second half: the box adopts the envelope's own `requested_at` as the
	// start of its expiry window instead of the arrival time, so a QoS1 message
	// the broker redelivers after an outage is already expired when it lands.
	// Without that, a probe from an hour ago would knock on a customer's device
	// long after the portal route that asked for it gave up waiting.
	OnProbeRequest func(payload []byte)
	// OnRegisterWrite receives the NON-RETAINED one-shot register order on
	// .../v2/register-write (docs/contracts/mqtt-register-write.schema.json,
	// „Register schreiben ueber das Portal"). nil = the portal trigger is not
	// wired.
	//
	// ⚠ NON-retained for the same reason as the apply approval and the probe -
	// and here it weighs MORE: a retained write order would be redelivered on
	// EVERY reconnect, i.e. one EEPROM write cycle per reconnect on a
	// customer's inverter. The second half is the same too: the box adopts the
	// envelope's own `requested_at` as the start of its window, so a QoS1
	// message the broker redelivers after an outage is already expired when it
	// lands - and the third is the request_id the box remembers as executed.
	OnRegisterWrite func(payload []byte)
	// OnDesiredDownlink receives the NON-RETAINED manual override envelope on
	// .../v2/desired (Verbrauchssteuerung §11/§14.13). nil = not wired. It
	// carries either a full edge-desired envelope (forwarded to the local bus
	// where the arbiter clamps + enforces the bounded TTL) or a
	// {entity_id, withdraw:true} to end the intervention ("Automatik
	// fortsetzen"). NON-retained like the apply approval: a manual wish must
	// never be revived as an immortal retained desire (§16).
	OnDesiredDownlink func(payload []byte)
	// OnMeasurementConfig receives the retained complete additional-measurement
	// desired state. Older binaries omit this callback and therefore safely
	// ignore the additive topic. Return true only after the desired state has
	// been durably adopted; false keeps the QoS1 delivery unacknowledged so the
	// broker retries it.
	OnMeasurementConfig func(payload []byte) bool
	// OnDirektvermarktung receives the RETAINED direct-marketing profile on
	// .../v2/direktvermarktung (contract
	// docs/contracts/v2/direktvermarktung-zustellung.md). An EMPTY payload IS
	// forwarded - it withdraws the connection (retained-clear: Beenden,
	// Sperren, Box-Tausch), and the box deletes its access and acknowledges.
	// nil = the delivery is not wired.
	OnDirektvermarktung func(payload []byte)
	// OnDirektvermarktungZugang receives the NON-RETAINED one-time access
	// answer on .../v2/direktvermarktung-zugang (same contract). NON-retained
	// on purpose: key material must never linger on the broker; a box that
	// missed the answer simply asks again with the fingerprint it still does
	// not have. nil = the delivery is not wired.
	OnDirektvermarktungZugang func(payload []byte)
	// OnStatusRequest is called after the portal asked (.../v2/status-anforderung)
	// for a full status heartbeat; the link has already marked the next one
	// full, the callback only wakes the heartbeat loop. nil = wait for the tick.
	OnStatusRequest func()
	// OnConnect is called with the connection state on every transition.
	OnConnect func(connected bool)
	// ClientID override for dev; production leaves it to the broker (CN).
	DevClientID string
	// Version is the ldflags-stamped build version (agent.Version). It rides
	// EVERY status heartbeat as the top-level `version` field (OTA Stufe 0) -
	// independent of the `flows` ack block, which only exists once the device
	// has seen a flow deployment. Empty = omit the field (never a fabricated
	// empty version).
	Version string
	// NetworkFn is asked at PUBLISH time for the box's own reachability
	// (Anlagen-Zentrale Stufe 2, D5). It hangs on the LINK, not on a call
	// argument - like Version - so no future caller can forget it, and because
	// the answer changes over time (a DHCP lease, or the first time a customer
	// opens the local surface). nil (or a nil result) = omit the block.
	//
	// It reports ONLY what the box can PROVE (see internal/netinfo); the cloud
	// never invents a box address.
	NetworkFn func() *NetworkSummary
	// BatteryControlFn is asked at PUBLISH time whether VoltPilot commands this
	// box's battery or only observes it (contract
	// docs/contracts/speicher-steuerstand.md). It hangs on the LINK for the
	// same reason NetworkFn does: the block must ride every heartbeat,
	// independent of the control readback that gates the `control` block. nil
	// (or a nil result) = omit the block.
	BatteryControlFn func() *BatteryControlSummary
}

func (o Options) brokerURL() string {
	if o.DevURL != "" {
		return o.DevURL
	}
	return fmt.Sprintf("ssl://%s:%d", o.Identity.MqttHost, o.Identity.MqttPort)
}

// New builds (but does not connect) the link.
func New(o Options) (*Link, error) {
	l := &Link{identity: o.Identity, version: o.Version, networkFn: o.NetworkFn,
		batteryControlFn: o.BatteryControlFn,
		delta:            newStatusDelta(), onStatusRequest: o.OnStatusRequest,
		onSchedule: o.OnSchedule,
		onCommand:  o.OnCommand, onEntities: o.OnEntities, onPlanV2: o.OnPlanV2,
		onFlows: o.OnFlows, onUpdateTarget: o.OnUpdateTarget,
		onControlCert:       o.OnControlCert,
		onVerbundAnteile:    o.OnVerbundAnteile,
		onSprungprobe:       o.OnSprungprobe,
		onGeraetesuche:      o.OnGeraetesuche,
		onFernNeustart:      o.OnFernNeustart,
		onChargingConfig:    o.OnChargingConfig,
		onChargingBoost:     o.OnChargingBoost,
		onPriceCurrent:      o.OnPriceCurrent,
		onProbeRequest:      o.OnProbeRequest,
		onRegisterWrite:     o.OnRegisterWrite,
		onDesiredDownlink:   o.OnDesiredDownlink,
		onMeasurementConfig: o.OnMeasurementConfig,
		onDirektvermarktung: o.OnDirektvermarktung,
		onDvZugang:          o.OnDirektvermarktungZugang,
		onConnect:           o.OnConnect}

	opts := pahomqtt.NewClientOptions().
		AddBroker(o.brokerURL()).
		SetAutoReconnect(true).
		SetMaxReconnectInterval(60 * time.Second).
		SetConnectRetry(true).
		SetConnectRetryInterval(5 * time.Second).
		SetCleanSession(false).
		SetOrderMatters(true).
		SetAutoAckDisabled(true).
		SetKeepAlive(30 * time.Second)

	if o.DevURL == "" {
		tlsCfg, err := mtlsConfig(o.KeyPath, o.CertPath, o.CAPath, o.Identity.MqttHost, o.DevInsecure)
		if err != nil {
			return nil, err
		}
		opts.SetTLSConfig(tlsCfg)
		// clientid must be non-empty for paho; the hardened broker overrides
		// it from the cert CN (peer_cert_as_clientid), so the wire value is
		// irrelevant - use the device id for readable broker logs.
		opts.SetClientID(o.Identity.DeviceID)
	} else {
		cid := o.DevClientID
		if cid == "" {
			cid = "vp-edge-core-" + o.Identity.DeviceID
		}
		opts.SetClientID(cid)
	}

	opts.OnConnect = func(c pahomqtt.Client) {
		slog.Info("cloud link connected", "broker", o.brokerURL())
		// Das Portal kennt nach einer Neuverbindung den Stand der Box nicht sicher.
		l.delta.Voll()
		verlusteVorher := l.verluste.Load()
		// Routes are installed on the process-new Paho client before Connect.
		// OnConnect only restores broker subscriptions. With CleanSession=false,
		// an inflight QoS1 DUP may arrive immediately after CONNACK, before this
		// callback starts; registering a handler here would lose that delivery.
		angenommen, abgelehnt := 0, 0
		for _, route := range l.downlinks {
			tok := c.Subscribe(route.topic, 1, nil)
			tok.Wait()
			if err := tok.Error(); err != nil {
				slog.Error("downlink subscribe failed", "topic", route.topic, "err", err)
				continue
			}
			if !aboAngenommen(tok, route.topic) {
				slog.Error("downlink subscribe refused by the broker (SUBACK 0x80)", "topic", route.topic)
				abgelehnt++
				continue
			}
			angenommen++
		}
		l.meldeVerbunden(c, verlusteVorher, angenommen, abgelehnt)
	}
	opts.OnConnectionLost = func(_ pahomqtt.Client, err error) {
		slog.Warn("cloud link lost; buffering continues, reconnect is automatic", "err", err)
		l.verluste.Add(1)
		if l.onConnect != nil {
			l.onConnect(false)
		}
	}

	l.downlinks = l.buildDownlinkRoutes()
	l.client = pahomqtt.NewClient(opts)
	for _, route := range l.downlinks {
		l.client.AddRoute(route.topic, route.handler)
	}
	l.routesReady = true
	return l, nil
}

func (l *Link) buildDownlinkRoutes() []downlinkRoute {
	routes := []downlinkRoute{
		{l.topic("schedule"), ackingDownlink(l.onSchedule, true)},
		{l.topic("command"), func(_ pahomqtt.Client, msg pahomqtt.Message) {
			handleCommandMessage(l.onCommand, msg)
		}},
	}
	add := func(leaf string, handler func([]byte), deliverEmpty bool) {
		if handler != nil {
			routes = append(routes, downlinkRoute{l.topic(leaf), ackingDownlink(handler, deliverEmpty)})
		}
	}
	add("v2/entities", l.onEntities, true)
	add("v2/plan", l.onPlanV2, true)
	add("v2/verbund-anteile", l.onVerbundAnteile, true)
	add("v2/sprungprobe", l.onSprungprobe, false)
	add("v2/geraetesuche", l.onGeraetesuche, false)
	add(fernneustart.TopicAuftrag, l.onFernNeustart, false)
	add(TopicStatusAnforderung, func([]byte) {
		l.delta.Voll()
		if l.onStatusRequest != nil {
			l.onStatusRequest()
		}
	}, true)
	add("v2/flows", l.onFlows, true)
	add("v2/update", l.onUpdateTarget, true)
	add("v2/control-certification", l.onControlCert, true)
	add("v2/charging-config", l.onChargingConfig, true)
	add("v2/charging-boost", l.onChargingBoost, false)
	add("v2/price", l.onPriceCurrent, true)
	add("v2/probe", l.onProbeRequest, false)
	add("v2/register-write", l.onRegisterWrite, false)
	add("v2/desired", l.onDesiredDownlink, false)
	add("v2/"+direktvermarkter.TopicProfil, l.onDirektvermarktung, true)
	add("v2/"+direktvermarkter.TopicZugang, l.onDvZugang, false)
	if l.onMeasurementConfig != nil {
		routes = append(routes, downlinkRoute{l.topic("v2/measurement-config"), func(_ pahomqtt.Client, msg pahomqtt.Message) {
			handleMeasurementConfigMessage(l.onMeasurementConfig, msg)
		}})
	}
	return routes
}

func ackingDownlink(handler func([]byte), deliverEmpty bool) pahomqtt.MessageHandler {
	return func(_ pahomqtt.Client, msg pahomqtt.Message) {
		if handler != nil && (deliverEmpty || len(msg.Payload()) > 0) {
			handler(msg.Payload())
		}
		msg.Ack()
	}
}

func handleCommandMessage(handler func([]byte) bool, msg pahomqtt.Message) {
	if handler != nil && len(msg.Payload()) > 0 && !handler(msg.Payload()) {
		return
	}
	msg.Ack()
}

func handleMeasurementConfigMessage(handler func([]byte) bool, msg pahomqtt.Message) {
	// An empty retained payload only clears the broker-side desired document;
	// it has no local desired state to apply and is therefore terminal.
	if len(msg.Payload()) == 0 {
		msg.Ack()
		return
	}
	if handler == nil || !handler(msg.Payload()) {
		return
	}
	msg.Ack()
}

func mtlsConfig(keyPath, certPath, caPath, serverName string, insecure bool) (*tls.Config, error) {
	cert, err := tls.LoadX509KeyPair(certPath, keyPath)
	if err != nil {
		return nil, fmt.Errorf("device certificate: %w", err)
	}
	caPem, err := os.ReadFile(caPath)
	if err != nil {
		return nil, fmt.Errorf("ca certificate: %w", err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(caPem) {
		return nil, fmt.Errorf("ca certificate %s: no PEM certs found", caPath)
	}
	return &tls.Config{
		Certificates:       []tls.Certificate{cert},
		RootCAs:            pool,
		ServerName:         serverName,
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: insecure,
	}, nil
}

// Connect starts the (retrying) connection attempt; non-blocking.
func (l *Link) Connect() {
	if !l.routesReady {
		panic("cloud downlink routes must be ready before Connect")
	}
	l.client.Connect()
}

// Connected reports the live connection state.
func (l *Link) Connected() bool {
	return l.client.IsConnectionOpen()
}

// aboAngenommen: hat der Broker dieses Abo gewährt? MQTT 3.1.1 meldet eine
// Ablehnung als Rückgabecode 0x80 im SUBACK - Paho macht daraus KEINEN Fehler,
// nur einen Eintrag in Result().
func aboAngenommen(tok pahomqtt.Token, topic string) bool {
	st, ok := tok.(*pahomqtt.SubscribeToken)
	if !ok {
		return true
	}
	code, ok := st.Result()[topic]
	return !ok || code != 0x80
}

// meldeVerbunden schließt eine Verbindung ab, deren Abos gerade gestellt wurden
// (vp-entkoppelte-box-meldet-verbunden). „Verbunden" heißt: die Verbindung steht
// noch UND der Broker hat mindestens ein Abo der Box gewährt. Eine Box, deren
// Rechte in der Cloud entzogen sind (Anlage getrennt, Grant gelöscht), bekommt
// TLS und CONNECT weiter angenommen - ihr Zertifikat ist ja gültig -, aber kein
// Abo: in Produktion wirft EMQX sie beim ersten abgelehnten SUBSCRIBE hinaus
// (deny_action = disconnect), sonst kommt SUBACK 0x80. Beides ist kein
// „verbunden".
//
// Reihenfolge: Paho ruft OnConnect und OnConnectionLost in getrennten
// Goroutinen auf. Fällt die Verbindung während der Abos, kam die Meldung
// „verbunden" bisher NACH „getrennt" an und blieb stehen (24 von 40 Läufen in
// TestRauswurfBeimAboEndetNichtAufVerbunden ohne diesen Abschluss). Darum:
// vor dem Melden prüfen, ob die Verbindung noch offen ist, und danach, ob
// inzwischen ein Verlust gemeldet wurde, während die Verbindung zu ist - dann
// „getrennt" nachmelden. Paho setzt den Verbindungsstatus, bevor es
// OnConnectionLost aufruft, und der Zähler steigt vor dessen Meldung; so
// endet jede Verzahnung auf dem wahren Zustand.
func (l *Link) meldeVerbunden(c pahomqtt.Client, verlusteVorher uint64, angenommen, abgelehnt int) {
	if l.onConnect == nil {
		return
	}
	if !c.IsConnectionOpen() {
		return // während der Abos verloren: OnConnectionLost meldet „getrennt"
	}
	if angenommen == 0 {
		slog.Warn("broker accepted the connection but granted no downlink subscription - "+
			"the device's broker access is withdrawn (removed in the portal?); reporting not connected",
			"device_id", l.identity.DeviceID, "refused", abgelehnt)
		l.onConnect(false)
		return
	}
	l.onConnect(true)
	if l.verluste.Load() != verlusteVorher && !c.IsConnectionOpen() {
		l.onConnect(false)
	}
}

func (l *Link) topic(leaf string) string {
	return fmt.Sprintf("ems/%s/%s/%s/%s", l.identity.TenantID, l.identity.SiteID, l.identity.DeviceID, leaf)
}

// PublishTelemetry publishes ONE buffered entry as a contract-exact
// telemetry payload (schema_version 1.0, ORIGINAL timestamp) and waits for
// the QoS1 ack. The caller acks the buffer cursor only on nil error.
func (l *Link) PublishTelemetry(e buffer.Entry) error {
	payload := map[string]any{
		"schema_version": "1.0",
		"tenant_id":      l.identity.TenantID,
		"site_id":        l.identity.SiteID,
		"device_id":      l.identity.DeviceID,
		"ts":             e.Ts.UTC().Format(time.RFC3339Nano),
		"seq":            e.Seq,
		"measurements":   e.Measurements,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	tok := l.client.Publish(l.topic("telemetry"), 1, false, raw)
	if !tok.WaitTimeout(30 * time.Second) {
		return fmt.Errorf("telemetry publish timed out")
	}
	return tok.Error()
}

// PublishTelemetryV2Batch publishes several buffered v2 entries as ONE
// mqtt-telemetry-2.0 message (QoS1) and waits for the ack: one entity per entry,
// each with its OWN ts (the contract's per-entity override), so a bundle costs
// one MQTT packet, one PUBACK and one JSON frame instead of one per entity.
// The entries must name pairwise different entities - the entities object is
// keyed by id, a second entry of the same entity would overwrite the first and
// lose a reading; the caller (BundleV2) guarantees that. The envelope ts is the
// first (oldest) entry's, seq the last one's; the cloud applies its
// measurement-time rule per entity, so one implausible entry drops only itself.
func (l *Link) PublishTelemetryV2Batch(batch []buffer.Entry) error {
	if len(batch) == 0 {
		return nil
	}
	entities := make(map[string]any, len(batch))
	for _, e := range batch {
		entities[e.EntityID] = map[string]any{
			"ts":       e.Ts.UTC().Format(time.RFC3339Nano),
			"channels": e.Measurements,
		}
	}
	payload := map[string]any{
		"schema_version": "2.0",
		"tenant_id":      l.identity.TenantID,
		"site_id":        l.identity.SiteID,
		"device_id":      l.identity.DeviceID,
		"ts":             batch[0].Ts.UTC().Format(time.RFC3339Nano),
		"seq":            batch[len(batch)-1].Seq,
		"entities":       entities,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	tok := l.client.Publish(l.topic("v2/telemetry"), 1, false, raw)
	if !tok.WaitTimeout(30 * time.Second) {
		return fmt.Errorf("v2 telemetry publish timed out")
	}
	return tok.Error()
}

// Limits of one bundled v2 message: the entity count is the task's cap, the
// size keeps a message with a wide register image well below broker packet
// limits (a single entry is always taken, however large).
const (
	BundleV2MaxEntities = 32
	BundleV2MaxBytes    = 16 * 1024
)

// BundleV2 is the buffer.NextBatch rule for the v2 uplink: only v2 entries
// (an EntityID), at most BundleV2MaxEntities, at most one per entity, and the
// estimated JSON size under BundleV2MaxBytes.
func BundleV2() func(batch []buffer.Entry, next buffer.Entry) bool {
	size := 0
	seen := map[string]struct{}{}
	return func(batch []buffer.Entry, next buffer.Entry) bool {
		if len(batch) == 0 {
			size = 0
			seen = map[string]struct{}{}
		}
		if next.EntityID == "" || len(batch) >= BundleV2MaxEntities {
			return false
		}
		if _, dup := seen[next.EntityID]; dup {
			return false
		}
		raw, _ := json.Marshal(next.Measurements)
		cost := len(raw) + len(next.EntityID) + 64
		if len(batch) > 0 && size+cost > BundleV2MaxBytes {
			return false
		}
		size += cost
		seen[next.EntityID] = struct{}{}
		return true
	}
}

// EntitiesSummary is the additive status-heartbeat block acknowledging the
// applied v2 entity registry (edge-entity-config.md §5): the cloud compares
// Revision against its latest push to verify convergence. nil = no v2
// entities on this device (the block is omitted; pure v1 heartbeat).
type EntitiesSummary struct {
	Revision  string   `json:"revision"`
	AppliedAt string   `json:"applied_at"`
	Count     int      `json:"count"`
	IDs       []string `json:"ids"`
	// Arbitration is the E2 extension (edge-desired-arbitration.md §6 sink 3):
	// per entity the holder source, the granted command and the latest
	// readback verdict. Additive; absent for entities without a decision.
	Arbitration map[string]EntityArbitration `json:"arbitration,omitempty"`
	// Observed is the E1b per-entity Ist (edge-entity-config.md §5): the type
	// as applied plus telemetry health. Additive; keys are entity ids.
	Observed map[string]EntityObserved `json:"observed,omitempty"`
	// LocalSetup reports the edge-authoritative commissioning view (the
	// :8484 inverter selection + sources) so the cloud can SEE edge-side
	// master data that has no registry counterpart. The cloud reconciles and
	// surfaces drift; it never auto-imports.
	LocalSetup []LocalSetupEntry `json:"local_setup,omitempty"`
	// ComponentApply is the Einheitsmodell-Stufe-1 Ist of the ONE applier:
	// WHO owns this plant's device configuration and which push revision the
	// box really derived its local files from. ADDITIVE and only sent once a
	// portal-managed push was seen, so a box-managed plant's heartbeat is
	// byte-identical to before.
	ComponentApply *ComponentApplySummary `json:"component_apply,omitempty"`
}

// ComponentApplySummary is the applier's honest Ist (Einheitsmodell Stufe 1).
//
// The two revisions are deliberately SEPARATE fields: `revision` is what the
// box really runs, `refused_revision` is what it could not apply. Collapsing
// them would force the portal to choose between claiming a refused Soll is live
// and losing the reason - and the whole point of a refusal is that it stays
// visible while the last working configuration keeps running.
type ComponentApplySummary struct {
	// Authority: "portal" = derived from the cloud push | "box" = local.
	//
	// ⚠ "box" IST eine Aussage, kein Rückfall (Befund L8): sie wird gesendet,
	// sobald das Portal die Autorität zurückgegeben hat, und trägt dann KEIN
	// weiteres Feld - es gibt weder eine angewandte Revision noch einen Grund,
	// weil diese Box keinem Soll mehr folgt. Erst dadurch kann die Cloud die
	// Rückgabe von „eine ältere Box meldet gar nichts" unterscheiden und ihre
	// alte Zeile räumen, statt einen Stand zu behaupten, den niemand mehr fährt.
	Authority string `json:"authority"`
	// Revision that was successfully APPLIED (empty = none yet).
	Revision  string `json:"revision,omitempty"`
	AppliedAt string `json:"applied_at,omitempty"`
	// RefusedRevision/RefusedReason carry the LAST refusal in plain German.
	// Absent = nothing was refused.
	RefusedRevision string `json:"refused_revision,omitempty"`
	RefusedReason   string `json:"refused_reason,omitempty"`
	// HeldRevision/HeldReason carry the last revision the box SAW and
	// deliberately did NOT apply (today: the portal names no connected device),
	// keeping its local files. ADDITIVE - a cloud that does not know the fields
	// reads exactly what it read before.
	//
	// ⚠ Ein DRITTES Feldpaar, kein umgedeutetes `revision`: der Halt hat nichts
	// angewandt, `revision` bliebe also eine Behauptung über einen Stand, den
	// niemand fährt - und ein Halt ist auch keine Ablehnung, denn nichts ist
	// schiefgegangen. Ohne dieses Paar rechnet das Portal Soll != Ist und sagt
	// dauerhaft „Änderung unterwegs zur Box" (Befund L1, Scout
	// vp-portal-box-spiegel-s2).
	HeldRevision string `json:"held_revision,omitempty"`
	HeldReason   string `json:"held_reason,omitempty"`
	// RejectedComponents are the devices the box did NOT apply while it applied
	// the rest of the push: it cannot assign them a role (componentapply,
	// erste Regel). They belong to `revision` - or, before the first apply, to
	// `held_revision`. ADDITIVE and absent when nothing was skipped, so a box
	// without a skipped device sends the bytes it sent before.
	RejectedComponents []ComponentRejection `json:"rejected_components,omitempty"`
	// Wiederfinden carries what the box's Wiederfinden (S6) learned about a
	// device of this portal-managed plant and may not write itself: the box
	// refuses every local edit there (refuseIfPortalManaged), so the MAC it
	// learned and an address it confirmed go to the portal, which owns the
	// Soll. ADDITIVE and absent while there is nothing to report; an entry
	// stays until the pushed Soll carries it (or no longer names the device).
	Wiederfinden []WiederfindenMeldung `json:"wiederfinden,omitempty"`
}

// WiederfindenMeldung is one device report of the Wiederfinden.
//
// Without NewIP it says "this device answers under its configured address
// with this MAC" - learned only while the box is reading it there. With NewIP
// it says "the device with this MAC now answers at NewIP, and its own protocol
// confirmed it there" - never on an address or a MAC alone. The portal adopts
// NewIP only on an unambiguous MAC match and logs old -> new.
type WiederfindenMeldung struct {
	EntityID string `json:"entity_id"`
	MAC      string `json:"mac"`
	// IP is the address the pushed Soll names (where the box read until now).
	IP    string `json:"ip"`
	NewIP string `json:"new_ip,omitempty"`
}

// ComponentRejection is one skipped device: its entity id and the German
// reason without the id.
type ComponentRejection struct {
	EntityID string `json:"entity_id"`
	Reason   string `json:"reason"`
}

// EntityObserved is one entity's edge-side Ist in the heartbeat (E1b).
type EntityObserved struct {
	EntityType string `json:"entity_type"`
	// Health: ok = local telemetry within the liveness window | stale = had
	// readings, none recently | never = none since boot.
	Health          string   `json:"health"`
	LastTelemetryAt string   `json:"last_telemetry_at,omitempty"`
	Channels        []string `json:"channels,omitempty"`
}

// LocalSetupEntry is one edge-local commissioning item (inverter or source).
//
// Einheitsmodell Stufe 2 completed it: until then it named WHAT a device is
// (role/brand/model/label) but never HOW it is reached, so the cloud could show
// the box's commissioning Ist but could not take it over as its own Soll - a
// takeover derived from an incomplete Ist would have had to GUESS the address of
// a live plant's read path. The fields below are the missing half, and they are
// exactly the ones sources.Source / inverter.Selection persist, so the Soll the
// cloud writes back re-derives byte-identically to what already runs.
//
// ADDITIVE in both directions: an older cloud ignores the new fields, and an
// older box simply omits them - which the cloud must read as "takeover not
// possible yet", never as "this device has no connection".
type LocalSetupEntry struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"` // inverter | source
	Role  string `json:"role,omitempty"`
	Brand string `json:"brand,omitempty"`
	Model string `json:"model,omitempty"`
	Label string `json:"label,omitempty"`

	// Family is the register-map key the Layer-1 self-wiring routes on. It is
	// reported even though it is derivable from brand+model, because the box's
	// OWN catalog decided it - and that decision is what the cloud must mirror.
	Family string `json:"family,omitempty"`
	// Communication is the transport (solarman_v5 / modbus_tcp / ...). Part of
	// the source identity (sources.DeterministicID), so it must travel.
	Communication string `json:"communication,omitempty"`
	// Connection carries the transport fields VERBATIM as the box persists them
	// (an inverter.Connection object). It stays json.RawMessage on purpose - the
	// entities.Entity.Driver precedent: the field list lives in exactly ONE place
	// (inverter.Connection), so a transport field added there rides along without
	// a second mapping table to forget, and the bytes are not reshaped on the way.
	Connection json.RawMessage `json:"connection,omitempty"`
	// IntervalS / CapacityKwp / RegistryUnitID are the source's master data.
	// They are NOT part of the transport identity, but they ARE part of what the
	// box runs: the interval is the poll cadence, the kWp widens the physical
	// plausibility envelope, and the registry unit id is the operator's MaStR
	// reference. Losing one of them in a takeover would be a silent downgrade.
	IntervalS      int     `json:"interval_s,omitempty"`
	CapacityKwp    float64 `json:"capacity_kwp,omitempty"`
	RegistryUnitID string  `json:"registry_unit_id,omitempty"`
}

// NetworkSummary is the additive status-heartbeat block answering the ONE
// question the box could never answer about itself: under which address is it
// reachable in the customer's network (Anlagen-Zentrale Stufe 2, Captain-Entscheid
// D5 - "ja, additives Feld, NUR Anzeige")?
//
// ⚠ It reports what is PROVEN, not what is convenient. `Host` is an address a
// browser demonstrably reached the local web app on (the HTTP Host header,
// which Docker's DNAT cannot rewrite); `IP`/`Iface` are the box's own
// interface address and are present ONLY on a non-containerized install -
// inside the container that address is the bridge address, useless to a
// customer and therefore a fabricated answer. See internal/netinfo.
//
// A box that knows nothing sends NO block at all, so the portal keeps its
// honest "your box does not report this yet" instead of an empty claim.
type NetworkSummary struct {
	// ReportedAt is when the edge assembled this view (RFC 3339).
	ReportedAt string `json:"reported_at"`
	// LANHost is the endpoint of the box on the CUSTOMER LAN, including its
	// published web port. The Docker installer detects/configures it outside
	// the bridge container; Edge Light detects it itself on the router by the
	// rule of the device search (default route, never a tunnel). A later
	// service visit over a VPN cannot replace it.
	LANHost string `json:"lan_host,omitempty"`
	// Host is the proven address VERBATIM, port included (the port is part of
	// what a human types). It is retained as fallback evidence for older/manual
	// deployments; it may name a service VPN and therefore never outranks
	// LANHost in the cloud.
	Host string `json:"host,omitempty"`
	// SeenAt is when that address last worked (RFC 3339); it travels WITH Host.
	SeenAt string `json:"seen_at,omitempty"`
	// IP / Iface: the own interface address, non-containerized installs only.
	IP    string `json:"ip,omitempty"`
	Iface string `json:"iface,omitempty"`
	// LinkKind is how Edge Light currently reaches the customer's router
	// (Konzept vp-edge-light-wlan, E1=B): "kabel" (the WAN cable) or "wlan"
	// (the vp_wlan client). "" (omitted) on the Docker box, which has no such
	// choice, or when Edge Light has not set up either yet.
	LinkKind string `json:"link_kind,omitempty"`
	// SignalDbm is the WLAN signal strength Edge Light itself measured
	// (wlan-anschluss.sh status); present only alongside LinkKind == "wlan".
	SignalDbm *int `json:"signal_dbm,omitempty"`
	// Wartung is what Edge Light's key fetcher of the maintenance tunnel
	// (schluessel-holen.sh) last recorded - "Tunnel-Gesundheit ehrlich melden"
	// (Seegmüller edge-cyhchfr, 07.12.2026): a WireGuard handshake alone does
	// not prove the box can be reached through the tunnel. nil (omitted) on
	// every box without that fetcher (Docker box, Edge Industrie, a box
	// without service-tunnel.sh).
	Wartung *WartungStand `json:"wartung,omitempty"`
}

// WartungStand is the key fetcher's own view, in seconds of box UPTIME (the
// fetcher keeps no wall-clock time; the cloud converts with its own clock).
type WartungStand struct {
	// LaufzeitS is the box uptime when this heartbeat was assembled.
	LaufzeitS int64 `json:"laufzeit_s"`
	// AntwortVorS is how long ago the maintenance server last gave the fetcher
	// a valid answer; nil = none since the box started (never 0 for "none").
	AntwortVorS *int64 `json:"antwort_vor_s,omitempty"`
	// Grund is the fetcher's reason why its last request got no valid answer
	// ("" = the last one worked). It names route and server, never a key.
	Grund string `json:"grund,omitempty"`
}

// SourcesSummary is the additive status-heartbeat block reporting the
// edge-authoritative PER-MEASUREMENT-POINT Ist: the primary inverter plus every
// configured additional source with its LATEST reading and freshness. It exists
// so the cloud can show WHY the composite PV is what it is - a multi-inverter
// site's portal PV ("39,0 kW") is the sum of several devices, and before this
// the only place to see the parts was the edge's own :8484 page.
//
// It rides the STATUS channel, never telemetry: the composite site reading on
// the telemetry topic is unchanged, this is pure added visibility. Bounded by
// maxSourceEntries so a misconfigured device can never inflate the heartbeat.
type SourcesSummary struct {
	// ReportedAt is when the edge assembled this view (RFC 3339).
	ReportedAt string `json:"reported_at"`
	// Entries are the primary inverter first, then the configured sources in
	// their persisted order. Never nil when the block is present.
	Entries []SourceEntry `json:"entries"`
}

// maxSourceEntries bounds the per-source block (a handful of sources per site;
// the portal breakdown is a calm one-liner, not a table).
const maxSourceEntries = 16

// SourceEntry is one measurement point's live Ist for the cloud breakdown.
// Absent measurements stay ABSENT (nil), never a fabricated 0 - the
// drop-don't-fabricate discipline the whole edge follows.
type SourceEntry struct {
	ID   string `json:"id"`
	Kind string `json:"kind"` // primary | source
	// Role is the source role (pv-generation | grid-meter | consumer); empty
	// for the primary inverter, whose role is implied.
	Role  string `json:"role,omitempty"`
	Label string `json:"label,omitempty"`
	Brand string `json:"brand,omitempty"`
	Model string `json:"model,omitempty"`
	// PvKw / PowerKw / LoadKw are the point's own latest measured values
	// (PowerKw signed, +import/-export).
	PvKw    *float64 `json:"pv_kw,omitempty"`
	PowerKw *float64 `json:"power_kw,omitempty"`
	LoadKw  *float64 `json:"load_kw,omitempty"`
	// Health: ok = a reading inside the point's freshness window |
	// stale = had a reading, none recently | never = nothing since boot.
	Health string `json:"health"`
	// ReadAt is when the latest reading arrived (RFC 3339); empty for never.
	ReadAt string `json:"read_at,omitempty"`
	// Bms is what THIS device reported about a battery coupled to it over CAN
	// (the Deye BMS block 0x00D2..0x00DF, P4), keyed by the `bms_*` channel
	// names Layer 1 decodes: bms_soc_pct, bms_voltage_v, bms_current_a, the
	// charge/discharge limits, the alarm/fault codes and bms_type.
	//
	// ADDITIVE and rare: absent on every plant without such a coupling (an
	// all-zero BMS block is the documented "no coupling" signature and produces
	// no channel at all), and absent on every device that is not a Deye hybrid.
	// It rides the SAME status channel as the rest of this block - pure added
	// visibility, read at the same moment as ReadAt, decided by nobody.
	Bms map[string]float64 `json:"bms,omitempty"`
}

// ChargersSummary is the additive status-heartbeat block reporting the site's
// OCPP charge points and the load-management budget they share (Stufe 3 of the
// Lastmanagement concept, `vp-ocpp-lastmgmt-konzept-w4` §5.3). It is the EIGHTH
// sibling block on the status topic and, like every one before it, pure added
// VISIBILITY: the cloud sees what the box decided, it never decides.
//
// ⚠ The block is the box's OWN view, verbatim. Budget, allocation, the safe
// default and every German sentence are written ONCE, in internal/lastmgmt, and
// only repeated here - the :8484 card and the portal must never word the same
// verdict differently, and only the box knows the numbers behind it.
//
// A box with no charge points sends NO block at all, so a plant without a
// charging station keeps a byte-identical heartbeat. Bounded by
// maxChargerEntries / maxChargerConnectors so a misconfigured plant can never
// inflate the heartbeat.
type ChargersSummary struct {
	ControlStatus json.RawMessage `json:"control_status,omitempty"`
	// ReportedAt is when the edge assembled this view (RFC 3339).
	ReportedAt string `json:"reported_at"`

	// --- the site half: the budget every station shares ---

	// Enabled mirrors VP_OCPP_ENABLED (the server), ControlEnabled whether the
	// LIVE allocation may be written at all. They are DIFFERENT gates: without
	// the second the plant runs on n x safe default, which is safe but not
	// optimised - and ControlNote says so, because a refusal nobody can see is
	// a riddle.
	Enabled        bool   `json:"enabled"`
	ControlEnabled bool   `json:"control_enabled"`
	ControlNote    string `json:"control_note,omitempty"`

	// OcppPort / URLPath are what a station dials: ws://<box>:<port><path>/<id>.
	// The cloud has known the box's LAN address since D5 but not these two, so
	// its "Säule anbinden" assistant had to spell out a default instead of the
	// real endpoint.
	//
	// ⚠ Both are OMITTED while the server is not listening. There is nothing to
	// dial then, and naming a port nobody answers on is worse than naming none -
	// the surface falls back to its honest default sentence.
	OcppPort int    `json:"ocpp_port,omitempty"`
	URLPath  string `json:"url_path,omitempty"`

	// GridLimitKw is the maintained Anschlussgrenze, MarginPct the safety
	// margin taken FROM it, MinPowerKw the allocation floor below which nothing
	// is granted (pausing beats starving).
	GridLimitKw float64 `json:"grid_limit_kw"`
	MarginPct   float64 `json:"margin_pct"`
	MinPowerKw  float64 `json:"min_power_kw"`
	// BudgetKw is what may be handed to vehicles right now, AllocatedKw what
	// the current plan granted, ReservedKw what is held back for stations the
	// box cannot reach (they hold their own default and their cars may take
	// it - "blind never means unlimited", the import twin of the export guard).
	BudgetKw    float64 `json:"budget_kw"`
	AllocatedKw float64 `json:"allocated_kw"`
	ReservedKw  float64 `json:"reserved_kw,omitempty"`
	// MeasuredKw is what the stations REPORT drawing. nil = not one connector
	// reported a measurement - never a fabricated 0.
	MeasuredKw *float64 `json:"measured_kw,omitempty"`
	// SiteLoadKw / SiteGridKw are the rest of the site and the newest measured
	// grid power the budget was formed from (Stufe 2). Both nil while the
	// budget is static or blind - never a fabricated measurement.
	SiteLoadKw *float64 `json:"site_load_kw,omitempty"`
	SiteGridKw *float64 `json:"site_grid_kw,omitempty"`
	// BudgetMode is the machine-readable stage (statisch | gemessen | haelt |
	// zieht_zusammen | sicherheitsbudget) and BudgetNote its German sentence.
	// BudgetBlind is true whenever the budget was NOT formed from a fresh
	// measurement.
	BudgetMode  string `json:"budget_mode,omitempty"`
	BudgetNote  string `json:"budget_note,omitempty"`
	BudgetBlind bool   `json:"budget_blind,omitempty"`
	// EffLimitKw is the connection limit actually in force (the maintained one
	// or the observed §14a envelope, whichever is tighter).
	EffLimitKw float64 `json:"eff_limit_kw,omitempty"`

	// SafeDefaultKw is the per-connector emergency limit currently installed in
	// the stations, with the terms it was derived from so a surface can show
	// the customer the sum instead of a bare number.
	SafeDefaultKw   float64 `json:"safe_default_kw"`
	SafeDefaultNote string  `json:"safe_default_note,omitempty"`
	// SafeDefaultHolds is the invariant itself: connectors x default + the
	// worst building load ever measured stays under the connection limit. A
	// false here is a SITE fact no charging default can repair, and it must
	// reach the cloud - saying "holds" would be a comfortable lie about a
	// customer's fuse.
	SafeDefaultHolds bool    `json:"safe_default_holds"`
	SafeWorstCaseKw  float64 `json:"safe_worst_case_kw,omitempty"`
	MaxHouseLoadKw   float64 `json:"max_house_load_kw,omitempty"`
	ConnectorCount   int     `json:"connector_count"`

	// --- Stufe 4: the SOURCE lane (PV-Überschussladen) ---
	//
	// It is the customer's ECONOMIC choice ("woher kommt der Strom?") and it
	// can only ever NARROW what the connection allows. Both figures travel so
	// a portal can show them TOGETHER: a plant throttled at a free connection
	// would otherwise read like a defect.

	// SurplusPolicy / StoragePriority echo the choice in force
	// (nur_sonne | sonne_zuerst | schnell / speicher_vor_auto |
	// auto_vor_speicher). Empty = an older edge that has no source lane.
	SurplusPolicy   string `json:"surplus_policy,omitempty"`
	StoragePriority string `json:"storage_priority,omitempty"`
	// SurplusActive is false when there is NO source cap at all.
	SurplusActive bool `json:"surplus_active,omitempty"`
	// SurplusKw is the cap in force; nil while inactive - never a 0 that would
	// read as "the sun offers nothing".
	SurplusKw *float64 `json:"surplus_kw,omitempty"`
	// SurplusMode / SurplusNote are the machine word (aus | gemessen |
	// nicht_belegbar) and the German sentence, written ONCE on the box.
	SurplusMode  string `json:"surplus_mode,omitempty"`
	SurplusNote  string `json:"surplus_note,omitempty"`
	SurplusBlind bool   `json:"surplus_blind,omitempty"`
	// SurplusTotalKw is the WHOLE measured surplus before anybody took it,
	// SurplusBatteryKw what the storage is measured taking. nil without a
	// fresh measurement.
	SurplusTotalKw   *float64 `json:"surplus_total_kw,omitempty"`
	SurplusBatteryKw *float64 `json:"surplus_battery_kw,omitempty"`
	// SourceAllocatedKw is how much of the allocation the sun is covering - a
	// STANDORT statement, never a per-vehicle solar quota (electricity is not
	// labelled at the hub).
	SourceAllocatedKw float64 `json:"source_allocated_kw,omitempty"`

	// --- „Sonne + Speicher" (2026-10-06, ADDITIVE) ---
	//
	// What the box does with the cloud's battery floor right now: whether it
	// releases battery energy to cars on that source, how much (kW beyond the
	// sun), against which floor and which MEASURED SoC, and the stage with its
	// German sentence. Every number is nil when it is not known - never a 0.
	// Absent mode = an older edge, or no station runs the source.
	StorageReleaseActive   bool     `json:"storage_release_active,omitempty"`
	StorageReleaseKw       *float64 `json:"storage_release_kw,omitempty"`
	StorageReleaseFloorPct *float64 `json:"storage_release_floor_soc_pct,omitempty"`
	StorageReleaseSocPct   *float64 `json:"storage_release_soc_pct,omitempty"`
	StorageReleaseMode     string   `json:"storage_release_mode,omitempty"`
	StorageReleaseNote     string   `json:"storage_release_note,omitempty"`

	// Chargers are the registered charge points, id-sorted. Never nil when the
	// block is present.
	Chargers []ChargerEntry `json:"chargers"`

	// Rejected are the charge points refused in the last 24 h because their
	// identity is not on the allowlist (docs/contracts/ocpp-klopft-an.md),
	// newest first, at most 16. [] = the box reports that none knocked; the
	// block also goes out for a knock alone, with an empty Chargers list -
	// otherwise the FIRST station of a plant would stay invisible.
	Rejected []geraetesuche.KlopftAn `json:"rejected"`
}

// maxChargerEntries / maxChargerConnectors bound the block. A charging park of
// this size is far beyond anything one box manages; the caps exist so a
// misconfigured allowlist cannot inflate every heartbeat.
const (
	maxChargerEntries    = 16
	maxChargerConnectors = 8
)

// ChargerEntry is one charge point. Vendor / Model / Firmware are the station's
// OWN words, recorded and DISPLAYED only - the herstellerneutral rule (concept
// §0, VERBINDLICH): no mechanism anywhere branches on them.
type ChargerEntry struct {
	ID        string `json:"id"`
	Label     string `json:"label,omitempty"`
	Priority  bool   `json:"priority,omitempty"`
	Connected bool   `json:"connected"`
	Vendor    string `json:"vendor,omitempty"`
	Model     string `json:"model,omitempty"`
	Firmware  string `json:"firmware,omitempty"`
	// Serial is the station's own serial number (OCPP BootNotification), a
	// display value like the three above; the cloud uses it only to recognise
	// the same physical wallbox re-added under a new ID.
	Serial string `json:"serial,omitempty"`
	// Ready is true once the two PERMANENT profiles (station cap + safe
	// default) are installed; Note names the reason when they are not - never
	// an unexplained "not ready".
	Ready bool   `json:"ready"`
	Note  string `json:"note,omitempty"`
	// NoteCode is the machine word beside Note (additive; the portal reads
	// only this one). It is present exactly when Note is.
	NoteCode string `json:"note_code,omitempty"`
	// LastSeen is the newest message of ANY kind from this station (RFC 3339);
	// empty = it has never spoken to this box.
	LastSeen string `json:"last_seen,omitempty"`
	// Connection is WHERE this station hangs - "haus" (behind the house
	// connection) or "eigen" (its own grid connection / meter). Cockpit Phase 1
	// / C1, additive.
	//
	// ⚠ It sits on the STATION, not on each plug - a deliberate deviation from
	// the concept's wording ("Felder je Stecker"): a charge point has ONE grid
	// connection, so repeating it per plug would be the same fact stored N
	// times, and two plugs of one station could then contradict each other.
	//
	// ⚠ EMPTY means "an older box said nothing", NOT "haus": only a box that
	// knows the field reports it, and a cloud that resolved silence to "haus"
	// would claim a plant is house-side that nobody ever asked about.
	Connection string `json:"connection,omitempty"`
	// Source / MinKw / StorageRelease ECHO the lane the box applies to this
	// station (Konzept k1 „Gewählt ist nicht geladen", Regel 4; contract
	// docs/contracts/ladepunkt-quelle-echo.md, additive). The cloud compares
	// them with the customer's wish to say „Box hat übernommen".
	//
	// ⚠ ABSENT Source = an older box (or no known lane): "not confirmed",
	// never "confirmed". With a Source, StorageRelease is always present
	// (explicit false); MinKw only next to "sonne_zuerst" with an own minimum.
	Source         string                  `json:"source,omitempty"`
	MinKw          *float64                `json:"min_kw,omitempty"`
	StorageRelease *bool                   `json:"storage_release,omitempty"`
	Connectors     []ChargerConnectorEntry `json:"connectors,omitempty"`
}

// ChargerConnectorEntry is one plug: one vehicle, one claimant on the budget.
type ChargerConnectorEntry struct {
	ID     int    `json:"id"`
	Status string `json:"status,omitempty"`
	// Charging reports whether this plug claims budget right now.
	Charging bool `json:"charging"`
	// AllocatedKw is what the load management granted (0 while paused);
	// nil = this plug is not part of the current decision at all.
	AllocatedKw *float64 `json:"allocated_kw,omitempty"`
	// Reason is the allocator's machine word and ReasonText its German
	// sentence - both from internal/lastmgmt, never re-worded here.
	Reason     string `json:"reason,omitempty"`
	ReasonText string `json:"reason_text,omitempty"`
	// NeedKw is the surplus (kW) this plug needs before „Nur Sonnenstrom" may
	// start it, beside Reason kein_ueberschuss; absent = not waiting for sun.
	// Reporting only: it changes no allocation and no limit.
	NeedKw float64 `json:"need_kw,omitempty"`
	// NextTurn is when a waiting plug is estimated to get its turn (RFC 3339);
	// empty = not computable, and then the surface must say nothing.
	NextTurn string `json:"next_turn,omitempty"`
	// PowerKw / EnergyKwh / SocPct are what the station MEASURED. Absent =
	// not reported, never a fabricated 0.
	PowerKw   *float64 `json:"power_kw,omitempty"`
	EnergyKwh *float64 `json:"energy_kwh,omitempty"`
	SocPct    *float64 `json:"soc_pct,omitempty"`
	// CommandStatus is the station's own answer to the last limit, Readback the
	// GetCompositeSchedule verdict (ok | abweichend | unbekannt): an accepted
	// command is not a command in force (the PR-280 lesson on OCPP).
	CommandStatus string `json:"command_status,omitempty"`
	Readback      string `json:"readback,omitempty"`
	ReadbackNote  string `json:"readback_note,omitempty"`
	// SessionSince is when the running transaction started (RFC 3339); empty =
	// no session on this plug.
	SessionSince string `json:"session_since,omitempty"`
	// SessionKwh is the RUNNING session's own delivered energy (Cockpit
	// Phase 1 / E2, additive): EnergyKwh is a CUMULATIVE register, so the
	// balance of THIS charge is only derivable on the box, which is the one
	// place that also knows the register reading at StartTransaction. Absent =
	// no session / no register / a register that moved backwards.
	SessionKwh *float64 `json:"session_kwh,omitempty"`
	// MeteredAt is when the station last reported MeterValues for this plug
	// (RFC 3339, additive). It is the AGE of PowerKw/EnergyKwh/SocPct: without
	// it the cloud cannot tell a live kilowatt from one that stopped moving
	// half an hour ago, and a surface that shows the latter as current is
	// lying. Empty = never metered.
	MeteredAt string `json:"metered_at,omitempty"`
	// TagRef is the PSEUDONYM of the card that started the running session
	// (Verbrauchsmanagement v1 / P7): `tagref_` + HMAC-SHA256 with this box's
	// own privacy key. It is what makes a vehicle profile addressable at all -
	// the cloud cannot compute it (it has no box key) and must be told.
	//
	// ⚠ It is NOT the reference the cloud stores for OCPP transactions. That
	// one is re-HMACed with a cloud-wide pepper on ingest, so the same card
	// carries two different pseudonyms in two different tables. They are
	// deliberately never joined; a profile keyed on the journal's value would
	// never match a session.
	//
	// Empty = no session, or a station that authorised without a tag - never a
	// fabricated one.
	TagRef string `json:"tag_ref,omitempty"`
	// Boost is true while this plug's „Jetzt voll laden" is running: the value
	// was formed WITHOUT the source cap and may contain grid power. The cloud
	// SAYS so - a full charge nobody asked for would be a silent break of the
	// customer's own priority.
	Boost bool `json:"boost,omitempty"`
	// HandPaused is true while this plug's „Laden pausieren" holds (W-10,
	// additive): the pause outlives a box restart now, and the cloud learns it
	// from the box instead of guessing it from the reason word.
	HandPaused bool `json:"hand_paused,omitempty"`
	// LimitIgnored: the plug does not keep its charging limit and the load
	// management counts its measured draw. Absent = no such finding, or an
	// older box (docs/contracts/ocpp-chargers-gruende.md).
	LimitIgnored bool `json:"limit_ignored,omitempty"`
}

// ConsumersSummary is the additive status-heartbeat block reporting the edge
// runtime state of every CONTROLLABLE consumer entity (Verbrauchssteuerung
// Inkrement 3, D9/§15.1): per entity {state, reason_code, actual_kw,
// confirmed, requirement_progress}. Keys are entity ids. A device without
// consumer entities sends NO block (the heartbeat stays byte-identical); the
// cloud ingests it with its OWN sibling listener and discards unknown state/
// reason words instead of storing them.
// RegisterWritesSummary is the additive `register_writes` heartbeat block: the
// box's OWN audit of one-shot installer-register writes, reported so the cloud
// journal shows a write that was made AT THE DEVICE too (Konzept
// vp-reg-schreib-konzept-p8, Captain-Entscheid D6).
//
// ⚠ It closes the "two truths about one operation" gap the concept names (§2.9
// point 7): the box's book and the cloud's book are correlated by `request_id`,
// and without this uplink a local write existed in ONE of them only - the
// Befehle-Seite would have had to say "Vor-Ort-Schreibvorgaenge erscheinen hier
// nicht". The cloud dedupes on (request_id, event), so re-reporting the same
// entry in every heartbeat is a no-op, and a PORTAL-triggered write - which the
// cloud already recorded - simply matches what is there.
//
// Bounded and short-lived on purpose: only the newest few entries of the last
// day travel, so a normal heartbeat carries NO block at all (an installer write
// is a rare, deliberate act).
type RegisterWritesSummary struct {
	// ReportedAt is when the edge assembled this view (RFC 3339).
	ReportedAt string `json:"reported_at"`
	// Entries are the newest first. Never nil when the block is present.
	Entries []RegisterWriteEntry `json:"entries"`
}

// RegisterWriteEntry is ONE audited write. Before/After are POINTERS: "not
// read" and "read as 0" are different facts, and 0 is a legitimate value of a
// feed-in limit ("may not feed in at all").
type RegisterWriteEntry struct {
	RequestID string `json:"request_id"`
	At        string `json:"at"`
	// Register is the operator-facing spelling the box recorded ("0x00e7") -
	// verbatim, so the cloud journal shows what the device's own book shows.
	Register  string `json:"register"`
	Before    *int   `json:"before,omitempty"`
	Requested int    `json:"requested"`
	After     *int   `json:"after,omitempty"`
	// Result is the box's own outcome word (dry_run|applied|mismatch|failed|
	// precondition); Message carries its German sentence.
	Result  string `json:"result"`
	Message string `json:"message,omitempty"`
	// Source names WHICH trigger asked - the local maintenance access or the
	// portal. The cloud maps it onto its own two-value vocabulary.
	Source string `json:"source"`
}

type ConsumersSummary map[string]ConsumerRuntime

// ConsumerRuntime is one consumer entity's edge runtime state.
type ConsumerRuntime struct {
	// State is from the §14.13 vocabulary. The edge only ever claims what it
	// can know: running_forced | running_optimized | running_manual (a
	// human's own "Von Hand" override, never the plan's claim) | clamped |
	// waiting | offline (device had telemetry, went silent).
	State string `json:"state"`
	// ReasonCode is from the §15 vocabulary incl. the cycle-guard extension
	// (guard_min_on | guard_min_off | guard_max_starts | guard_ramp |
	// guard_rated_power | readback_mismatch | device_offline | plan_stale)
	// and the Inkrement-6 deadline fallback (flex_deadline_fallback: the
	// device started the flexible task itself so the deadline holds).
	// Empty = no notable reason.
	ReasonCode string `json:"reason_code,omitempty"`
	// ReasonUntil is when a Mindestlauf/Mindestpause hold ends by itself
	// (RFC 3339), so the portal can say "schaltet um HH:MM" (vp-schalten-3s).
	// Absent without such a hold or without a known end.
	ReasonUntil string `json:"reason_until,omitempty"`
	// ActualKw is the entity's own MEASURED power (fresh local telemetry);
	// absent when the device never/staleley reports - never a fabricated 0.
	ActualKw *float64 `json:"actual_kw,omitempty"`
	// Confirmed is the latest readback verdict (nil = no readback evidence -
	// "Ausführung nicht bestätigt" territory, never claimed).
	Confirmed *bool `json:"confirmed,omitempty"`
	// RequirementProgress is the edge view of the running day (measured
	// commanded runtime + starts; the cloud-side fulfilment ledger keys on
	// telemetry, this is the device's own honest counter).
	RequirementProgress *ConsumerRequirementProgress `json:"requirement_progress,omitempty"`
	// Stage is set only for a consumer switched in STAGES over an output set
	// (a heating rod per phase, docs/contracts/v2/heizstab-shelly.md): the
	// commanded and the CONFIRMED stage with their kW - the evidence the
	// ledger counts instead of "rated power x time". Additive; absent for
	// every other consumer.
	Stage *ConsumerStage `json:"stage,omitempty"`
	// Heizstab is the box's heating-rod controller verdict (internal/
	// heizstab, docs/contracts/v2/heizstab-regler.md): the stage it wants, why,
	// the surplus it sees and when a higher stage may start. Additive; absent
	// for every consumer without the controller block.
	Heizstab *ConsumerHeizstab `json:"heizstab,omitempty"`
	// Trace is the Schaltspur of the latest manual override of this consumer
	// (docs/contracts/v2/schaltspur.md, vp-schalten-3s): its request_id and
	// the box's own timestamps. Additive; absent without a recent override.
	Trace *ConsumerTrace `json:"trace,omitempty"`
}

// ConsumerTrace is one manual override's path through the box, in the box's
// own clock (RFC 3339, milliseconds). An empty time means the step did not
// happen (e.g. a guard held the wish, so nothing was written) - never "at once".
type ConsumerTrace struct {
	RequestID  string `json:"request_id"`
	ReceivedAt string `json:"received_at,omitempty"`
	AdmittedAt string `json:"admitted_at,omitempty"`
	WrittenAt  string `json:"written_at,omitempty"`
	ReadBackAt string `json:"read_back_at,omitempty"`
	// Outcome: written | unchanged | held | failed | withdrawn.
	Outcome    string `json:"outcome,omitempty"`
	ReasonCode string `json:"reason_code,omitempty"`
}

// ConsumerHeizstab is the controller's view of one heating rod.
type ConsumerHeizstab struct {
	Stufe     int     `json:"stufe"`
	Ausgaenge int     `json:"ausgaenge"`
	Kw        float64 `json:"kw"`
	Code      string  `json:"code"`
	Grund     string  `json:"grund"`
	// VerfuegbarKw is the surplus the rod may use; absent while blind.
	VerfuegbarKw *float64 `json:"verfuegbar_kw,omitempty"`
	// HoeherAb is the earliest moment a higher stage may start (RFC 3339);
	// absent = now or not applicable.
	HoeherAb string `json:"hoeher_ab,omitempty"`
	// Seit is when the controller last changed the stage (RFC 3339).
	Seit string `json:"seit,omitempty"`
}

// ConsumerStage is the stage view of a consumer switched over an output set.
type ConsumerStage struct {
	// Commanded is the number of outputs the executor lets run, CommandedKw
	// their elements' power.
	Commanded   int     `json:"commanded"`
	CommandedKw float64 `json:"commanded_kw"`
	// Confirmed/ConfirmedKw is what the device REPORTS (outputs on and their
	// power); absent while any output is unread - unknown is never "off".
	Confirmed   *int     `json:"confirmed,omitempty"`
	ConfirmedKw *float64 `json:"confirmed_kw,omitempty"`
	// OutputsOn names the outputs reported on (Shelly ids).
	OutputsOn []int `json:"outputs_on,omitempty"`
	// MismatchSince is when the oldest still-running deviation of an output
	// from its command began (RFC 3339); absent = every output as commanded.
	MismatchSince string `json:"mismatch_since,omitempty"`
	// At is when the stage was read (RFC 3339).
	At string `json:"at"`
}

// ConsumerRequirementProgress carries the edge's per-day counters.
type ConsumerRequirementProgress struct {
	RuntimeSecondsToday int `json:"runtime_seconds_today"`
	StartsToday         int `json:"starts_today"`
}

// EntityArbitration is one entity's decision summary in the heartbeat.
type EntityArbitration struct {
	// Holder is the holder's source kind ("" = registry failsafe).
	Holder string `json:"holder,omitempty"`
	// Source is the command-topic vocabulary: plan | desired | failsafe.
	Source string `json:"source,omitempty"`
	// GrantedSetpointKw echoes the granted setpoint when one is commanded.
	GrantedSetpointKw *float64 `json:"granted_setpoint_kw,omitempty"`
	// AllMatch is the latest per-entity readback verdict (nil = none yet).
	AllMatch *bool `json:"all_match,omitempty"`
}

// The OTA update states (scout vp-ota-rollout-h4 §5). Stufe 0 only ever
// reports Idle - the rest is the vocabulary the later stages fill in, declared
// here so cloud and edge speak ONE language from the first heartbeat on.
const (
	UpdateStateIdle        = "idle"
	UpdateStateVerifying   = "verifying"
	UpdateStateDeferred    = "deferred"
	UpdateStateDownloading = "downloading"
	UpdateStateApplying    = "applying"
	UpdateStateSelfTest    = "self_test"
	UpdateStateSucceeded   = "succeeded"
	UpdateStateFailed      = "failed"
	UpdateStateRolledBack  = "rolled_back"
)

// UpdateBackendCompose is the apply backend of today's fleet: docker compose
// (the boxes are updated by update.sh). The field exists from Stufe 0 on
// because the contract is deliberately runtime-agnostic - a podman/quadlet or
// Mender box reports its own backend and nothing above it changes.
const UpdateBackendCompose = "compose"

// UpdateBackendLight is Edge Light's backend: one program per architecture,
// fetched at boot (edge-light/docs/boot-und-updates.md). The box type reports
// it from its own build (UpdateBackend).
const UpdateBackendLight = "light"

// UpdateBackendIndustrie is Edge Industrie's backend (WAGO PFC200): the same
// program update as Edge Light, a release line of its own.
const UpdateBackendIndustrie = "industrie"

// UpdateSummary is the additive `update` block of the status heartbeat (scout
// vp-ota-rollout-h4 §5), the device's own answer to "what am I running and
// what am I doing about it".
//
// **Honesty over completeness.** Stufe 0 fills only what the box can actually
// know: the backend, the version it is running (verbatim as stamped), and
// state=idle. Everything else stays ABSENT rather than invented:
//
//   - CurrentSeq/TargetSeq/Target/Channel need the cloud's release register and
//     a target assignment - neither exists on the device before Stufe 2.
//   - LastKnownGood needs an update to have been applied and committed once;
//     a box that never updated has no last-known-good, and claiming the
//     current version as one would fabricate a rollback target.
//
// Reason is MANDATORY (German) for deferred/failed/rolled_back once those
// states exist - a red state that cannot say why is only an alarm.
type UpdateSummary struct {
	Backend       string `json:"backend"`
	Current       string `json:"current,omitempty"`
	CurrentSeq    *int64 `json:"current_seq,omitempty"`
	Target        string `json:"target,omitempty"`
	TargetSeq     *int64 `json:"target_seq,omitempty"`
	State         string `json:"state"`
	Reason        string `json:"reason,omitempty"`
	LastKnownGood string `json:"last_known_good,omitempty"`
	// TargetVerdict is the VERIFIER's own verdict on the assigned release
	// (ok | deferred | rejected), added in OTA Stufe 2. Absent = no assignment.
	//
	// It stands NEXT TO State because they answer different questions: State
	// is the state of the APPLICATION, TargetVerdict the state of the CHECK.
	// In this stage "verified, waiting for a human" and "valid but not for this
	// device" are both State=deferred - only this field separates them
	// machine-readably, so no surface has to grep the German reason.
	TargetVerdict string `json:"target_verdict,omitempty"`
	// Blocker is the MACHINE-READABLE name of a STANDING block
	// (`otaapply.Blocker*`: neutralzeit, platte, interlock, kern_still, …),
	// additive since the admin-UX rework.
	//
	// PR #331 deliberately kept it on the device („kein Schema, kein DTO") and
	// let the German Reason carry the whole statement. That was the right call
	// for a log line and the wrong one for a fleet: cloud-side a T-guard halt
	// was indistinguishable from „the assignment is on its way" and landed in
	// the BUSY tone „ausstehend" - a standing block looked like progress.
	//
	// It travels NEXT TO Reason for the same reason TargetVerdict travels next
	// to State: so no surface has to grep a German sentence for keywords. The
	// sentence stays the statement; this is the LEVER's name.
	//
	// ABSENT means „no standing block reported" - it is emitted only while the
	// sidecar really blocks, so an older cloud simply ignores an extra field
	// and this box behaves exactly as before.
	Blocker string `json:"blocker,omitempty"`
	// Trust is the device's VERTRAUENS-IDENTITAET (OTA Stufe 4 „Politur"):
	// against which baked root does this build check, and which release keys
	// does it currently accept? nil = an older edge that does not report it.
	//
	// It is what finally makes the TOFU crossover and a key rotation
	// OBSERVABLE fleet-wide instead of a hand-kept list: „does this box carry
	// a key-bearing image at all" is `root_key_ids` non-empty, and „has this
	// box seen the new trust set yet" is `trust_set_generated_at`/
	// `trust_set_key_ids`.
	//
	// ABSENT and EMPTY mean different things on purpose - see TrustSummary.
	Trust *TrustSummary `json:"trust,omitempty"`
	// Geraet is WHAT the box runs on (Geraete & Updates G8, contract
	// docs/contracts/v2/box-geraet.md): the device model as the device states it
	// (OpenWrt sysinfo, device tree, the Pi's cpuinfo line, DMI - never guessed),
	// the architecture of THIS program, and for Edge Light the loader state.
	// nil = an older box, or the detection did not run (tests) - additive, an
	// older cloud ignores it.
	Geraet *GeraetSummary `json:"geraet,omitempty"`
}

// GeraetSummary is update.geraet (Geraete & Updates G8).
type GeraetSummary struct {
	// Modell is the device's own model statement, normalised; omitted when
	// no source could be read (never a placeholder like "Default string").
	Modell string `json:"modell,omitempty"`
	// Arch is runtime.GOARCH of the running program (amd64, arm64, mipsle, …).
	Arch string `json:"arch,omitempty"`
	// Loader is Edge Light only: LoaderUpdate when the loader knows the update
	// protocol (it sets VP_OTA_RAM_DIR, Stufe 2), LoaderFlash when it always
	// starts the version from the flash (Stufe 1). Omitted on the Docker box.
	Loader string `json:"loader,omitempty"`
	// LoaderStand is Edge Light only: the LOADER_STAND mark of the loader in
	// the flash (internal/loaderstand) - which boot.sh/init revision this box
	// actually runs, so a loader rollout is checkable from the portal instead
	// of through the maintenance tunnel. Omitted (0) on old loaders without a
	// mark and on the Docker box; additive, an older cloud ignores it.
	LoaderStand int `json:"loader_stand,omitempty"`
}

const (
	// LoaderUpdate: the Edge Light loader swaps a verified candidate (Stufe 2).
	LoaderUpdate = "update"
	// LoaderFlash: the Edge Light loader only starts the flash copy (Stufe 1).
	LoaderFlash = "flash"
)

// NeutralVerifiedSummary is one geraete-lokal gemessener Neutral-Zeit-Nachweis
// (the otaapply.NeutralRecord counterpart carried in the heartbeat).
type NeutralVerifiedSummary struct {
	Family     string `json:"family"`
	Seconds    int    `json:"seconds"`
	MeasuredAt string `json:"measured_at,omitempty"`
}

// TrustSummary is the reported trust identity (OTA Stufe 4).
//
// **The absent/empty distinction is the whole point.** A device that does not
// send the block at all is an OLDER build: the cloud says „unbekannt" and never
// „veraltet". A device that sends the block with an EMPTY `root_key_ids` is a
// build that carries the verifier but no anchor - the documented PRE-CEREMONY /
// pre-crossover state, which is honest information, not an error.
//
// The keys are reported only after the trust set VERIFIED against the baked
// root (otaverify.InspectTrust). Reporting an unverified set would let anyone
// who can write /data tell the fleet a key set no device would ever accept.
type TrustSummary struct {
	// RootKeyIDs are the key_ids of this image's BAKED root, sorted. An empty
	// (but present) array = key-less image, i.e. the crossover is still open.
	RootKeyIDs []string `json:"root_key_ids"`
	// TrustSetKeyIDs are the key_ids of the verified trust set, sorted.
	TrustSetKeyIDs []string `json:"trust_set_key_ids,omitempty"`
	// TrustSetGeneratedAt is that set's `generated_at` - the stamp a rotation
	// drill compares across the fleet.
	TrustSetGeneratedAt string `json:"trust_set_generated_at,omitempty"`
	// TrustSetSignedBy is the root key_id that actually signed it.
	TrustSetSignedBy string `json:"trust_set_signed_by,omitempty"`
	// TrustSetError is the German reason why no valid trust set is present.
	// „none placed" and „present but not ours" trigger different actions - the
	// first is an open crossover, the second an incident.
	TrustSetError string `json:"trust_set_error,omitempty"`
}

// FlowsSummary is the additive status-heartbeat block acknowledging the
// applied flow deployment set (flow-artifact.md §5). nil = flow deployment
// not wired / nothing ever deployed (block omitted).
type FlowsSummary struct {
	PaletteVersion string        `json:"palette_version,omitempty"`
	CoreVersion    string        `json:"core_version,omitempty"`
	Applied        []AppliedFlow `json:"applied"`
}

// AppliedFlow acknowledges one artifact: state active | error | unsupported.
type AppliedFlow struct {
	FlowID      string `json:"flow_id"`
	FlowVersion int    `json:"flow_version"`
	ContentHash string `json:"content_hash"`
	State       string `json:"state"`
	Detail      string `json:"detail,omitempty"`
}

// FlowNodeStatusSummary is the additive, FEATURE-FLAGGED status-heartbeat block
// carrying the per-node live state of the deployed flows (Portal v3 M5 Part C):
// the portal editor renders "erfüllt" / "EIN seit 14:02" on the node it belongs
// to. Strictly REPORTING - nothing here commands anything.
//
// It is additive and bounded exactly like SourcesSummary: an edge with the flag
// off (the default) simply omits the block, and the portal then shows channel
// values only and NO node state - never a guessed one.
type FlowNodeStatusSummary struct {
	// ReportedAt is when the edge assembled this view (RFC 3339).
	ReportedAt string `json:"reported_at"`
	// Nodes are the currently known per-node states, newest state per node.
	Nodes []FlowNodeState `json:"nodes"`
}

// maxFlowNodeStates bounds the block so a misbehaving flow cannot inflate the
// heartbeat (a customer automation is a handful of nodes).
const maxFlowNodeStates = 128

// FlowNodeState is ONE node's reported state. Absent fields stay absent.
type FlowNodeState struct {
	FlowID string `json:"flow_id"`
	NodeID string `json:"node_id"`
	// State is the vocabulary the portal maps: active | idle | error.
	State string `json:"state"`
	// Text is the node's own short status text, when it sent one.
	Text string `json:"text,omitempty"`
	// Since is when the state was entered (RFC 3339), when known.
	Since string `json:"since,omitempty"`
}

// ActiveControl is the READ-ONLY "Aktive Steuerung" view the edge :8484 page
// renders (report §7): the RESULT of the portal-composed flows, never the flow
// graph itself. It reuses the SAME facts the status heartbeat already carries -
// the applied flow deployment set (Flows) plus the per-entity arbitration
// winner (Entities) - so the edge shows "what is running and what is steering
// each entity RIGHT NOW" without ever composing. Empty (no flows, no entity
// decisions) => the page shows its honest empty state. There is NO write path.
type ActiveControl struct {
	// PaletteVersion is the running vp-palette version (from the deployer),
	// "" when flow deployment is not wired / nothing was ever deployed.
	PaletteVersion string `json:"palette_version,omitempty"`
	// Flows are the deployed @vp-flow tabs with their last ack state. Empty
	// (never nil) when nothing is deployed.
	Flows []AppliedFlow `json:"flows"`
	// Entities are the per-entity arbitration winners: only entities an active
	// holder (a flow, an override, or the plan executor) is currently steering.
	// Empty (never nil) when the arbiter commands nothing.
	Entities []ActiveControlEntity `json:"entities"`
}

// ActiveControlEntity is one entity's current arbitration winner, enriched with
// the entity's label/type so the read-only strip can name it for the customer
// (EntityArbitration alone is keyed by id and carries no label). Read-only.
type ActiveControlEntity struct {
	EntityID string `json:"entity_id"`
	Label    string `json:"label,omitempty"`
	Type     string `json:"entity_type,omitempty"`
	// Holder is the winning source kind (e.g. flow | plan | override), "" when
	// the registry failsafe runs.
	Holder string `json:"holder,omitempty"`
	// Source is the command-topic vocabulary: plan | desired | failsafe.
	Source string `json:"source,omitempty"`
	// SetpointKw echoes the granted setpoint when one is commanded.
	SetpointKw *float64 `json:"setpoint_kw,omitempty"`
	// AllMatch is the latest per-entity readback verdict (nil = none yet).
	AllMatch *bool `json:"all_match,omitempty"`
}

// BatteryControlSummary is the additive `battery_control` block of the status
// heartbeat (contract docs/contracts/speicher-steuerstand.md, vectors
// speicher-steuerstand-vectors.json): does VoltPilot COMMAND this box's
// battery, or does the box only OBSERVE it?
//
// It exists because the `control` block cannot answer that question: it rides
// only with a Layer-1 readback (controlSummary returns nil without one), so a
// box that never reads back - Edge Light with its read-only Deye - never told
// the cloud that it does not command the battery. The optimizer then planned
// every battery as commanded, including trades nobody executes.
//
// The block comes from the CORE gate (the kill-switch and the certification
// merge), never from a readback stamp, and it is omitted while no inverter is
// selected: an unknown battery is not an observed one.
type BatteryControlSummary struct {
	// State is "gesteuert" (kill-switch on AND certified: the box writes the
	// battery), "beobachtet" (kill-switch on, no model/device approval: Layer 1
	// writes nothing, the inverter regulates itself) or "not_aus" (kill-switch
	// off: the box writes neither the battery nor the wallboxes).
	State string `json:"state"`
	// ControlEnabled means exactly what `control.control_enabled` and the
	// control_enabled on edge/setpoint mean: kill-switch AND certification.
	ControlEnabled bool `json:"control_enabled"`
	// Certified is the model/device approval (env allowlist, First-Light or
	// platform register), as in `control.certified`.
	Certified bool `json:"certified"`
}

// ControlSummary is the compact inverter-control confirmation folded into the
// status heartbeat (report §5.3), so the cloud sees "Fahrplan sagt X ->
// Wechselrichter bestätigt Y" without register-level detail. Additive; the
// status heartbeat has no frozen schema, schema_version stays "1.0".
type ControlSummary struct {
	CommandedKw    *float64 `json:"commanded_kw"`
	ConfirmedKw    *float64 `json:"confirmed_kw"`
	AllMatch       bool     `json:"all_match"`
	ControlEnabled bool     `json:"control_enabled"`
	Certified      bool     `json:"certified"`
	SlotStart      string   `json:"slot_start,omitempty"`
	CheckedAt      string   `json:"checked_at"`
	MismatchRoles  []string `json:"mismatch_roles"`
	// ControlPath names WHICH Deye control surface drove the write: "remote" (the
	// Tier-2 register block 1100-1121) or "tou" (the legacy Time-of-Use synthesis).
	// Additive and informational - empty for every other adapter.
	ControlPath string `json:"control_path,omitempty"`
	// PossibleConflict surfaces the dual-controller "only-controller" awareness to
	// the cloud (additive; report §9 #6). True = a commanded register is not held
	// while actively controlling -> a second controller may be steering the inverter.
	PossibleConflict bool `json:"possible_conflict,omitempty"`
	// Execution is WHY the commanded value is what it is - see ExecutionSummary.
	// Additive; absent on an older core, and the cloud then keeps its generic
	// "the device adjusted the value" wording.
	Execution *ExecutionSummary `json:"execution,omitempty"`
	// CertSource names WHICH of the three certification sources granted control:
	// "env" (the fleet-wide allowlist), "device" (this box's First-Light grant)
	// or "platform" (the cloud model register). Empty = not certified, or an
	// older core that does not report it - so the cloud must never read an
	// absent value as a claim about the source.
	CertSource string `json:"cert_source,omitempty"`
	// PlatformCert is what the PLATFORM register says about the selected model.
	// Absent = this box has no cloud document at all, which reads "unknown" and
	// NEVER "not certified": those are different sentences, and only this field
	// lets the portal tell "a bench run is needed" from "one click is needed".
	PlatformCert *PlatformCertSummary `json:"platform_cert,omitempty"`
}

// PlatformCertSummary is the additive `platform_cert` block: the device's own
// verdict on the cloud register, reported so the portal can name the state
// instead of guessing it. Like every gate-adjacent flag it comes from the CORE,
// never from a Layer-1 readback stamp.
type PlatformCertSummary struct {
	// Verdict: "granted" | "covered_not_activated" | "not_covered" | "unknown".
	Verdict string `json:"verdict"`
	// Model is the register entry that matched, when one did.
	Model string `json:"model,omitempty"`
	// Reason is the plain-German cause where a covered-looking model still gets
	// nothing (today: a contradicted write-sign convention).
	Reason string `json:"reason,omitempty"`
}

// ExecutionSummary is the additive `execution` block inside ControlSummary
// (Fahrplan-Konzept vp-fahrplan-kunde-konzept §5, PR 3): the in-slot correction
// the box applied, so the cloud can name it instead of guessing.
//
// The reported problem it closes: since the in-slot duties (2026-07-30) the box
// DELIBERATELY deviates from the plan's watt value - it tracks the measured
// house deficit (load following) or holds a charge at the measured PV surplus
// (price-aware trim). CommandedKw already carries the CORRECTED value, but the
// heartbeat carried no trace of the correction, so the portal could only state
// that "something was adjusted" - without direction, without cause. The
// direction is the load-bearing half: raising and limiting a discharge are both
// deliberate, and an unnamed correction reads as a defect.
//
// Every field except Mode is optional, and each one is only present when the
// device actually measured it - an absent value is never coerced to 0.
type ExecutionSummary struct {
	// Mode is what drives the commanded setpoint right now:
	//
	//	"plan"     - the fresh cloud plan's own value, uncorrected
	//	"follow"   - in-slot load following (guards.LoadFollower)
	//	"limit"    - the cloud's REDUCE-only right (limit_discharge_to_load):
	//	             the commanded DISCHARGE was LIMITED to the measured house on
	//	             a "grid ~ 0" slot whose economic duty is silent. Distinct
	//	             from "follow": there the cloud weighed the import price for
	//	             this slot, here it only stated that the plan discharges into
	//	             a slot it does not trade in. Always direction "reduce"
	//	"trim"     - price-aware in-slot trim (guards.PriceTrimmer)
	//	"absorb"   - in-slot surplus absorption (guards.SurplusCharger): the
	//	             commanded CHARGE was RAISED to the measured PV surplus
	//	"high_soc_follow" - bounded full-battery relief: an otherwise idle
	//	             battery covers the house only inside its small top band
	//	"high_soc_charge" - RETIRED (2026-08-29, superseded by "surplus_store"):
	//	             the bounded upper-buffer refill that engaged only inside the
	//	             top five SoC points. No build emits it; the word stays
	//	             documented because an older image still reports it
	//	"surplus_store" - CHARGE-side trust floor: the command was raised to the
	//	             measured PV surplus, either because the plan's OWN charge
	//	             under-estimated it or because a cloud-marked own-consumption
	//	             slot rested while a surplus was leaving the site. Distinct
	//	             from "absorb": there the CLOUD weighed storing against
	//	             selling for this slot, here the amount of a decision the plan
	//	             already made was corrected against the measurement
	//	"autonomous_discharge" - NATIVE SELF-REGULATION: in a covering slot the
	//	             setpoint was handed back to the inverter, which now decides
	//	             its own watts. Reported ONLY once the device has CONFIRMED
	//	             the mode on its readback - "we stopped writing" and "we
	//	             died" must never look the same to the cloud.
	//	"grid_target" - GRID-SIDE THROTTLING SLOT: in a slot the plan curtails,
	//	             the hybrid inverter regulates the grid connection point
	//	             itself (target 0 W) and throttles its OWN PV for it. Like
	//	             the autonomous_* words it is reported ONLY once the device
	//	             confirmed the grid side on its readback, planned_kw is the
	//	             reference the box would write if it took the battery back,
	//	             and commanded_kw/confirmed_kw are null (no battery value is
	//	             written). The commanded target and the measured effect ride
	//	             in curtailment.per_unit (mode/target_kw/match).
	//	"fallback" - no fresh plan: the built-in self-consumption rule
	//
	// A cloud that does not know a mode DROPS it (the strict filter in the api's
	// ControlStatusListener), so an older portal degrades to its generic wording
	// instead of rendering a word it cannot explain.
	Mode string `json:"mode"`
	// Direction is guards.FollowDeepen ("deepen", the discharge was RAISED to
	// cover the house) or guards.FollowReduce ("reduce", it was LIMITED to what
	// the house needs). Set by follower modes; older APIs may retain it only for
	// the established "follow" mode, so customer wording never depends on it for
	// the two idle-start modes.
	Direction string `json:"direction,omitempty"`
	// PlannedKw is the setpoint BEFORE the correction - what the plan/holder
	// asked for, so the portal can show plan and execution side by side instead
	// of two contradicting numbers under one word. Set for follow/trim/absorb
	// and surplus_store;
	// for autonomous_discharge / autonomous_charge / autonomous_selfconsumption
	// it is the REFERENCE the edge would command if it took the battery back on
	// the next tick (nothing is written in those modes - and ControlSummary's
	// commanded_kw/confirmed_kw are null there, see executionSummary).
	PlannedKw *float64 `json:"planned_kw,omitempty"`
	// DeficitKw is the measured house deficit max(load - pv, 0) a "follow"
	// discharge tracks; absent when unknown (the correction is inactive then -
	// never regulate blind).
	DeficitKw *float64 `json:"deficit_kw,omitempty"`
	// SurplusKw is the measured PV surplus a charge is held at ("trim") or
	// raised to ("absorb"/"surplus_store", and "high_soc_charge" from an older
	// image); absent when unknown, same rule as DeficitKw.
	SurplusKw *float64 `json:"surplus_kw,omitempty"`
	// EffectiveFloorSocPct is the full technical/backup/peak floor applied by
	// an idle correction. MeasurementsFresh is explicit system-status evidence,
	// not inferred by the portal from a command timestamp.
	EffectiveFloorSocPct *float64 `json:"effective_floor_soc_pct,omitempty"`
	MeasurementsFresh    bool     `json:"measurements_fresh,omitempty"`
	// WindowMinKw / WindowMaxKw (K4b, additive) are the power window the device
	// regulates in by itself (+ charge, - discharge, after the box's guards) -
	// only for autonomous_charge and autonomous_selfconsumption, where E~ caps
	// the charge side below the rated power. Absent everywhere else, including
	// autonomous_discharge (unchanged).
	WindowMinKw *float64 `json:"window_min_kw,omitempty"`
	WindowMaxKw *float64 `json:"window_max_kw,omitempty"`
}

// CurtailmentSummary is the additive `curtailment` heartbeat block: the
// device's CURTAILMENT CAPABILITY + latest execution state, so the cloud can
// distinguish a Fahrplan "Abregeln" slot that is "geplant und ausgeführt" from
// one that is "geplant, Anlage kann es (noch) nicht" (units exist but none is
// certified / the kill-switch is off). Gate flags (Units/CertifiedUnits/
// ControlEnabled) come from the CORE - never from a readback stamp; Active/
// AllMatch/PossibleOverride are the latest per-unit readback OBSERVATIONS.
// Additive; the status heartbeat has no frozen schema, schema_version stays
// "1.0". Portal rendering of this block is a documented follow-up.
type CurtailmentSummary struct {
	// Units = curtailment-capable Fronius SunSpec Erzeuger units configured.
	Units int `json:"units"`
	// CertifiedUnits = units with a persisted per-unit First-Light grant.
	CertifiedUnits int  `json:"certified_units"`
	ControlEnabled bool `json:"control_enabled"`
	// Active = at least one unit currently APPLIES a cap (written + confirmed
	// path ran this readback cycle).
	Active bool `json:"active"`
	// AppliedCapKw = the summed per-unit caps currently applied (nil = none).
	AppliedCapKw *float64 `json:"applied_cap_kw,omitempty"`
	// AllMatch over the applying units' readbacks (nil = nothing applied).
	AllMatch *bool `json:"all_match,omitempty"`
	// PossibleOverride: a unit's measured power exceeds its cap after the
	// settle window - a foreign controller may override the Modbus limit.
	PossibleOverride bool   `json:"possible_override,omitempty"`
	CheckedAt        string `json:"checked_at,omitempty"`
	// ExportGuard is the ADDITIVE live feed-in watchdog block (dynamische
	// Einspeisebegrenzung, 2026-08-06), present only when the site HAS a feed-in
	// limit configured. It rides inside `curtailment` because the watchdog IS the
	// curtailment path's live driver - same actors, same gates, one freshness
	// anchor. An older cloud ignores it (the api reads the heartbeat as a
	// JsonNode), so this is safe to add without any cloud change.
	ExportGuard *ExportGuardSummary `json:"export_guard,omitempty"`

	// CurtailTrack is the ADDITIVE live curtailment tracker (Fix D, 2026-08-29):
	// the plan curtails this slot and the device follows the MEASUREMENT instead
	// of standing on the quarter-hour-old watt value. Present only while the plan
	// actually curtails. It rides here next to ExportGuard for the same reason
	// that one does - same actors, same gates, one freshness anchor - and an
	// older cloud ignores it (the api reads the heartbeat as a JsonNode).
	CurtailTrack *CurtailTrackSummary `json:"curtail_track,omitempty"`

	// DeviceExportLimitKw is the feed-in limit the INVERTER ITSELF holds, read
	// from its own register at most once a day („Grenzen & Wächter" Stufe 0,
	// Vierer #4). At Anlage Herzogau the Deye held an installer cap of 33,0 kW
	// while 70 kW were configured in the portal, and nobody could see it.
	//
	// It rides HERE next to ExportGuard on purpose: the two are the two limits
	// at the same grid connection point, and a DISCREPANCY statement needs BOTH
	// halves - co-locating them means they arrive together or not at all, under
	// one block. Its FRESHNESS is separate though (see DeviceExportLimitReadAt):
	// CheckedAt is the curtailment units' readback stamp and would claim a
	// recency this once-a-day register does not have.
	//
	// KNOWN BOUNDARY, inherited from the block: a plant with NO
	// curtailment-capable unit sends no `curtailment` block at all, so it
	// reports no device limit either. Absent therefore means "not reported",
	// never "the device has no limit".
	DeviceExportLimitKw *float64 `json:"device_export_limit_kw,omitempty"`
	// DeviceExportLimitRegister is WHERE the value came from ("0x00e7") - a
	// number without its origin is not evidence.
	DeviceExportLimitRegister string `json:"device_export_limit_register,omitempty"`
	// DeviceExportLimitReadAt is its OWN freshness anchor (RFC3339).
	DeviceExportLimitReadAt string `json:"device_export_limit_read_at,omitempty"`

	// PerUnit is the ADDITIVE per-unit breakdown (Geräteseiten Stufe 1, scout
	// vp-geraeteseite-rev-b8 R4a, Captain-Entscheid E2). Until it rolls out the
	// cloud can only count ("2 von 2 freigegeben") and therefore has to say
	// "an alle freigegebenen Wechselrichter"; only the BOX knows WHICH unit it
	// wrote to and what came back, so anything the cloud derived instead would
	// be exactly the fabricated attribution ANLAGENWEITE_BEFEHLE avoids.
	//
	// ⚠ It is `per_unit`, NOT `units`: that key is the COUNT and has been on
	// the wire since this block was built. Renaming it would break every
	// deployed cloud reader for a purely cosmetic gain.
	//
	// ⚠ The list may be SHORTER than Units - an entry without a source_id
	// carries no join key to the reported sources, so the cloud drops it rather
	// than attribute it to nothing. Consumers must therefore NEVER derive the
	// count from the list length; Units stays the count.
	PerUnit []CurtailmentUnit `json:"per_unit,omitempty"`
}

// CurtailmentUnit is one curtailment-capable unit as the box sees it: the join
// key to the reported sources, its First-Light release, what cap it currently
// applies and whether the readback confirmed it.
//
// Deliberately MINIMAL. The unit's label, its registers and its enforcement
// verdict stay LOCAL (the :8484 card) - the cloud names a device through its
// ONE name builder from the reported sources (entityLabel.deviceName), and a
// second name arriving over the wire would be a second naming truth.
type CurtailmentUnit struct {
	// SourceID joins to the reported source (`/sources`.sourceId) - the key the
	// cloud already uses to turn a unit into a device name.
	SourceID string `json:"source_id"`
	// Certified: this unit carries a persisted per-unit First-Light release.
	// Without it the write gate holds and the unit is observed-only.
	Certified bool `json:"certified"`
	// AppliedCapKw is the cap THIS unit currently applies, under exactly the
	// condition the aggregate uses for Active/AppliedCapKw - so the per-unit
	// list and the totals beside it can never disagree. Absent on a release
	// (the limit was lifted) - never a fabricated 0.
	AppliedCapKw *float64 `json:"applied_cap_kw,omitempty"`
	// Match is the unit's readback verdict. Absent (nil) for an observed-only
	// readback where nothing was commanded - "nothing applied" must not read as
	// "the readback disagreed".
	//
	// For a `mode: grid_target` entry it is the MEASURED EFFECT instead: the
	// grid connection point is inside the band around target_kw. Registers that
	// hold prove nothing about what the meter does. Absent while the device has
	// not confirmed the grid side yet ("not judged", never "disagreed").
	Match *bool `json:"match,omitempty"`
	// Mode (additive, netzseitiger Drossel-Slot P3) says HOW this unit curtails.
	// "grid_target" = the PRIMARY hybrid inverter: it does not cap its own
	// output, it regulates the grid connection point and throttles its own PV
	// for it - so AppliedCapKw stays absent on such an entry. The word is
	// STANDING (present whenever the device carries the released lever), not a
	// claim that it regulates right now. Absent = the ordinary cap unit.
	Mode string `json:"mode,omitempty"`
	// TargetKw is the commanded grid target of a grid_target entry
	// (+ import / - feed-in; 0 = no feed-in), present only while the intent
	// stands. Absent = no target active - never a fabricated 0.
	TargetKw *float64 `json:"target_kw,omitempty"`
}

// CurtailTrackSummary is the heartbeat half of the live curtailment tracker.
// CapKw is what the device really commands, PlanCapKw what the Fahrplan said -
// both, because a correction nobody can compare against its plan reads as a
// defect in either direction.
type CurtailTrackSummary struct {
	State     string   `json:"state"`
	Reason    string   `json:"reason,omitempty"`
	CapKw     float64  `json:"cap_kw"`
	PlanCapKw float64  `json:"plan_cap_kw"`
	LoadKw    *float64 `json:"load_kw,omitempty"`
	ChargeKw  *float64 `json:"charge_kw,omitempty"`
	Blind     bool     `json:"blind,omitempty"`
}

// ExportGuardSummary is the heartbeat half of the dynamic feed-in limitation.
// It carries the MACHINE-READABLE state next to the German sentence (the
// target_verdict-beside-state pattern): no surface ever has to parse a sentence,
// and the sentence is written ONCE (guards.ExportLimiter) so the device page and
// the portal can never word the same verdict differently.
type ExportGuardSummary struct {
	// LimitKw is the configured feed-in limit at the connection point.
	LimitKw float64 `json:"limit_kw"`
	// State: ueberwacht | regelt | haelt | zieht_zusammen | sicherheitskappe.
	State string `json:"state"`
	// Reason is the German sentence for exactly that state.
	Reason string `json:"reason"`
	// CapKw is the plant-level PV cap the watchdog currently commands.
	CapKw *float64 `json:"cap_kw,omitempty"`
	// Limiting: the cap is actually holding the producers back right now.
	Limiting bool `json:"limiting,omitempty"`
	// Blind: the verdict was NOT formed from a fresh connection-point
	// measurement (hold / contract / safe cap).
	Blind bool `json:"blind,omitempty"`
	// Effective is false when the cap cannot reach ANY device. Reach names the
	// gap in German whenever the reach is not complete. This is the field that
	// keeps a plant from believing in a protection it does not have.
	Effective bool   `json:"effective"`
	Reach     string `json:"reach,omitempty"`
}

// PublishStatus sends the lightweight heartbeat on .../status (no frozen
// schema; mirrors the Node-RED edge's shape). Fire-and-forget semantics:
// errors are returned but the caller does not retry status. `control` is the
// optional control confirmation, `entities` the optional v2 entity-registry
// ack, `flows` the optional flow-deployment ack, `sources` the optional
// per-measurement-point Ist, `update` the optional OTA block, `chargers` the
// optional OCPP charge-point + load-management block (nil = omit the block -
// all additive, schema_version stays "1.0").
//
// The top-level `version` is NOT optional in that sense: it rides every
// heartbeat from the link's build stamp (OTA Stufe 0, scout
// vp-ota-rollout-h4 §2.3 hole 1). Before this, the core version travelled
// ONLY inside the `flows` ack block, which the edge does not build until it
// has seen its first flow deployment - so a box without a rolled-out
// automation reported no version at all and the fleet view was blind to it.
func (l *Link) PublishStatus(controlSource string, socPct *float64, control *ControlSummary,
	entities *EntitiesSummary, flows *FlowsSummary, sources *SourcesSummary,
	flowNodes *FlowNodeStatusSummary, curtail *CurtailmentSummary,
	update *UpdateSummary, consumers ConsumersSummary,
	registerWrites *RegisterWritesSummary, chargers *ChargersSummary, extensions ...StatusExtension) error {
	payload := map[string]any{
		"schema_version": "1.0",
		"tenant_id":      l.identity.TenantID,
		"site_id":        l.identity.SiteID,
		"device_id":      l.identity.DeviceID,
		"ts":             time.Now().UTC().Format(time.RFC3339Nano),
		"online":         true,
		"control_source": controlSource,
		"soc_pct":        socPct,
	}
	for _, extension := range extensions {
		if extension.Supports != nil {
			payload["supports"] = extension.Supports
		}
		if extension.DataSources != nil {
			payload["data_sources"] = extension.DataSources
		}
		if extension.GemeinsameSteuerung != nil {
			payload["gemeinsame_steuerung"] = extension.GemeinsameSteuerung
		}
		if extension.Logik != nil {
			payload["logik"] = extension.Logik
		}
		if extension.PhaseProtection != nil {
			payload["phase_protection"] = extension.PhaseProtection
		}
		if extension.Koppel != nil {
			payload["koppel"] = extension.Koppel
		}
		if extension.Hochlast != nil {
			payload["hochlast"] = extension.Hochlast
		}
		if extension.Direktvermarktung != nil {
			payload["direktvermarktung"] = extension.Direktvermarktung
		}
	}
	if l.version != "" {
		payload["version"] = l.version
	}
	if l.networkFn != nil {
		if n := l.networkFn(); n != nil {
			payload["network"] = n
		}
	}
	if update != nil {
		payload["update"] = update
	}
	if l.batteryControlFn != nil {
		if b := l.batteryControlFn(); b != nil {
			payload["battery_control"] = b
		}
	}
	if control != nil {
		payload["control"] = control
	}
	if curtail != nil {
		payload["curtailment"] = curtail
	}
	if entities != nil {
		payload["entities"] = entities
	}
	if len(consumers) > 0 {
		payload["consumers"] = consumers
	}
	if flows != nil {
		payload["flows"] = flows
	}
	if sources != nil && len(sources.Entries) > 0 {
		if len(sources.Entries) > maxSourceEntries {
			sources.Entries = sources.Entries[:maxSourceEntries]
		}
		payload["sources"] = sources
	}
	if registerWrites != nil && len(registerWrites.Entries) > 0 {
		payload["register_writes"] = registerWrites
	}
	if chargers != nil && (len(chargers.Chargers) > 0 || len(chargers.Rejected) > 0) {
		if len(chargers.Chargers) > maxChargerEntries {
			chargers.Chargers = chargers.Chargers[:maxChargerEntries]
		}
		if len(chargers.Rejected) > geraetesuche.MaxKlopftAn {
			chargers.Rejected = chargers.Rejected[:geraetesuche.MaxKlopftAn]
		}
		payload["chargers"] = chargers
	}
	if flowNodes != nil && len(flowNodes.Nodes) > 0 {
		if len(flowNodes.Nodes) > maxFlowNodeStates {
			flowNodes.Nodes = flowNodes.Nodes[:maxFlowNodeStates]
		}
		payload["flow_node_status"] = flowNodes
	}
	undo := l.delta.plan(payload, time.Now())
	raw, err := json.Marshal(payload)
	if err != nil {
		undo()
		return err
	}
	tok := l.client.Publish(l.topic("status"), 1, false, raw)
	if !tok.WaitTimeout(10 * time.Second) {
		undo()
		return fmt.Errorf("status publish timed out")
	}
	if err := tok.Error(); err != nil {
		undo()
		return err
	}
	return nil
}

// updateStateAckTimeout bounds the durable state publish. It is deliberately
// LONGER than the fire-and-forget status timeout: this call exists to be the
// last thing a device does before it stops itself, so waiting a little longer
// for the broker's ack is exactly the point.
const updateStateAckTimeout = 30 * time.Second

// PublishUpdateState durably reports ONE update-state transition and waits for
// the QoS1 ack before returning.
//
// **GROUNDWORK - nothing calls it in Stufe 0.** It exists now because the
// transition it is built for cannot be retrofitted later without the same
// blind spot it removes: an updater must report `applying` as its LAST act
// BEFORE stopping the stack (scout vp-ota-rollout-h4 §5, Reconcile-Rail D2),
// and only a CONFIRMED publish makes "im Update verstummt" a state of its own
// instead of indistinguishable from "the box is simply gone". The regular
// 15-s heartbeat cannot carry it: the process is about to disappear.
//
// It sends the same status shape minus the live measurement blocks - identity,
// the build version, and the update block - so an ingest that already
// understands the heartbeat understands this too, with no second parser.
func (l *Link) PublishUpdateState(u UpdateSummary) error {
	payload := map[string]any{
		"schema_version": "1.0",
		"tenant_id":      l.identity.TenantID,
		"site_id":        l.identity.SiteID,
		"device_id":      l.identity.DeviceID,
		"ts":             time.Now().UTC().Format(time.RFC3339Nano),
		"online":         true,
		"update":         u,
	}
	if l.version != "" {
		payload["version"] = l.version
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	tok := l.client.Publish(l.topic("status"), 1, false, raw)
	if !tok.WaitTimeout(updateStateAckTimeout) {
		return fmt.Errorf("update state publish timed out")
	}
	return tok.Error()
}

// PublishPurgeRequest asks the cloud to purge THIS device's recorded data
// (contract: docs/contracts/mqtt-data-purge.schema.json). Published on the
// device's own status topic - the broker ACL only permits a device its own
// path, which is exactly the authorization the cloud relies on. requestedAt is
// when the customer triggered the purge on the device.
func (l *Link) PublishPurgeRequest(requestedAt time.Time) error {
	payload := map[string]any{
		"schema_version": "1.0",
		"type":           "purge_request",
		"tenant_id":      l.identity.TenantID,
		"site_id":        l.identity.SiteID,
		"device_id":      l.identity.DeviceID,
		"ts":             requestedAt.UTC().Format(time.RFC3339Nano),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	tok := l.client.Publish(l.topic("status"), 1, false, raw)
	if !tok.WaitTimeout(10 * time.Second) {
		return fmt.Errorf("purge request publish timed out")
	}
	return tok.Error()
}

// PublishProbeResult answers ONE probe on .../v2/probe-result - NON-retained,
// QoS1 (contract docs/contracts/mqtt-probe.schema.json).
//
// Non-retained is the point on this side too: the answer belongs to the one
// question that is being waited on right now. A retained answer would be
// redelivered to every later subscriber and would outlive the portal request
// that could still make sense of it; the correlation id is held only in the
// cloud's memory for a few seconds.
//
// The caller has already built the contract envelope (internal/probe), so this
// only puts the bytes on the wire and waits for the QoS1 ack - an answer nobody
// received is worth knowing about, because the portal route is blocked on it.
func (l *Link) PublishProbeResult(payload []byte) error {
	tok := l.client.Publish(l.topic("v2/probe-result"), 1, false, payload)
	if !tok.WaitTimeout(10 * time.Second) {
		return fmt.Errorf("probe result publish timed out")
	}
	return tok.Error()
}

// PublishRegisterWriteResult answers ONE register order on
// .../v2/register-write-result - NON-retained, QoS1 (contract
// docs/contracts/mqtt-register-write.schema.json).
//
// Non-retained on this side too: the answer belongs to the ONE order being
// waited on right now. A retained receipt would be redelivered to every later
// subscriber and would outlive the portal request that could still make sense
// of it - and the durable record of what happened is the cloud JOURNAL, not a
// message sitting on a broker.
//
// The caller has already built the contract envelope (internal/registerwrite),
// so this only puts the bytes on the wire and waits for the QoS1 ack.
func (l *Link) PublishRegisterWriteResult(payload []byte) error {
	tok := l.client.Publish(l.topic("v2/register-write-result"), 1, false, payload)
	if !tok.WaitTimeout(10 * time.Second) {
		return fmt.Errorf("register write result publish timed out")
	}
	return tok.Error()
}

// PublishMeasurementConfigStatus publishes the latest apply receipt retained;
// reconnecting cloud consumers see the edge's actual revision immediately.
func (l *Link) PublishMeasurementConfigStatus(payload []byte) error {
	tok := l.client.Publish(l.topic("v2/measurement-config-status"), 1, true, payload)
	if !tok.WaitTimeout(10 * time.Second) {
		return fmt.Errorf("measurement status publish timed out")
	}
	return tok.Error()
}

// PublishMeasurementSamples drains one durable outbox envelope QoS1/non-retained.
func (l *Link) PublishMeasurementSamples(payload []byte) error {
	tok := l.client.Publish(l.topic("v2/measurement-samples"), 1, false, payload)
	if !tok.WaitTimeout(30 * time.Second) {
		return fmt.Errorf("measurement samples publish timed out")
	}
	return tok.Error()
}

// PublishBoxEvents drains one durable event envelope of the box on
// .../v2/events (mqtt-events 2.1, QoS1, non-retained). The payload is sent
// UNCHANGED: identity, sequence and every ereignis_id were fixed when the
// envelope was persisted, so a retry after a WAN outage repeats the same bytes.
func (l *Link) PublishBoxEvents(payload []byte) error {
	tok := l.client.Publish(l.topic("v2/events"), 1, false, payload)
	if !tok.WaitTimeout(30 * time.Second) {
		return fmt.Errorf("box events publish timed out")
	}
	return tok.Error()
}

// PublishOcppEvent uploads ONE already-redacted, durably queued OCPP journal
// event on .../v2/ocpp-events (QoS1, non-retained). Identity is added here from
// the enrolled link, never trusted from event bytes. The caller deletes its
// local file only after this method returns nil.
func (l *Link) PublishOcppEvent(event []byte) error {
	var payload map[string]any
	if err := json.Unmarshal(event, &payload); err != nil {
		return fmt.Errorf("OCPP event envelope: %w", err)
	}
	payload["tenant_id"] = l.identity.TenantID
	payload["site_id"] = l.identity.SiteID
	payload["device_id"] = l.identity.DeviceID
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	tok := l.client.Publish(l.topic("v2/ocpp-events"), 1, false, raw)
	if !tok.WaitTimeout(30 * time.Second) {
		return fmt.Errorf("OCPP event publish timed out")
	}
	return tok.Error()
}

// Close disconnects.
func (l *Link) Close() {
	l.client.Disconnect(250)
}
