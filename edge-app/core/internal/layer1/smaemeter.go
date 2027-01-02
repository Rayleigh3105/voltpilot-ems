package layer1

import (
	"context"
	"errors"
	"math"
	"strconv"
	"strings"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/smaemeter"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/sources"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/testconn"
)

// An SMA Energy Meter or Sunny Home Manager as an additional source: the box
// waits for the meter's next multicast telegram (internal/smaemeter) and sends
// nothing. Roles and channels are the Shelly meter's (shellyem.go). The serial
// number is the device's identity; the sender's address is not.

// CommSmaEmeter is the way's communication id (inverter.CommSmaEmeter).
const CommSmaEmeter = smaemeter.Communication

// emeterWait is how long a read waits for a telegram. The meter sends at least
// once a second.
const emeterWait = 3 * time.Second

type smaEmeterPlan struct {
	Serial uint32
	Addr   string // lane key: there is no socket of its own
	Invert bool
}

func planSmaEmeter(conn map[string]any) (*smaEmeterPlan, string) {
	text, _ := conn["serial"].(string)
	serial, err := strconv.ParseUint(strings.TrimSpace(text), 10, 32)
	if err != nil || serial == 0 {
		return nil, "keine Seriennummer des Zählers"
	}
	return &smaEmeterPlan{Serial: uint32(serial), Addr: "sma_emeter:" + strconv.FormatUint(serial, 10),
		Invert: truthy(conn["invert_grid_sign"])}, ""
}

func (r *Runtime) readSmaEmeter(ctx context.Context, p *smaEmeterPlan) (smaemeter.Telegram, error) {
	ctx, cancel := context.WithTimeout(ctx, emeterWait)
	defer cancel()
	read := r.opts.Emeter
	if read == nil {
		read = smaemeter.Read
	}
	return read(ctx, p.Serial)
}

// smaEmeterValues is the role's channel of one telegram with the meter's
// details, or why there is none. A value the telegram does not carry stays
// absent.
func smaEmeterValues(t smaemeter.Telegram, role string, invert bool) (map[string]float64, string) {
	var values map[string]float64
	switch role {
	case sources.RoleNetz:
		values = map[string]float64{"power_kw": t.PowerKw(invert)}
		if amps, volts, ok := smaEmeterPhases(t, invert); ok {
			sources.PutGridPhases(values, amps, volts)
		}
	case sources.RoleConsumer:
		values = map[string]float64{"load_kw": t.PowerKw(invert)}
	default:
		return nil, "ein Zähler liefert keinen PV-Wert - als Netz-Zähler oder als Unterzähler (Verbraucher) anlegen"
	}
	bezug, einsp := t.ImportWh, t.ExportWh
	if invert {
		bezug, einsp = einsp, bezug
	}
	if bezug != nil {
		values[sources.MeterEnergyKwh] = round3(*bezug / 1000)
	}
	if einsp != nil {
		values[sources.MeterEnergyExportKwh] = round3(*einsp / 1000)
	}
	for i, ch := range []string{sources.MeterPowerL1Kw, sources.MeterPowerL2Kw, sources.MeterPowerL3Kw} {
		if ph := t.Phases[i]; ph.HasPower {
			v := ph.PowerW
			if invert {
				v = -v
			}
			values[ch] = round3(v / 1000)
		}
	}
	return values, ""
}

// smaEmeterPhases is the signed current and the voltage per phase: the
// telegram's current is a magnitude, its direction the sign of the phase's
// active power.
func smaEmeterPhases(t smaemeter.Telegram, invert bool) (amps, volts [3]float64, ok bool) {
	for i, ph := range t.Phases {
		if !ph.HasPower || !ph.HasCurrent {
			return amps, volts, false
		}
		amps[i] = math.Abs(ph.CurrentA)
		if (ph.PowerW < 0) != (invert && ph.PowerW != 0) {
			amps[i] = -amps[i]
		}
		volts[i] = ph.VoltageV
	}
	return amps, volts, true
}

func smaEmeterWhy(err error) string {
	if errors.Is(err, smaemeter.ErrSilent) {
		return "SMA-Zaehler: " + err.Error()
	}
	return "SMA-Zaehler: Empfang nicht moeglich: " + err.Error()
}

// readSmaEmeterSource is the source executor's read of the meter.
func (r *Runtime) readSmaEmeterSource(ctx context.Context, p sourcePlan) sourceOutcome {
	t, err := r.readSmaEmeter(ctx, p.SmaEmeter)
	out := sourceOutcome{requests: 1}
	if err != nil {
		out.why, out.class = smaEmeterWhy(err), "timeout"
		return out
	}
	out.values, out.why = smaEmeterValues(t, p.Role, p.SmaEmeter.Invert)
	if out.values == nil {
		out.class = "invalid_response"
	}
	return out
}

// testSmaEmeter is "Verbindung testen": silence is no_answer, a telegram is ok
// with the role's value.
func (r *Runtime) testSmaEmeter(ctx context.Context, sel *selection, role string) testReadResult {
	p, why := planSmaEmeter(sel.Connection)
	if p == nil {
		return testReadResult{ErrorCode: testconn.ErrInvalidRequest, Message: why}
	}
	t, err := r.readSmaEmeter(ctx, p)
	if err != nil {
		return testReadResult{ErrorCode: testconn.ErrNoAnswer,
			Message: "Von diesem Zähler kommt nichts an. Prüfen Sie die Seriennummer und ob Zähler und Box im selben Netzwerk sind."}
	}
	if strings.TrimSpace(role) == "" || role == "grid-meter" {
		return testReadResult{OK: true, Reading: toTestReading(map[string]float64{"power_kw": t.PowerKw(p.Invert)}, role)}
	}
	values, why := smaEmeterValues(t, role, p.Invert)
	if values == nil {
		return testReadResult{ErrorCode: testconn.ErrInvalidRequest, Message: why}
	}
	return testReadResult{OK: true, Reading: toTestReading(values, role)}
}
