//go:build !wallboxsim

package wallbox

// Darf reports which stages a model is released for. The release program reads
// it from the sheet alone.
func (b Blatt) Darf() (pruefen, steuern bool) { return b.Freigabe.Pruefen, b.Freigabe.Steuern }
