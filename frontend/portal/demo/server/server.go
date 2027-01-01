package main

import (
	"compress/gzip"
	"fmt"
	"io"
	"io/fs"
	"log"
	"maps"
	"net/http"
	"path"
	"slices"
	"strings"
)

// Die Demo darf nichts außerhalb der eigenen Adresse laden oder rufen; das setzt der Browser mit durch.
const inhaltsregel = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
	"font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

func koepfe(h http.Header) {
	h.Set("Content-Security-Policy", inhaltsregel)
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
}

// Oeffentlich ist alles, was Besucher erreichen: die Dateien der Demo und der Zähler. Es gibt kein Zugriffsprotokoll.
func Oeffentlich(dateien fs.FS, z *Zaehler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("POST /zaehlen", func(w http.ResponseWriter, r *http.Request) {
		// Fremde Seiten sollen die Summen nicht aus den Browsern ihrer Besucher hochzählen.
		if herkunft := r.Header.Get("Sec-Fetch-Site"); herkunft != "" && herkunft != "same-origin" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		wort, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16))
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		bekannt, err := z.Zaehle(string(wort))
		switch {
		case err != nil:
			log.Printf("Zähler nicht gespeichert: %v", err)
			w.WriteHeader(http.StatusInternalServerError)
		case !bekannt:
			w.WriteHeader(http.StatusBadRequest)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	})
	mux.Handle("GET /", statisch(dateien))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		koepfe(w.Header())
		mux.ServeHTTP(w, r)
	})
}

func statisch(dateien fs.FS) http.Handler {
	liefern := http.FileServerFS(dateien)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		// Nur Dateien: der FileServer würde Ordner sonst auflisten.
		if info, err := fs.Stat(dateien, name); err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		switch path.Ext(name) {
		case ".js", ".css", ".html", ".svg":
			w.Header().Add("Vary", "Accept-Encoding")
			// Teilabrufe einer gepackten Antwort ergäben keinen lesbaren Text.
			if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") && r.Header.Get("Range") == "" && r.Method == http.MethodGet {
				gz := &gepackt{ResponseWriter: w}
				defer gz.schliesse()
				liefern.ServeHTTP(gz, r)
				return
			}
		}
		liefern.ServeHTTP(w, r)
	})
}

// gepackt komprimiert erst, wenn die Antwort wirklich einen Rumpf hat (nicht bei 304 oder einer Umleitung).
type gepackt struct {
	http.ResponseWriter
	gz     *gzip.Writer
	status bool
}

func (g *gepackt) WriteHeader(status int) {
	g.status = true
	if status == http.StatusOK {
		g.Header().Set("Content-Encoding", "gzip")
		g.Header().Del("Content-Length")
		g.gz = gzip.NewWriter(g.ResponseWriter)
	}
	g.ResponseWriter.WriteHeader(status)
}

func (g *gepackt) Write(b []byte) (int, error) {
	if !g.status {
		g.WriteHeader(http.StatusOK)
	}
	if g.gz == nil {
		return g.ResponseWriter.Write(b)
	}
	return g.gz.Write(b)
}

func (g *gepackt) schliesse() {
	if g.gz != nil {
		_ = g.gz.Close()
	}
}

// Messwerte ist die Lesestelle für Prometheus auf einem eigenen Port, der nicht veröffentlicht wird. Jeder gehaltene
// Monat ist eine eigene Reihe: so zeigt Grafana auch Monate, die älter sind als die Aufbewahrung von Prometheus.
func Messwerte(z *Zaehler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		fmt.Fprintln(w, "# HELP voltpilot_demo_kachel_aufrufe Geöffnete Kacheln der Demo je Monat.")
		fmt.Fprintln(w, "# TYPE voltpilot_demo_kachel_aufrufe gauge")
		summen := z.Summen()
		for _, monat := range slices.Sorted(maps.Keys(summen)) {
			for _, kachel := range Kacheln {
				if n := summen[monat][kachel]; n > 0 {
					fmt.Fprintf(w, "voltpilot_demo_kachel_aufrufe{kachel=%q,monat=%q} %d\n", kachel, monat, n)
				}
			}
		}
	})
	return mux
}
