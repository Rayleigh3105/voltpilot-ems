// vp-geraete-sim serves simulated devices for the device search on fixed
// addresses: a Shelly Pro 3, a go-e charger, a Fronius Datamanager (Solar API),
// a TP-Link access point (login page without a title), a SunSpec inverter and
// the plant controller of a wind park (both Modbus TCP). With vp-solarman-sim it gives a lab
// network to search (edge-light/docs/paritaet.md, Gerätesuche). Dev/test tool
// - never part of a customer install; its answers are no hardware evidence.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche/geraetesim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/modbusgeraet/geraetsim"
)

func main() {
	shelly := flag.String("shelly", "", "Listen-Adresse des Shelly Pro 3 (HTTP), leer = aus")
	goe := flag.String("goe", "", "Listen-Adresse des go-e (HTTP), leer = aus")
	fronius := flag.String("fronius", "", "Listen-Adresse des Fronius Datamanager (HTTP), leer = aus")
	tplink := flag.String("tplink", "", "Listen-Adresse des TP-Link TL-WR840N (HTTP, Anmeldeseite ohne Titel), leer = aus")
	sunspec := flag.String("sunspec", "", "Listen-Adresse des SunSpec-Wechselrichters (Modbus TCP), leer = aus")
	wind := flag.String("wind", "", "Listen-Adresse des Parkreglers mit Wind-Bild (Modbus TCP), leer = aus")
	windFall := flag.String("wind-fall", "", "Vektordatei wind-bild-vectors.json und Fall, z. B. pfad.json:W1")
	windErzeuger := flag.String("wind-erzeuger", "", "Erzeuger-Bild desselben Parkreglers ab Wort 0: Vektordatei erzeuger-registerbild-vectors.json und Fall, z. B. pfad.json:E23")
	windSteht := flag.Bool("wind-steht", false, "der Herzschlag des Wind-Bilds steht")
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

	if *wind != "" {
		woerter, err := windWoerter(*windFall)
		if err != nil {
			log.Fatalf("vp-geraete-sim: Wind: %v", err)
		}
		g, err := geraetsim.Start(*wind)
		if err != nil {
			log.Fatalf("vp-geraete-sim: Wind: %v", err)
		}
		if *windSteht {
			for a, v := range woerter {
				g.Input(a, v)
			}
		} else {
			g.WindBild(woerter)
		}
		if *windErzeuger != "" {
			erzeuger, err := windWoerter(*windErzeuger)
			if err != nil {
				log.Fatalf("vp-geraete-sim: Erzeuger: %v", err)
			}
			g.ErzeugerBild(erzeuger)
		}
		log.Printf("vp-geraete-sim: Parkregler auf %s", g.Addr())
		defer func() {
			log.Printf("vp-geraete-sim: Parkregler: %d Lesungen, Schreibzugriffe %v", g.Lesungen(), g.Geschrieben())
		}()
	}

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	for _, e := range protokoll.Eintraege() {
		log.Printf("vp-geraete-sim: gefragt: %s", e)
	}
}

// windWoerter reads the words of one read case of a vectors file (file:case):
// the segments of a Wind image, or the first reading of a generator image.
func windWoerter(quelle string) (map[uint16]uint16, error) {
	datei, fall, _ := strings.Cut(quelle, ":")
	raw, err := os.ReadFile(datei)
	if err != nil {
		return nil, err
	}
	var d struct {
		Faelle []struct {
			Name  string
			Input struct {
				Segmente []struct {
					Ab      uint16
					Woerter []uint16
				}
				Lesungen []struct{ Woerter []uint16 }
			}
		}
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		return nil, err
	}
	for _, f := range d.Faelle {
		if !strings.HasPrefix(f.Name, fall+" ") {
			continue
		}
		out := map[uint16]uint16{}
		if len(f.Input.Lesungen) > 0 {
			for i, v := range f.Input.Lesungen[0].Woerter {
				out[uint16(i)] = v
			}
		}
		for _, s := range f.Input.Segmente {
			for i, v := range s.Woerter {
				out[s.Ab+uint16(i)] = v
			}
		}
		return out, nil
	}
	return nil, fmt.Errorf("Fall %q fehlt in %s", fall, datei)
}
