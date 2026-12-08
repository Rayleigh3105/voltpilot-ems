package fernneustart

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Die festen Befehle von Edge Light (OpenWrt). Absolute Pfade, keine Shell,
// kein Argument aus dem Auftrag: die einzige Eingabe ist die Tunnel-
// Schnittstelle, und die liest die Box aus ihrer eigenen Einrichtung
// (service-tunnel.sh schreibt sie) und prüft sie gegen ein enges Muster.
const (
	PfadUci          = "/sbin/uci"
	PfadUbus         = "/bin/ubus"
	PfadReboot       = "/sbin/reboot"
	PfadWartungInit  = "/etc/init.d/vp-wartung"
	PfadBootID       = "/proc/sys/kernel/random/boot_id"
	PfadUptime       = "/proc/uptime"
	SchnittstelleStd = "wg_wartung"
)

var schnittstelleMuster = regexp.MustCompile(`^[a-z0-9_]{1,15}$`)

// OpenWrt ist der Ausfuehrer von Edge Light. Die Felder sind Testnähte; der
// Nullwert ist echt.
type OpenWrt struct {
	// Ausfuehren startet einen festen Befehl ohne Shell (nil = os/exec).
	Ausfuehren func(ctx context.Context, name string, args ...string) ([]byte, error)
	// Lesen liest eine Datei (nil = os.ReadFile).
	Lesen func(pfad string) ([]byte, error)
	// Gibt sagt, ob eine Datei da ist (nil = os.Stat).
	Gibt func(pfad string) bool
	// Beenden beendet dieses Programm geordnet (nil = SIGTERM an sich selbst,
	// derselbe Weg wie ein Update: edgemain fährt herunter, procd startet neu).
	Beenden func() error
}

func (o OpenWrt) ausfuehren(ctx context.Context, name string, args ...string) ([]byte, error) {
	if o.Ausfuehren != nil {
		return o.Ausfuehren(ctx, name, args...)
	}
	return exec.CommandContext(ctx, name, args...).CombinedOutput()
}

func (o OpenWrt) lesen(pfad string) ([]byte, error) {
	if o.Lesen != nil {
		return o.Lesen(pfad)
	}
	return os.ReadFile(pfad)
}

func (o OpenWrt) gibt(pfad string) bool {
	if o.Gibt != nil {
		return o.Gibt(pfad)
	}
	_, err := os.Stat(pfad)
	return err == nil
}

// Schnittstelle ist die Tunnel-Schnittstelle dieser Box: die Einstellung des
// Abholers (vp-wartung.schluessel.schnittstelle), sonst wg_wartung. Ein Wert
// außerhalb des Musters ist ein Fehler, nie ein Befehl.
func (o OpenWrt) Schnittstelle(ctx context.Context) (string, error) {
	out, err := o.ausfuehren(ctx, PfadUci, "-q", "get", "vp-wartung.schluessel.schnittstelle")
	s := strings.TrimSpace(string(out))
	if err != nil || s == "" {
		s = SchnittstelleStd
	}
	if !schnittstelleMuster.MatchString(s) {
		return "", fmt.Errorf("Tunnel-Schnittstelle %q passt nicht zum Muster", s)
	}
	return s, nil
}

// Kann: programm und box immer; tunnel nur mit eingerichteter Schnittstelle
// (uci network.<schnittstelle> ist eine interface-Sektion).
func (o OpenWrt) Kann(stufe string) bool {
	switch stufe {
	case StufeProgramm, StufeBox:
		return true
	case StufeTunnel:
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		s, err := o.Schnittstelle(ctx)
		if err != nil {
			return false
		}
		out, err := o.ausfuehren(ctx, PfadUci, "-q", "get", "network."+s)
		return err == nil && strings.TrimSpace(string(out)) == "interface"
	}
	return false
}

// Programm beendet dieses Programm geordnet.
func (o OpenWrt) Programm() error {
	if o.Beenden != nil {
		return o.Beenden()
	}
	return syscall.Kill(os.Getpid(), syscall.SIGTERM)
}

// Tunnel baut genau die WireGuard-Schnittstelle neu auf - ubus down, dann up
// auf network.interface.<schnittstelle>, wie die Selbstheilung
// (internal/tunnelheilung) - und startet dann vp-wartung (Abholer und SSH im
// Tunnel) neu, wo der Abholer eingerichtet ist. Nicht /sbin/ifup: das lädt in
// OpenWrt 25.12 vorher das ganze Netz neu (ubus call network reload), also
// auch die Uplink-Verbindung, über die dieser Auftrag kam. up läuft auch nach
// einem gescheiterten down, damit die Schnittstelle nicht unten bleibt.
func (o OpenWrt) Tunnel(ctx context.Context) error {
	s, err := o.Schnittstelle(ctx)
	if err != nil {
		return err
	}
	objekt := "network.interface." + s
	var fehler []string
	for _, schritt := range []string{"down", "up"} {
		c, cancel := context.WithTimeout(ctx, BefehlZeitlimit)
		out, err := o.ausfuehren(c, PfadUbus, "call", objekt, schritt)
		cancel()
		if err != nil {
			fehler = append(fehler, fmt.Sprintf("ubus call %s %s: %v (%s)", objekt, schritt, err, kurz(out)))
		}
	}
	if len(fehler) > 0 {
		return fmt.Errorf("%s", strings.Join(fehler, "; "))
	}
	if !o.gibt(PfadWartungInit) {
		return nil
	}
	c2, cancel := context.WithTimeout(ctx, BefehlZeitlimit)
	out, err := o.ausfuehren(c2, PfadWartungInit, "restart")
	cancel()
	if err != nil {
		return fmt.Errorf("vp-wartung restart: %w (%s)", err, kurz(out))
	}
	return nil
}

// Box startet die Box neu.
func (o OpenWrt) Box(ctx context.Context) error {
	out, err := o.ausfuehren(ctx, PfadReboot)
	if err != nil {
		return fmt.Errorf("reboot: %w (%s)", err, kurz(out))
	}
	return nil
}

// BootID ist die Boot-Kennung des Kernels ("" = unbekannt).
func (o OpenWrt) BootID() string {
	raw, err := o.lesen(PfadBootID)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

// BoxLaeuftSeit = jetzt minus Laufzeit des Kernels.
func (o OpenWrt) BoxLaeuftSeit(jetzt time.Time) (time.Time, bool) {
	raw, err := o.lesen(PfadUptime)
	if err != nil {
		return time.Time{}, false
	}
	felder := strings.Fields(string(raw))
	if len(felder) == 0 {
		return time.Time{}, false
	}
	s, err := strconv.ParseFloat(felder[0], 64)
	if err != nil || s < 0 {
		return time.Time{}, false
	}
	return jetzt.Add(-time.Duration(s * float64(time.Second))).Truncate(time.Second), true
}

func kurz(out []byte) string {
	s := strings.TrimSpace(string(out))
	if len(s) > 200 {
		s = s[:200]
	}
	return s
}
