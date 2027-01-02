package suche

import (
	"context"
	"net/netip"
	"slices"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
)

// Intent: an SMA or SolarEdge with Modbus off (as delivered) shows up in the
// device search so the customer learns where to switch it on.
func TestSMAUndSolarEdgeMitAusgeschaltetemModbus(t *testing.T) {
	n := neuesTestnetz()
	// .70 SMA and .71 SolarEdge as delivered: nothing listens. .72 carries a
	// SolarEdge card but its Modbus port answers: it is not "off".
	n.modbus(t, "192.168.178.72:1502")
	for _, ip := range []string{"192.168.178.70", "192.168.178.71", "192.168.178.72"} {
		n.antwortet[ip] = true
	}
	arp := []Nachbar{
		{IP: netip.MustParseAddr("192.168.178.70"), MAC: mac("00:40:ad:00:00:70"), Schnittstelle: "eth0"},
		{IP: netip.MustParseAddr("192.168.178.71"), MAC: mac("00:27:02:00:00:71"), Schnittstelle: "eth0"},
		{IP: netip.MustParseAddr("192.168.178.72"), MAC: mac("00:27:02:00:00:72"), Schnittstelle: "eth0"},
	}
	u := Umgebung{BoxArt: geraetesuche.BoxArtEdgeLight, Dial: n.dial, Takt: testTakt, Rundruf: &fakeRundruf{},
		Schnittstellen: func() ([]Schnittstelle, error) {
			return []Schnittstelle{{Name: "eth0", Prefixe: []netip.Prefix{netip.MustParsePrefix("192.168.178.21/24")}}}, nil
		},
		Routen: func() ([]Route, error) {
			return []Route{{Schnittstelle: "eth0", Ziel: netip.MustParsePrefix("192.168.178.0/24")}}, nil
		},
		Nachbarn: func() ([]Nachbar, error) { return arp, nil },
		Anstoss:  func(context.Context, netip.Addr) error { return nil },
		Spur:     func(context.Context, string) (func(), bool) { return func() {}, true },
	}
	l, grund := Neu(u, nil)
	if grund != "" {
		t.Fatal(grund)
	}
	aus := l.Suche(context.Background())
	if err := ergebnisAus(aus).Pruefe(geraetesuche.BoxArtEdgeLight); err != nil {
		t.Fatalf("the box would send a result the contract refuses: %v", err)
	}
	sma := fundVon(t, aus.Funde, "sma:192.168.178.70:502")
	if sma.Hersteller != "sma" || sma.Hindernis != "lokale_api_aus" || sma.Anbindung != "uebernehmen" || sma.Verbindung.Communication != "sunspec_tcp" ||
		!slices.Equal(sma.Merkmale, []string{"netzkarte_sma", "modbus_ports_zu"}) {
		t.Fatalf("SMA: %+v", sma)
	}
	se := fundVon(t, aus.Funde, "sunspec:192.168.178.71:1502")
	if se.Hersteller != "solaredge" || se.Hindernis != "lokale_api_aus" || se.Erkennung != "wahrscheinlich" {
		t.Fatalf("SolarEdge: %+v", se)
	}
	for _, f := range aus.Funde {
		if f.Verbindung.IP == "192.168.178.72" && f.Hindernis == "lokale_api_aus" {
			t.Fatalf("an open Modbus port reported as off: %+v", f)
		}
	}
}
