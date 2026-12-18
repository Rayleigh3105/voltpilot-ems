package agent

// Lab probe (VOE-158 messwerte-buendeln): counts the bytes of the v2 telemetry
// uplink on the wire between the real agent publisher and a broker, for a
// Light-shaped box (3 inverters + grid meter, narrow channel sets) and an
// Industrie-shaped box (the same plus a PLC register image entity with 60
// channels). Not part of the normal gate: it runs rounds in real time.
//
//	VP_LAB_BYTES=1 go test ./internal/agent -run TestLabV2UplinkBytes -v -count=1
//
// The proxy parses MQTT packets: a PUBLISH to .../v2/telemetry counts its full
// packet bytes, a PUBACK counts 4 bytes for such a packet id. TLS record
// framing (about 22-29 bytes per record) comes on top on the real link and is
// not counted here.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
)

type labCounter struct {
	mu       sync.Mutex
	pubBytes int
	pubMsgs  int
	ackBytes int
	ids      map[uint16]bool
}

func mqttPackets(r io.Reader, fn func(first byte, body []byte, total int)) {
	hdr := make([]byte, 1)
	for {
		if _, err := io.ReadFull(r, hdr); err != nil {
			return
		}
		rem, mult, n := 0, 1, 1
		for {
			b := make([]byte, 1)
			if _, err := io.ReadFull(r, b); err != nil {
				return
			}
			n++
			rem += int(b[0]&0x7f) * mult
			if b[0]&0x80 == 0 {
				break
			}
			mult *= 128
		}
		body := make([]byte, rem)
		if _, err := io.ReadFull(r, body); err != nil {
			return
		}
		fn(hdr[0], body, n+rem)
	}
}

func (c *labCounter) serve(t *testing.T, ln net.Listener, upstream string) {
	for {
		in, err := ln.Accept()
		if err != nil {
			return
		}
		out, err := net.Dial("tcp", upstream)
		if err != nil {
			_ = in.Close()
			continue
		}
		go func() { // box -> broker: forward verbatim while parsing a copy
			pr, pw := io.Pipe()
			go mqttPackets(pr, func(first byte, body []byte, total int) {
				if first>>4 != 3 || len(body) < 2 {
					return
				}
				tl := int(body[0])<<8 | int(body[1])
				if 2+tl > len(body) || !strings.HasSuffix(string(body[2:2+tl]), "/v2/telemetry") {
					return
				}
				c.mu.Lock()
				c.pubBytes += total
				c.pubMsgs++
				if first>>1&3 > 0 && 4+tl <= len(body) {
					c.ids[uint16(body[2+tl])<<8|uint16(body[3+tl])] = true
				}
				c.mu.Unlock()
			})
			_, _ = io.Copy(io.MultiWriter(out, pw), in)
			_ = pw.Close()
			_ = out.Close()
		}()
		go func() { // broker -> box
			pr, pw := io.Pipe()
			go mqttPackets(pr, func(first byte, body []byte, total int) {
				if first>>4 == 4 && len(body) == 2 {
					id := uint16(body[0])<<8 | uint16(body[1])
					c.mu.Lock()
					if c.ids[id] {
						c.ackBytes += total
					}
					c.mu.Unlock()
				}
			})
			_, _ = io.Copy(io.MultiWriter(in, pw), out)
			_ = pw.Close()
			_ = in.Close()
		}()
	}
}

func labRegistry(ids []string, channels map[string][]string) []byte {
	var ents []map[string]any
	for _, id := range ids {
		var measure []any
		for _, ch := range channels[id] {
			measure = append(measure, map[string]any{"channel": ch, "unit": "kW"})
		}
		ents = append(ents, map[string]any{
			"entity_id": id, "entity_type": "wallbox", "label": "lab " + id[len(id)-2:],
			"capabilities": map[string]any{"measure": measure, "actuate": []any{map[string]any{"command": "on_off"}}},
			"guards": map[string]any{"limits": map[string]any{"max_consumption_kw": 11.0},
				"failsafe": map[string]any{"behavior": "release"}},
		})
	}
	raw, _ := json.Marshal(map[string]any{
		"schema_version": "1.0", "tenant_id": tTenant, "site_id": tSite, "device_id": tDevice,
		"revision": "rev-lab", "published_at": time.Now().UTC().Format(time.RFC3339), "entities": ents})
	return raw
}

func TestLabV2UplinkBytes(t *testing.T) {
	if os.Getenv("VP_LAB_BYTES") == "" {
		t.Skip("lab probe: set VP_LAB_BYTES=1")
	}
	const rounds = 24
	const cadence = 5 * time.Second
	profiles := []struct {
		name  string
		extra int // register image channels of the PLC entity (0 = none)
	}{{"edge-light", 0}, {"edge-industrie", 60}}
	for _, prof := range profiles {
		t.Run(prof.name, func(t *testing.T) {
			ids := []string{
				"8c305f21-9e4d-4f60-c1b2-3d4e5f607101", "8c305f21-9e4d-4f60-c1b2-3d4e5f607102",
				"8c305f21-9e4d-4f60-c1b2-3d4e5f607103", "8c305f21-9e4d-4f60-c1b2-3d4e5f607104"}
			chans := map[string][]string{}
			wr := []string{"pv_power_kw", "energy_kwh", "ac_voltage_v", "ac_frequency_hz", "temperature_c"}
			for _, id := range ids[:3] {
				chans[id] = wr
			}
			chans[ids[3]] = []string{"power_kw", "energy_import_kwh", "energy_export_kwh", "voltage_v"}
			if prof.extra > 0 {
				sps := "8c305f21-9e4d-4f60-c1b2-3d4e5f607105"
				ids = append(ids, sps)
				for i := 0; i < prof.extra; i++ {
					chans[sps] = append(chans[sps], fmt.Sprintf("reg_%03d", i))
				}
			}

			cb := startRestartablePlainBroker(t)
			cb.publishRetained(fmt.Sprintf("ems/%s/%s/%s/v2/entities", tTenant, tSite, tDevice), labRegistry(ids, chans))
			ln, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer ln.Close()
			c := &labCounter{ids: map[uint16]bool{}}
			go c.serve(t, ln, cb.addr)

			cfg := config.Defaults()
			cfg.DataDir = t.TempDir()
			cfg.LocalMQTTAddr = fmt.Sprintf("127.0.0.1:%d", freePort(t))
			cfg.DevTenantID, cfg.DevSiteID, cfg.DevDeviceID = tTenant, tSite, tDevice
			cfg.DevCloudURL = "tcp://" + ln.Addr().String()
			cfg.SetpointInterval = time.Second
			cfg.SetpointIntervalSeconds = 1
			a, err := New(cfg)
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if err := a.Start(ctx); err != nil {
				t.Fatal(err)
			}
			defer a.Stop()
			waitFor(t, 20*time.Second, "cloud connected", func() bool { return a.State.Get().CloudConnected })
			waitFor(t, 20*time.Second, "registry", func() bool {
				a.entMu.Lock()
				defer a.entMu.Unlock()
				return a.entRegistry.Find(ids[len(ids)-1]) != nil
			})

			pub := pahoClient(t, cfg.LocalMQTTAddr, "lab-pub")
			// Devices answer at different moments of a round, as polled devices do.
			offsets := []time.Duration{0, 400 * time.Millisecond, 900 * time.Millisecond, 1500 * time.Millisecond, 2000 * time.Millisecond}
			for r := 0; r < rounds; r++ {
				start := time.Now()
				for i, id := range ids {
					if d := time.Until(start.Add(offsets[i])); d > 0 {
						time.Sleep(d)
					}
					ch := map[string]float64{}
					for _, name := range chans[id] {
						ch[name] = 100 + float64(r*7+i)/3.0
					}
					raw, _ := json.Marshal(map[string]any{"schema_version": "1.0", "entity_id": id,
						"ts": time.Now().UTC().Format(time.RFC3339Nano), "channels": ch})
					if tok := pub.Publish("edge/entities/"+id+"/telemetry", 1, false, raw); tok.Wait() && tok.Error() != nil {
						t.Fatal(tok.Error())
					}
				}
				time.Sleep(time.Until(start.Add(cadence)))
			}
			waitFor(t, 20*time.Second, "buffer drained", func() bool { return a.State.Get().BufferPending == 0 })
			time.Sleep(2 * time.Second)
			c.mu.Lock()
			defer c.mu.Unlock()
			total := c.pubBytes + c.ackBytes
			perDay := float64(total) / float64(rounds) * 86400 / cadence.Seconds() / 1e6
			t.Logf("LAB %s: %d rounds x %d entities (%d readings) -> %d v2 messages, publish %d B + PUBACK %d B = %d B (%.1f B per round, %.2f MB/day at 5 s, MQTT payload only, no TLS framing)",
				prof.name, rounds, len(ids), rounds*len(ids), c.pubMsgs, c.pubBytes, c.ackBytes, total,
				float64(total)/float64(rounds), perDay)
		})
	}
}
