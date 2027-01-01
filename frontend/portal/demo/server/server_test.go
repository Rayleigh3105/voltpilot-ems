package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// Absicht (freigegebener Bauplan der Demo): Summe je geöffneter Kachel und Monat, ohne IP, Cookie oder Kennung,
// 24 Monate haltbar, lesbar für Grafana, getrennt vom Portal.

func uhr(t *time.Time) func() time.Time { return func() time.Time { return *t } }

func zaehle(t *testing.T, h http.Handler, wort string, kopf ...string) int {
	t.Helper()
	r := httptest.NewRequest(http.MethodPost, "/zaehlen", strings.NewReader(wort))
	for i := 0; i+1 < len(kopf); i += 2 {
		r.Header.Set(kopf[i], kopf[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if len(w.Result().Cookies()) != 0 {
		t.Fatalf("Der Zähler setzt ein Cookie")
	}
	return w.Code
}

func messwerte(t *testing.T, z *Zaehler) string {
	t.Helper()
	w := httptest.NewRecorder()
	Messwerte(z).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	roh, _ := io.ReadAll(w.Body)
	return string(roh)
}

func TestSummeJeKachelUndMonatUeberEinenNeustart(t *testing.T) {
	datei := filepath.Join(t.TempDir(), "zaehler.json")
	// 23:30 UTC am 31. Januar ist in Berlin schon Februar.
	jetzt := time.Date(2027, 1, 31, 23, 30, 0, 0, time.UTC)
	z, err := Oeffne(datei, uhr(&jetzt))
	if err != nil {
		t.Fatal(err)
	}
	h := Oeffentlich(fstest.MapFS{}, z)
	for _, wort := range []string{"erzeuger", "erzeuger", "zuhause"} {
		if code := zaehle(t, h, wort); code != http.StatusNoContent {
			t.Fatalf("%s: %d", wort, code)
		}
	}
	neu, err := Oeffne(datei, uhr(&jetzt))
	if err != nil {
		t.Fatal(err)
	}
	text := messwerte(t, neu)
	for _, zeile := range []string{
		`voltpilot_demo_kachel_aufrufe{kachel="erzeuger",monat="2027-02"} 2`,
		`voltpilot_demo_kachel_aufrufe{kachel="zuhause",monat="2027-02"} 1`,
	} {
		if !strings.Contains(text, zeile) {
			t.Errorf("fehlt: %s\n%s", zeile, text)
		}
	}
}

func TestNurBekannteKachelnWerdenGespeichert(t *testing.T) {
	datei := filepath.Join(t.TempDir(), "zaehler.json")
	z, err := Oeffne(datei, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	h := Oeffentlich(fstest.MapFS{}, z)
	for _, wort := range []string{"", "ich@example.org", "zuhause\n", strings.Repeat("x", 4000)} {
		if code := zaehle(t, h, wort); code != http.StatusBadRequest {
			t.Errorf("%.20q: %d", wort, code)
		}
	}
	if code := zaehle(t, h, "zuhause", "Sec-Fetch-Site", "cross-site"); code != http.StatusForbidden {
		t.Errorf("fremde Seite: %d", code)
	}
	if summen := z.Summen(); len(summen) != 0 {
		t.Errorf("gespeichert: %v", summen)
	}
}

func TestVierundzwanzigMonateBleiben(t *testing.T) {
	datei := filepath.Join(t.TempDir(), "zaehler.json")
	jetzt := time.Date(2027, 1, 31, 12, 0, 0, 0, time.UTC)
	z, err := Oeffne(datei, uhr(&jetzt))
	if err != nil {
		t.Fatal(err)
	}
	h := Oeffentlich(fstest.MapFS{}, z)
	zaehle(t, h, "viele")
	jetzt = time.Date(2028, 12, 31, 12, 0, 0, 0, time.UTC) // der 24. Monat
	zaehle(t, h, "betrieb")
	if _, da := z.Summen()["2027-01"]; !da {
		t.Fatalf("Januar 2027 fehlt schon im 24. Monat: %v", z.Summen())
	}
	jetzt = time.Date(2029, 1, 1, 12, 0, 0, 0, time.UTC) // der 25. Monat
	if _, da := z.Summen()["2027-01"]; da {
		t.Fatalf("Januar 2027 ist im 25. Monat noch da: %v", z.Summen())
	}
	if z.Summen()["2028-12"]["betrieb"] != 1 {
		t.Fatalf("Dezember 2028 fehlt: %v", z.Summen())
	}
}

// Absicht: noindex, keine Anfrage an fremde Dienste; die Zählerstände sind nicht Teil der öffentlichen Seite.
func TestOeffentlicheSeite(t *testing.T) {
	z, err := Oeffne(filepath.Join(t.TempDir(), "zaehler.json"), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	s := httptest.NewServer(Oeffentlich(fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html><title>Demo</title>")},
		"assets/app.js": {Data: []byte("console.log(1)")},
	}, z))
	defer s.Close()
	hole := func(pfad string) (*http.Response, string) {
		r, err := http.Get(s.URL + pfad)
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		roh, _ := io.ReadAll(r.Body)
		return r, string(roh)
	}
	seite, text := hole("/?kachel=zuhause")
	if seite.StatusCode != 200 || !strings.Contains(text, "<title>Demo</title>") {
		t.Fatalf("Seite: %d %q", seite.StatusCode, text)
	}
	if got := seite.Header.Get("X-Robots-Tag"); got != "noindex, nofollow" {
		t.Errorf("X-Robots-Tag %q", got)
	}
	if got := seite.Header.Get("Content-Security-Policy"); !strings.Contains(got, "default-src 'self'") || !strings.Contains(got, "connect-src 'self'") {
		t.Errorf("Inhaltsregel %q", got)
	}
	// Go packt eine gzip-Antwort selbst wieder aus.
	if js, text := hole("/assets/app.js"); !js.Uncompressed || text != "console.log(1)" {
		t.Errorf("gepackt=%v %q", js.Uncompressed, text)
	}
	for _, pfad := range []string{"/assets/", "/metrics", "/zaehler.json", "/api/v1/me"} {
		if r, _ := hole(pfad); r.StatusCode != http.StatusNotFound {
			t.Errorf("%s: %d", pfad, r.StatusCode)
		}
	}
}
