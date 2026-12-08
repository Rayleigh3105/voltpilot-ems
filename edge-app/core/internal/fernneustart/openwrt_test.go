package fernneustart

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

type befehle struct {
	gerufen [][]string
	antwort map[string]string
	fehler  map[string]error
}

func (b *befehle) ausfuehren(_ context.Context, name string, args ...string) ([]byte, error) {
	zeile := append([]string{name}, args...)
	b.gerufen = append(b.gerufen, zeile)
	k := strings.Join(zeile, " ")
	return []byte(b.antwort[k]), b.fehler[k]
}

func openwrt(b *befehle, dateien map[string]string) OpenWrt {
	return OpenWrt{
		Ausfuehren: b.ausfuehren,
		Lesen: func(p string) ([]byte, error) {
			if s, ok := dateien[p]; ok {
				return []byte(s), nil
			}
			return nil, errors.New("fehlt")
		},
		Gibt:    func(p string) bool { _, ok := dateien[p]; return ok },
		Beenden: func() error { return nil },
	}
}

const uciSchnittstelle = "/sbin/uci -q get vp-wartung.schluessel.schnittstelle"

// Der Tunnel: genau ifup der eingerichteten Schnittstelle und vp-wartung
// restart - absolute Pfade, keine Shell.
func TestFernNeustartOpenWrtTunnelFesteBefehle(t *testing.T) {
	b := &befehle{antwort: map[string]string{uciSchnittstelle: "wg_wartung\n"}}
	o := openwrt(b, map[string]string{PfadWartungInit: ""})
	if err := o.Tunnel(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := [][]string{
		{"/sbin/uci", "-q", "get", "vp-wartung.schluessel.schnittstelle"},
		{"/sbin/ifup", "wg_wartung"},
		{"/etc/init.d/vp-wartung", "restart"},
	}
	if !reflect.DeepEqual(b.gerufen, want) {
		t.Fatalf("gerufen %v", b.gerufen)
	}
	// Ohne Abholer (vp-wartung nicht eingerichtet) nur ifup.
	b = &befehle{}
	o = openwrt(b, nil)
	if err := o.Tunnel(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(b.gerufen) != 2 || b.gerufen[1][0] != PfadIfup || b.gerufen[1][1] != SchnittstelleStd {
		t.Fatalf("gerufen %v", b.gerufen)
	}
	// Ein Fehler von ifup ist ein Fehler, und danach geschieht nichts mehr.
	b = &befehle{fehler: map[string]error{"/sbin/ifup wg_wartung": errors.New("exit status 1")}}
	o = openwrt(b, map[string]string{PfadWartungInit: ""})
	if err := o.Tunnel(context.Background()); err == nil || len(b.gerufen) != 2 {
		t.Fatalf("err %v, gerufen %v", err, b.gerufen)
	}
}

// Eine manipulierte Einstellung wird nie zu einem Befehl.
func TestFernNeustartOpenWrtSchnittstelleNurMitMuster(t *testing.T) {
	for _, boese := range []string{"wg; reboot", "lan $(id)", "../../etc", "wg_wartung_sehr_lang_x", "WG"} {
		b := &befehle{antwort: map[string]string{uciSchnittstelle: boese}}
		o := openwrt(b, map[string]string{PfadWartungInit: ""})
		if err := o.Tunnel(context.Background()); err == nil {
			t.Fatalf("%q: angenommen", boese)
		}
		if o.Kann(StufeTunnel) {
			t.Fatalf("%q: Kann(tunnel)", boese)
		}
		for _, z := range b.gerufen {
			if z[0] != PfadUci {
				t.Fatalf("%q: gerufen %v", boese, b.gerufen)
			}
		}
	}
}

func TestFernNeustartOpenWrtKann(t *testing.T) {
	b := &befehle{antwort: map[string]string{"/sbin/uci -q get network.wg_wartung": "interface\n"}}
	o := openwrt(b, nil)
	if !o.Kann(StufeTunnel) || !o.Kann(StufeProgramm) || !o.Kann(StufeBox) || o.Kann("werkseinstellung") {
		t.Fatal("Kann")
	}
	// Ohne eingerichtete Tunnel-Schnittstelle kein Tunnel.
	o = openwrt(&befehle{fehler: map[string]error{"/sbin/uci -q get network.wg_wartung": errors.New("exit 1")}}, nil)
	if o.Kann(StufeTunnel) {
		t.Fatal("Kann(tunnel) ohne Schnittstelle")
	}
}

func TestFernNeustartOpenWrtBoxUndStart(t *testing.T) {
	b := &befehle{}
	o := openwrt(b, map[string]string{PfadBootID: "f00d-1\n", PfadUptime: "90.50 300.00\n"})
	if err := o.Box(context.Background()); err != nil || !reflect.DeepEqual(b.gerufen, [][]string{{"/sbin/reboot"}}) {
		t.Fatalf("err %v, gerufen %v", err, b.gerufen)
	}
	if o.BootID() != "f00d-1" {
		t.Fatalf("BootID %q", o.BootID())
	}
	jetzt := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	seit, ok := o.BoxLaeuftSeit(jetzt)
	if !ok || !seit.Equal(jetzt.Add(-91*time.Second)) {
		t.Fatalf("seit %v %v", seit, ok)
	}
	leer := openwrt(&befehle{}, nil)
	if leer.BootID() != "" {
		t.Fatal("BootID ohne Datei")
	}
	if _, ok := leer.BoxLaeuftSeit(jetzt); ok {
		t.Fatal("Laufzeit ohne Datei")
	}
}
