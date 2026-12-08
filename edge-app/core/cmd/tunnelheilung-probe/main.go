// tunnelheilung-probe ist NUR fuer die Container-Probe der Selbstheilung des
// Wartungstunnels (edge-light/test/wartung-anmeldung-probe.sh, Schritt 13):
// genau ein Takt, wie ihn das bestaetigte Programm jede Minute faehrt
// (tunnelheilung.Waechter.Schritt, aufgerufen von agent/tunnel_heilung.go),
// aber ohne Agent, Cloud und Loader - so laeuft er als kleines Programm im
// OpenWrt-Container gegen das echte netifd, WireGuard und den echten Abholer.
// Die Schranken davor (nur Edge Light, nur unter dem Loader, nie in der Probe)
// belegt tunnel_heilung_test.go. Auf keiner Box installiert.
//
//	tunnelheilung-probe <gedaechtnis>
//
// Ausgabe: das Urteil des Takts auf stdout (ruht, gesund, beobachtet,
// haelt_zurueck, heilt), das Protokoll der Heilung als JSON auf stderr.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/tunnelheilung"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "tunnelheilung-probe <gedaechtnis>")
		os.Exit(2)
	}
	w := tunnelheilung.Waechter{
		Zustand: os.Args[1],
		Log:     slog.New(slog.NewJSONHandler(os.Stderr, nil)),
	}
	fmt.Println(w.Schritt(context.Background()).Urteil)
}
