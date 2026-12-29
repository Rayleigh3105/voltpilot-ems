// vp-werkstatt-dienst: der Werkstatt-Dienst im Cluster (Konzept
// „Werkstatt-Automatik“, V1a). Er richtet über die Werkbank-Brücke eine Box
// ein, die mit dem orangen Kabel WERKSTATT an ihrer Buchse LAN steckt, und
// hält jeden Schritt mit einem Beleg fest.
//
//	vp-werkstatt-dienst [dienst]   die Schleife mit Betriebs- und Werkstatt-Seite
//	vp-werkstatt-dienst werkbank   Brücke einmal einrichten bzw. prüfen, Status als JSON
//	vp-werkstatt-dienst eingabe tunnel_adresse <adresse>   Eingabe an den laufenden Lauf
//	vp-werkstatt-dienst gehaeuse <referenz> [neu]   Druckdatei des Gehäuses bestellen
//	vp-werkstatt-dienst pruefe-konfig
//	vp-werkstatt-dienst fassung
//
// Als "ssh" aufgerufen (Verweis im Arbeitsverzeichnis eines Laufs) ist es die
// Durchreiche der Skripte zur Box (internal/durchreiche).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/anzeige"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/apikonto"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/box"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/dienst"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/durchreiche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/fassungen"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/fernlauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/freigabe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/gehaeuse"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/konfig"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/logs"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/mango"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/metriken"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/passwort"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/portal"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/protokoll"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/wartung"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/werkbank"
)

// fassung setzt der Bau (-ldflags "-X main.fassung=<commit>").
var fassung = "entwicklung"

func main() {
	if filepath.Base(os.Args[0]) == "ssh" {
		os.Exit(durchreiche.Shim(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
	}
	befehl := "dienst"
	if len(os.Args) > 1 {
		befehl = os.Args[1]
	}
	log := logs.Neu(os.Stdout, os.Getenv("VOLTPILOT_LOGGING_FORMAT"), slog.LevelInfo)
	var err error
	switch befehl {
	case "dienst":
		err = dienstLaufen(log)
	case "werkbank":
		err = werkbankEinmal(log)
	case "eingabe":
		err = eingabe(os.Args[2:])
	case "gehaeuse":
		err = gehaeuseBestellen(os.Args[2:])
	case "pruefe-konfig":
		err = pruefeKonfig()
	case "techniker-schluessel":
		err = technikerSchluessel(os.Args[2:])
	case "fassung", "version", "--version":
		fmt.Println(fassung)
	default:
		fmt.Fprintf(os.Stderr, "unbekannter Befehl %q (dienst, werkbank, eingabe, gehaeuse, pruefe-konfig, techniker-schluessel, fassung)\n", befehl)
		os.Exit(2)
	}
	if err != nil {
		log.Error("beendet mit Fehler", "fehler", err)
		os.Exit(1)
	}
}

// technikerSchluessel erzeugt die Schlüssel des Techniker-Zugangs
// „Werkstatt-Dienst“ einmal (in ein Verzeichnis, das dann ins SOPS-Secret
// geht) und zeigt die öffentlichen Teile für das Portal.
func technikerSchluessel(args []string) error {
	if len(args) != 1 {
		return errors.New("Aufruf: vp-werkstatt-dienst techniker-schluessel <verzeichnis>")
	}
	wg, sp, err := wartung.NeueSchluessel(args[0], konfig.DateiTechnikerWG, konfig.DateiTechnikerSSH)
	if err != nil {
		return err
	}
	fmt.Printf("Im Portal unter Fernwartung › Techniker einen Zugang „Werkstatt-Dienst“ anlegen mit\n  WireGuard (öffentlich): %s\n  SSH (öffentlich):       %s\n"+
		"Seine Adresse im Techniker-Netz kommt als VP_WERKSTATT_TECHNIKER_ADRESSE in die ConfigMap, seine UUID als VP_WERKSTATT_TECHNIKER_ZUGANG an die API.\n"+
		"Die Dateien %s und %s aus %s kommen ins SOPS-Secret und danach hier weg.\n", wg, sp, konfig.DateiTechnikerWG, konfig.DateiTechnikerSSH, args[0])
	return nil
}

func eingabe(args []string) error {
	if len(args) != 2 {
		return errors.New("Aufruf: vp-werkstatt-dienst eingabe <name> <wert>, etwa eingabe tunnel_adresse 10.10.16.5")
	}
	return steuern("eingabe", url.Values{"name": {args[0]}, "wert": {args[1]}})
}

// gehaeuseBestellen reiht die Druckdatei einer Box ein, etwa für einen
// Nachdruck (neu) oder eine Box, deren Bestellung beim Lauf scheiterte.
func gehaeuseBestellen(args []string) error {
	if len(args) < 1 || len(args) > 2 || (len(args) == 2 && args[1] != "neu") {
		return errors.New("Aufruf: vp-werkstatt-dienst gehaeuse <referenz> [neu]")
	}
	neu := "nein"
	if len(args) == 2 {
		neu = "ja"
	}
	return steuern("gehaeuse", url.Values{"referenz": {args[0]}, "neu": {neu}})
}

func steuern(pfad string, werte url.Values) error {
	k, err := konfig.Lies(os.Getenv, false)
	if err != nil && k.Steuerung == "" {
		return err
	}
	cl := &http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", k.Steuerung)
	}}}
	resp, err := cl.PostForm("http://steuerung/"+pfad, werte)
	if err != nil {
		return fmt.Errorf("Dienst nicht erreichbar (%s): %w", k.Steuerung, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("abgelehnt: %s", strings.TrimSpace(string(b)))
	}
	fmt.Print(string(b))
	return nil
}

func pruefeKonfig() error {
	k, err := konfig.Lies(os.Getenv, os.Getenv("VP_WERKSTATT_GEHEIM") != "")
	if err != nil {
		return err
	}
	fmt.Printf("ok: Brücke %s (Netz %s, Werkstatt-Anschluss %s), LAN %s, Takt %s\n", k.Werkbank.Adresse, k.Werkbank.Netz, k.Werkbank.Werkstatt, k.LanNetz, k.Takt)
	fmt.Printf("ok: Ziele der Weiterleitung %v\n", k.Werkbank.Ziele)
	if err := k.PruefeFuerDienst(); err != nil {
		fmt.Printf("für Läufe an der Box fehlt: %v\n", err)
	} else {
		fmt.Printf("ok: Läufe an der Box (Bauart %s, Box-Netz %s, LAN %s über %s)\n", k.Bauart, k.BoxNetz, k.LanNetz, k.LanBruecke)
	}
	if k.Gehaeuse.Bau == "" {
		fmt.Println("Gehäuse: kein Bau eingerichtet (VP_GEHAEUSE_BAU)")
	} else {
		fmt.Printf("ok: Gehäuse über %s, Ablage %s, Frist %s\n", k.Gehaeuse.Bau, k.Gehaeuse.Ablage, k.Gehaeuse.Frist)
	}
	if _, err := (freigabe.Datei{Pfad: k.FreigabeDatei}).Aktuell(); err != nil {
		fmt.Printf("Freigabe: %v\n", err)
	} else {
		fmt.Println("ok: Freigabe lesbar")
	}
	if !k.PFC200.An {
		fmt.Println("PFC200: aus (VP_WERKSTATT_GERAETE=mango,pfc200 schaltet ihn dazu)")
	} else {
		fmt.Printf("ok: PFC200 unter %s, Anlagennetz %s, Zeitserver %v\n", pfc200.FesteAdresse, k.LanNetz, k.PFC200.Zeitserver)
		if _, err := (freigabe.Datei{Pfad: k.PFC200.FreigabeDatei}).Aktuell(); err != nil {
			fmt.Printf("Freigabe für den PFC200: %v\n", err)
		} else {
			fmt.Println("ok: Freigabe für den PFC200 lesbar")
		}
	}
	return nil
}

func werkbankEinmal(log *slog.Logger) error {
	k, err := konfig.Lies(os.Getenv, true)
	if err != nil {
		return err
	}
	wb, err := werkbank.Neu(k.Werkbank, log)
	if err != nil {
		return err
	}
	defer wb.Schliesse()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	s, erg, err := wb.Bereit(ctx)
	if erg != nil {
		fmt.Fprintf(os.Stderr, "%s (Fassung %s):\n%s\n", erg.Weg, erg.Fassung, erg.Ausgabe)
	}
	if s.Schema != "" {
		b, _ := json.MarshalIndent(s, "", "  ")
		fmt.Println(string(b))
	}
	return err
}

// apiZugang: mit der API (V1) liest der Dienst die Freigabe dort und holt
// Codes, schließt Probe-Fenster und schreibt Abnahmen über DASSELBE
// Dienstkonto; ohne sie gilt die Datei (V1a) und es gibt kein Portal.
func apiZugang(k konfig.Konfig) (mangoFreigaben, pfcFreigaben freigabe.Quelle, ptl mango.Portal) {
	if k.APIURL == "" {
		return freigabe.Datei{Pfad: k.FreigabeDatei}, freigabe.Datei{Pfad: k.PFC200.FreigabeDatei}, nil
	}
	konto := &apikonto.Konto{TokenURL: k.TokenURL, ClientID: k.ClientID, Secret: k.ClientSecret}
	return freigabe.API{URL: k.APIURL, BoxArt: freigabe.Mango, Token: konto}, freigabe.API{URL: k.APIURL, BoxArt: freigabe.PFC200, Token: konto},
		portal.Client{URL: k.APIURL, Token: konto}
}

func dienstLaufen(log *slog.Logger) error {
	k, err := konfig.Lies(os.Getenv, true)
	if err != nil {
		return err
	}
	if err := k.PruefeFuerDienst(); err != nil {
		return err
	}
	quelle := "Datei " + k.FreigabeDatei
	if k.APIURL != "" {
		quelle = "API " + k.APIURL
	}
	log.Info("Werkstatt-Dienst startet", "fassung", fassung, "werkbank", k.Werkbank.Adresse, "takt", k.Takt.String(), "freigabe", quelle)
	ablage, err := protokoll.NeueAblage(k.Daten + "/laeufe")
	if err != nil {
		return err
	}
	reg := metriken.Neu()
	reg.Messwert("vp_werkstatt_info", "Fassung des Dienstes.", "fassung").Setze(1, fassung)
	wb, err := werkbank.Neu(k.Werkbank, log)
	if err != nil {
		return err
	}
	defer wb.Schliesse()
	empf, err := passwort.Empfaenger(k.PasswortEmpfaenger)
	if err != nil {
		return err
	}
	freigaben, pfcFreigaben, ptl := apiZugang(k)
	var melder dienst.Melder
	if c, ok := ptl.(portal.Client); ok {
		melder = c
	}
	// Zwei Proben: nur die der Mango handelt den RSA-Host-Schlüssel zuerst aus.
	var probe mango.Probe
	var pfcProbe pfc200.Probe
	if ptl != nil && k.TechnikerSSH != nil {
		p := wartung.Probe{Zugang: wartung.Zugang{Privat: k.TechnikerWG, Adresse: k.TechnikerAdresse}, SSH: k.TechnikerSSH}
		pfcProbe = p
		p.HostArten = box.MangoHostArten
		probe = p
	}
	var hochlader gehaeuse.Hochlader
	if c, ok := ptl.(portal.Client); ok {
		hochlader = c
	}
	gh, err := gehaeuseWerkstatt(k, hochlader, log.With("logger", "gehaeuse"))
	if err != nil {
		return err
	}
	mk := &mango.Konfig{
		Probe:      probe,
		Portal:     ptl,
		Spuren:     ablage,
		Werkbank:   wb,
		Fassungen:  &fassungen.Ablage{Dir: filepath.Join(k.Daten, "fassungen"), Token: k.DownloadToken, TokenHost: "git.tecmaxx.de"},
		Arbeit:     k.Arbeit,
		LanNetz:    k.LanNetz,
		LanBruecke: k.LanBruecke,
		DNS:        k.DNS,
		Notfall:    k.Werkbank.Notfall,
		Empfaenger: empf,
		WartungPub: k.WartungPub,
		WartungEP:  k.WartungEndpunkt,
		BoxNetz:    k.BoxNetz,
		Bauart:     k.Bauart,
		PortalURL:  k.PortalURL,
		Zeiten:     mango.VorgabeZeiten,
		Log:        log.With("logger", "mango"),
	}
	if gh != nil {
		mk.Gehaeuse = gh
	}
	// Der PFC200 (Edge Industrie), wenn eingeschaltet: dieselbe Brücke,
	// dieselben Zugänge zum Portal, eigene Schritte.
	var pk *pfc200.Konfig
	if k.PFC200.An {
		pk = &pfc200.Konfig{
			Werkbank:        wb,
			Fassungen:       mk.Fassungen,
			Arbeit:          k.Arbeit,
			LanNetz:         k.LanNetz,
			LanBruecke:      k.LanBruecke,
			DNS:             k.DNS,
			Zeitserver:      k.PFC200.Zeitserver,
			Notfall:         k.PFC200.Notfall,
			Empfaenger:      empf,
			WartungPub:      k.WartungPub,
			WartungEP:       k.WartungEndpunkt,
			BoxNetz:         k.BoxNetz,
			PortalURL:       k.PortalURL,
			GeraetPortalURL: k.GeraetPortalURL,
			Spuren:          ablage,
			Zeiten:          pfc200.VorgabeZeiten,
			Log:             log.With("logger", "pfc200"),
		}
		if c, ok := ptl.(portal.Client); ok {
			pk.Portal = c
		}
		if pfcProbe != nil {
			pk.Probe = pfcProbe
		}
		log.Info("PFC200 eingeschaltet", "adresse", pfc200.FesteAdresse.String(), "anlagennetz", k.LanNetz.String())
	}
	var fl *fernlauf.Dienst
	if c, ok := ptl.(portal.Client); ok {
		fa, err := protokoll.NeueAblage(k.Daten + "/fernlaeufe")
		if err != nil {
			return err
		}
		fk := fernlauf.Konfig{Fassungen: mk.Fassungen, PortalURL: k.PortalURL, GeraetPortalURL: k.GeraetPortalURL, Bauart: k.Bauart, Arbeit: k.Arbeit,
			Portal: c, Ablage: fa, Log: log.With("logger", "fernlauf")}
		if k.TechnikerSSH != nil {
			fk.Zugang, fk.SSH = wartung.Zugang{Privat: k.TechnikerWG, Adresse: k.TechnikerAdresse}, k.TechnikerSSH
		}
		fl = fernlauf.Neu(fk)
		if a := fl.Ansicht(); !a.Bereit {
			log.Info("Fernlauf durch den Tunnel nicht bereit", "grund", a.Grund)
		}
	}
	d := dienst.Neu(&dienst.Dienst{
		Log:       log.With("logger", "dienst"),
		Werkbank:  wb,
		Adresse:   k.Werkbank.Adresse,
		Freigaben: freigaben,
		Melder:    melder,
		Ablage:    ablage,
		Laeufer:   lauf.NeuerLaeufer(ablage, log.With("logger", "lauf"), reg),
		Takt:      k.Takt,
		Mango:     mk,
		Fernlauf:  fl,

		PFC200:          pk,
		FreigabenPFC200: pfcFreigaben,
	}, reg)
	d.SchliesseOffene()

	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if fl != nil {
		go fl.SchliesseOffene(ctx)
	}

	betrieb := &http.Server{Addr: k.HTTP, Handler: anzeige.Betrieb(d, reg), ReadHeaderTimeout: 5 * time.Second}
	werkstatt := &http.Server{Addr: k.Anzeige, Handler: anzeige.Werkstatt(d, ablage, gh, log.With("logger", "anzeige")), ReadHeaderTimeout: 5 * time.Second}
	_ = os.Remove(k.Steuerung)
	sl, err := net.Listen("unix", k.Steuerung)
	if err != nil {
		return fmt.Errorf("Steuerung %s: %w", k.Steuerung, err)
	}
	_ = os.Chmod(k.Steuerung, 0o600)
	steuerung := &http.Server{Handler: anzeige.Steuerung(d, gh), ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = steuerung.Serve(sl) }()
	defer steuerung.Close()

	fehler := make(chan error, 2)
	for _, s := range []*http.Server{betrieb, werkstatt} {
		l, err := net.Listen("tcp", s.Addr)
		if err != nil {
			return fmt.Errorf("%s: %w", s.Addr, err)
		}
		go func(s *http.Server, l net.Listener) {
			if err := s.Serve(l); err != nil && !errors.Is(err, http.ErrServerClosed) {
				fehler <- err
			}
		}(s, l)
	}

	schleife := make(chan struct{})
	go func() {
		d.Laufe(ctx)
		close(schleife)
	}()
	bau := make(chan struct{})
	go func() {
		if gh != nil {
			gh.Laufe(ctx)
		}
		close(bau)
	}()
	select {
	case <-ctx.Done():
	case err = <-fehler:
		cancel()
	}
	<-schleife
	<-bau
	sctx, scancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer scancel()
	_ = betrieb.Shutdown(sctx)
	_ = werkstatt.Shutdown(sctx)
	log.Info("Werkstatt-Dienst beendet")
	return err
}

// gehaeuseWerkstatt richtet die Schlange der Druckdateien ein (P10); nil ohne
// VP_GEHAEUSE_BAU. h: der Hochlader zur API (vp-mango-3mf-pro-box), nil ohne Portal.
func gehaeuseWerkstatt(k konfig.Konfig, h gehaeuse.Hochlader, log *slog.Logger) (*gehaeuse.Werkstatt, error) {
	g := k.Gehaeuse
	var b gehaeuse.Bauer
	switch g.Bau {
	case "":
		return nil, nil
	case "befehl":
		if _, err := os.Stat(filepath.Join(g.Programm, "bauen.sh")); err != nil {
			return nil, fmt.Errorf("VP_GEHAEUSE_PROGRAMM: %w", err)
		}
		b = gehaeuse.Befehl{Programm: g.Programm}
	case "kubernetes":
		kb, err := gehaeuse.AusCluster(gehaeuse.Kube{Image: g.Image, PVC: g.PVC, Ablage: g.Ablage, PullSecret: g.PullSecret,
			Speicher: g.Speicher, Frist: g.Frist, Log: log})
		if err != nil {
			return nil, fmt.Errorf("Gehäuse-Bau im Cluster: %w", err)
		}
		b = kb
	}
	w, err := gehaeuse.Neu(g.Ablage, b, h, g.Frist, k.Takt, log)
	if err != nil {
		return nil, err
	}
	log.Info("Gehäuse-Bau bereit", "bau", g.Bau, "ablage", g.Ablage, "offen", w.Wartend())
	return w, nil
}
