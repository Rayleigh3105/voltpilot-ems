package cloud

// Herzschlag nur mit geänderten Blöcken (Vertrag docs/contracts/mqtt-status-bloecke.md).
// Quelle der Absicht: Auftrag VOE-158 "Herzschlag-Blöcke" - Takt bleibt 15 s,
// Blöcke nur bei inhaltlicher Änderung (ohne Zeitstempel), bei Verbindungsaufbau,
// auf Anforderung des Portals und spätestens alle 15 Minuten vollständig.

import (
	"encoding/json"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/enroll"
)

func f64(v float64) *float64 { return &v }

// realistische Anlage: Hybrid-Wechselrichter, zwei Erzeuger, ein Zähler.
func anlageQuellen(t0 time.Time, pv float64, health string) *SourcesSummary {
	// ReadAt hängt an der Uhr der Box, wie ts im Herzschlag - nicht an t0.
	at := time.Now().Add(-2 * time.Second).UTC().Format(time.RFC3339Nano)
	return &SourcesSummary{ReportedAt: t0.UTC().Format(time.RFC3339Nano), Entries: []SourceEntry{
		{ID: "inverter", Kind: "primary", Label: "Deye", Brand: "deye", Model: "sun-12k-sg04lp3",
			PvKw: f64(pv), PowerKw: f64(-1.2), LoadKw: f64(0.9), Health: health, ReadAt: at,
			Bms: map[string]float64{"bms_soc_pct": 71, "bms_voltage_v": 52.4}},
		{ID: "src-fronius", Kind: "source", Role: "pv-generation", Label: "Fronius", Brand: "fronius",
			Model: "symo", PvKw: f64(pv * 2), Health: "ok", ReadAt: at},
		{ID: "src-shelly", Kind: "source", Role: "grid-meter", Label: "Shelly Pro 3EM", Brand: "shelly",
			Model: "pro-3em", PowerKw: f64(-1.2), Health: "ok", ReadAt: at},
	}}
}

func anlageEntities(t0 time.Time) *EntitiesSummary {
	at := t0.UTC().Format(time.RFC3339Nano)
	return &EntitiesSummary{Revision: "rev-7", AppliedAt: "2026-12-01T08:00:00Z", Count: 2,
		IDs: []string{"e1", "e2"},
		Observed: map[string]EntityObserved{
			"e1": {EntityType: "pv-inverter", Health: "ok", LastTelemetryAt: at, Channels: []string{"pv_power_kw"}},
		},
		LocalSetup: []LocalSetupEntry{{ID: "inverter", Kind: "inverter", Brand: "deye", Model: "sun-12k-sg04lp3"}}}
}

func beat(t *testing.T, l *Link, t0 time.Time, pv float64, health string, extra ...StatusExtension) {
	t.Helper()
	if err := l.PublishStatus("default", f64(71), nil, anlageEntities(t0), nil, anlageQuellen(t0, pv, health),
		nil, nil, &UpdateSummary{Backend: UpdateBackendCompose, Current: "edge-1", State: UpdateStateIdle},
		nil, nil, nil, append(extra, StatusExtension{Supports: []string{"events", "sprungprobe"}})...); err != nil {
		t.Fatal(err)
	}
}

func (s *statusSink) waitCount(t *testing.T, n int) [][]byte {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		if len(s.msgs) >= n {
			out := append([][]byte(nil), s.msgs...)
			s.mu.Unlock()
			return out
		}
		s.mu.Unlock()
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("expected %d status messages", n)
	return nil
}

func decode(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func stand(m map[string]any) string {
	b, _ := m["bloecke"].(map[string]any)
	s, _ := b["stand"].(string)
	return s
}

// Der erste Schlag ist voll; danach trägt ein Schlag, dessen Blöcke sich nur
// durch Zeitstempel und Messwerte unterscheiden, keinen davon - die Messwerte
// reisen in source_readings, und der Schlag ist ein Bruchteil des vollen.
func TestUnveraenderteBloeckeFehlenImTeilSchlag(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-1")
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)

	beat(t, link, t0, 3.0, "ok")
	beat(t, link, t0.Add(15*time.Second), 3.4, "ok")
	msgs := sink.waitCount(t, 2)
	voll, teil := decode(t, msgs[0]), decode(t, msgs[1])

	if stand(voll) != "voll" || stand(teil) != "teil" {
		t.Fatalf("Stand = %q, %q; want voll, teil", stand(voll), stand(teil))
	}
	for _, name := range []string{"entities", "sources", "supports", "update"} {
		if _, ok := voll[name]; !ok {
			t.Fatalf("voller Schlag ohne Block %s", name)
		}
		if _, ok := teil[name]; ok {
			t.Fatalf("Teil-Schlag trägt den unveränderten Block %s", name)
		}
	}
	sums := teil["bloecke"].(map[string]any)["pruefsumme"].(map[string]any)
	for _, name := range []string{"entities", "sources", "supports", "update"} {
		if s, _ := sums[name].(string); len(s) != 16 {
			t.Fatalf("Prüfsumme %s = %v, want 16 hex characters", name, sums[name])
		}
	}
	readings, ok := teil["source_readings"].([]any)
	if !ok || len(readings) != 3 {
		t.Fatalf("source_readings = %v, want 3 Quellen", teil["source_readings"])
	}
	first := readings[0].(map[string]any)
	if first["id"] != "inverter" || first["pv_kw"] != 3.4 || first["age_s"] != float64(2) {
		t.Fatalf("source_readings[0] = %v, want inverter 3.4 kW vor 2 s", first)
	}
	// Kennungen, Zeit, Steuerquelle und Ladestand bleiben in jedem Schlag.
	for _, k := range []string{"tenant_id", "site_id", "device_id", "ts", "control_source", "soc_pct", "version"} {
		if _, ok := teil[k]; !ok {
			t.Fatalf("Teil-Schlag verliert %s", k)
		}
	}
	if len(msgs[1])*2 > len(msgs[0]) {
		t.Fatalf("Teil-Schlag %d B ist nicht deutlich kleiner als der volle (%d B)", len(msgs[1]), len(msgs[0]))
	}
}

// Ändert sich der Inhalt eines Blocks (hier: eine Quelle wird "stale"), folgt
// genau dieser Block; die anderen bleiben aus.
func TestGeaenderterBlockFolgtAllein(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-1")
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)

	beat(t, link, t0, 3.0, "ok")
	beat(t, link, t0.Add(15*time.Second), 3.0, "stale")
	got := decode(t, sink.waitCount(t, 2)[1])

	if stand(got) != "teil" {
		t.Fatalf("Stand = %q, want teil", stand(got))
	}
	if _, ok := got["sources"]; !ok {
		t.Fatal("geänderter Block sources fehlt")
	}
	if _, ok := got["entities"]; ok {
		t.Fatal("unveränderter Block entities steht trotzdem im Schlag")
	}
}

// Das Portal verlangt einen vollen Schlag: der nächste trägt alles, der danach
// wieder nur Änderungen.
func TestAnforderungDesPortalsErzwingtEinenVollenSchlag(t *testing.T) {
	sink := startStatusSink(t)
	link := connectedLink(t, sink, "edge-1")
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)

	beat(t, link, t0, 3.0, "ok")
	beat(t, link, t0.Add(15*time.Second), 3.0, "ok")
	link.delta.Voll()
	beat(t, link, t0.Add(30*time.Second), 3.0, "ok")
	beat(t, link, t0.Add(45*time.Second), 3.0, "ok")
	msgs := sink.waitCount(t, 4)

	want := []string{"voll", "teil", "voll", "teil"}
	for i, w := range want {
		if got := stand(decode(t, msgs[i])); got != w {
			t.Fatalf("Schlag %d: Stand %q, want %q", i, got, w)
		}
	}
}

// Spätestens nach StatusVollAlle kommt alles wieder, auch ohne Änderung; ein
// Block, der verschwindet, lässt sich aus "teil" nicht lesen und löst voll aus.
func TestVollSpaetestensNachFristUndBeiVerschwundenemBlock(t *testing.T) {
	d := newStatusDelta()
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	mk := func(withSupports bool) map[string]any {
		p := map[string]any{"ts": t0.Format(time.RFC3339Nano), "update": map[string]any{"state": "idle"}}
		if withSupports {
			p["supports"] = []string{"events"}
		}
		return p
	}
	stand := func(p map[string]any) string { return p["bloecke"].(map[string]any)["stand"].(string) }

	p := mk(true)
	d.plan(p, t0)
	if stand(p) != "voll" {
		t.Fatal("erster Schlag muss voll sein")
	}
	p = mk(true)
	d.plan(p, t0.Add(StatusVollAlle-time.Second))
	if stand(p) != "teil" {
		t.Fatal("kurz vor der Frist bleibt der Schlag teil")
	}
	p = mk(true)
	d.plan(p, t0.Add(StatusVollAlle))
	if stand(p) != "voll" {
		t.Fatal("nach der Frist muss der Schlag voll sein")
	}
	p = mk(false)
	d.plan(p, t0.Add(StatusVollAlle+time.Second))
	if stand(p) != "voll" {
		t.Fatal("verschwundener Block supports verlangt einen vollen Schlag")
	}
}

// Scheitert das Senden, hat das Portal den Stand nicht: der nächste Schlag
// trägt wieder alles.
func TestGescheitertesSendenMachtDenNaechstenSchlagVoll(t *testing.T) {
	d := newStatusDelta()
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	mk := func() map[string]any { return map[string]any{"update": map[string]any{"state": "idle"}} }
	d.plan(mk(), t0)
	// Ein Teil-Schlag lässt den unveränderten Block weg, scheitert aber beim Senden.
	p := mk()
	undo := d.plan(p, t0.Add(15*time.Second))
	if _, ok := p["update"]; ok {
		t.Fatal("Vorbedingung: der Teil-Schlag lässt den unveränderten Block weg")
	}
	undo()
	p = mk()
	d.plan(p, t0.Add(30*time.Second))
	if _, ok := p["update"]; !ok {
		t.Fatal("nach gescheitertem Senden muss der Block wieder folgen")
	}
}

// Die Prüfsumme zählt Inhalt, nicht Zeit und nicht die Messwerte je Quelle.
func TestPruefsummeIgnoriertZeitUndLesewerteAberNichtInhalt(t *testing.T) {
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	a := blockSumme("sources", anlageQuellen(t0, 3.0, "ok"))
	if b := blockSumme("sources", anlageQuellen(t0.Add(time.Minute), 9.9, "ok")); a != b {
		t.Fatalf("Zeit und Messwerte ändern die Prüfsumme: %s != %s", a, b)
	}
	if c := blockSumme("sources", anlageQuellen(t0, 3.0, "stale")); a == c {
		t.Fatal("Gesundheit einer Quelle muss die Prüfsumme ändern")
	}
	e := blockSumme("entities", anlageEntities(t0))
	// last_telemetry_at zählt auf die Minute: das Portal zeigt es als Alter.
	if e != blockSumme("entities", anlageEntities(t0.Add(30*time.Second))) {
		t.Fatal("30 s Unterschied in last_telemetry_at ändert die Prüfsumme von entities")
	}
	if e == blockSumme("entities", anlageEntities(t0.Add(time.Hour))) {
		t.Fatal("eine Stunde Unterschied in last_telemetry_at muss die Prüfsumme von entities ändern")
	}
	changed := anlageEntities(t0)
	changed.Revision = "rev-8"
	if e == blockSumme("entities", changed) {
		t.Fatal("neue Revision muss die Prüfsumme von entities ändern")
	}
}

// Die Bitte des Portals kommt über den Broker an: die Box macht den nächsten
// Schlag voll und weckt den Herzschlag.
func TestStatusAnforderungUeberBrokerWecktUndMachtVoll(t *testing.T) {
	sink := startStatusSink(t)
	woken := make(chan struct{}, 1)
	l, err := New(Options{
		Identity:        enroll.Identity{TenantID: testTenant, SiteID: testSite, DeviceID: testDevice},
		DevURL:          "tcp://" + sink.addr,
		DevClientID:     "vp-status-anforderung-test",
		Version:         "edge-1",
		OnStatusRequest: func() { woken <- struct{}{} },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(l.Close)
	l.Connect()
	for i := 0; !l.Connected() && i < 250; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	beat(t, l, t0, 3.0, "ok")
	beat(t, l, t0.Add(15*time.Second), 3.0, "ok")

	if err := sink.server.Publish(l.topic(TopicStatusAnforderung), []byte("{}"), false, 1); err != nil {
		t.Fatal(err)
	}
	select {
	case <-woken:
	case <-time.After(5 * time.Second):
		t.Fatal("die Anforderung weckt den Herzschlag nicht")
	}
	beat(t, l, t0.Add(30*time.Second), 3.0, "ok")
	msgs := sink.waitCount(t, 3)
	if got := stand(decode(t, msgs[2])); got != "voll" {
		t.Fatalf("Schlag nach der Anforderung: Stand %q, want voll", got)
	}
}

// Jede Downlink-Nachricht wird nach der Behandlung bestätigt (Projektregel):
// sonst liefert der Broker die Anforderung bei jedem Verbindungsaufbau erneut
// und erzwingt jedes Mal einen vollen Schlag.
func TestStatusAnforderungWirdBestaetigt(t *testing.T) {
	l, err := New(Options{
		Identity: enroll.Identity{TenantID: testTenant, SiteID: testSite, DeviceID: testDevice},
		DevURL:   "tcp://127.0.0.1:1",
		Version:  "edge-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(l.Close)
	for _, route := range l.downlinks {
		if route.topic != l.topic(TopicStatusAnforderung) {
			continue
		}
		msg := &commandAckMessage{payload: []byte("{}")}
		route.handler(nil, msg)
		if msg.acks != 1 {
			t.Fatalf("Quittungen = %d, want 1", msg.acks)
		}
		return
	}
	t.Fatal("keine Route für die Statusanforderung")
}

// Die Portal-Leser von logik, koppel und direktvermarktung messen ihre Frist
// (2 bis 10 min) an der Ankunft des Blocks: sie dürfen im Teil-Schlag nie fehlen
// (Review VOE-181, F2).
func TestFristBlockeFehlenNieImTeilSchlag(t *testing.T) {
	d := newStatusDelta()
	t0 := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	mk := func() map[string]any {
		return map[string]any{
			"update":            map[string]any{"state": "idle"},
			"logik":             map[string]any{"revision": "l1"},
			"koppel":            map[string]any{"stand": "ok"},
			"direktvermarktung": map[string]any{"profil": "p1"},
		}
	}
	d.plan(mk(), t0)
	p := mk()
	d.plan(p, t0.Add(15*time.Second))
	if _, ok := p["update"]; ok {
		t.Fatal("Vorbedingung: ein unveränderter Delta-Block fehlt im Teil-Schlag")
	}
	for _, name := range []string{"logik", "koppel", "direktvermarktung"} {
		if _, ok := p[name]; !ok {
			t.Errorf("%s fehlt im Teil-Schlag, obwohl sein Leser die Ankunft misst", name)
		}
	}
}
