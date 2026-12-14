package agent

// Eingriff von Hand an einer Anlagensteuerung (capability koppel_hand,
// docs/contracts/v2/koppelbild.md §15 "Eingriff von Hand"): a person's limit
// rides the RELEASE of the controller's limit and nothing else, reaches the
// controller's command with grund hand, and gives way again when it ends. The
// cloud's envelopes come from the shared vectors
// (docs/contracts/v2/override-vectors.json, block grenze_auftrag), and every
// case runs for BOTH Go boxes: Edge Light and Edge Industrie are one core.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	pahomqtt "github.com/eclipse/paho.mqtt.golang"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/desired"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
)

const handSteuerung = "7a1c2f00-5b1e-4c0a-9d3e-000000000001"

// handLimit is the cloud's envelope (ConsumerOverridePublisher) with a free
// command and the current time.
func handLimit(id, command string, value any, ttlS int) []byte {
	raw, _ := json.Marshal(map[string]any{
		"schema_version": "1.0", "entity_id": id, "request_id": "override:" + id + ":1",
		"source": map[string]any{"kind": "local-ui"}, "priority": "flow", "override": true,
		"ttl_s": ttlS, "issued_at": time.Now().UTC().Format(time.RFC3339Nano),
		"command": map[string]any{"type": command, "value": value},
	})
	return raw
}

func motorRegistry(freigegeben bool) entities.Registry {
	f := func(v float64) *float64 { return &v }
	e := entities.Entity{ID: handSteuerung, Type: entities.TypeAnlagensteuerung, Label: "Gasmotor",
		Guards: entities.Guards{Failsafe: entities.Failsafe{Behavior: "release"}}}
	if freigegeben {
		e.Capabilities = entities.Capabilities{Actuate: []entities.ActuateCap{
			{Command: entities.CmdLimitKw, Min: f(0), Max: f(100), Platz: 1, Ziel: "erzeugung_gesamt"}}}
	}
	return entities.Registry{Revision: "r", PublishedAt: time.Now().UTC(), Entities: []entities.Entity{e}}
}

// handBefehl is the retained command Layer 1 reads.
type handBefehl struct {
	ControlEnabled bool   `json:"control_enabled"`
	Source         string `json:"source"`
	Grund          string `json:"grund"`
	Commands       struct {
		LimitKw *float64 `json:"limit_kw"`
	} `json:"commands"`
}

type handBox struct {
	*Agent
	sperre  sync.Mutex
	letzter []byte
}

func (b *handBox) befehl(t *testing.T) handBefehl {
	t.Helper()
	b.sperre.Lock()
	raw := append([]byte(nil), b.letzter...)
	b.sperre.Unlock()
	var c handBefehl
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &c); err != nil {
			t.Fatalf("Kommando nicht lesbar: %v", err)
		}
	}
	return c
}

// startHandBox is a box as shipped: VP_CONTROL_ENABLED on,
// VP_CONSUMER_CONTROL_ENABLED off.
func startHandBox(t *testing.T, boxArt string, freigegeben bool, anpassen ...func(*config.Config)) *handBox {
	t.Helper()
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.BoxArt = boxArt
	if cfg.ConsumerControlEnabled || !cfg.ControlEnabled {
		t.Fatal("die Auslieferung hat andere Schalter als angenommen")
	}
	for _, f := range anpassen {
		f(&cfg)
	}
	a, addr := startBusOnlyAgent(t, cfg)
	b := &handBox{Agent: a}
	if err := a.Bus.Subscribe(desired.DesiredWildcard, desiredSubscriptionID, a.onEntityDesired); err != nil {
		t.Fatal(err)
	}
	sub := pahoClient(t, addr, "koppel-hand-beobachter")
	if tok := sub.Subscribe(entities.TopicPrefix+handSteuerung+"/command", 1,
		func(_ pahomqtt.Client, m pahomqtt.Message) {
			b.sperre.Lock()
			b.letzter = append([]byte(nil), m.Payload()...)
			b.sperre.Unlock()
		}); tok.Wait() && tok.Error() != nil {
		t.Fatal(tok.Error())
	}
	a.applyEntityRegistry(motorRegistry(freigegeben))
	return b
}

func (b *handBox) warteGrenze(t *testing.T, was string, kw float64, grund string) handBefehl {
	t.Helper()
	waitFor(t, 5*time.Second, was, func() bool {
		c := b.befehl(t)
		return c.Commands.LimitKw != nil && *c.Commands.LimitKw == kw && c.Grund == grund
	})
	return b.befehl(t)
}

func (b *handBox) bleibtOhneGrenze(t *testing.T, was string) {
	t.Helper()
	time.Sleep(400 * time.Millisecond)
	if c := b.befehl(t); c.Commands.LimitKw != nil {
		t.Fatalf("%s: die Box hat eine Grenze: %v", was, *c.Commands.LimitKw)
	}
}

func jeGoBox(t *testing.T, f func(t *testing.T, boxArt string)) {
	for _, art := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie} {
		t.Run(art, func(t *testing.T) { f(t, art) })
	}
}

// Every envelope of the contract reaches the controller's command on a box as
// shipped: same limit, rank 75, reason hand.
func TestGrenzeVonHandKommtMitGrundHandAn(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "docs", "contracts", "v2", "override-vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Konstanten struct {
			TTLKappe int `json:"ende_fuer_aeltere_box_s"`
		} `json:"konstanten"`
		Auftraege []struct {
			Name     string `json:"name"`
			Expected struct {
				Umschlag map[string]any `json:"umschlag"`
				Box      struct {
					LimitKw float64 `json:"limit_kw"`
					Rang    int     `json:"rang"`
					Grund   string  `json:"grund"`
				} `json:"box"`
			} `json:"expected"`
		} `json:"grenze_auftrag"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Auftraege) == 0 {
		t.Fatal("Block grenze_auftrag ist leer")
	}
	if int(desired.OverrideTTLCap.Seconds()) != v.Konstanten.TTLKappe {
		t.Fatalf("die Kappe der Box (%v) ist nicht die des Vertrags (%d s)", desired.OverrideTTLCap, v.Konstanten.TTLKappe)
	}
	jeGoBox(t, func(t *testing.T, boxArt string) {
		if !slices.Contains(cloud.BuiltSupports(boxArt), "koppel_hand") {
			t.Fatalf("%s meldet koppel_hand nicht", boxArt)
		}
		for _, f := range v.Auftraege {
			t.Run(f.Name, func(t *testing.T) {
				b := startHandBox(t, boxArt, true)
				f.Expected.Umschlag["issued_at"] = time.Now().UTC().Format(time.RFC3339Nano)
				payload, _ := json.Marshal(f.Expected.Umschlag)
				b.onDesiredDownlink(payload)
				c := b.warteGrenze(t, "Grenze von Hand", f.Expected.Box.LimitKw, f.Expected.Box.Grund)
				if !c.ControlEnabled || c.Source != "desired" {
					t.Fatalf("Kommando %+v", c)
				}
				d, ok := b.arb.DecisionFor(handSteuerung)
				if !ok || d.HolderRank != f.Expected.Box.Rang {
					t.Fatalf("Rang %d statt %d (ok=%v)", d.HolderRank, f.Expected.Box.Rang, ok)
				}
			})
		}
	})
	if slices.Contains(cloud.BuiltSupports(geraetesuche.BoxArtDocker), "koppel_hand") {
		t.Fatal("die Docker-Box hat kein Koppelbild und darf koppel_hand nicht melden")
	}
}

// Without the release nothing arrives, whatever the consumer switch says; and
// the release only opens the limit, no other command.
func TestOhneFreigabeKommtKeineGrenzeVonHandAn(t *testing.T) {
	jeGoBox(t, func(t *testing.T, boxArt string) {
		for _, schalter := range []bool{false, true} {
			b := startHandBox(t, boxArt, false, func(c *config.Config) { c.ConsumerControlEnabled = schalter })
			b.onDesiredDownlink(handLimit(handSteuerung, entities.CmdLimitKw, 40, 3600))
			b.bleibtOhneGrenze(t, "nicht freigegeben")
		}
		b := startHandBox(t, boxArt, true)
		if b.desiredDownlinkAllowed(handSteuerung, entities.CmdOnOff, false) {
			t.Fatal("die Freigabe der Grenze öffnet kein anderes Kommando")
		}
		if !b.desiredDownlinkAllowed(handSteuerung, "", true) {
			t.Fatal("aufheben geht immer")
		}
		b.applyEntityRegistry(motorRegistry(false))
		if !b.desiredDownlinkAllowed(handSteuerung, "", true) {
			t.Fatal("aufheben geht auch ohne Freigabe")
		}
		if b.desiredDownlinkAllowed(handSteuerung, entities.CmdLimitKw, false) {
			t.Fatal("ohne Freigabe keine Grenze")
		}
	})
}

// The global stop still stops: with VP_CONTROL_ENABLED off no wish is taken.
func TestHauptschalterAusHaeltAuchDieGrenzeVonHandAuf(t *testing.T) {
	jeGoBox(t, func(t *testing.T, boxArt string) {
		b := startHandBox(t, boxArt, true, func(c *config.Config) { c.ControlEnabled = false })
		b.onDesiredDownlink(handLimit(handSteuerung, entities.CmdLimitKw, 40, 3600))
		b.bleibtOhneGrenze(t, "VP_CONTROL_ENABLED aus")
	})
}

// Plan 50 kW, then 80 kW by hand (the person decides, even upwards), then the
// withdrawal: the plan is back at once and is not called "by hand".
func TestHandErsetztDenFahrplanUndGibtIhnWiederFrei(t *testing.T) {
	jeGoBox(t, func(t *testing.T, boxArt string) {
		b := startHandBox(t, boxArt, true)
		now := time.Now().UTC()
		plan := 50.0
		b.mu.Lock()
		b.currentPlan = freshPlan(now, 0, &plan)
		b.mu.Unlock()
		b.runPlanExecutors(now)
		if c := b.warteGrenze(t, "Grenze aus dem Fahrplan", 50, ""); c.Source != "plan" {
			t.Fatalf("Quelle %q statt plan", c.Source)
		}
		b.onDesiredDownlink(handLimit(handSteuerung, entities.CmdLimitKw, 80, 3600))
		b.warteGrenze(t, "Grenze von Hand", 80, "hand")
		b.onDesiredDownlink(manualWithdraw(handSteuerung))
		if c := b.warteGrenze(t, "wieder der Fahrplan", 50, ""); c.Source != "plan" {
			t.Fatalf("Quelle %q statt plan", c.Source)
		}
	})
}

// Without a plan the end of the limit leaves none: the controller drives its
// own values again. Withdrawn and expired are the same end.
func TestNachDemEndeGiltKeineGrenze(t *testing.T) {
	jeGoBox(t, func(t *testing.T, boxArt string) {
		t.Run("aufgehoben", func(t *testing.T) {
			b := startHandBox(t, boxArt, true)
			b.onDesiredDownlink(handLimit(handSteuerung, entities.CmdLimitKw, 60, 3600))
			b.warteGrenze(t, "Grenze von Hand", 60, "hand")
			b.onDesiredDownlink(manualWithdraw(handSteuerung))
			waitFor(t, 5*time.Second, "keine Grenze mehr", func() bool { return b.befehl(t).Commands.LimitKw == nil })
		})
		t.Run("abgelaufen", func(t *testing.T) {
			b := startHandBox(t, boxArt, true)
			b.onDesiredDownlink(handLimit(handSteuerung, entities.CmdLimitKw, 60, 1))
			b.warteGrenze(t, "Grenze von Hand", 60, "hand")
			waitFor(t, 8*time.Second, "keine Grenze mehr", func() bool {
				b.arb.Tick()
				return b.befehl(t).Commands.LimitKw == nil
			})
		})
		t.Run("Freigabe entzogen", func(t *testing.T) {
			b := startHandBox(t, boxArt, true)
			b.onDesiredDownlink(handLimit(handSteuerung, entities.CmdLimitKw, 60, 3600))
			b.warteGrenze(t, "Grenze von Hand", 60, "hand")
			b.applyEntityRegistry(motorRegistry(false))
			waitFor(t, 5*time.Second, "keine Grenze mehr", func() bool {
				b.arb.Tick()
				return b.befehl(t).Commands.LimitKw == nil
			})
		})
	})
}
