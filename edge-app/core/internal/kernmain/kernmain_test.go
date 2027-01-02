package kernmain

import (
	"context"
	"net"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/eclipse/paho.mqtt.golang/packets"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/agent"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/inverter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/solarmanv5/v5sim"
)

// traegerBus stands between Layer 1 and the local bus of the box and passes
// everything on, except that it holds the bus's confirmations back until a
// topic is subscribed a second time - the client has then given up on its
// first attempt. The held confirmations follow, late, as on a box that is slow
// to start.
type traegerBus struct {
	ln  net.Listener
	bus string

	mu      sync.Mutex
	gefragt map[string]bool
	wieder  chan struct{} // closed with the first repeated subscribe
}

func startTraegerBus(t *testing.T, bus string) *traegerBus {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	b := &traegerBus{ln: ln, bus: bus, gefragt: map[string]bool{}, wieder: make(chan struct{})}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go b.verbinde(c)
		}
	}()
	t.Cleanup(func() { _ = ln.Close() })
	return b
}

func (b *traegerBus) verbinde(client net.Conn) {
	defer client.Close()
	bus, err := net.Dial("tcp", b.bus)
	if err != nil {
		return
	}
	defer bus.Close()
	go func() {
		defer bus.Close()
		for {
			p, err := packets.ReadPacket(client)
			if err != nil {
				return
			}
			if s, ok := p.(*packets.SubscribePacket); ok {
				b.merke(s.Topics)
			}
			if p.Write(bus) != nil {
				return
			}
		}
	}()
	var gehalten []packets.ControlPacket
	antworten := make(chan packets.ControlPacket)
	go func() {
		defer close(antworten)
		for {
			p, err := packets.ReadPacket(bus)
			if err != nil {
				return
			}
			antworten <- p
		}
	}()
	wieder := b.wieder
	for {
		select {
		case <-wieder:
			wieder = nil
			for _, p := range gehalten {
				_ = p.Write(client)
			}
		case p, offen := <-antworten:
			if !offen {
				return
			}
			if _, ok := p.(*packets.SubackPacket); ok && wieder != nil {
				gehalten = append(gehalten, p)
				continue
			}
			_ = p.Write(client)
		}
	}
}

func (b *traegerBus) merke(topics []string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, t := range topics {
		if !b.gefragt[t] {
			b.gefragt[t] = true
			continue
		}
		select {
		case <-b.wieder:
		default:
			close(b.wieder)
		}
	}
}

// A box whose local bus confirms a subscription of Layer 1 too late at the
// start keeps trying and then reads its inverter, on both device lines.
// Before, Layer 1 ended with "layer1 stopped" and the box ran without
// measurements until its next restart (seen under heavy load).
func TestALateBusConfirmationAtTheStartDoesNotStopTheReading(t *testing.T) {
	for name, boxArt := range map[string]string{
		"vp-edge-light":     geraetesuche.BoxArtEdgeLight,
		"vp-edge-industrie": geraetesuche.BoxArtEdgeIndustrie,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			sim, err := v5sim.Start("127.0.0.1:0", 2985159064)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sim.Close() })
			// Deye hybrid_3p: PV 1000 W + 1200 W, SoC 57 %.
			sim.Set(map[uint16]uint16{
				0x0000: 0x0005,
				0x024b: 5230, 0x024c: 57, 0x024e: 0xfa24,
				0x026b: 0xf704, 0x02c4: 0xffff,
				0x028d: 1800, 0x02a0: 1000, 0x02a1: 1200,
			})

			cfg := boxConfig(t, boxArt)
			a, err := agent.New(cfg)
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			t.Cleanup(cancel)
			if err := a.Start(ctx); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(a.Stop)
			_, port, _ := net.SplitHostPort(sim.Addr())
			simPort, _ := strconv.Atoi(port)
			if _, err := a.SetInverter(inverter.SelectionRequest{
				Brand: "deye", Model: "sun-12k-sg04lp3",
				Connection: inverter.Connection{IP: "127.0.0.1", Port: simPort, Serial: "2985159064"},
			}); err != nil {
				t.Fatal(err)
			}

			bus := startTraegerBus(t, cfg.LocalMQTTAddr)
			cfg.LocalMQTTAddr = bus.ln.Addr().String()
			stop, err := startLayer1(name, boxArt)(ctx, cfg, a)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(stop)

			select {
			case <-bus.wieder:
			case <-time.After(time.Minute):
				t.Fatal("Layer 1 fragt den lokalen Bus nach einer unbestaetigten Anmeldung nicht noch einmal")
			}
			// The link state travels on its own topic and may arrive after the
			// reading.
			deadline := time.Now().Add(time.Minute)
			for {
				s := a.State.Get()
				if s.LastReading["pv_power_kw"] == 2.2 && s.InverterLink == "up" {
					if s.LastReading["soc_pct"] != 57 {
						t.Fatalf("Messwerte %v", s.LastReading)
					}
					break
				}
				if time.Now().After(deadline) {
					t.Fatalf("keine Messwerte nach dem langsamen Start: Verbindung %q, Messwerte %v", s.InverterLink, s.LastReading)
				}
				time.Sleep(25 * time.Millisecond)
			}
		})
	}
}

func boxConfig(t *testing.T, boxArt string) config.Config {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.BoxArt = boxArt
	cfg.PortalBaseURL = "http://127.0.0.1:9" // enrollment just retries
	cfg.Ref = "VP-LIGHT-0001"
	cfg.LocalMQTTAddr = ln.Addr().String()
	cfg.HTTPAddr = "127.0.0.1:0"
	cfg.OcppEnabled = false
	// The derived durations config.Load() computes.
	cfg.SetpointInterval = time.Duration(cfg.SetpointIntervalSeconds) * time.Second
	cfg.ReconcileInterval = time.Duration(cfg.ReconcileIntervalSeconds) * time.Second
	cfg.UnclaimConfirm = time.Duration(cfg.UnclaimConfirmMinutes) * time.Minute
	cfg.CalibrationTTL = time.Duration(cfg.CalibrationTTLSeconds) * time.Second
	return cfg
}
