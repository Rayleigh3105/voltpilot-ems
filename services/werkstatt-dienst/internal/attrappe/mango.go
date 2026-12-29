package attrappe

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// Mango spielt eine GL-MT300N-V2 am Werkstatt-Anschluss nach: ab Werk unter
// 192.168.8.1 (GL-Firmware, root ohne Passwort), nach "sysupgrade -n" frisches
// OpenWrt unter 192.168.1.1 mit neuem Host-Schlüssel, nach dem Umstellen des
// LAN und "reboot" unter der neuen Adresse. Sie versteht genau die Befehle,
// die der Dienst und die Attrappen-Skripte (SkripteTarGz) schicken.
//
// Ab Werk wie der Befund an den Firmwares 3.216, 4.3.25 und 4.3.30
// (docs/runbook.md, PS-1): Ab GL 4.3.30 lauscht kein Dropbear, bis die Mango
// eingerichtet ist; die Web-Schnittstelle /rpc beantwortet ohne Anmeldung
// ui.check_initialized und ui.init (root-Passwort setzen, Dropbear an), wie
// usr/lib/oui-httpd/rpc/ui der Firmware. Bis 4.3.29 ist SSH ab Werk offen; 3.x
// hat statt /rpc /cgi-bin/api/router/hello.
//
// Hinter der Brücken-Attrappe: Bruecke.AntwortenFunc = m.Antworten,
// Bruecke.ZielFunc = m.Ziel.
type Mango struct {
	MAC                     string
	Board                   string // /tmp/sysinfo/board_name
	GL                      string // /etc/glversion ("" = keine GL-Firmware); 4.3.30: SSH erst nach ui.init
	RootPasswortAbWerk      bool   // ab Werk schon ein Passwort (eingerichtet)
	SysupgradeTestScheitert bool
	// SysupgradeAusgang246: sysupgrade -n beendet die Sitzung nicht ohne
	// Ergebnis, sondern meldet "Commencing upgrade" und danach einen
	// regulären Ausgang 246 mit der am Werkbank beobachteten Meldung (ubus-
	// Aufruf für Stufe 2 "Connection failed", dazu die harmlosen
	// LED-Zeilen); die Box startet trotzdem im Hintergrund neu, wie am
	// echten Gerät (Lauf 2026-12-09-163638-0426).
	SysupgradeAusgang246 bool
	// SysupgradeScheitertVorBeginn: sysupgrade -n meldet einen regulären
	// Fehler, bevor es "Commencing upgrade" ausgibt (der Punkt ohne Umkehr) -
	// eine echte Ablehnung, die den Lauf weiter anhalten muss.
	SysupgradeScheitertVorBeginn bool
	AbbildVerfaelschen           bool // speichert das Abbild falsch (Prüfsumme auf der Box weicht ab)
	OpenWrt                      string
	Ref, Version                 string
	WgPub                        string
	Neustartdauer                time.Duration
	Zweite                       bool // ein zweites Gerät mit eigener MAC unter derselben Adresse

	// BestaetigterStand ist, was /health meldet (ota_update.current_seq);
	// 0 = keiner. OhneVertrauensSet: /health meldet kein geprüftes Set.
	BestaetigterStand int64
	OhneVertrauensSet bool
	// RelaydNichtVerfuegbar: apk add relayd schlägt fehl (kein Paket im Mirror
	// erreichbar), S1.
	RelaydNichtVerfuegbar bool
	// Anmelden antwortet auf werkstatt-anmelden (P7): Code von der
	// Standardeingabe, Tunnel- und Host-Schlüssel aus den Argumenten; nil =
	// Befehl unbekannt (wie eine Box ohne den Befehl).
	Anmelden func(code, wireguard, host string) (aus string, rc int)

	mu           sync.Mutex
	startet      bool   // SetzeStartet
	sshZu        bool   // SetzeSSHZu
	phase        string // werk | openwrt
	eingerichtet bool   // ab Werk: ui.init angenommen (oui-httpd.main.inited)
	werkPasswort string // das Passwort aus ui.init (Test: wo darf es nicht stehen)
	webAufrufe   []string
	adresse      string
	offline      bool
	passwort     string
	hostWerk     ssh.Signer
	hostOW       ssh.Signer
	hostOWEC     ssh.Signer // 25.12.7 zeigt neben RSA auch ECDSA
	dateien      map[string][]byte
	gateway      string
	dns          []string
	lan          string
	land         string // wireless.radio0.country, S1
	relayd       bool   // Paket relayd auf der Box, S1
	// WebBleibtAn: ein install.sh, das die Weboberfläche nicht abschaltet.
	WebBleibtAn  bool
	webAus       bool
	pakete       bool // Paket-Anhang installiert (Stufe 5, vp-attrappe pakete)
	edge, laeuft bool
	tunnel       string
	befehle      []string
	logbuch      []string
	sshLn, glLn  net.Listener
	conns        map[*ssh.ServerConn]bool
}

// NeueMango startet die Attrappe ab Werk. ow: true heißt, sie kommt schon mit
// frischem OpenWrt unter 192.168.1.1.
func NeueMango(t testing.TB, ow bool) *Mango {
	t.Helper()
	m := &Mango{MAC: "94:83:c4:12:34:56", Board: "glinet,gl-mt300n-v2", GL: "4.3.30", OpenWrt: "25.12.7",
		Ref: "edge-k7m2xq3", Version: "edge-light-2026.11.1", WgPub: "c2Vydm9wdWJ2b3JiaWxkZXJ3aXJlZ3VhcmRrZXk0NDE=",
		Neustartdauer: 150 * time.Millisecond, phase: "werk", adresse: "192.168.8.1",
		dateien: map[string][]byte{}, conns: map[*ssh.ServerConn]bool{}}
	if ow {
		m.phase, m.adresse = "openwrt", "192.168.1.1"
	}
	m.hostWerk = rsaSchluessel(t)
	m.hostOW = rsaSchluessel(t)
	m.hostOWEC = ecdsaSchluessel(t)
	var err error
	if m.sshLn, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
		t.Fatal(err)
	}
	if m.glLn, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = m.sshLn.Close(); _ = m.glLn.Close() })
	go m.annehmen()
	go func() { _ = http.Serve(m.glLn, http.HandlerFunc(m.web)) }()
	return m
}

// sperrtSSH: Ab GL 4.3.30 schaltet die Werksfirmware Dropbear ab, bis sie
// eingerichtet ist (uci-defaults/80_nginx-oui).
func sperrtSSH(gl string) bool {
	var a, b, c int
	if n, _ := fmt.Sscanf(gl, "%d.%d.%d", &a, &b, &c); n < 2 {
		return false
	}
	return a > 4 || a == 4 && (b > 3 || b == 3 && c >= 30)
}

// web ist die Web-Schnittstelle der Werksfirmware an Port 80.
func (m *Mango) web(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	gl := m.GL
	m.mu.Unlock()
	switch {
	case strings.HasPrefix(gl, "3.") && r.URL.Path == "/cgi-bin/api/router/hello":
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":0,"model":"mt300n-v2","version":"` + gl + `","init":false}`))
	case strings.HasPrefix(gl, "4.") && r.URL.Path == "/rpc":
		m.rpc(w, r)
	default:
		http.NotFound(w, r)
	}
}

// rpc wie usr/share/gl-ngx/oui-rpc.lua und das Modul ui der Firmware 4.3.30:
// ohne Sitzung nur ui.check_initialized und ui.init (no-auth-methods).
func (m *Mango) rpc(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var a struct {
		ID     any               `json:"id"`
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	antwort := func(ergebnis any, code int) {
		out := map[string]any{"jsonrpc": "2.0", "id": a.ID}
		if code != 0 {
			out["error"] = map[string]any{"code": code, "message": map[int]string{-32000: "Access denied", -32602: "Invalid params", -32700: "Parse error"}[code]}
		} else {
			out["result"] = ergebnis
		}
		_ = json.NewEncoder(w).Encode(out)
	}
	if err := json.NewDecoder(r.Body).Decode(&a); err != nil {
		antwort(nil, -32700)
		return
	}
	var objekt, methode string
	args := map[string]any{}
	if a.Method != "call" || len(a.Params) < 3 || json.Unmarshal(a.Params[1], &objekt) != nil || json.Unmarshal(a.Params[2], &methode) != nil ||
		len(a.Params) > 3 && json.Unmarshal(a.Params[3], &args) != nil {
		antwort(nil, -32602)
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.webAufrufe = append(m.webAufrufe, objekt+"."+methode)
	eingerichtet := m.eingerichtet || m.RootPasswortAbWerk
	switch {
	case objekt == "ui" && methode == "check_initialized":
		modell := strings.TrimPrefix(strings.TrimPrefix(m.Board, "glinet,"), "gl-")
		antwort(map[string]any{"initialized": eingerichtet, "firmware_version": m.GL, "model": modell, "mac": strings.ToUpper(m.MAC)}, 0)
	case objekt == "ui" && methode == "init":
		if eingerichtet {
			antwort(nil, -32000)
			return
		}
		user, _ := args["username"].(string)
		pw, _ := args["password"].(string)
		lang, _ := args["lang"].(string)
		if user != "root" || pw == "" || lang == "" {
			antwort(nil, -32602)
			return
		}
		m.passwort, m.werkPasswort, m.eingerichtet = pw, pw, true
		antwort(map[string]any{}, 0)
	default:
		antwort(nil, -32000) // nicht ohne Sitzung
	}
}

// WebAufrufe gibt die Aufrufe der Web-Schnittstelle zurück (objekt.methode).
func (m *Mango) WebAufrufe() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.webAufrufe...)
}

// WerkPasswort ist das Passwort, das ui.init gesetzt hat (Test: wo darf es nicht stehen).
func (m *Mango) WerkPasswort() string { m.mu.Lock(); defer m.mu.Unlock(); return m.werkPasswort }

// Dropbear der Mango kennt nur RSA.
func ecdsaSchluessel(t testing.TB) ssh.Signer {
	k, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(k)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func rsaSchluessel(t testing.TB) ssh.Signer {
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(k)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// Antworten wie vp-werkbank-status sie meldet.
func (m *Mango) Antworten() []map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.offline {
		return []map[string]any{}
	}
	macs := []string{m.MAC}
	if m.Zweite {
		macs = append(macs, "94:83:c4:ab:cd:ef")
	}
	if m.startet {
		return []map[string]any{{"adresse": "192.168.1.1", "macs": macs}}
	}
	return []map[string]any{{"adresse": m.adresse, "macs": macs}}
}

// Ziel ordnet eine Werkstatt-Adresse dem Lauscher zu, solange die Mango dort steht.
func (m *Mango) Ziel(ziel string) (string, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.offline || m.startet {
		return "", false
	}
	switch ziel {
	case m.adresse + ":22":
		if m.sshZu || m.phase == "werk" && sperrtSSH(m.GL) && !m.eingerichtet && !m.RootPasswortAbWerk {
			return "127.0.0.1:1", true // niemand lauscht: Connection refused
		}
		return m.sshLn.Addr().String(), true
	case m.adresse + ":80":
		if m.phase == "werk" {
			return m.glLn.Addr().String(), true
		}
	}
	return "", false
}

// Passwort gibt das Root-Passwort zurück (Test: wo darf es nicht stehen).
func (m *Mango) Passwort() string { m.mu.Lock(); defer m.mu.Unlock(); return m.passwort }

// Befehle gibt die Befehle zurück, die die Mango ausgeführt hat.
func (m *Mango) Befehle() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.befehle...)
}

// Datei gibt eine Datei der Mango zurück.
func (m *Mango) Datei(p string) string { m.mu.Lock(); defer m.mu.Unlock(); return string(m.dateien[p]) }

// Stand: Phase, Adresse, Gateway, Tunnel.
func (m *Mango) Stand() (phase, adresse, gateway, tunnel string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.phase, m.adresse, m.gateway, m.tunnel
}

func (m *Mango) annehmen() {
	for {
		c, err := m.sshLn.Accept()
		if err != nil {
			return
		}
		m.mu.Lock()
		host, ec := m.hostWerk, ssh.Signer(nil)
		if m.phase == "openwrt" {
			host, ec = m.hostOW, m.hostOWEC
		}
		m.mu.Unlock()
		cfg := &ssh.ServerConfig{PasswordCallback: func(cm ssh.ConnMetadata, pw []byte) (*ssh.Permissions, error) {
			m.mu.Lock()
			defer m.mu.Unlock()
			soll := m.passwort
			if m.phase == "werk" && m.RootPasswortAbWerk {
				soll = "gl-schon-eingerichtet"
			}
			if cm.User() == "root" && string(pw) == soll {
				return nil, nil
			}
			return nil, fmt.Errorf("abgewiesen")
		}}
		cfg.AddHostKey(host)
		if ec != nil {
			cfg.AddHostKey(ec)
		}
		go m.verbindung(c, cfg)
	}
}

func (m *Mango) verbindung(c net.Conn, cfg *ssh.ServerConfig) {
	sc, chans, reqs, err := ssh.NewServerConn(c, cfg)
	if err != nil {
		_ = c.Close()
		return
	}
	m.mu.Lock()
	m.conns[sc] = true
	m.mu.Unlock()
	defer func() { m.mu.Lock(); delete(m.conns, sc); m.mu.Unlock(); _ = sc.Close() }()
	go ssh.DiscardRequests(reqs)
	for nc := range chans {
		if nc.ChannelType() != "session" {
			_ = nc.Reject(ssh.UnknownChannelType, "nein")
			continue
		}
		ch, rs, err := nc.Accept()
		if err != nil {
			continue
		}
		go func() {
			defer ch.Close()
			for r := range rs {
				if r.Type != "exec" {
					_ = r.Reply(false, nil)
					continue
				}
				var a struct{ Befehl string }
				_ = ssh.Unmarshal(r.Payload, &a)
				_ = r.Reply(true, nil)
				code, abreissen := m.exec(ch, a.Befehl)
				if abreissen {
					m.neustart(sc)
					return
				}
				_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ C uint32 }{uint32(code)}))
				return
			}
		}()
	}
}

// neustart trennt alle Verbindungen, nimmt die Mango vom Netz und bringt
// sie nach Neustartdauer im neuen Zustand zurück.
func (m *Mango) neustart(sc *ssh.ServerConn) {
	m.mu.Lock()
	m.offline = true
	for c := range m.conns {
		_ = c.Close()
	}
	d := m.Neustartdauer
	m.mu.Unlock()
	go func() {
		time.Sleep(d)
		m.mu.Lock()
		defer m.mu.Unlock()
		switch {
		case m.phase == "werk":
			m.phase, m.adresse, m.passwort = "openwrt", "192.168.1.1", ""
		case m.lan != "":
			m.adresse = strings.SplitN(m.lan, "/", 2)[0]
		}
		if m.edge {
			m.laeuft = true // vp-edge-light startet mit der Box
		}
		m.offline = false
	}()
}

var (
	gwMuster  = regexp.MustCompile(`uci set network\.lan\.gateway='([0-9.]+)'`)
	dnsMuster = regexp.MustCompile(`uci add_list network\.lan\.dns='([0-9.]+)'`)
	lanMuster = regexp.MustCompile(`uci add_list network\.lan\.ipaddr='([0-9./]+)'`)
)

// argument liest --name 'wert' aus einem Befehl.
func argument(b, name string) string {
	m := regexp.MustCompile(regexp.QuoteMeta(name) + ` '([^']*)'`).FindStringSubmatch(b)
	if m == nil {
		return ""
	}
	return m[1]
}

// exec führt einen Befehl aus; abreissen heißt: die Verbindung endet ohne Ergebnis.
func (m *Mango) exec(ch ssh.Channel, b string) (code int, abreissen bool) {
	m.mu.Lock()
	m.befehle = append(m.befehle, b)
	phase := m.phase
	m.mu.Unlock()
	aus := func(f string, a ...any) { fmt.Fprintf(ch, f, a...) }
	switch {
	case strings.Contains(b, "tmp_frei_kb="): // befehlWerk
		m.mu.Lock()
		pw := "leer"
		if m.RootPasswortAbWerk {
			pw = "gesetzt"
		}
		if m.passwort != "" {
			pw = "gesetzt"
		}
		aus("board=%s\nmodell=GL-MT300N-V2\ngl=%s\nbasis=22.03.4\nrootpw=%s\ntmp_frei_kb=61000\nedge=nein\n", m.Board, m.GL, pw)
		m.mu.Unlock()
	case strings.Contains(b, "DISTRIB_TARGET"): // befehlOpenWrt
		m.mu.Lock()
		pw := "leer"
		if m.passwort != "" {
			pw = "gesetzt"
		}
		edge := "nein"
		if m.edge {
			edge = "ja"
		}
		aus("release=%s\ntarget=ramips/mt76x8\nboard=%s\ngl=nein\nrootpw=%s\nedge=%s\ndropbear=Dropbear v2025.89\n", m.OpenWrt, m.Board, pw, edge)
		m.mu.Unlock()
	case strings.HasPrefix(b, "cat > /tmp/vp-openwrt.bin"):
		d, _ := io.ReadAll(ch)
		m.mu.Lock()
		if m.AbbildVerfaelschen && len(d) > 0 {
			d[0] ^= 0xff
		}
		m.dateien["/tmp/vp-openwrt.bin"] = d
		m.mu.Unlock()
	case strings.HasPrefix(b, "sha256sum /tmp/vp-openwrt.bin"):
		s := sha256.Sum256([]byte(m.Datei("/tmp/vp-openwrt.bin")))
		aus("%x  /tmp/vp-openwrt.bin\n", s)
	case strings.HasPrefix(b, "sysupgrade -T"):
		if m.SysupgradeTestScheitert {
			fmt.Fprintln(ch.Stderr(), "Image check failed.")
			return 1, false
		}
	case strings.HasPrefix(b, "sysupgrade -n") && phase == "werk":
		if m.SysupgradeScheitertVorBeginn {
			fmt.Fprint(ch.Stderr(), "Image check failed before staging.\n")
			return 1, false
		}
		if m.SysupgradeAusgang246 {
			aus("Sun Apr  9 12:30:39 UTC 2023 upgrade: Commencing upgrade. Closing all shell sessions.\n")
			fmt.Fprint(ch.Stderr(), "/sbin/sysupgrade: line 544: can't create /sys/class/leds/green:lan/trigger: nonexistent directory\n"+
				"/sbin/sysupgrade: line 545: can't create /sys/class/leds/green:lan/delay_off: nonexistent directory\n"+
				`Command failed: ubus call system sysupgrade { "prefix": "/tmp/root", "path": "/tmp/vp-openwrt.bin", "command": "/lib/upgrade/do_stage2", "options": { "save_partitions": 1 } } (Connection failed)`+"\n")
			// Die Box startet trotz des regulären Ausgangs im Hintergrund neu,
			// wie am echten Gerät beobachtet.
			go func() { time.Sleep(20 * time.Millisecond); m.neustart(nil) }()
			return 246, false
		}
		aus("Commencing upgrade. Closing all shell sessions.\n")
		return 0, true
	case strings.Contains(b, "network.lan.ipaddr=") && strings.Contains(b, "reboot"): // LAN umstellen
		m.mu.Lock()
		if x := lanMuster.FindStringSubmatch(b); x != nil {
			m.lan = x[1]
		}
		if x := gwMuster.FindStringSubmatch(b); x != nil {
			m.gateway = x[1]
		}
		m.mu.Unlock()
		go func() { time.Sleep(20 * time.Millisecond); m.neustart(nil) }()
	case strings.Contains(b, "uci commit network"): // Werkstatt-Internet an oder aus
		m.mu.Lock()
		m.gateway, m.dns = "", nil
		if x := gwMuster.FindStringSubmatch(b); x != nil {
			m.gateway = x[1]
		}
		for _, x := range dnsMuster.FindAllStringSubmatch(b, -1) {
			m.dns = append(m.dns, x[1])
		}
		m.mu.Unlock()
	case strings.Contains(b, "wget -q -O /dev/null"): // Internet prüfen
		m.mu.Lock()
		inet := "nein"
		if m.gateway != "" && len(m.dns) > 0 {
			inet = "ja"
		}
		aus("weg=%s\ninternet=%s\n", m.weg(), inet)
		m.mu.Unlock()
	case strings.Contains(b, "gateway=$(uci -q get network.lan.gateway"):
		m.mu.Lock()
		gw, dns := m.gateway, strings.Join(m.dns, " ")
		if gw == "" {
			gw = "keiner"
		}
		if dns == "" {
			dns = "keiner"
		}
		aus("gateway=%s\ndns=%s\nweg=%s\n", gw, dns, m.weg())
		m.mu.Unlock()
	case b == "passwd root":
		d, _ := io.ReadAll(ch)
		z := strings.Split(string(d), "\n")
		if len(z) < 2 || z[0] != z[1] || z[0] == "" {
			fmt.Fprintln(ch.Stderr(), "passwd: password for root is unchanged")
			return 1, false
		}
		m.mu.Lock()
		m.passwort = z[0]
		m.mu.Unlock()
		aus("Changing password for root\nNew password:\nRetype password:\npasswd: password for root changed by root\n")
	case strings.HasPrefix(b, "umask 077 && cat > /etc/dropbear/authorized_keys"):
		d, _ := io.ReadAll(ch)
		m.mu.Lock()
		m.dateien["/etc/dropbear/authorized_keys"] = d
		m.mu.Unlock()
	case b == "cat /etc/dropbear/authorized_keys":
		aus("%s", m.Datei("/etc/dropbear/authorized_keys"))
	case b == "vp-attrappe install":
		m.webAus = !m.WebBleibtAn
		_, _ = io.Copy(io.Discard, ch)
		m.mu.Lock()
		m.edge = true
		m.mu.Unlock()
		aus("installiert\n")
	case b == "vp-attrappe pakete":
		_, _ = io.Copy(io.Discard, ch)
		m.mu.Lock()
		m.pakete = true
		m.mu.Unlock()
		aus("pakete installiert\n")
	case strings.Contains(b, "apk list --installed openvpn-mbedtls"): // Stufe 5, befehlDirektvermarktung
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.pakete {
			aus("openvpn=da\npaket=openvpn-mbedtls-2.7.8-r1\nkmod_tun=kmod-tun-6.12.94-r1\n")
		} else {
			aus("openvpn=fehlt\npaket=\nkmod_tun=\n")
		}
		if m.edge {
			aus("start=da\n") // install.sh legt /etc/init.d/vp-vermarkter und schaltet es ein
		} else {
			aus("start=fehlt\n")
		}
		aus("tunnel=aus\nkonfiguration=keine\nzone=keine\n")
		if m.laeuft {
			aus("lage=ohne_profil\n")
		} else {
			aus("lage=\n")
		}
	case b == "/etc/init.d/vp-edge-light restart":
		m.mu.Lock()
		m.laeuft = m.edge
		m.mu.Unlock()
	case strings.HasPrefix(b, "wget -q -O - http://127.0.0.1:8484/health"):
		m.mu.Lock()
		defer m.mu.Unlock()
		if !m.laeuft {
			return 1, false
		}
		trust := map[string]any{"root_key_ids": []string{"root-2026-a"}, "trust_set_key_ids": []string{"rel-2026-a"},
			"trust_set_signed_by": "root-2026-a"}
		if m.OhneVertrauensSet {
			trust = map[string]any{"root_key_ids": []string{"root-2026-a"}, "trust_set_error": "Kein Vertrauens-Set abgelegt."}
		}
		upd := map[string]any{"backend": "light", "current": m.Version, "trust": trust}
		if m.BestaetigterStand > 0 {
			upd["current_seq"] = m.BestaetigterStand
		}
		j, _ := json.Marshal(map[string]any{"status": "UP", "ref": m.Ref, "version": m.Version, "ota_update": upd})
		aus("%s\n", j)
	case b == "vp-attrappe key":
		aus("oeffentlicher Schluessel des Geraets:\n%s\nBox-Referenz: %s\n", m.WgPub, m.Ref)
	case strings.HasPrefix(b, "vp-attrappe tunnel "):
		m.mu.Lock()
		m.tunnel = strings.TrimPrefix(b, "vp-attrappe tunnel ")
		m.mu.Unlock()
		aus("eingerichtet: wg_wartung %s, Firewall-Zone service (SSH 2222, Ping), Dropbear 2222 nur Schluessel, Waechter\nWartungsserver: antwortet\n", strings.TrimPrefix(b, "vp-attrappe tunnel "))
	case b == "vp-attrappe status":
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.tunnel == "" || m.gateway == "" {
			aus("kein WireGuard aktiv\n")
			return 0, false
		}
		n := strings.Count(strings.TrimSpace(string(m.dateien["/etc/dropbear/authorized_keys"])), "\n") + 1
		aus("interface: wg_wartung\n  latest handshake: 7 seconds ago\n--- SSH 2222 ausserhalb der Tunnel: abgewiesen (nur aus wg_wartung, bisher 0 Pakete abgewiesen)\n--- Fenster-Schluessel: Abholer laeuft, Server 10.10.32.1:8022 ueber wg_wartung\n  letzte gueltige Antwort des Wartungsservers: vor 4 s\n  dauerhaft aus /etc/dropbear/authorized_keys: %d Schluessel (gelten im Tunnel weiter)\n", n)
	case strings.Contains(b, " werkstatt-anmelden ") && m.Anmelden != nil:
		zeile, _ := bufio.NewReader(io.LimitReader(ch, 256)).ReadString('\n')
		wg, host := argument(b, "--wireguard"), argument(b, "--host-schluessel")
		ausgabe, rc := m.Anmelden(strings.TrimSpace(zeile), wg, host)
		if rc == 0 {
			aus("%s\n", ausgabe)
		} else {
			fmt.Fprintln(ch.Stderr(), ausgabe)
		}
		return rc, false
	case strings.HasPrefix(b, "logread"):
		m.mu.Lock()
		for _, z := range m.logbuch {
			aus("%s\n", z)
		}
		m.mu.Unlock()
	case strings.Contains(b, "wireless.radio0.country=DE") && strings.Contains(b, "uci commit wireless"): // S1
		m.mu.Lock()
		m.land = "DE"
		if !m.RelaydNichtVerfuegbar {
			m.relayd = true
		}
		m.mu.Unlock()
	case strings.Contains(b, "uci -q get wireless.radio0.country"): // S1, Beleg lesen
		m.mu.Lock()
		land, relayd := m.land, "fehlt"
		if m.relayd {
			relayd = "da"
		}
		m.mu.Unlock()
		aus("land=%s\nrelayd=%s\n", land, relayd)
	case strings.Contains(b, "/etc/vp-edge-light/ref"):
		m.mu.Lock()
		web := "uhttpd=an\nweb=0.0.0.0:443 0.0.0.0:80 \n" // wie ab Werk
		if m.webAus {
			web = "uhttpd=0\nweb=\n"
		}
		aus("ref=%s\nlan=%s\nstart=S60vp-wartung S95vp-edge-light \n"+web, m.Ref, m.lan)
		m.mu.Unlock()
	default:
		fmt.Fprintln(ch.Stderr(), "Attrappe kennt den Befehl nicht:", b)
		return 127, false
	}
	return 0, false
}

func (m *Mango) weg() string {
	if m.gateway == "" {
		return ""
	}
	return "default via " + m.gateway + " dev br-lan"
}

// Abziehen nimmt die Mango vom Werkstatt-Anschluss, Einstecken bringt sie zurück.
// Protokolliere schreibt eine Zeile in das Log der Box (logread).
func (m *Mango) Protokolliere(z string) { m.mu.Lock(); m.logbuch = append(m.logbuch, z); m.mu.Unlock() }

func (m *Mango) Abziehen()   { m.mu.Lock(); m.offline = true; m.mu.Unlock() }
func (m *Mango) Einstecken() { m.mu.Lock(); m.offline = false; m.mu.Unlock() }

// SetzeAdresse stellt die Mango unter eine andere Adresse (eingerichtete Box).
func (m *Mango) SetzeAdresse(a string) { m.mu.Lock(); m.adresse = a; m.mu.Unlock() }

// HalbEingerichtet stellt die Mango so, wie ein abgebrochener Lauf sie
// hinterlässt: OpenWrt mit dem Passwort pw, Edge Light, unter adresse
// (192.168.1.1 oder dem LAN-Netz).
func (m *Mango) HalbEingerichtet(adresse, pw string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.phase, m.adresse, m.passwort, m.edge, m.laeuft = "openwrt", adresse, pw, true, true
	if adresse != "192.168.1.1" {
		m.lan = adresse + "/24"
	}
}

// HostOpenWrt ist der Fingerabdruck des Host-Schlüssels unter OpenWrt.
func (m *Mango) HostOpenWrt() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return ssh.FingerprintSHA256(m.hostOW.PublicKey())
}

// Zuruecksetzen ist der Reset-Knopf (10 s): unter OpenWrt frisch unter
// 192.168.1.1 mit neuem Host-Schlüssel, unter der GL-Firmware wieder ab Werk.
// Die Mango ist danach vom Netz, bis Einstecken sie zurückbringt (Neustart).
func (m *Mango) Zuruecksetzen(t testing.TB) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.offline = true
	m.passwort, m.edge, m.laeuft, m.lan, m.gateway, m.dns, m.tunnel = "", false, false, "", "", nil, ""
	m.RootPasswortAbWerk, m.eingerichtet = false, false
	m.dateien = map[string][]byte{}
	if m.phase == "openwrt" {
		m.adresse = "192.168.1.1"
		m.hostOW, m.hostOWEC = rsaSchluessel(t), ecdsaSchluessel(t)
	} else {
		m.adresse = "192.168.8.1"
	}
}

// SetzeStartet: Die Mango bootet gerade. Im Preinit-Fenster antwortet jede
// OpenWrt-Firmware kurz auf ARP unter 192.168.1.1; eine Verbindung dorthin
// findet die Box danach nicht mehr (die Brücke: No route to host).
func (m *Mango) SetzeStartet(ja bool) { m.mu.Lock(); m.startet = ja; m.mu.Unlock() }

// SetzeSSHZu: Die Box antwortet auf ARP, Dropbear läuft aber noch nicht
// (Connection refused), etwa beim ersten Start nach einem Reset.
func (m *Mango) SetzeSSHZu(ja bool) { m.mu.Lock(); m.sshZu = ja; m.mu.Unlock() }
