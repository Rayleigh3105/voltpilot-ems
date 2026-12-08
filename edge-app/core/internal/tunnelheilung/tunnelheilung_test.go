package tunnelheilung

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// Oeffentliche Schluessel, wie `wg show` sie nennt - sie duerfen nie im
// Protokoll stehen.
const (
	boxSchluessel    = "Ym94LXNjaGx1ZXNzZWwtb2VmZmVudGxpY2gtMzJieXQ="
	serverSchluessel = "c2VydmVyLXNjaGx1ZXNzZWwtb2VmZmVudGxpY2gtMzI="
)

const uciAbholer = "vp-wartung.schluessel=abholer\n" +
	"vp-wartung.schluessel.server='10.10.32.1'\n" +
	"vp-wartung.schluessel.port='8022'\n" +
	"vp-wartung.schluessel.schnittstelle='wg_wartung'\n"

const wegFalsch = "10.10.32.1 via 192.168.2.1 dev br-lan table 100 src 192.168.2.105 uid 0 \n    cache \n"
const wegTunnel = "10.10.32.1 dev wg_wartung src 10.10.16.5 uid 0 \n    cache \n"

// box ist eine nachgebaute Edge-Light-Box: /proc, /sys/class/net, die Dateien
// des Abholers und die Befehle, die die Heilung aufrufen darf.
type box struct {
	t                          *testing.T
	proc, sysNet, abholer, mem string
	start                      time.Time
	laufzeit                   time.Duration
	handshakeFrisch            bool // sonst 20 min alt
	wegUeberTunnel             bool
	upRichtetWeg               bool // ubus up legt den Weg ueber den Tunnel wieder an
	upOhneSchnittstelle        int  // so viele ups legen die Schnittstelle (noch) nicht an
	uciFehlt                   bool
	aufrufe                    [][]string
	log                        bytes.Buffer
}

func neueBox(t *testing.T) *box {
	t.Helper()
	d := t.TempDir()
	b := &box{
		t: t, proc: filepath.Join(d, "proc"), sysNet: filepath.Join(d, "net"),
		abholer: filepath.Join(d, "vp-wartung"), mem: filepath.Join(d, "ram", ZustandName),
		start: time.Date(2026, 12, 7, 16, 0, 0, 0, time.UTC), laufzeit: 5 * time.Hour,
		handshakeFrisch: true, upRichtetWeg: true,
	}
	for _, p := range []string{b.proc, filepath.Join(b.sysNet, "wg_wartung"), b.abholer, filepath.Dir(b.mem)} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	b.prozess(1, "/sbin/procd")
	b.prozess(812, "/bin/sh", "/usr/libexec/vp-wartung/schluessel-holen.sh", "lauf")
	b.prozess(813, "/usr/sbin/dropbear", "-F", "-p", "10.10.16.5:2222")
	b.schreibeUptime()
	return b
}

func (b *box) prozess(pid int, arg ...string) {
	d := filepath.Join(b.proc, strconv.Itoa(pid))
	if err := os.MkdirAll(d, 0o755); err != nil {
		b.t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(d, "cmdline"), []byte(strings.Join(arg, "\x00")+"\x00"), 0o644); err != nil {
		b.t.Fatal(err)
	}
}

func (b *box) schreibeUptime() {
	s := strconv.FormatFloat(b.laufzeit.Seconds(), 'f', 2, 64) + " 12345.67\n"
	if err := os.WriteFile(filepath.Join(b.proc, "uptime"), []byte(s), 0o644); err != nil {
		b.t.Fatal(err)
	}
}

func (b *box) jetzt() time.Time { return b.start.Add(b.laufzeit) }

// vergeht laesst Zeit vergehen.
func (b *box) vergeht(d time.Duration) {
	b.laufzeit += d
	b.schreibeUptime()
}

// antwortetVor: die letzte gueltige Antwort an den Abholer liegt d zurueck.
func (b *box) antwortetVor(d time.Duration) {
	s := strconv.FormatInt(int64((b.laufzeit-d)/time.Second), 10)
	if err := os.WriteFile(filepath.Join(b.abholer, "zuletzt"), []byte(s+"\n"), 0o644); err != nil {
		b.t.Fatal(err)
	}
	_ = os.Remove(filepath.Join(b.abholer, "grund"))
}

func (b *box) ohneAntwort(grund string) {
	if err := os.WriteFile(filepath.Join(b.abholer, "grund"), []byte(grund+"\n"), 0o644); err != nil {
		b.t.Fatal(err)
	}
}

func (b *box) befehl(_ context.Context, name string, arg ...string) ([]byte, error) {
	b.aufrufe = append(b.aufrufe, append([]string{name}, arg...))
	k := name + " " + strings.Join(arg, " ")
	switch k {
	case "uci -q show vp-wartung.schluessel":
		if b.uciFehlt {
			return nil, errors.New("exit status 1")
		}
		return []byte(uciAbholer), nil
	case "wg show wg_wartung latest-handshakes":
		ts := b.jetzt().Add(-20 * time.Minute)
		if b.handshakeFrisch {
			ts = b.jetzt().Add(-40 * time.Second)
		}
		return []byte(serverSchluessel + "\t" + strconv.FormatInt(ts.Unix(), 10) + "\n"), nil
	case "wg show wg_wartung":
		return []byte("interface: wg_wartung\n  public key: " + boxSchluessel + "\n  private key: (hidden)\n" +
			"  listening port: 41233\n\npeer: " + serverSchluessel + "\n  preshared key: (hidden)\n" +
			"  endpoint: 203.0.113.7:51820\n  allowed ips: 10.10.32.0/24\n  latest handshake: 40 seconds ago\n" +
			"  transfer: 1.21 MiB received, 2.73 MiB sent\n  persistent keepalive: every 25 seconds\n"), nil
	case "ip -4 rule show":
		return []byte("0:\tfrom all lookup local\n2:\tfrom all iif lo lookup 100\n32766:\tfrom all lookup main\n32767:\tfrom all lookup default\n"), nil
	case "ip -4 route get 10.10.32.1":
		if b.wegUeberTunnel {
			return []byte(wegTunnel), nil
		}
		return []byte(wegFalsch), nil
	case "ip -4 route show table all":
		return []byte("default via 192.168.2.1 dev br-lan table 100 src 192.168.2.105\n" +
			"192.168.2.170 dev br-lan table 100 scope link src 192.168.2.105\n" +
			"default via 192.168.2.1 dev vp_wlan proto static src 192.168.2.105\n" +
			"10.10.32.0/24 dev wg_wartung proto static scope link\n" +
			"192.168.2.0/24 dev vp_wlan proto kernel scope link src 192.168.2.105\n" +
			"local 10.10.16.5 dev wg_wartung table local proto kernel scope host src 10.10.16.5\n"), nil
	case "ubus call network.interface.wg_wartung down":
		_ = os.RemoveAll(filepath.Join(b.sysNet, "wg_wartung"))
		b.wegUeberTunnel = false
		return nil, nil
	case "ubus call network.interface.wg_wartung up":
		if b.upOhneSchnittstelle > 0 {
			b.upOhneSchnittstelle--
			return nil, nil
		}
		if err := os.MkdirAll(filepath.Join(b.sysNet, "wg_wartung"), 0o755); err != nil {
			b.t.Fatal(err)
		}
		b.wegUeberTunnel = b.upRichtetWeg
		return nil, nil
	}
	b.t.Errorf("unerwarteter Befehl: %s", k)
	return nil, errors.New("unerwartet")
}

func (b *box) waechter() *Waechter {
	return &Waechter{
		Zustand: b.mem, Proc: b.proc, SysNet: b.sysNet, AbholerDir: b.abholer,
		Befehl: b.befehl, Jetzt: b.jetzt,
		Warte: func(ctx context.Context, _ time.Duration) bool { return ctx.Err() == nil },
		Log:   slog.New(slog.NewTextHandler(&b.log, nil)),
	}
}

// neuaufbauten: die ubus-Aufrufe "down", in Reihenfolge.
func (b *box) neuaufbauten() int {
	n := 0
	for _, a := range b.aufrufe {
		if strings.Join(a, " ") == "ubus call network.interface.wg_wartung down" {
			n++
		}
	}
	return n
}

// erlaubt: alles, was die Heilung je aufrufen darf. Kein ifup (laedt das ganze
// Netz neu), kein wifi, kein Neustart, nichts an anderen Schnittstellen.
func pruefeNurErlaubteBefehle(t *testing.T, b *box) {
	t.Helper()
	erlaubt := map[string]bool{
		"uci -q show vp-wartung.schluessel":           true,
		"wg show wg_wartung latest-handshakes":        true,
		"wg show wg_wartung":                          true,
		"ip -4 rule show":                             true,
		"ip -4 route get 10.10.32.1":                  true,
		"ip -4 route show table all":                  true,
		"ubus call network.interface.wg_wartung down": true,
		"ubus call network.interface.wg_wartung up":   true,
	}
	for _, a := range b.aufrufe {
		if k := strings.Join(a, " "); !erlaubt[k] {
			t.Errorf("nicht erlaubter Befehl: %s", k)
		}
	}
}

// Der Fall edge-cyhchfr: Handshake frisch, der Weg zum Server fuehrt nicht
// ueber den Tunnel, der Abholer fragt seit 20 min nicht. Erst nach
// Bestaetigen wird gehandelt: zuerst der Zustand ins Protokoll, dann genau
// einmal down/up der einen Schnittstelle, dann die Pruefung des Wegs.
func TestKrankerTunnelZuerstZustandDannEinNeuaufbau(t *testing.T) {
	b := neueBox(t)
	b.antwortetVor(20 * time.Minute)
	b.ohneAntwort("Tunnel wg_wartung unten (keine Route zu 10.10.32.1 ueber den Tunnel)")
	w := b.waechter()

	for _, soll := range []Urteil{Beobachtet, Beobachtet, Heilt, HaeltZurueck, HaeltZurueck} {
		if e := w.Schritt(context.Background()); e.Urteil != soll {
			t.Fatalf("Laufzeit %s: Urteil %q, soll %q", b.laufzeit, e.Urteil, soll)
		}
		b.vergeht(time.Minute)
	}
	if n := b.neuaufbauten(); n != 1 {
		t.Fatalf("%d Neuaufbauten, soll 1", n)
	}
	pruefeNurErlaubteBefehle(t, b)

	// Reihenfolge: Zustand vor down, down vor up, danach der Weg.
	idx := func(k string) int {
		for i, a := range b.aufrufe {
			if strings.Join(a, " ") == k {
				return i
			}
		}
		return -1
	}
	rule, wg, down, up := idx("ip -4 rule show"), idx("wg show wg_wartung"),
		idx("ubus call network.interface.wg_wartung down"), idx("ubus call network.interface.wg_wartung up")
	if rule < 0 || wg < 0 || !(rule < down && wg < down && down < up) {
		t.Fatalf("Reihenfolge rule=%d wg=%d down=%d up=%d: %v", rule, wg, down, up, b.aufrufe)
	}
	if !b.wegUeberTunnel {
		t.Fatal("der Weg fuehrt nach dem Neuaufbau nicht ueber den Tunnel")
	}

	log := b.log.String()
	for _, soll := range []string{
		`teil="ip rule" zeile="2:\tfrom all iif lo lookup 100"`,
		`teil="ip route get 10.10.32.1" zeile="10.10.32.1 via 192.168.2.1 dev br-lan table 100`,
		`zeile="default via 192.168.2.1 dev br-lan table 100 src 192.168.2.105"`,
		`zeile="10.10.32.0/24 dev wg_wartung proto static scope link"`,
		`zeile="  endpoint: 203.0.113.7:51820"`,
		`zeile="  latest handshake: 40 seconds ago"`,
		`Grund: Tunnel wg_wartung unten (keine Route zu 10.10.32.1 ueber den Tunnel)`,
		"der Weg zum Server fuehrt wieder ueber wg_wartung",
	} {
		if !strings.Contains(log, soll) {
			t.Errorf("Protokoll ohne %q:\n%s", soll, log)
		}
	}
	// Die Zeile fuer andere Ziele (192.168.2.170) gehoert nicht dazu.
	if strings.Contains(log, "192.168.2.170") {
		t.Errorf("Protokoll nennt Wege ausserhalb 10.10.x/default:\n%s", log)
	}
	for _, verboten := range []string{boxSchluessel, serverSchluessel, "public key", "private key", "preshared key"} {
		if strings.Contains(log, verboten) {
			t.Errorf("Protokoll nennt %q:\n%s", verboten, log)
		}
	}
	// "beobachtet" steht einmal im Protokoll, nicht je Takt.
	if n := strings.Count(log, "beobachtet, Neuaufbau nach"); n != 1 {
		t.Errorf("%d Meldungen \"beobachtet\", soll 1:\n%s", n, log)
	}
	if n := strings.Count(log, "kein weiterer Neuaufbau vor Ablauf"); n != 1 {
		t.Errorf("%d Meldungen \"Rueckzug\", soll 1:\n%s", n, log)
	}
}

// Hilft der Neuaufbau nicht, folgt der naechste fruehestens nach 1 h, dann 2 h,
// 4 h und danach alle 8 h - nie oefter.
func TestRueckzugOhneGesundung(t *testing.T) {
	b := neueBox(t)
	b.upRichtetWeg = false
	b.antwortetVor(30 * time.Minute)
	w := b.waechter()

	var zeiten []time.Duration
	for i := 0; i < 30*60; i++ { // 30 h im Minutentakt
		vor := b.neuaufbauten()
		w.Schritt(context.Background())
		if b.neuaufbauten() > vor {
			zeiten = append(zeiten, b.laufzeit)
		}
		b.vergeht(time.Minute)
	}
	var abstaende []time.Duration
	for i := 1; i < len(zeiten); i++ {
		abstaende = append(abstaende, zeiten[i]-zeiten[i-1])
	}
	soll := []time.Duration{time.Hour, 2 * time.Hour, 4 * time.Hour, 8 * time.Hour, 8 * time.Hour}
	if len(abstaende) != len(soll) {
		t.Fatalf("Abstaende %v, soll %v", abstaende, soll)
	}
	for i := range soll {
		if abstaende[i] != soll[i] {
			t.Fatalf("Abstaende %v, soll %v", abstaende, soll)
		}
	}
	if !strings.Contains(b.log.String(), "fuehrt nicht ueber wg_wartung") {
		t.Errorf("das gescheiterte Ergebnis fehlt im Protokoll:\n%s", b.log.String())
	}
	pruefeNurErlaubteBefehle(t, b)
}

// Wird der Tunnel nach dem Neuaufbau gesund und gleich wieder krank, gilt die
// Stunde seit dem letzten Neuaufbau trotzdem.
func TestHoechstensEinNeuaufbauJeStundeAuchNachGesundung(t *testing.T) {
	b := neueBox(t)
	b.antwortetVor(20 * time.Minute)
	w := b.waechter()
	for i := 0; i < 3; i++ {
		w.Schritt(context.Background())
		b.vergeht(time.Minute)
	}
	if b.neuaufbauten() != 1 {
		t.Fatalf("%d Neuaufbauten, soll 1", b.neuaufbauten())
	}
	b.antwortetVor(0)
	if e := w.Schritt(context.Background()); e.Urteil != Gesund || !e.NachHeilung {
		t.Fatalf("nach der Antwort: %+v", e)
	}
	if !strings.Contains(b.log.String(), "wieder gueltige Antworten") {
		t.Errorf("Gesundung fehlt im Protokoll:\n%s", b.log.String())
	}
	// Wieder krank: der Abholer bekommt ab jetzt nichts mehr.
	geheilt := b.laufzeit - time.Minute
	for b.laufzeit < geheilt+time.Hour-time.Minute {
		b.vergeht(time.Minute)
		w.Schritt(context.Background())
	}
	if b.neuaufbauten() != 1 {
		t.Fatalf("Neuaufbau vor Ablauf der Stunde (Laufzeit %s)", b.laufzeit)
	}
	b.vergeht(2 * time.Minute)
	w.Schritt(context.Background())
	if b.neuaufbauten() != 2 {
		t.Fatalf("nach der Stunde kein Neuaufbau (Laufzeit %s)", b.laufzeit)
	}
}

// Ein Neustart des Programms (neuer Waechter, dasselbe Gedaechtnis im RAM)
// hebt die Grenze nicht auf.
func TestNeustartDesProgrammsBehaeltDieGrenze(t *testing.T) {
	b := neueBox(t)
	b.upRichtetWeg = false
	b.antwortetVor(20 * time.Minute)
	for i := 0; i < 3; i++ {
		b.waechter().Schritt(context.Background())
		b.vergeht(time.Minute)
	}
	if b.neuaufbauten() != 1 {
		t.Fatalf("%d Neuaufbauten, soll 1", b.neuaufbauten())
	}
	for i := 0; i < 50; i++ {
		b.waechter().Schritt(context.Background()) // jeder Takt ein neues Programm
		b.vergeht(time.Minute)
	}
	if b.neuaufbauten() != 1 {
		t.Fatalf("%d Neuaufbauten nach Neustarts des Programms, soll 1", b.neuaufbauten())
	}
}

// Ohne Gedaechtnis gaebe es ueber einen Programmneustart keine Grenze: dann
// kein Neuaufbau.
func TestOhneSchreibbaresGedaechtnisKeinNeuaufbau(t *testing.T) {
	b := neueBox(t)
	b.antwortetVor(20 * time.Minute)
	w := b.waechter()
	w.Zustand = filepath.Join(b.mem, "fehlt", ZustandName) // Elternpfad ist keine Verzeichnis
	for i := 0; i < 15; i++ {
		w.Schritt(context.Background())
		b.vergeht(time.Minute)
	}
	if b.neuaufbauten() != 0 {
		t.Fatalf("%d Neuaufbauten ohne Gedaechtnis", b.neuaufbauten())
	}
	if !strings.Contains(b.log.String(), "Selbstheilung ausgesetzt") {
		t.Errorf("Protokoll ohne Hinweis:\n%s", b.log.String())
	}
}

// Ohne Antwort seit dem Start (kein zuletzt) zaehlt die eigene Beobachtung:
// der Neuaufbau kommt erst nach OhneAntwort.
func TestOhneAntwortSeitDemStartWartetDieVolleZeit(t *testing.T) {
	b := neueBox(t)
	w := b.waechter()
	start := b.laufzeit
	for b.neuaufbauten() == 0 && b.laufzeit < start+time.Hour {
		w.Schritt(context.Background())
		b.vergeht(time.Minute)
	}
	if got := b.laufzeit - time.Minute - start; got != OhneAntwort {
		t.Fatalf("Neuaufbau nach %s Beobachtung, soll %s", got, OhneAntwort)
	}
}

// Wo die Heilung nicht zustaendig ist oder das Zeichen fehlt, ruht sie: kein
// Zustand, kein Neuaufbau, eine Meldung statt einer je Takt.
func TestRuhtOhneZeichen(t *testing.T) {
	faelle := []struct {
		name string
		mach func(b *box)
		satz string
	}{
		{"ohne Einrichtung", func(b *box) { b.uciFehlt = true }, "kein Abholer"},
		{"ohne frischen Handshake", func(b *box) { b.handshakeFrisch = false }, "kein frischer Handshake"},
		{"ohne Schnittstelle", func(b *box) { _ = os.RemoveAll(filepath.Join(b.sysNet, "wg_wartung")) }, "fehlt"},
		{"Abholer laeuft nicht", func(b *box) { _ = os.RemoveAll(filepath.Join(b.proc, "812")) }, "laeuft nicht"},
	}
	for _, f := range faelle {
		t.Run(f.name, func(t *testing.T) {
			b := neueBox(t)
			b.antwortetVor(time.Hour)
			f.mach(b)
			w := b.waechter()
			for i := 0; i < 30; i++ {
				if e := w.Schritt(context.Background()); e.Urteil != Ruht {
					t.Fatalf("Urteil %q, soll ruht", e.Urteil)
				}
				b.vergeht(time.Minute)
			}
			if b.neuaufbauten() != 0 {
				t.Fatal("Neuaufbau, obwohl die Heilung ruht")
			}
			for _, a := range b.aufrufe {
				if a[0] == "ip" || a[0] == "ubus" {
					t.Fatalf("Aufruf %v, obwohl die Heilung ruht", a)
				}
			}
			log := b.log.String()
			if n := strings.Count(log, "Selbstheilung ruht"); n != 1 || !strings.Contains(log, f.satz) {
				t.Fatalf("%d Meldungen, soll eine mit %q:\n%s", n, f.satz, log)
			}
		})
	}
}

// Der gesunde Tunnel: kein Aufruf ausser dem Blick, nichts im Protokoll.
func TestGesunderTunnelBleibtStill(t *testing.T) {
	b := neueBox(t)
	b.wegUeberTunnel = true
	w := b.waechter()
	for i := 0; i < 120; i++ {
		b.antwortetVor(40 * time.Second)
		if e := w.Schritt(context.Background()); e.Urteil != Gesund {
			t.Fatalf("Urteil %q, soll gesund", e.Urteil)
		}
		b.vergeht(time.Minute)
	}
	if b.neuaufbauten() != 0 || b.log.Len() != 0 {
		t.Fatalf("Neuaufbauten %d, Protokoll:\n%s", b.neuaufbauten(), b.log.String())
	}
}

// Ist die Schnittstelle zur Haelfte der Frist noch nicht da, folgt ein zweites
// up (die Schnittstelle bliebe sonst bis zum Waechter in 5 min unten).
func TestZweitesUpWennDieSchnittstelleAusbleibt(t *testing.T) {
	b := neueBox(t)
	b.antwortetVor(20 * time.Minute)
	b.upOhneSchnittstelle = 1
	w := b.waechter()
	for i := 0; i < 3; i++ {
		w.Schritt(context.Background())
		b.vergeht(time.Minute)
	}
	ups := 0
	for _, a := range b.aufrufe {
		if strings.Join(a, " ") == "ubus call network.interface.wg_wartung up" {
			ups++
		}
	}
	if ups != 2 || !b.wegUeberTunnel {
		t.Fatalf("ups=%d weg=%v", ups, b.wegUeberTunnel)
	}
	pruefeNurErlaubteBefehle(t, b)
}

func TestEntscheideGrenzfaelle(t *testing.T) {
	gesund := Lage{Eingerichtet: true, SchnittstelleDa: true, AbholerLaeuft: true,
		Handshake: 40 * time.Second, Antwort: 30 * time.Second, Laufzeit: 10 * time.Hour}
	krank := gesund
	krank.Antwort = OhneAntwort
	jetzt := int64(krank.Laufzeit / time.Second)

	faelle := []struct {
		name string
		l    Lage
		g    Gedaechtnis
		soll Urteil
	}{
		{"gesund", gesund, Gedaechtnis{}, Gesund},
		{"Handshake genau frisch", func() Lage { l := krank; l.Handshake = HandshakeFrisch; return l }(),
			Gedaechtnis{KrankSeit: jetzt - 120}, Heilt},
		{"Handshake knapp zu alt", func() Lage { l := krank; l.Handshake = HandshakeFrisch + time.Second; return l }(),
			Gedaechtnis{KrankSeit: jetzt - 120}, Ruht},
		{"Antwort knapp jung genug", func() Lage { l := krank; l.Antwort = OhneAntwort - time.Second; return l }(),
			Gedaechtnis{KrankSeit: jetzt - 120}, Gesund},
		{"krank, eben erst gesehen", krank, Gedaechtnis{}, Beobachtet},
		{"krank, knapp nicht bestaetigt", krank, Gedaechtnis{KrankSeit: jetzt - 119}, Beobachtet},
		{"krank, bestaetigt", krank, Gedaechtnis{KrankSeit: jetzt - 120}, Heilt},
		{"letzter Versuch vor 59 min, danach gesund", krank,
			Gedaechtnis{KrankSeit: jetzt - 120, LetzterVersuch: jetzt - 59*60}, HaeltZurueck},
		{"letzter Versuch vor 60 min", krank,
			Gedaechtnis{KrankSeit: jetzt - 120, LetzterVersuch: jetzt - 60*60, Versuche: 1}, Heilt},
		{"dritter Versuch vor 3 h", krank,
			Gedaechtnis{KrankSeit: jetzt - 120, LetzterVersuch: jetzt - 3*3600, Versuche: 3}, HaeltZurueck},
		{"Versuch in der Zukunft gilt als eben", krank,
			Gedaechtnis{KrankSeit: jetzt - 120, LetzterVersuch: jetzt + 600, Versuche: 1}, HaeltZurueck},
	}
	for _, f := range faelle {
		t.Run(f.name, func(t *testing.T) {
			if e, _ := Entscheide(f.l, f.g); e.Urteil != f.soll {
				t.Fatalf("Urteil %q, soll %q", e.Urteil, f.soll)
			}
		})
	}
}

func TestRueckzugStufen(t *testing.T) {
	for versuche, soll := range map[int]time.Duration{
		0: time.Hour, 1: time.Hour, 2: 2 * time.Hour, 3: 4 * time.Hour, 4: 8 * time.Hour, 9: 8 * time.Hour,
	} {
		if got := Rueckzug(versuche); got != soll {
			t.Errorf("Rueckzug(%d) = %s, soll %s", versuche, got, soll)
		}
	}
}

// Server und Schnittstelle kommen aus uci, mit den Vorgaben des Abholers; was
// der Abholer selbst verwirft, verwirft auch die Heilung.
func TestEinstellungWieDerAbholer(t *testing.T) {
	faelle := []struct {
		uci, server, schnittstelle string
		ok                         bool
	}{
		{uciAbholer, "10.10.32.1", "wg_wartung", true},
		{"vp-wartung.schluessel=abholer\n", "10.10.32.1", "wg_wartung", true},
		{"vp-wartung.schluessel=abholer\nvp-wartung.schluessel.server='10.10.40.1'\nvp-wartung.schluessel.schnittstelle='wg_neu'\n",
			"10.10.40.1", "wg_neu", true},
		{"vp-wartung.schluessel=abholer\nvp-wartung.schluessel.server='wartung.example'\n", "", "", false},
		{"vp-wartung.schluessel=abholer\nvp-wartung.schluessel.schnittstelle='wg-x; reboot'\n", "", "", false},
		{"", "", "", false},
	}
	for _, f := range faelle {
		w := &Waechter{Befehl: func(context.Context, string, ...string) ([]byte, error) { return []byte(f.uci), nil }}
		s, i, ok := w.einstellung(context.Background())
		if s != f.server || i != f.schnittstelle || ok != f.ok {
			t.Errorf("%q: %q %q %v", f.uci, s, i, ok)
		}
	}
}

func TestWgShowOhneSchluessel(t *testing.T) {
	for _, f := range []struct {
		zeile, soll string
		bleibt      bool
	}{
		{"  public key: " + boxSchluessel, "", false},
		{"  private key: (hidden)", "", false},
		{"  preshared key: (hidden)", "", false},
		{"peer: " + serverSchluessel, "peer", true},
		{"  endpoint: 203.0.113.7:51820", "  endpoint: 203.0.113.7:51820", true},
		{"irgendwas " + serverSchluessel, "irgendwas (Schluessel)", true},
	} {
		z, ok := ohneSchluessel(f.zeile)
		if z != f.soll || ok != f.bleibt {
			t.Errorf("%q -> %q %v", f.zeile, z, ok)
		}
	}
}
