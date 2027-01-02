package inverter

import "slices"

// lockedMsg is what the box page answers for a model customers may not choose.
const lockedMsg = "Dieses Modell ist noch nicht freigegeben."

func (m Model) locked() bool { return m.CustomerSelectable != nil && !*m.CustomerSelectable }

// ForCustomers is the catalog as the box page offers it: without locked models.
func (c Catalog) ForCustomers() Catalog {
	brands := slices.Clone(c.Brands)
	for i := range brands {
		brands[i].Models = slices.DeleteFunc(slices.Clone(brands[i].Models), Model.locked)
	}
	c.Brands = slices.DeleteFunc(brands, func(b Brand) bool {
		return len(b.Models) == 0 && len(c.Brands) > 0
	})
	return c
}

// CustomerCheck refuses a locked model typed on the box page.
func (c Catalog) CustomerCheck(brand, model string) error {
	for _, b := range c.Brands {
		for _, m := range b.Models {
			if b.ID == brand && m.ID == model && m.locked() {
				return &ValidationError{Msg: lockedMsg}
			}
		}
	}
	return nil
}
