package agent

// Laborbeleg mit gezählten Bytes: der ECHTE Agent (Edge Light und Edge Industrie
// laufen als dasselbe Go-Programm, nur BoxArt unterscheidet sie) gegen einen
// Broker im selben Prozess, echter Herzschlagtakt von 15 s. Gezählt wird jede
// status-Nachricht, wie sie den Broker erreicht.
//
// Quelle der Absicht: Auftrag VOE-158 "Herzschlag-Blöcke" und die Weisung
// d:edge-gleichziehen (Beleg auf Edge Light UND Edge Industrie). Die
// Zählung gilt dem Nutzlast-Anteil; TLS, TCP und Quittungen kommen je Nachricht
// gleich dazu und sind in der Tagesrechnung des Auftrags enthalten.
//
// Ausgabe der Zahlen: VP_LABOR_AUSGABE=<Datei> hängt je Box-Art eine Zeile an.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/config"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
)

func (cb *plainCloudBroker) statusPayloads() []string {
	cb.mu.Lock()
	defer cb.mu.Unlock()
	return append([]string(nil), cb.statuses...)
}

func TestLaborHerzschlagBloeckeGezaehlteBytes(t *testing.T) {
	if testing.Short() {
		t.Skip("Laborlauf mit echtem 15-s-Takt")
	}
	for _, art := range []string{geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie, geraetesuche.BoxArtDocker} {
		art := art
		t.Run(art, func(t *testing.T) {
			t.Parallel()
			cb := startPlainCloudBroker(t)
			cb.publishRetained(fmt.Sprintf("ems/%s/%s/%s/v2/entities", tTenant, tSite, tDevice),
				registryPush("rev-1", true))
			cfg := config.Defaults()
			cfg.BoxArt = art
			cfg.DataDir = t.TempDir()
			cfg.LocalMQTTAddr = fmt.Sprintf("127.0.0.1:%d", freePort(t))
			cfg.DevTenantID, cfg.DevSiteID, cfg.DevDeviceID = tTenant, tSite, tDevice
			cfg.DevCloudURL = "tcp://" + cb.addr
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
			waitFor(t, 15*time.Second, "cloud connected", func() bool { return a.State.Get().CloudConnected })

			// Laufende Messung, wie sie Schicht 1 jede Sekunde liefert; die Werte ändern sich.
			l1 := startLayer1(t, cfg.LocalMQTTAddr)
			pub := pahoClient(t, cfg.LocalMQTTAddr, "lab-ent-pub")
			stop, beendet := make(chan struct{}), make(chan struct{})
			// Der Schreiber meldet Fehler über t; er muss enden, bevor der Test den Agenten stoppt,
			// sonst scheitert ein Schlag, der gerade beim Abbau läuft, den fertigen Test.
			defer func() { close(stop); <-beendet }()
			go func() {
				defer close(beendet)
				tick := time.NewTicker(time.Second)
				defer tick.Stop()
				for i := 0; ; i++ {
					select {
					case <-stop:
						return
					case now := <-tick.C:
						pv := 4.0 + float64(i%7)/10
						l1.publishTelemetry(t, now, pv, 1.0, 50, 100)
						pub.Publish("edge/entities/"+entProducer+"/telemetry", 0, false, []byte(fmt.Sprintf(
							`{"schema_version":"1.0","entity_id":"%s","ts":"%s","channels":{"pv_power_kw":%.2f}}`,
							entProducer, now.UTC().Format(time.RFC3339), pv)))
					}
				}
			}()

			stand := func(raw string) (string, bool) {
				var m struct {
					Entities *json.RawMessage `json:"entities"`
					Bloecke  struct {
						Stand string `json:"stand"`
					} `json:"bloecke"`
				}
				if err := json.Unmarshal([]byte(raw), &m); err != nil {
					t.Fatal(err)
				}
				return m.Bloecke.Stand, m.Entities != nil
			}
			// Der erste Schlag kann vor dem Registry-Push der Anlage liegen und ist dann kleiner als eine
			// volle Box. Als Maß für "voll" dient darum der Schlag, den die Box auf die Anforderung des
			// Portals sendet, sobald ihre Entities im Herzschlag stehen.
			waitFor(t, 120*time.Second, "Herzschlag mit Entities", func() bool {
				for _, raw := range cb.statusPayloads() {
					if _, ok := stand(raw); ok {
						return true
					}
				}
				return false
			})
			if first, _ := stand(cb.statusPayloads()[0]); first != "voll" {
				t.Fatalf("erster Herzschlag ist %q, muss voll sein", first)
			}
			vorAnforderung := len(cb.statusPayloads())
			if err := cb.server.Publish(fmt.Sprintf("ems/%s/%s/%s/v2/status-anforderung", tTenant, tSite, tDevice),
				[]byte(`{"schema_version":"1.0"}`), false, 1); err != nil {
				t.Fatal(err)
			}
			vollAb := -1
			waitFor(t, 60*time.Second, "voller Herzschlag auf Anforderung", func() bool {
				for i, raw := range cb.statusPayloads() {
					if st, _ := stand(raw); i >= vorAnforderung && st == "voll" {
						vollAb = i
						return true
					}
				}
				return false
			})
			// Acht Schläge im echten Takt: einer voll, danach nur Änderungen.
			waitFor(t, 180*time.Second, "acht Herzschläge", func() bool { return len(cb.statusPayloads()) >= vollAb+8 })
			msgs := cb.statusPayloads()[vollAb:]
			voll := len(msgs[0])
			var teilSumme, teilN int
			for _, raw := range msgs[1:] {
				if st, _ := stand(raw); st == "teil" {
					teilSumme += len(raw)
					teilN++
				}
			}
			if teilN < 3 {
				t.Fatalf("nur %d Teil-Herzschläge von %d - die Blöcke fehlen nicht", teilN, len(msgs))
			}
			teil := teilSumme / teilN
			t.Logf("%s: erster Herzschlag (voll): %s", art, msgs[0])
			t.Logf("%s: letzter Teil-Herzschlag: %s", art, msgs[len(msgs)-1])
			// Voll ist so groß wie der alte Schlag. Acht Schläge (über 100 s) enthalten mindestens einen
			// Minutenwechsel, in dem die Entities wegen last_telemetry_at einmal mitkommen; der Mittelwert
			// zählt das ein, ein einzelner Schlag nicht.
			if teil*100 > voll*60 {
				t.Fatalf("Teil-Herzschlag %d B im Mittel ist nicht deutlich kleiner als der volle (%d B)", teil, voll)
			}
			// Tagesrechnung des Auftrags: 15-s-Takt = 5760 Schläge, davon alle 15 min einer voll (96).
			vorher := 5760 * voll
			nachher := 96*voll + (5760-96)*teil
			t.Logf("%s: voll %d B, teil %d B (Mittel aus %d), Nutzlast/Tag %.2f MB vorher -> %.2f MB nachher",
				art, voll, teil, teilN, float64(vorher)/1e6, float64(nachher)/1e6)
			if p := os.Getenv("VP_LABOR_AUSGABE"); p != "" {
				f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
				if err == nil {
					fmt.Fprintf(f, "%s voll_B=%d teil_B=%d schlaege=%d tag_vorher_MB=%.2f tag_nachher_MB=%.2f\n",
						art, voll, teil, len(msgs), float64(vorher)/1e6, float64(nachher)/1e6)
					f.Close()
				}
			}
		})
	}
}
