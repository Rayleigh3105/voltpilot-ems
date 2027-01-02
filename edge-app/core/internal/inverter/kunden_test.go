package inverter

// A model can be locked for customers until it was checked on real hardware;
// what is choosable today stays choosable.

import "testing"

func TestALockedModelIsNotOfferedOrAcceptedOnTheBoxPage(t *testing.T) {
	no := false
	cat := DefaultCatalog()
	offered := 0
	for _, b := range cat.ForCustomers().Brands {
		offered += len(b.Models)
	}
	total := 0
	for _, b := range cat.Brands {
		total += len(b.Models)
	}
	if offered != total {
		t.Fatalf("no built-in model is locked today: offered %d of %d", offered, total)
	}

	brand := cat.Brands[0].ID
	cat.Brands[0].Models = append(cat.Brands[0].Models, Model{ID: "neu", Label: "Neu", CustomerSelectable: &no})
	for _, m := range cat.ForCustomers().Brands[0].Models {
		if m.ID == "neu" {
			t.Error("the locked model is offered")
		}
	}
	if err := cat.CustomerCheck(brand, "neu"); err == nil {
		t.Error("the locked model is accepted")
	}
	if err := cat.CustomerCheck(brand, cat.Brands[0].Models[0].ID); err != nil {
		t.Errorf("a choosable model is refused: %v", err)
	}
}
