package agent

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/cloud"
)

// uptimePfad is the kernel's uptime, the same clock the key fetcher writes
// ("laufzeit" in schluessel-holen.sh: cut -d. -f1 /proc/uptime).
const uptimePfad = "/proc/uptime"

// wartungGrundMax bounds the fetcher's reason in the heartbeat (the cloud
// keeps at most 300 characters, V20261208213000).
const wartungGrundMax = 300

// wartungStand is what the key fetcher of the maintenance tunnel
// (edge-light/openwrt/files/usr/libexec/vp-wartung/schluessel-holen.sh) last
// recorded in its RAM directory - "Tunnel-Gesundheit ehrlich melden"
// (Seegmüller edge-cyhchfr, 07.12.2026): handshake and keepalive of the tunnel
// kept running while the box took nothing in through it, and the portal
// showed the tunnel as fine. Only the fetcher knows whether the maintenance
// server still ANSWERS.
//
// It only READS. nil whenever there is nothing honest to say: no Go-core box,
// no fetcher directory (Docker box, Edge Industrie with its own fetcher, a box
// without service-tunnel.sh), or an unreadable uptime or timestamp.
func (a *Agent) wartungStand() *cloud.WartungStand {
	if a.wartungStandFn != nil {
		return a.wartungStandFn()
	}
	if !a.isLight() || a.Cfg.WartungDir == "" {
		return nil
	}
	return wartungStandAus(a.Cfg.WartungDir, uptimePfad)
}

// wartungStandAus reads the fetcher's files:
//
//	zuletzt  box uptime (whole seconds) of the last VALID answer of the
//	         maintenance server; missing = none since the box started
//	grund    why the last request got no valid answer; missing = it worked
//
// Both live under /tmp: a reboot clears them together with the uptime, so
// "zuletzt" never lies in a previous boot.
func wartungStandAus(dir, uptime string) *cloud.WartungStand {
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		return nil
	}
	laufzeit, ok := sekundenAus(uptime)
	if !ok {
		return nil
	}
	out := &cloud.WartungStand{LaufzeitS: laufzeit}
	zuletzt, ok := sekundenAus(filepath.Join(dir, "zuletzt"))
	switch {
	case ok && zuletzt <= laufzeit:
		vor := laufzeit - zuletzt
		out.AntwortVorS = &vor
	case ok:
		return nil // a time after "now": not this boot, say nothing
	default:
		if _, err := os.Stat(filepath.Join(dir, "zuletzt")); !errors.Is(err, fs.ErrNotExist) {
			return nil // there but unreadable: no claim rather than "never"
		}
	}
	out.Grund = wartungGrund(filepath.Join(dir, "grund"))
	return out
}

// sekundenAus reads the leading whole seconds of a file ("12345" or the
// "12345.67 89012.34" of /proc/uptime).
func sekundenAus(pfad string) (int64, bool) {
	b, err := leseHoechstens(pfad, 64)
	if err != nil {
		return 0, false
	}
	feld := strings.Fields(string(b))
	if len(feld) == 0 {
		return 0, false
	}
	ganz, _, _ := strings.Cut(feld[0], ".")
	n, err := strconv.ParseInt(ganz, 10, 64)
	if err != nil || n < 0 {
		return 0, false
	}
	return n, true
}

// wartungGrund is the fetcher's reason as one printable line, bounded.
func wartungGrund(pfad string) string {
	b, err := leseHoechstens(pfad, 4*wartungGrundMax)
	if err != nil {
		return ""
	}
	g := strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, string(b))
	g = strings.TrimSpace(g)
	if r := []rune(g); len(r) > wartungGrundMax {
		g = string(r[:wartungGrundMax])
	}
	return g
}

func leseHoechstens(pfad string, n int64) ([]byte, error) {
	f, err := os.Open(pfad)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, n))
}
