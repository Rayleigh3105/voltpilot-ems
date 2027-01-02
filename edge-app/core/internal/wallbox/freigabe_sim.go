//go:build wallboxsim

package wallbox

// Darf releases every model for checking and steering in a program built for
// the simulator (edge-light/test/wallbox-probe.sh). No release build sets the
// tag.
func (b Blatt) Darf() (pruefen, steuern bool) { return true, true }
