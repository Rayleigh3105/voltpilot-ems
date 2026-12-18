// Package tunnelheilung heilt den Wartungstunnel einer Edge-Light-Box von
// innen. Bekommt der Abholer der Fenster-Schluessel
// (/usr/libexec/vp-wartung/schluessel-holen.sh) keine gueltige Antwort des
// Wartungsservers mehr, obwohl der Handshake frisch ist, schreibt das Programm
// zuerst den Zustand ins Protokoll der Box (logread) und baut dann die
// Tunnel-Schnittstelle einmal neu auf.
//
// Anlass edge-cyhchfr (07./08.12.2026): Handshake und Keepalive liefen, aber
// innen kam nichts an, und der Abholer fragte fast nie, weil
// `ip route get 10.10.32.1` nicht ueber wg_wartung fuehrte. Das ueberstand
// einen Neustart. Der Waechter von service-tunnel.sh (wireguard_watchdog,
// service-tunnel-watch.sh) greift nur ohne Handshake.
//
// Warum im Programm und nicht im Abholer: Ein Update tauscht das Programm und
// die WLAN-Skripte (agent/wlan_pflege.go). schluessel-holen.sh und
// service-tunnel-watch.sh kommen nur mit einem Lauf von service-tunnel.sh auf
// die Box, und den gibt es gerade dann nicht, wenn der Tunnel tot ist.
//
// Regeln, jede mit Test belegt (tunnelheilung_test.go):
//
//  1. Krank heisst: Der Abholer ist eingerichtet und laeuft, die Schnittstelle
//     ist da, der juengste Handshake ist hoechstens HandshakeFrisch alt, und
//     seit OhneAntwort gab es keine gueltige Antwort (/tmp/vp-wartung/zuletzt).
//     Das muss mindestens Bestaetigen lang ununterbrochen so sein. Ohne
//     frischen Handshake ist der Waechter zustaendig. Laeuft der Abholer
//     nicht, fehlt das Zeichen. In beiden Faellen ruht die Heilung.
//  2. Zuerst der Zustand ins Protokoll der Box: ip rule, ip route get
//     <server>, die Wege zu 10.10.x und default aus allen Tabellen, wg show
//     ohne Schluessel, dazu der Grund des Abholers. Nie ein Schluessel, auch
//     kein oeffentlicher.
//  3. Dann genau diese eine Schnittstelle: ubus down/up auf
//     network.interface.<schnittstelle>. Nicht `ifup`: Das laedt in OpenWrt
//     25.12 vorher das ganze Netz neu (`ubus call network reload`, /sbin/ifup).
//     Nie die Uplink-Verbindung (WLAN, Kabel), nie wifi, nie ein Neustart der
//     Box.
//  4. Danach prueft der Lauf bis zu WegFrist lang, ob der Weg zum Server
//     wieder ueber die Schnittstelle fuehrt, und schreibt das Ergebnis ins
//     Protokoll.
//  5. Hoechstens ein Neuaufbau je Stunde, mit Rueckzug: Nach dem k-ten
//     Versuch ohne Gesundung wartet der naechste 1 h, 2 h, 4 h, danach je 8 h.
//     Eine gueltige Antwort setzt den Rueckzug zurueck. Die Stunde seit dem
//     letzten Versuch gilt trotzdem. Das Gedaechtnis liegt im RAM (tmpfs) und
//     uebersteht einen Neustart des Programms, nicht den der Box.
//  6. Ins Protokoll kommt nur ein Wechsel der Lage, nicht jeder Takt.
//
// Nicht hier: den Weg selbst richten (relayd-Regel, `wege` in
// wlan-anschluss.sh) und eine Meldung ans Portal.
package tunnelheilung

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	// OhneAntwort: so lange ohne gueltige Antwort des Wartungsservers, dann
	// ist der Tunnel krank. Gesund antwortet der Server spaetestens alle
	// ~255 s (warte 240 s + 15 s, schluessel-holen.sh).
	OhneAntwort = 10 * time.Minute
	// HandshakeFrisch: so alt darf der juengste Handshake hoechstens sein.
	// WireGuard erneuert ihn bei Verkehr alle 2 min (persistent_keepalive 25),
	// nach 3 min verwirft es die Schluessel der Sitzung. Aelter ist es ein Fall
	// fuer den Waechter ohne Handshake, nicht fuer diese Heilung.
	HandshakeFrisch = 3 * time.Minute
	// Bestaetigen: so lange muss das Programm den kranken Zustand
	// ununterbrochen sehen, bevor es handelt (etwa direkt nach seinem Start).
	Bestaetigen = 2 * time.Minute
	// RueckzugErst und RueckzugHoechst: Abstand nach dem ersten Neuaufbau und
	// die Obergrenze des Rueckzugs.
	RueckzugErst    = time.Hour
	RueckzugHoechst = 8 * time.Hour
	// WegFrist: so lange wartet der Lauf nach dem Neuaufbau auf den Weg.
	WegFrist = 30 * time.Second
	// ZustandName: Dateiname des Gedaechtnisses im RAM-Verzeichnis des
	// Programms.
	ZustandName = "tunnelheilung.json"

	vorgabeServer        = "10.10.32.1" // wie schluessel-holen.sh
	vorgabeSchnittstelle = "wg_wartung"
	abholerSkript        = "schluessel-holen.sh"
	befehlFrist          = 10 * time.Second
	zeilenJeTeil         = 30
	zeilenBreite         = 300
	grundBreite          = 200
)

// Lage ist, was ein Blick auf die Box sieht. Ein Alter unter 0 heisst
// unbekannt.
type Lage struct {
	// Eingerichtet: Es gibt einen Abholer (uci vp-wartung.schluessel).
	Eingerichtet    bool
	Server          string
	Schnittstelle   string
	SchnittstelleDa bool
	AbholerLaeuft   bool
	// Handshake: Alter des juengsten Handshakes; < 0 = keiner oder unbekannt.
	Handshake time.Duration
	// Antwort: Alter der letzten gueltigen Antwort an den Abholer; < 0 = seit
	// dem Start des Tunnels keine.
	Antwort time.Duration
	// Grund: warum der Abholer zuletzt keine Antwort bekam (seine Datei grund).
	Grund string
	// Laufzeit der Box (/proc/uptime).
	Laufzeit time.Duration
}

// Gedaechtnis haelt, was ueber einen Takt hinaus gilt, in Sekunden Laufzeit
// der Box; 0 = nicht gesetzt.
type Gedaechtnis struct {
	KrankSeit      int64 `json:"krank_seit"`
	LetzterVersuch int64 `json:"letzter_versuch"`
	// Versuche: Neuaufbauten seit der letzten gueltigen Antwort.
	Versuche int `json:"versuche"`
}

// Urteil eines Takts.
type Urteil string

const (
	Ruht         Urteil = "ruht"          // nichts zu tun: nicht eingerichtet, Waechter zustaendig
	Gesund       Urteil = "gesund"        // der Abholer bekommt gueltige Antworten
	Beobachtet   Urteil = "beobachtet"    // krank, aber noch nicht lange genug
	HaeltZurueck Urteil = "haelt_zurueck" // krank, der Rueckzug laeuft
	Heilt        Urteil = "heilt"         // jetzt neu aufbauen
)

// Entscheid eines Takts.
type Entscheid struct {
	Urteil Urteil
	// Satz fuer das Protokoll (bei Ruht: warum).
	Satz string
	// Frei: bei HaeltZurueck die Zeit bis zum naechsten moeglichen Neuaufbau.
	Frei time.Duration
	// NachHeilung: Gesund nach mindestens einem Neuaufbau.
	NachHeilung bool
}

// Rueckzug ist der Abstand nach dem versuche-ten Neuaufbau ohne Gesundung:
// 1 h, 2 h, 4 h, danach RueckzugHoechst. Unter einem Versuch gilt die
// Stunde.
func Rueckzug(versuche int) time.Duration {
	d := RueckzugErst
	for i := 1; i < versuche && d < RueckzugHoechst; i++ {
		d *= 2
	}
	return min(d, RueckzugHoechst)
}

// Entscheide ist die Regel eines Takts, ohne Seiteneffekt: Sie bekommt die
// Lage und das Gedaechtnis und gibt das Urteil und das neue Gedaechtnis
// zurueck. Bei Heilt ist der Versuch darin schon gezaehlt.
func Entscheide(l Lage, g Gedaechtnis) (Entscheid, Gedaechtnis) {
	jetzt := max(int64(l.Laufzeit/time.Second), 1)
	ruht := func(satz string) (Entscheid, Gedaechtnis) {
		g.KrankSeit = 0
		return Entscheid{Urteil: Ruht, Satz: satz}, g
	}
	switch {
	case !l.Eingerichtet:
		return ruht("kein Abholer der Fenster-Schluessel eingerichtet")
	case !l.SchnittstelleDa:
		return ruht("die Schnittstelle " + l.Schnittstelle + " fehlt; zustaendig ist der Waechter von service-tunnel.sh")
	case !l.AbholerLaeuft:
		return ruht("der Abholer laeuft nicht; ohne ihn fehlt das Zeichen")
	case l.Handshake < 0 || l.Handshake > HandshakeFrisch:
		return ruht("kein frischer Handshake; zustaendig ist der Waechter von service-tunnel.sh")
	}
	if l.Antwort >= 0 && l.Antwort < OhneAntwort {
		e := Entscheid{Urteil: Gesund, Satz: "der Abholer bekommt gueltige Antworten", NachHeilung: g.Versuche > 0}
		g.KrankSeit = 0
		g.Versuche = 0
		return e, g
	}
	if g.KrankSeit <= 0 || g.KrankSeit > jetzt {
		g.KrankSeit = jetzt
	}
	gesehen := time.Duration(jetzt-g.KrankSeit) * time.Second
	ohne := l.Antwort
	if ohne < 0 {
		ohne = gesehen
	}
	if ohne < OhneAntwort || gesehen < Bestaetigen {
		return Entscheid{Urteil: Beobachtet, Satz: "der Abholer bekommt bei frischem Handshake keine gueltige Antwort"}, g
	}
	if g.LetzterVersuch > 0 {
		// Ein Versuch "in der Zukunft" kann es nicht geben; im Zweifel gilt er
		// als eben gewesen (kein Flattern).
		seit := time.Duration(max(jetzt-g.LetzterVersuch, 0)) * time.Second
		if frist := Rueckzug(max(g.Versuche, 1)); seit < frist {
			return Entscheid{Urteil: HaeltZurueck, Satz: "der Abholer bleibt ohne gueltige Antwort", Frei: frist - seit}, g
		}
	}
	g.LetzterVersuch = jetzt
	g.Versuche++
	return Entscheid{Urteil: Heilt, Satz: "der Abholer bekommt bei frischem Handshake keine gueltige Antwort"}, g
}

// Waechter fuehrt die Regel auf der Box aus: ein Schritt je Takt.
type Waechter struct {
	// Zustand: Pfad des Gedaechtnisses, im RAM (tmpfs) des Programms.
	Zustand string

	// Testnaehte; leer = die echte Box.
	Proc       string // "/proc"
	SysNet     string // "/sys/class/net"
	AbholerDir string // "/tmp/vp-wartung", wie schluessel-holen.sh
	Befehl     func(ctx context.Context, name string, arg ...string) ([]byte, error)
	Jetzt      func() time.Time
	Warte      func(ctx context.Context, d time.Duration) bool
	Log        *slog.Logger

	g        *Gedaechtnis // letzter Stand, falls die Datei fehlt
	gemeldet string       // zuletzt protokollierte Lage
}

func (w *Waechter) proc() string       { return oder(w.Proc, "/proc") }
func (w *Waechter) sysNet() string     { return oder(w.SysNet, "/sys/class/net") }
func (w *Waechter) abholerDir() string { return oder(w.AbholerDir, "/tmp/vp-wartung") }

func (w *Waechter) log() *slog.Logger {
	if w.Log != nil {
		return w.Log
	}
	return slog.Default()
}

func (w *Waechter) jetzt() time.Time {
	if w.Jetzt != nil {
		return w.Jetzt()
	}
	return time.Now()
}

func (w *Waechter) warte(ctx context.Context, d time.Duration) bool {
	if w.Warte != nil {
		return w.Warte(ctx, d)
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func (w *Waechter) befehl(ctx context.Context, name string, arg ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, befehlFrist)
	defer cancel()
	if w.Befehl != nil {
		return w.Befehl(ctx, name, arg...)
	}
	return exec.CommandContext(ctx, name, arg...).CombinedOutput()
}

// Schritt ist ein Takt: hinsehen, entscheiden, noetigenfalls heilen.
func (w *Waechter) Schritt(ctx context.Context) Entscheid {
	l := w.Blick(ctx)
	alt := w.gedaechtnis()
	e, neu := Entscheide(l, alt)
	if neu != alt {
		if err := w.merke(neu); err != nil {
			if e.Urteil == Heilt {
				// Ohne Gedaechtnis gaebe es keine Grenze ueber einen Neustart
				// des Programms hinaus: dann lieber nicht.
				w.log().Error("Wartungstunnel: Selbstheilung ausgesetzt, das Gedaechtnis laesst sich nicht schreiben",
					"datei", w.Zustand, "err", err)
				return Entscheid{Urteil: Ruht, Satz: "Gedaechtnis nicht schreibbar"}
			}
			w.log().Warn("Wartungstunnel: Gedaechtnis der Selbstheilung nicht geschrieben", "datei", w.Zustand, "err", err)
		}
	}
	w.melde(e, l, neu)
	if e.Urteil == Heilt {
		w.heilen(ctx, l, neu)
	}
	return e
}

// melde schreibt einen Wechsel der Lage ins Protokoll, nicht jeden Takt.
func (w *Waechter) melde(e Entscheid, l Lage, g Gedaechtnis) {
	schluessel := string(e.Urteil)
	if e.Urteil == HaeltZurueck {
		schluessel += "/" + strconv.Itoa(g.Versuche)
	}
	if e.Urteil == Ruht {
		schluessel += "/" + e.Satz
	}
	vorher := w.gemeldet
	w.gemeldet = schluessel
	if schluessel == vorher || e.Urteil == Heilt {
		return
	}
	lg := w.log()
	switch e.Urteil {
	case Ruht:
		lg.Info("Wartungstunnel: Selbstheilung ruht - "+e.Satz, "schnittstelle", l.Schnittstelle)
	case Gesund:
		if vorher == "" && !e.NachHeilung {
			return // der Normalfall beim Start: nichts zu melden
		}
		lg.Info("Wartungstunnel: der Abholer bekommt wieder gueltige Antworten",
			"schnittstelle", l.Schnittstelle, "nach_neuaufbau", e.NachHeilung)
	case Beobachtet:
		lg.Warn("Wartungstunnel: "+e.Satz+fmt.Sprintf(" - beobachtet, Neuaufbau nach %d min ohne Antwort", int(OhneAntwort/time.Minute)),
			lage(l)...)
	case HaeltZurueck:
		lg.Warn("Wartungstunnel: "+e.Satz+" - kein weiterer Neuaufbau vor Ablauf des Rueckzugs",
			append(lage(l), "versuche", g.Versuche, "naechster_fruehestens_in", e.Frei.String())...)
	}
}

func lage(l Lage) []any {
	return []any{"schnittstelle", l.Schnittstelle, "server", l.Server,
		"handshake_vor_s", int64(l.Handshake / time.Second),
		"antwort_vor_s", int64(l.Antwort / time.Second), "grund", l.Grund}
}

// heilen: Zustand ins Protokoll, die eine Schnittstelle neu, Weg pruefen.
func (w *Waechter) heilen(ctx context.Context, l Lage, g Gedaechtnis) {
	lg := w.log()
	lg.Warn("Wartungstunnel: "+fmt.Sprintf("seit mehr als %d min keine gueltige Antwort bei frischem Handshake", int(OhneAntwort/time.Minute))+
		" - Zustand ins Protokoll, dann wird die Schnittstelle einmal neu aufgebaut",
		append(lage(l), "versuch", g.Versuche)...)
	w.zustand(ctx, l)

	objekt := "network.interface." + l.Schnittstelle
	for _, schritt := range []string{"down", "up"} {
		if aus, err := w.befehl(ctx, "ubus", "call", objekt, schritt); err != nil {
			lg.Error("Wartungstunnel: ubus call "+objekt+" "+schritt+" gescheitert", "err", err, "ausgabe", kurz(string(aus)))
		}
	}

	weg, ok := w.wegPruefen(ctx, l)
	if ok {
		lg.Info("Wartungstunnel neu aufgebaut: der Weg zum Server fuehrt wieder ueber "+l.Schnittstelle,
			"weg", weg, "versuch", g.Versuche)
		return
	}
	lg.Error("Wartungstunnel neu aufgebaut, aber der Weg zum Server fuehrt nicht ueber "+l.Schnittstelle+
		" - die Ursache liegt davor (ip rule und Wege oben)",
		"weg", weg, "versuch", g.Versuche, "naechster_fruehestens_in", Rueckzug(g.Versuche).String())
}

// wegPruefen wartet bis zu WegFrist darauf, dass `ip -4 route get <server>`
// ueber die Schnittstelle fuehrt (dieselbe Pruefung wie der Abholer). Ist die
// Schnittstelle zur Haelfte der Frist noch nicht da, folgt ein zweites up.
func (w *Waechter) wegPruefen(ctx context.Context, l Lage) (string, bool) {
	weg := ""
	runden := int(WegFrist / time.Second)
	for i := 0; i < runden; i++ {
		if !w.warte(ctx, time.Second) {
			return weg, false
		}
		if i == runden/2 {
			if _, err := os.Stat(filepath.Join(w.sysNet(), l.Schnittstelle)); err != nil {
				_, _ = w.befehl(ctx, "ubus", "call", "network.interface."+l.Schnittstelle, "up")
			}
		}
		aus, err := w.befehl(ctx, "ip", "-4", "route", "get", l.Server)
		weg = kurz(string(aus))
		if err == nil && ueber(weg, l.Schnittstelle) {
			return weg, true
		}
	}
	return weg, false
}

func ueber(weg, schnittstelle string) bool {
	return strings.Contains(" "+strings.Join(strings.Fields(weg), " ")+" ", " dev "+schnittstelle+" ")
}

// zustand schreibt, was die Ursache zeigen kann, ins Protokoll der Box: je
// Zeile ein Eintrag, je Teil hoechstens zeilenJeTeil Zeilen.
func (w *Waechter) zustand(ctx context.Context, l Lage) {
	teil := func(name string, zeilen []string) {
		for i, z := range zeilen {
			if i == zeilenJeTeil {
				w.log().Warn("Wartungstunnel-Zustand", "teil", name, "zeile", fmt.Sprintf("... %d weitere", len(zeilen)-i))
				return
			}
			w.log().Warn("Wartungstunnel-Zustand", "teil", name, "zeile", z)
		}
	}
	lauf := func(name string, arg ...string) []string {
		aus, err := w.befehl(ctx, name, arg...)
		zeilen := zeilenVon(string(aus))
		if err != nil {
			zeilen = append(zeilen, "(Fehler: "+err.Error()+")")
		}
		return zeilen
	}
	teil("ip rule", lauf("ip", "-4", "rule", "show"))
	teil("ip route get "+l.Server, lauf("ip", "-4", "route", "get", l.Server))
	alle, err := w.befehl(ctx, "ip", "-4", "route", "show", "table", "all")
	if err != nil {
		alle, _ = w.befehl(ctx, "ip", "-4", "route", "show")
	}
	var wege []string
	for _, z := range zeilenVon(string(alle)) {
		if strings.Contains(z, "10.10.") || strings.HasPrefix(z, "default") {
			wege = append(wege, z)
		}
	}
	teil("Wege zu 10.10.x und default, alle Tabellen", wege)
	var wg []string
	for _, z := range lauf("wg", "show", l.Schnittstelle) {
		if z, ok := ohneSchluessel(z); ok {
			wg = append(wg, z)
		}
	}
	teil("wg show "+l.Schnittstelle+" (ohne Schluessel)", wg)
	teil("Abholer", []string{fmt.Sprintf("letzte gueltige Antwort vor %s; Grund: %s", alter(l.Antwort), oder(l.Grund, "-"))})
}

// wgSchluessel: ein WireGuard-Schluessel (32 Byte in Base64).
var wgSchluessel = regexp.MustCompile(`[A-Za-z0-9+/]{43}=`)

// ohneSchluessel laesst die Zeilen mit einem Schluessel weg und nimmt ihn aus
// jeder anderen: `wg show` nennt die oeffentlichen Schluessel (interface,
// peer); der private und der geteilte stehen dort als "(hidden)".
func ohneSchluessel(z string) (string, bool) {
	t := strings.TrimSpace(z)
	for _, p := range []string{"public key:", "private key:", "preshared key:"} {
		if strings.HasPrefix(t, p) {
			return "", false
		}
	}
	if strings.HasPrefix(t, "peer:") {
		return "peer", true
	}
	return wgSchluessel.ReplaceAllString(z, "(Schluessel)"), true
}

func zeilenVon(s string) []string {
	var zeilen []string
	for _, z := range strings.Split(s, "\n") {
		if z = strings.TrimRight(z, " \t\r"); strings.TrimSpace(z) != "" {
			zeilen = append(zeilen, wgSchluessel.ReplaceAllString(abschneiden(z, zeilenBreite), "(Schluessel)"))
		}
	}
	return zeilen
}

func kurz(s string) string {
	return abschneiden(strings.Join(strings.Fields(s), " "), zeilenBreite)
}

func abschneiden(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

func alter(d time.Duration) string {
	if d < 0 {
		return "(keine seit dem Start des Tunnels)"
	}
	return d.String()
}

func oder(s, vorgabe string) string {
	if s == "" {
		return vorgabe
	}
	return s
}

// --- Blick auf die Box ---

// Blick liest die Lage. Was er nicht lesen kann, ist unbekannt; die Regel
// ruht dann.
func (w *Waechter) Blick(ctx context.Context) Lage {
	l := Lage{Handshake: -1, Antwort: -1}
	laufzeit, ok := w.laufzeit()
	if !ok {
		return l
	}
	l.Laufzeit = laufzeit
	l.Server, l.Schnittstelle, l.Eingerichtet = w.einstellung(ctx)
	if !l.Eingerichtet {
		return l
	}
	_, err := os.Stat(filepath.Join(w.sysNet(), l.Schnittstelle))
	l.SchnittstelleDa = err == nil
	l.AbholerLaeuft = w.abholerLaeuft()
	if l.SchnittstelleDa {
		l.Handshake = w.handshake(ctx, l.Schnittstelle)
	}
	l.Antwort = w.antwort(laufzeit)
	if b, err := os.ReadFile(filepath.Join(w.abholerDir(), "grund")); err == nil {
		l.Grund = abschneiden(strings.TrimSpace(strings.SplitN(string(b), "\n", 2)[0]), grundBreite)
	}
	return l
}

func (w *Waechter) laufzeit() (time.Duration, bool) {
	b, err := os.ReadFile(filepath.Join(w.proc(), "uptime"))
	if err != nil {
		return 0, false
	}
	f := strings.Fields(string(b))
	if len(f) == 0 {
		return 0, false
	}
	s, err := strconv.ParseFloat(f[0], 64)
	if err != nil || s < 0 {
		return 0, false
	}
	return time.Duration(s * float64(time.Second)), true
}

// schnittstelleForm wie die Pruefung in schluessel-holen.sh, dazu die
// Laengengrenze des Kerns.
var schnittstelleForm = regexp.MustCompile(`^[a-z0-9_]{1,15}$`)

// einstellung liest den Abschnitt des Abholers (service-tunnel.sh legt ihn
// nur mit Fenster-Schluesseln an) mit den Vorgaben von schluessel-holen.sh.
func (w *Waechter) einstellung(ctx context.Context) (server, schnittstelle string, ok bool) {
	aus, err := w.befehl(ctx, "uci", "-q", "show", "vp-wartung.schluessel")
	if err != nil {
		return "", "", false
	}
	server, schnittstelle = vorgabeServer, vorgabeSchnittstelle
	da := false
	for _, z := range zeilenVon(string(aus)) {
		k, v, gefunden := strings.Cut(strings.TrimSpace(z), "=")
		if !gefunden {
			continue
		}
		v = strings.Trim(v, `'"`)
		switch k {
		case "vp-wartung.schluessel":
			da = true
		case "vp-wartung.schluessel.server":
			if v != "" {
				server = v
			}
		case "vp-wartung.schluessel.schnittstelle":
			if v != "" {
				schnittstelle = v
			}
		}
	}
	a, err := netip.ParseAddr(server)
	if !da || err != nil || !a.Is4() || !schnittstelleForm.MatchString(schnittstelle) {
		return "", "", false
	}
	return server, schnittstelle, true
}

// abholerLaeuft: laeuft "schluessel-holen.sh lauf" (procd-Instanz schluessel
// von /etc/init.d/vp-wartung)?
func (w *Waechter) abholerLaeuft() bool {
	eintraege, err := os.ReadDir(w.proc())
	if err != nil {
		return false
	}
	for _, e := range eintraege {
		if _, err := strconv.Atoi(e.Name()); err != nil {
			continue
		}
		b, err := os.ReadFile(filepath.Join(w.proc(), e.Name(), "cmdline"))
		if err != nil {
			continue
		}
		arg := bytes.Split(bytes.TrimRight(b, "\x00"), []byte{0})
		for i := 0; i+1 < len(arg); i++ {
			if filepath.Base(string(arg[i])) == abholerSkript && string(arg[i+1]) == "lauf" {
				return true
			}
		}
	}
	return false
}

// handshake: Alter des juengsten Handshakes der Schnittstelle (Uhr der Box wie
// beim Waechter); < 0 = keiner oder wg nicht lesbar.
func (w *Waechter) handshake(ctx context.Context, schnittstelle string) time.Duration {
	aus, err := w.befehl(ctx, "wg", "show", schnittstelle, "latest-handshakes")
	if err != nil {
		return -1
	}
	var juengster int64
	for _, z := range strings.Split(string(aus), "\n") {
		f := strings.Fields(z)
		if len(f) != 2 {
			continue
		}
		if ts, err := strconv.ParseInt(f[1], 10, 64); err == nil && ts > juengster {
			juengster = ts
		}
	}
	if juengster <= 0 {
		return -1
	}
	return max(w.jetzt().Sub(time.Unix(juengster, 0)), 0)
}

// antwort: Alter der letzten gueltigen Antwort an den Abholer (zuletzt, in
// Laufzeit der Box); < 0 = keine.
func (w *Waechter) antwort(laufzeit time.Duration) time.Duration {
	b, err := os.ReadFile(filepath.Join(w.abholerDir(), "zuletzt"))
	if err != nil {
		return -1
	}
	s, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	if err != nil || s < 0 {
		return -1
	}
	d := laufzeit - time.Duration(s)*time.Second
	if d < 0 {
		return -1
	}
	return d
}

// --- Gedaechtnis ---

func (w *Waechter) gedaechtnis() Gedaechtnis {
	if b, err := os.ReadFile(w.Zustand); err == nil {
		var g Gedaechtnis
		if json.Unmarshal(b, &g) == nil {
			return g
		}
	}
	if w.g != nil {
		return *w.g
	}
	return Gedaechtnis{}
}

func (w *Waechter) merke(g Gedaechtnis) error {
	w.g = &g
	b, err := json.Marshal(g)
	if err != nil {
		return err
	}
	tmp := w.Zustand + ".neu"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, w.Zustand)
}
