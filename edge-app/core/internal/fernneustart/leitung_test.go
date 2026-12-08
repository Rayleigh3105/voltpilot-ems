package fernneustart

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"
)

type attrappe struct {
	mu        sync.Mutex
	kann      map[string]bool
	aufrufe   []string
	fehler    error
	bootID    string
	bootSeit  time.Time
	programmF func() error
}

func (a *attrappe) Kann(s string) bool { a.mu.Lock(); defer a.mu.Unlock(); return a.kann[s] }
func (a *attrappe) merke(s string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.aufrufe = append(a.aufrufe, s)
	return a.fehler
}
func (a *attrappe) Programm() error              { return a.merke(StufeProgramm) }
func (a *attrappe) Tunnel(context.Context) error { return a.merke(StufeTunnel) }
func (a *attrappe) Box(context.Context) error    { return a.merke(StufeBox) }
func (a *attrappe) BootID() string               { a.mu.Lock(); defer a.mu.Unlock(); return a.bootID }
func (a *attrappe) BoxLaeuftSeit(time.Time) (time.Time, bool) {
	return a.bootSeit, !a.bootSeit.IsZero()
}
func (a *attrappe) gerufen() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]string(nil), a.aufrufe...)
}

type aufbau struct {
	l       *Leitung
	aus     *attrappe
	ablage  *Ablage
	jetzt   time.Time
	update  bool
	gesandt chan Quittung
	warten  chan time.Duration
}

var testID = Identitaet{TenantID: "11111111-1111-4111-8111-111111111111",
	SiteID: "22222222-2222-4222-8222-222222222222", DeviceID: "33333333-3333-4333-8333-333333333333"}

func neuerAufbau(t *testing.T, verzeichnis string) *aufbau {
	t.Helper()
	b := &aufbau{
		aus:     &attrappe{kann: map[string]bool{StufeProgramm: true, StufeTunnel: true, StufeBox: true}, bootID: "boot-1"},
		ablage:  NeueAblage(verzeichnis),
		jetzt:   time.Date(2026, 12, 8, 10, 0, 5, 0, time.UTC),
		gesandt: make(chan Quittung, 16),
		warten:  make(chan time.Duration),
	}
	b.l = NeueLeitung(Optionen{
		Identitaet:   func() Identitaet { return testID },
		Ablage:       b.ablage,
		Ausfuehrer:   b.aus,
		UpdateLaeuft: func() bool { return b.update },
		Senden: func(q Quittung) error {
			if _, err := q.Nutzlast(testID); err != nil {
				t.Errorf("die Box sendet eine ungültige Quittung: %v", err)
			}
			b.gesandt <- q
			return nil
		},
		Jetzt:     func() time.Time { return b.jetzt },
		Gestartet: time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC),
		Warten:    func(d time.Duration) { b.warten <- d },
	})
	return b
}

func auftrag(id, stufe string, am time.Time) []byte {
	raw, _ := json.Marshal(map[string]any{"schema_version": "1.0", "tenant_id": testID.TenantID,
		"site_id": testID.SiteID, "device_id": testID.DeviceID, "auftrag_id": id, "stufe": stufe,
		"ausgeloest_am": am.Format(time.RFC3339), "gueltig_bis": am.Add(Frist).Format(time.RFC3339),
		"befehl": "rm -rf /"})
	return raw
}

func (b *aufbau) quittung(t *testing.T) Quittung {
	t.Helper()
	select {
	case q := <-b.gesandt:
		return q
	case <-time.After(5 * time.Second):
		t.Fatal("keine Quittung")
	}
	return Quittung{}
}

func (b *aufbau) keineQuittung(t *testing.T) {
	t.Helper()
	select {
	case q := <-b.gesandt:
		t.Fatalf("unerwartete Quittung %+v", q)
	case <-time.After(100 * time.Millisecond):
	}
}

func (b *aufbau) gewartet(t *testing.T, d time.Duration) {
	t.Helper()
	select {
	case got := <-b.warten:
		if got != d {
			t.Fatalf("gewartet %v, erwartet %v", got, d)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nicht gewartet")
	}
}

const (
	id1 = "44444444-4444-4444-8444-444444444441"
	id2 = "44444444-4444-4444-8444-444444444442"
	id3 = "44444444-4444-4444-8444-444444444443"
)

// Tunnel: angenommen, 2 s warten, ausführen, ausgefuehrt - in dieser Folge.
func TestFernNeustartTunnelAngenommenDannAusgefuehrt(t *testing.T) {
	b := neuerAufbau(t, t.TempDir())
	b.l.Nimm(auftrag(id1, StufeTunnel, b.jetzt.Add(-5*time.Second)))
	fertig := b.l.Fertig()
	if q := b.quittung(t); q.Zustand != Angenommen || q.Stufe != StufeTunnel || q.AuftragID != id1 {
		t.Fatalf("erste Quittung %+v", q)
	}
	b.gewartet(t, AusfuehrenNach)
	if q := b.quittung(t); q.Zustand != Ausgefuehrt || q.LaeuftSeit != nil {
		t.Fatalf("zweite Quittung %+v", q)
	}
	<-fertig
	if got := b.aus.gerufen(); len(got) != 1 || got[0] != StufeTunnel {
		t.Fatalf("ausgeführt %v", got)
	}
	if e := b.ablage.Lesen(); len(e) != 1 || !e[0].Gemeldet || e[0].Stufe != StufeTunnel {
		t.Fatalf("Ablage %+v", e)
	}
}

func TestFernNeustartTunnelFehlgeschlagen(t *testing.T) {
	b := neuerAufbau(t, "")
	b.aus.fehler = errors.New("ifup: exit 1")
	b.l.Nimm(auftrag(id1, StufeTunnel, b.jetzt))
	b.quittung(t)
	b.gewartet(t, AusfuehrenNach)
	if q := b.quittung(t); q.Zustand != Fehlgeschlagen || q.Grund != GrundBefehlFehlgeschlagen {
		t.Fatalf("Quittung %+v", q)
	}
}

// Derselbe Auftrag zweimal (QoS 1) führt nie zweimal aus - auch nicht nach
// einem Neustart des Programms (neue Leitung, dieselbe Ablage).
func TestFernNeustartDerselbeAuftragNieZweimal(t *testing.T) {
	dir := t.TempDir()
	b := neuerAufbau(t, dir)
	b.l.Nimm(auftrag(id1, StufeBox, b.jetzt))
	fertig := b.l.Fertig()
	b.quittung(t)
	b.gewartet(t, AusfuehrenNach)
	b.gewartet(t, NeustartSpaetestens)
	b.quittung(t)
	<-fertig // kein_neustart: die Attrappe startet nichts neu (Quittung davor)
	b.l.Nimm(auftrag(id1, StufeBox, b.jetzt))
	b.keineQuittung(t)

	nach := neuerAufbau(t, dir)
	nach.l.Nimm(auftrag(id1, StufeBox, nach.jetzt))
	nach.keineQuittung(t)
	if got := append(b.aus.gerufen(), nach.aus.gerufen()...); len(got) != 1 {
		t.Fatalf("ausgeführt %v", got)
	}
}

// Höchstens ein Box-Neustart je 15 min, je Stufe gezählt.
func TestFernNeustartAbstandJeStufe(t *testing.T) {
	dir := t.TempDir()
	b := neuerAufbau(t, dir)
	b.l.Nimm(auftrag(id1, StufeBox, b.jetzt))
	fertig := b.l.Fertig()
	b.quittung(t)
	b.gewartet(t, AusfuehrenNach)
	b.gewartet(t, NeustartSpaetestens)
	b.quittung(t)
	<-fertig

	// Nach dem Neustart (neue Leitung, dieselbe Ablage), 14 min später.
	nach := neuerAufbau(t, dir)
	nach.jetzt = b.jetzt.Add(14 * time.Minute)
	nach.l.Nimm(auftrag(id2, StufeBox, nach.jetzt))
	if q := nach.quittung(t); q.Zustand != Abgelehnt || q.Grund != GrundZuOft {
		t.Fatalf("14 min: %+v", q)
	}
	// Eine andere Stufe zählt nicht mit.
	nach.l.Nimm(auftrag(id3, StufeTunnel, nach.jetzt))
	fertig = nach.l.Fertig()
	if q := nach.quittung(t); q.Zustand != Angenommen {
		t.Fatalf("tunnel: %+v", q)
	}
	nach.gewartet(t, AusfuehrenNach)
	nach.quittung(t)
	<-fertig
	// Eine zurückgesprungene Uhr öffnet den Abstand nicht.
	nach.jetzt = b.jetzt.Add(-10 * time.Minute)
	nach.l.Nimm(auftrag("44444444-4444-4444-8444-444444444444", StufeBox, nach.jetzt))
	if q := nach.quittung(t); q.Grund != GrundZuOft {
		t.Fatalf("Uhr zurück: %+v", q)
	}
	// 15 min später wieder.
	nach.jetzt = b.jetzt.Add(15 * time.Minute)
	nach.l.Nimm(auftrag("44444444-4444-4444-8444-444444444445", StufeBox, nach.jetzt))
	if q := nach.quittung(t); q.Zustand != Angenommen {
		t.Fatalf("15 min: %+v", q)
	}
}

func TestFernNeustartAblehnungen(t *testing.T) {
	for _, f := range []struct {
		name  string
		stufe string
		setze func(*aufbau)
		grund string
	}{
		{"tunnel_nicht_eingerichtet", StufeTunnel, func(b *aufbau) { b.aus.kann[StufeTunnel] = false }, GrundNichtUnterstuetzt},
		{"update_programm", StufeProgramm, func(b *aufbau) { b.update = true }, GrundUpdateLaeuft},
		{"update_box", StufeBox, func(b *aufbau) { b.update = true }, GrundUpdateLaeuft},
		{"abgelaufen", StufeBox, func(b *aufbau) { b.jetzt = b.jetzt.Add(5 * time.Minute) }, GrundAbgelaufen},
	} {
		t.Run(f.name, func(t *testing.T) {
			b := neuerAufbau(t, t.TempDir())
			am := b.jetzt
			f.setze(b)
			b.l.Nimm(auftrag(id1, f.stufe, am))
			if q := b.quittung(t); q.Zustand != Abgelehnt || q.Grund != f.grund || q.Stufe != f.stufe {
				t.Fatalf("Quittung %+v", q)
			}
			if got := b.aus.gerufen(); len(got) != 0 {
				t.Fatalf("ausgeführt %v", got)
			}
			if e := b.ablage.Lesen(); len(e) != 0 {
				t.Fatalf("eine Ablehnung schreibt nichts: %+v", e)
			}
		})
	}
	// Während eines Updates geht der Tunnel.
	b := neuerAufbau(t, "")
	b.update = true
	b.l.Nimm(auftrag(id1, StufeTunnel, b.jetzt))
	if q := b.quittung(t); q.Zustand != Angenommen {
		t.Fatalf("tunnel im Update: %+v", q)
	}
}

// Solange ein Auftrag läuft, kein zweiter - auch keine andere Stufe.
func TestFernNeustartLaeuftSchon(t *testing.T) {
	b := neuerAufbau(t, "")
	b.l.Nimm(auftrag(id1, StufeTunnel, b.jetzt))
	b.quittung(t) // angenommen; die Ausführung wartet auf b.warten
	b.l.Nimm(auftrag(id2, StufeBox, b.jetzt))
	if q := b.quittung(t); q.Zustand != Abgelehnt || q.Grund != GrundLaeuftSchon || q.AuftragID != id2 {
		t.Fatalf("Quittung %+v", q)
	}
	b.gewartet(t, AusfuehrenNach)
	b.quittung(t)
}

// Fremde Box, kaputte Nutzlast, unbekannte Stufe: still, nichts ausgeführt.
func TestFernNeustartVerwirftStill(t *testing.T) {
	b := neuerAufbau(t, "")
	fremd := Identitaet{TenantID: testID.TenantID, SiteID: testID.SiteID, DeviceID: "99999999-9999-4999-8999-999999999999"}
	raw, _ := json.Marshal(map[string]any{"schema_version": "1.0", "tenant_id": fremd.TenantID, "site_id": fremd.SiteID,
		"device_id": fremd.DeviceID, "auftrag_id": id1, "stufe": StufeBox,
		"ausgeloest_am": b.jetzt.Format(time.RFC3339), "gueltig_bis": b.jetzt.Add(time.Minute).Format(time.RFC3339)})
	for _, n := range [][]byte{raw, []byte("reboot"), []byte(`{}`),
		[]byte(fmt.Sprintf(`{"schema_version":"1.0","tenant_id":%q,"site_id":%q,"device_id":%q,"auftrag_id":%q,"stufe":"shell"}`,
			testID.TenantID, testID.SiteID, testID.DeviceID, id1))} {
		b.l.Nimm(n)
	}
	b.keineQuittung(t)
	if got := b.aus.gerufen(); len(got) != 0 {
		t.Fatalf("ausgeführt %v", got)
	}
}

// Programm und Box melden nach dem Start nach; die Boot-Kennung entscheidet,
// ob die Box wirklich neu gestartet ist - nie die Uhr.
func TestFernNeustartNachmelden(t *testing.T) {
	dir := t.TempDir()
	vorher := neuerAufbau(t, dir)
	alt := vorher.jetzt.Add(-30 * time.Hour)
	_ = vorher.ablage.Aendern(func([]Eintrag) []Eintrag {
		return []Eintrag{
			{AuftragID: id1, Stufe: StufeProgramm, AngenommenAm: vorher.jetzt},
			{AuftragID: id2, Stufe: StufeBox, AngenommenAm: vorher.jetzt.Add(-20 * time.Minute), BootID: "boot-1"},
			{AuftragID: id3, Stufe: StufeTunnel, AngenommenAm: vorher.jetzt.Add(-time.Minute)},
			{AuftragID: "44444444-4444-4444-8444-444444444449", Stufe: StufeBox, AngenommenAm: alt, BootID: "boot-0"},
			{AuftragID: "44444444-4444-4444-8444-44444444444a", Stufe: StufeTunnel, AngenommenAm: alt, Gemeldet: true},
		}
	})

	nach := neuerAufbau(t, dir)
	nach.aus.bootID = "boot-2"
	nach.aus.bootSeit = nach.jetzt.Add(-90 * time.Second)
	nach.jetzt = vorher.jetzt.Add(2 * time.Minute)
	nach.l.Nachmelden()
	got := map[string]Quittung{}
	for range 3 {
		q := nach.quittung(t)
		got[q.AuftragID] = q
	}
	nach.keineQuittung(t)
	if q := got[id1]; q.Zustand != Ausgefuehrt || q.LaeuftSeit == nil || !q.LaeuftSeit.Equal(nach.l.o.Gestartet) {
		t.Fatalf("programm: %+v", q)
	}
	if q := got[id2]; q.Zustand != Ausgefuehrt || q.LaeuftSeit == nil || !q.LaeuftSeit.Equal(nach.aus.bootSeit) {
		t.Fatalf("box: %+v", q)
	}
	if q := got[id3]; q.Zustand != Fehlgeschlagen || q.Grund != GrundUnterbrochen {
		t.Fatalf("tunnel: %+v", q)
	}
	for _, e := range nach.ablage.Lesen() {
		if !e.Gemeldet {
			t.Fatalf("nicht gemeldet: %+v", e)
		}
	}
	// Ein zweites Verbinden meldet nichts noch einmal.
	nach.l.Nachmelden()
	nach.keineQuittung(t)

	// Dieselbe Boot-Kennung: die Box ist gar nicht neu gestartet.
	gleich := neuerAufbau(t, t.TempDir())
	_ = gleich.ablage.Aendern(func([]Eintrag) []Eintrag {
		return []Eintrag{{AuftragID: id2, Stufe: StufeBox, AngenommenAm: gleich.jetzt, BootID: "boot-1"}}
	})
	gleich.l.Nachmelden()
	if q := gleich.quittung(t); q.Zustand != Fehlgeschlagen || q.Grund != GrundKeinNeustart {
		t.Fatalf("gleiche Boot-Kennung: %+v", q)
	}
}

// Ein Auftrag, den dieses Programm noch ausführt, wird nicht nachgemeldet.
func TestFernNeustartNachmeldenUebergehtDenLaufenden(t *testing.T) {
	b := neuerAufbau(t, "")
	b.l.Nimm(auftrag(id1, StufeTunnel, b.jetzt))
	b.quittung(t)
	b.l.Nachmelden()
	b.keineQuittung(t)
	b.gewartet(t, AusfuehrenNach)
	if q := b.quittung(t); q.Zustand != Ausgefuehrt {
		t.Fatalf("%+v", q)
	}
}

// Wer die Ablage nicht schreiben kann, führt nichts aus.
func TestFernNeustartOhneAblageKeineAusfuehrung(t *testing.T) {
	dir := t.TempDir()
	b := neuerAufbau(t, dir+"/fehlt/\x00")
	b.l.Nimm(auftrag(id1, StufeBox, b.jetzt))
	if q := b.quittung(t); q.Zustand != Fehlgeschlagen || q.Grund != GrundBefehlFehlgeschlagen {
		t.Fatalf("%+v", q)
	}
	b.keineQuittung(t)
	if got := b.aus.gerufen(); len(got) != 0 {
		t.Fatalf("ausgeführt %v", got)
	}
}

// Die Ablage hält höchstens MerkenHoechstens Aufträge, die jüngsten.
func TestFernNeustartAblageBegrenzt(t *testing.T) {
	a := NeueAblage(t.TempDir())
	start := time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)
	for i := range 12 {
		e := Eintrag{AuftragID: fmt.Sprintf("44444444-4444-4444-8444-4444444444%02d", i), Stufe: StufeTunnel,
			AngenommenAm: start.Add(time.Duration(i) * time.Hour)}
		if err := a.Aendern(func(alt []Eintrag) []Eintrag { return append(alt, e) }); err != nil {
			t.Fatal(err)
		}
	}
	e := a.Lesen()
	if len(e) != MerkenHoechstens || e[0].AuftragID != "44444444-4444-4444-8444-444444444404" {
		t.Fatalf("%d Einträge, erster %s", len(e), e[0].AuftragID)
	}
}
