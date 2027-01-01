// Der Server der öffentlichen Demo: liefert die gebaute Seite aus und zählt je Kachel und Monat, wie oft sie
// geöffnet wurde. Ohne IP, Cookie, Kennung oder Zugriffsprotokoll.
package main

import (
	"cmp"
	"log"
	"net/http"
	"os"
	"time"
	_ "time/tzdata"
)

func main() {
	z, err := Oeffne(cmp.Or(os.Getenv("DEMO_ZAEHLER"), "/data/zaehler.json"), time.Now)
	if err != nil {
		log.Fatalf("Zähler nicht lesbar: %v", err)
	}
	dienst := func(adresse string, h http.Handler) {
		s := &http.Server{Addr: adresse, Handler: h, ReadTimeout: 10 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second}
		log.Fatal(s.ListenAndServe())
	}
	go dienst(cmp.Or(os.Getenv("DEMO_MESSWERTE"), ":9100"), Messwerte(z))
	dienst(cmp.Or(os.Getenv("DEMO_ADRESSE"), ":8080"), Oeffentlich(os.DirFS(cmp.Or(os.Getenv("DEMO_DATEIEN"), "/srv")), z))
}
