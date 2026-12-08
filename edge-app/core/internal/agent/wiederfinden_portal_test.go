package agent

// Wiederfinden on a PORTAL-managed plant (Befund 3, Seegmüller 26.11. and
// 07.12.2026): the box writes nothing there - every local edit is refused -
// so what it learns and confirms travels to the portal in the heartbeat
// (component_apply.wiederfinden). The portal's side (unambiguous MAC match,
// old -> new in the protocol) is proven in the api's WiederfindenAbgleichTest.

import (
	"bytes"
	"context"
	"log/slog"
	"net/netip"
	"strings"
	"testing"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/entities"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche/geraetesim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche/suche"
)

const wfHuaweiEntity = "7b2f4a10-0000-0000-0000-0000000000a1"

// wfHuaweiDriver is the Seegmüller shape: a Huawei SUN2000 over its dongle
// (huawei_modbus), created in the portal - with or without a pinned MAC.
func wfHuaweiDriver(ip, mac string) string {
	conn := `"ip":"` + ip + `","port":502,"unit_id":1`
	if mac != "" {
		conn += `,"mac":"` + mac + `"`
	}
	return `{"brand":"huawei","model":"sun2000-m1","communication":"huawei_modbus","connection":{` + conn + `}}`
}

func wfPortalPlant(t *testing.T, a *Agent, rev, ip, mac string) {
	t.Helper()
	a.applyEntityRegistry(portalPush(rev,
		applyEntity(wfHuaweiEntity, entities.TypeBatteryHybrid, wfHuaweiDriver(ip, mac))))
	if !a.PortalManagedComponents() {
		t.Fatalf("push %s not applied: %+v", rev, a.componentRecord())
	}
	sel, ok, err := a.invStore.Load()
	if err != nil || !ok || sel.Connection.IP != ip || sel.Connection.MAC != mac {
		t.Fatalf("selection after %s: %+v ok=%v err=%v", rev, sel.Connection, ok, err)
	}
}

// wfLiestWechselrichter stages "the box is reading the inverter right now".
func wfLiestWechselrichter(a *Agent) {
	a.srcMu.Lock()
	a.lastPrimaryAt = time.Now()
	a.srcMu.Unlock()
}

func wfMeldungen(a *Agent) []cloud.WiederfindenMeldung {
	sum := a.componentApplySummary()
	if sum == nil {
		return nil
	}
	return sum.Wiederfinden
}

// wfLog captures the default logger for one test (the agent package runs its
// tests sequentially).
func wfLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return &buf
}

// TestWiederfindenPortalMeldetGelernteMAC: the Huawei carries no MAC; the box
// reads it and the ARP answer at its configured address names one. Instead of
// the refused local write (formerly a WARN every two minutes), the MAC goes
// to the portal - and the local configuration stays exactly the push.
func TestWiederfindenPortalMeldetGelernteMAC(t *testing.T) {
	a := wfAgent(t)
	log := wfLog(t)
	wfPortalPlant(t, a, "r1", "192.168.178.40", "")
	wfLiestWechselrichter(a)
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{}}, []suche.Nachbar{
		{IP: netip.MustParseAddr("192.168.178.40"), MAC: wfMac("00:11:22:aa:bb:30"), Schnittstelle: "eth0"},
	})

	a.wiederfindenTick(context.Background())
	a.wiederfindenTick(context.Background())

	got := wfMeldungen(a)
	want := cloud.WiederfindenMeldung{EntityID: wfHuaweiEntity, MAC: "00:11:22:aa:bb:30", IP: "192.168.178.40"}
	if len(got) != 1 || got[0] != want {
		t.Fatalf("heartbeat wiederfinden = %+v, want [%+v]", got, want)
	}
	sel, _, _ := a.invStore.Load()
	if sel.Connection.MAC != "" || sel.Connection.IP != "192.168.178.40" {
		t.Fatalf("the box must not write on a portal-managed plant: %+v", sel.Connection)
	}
	if strings.Contains(log.String(), "level=WARN") {
		t.Fatalf("no WARN expected:\n%s", log.String())
	}
	if n := strings.Count(log.String(), "dem Portal gemeldet"); n != 1 {
		t.Fatalf("the report is logged once, not every tick (%d):\n%s", n, log.String())
	}

	// The portal stored the MAC and pushed it back: the report is answered.
	wfPortalPlant(t, a, "r2", "192.168.178.40", "00:11:22:aa:bb:30")
	a.wiederfindenTick(context.Background())
	if got := wfMeldungen(a); len(got) != 0 {
		t.Fatalf("answered report must be dropped: %+v", got)
	}
}

// TestWiederfindenPortalLerntOhneFrischeLesungNichts: the box has no fresh
// reading of the Huawei - whatever answers at .40 may already be another
// device (the dongle had moved before anything was pinned). Nothing is
// reported; a wrong MAC in the portal would make the device unfindable.
func TestWiederfindenPortalLerntOhneFrischeLesungNichts(t *testing.T) {
	a := wfAgent(t)
	wfPortalPlant(t, a, "r1", "192.168.178.40", "")
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{}}, []suche.Nachbar{
		{IP: netip.MustParseAddr("192.168.178.40"), MAC: wfMac("00:11:22:aa:bb:99"), Schnittstelle: "eth0"},
	})

	a.wiederfindenTick(context.Background())

	if got := wfMeldungen(a); len(got) != 0 {
		t.Fatalf("no MAC may be reported without a fresh reading: %+v", got)
	}
}

// TestWiederfindenPortalMeldetMACNurWoSieAnkommt: a Deye over solarman_v5
// keeps no MAC through the box's normalization (inverter.KeepsMAC) - a MAC
// the portal stored would be dropped again on the way back, and the box would
// learn and report it forever. Nothing is reported.
func TestWiederfindenPortalMeldetMACNurWoSieAnkommt(t *testing.T) {
	a := wfAgent(t)
	a.applyEntityRegistry(portalPush("r1",
		applyEntity(wfHuaweiEntity, entities.TypeBatteryHybrid, applyDeyeDriver)))
	if !a.PortalManagedComponents() {
		t.Fatalf("push not applied: %+v", a.componentRecord())
	}
	wfLiestWechselrichter(a)
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{}}, []suche.Nachbar{
		{IP: netip.MustParseAddr("192.168.0.28"), MAC: wfMac("00:11:22:aa:bb:30"), Schnittstelle: "eth0"},
	})

	a.wiederfindenTick(context.Background())

	if got := wfMeldungen(a); len(got) != 0 {
		t.Fatalf("a MAC the box cannot carry must not be reported: %+v", got)
	}
}

// TestWiederfindenPortalMeldetNeueAdresse: the Huawei with its pinned MAC is
// silent at .40; the same MAC answers at .41 and the search's own Huawei
// recogniser confirms it there. The box reports old -> new and keeps reading
// the pushed address until the portal's push names the new one.
func TestWiederfindenPortalMeldetNeueAdresse(t *testing.T) {
	a := wfAgent(t)
	mb, err := geraetesim.StartModbus("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer mb.Close()
	mb.SetzeText(1, 30000, 15, "SUN2000-3KTL-M1")
	mb.SetzeText(1, 30015, 10, "2102xxxxxx")
	wfPortalPlant(t, a, "r1", "192.168.178.40", "00:11:22:aa:bb:30")
	arp := []suche.Nachbar{
		{IP: netip.MustParseAddr("192.168.178.41"), MAC: wfMac("00:11:22:aa:bb:30"), Schnittstelle: "eth0"},
	}
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{"192.168.178.41:502": mb.Addr()}}, arp)

	a.wiederfindenTick(context.Background())

	got := wfMeldungen(a)
	want := cloud.WiederfindenMeldung{EntityID: wfHuaweiEntity, MAC: "00:11:22:aa:bb:30",
		IP: "192.168.178.40", NewIP: "192.168.178.41"}
	if len(got) != 1 || got[0] != want {
		t.Fatalf("heartbeat wiederfinden = %+v, want [%+v]", got, want)
	}
	sel, _, _ := a.invStore.Load()
	if sel.Connection.IP != "192.168.178.40" {
		t.Fatalf("the box must not adopt the address itself: %+v", sel.Connection)
	}

	// The portal adopted .41 and pushed it: the precheck finds the MAC there,
	// and the report is answered.
	wfPortalPlant(t, a, "r2", "192.168.178.41", "00:11:22:aa:bb:30")
	a.wiederfindenTick(context.Background())
	if got := wfMeldungen(a); len(got) != 0 {
		t.Fatalf("answered report must be dropped: %+v", got)
	}
}

// TestWiederfindenWarntJeGeraetNurEinmal: a device that is gone stays gone
// across many ticks - one WARN line, not one every two minutes. Once it is
// back, a later loss warns again.
func TestWiederfindenWarntJeGeraetNurEinmal(t *testing.T) {
	a := wfAgent(t)
	log := wfLog(t)
	wfPortalPlant(t, a, "r1", "192.168.178.40", "00:11:22:aa:bb:30")
	weg := []suche.Nachbar{
		{IP: netip.MustParseAddr("192.168.178.90"), MAC: wfMac("00:11:22:aa:bb:99"), Schnittstelle: "eth0"},
	}
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{}}, weg)

	for i := 0; i < 2; i++ {
		a.wiederfindenTick(context.Background())
	}
	if n := strings.Count(log.String(), "nirgends mehr gefunden"); n != 1 {
		t.Fatalf("WARN once per device, got %d:\n%s", n, log.String())
	}
	if got := wfMeldungen(a); len(got) != 0 {
		t.Fatalf("a device found nowhere is not reported: %+v", got)
	}

	// Back at its address, then gone again: a new incident, a new line.
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{}}, []suche.Nachbar{
		{IP: netip.MustParseAddr("192.168.178.40"), MAC: wfMac("00:11:22:aa:bb:30"), Schnittstelle: "eth0"},
	})
	a.wiederfindenTick(context.Background())
	wfNetzwerk(a, &wfNetz{ziele: map[string]string{}}, weg)
	a.wiederfindenTick(context.Background())
	if n := strings.Count(log.String(), "nirgends mehr gefunden"); n != 2 {
		t.Fatalf("a new loss after recovery warns again, got %d:\n%s", n, log.String())
	}
}
