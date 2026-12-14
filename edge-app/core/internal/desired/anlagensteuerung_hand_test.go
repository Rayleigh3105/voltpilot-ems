package desired

import (
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
)

// A person's limit on a plant controller (koppelbild.md §15 "Eingriff von
// Hand") carries its reason and rides on the global stop alone: the model
// certification behind ControlEnabled is the inverter's, and a plant with an
// uncertified inverter still has a controller whose limit the customer
// released. A rule's wish on the same controller keeps both as before.
func TestGrenzeVonHandHaengtNichtAmWechselrichter(t *testing.T) {
	zertifiziert, hauptschalter := false, true
	h := newHarness(t)
	h.arb.deps.ControlEnabled = func() bool { return hauptschalter && zertifiziert }
	h.arb.deps.ControlSwitch = func() bool { return hauptschalter }
	null, hundert, dreissig, sechzig := 0.0, 100.0, 30.0, 60.0
	const id = "as-motor"
	h.arb.SetEntities(entities.Registry{Revision: "rev-hand", Entities: []entities.Entity{{ID: id,
		Type: entities.TypeAnlagensteuerung, Guards: entities.Guards{Failsafe: entities.Failsafe{Behavior: "release"}},
		Capabilities: entities.Capabilities{Actuate: []entities.ActuateCap{
			{Command: entities.CmdLimitKw, Min: &null, Max: &hundert, Platz: 1, Ziel: "erzeugung_gesamt"}}}}}})

	h.arb.SubmitInternal(&Desired{EntityID: id, RequestID: "regel", TTL: 3600e9, IssuedAt: h.clock,
		Source: Source{Kind: SourceFlow, FlowID: "f", FlowVersion: 1, NodeID: "n"}, Priority: ClassFlow,
		Commands: entities.Commands{LimitKw: &dreissig}})
	c, ok := h.lastCommand(id)
	if !ok || c["control_enabled"] != false || c["grund"] != nil {
		t.Fatalf("Regel: %v", c)
	}
	h.arb.SubmitInternal(&Desired{EntityID: id, RequestID: "hand", TTL: 3600e9, IssuedAt: h.clock,
		Source: Source{Kind: SourceLocalUI}, Priority: ClassFlow, Override: true,
		Commands: entities.Commands{LimitKw: &sechzig}})
	if c, _ = h.lastCommand(id); c["control_enabled"] != true || c["grund"] != "hand" ||
		c["commands"].(map[string]any)["limit_kw"] != 60.0 {
		t.Fatalf("von Hand: %v", c)
	}
	hauptschalter = false
	h.arb.Tick()
	if c, _ = h.lastCommand(id); c["control_enabled"] != false {
		t.Fatalf("Hauptschalter aus: %v", c)
	}
}
