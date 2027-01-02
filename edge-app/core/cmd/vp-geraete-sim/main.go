// vp-geraete-sim serves simulated devices for the device search on fixed
// addresses: a Shelly Pro 3, a go-e charger, a Fronius Datamanager (Solar API),
// a TP-Link access point (login page without a title), a SunSpec inverter
// (Modbus TCP) and a KEBA P30 c wallbox (internal/wallbox/kebasim). With vp-solarman-sim it gives a lab
// network to search (edge-light/docs/paritaet.md, Gerätesuche). Dev/test tool
// - never part of a customer install; its answers are no hardware evidence.
package main

import (
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche/geraetesim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/wallbox/kebasim"
)

func main() {
	shelly := flag.String("shelly", "", "Listen-Adresse des Shelly Pro 3 (HTTP), leer = aus")
	goe := flag.String("goe", "", "Listen-Adresse des go-e (HTTP), leer = aus")
	fronius := flag.String("fronius", "", "Listen-Adresse des Fronius Datamanager (HTTP), leer = aus")
	tplink := flag.String("tplink", "", "Listen-Adresse des TP-Link TL-WR840N (HTTP, Anmeldeseite ohne Titel), leer = aus")
	sunspec := flag.String("sunspec", "", "Listen-Adresse des SunSpec-Wechselrichters (Modbus TCP), leer = aus")
	keba := flag.String("keba", "", "Listen-Adresse der KEBA KeContact P30 c (Modbus TCP, Unit 255), leer = aus; protokolliert jede Anfrage")
	flag.Parse()

	protokoll := &geraetesim.Protokoll{}
	serve := func(name, addr string, h http.Handler) {
		if addr == "" {
			return
		}
		go func() {
			log.Printf("vp-geraete-sim: %s auf %s", name, addr)
			if err := http.ListenAndServe(addr, h); err != nil {
				log.Fatalf("vp-geraete-sim: %s: %v", name, err)
			}
		}()
	}
	serve("Shelly Pro 3", *shelly, geraetesim.ShellyGen2(protokoll, "SPSW-003XE16EU", "1.4.4", 3, false, false))
	serve("go-e", *goe, geraetesim.Goe(protokoll, "204117", "go-eCharger_V4", "56.1"))
	serve("Fronius", *fronius, geraetesim.Fronius(protokoll, "31234567"))
	serve("TP-Link", *tplink, geraetesim.TPLink(protokoll, "TL-WR840N"))
	if *sunspec != "" {
		m, err := geraetesim.StartModbus(*sunspec)
		if err != nil {
			log.Fatalf("vp-geraete-sim: SunSpec: %v", err)
		}
		m.SunSpec(1, 40000, "Fronius", "Symo GEN24 10.0 Plus", "1.30.7-1", "34112233")
		log.Printf("vp-geraete-sim: SunSpec auf %s", m.Addr())
	}

	if *keba != "" {
		// The distance between requests is part of what the log shows.
		log.SetFlags(log.LstdFlags | log.Lmicroseconds)
		w, err := kebasim.Start(*keba, func(a kebasim.Anfrage) {
			art := "liest"
			if a.Schreiben {
				art = "schreibt"
			}
			log.Printf("vp-geraete-sim: KEBA %s %d %d", art, a.Register, a.Wert)
		})
		if err != nil {
			log.Fatalf("vp-geraete-sim: KEBA: %v", err)
		}
		log.Printf("vp-geraete-sim: KEBA auf %s", w.Addr())
		go func() {
			zuletzt := uint32(0)
			for range time.Tick(time.Second) {
				if ma := w.Ladestrom(); ma != zuletzt {
					zuletzt = ma
					log.Printf("vp-geraete-sim: KEBA Ladestrom %d mA", ma)
				}
			}
		}()
	}

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	for _, e := range protokoll.Eintraege() {
		log.Printf("vp-geraete-sim: gefragt: %s", e)
	}
}
