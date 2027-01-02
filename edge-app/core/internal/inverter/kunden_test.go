package inverter

// A model can be locked for customers until it was checked on real hardware;
// what is choosable today stays choosable.

import (
	"strings"
	"testing"
	"time"
)

// VOE-595, captain on new brands: "Ja, gesperrt bis zur Prüfung." SMA and
// SolarEdge are locked until a real device was checked; every other model
// stays choosable.
func TestALockedModelIsNotOfferedOrAcceptedOnTheBoxPage(t *testing.T) {
	cat := DefaultCatalog()
	offered := map[string]bool{}
	for _, b := range cat.ForCustomers().Brands {
		for _, m := range b.Models {
			offered[b.ID+"/"+m.ID] = true
		}
	}
	// VOE-609 adds SMA's meter to the locked ones.
	locked := map[string]string{BrandSMA + "/sma-sunspec": BrandSMA,
		BrandSMA + "/" + ModelSmaEnergyMeter: BrandSMA, BrandSolarEdge + "/solaredge-sunspec": BrandSolarEdge}
	for _, b := range cat.Brands {
		for _, m := range b.Models {
			key := b.ID + "/" + m.ID
			if _, want := locked[key]; offered[key] == want {
				t.Errorf("%s offered = %v, want %v", key, offered[key], !want)
			}
		}
	}
	for key, brand := range locked {
		if err := cat.CustomerCheck(brand, strings.TrimPrefix(key, brand+"/")); err == nil {
			t.Errorf("%s is accepted on the box page", key)
		}
	}
	if err := cat.CustomerCheck(BrandKaco, "kaco-blueplanet-15-0-tl3"); err != nil {
		t.Errorf("a choosable model is refused: %v", err)
	}
}

// VOE-595: SunSpec Modbus TCP, read only, on the unit and port each maker
// answers on as delivered (SMA unit 126, SolarEdge port 1502).
func TestSMAAndSolarEdgeReadOverSunSpecOnTheMakersDefaults(t *testing.T) {
	cat := DefaultCatalog()
	for _, c := range []struct {
		brand, model string
		port, unit   int
	}{{BrandSMA, "sma-sunspec", 502, 126}, {BrandSolarEdge, "solaredge-sunspec", 1502, 1}} {
		sel, err := cat.Normalize(SelectionRequest{Brand: c.brand, Model: c.model,
			Connection: Connection{IP: "192.168.0.30"}}, time.Unix(0, 0).UTC())
		if err != nil {
			t.Fatal(err)
		}
		if sel.Communication != CommSunSpecTCP || sel.Family != FamSunSpecLive || sel.ControlTier != ControlTierReadOnly ||
			sel.Connection.Port != c.port || sel.Connection.UnitID != c.unit {
			t.Errorf("%s: %+v", c.brand, sel)
		}
	}
}
