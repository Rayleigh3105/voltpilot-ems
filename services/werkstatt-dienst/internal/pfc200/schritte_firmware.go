package pfc200

// ---- Firmware --------------------------------------------------------------------
//
// Der Schritt firmware bringt den PFC200 auf die WAGO-Firmware der Freigabe,
// wenn er eine andere hat - früh im Lauf, bevor etwas von VoltPilot auf das
// Gerät kommt; wie OpenWrt bei der Mango. Er tut, was WAGOupload tut (Anleitung
// „Updating Firmware for Use in CODESYS“, techdocs.wago.com), ohne WAGOupload:
// Er prüft das Update-Paket (.wup) nach seiner Steuerdatei, legt das
// RAUC-Bündel nach TargetPath und steuert das Werkzeug der Firmware
// /etc/config-tools/fwupdate (in FW22 und FW30 gleich; Quelle
// WAGO/pfc-firmware-sdk-G2, shared_public/fwupdate/scripts):
//
//	activate                   Update vorbereiten (Zustand „prepared“; ohne start
//	                           bricht das Gerät nach 30 Minuten selbst ab)
//	start --path <bündel>      das Gerät schreibt das neue System in den freien
//	                           Slot (A/B) und startet mehrmals neu
//	finish                     im Zustand „unconfirmed“ bestätigen; ohne finish
//	                           binnen 10 Minuten kehrt das Gerät selbst zur
//	                           alten Firmware zurück
//
// Was das Update behält (Hooks des Bündels, slot-rootfs-pre-install und
// slot-home-install): Netz, Firewall, SSH-Einstellungen und Host-Schlüssel
// (settings_backup), Benutzer und Passwörter (settings_backup_accounts), /home.
// Alles andere unter /etc und /root kommt neu aus der Firmware. Darum läuft der
// Schritt, bevor zugaenge und programm etwas einrichten.
//
// Die feste Adresse 192.168.1.17 gilt nur bis zum nächsten Neustart. Damit der
// Dienst das Gerät nach den Neustarts des Updates wiederfindet, stellt der
// Schritt die Brücke von X1 vorher dauerhaft auf 192.168.1.17 (die Einstellung
// übersteht das Update) und danach zurück auf DHCP mit der festen Adresse bis
// zum Neustart - der Stand, den der Handgriff „feste Adresse“ hinterlässt und
// den der Schritt netze erwartet. Bleibt ein Lauf mittendrin stehen, antwortet
// das Gerät deshalb weiter unter 192.168.1.17: mit dem neuen System
// unbestätigt, oder - nach 10 Minuten ohne finish - wieder mit dem alten. Ein
// neuer Lauf liest den Stand und macht dort weiter.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/box"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/fassungen"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/protokoll"
)

// fwupdate ist das Update-Werkzeug der Firmware.
const fwupdate = Werkzeuge + "/fwupdate"

// befehlFirmwareStand liest, was das Gerät über seine Firmware und das
// Update-Werkzeug sagt; ändert nichts.
const befehlFirmwareStand = `T=` + Werkzeuge + `
echo "firmware=$(sed -n 's/^FIRMWARE=//p' /etc/REVISIONS 2>/dev/null)"
echo "artikel=$($T/get_coupler_details order-number 2>/dev/null)"
echo "seriennummer=$($T/get_typelabel_value -n UII 2>/dev/null | sed 's/^UII=//')"
echo "laufzeit=$(cat /etc/specific/rtsversion 2>/dev/null)"
echo "docker_laeuft=$(if pidof dockerd >/dev/null 2>&1; then echo ja; else echo nein; fi)"
$T/fwupdate status -q -t 2>/dev/null | sed 's/^/fw_/'`

// fwStand ist der Stand des Update-Werkzeugs (fwupdate status -q -t).
type fwStand struct{ Status, Prozent, Fehler, Info string }

func fwStandAus(w map[string]string) fwStand {
	return fwStand{Status: w["fw_status"], Prozent: w["fw_percent"], Fehler: w["fw_errcode"], Info: w["fw_info"]}
}

func (s fwStand) String() string {
	if s.Status == "" {
		return "kein Stand lesbar"
	}
	t := s.Status
	if s.Prozent != "" && s.Prozent != "0" {
		t += ", " + s.Prozent + " %"
	}
	if s.Fehler != "" && s.Fehler != "0" {
		t += ", Fehler " + s.Fehler
	}
	if s.Info != "" {
		t += " (" + kurz(s.Info, 120) + ")"
	}
	return t
}

// ruhig: Gerade läuft kein Update (auch: ein früheres endete fertig oder mit Fehler).
func (s fwStand) ruhig() bool {
	switch s.Status {
	case "inactive", "finished", "error":
		return true
	}
	return false
}

// Laufzeiten der SPS in /etc/specific/rtsversion (config_runtime: 0 keine,
// 1 CODESYS 3, 2 CODESYS 2, 3 e!RUNTIME).
const (
	laufzeitCodesys2 = "2"
	laufzeitCodesys3 = "1"
)

// netzFest hält die Adresse 192.168.1.17 an der Brücke von X1 über Neustarts:
// dieselbe Adresse wie die feste, aber dauerhaft (Quelle static).
var netzFest = `{"` + kundenIf + `":{"source":"static","ipaddr":"` + FesteAdresse.String() + `","netmask":"255.255.255.0","bcast":"192.168.1.255"}}`

// netzWieWerk ist die Brücke von X1 wie ab Werk (DHCP) - mit der festen
// Adresse bis zum Neustart obendrauf, wie nach dem Handgriff.
var netzWieWerk = `{"` + kundenIf + `":{"source":"dhcp","ipaddr":"0.0.0.0","netmask":"0.0.0.0","bcast":"0.0.0.0"}}`

// ipBr0 liest die Adresse der Brücke von X1.
func (l *Lauf) ipBr0(ctx context.Context) (ipEintrag, error) {
	roh, err := l.lies(ctx, Werkzeuge+"/network_config --ip-config --get -f json")
	if err != nil {
		return ipEintrag{}, err
	}
	var ip map[string]ipEintrag
	if err := json.Unmarshal([]byte(roh), &ip); err != nil {
		return ipEintrag{}, fmt.Errorf("Adressen des Geräts nicht lesbar (%q)", kurz(roh, 80))
	}
	return ip[kundenIf], nil
}

func (e ipEintrag) istFestDauerhaft() bool {
	return e.Source == "static" && e.Ipaddr == FesteAdresse.String()
}

// netzDauerhaftFest stellt die Brücke von X1 dauerhaft auf 192.168.1.17.
func (l *Lauf) netzDauerhaftFest(ctx context.Context) error {
	if _, err := l.losgeloest(ctx, "firmware-netz", Werkzeuge+"/network_config --ip-config --set '"+netzFest+"'", l.k.Zeiten.Netz); err != nil {
		return err
	}
	e, err := l.ipBr0(ctx)
	if err != nil {
		return err
	}
	if !e.istFestDauerhaft() {
		return fmt.Errorf("die Brücke von X1 steht nach dem Stellen auf %s %s, erwartet static %s", orKeins(e.Source), e.Ipaddr, FesteAdresse)
	}
	return nil
}

// netzZurueck stellt die Brücke von X1 zurück auf DHCP, mit der festen
// Adresse bis zum nächsten Neustart (network_config --fix-ip, dasselbe wie
// der Handgriff). Nur wenn dort noch die dauerhafte 192.168.1.17 dieses
// Schritts steht; sonst ändert sich nichts. Gibt die Belegzeile zurück ("":
// nichts zu tun).
func (l *Lauf) netzZurueck(ctx context.Context) (string, error) {
	e, err := l.ipBr0(ctx)
	if err != nil {
		return "", err
	}
	if !e.istFestDauerhaft() {
		return "", nil
	}
	if _, err := l.losgeloest(ctx, "firmware-netz-zurueck", Werkzeuge+"/network_config --ip-config --set '"+netzWieWerk+"' && "+Werkzeuge+"/network_config --fix-ip", l.k.Zeiten.Netz); err != nil {
		return "", err
	}
	if e, err = l.ipBr0(ctx); err != nil {
		return "", err
	}
	if e.Source != "fixip" {
		return "", fmt.Errorf("die Brücke von X1 steht nach dem Zurückstellen auf %s %s, erwartet DHCP mit der festen Adresse bis zum Neustart", orKeins(e.Source), e.Ipaddr)
	}
	return "Brücke von X1 zurück auf DHCP, bis zum Neustart die feste Adresse " + FesteAdresse.String() + " (wie nach dem Handgriff)", nil
}

// firmwareAngleichen ist der Schritt firmware.
func (l *Lauf) firmwareAngleichen(ctx context.Context, k *lauf.Kontext) (protokoll.Beleg, error) {
	fw := l.freigabe.Firmware
	soll := fw.Fassung
	b := protokoll.Beleg{}.Mit("firmware_soll", soll+" ("+fw.Datei+")")
	w, err := l.werte(ctx, befehlFirmwareStand)
	if err != nil {
		return b, err
	}
	st := fwStandAus(w)
	ist := w["firmware"]
	b = b.Mit("firmware_vorher", orKeins(ist)).Mit("fwupdate_vorher", st.String())
	if st.Status == "" || st.Status == "not available" {
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt,
			Grund: "Das Update-Werkzeug des PFC200 ist nicht bereit (" + st.String() + "). Am Gerät ist nichts geändert."}
	}

	// Ein früherer Lauf wurde während des Updates unterbrochen: Das Gerät läuft
	// mit dem neuen System und wartet auf die Bestätigung. Ist es die Firmware
	// der Freigabe, bestätigt dieser Lauf sie; sonst kehrt das Gerät nach seiner
	// Frist selbst zurück.
	if st.Status == "unconfirmed" {
		if ist != soll {
			return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.NichtNachweisbar,
				Grund: "Auf dem PFC200 wartet ein Firmware-Update auf seine Bestätigung, aber mit " + orKeins(ist) + " statt " + soll + ". Der Dienst bestätigt es nicht; das Gerät kehrt nach höchstens 10 Minuten selbst zur alten Firmware zurück."}
		}
		b = b.Mit("fortsetzung", "das Update eines früheren Laufs steht unbestätigt auf "+soll+": dieser Lauf bestätigt es")
		return l.firmwareAbschliessen(ctx, b, w, ist, time.Now())
	}
	if st.Status == "prepared" || st.Status == "init" {
		// Ein früherer Lauf hat ein Update vorbereitet und nicht gestartet: am
		// alten System noch nichts geändert. Abbrechen, dann neu.
		if _, err := l.fuehre(ctx, fwupdate+" cancel", ""); err != nil {
			return b, err
		}
		if err := l.warteAuf(ctx, 3*time.Minute, func() error {
			w2, err := l.werte(ctx, befehlFirmwareStand)
			if err != nil {
				return err
			}
			if st = fwStandAus(w2); !st.ruhig() {
				return fmt.Errorf("das vorbereitete Update ist noch nicht abgebrochen (%s)", st)
			}
			return nil
		}); err != nil {
			return b, err
		}
		b = b.Mit("abgebrochen", "ein früherer Lauf hatte ein Update vorbereitet und nicht gestartet: abgebrochen ("+st.String()+")")
	}
	if !st.ruhig() {
		// Ein Update ist im Gang (ein früherer Lauf hat es gestartet). Warten,
		// bis es unbestätigt dasteht oder das Gerät es selbst beendet hat.
		b = b.Mit("im_gang", "ein Update eines früheren Laufs ist im Gang ("+st.String()+"): der Lauf wartet darauf")
		beginn := time.Now()
		w2, err := l.warteAufUpdate(ctx, soll)
		if err != nil {
			return b, err
		}
		if fwStandAus(w2).Status == "unconfirmed" {
			return l.firmwareAbschliessen(ctx, b, w2, ist, beginn)
		}
		w, st, ist = w2, fwStandAus(w2), w2["firmware"]
		b = b.Mit("fwupdate_danach", st.String()).Mit("firmware_danach", orKeins(ist))
	}

	if ist == soll {
		// Nichts aufzuspielen. Ließ ein früherer Lauf die dauerhafte Adresse
		// stehen, kommt sie zurück, sonst stünde X1 nach netze nicht auf DHCP.
		zeile, err := l.netzZurueck(ctx)
		if err != nil {
			return b, err
		}
		if zeile != "" {
			b = b.Mit("netz", zeile+"; ein früherer Lauf hatte sie für das Update gestellt")
		}
		return b.Mit("firmware", soll+" wie die Freigabe: nichts aufgespielt"), nil
	}

	// Ein eigenes, halb fertiges Gerät, das der Lauf mit dem Schlüssel eines
	// früheren Laufs fortsetzt: Seine Passwörter hat der frühere Lauf gesetzt,
	// und das Update nimmt den Schlüssel unter /root mit. Danach käme der Dienst
	// nicht mehr hinein. Darum zuerst der Werksreset.
	if l.mitSchluessel {
		return b, lauf.Handgriff{Was: Werksreset, Fall: faelle.PFCPasswort,
			Grund: "Dieser PFC200 hat die Firmware " + orKeins(ist) + ", die Freigabe nennt " + soll + ". Ein früherer Lauf dieser Werkstatt hat ihn halb eingerichtet; mit seinem Zugang übersteht der Dienst das Firmware-Update nicht. Am Gerät ist nichts geändert."}
	}
	pk, err := fassungen.PruefeFirmware(l.pfadFirmware, fw)
	if err != nil {
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt, Grund: err.Error() + ". Am Gerät ist nichts geändert."}
	}
	b = b.Mit("paket", fmt.Sprintf("%s: Fassung %s(%s), Bündel %s sha256 %s, %d Bytes, Ziel %s", fw.Datei, pk.Stand, pk.Index, pk.BuendelName, pk.BuendelSha256, pk.Groesse, pk.Ziel))
	if err := pk.Erlaubt(l.artikel, ist); err != nil {
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt,
			Grund: "Das Update-Paket " + fw.Datei + " bringt diesen PFC200 nicht von " + orKeins(ist) + " auf " + soll + ": " + err.Error() + ". Am Gerät ist nichts geändert."}
	}
	b = b.Mit("erlaubt", "laut Steuerdatei für "+fassungen.Bestellnummer(l.artikel)+" von "+ist+" in einem Schritt")
	return l.firmwareAufspielen(ctx, b, pk, ist)
}

// firmwareAufspielen spielt das Bündel auf, wartet auf das Gerät und bestätigt.
func (l *Lauf) firmwareAufspielen(ctx context.Context, b protokoll.Beleg, pk fassungen.FirmwarePaket, ist string) (protokoll.Beleg, error) {
	beginn := time.Now()
	// Platz in /tmp (dort legt auch WAGOupload das Bündel ab).
	erg, err := l.fuehre(ctx, "df -Pk /tmp | tail -n 1", "")
	if err != nil {
		return b, err
	}
	if f := strings.Fields(erg.Aus); len(f) >= 4 {
		if frei, err := strconv.ParseInt(f[3], 10, 64); err == nil && frei < pk.Groesse/1024+16*1024 {
			return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt,
				Grund: fmt.Sprintf("Auf dem PFC200 sind in /tmp nur %d kB frei, das Bündel braucht %d kB. Am Gerät ist nichts geändert.", frei, pk.Groesse/1024+16*1024)}
		}
	}

	gestartet := false
	vorbereitet := false
	festGestellt := false
	defer func() {
		if gestartet {
			return
		}
		// Vor dem Start gescheitert: Das alte System läuft unverändert. Den
		// vorbereiteten Zustand abbrechen und die Adresse zurückstellen, so
		// weit es geht; der Fall nennt den Rest.
		if vorbereitet {
			_, _ = l.fuehre(context.WithoutCancel(ctx), fwupdate+" cancel", "")
		}
		if festGestellt {
			_, _ = l.netzZurueck(context.WithoutCancel(ctx))
		}
	}()

	festGestellt = true
	if err := l.netzDauerhaftFest(ctx); err != nil {
		return b, err
	}
	b = b.Mit("netz_fuer_update", "Brücke von X1 dauerhaft auf "+FesteAdresse.String()+" (static), damit das Gerät nach den Neustarts des Updates hier antwortet")

	if _, err := l.fuehre(ctx, fwupdate+" activate", ""); err != nil {
		return b, err
	}
	vorbereitet = true
	var st fwStand
	if err := l.warteAuf(ctx, 3*time.Minute, func() error {
		w, err := l.werte(ctx, befehlFirmwareStand)
		if err != nil {
			return err
		}
		if st = fwStandAus(w); st.Status != "prepared" {
			return fmt.Errorf("das Update-Werkzeug ist nicht vorbereitet (%s)", st)
		}
		return nil
	}); err != nil {
		return b, err
	}
	b = b.Mit("fwupdate_activate", st.String())

	// Das Bündel geht direkt aus dem Update-Paket über die Verbindung, ohne es
	// beim Dienst auszupacken.
	r, err := pk.Buendel()
	if err != nil {
		return b, err
	}
	erg, err = l.v.Fuehre(ctx, "cat > "+shellWort(pk.Ziel), r)
	_ = r.Close()
	if err != nil || erg.Code != 0 {
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.Uebertragung, Grund: fmt.Sprintf("Bündel übertragen: %v %s. Das alte System läuft unverändert.", err, letzte(erg.Text(), 2))}
	}
	erg, err = l.fuehre(ctx, "sha256sum "+shellWort(pk.Ziel), "")
	if err != nil {
		return b, err
	}
	aufGeraet := strings.Fields(erg.Aus + " ")[0]
	b = b.Mit("sha256_geraet", aufGeraet)
	if aufGeraet != pk.BuendelSha256 {
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.Uebertragung,
			Grund: "Prüfsumme des Bündels auf dem PFC200 " + aufGeraet + ", erwartet " + pk.BuendelSha256 + ": nicht aufgespielt. Das alte System läuft unverändert."}
	}

	erg, err = l.v.Fuehre(ctx, fwupdate+" start --path "+shellWort(pk.Ziel), nil)
	switch {
	case errors.Is(err, box.Abgerissen):
		// Das Gerät startet schon neu.
	case err != nil:
		return b, err
	case erg.Code != 0:
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt,
			Grund: "fwupdate start endete mit " + strconv.Itoa(erg.Code) + ": " + ausgabeOderHinweis(erg.Text(), 3) + ". Das alte System läuft unverändert."}
	}
	gestartet = true
	b = b.Mit("fwupdate_start", "gestartet um "+time.Now().UTC().Format(time.RFC3339)+": das Gerät schreibt das neue System und startet mehrmals neu")
	l.v.Schliesse()
	l.v = nil

	w, err := l.warteAufUpdate(ctx, l.freigabe.Firmware.Fassung)
	if err != nil {
		return b, err
	}
	if s := fwStandAus(w); s.Status != "unconfirmed" {
		return b.Mit("fwupdate_danach", s.String()).Mit("firmware_danach", orKeins(w["firmware"])), lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt,
			Grund: "Der PFC200 hat das Update nicht angenommen (" + s.String() + ") und läuft mit " + orKeins(w["firmware"]) + "."}
	}
	return l.firmwareAbschliessen(ctx, b, w, ist, beginn)
}

func netipFest22() netip.AddrPort { return netip.AddrPortFrom(FesteAdresse, 22) }

// warteAufUpdate wartet, bis das Gerät nach den Neustarts des Updates unter
// der festen Adresse antwortet und das Werkzeug nicht mehr arbeitet: Zustand
// „unconfirmed“ (das neue System wartet auf finish) oder ruhig (das Gerät hat
// das Update selbst beendet oder zurückgenommen). Dasselbe Gerät: dieselbe MAC
// an der Brücke, derselbe Host-Schlüssel, das Werkspasswort von root.
func (l *Lauf) warteAufUpdate(ctx context.Context, soll string) (map[string]string, error) {
	ende := time.Now().Add(l.k.Zeiten.Firmware)
	letzter := "noch keine Antwort"
	for {
		w, weiter, err := l.updateStand(ctx)
		if err != nil {
			return nil, err
		}
		if !weiter {
			return w, nil
		}
		if w != nil {
			letzter = fwStandAus(w).String()
		}
		if time.Now().After(ende) {
			return nil, lauf.Handgriff{Was: FirmwareUnterbrochen, Fall: faelle.PFCFirmwareUnterbrochen,
				Grund: fmt.Sprintf("Das Firmware-Update auf %s ist nach %s nicht zu Ende (zuletzt: %s).", soll, l.k.Zeiten.Firmware, letzter)}
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(l.k.Zeiten.Takt):
		}
	}
}

// updateStand fragt einmal nach: weiter=true, solange das Gerät nicht
// antwortet oder das Werkzeug noch arbeitet.
func (l *Lauf) updateStand(ctx context.Context) (map[string]string, bool, error) {
	s, err := l.k.Werkbank.Status(ctx)
	if err != nil {
		return nil, true, nil // die Brücke war kurz weg: weiter warten
	}
	adresse, mac, err := Einzeln(s)
	if err != nil {
		var h lauf.Handgriff
		if errors.As(err, &h) {
			return nil, false, err
		}
		return nil, true, nil // das Gerät startet gerade neu
	}
	if adresse != FesteAdresse {
		return nil, true, nil
	}
	if mac != l.mac {
		return nil, false, lauf.Handgriff{Was: ZurSeite, Fall: faelle.NichtNachweisbar,
			Grund: "Nach dem Firmware-Update antwortet unter " + FesteAdresse.String() + " ein Gerät mit der MAC " + mac + " statt " + l.mac + "."}
	}
	if l.v == nil {
		v, err := l.verbinde(ctx, netipFest22(), l.anmeldung(), l.k.Zeiten.Verbinden)
		var ab box.Abgewiesen
		switch {
		case errors.As(err, &ab):
			return nil, false, lauf.Handgriff{Was: ZurSeite, Fall: faelle.NichtNachweisbar,
				Grund: "Nach dem Firmware-Update nimmt der PFC200 das Werkspasswort von root nicht mehr an."}
		case err != nil && strings.Contains(err.Error(), "Host-Schlüssel der Box ist"):
			return nil, false, lauf.Handgriff{Was: ZurSeite, Fall: faelle.NichtNachweisbar,
				Grund: "Nach dem Firmware-Update hat der PFC200 einen anderen Host-Schlüssel: " + err.Error()}
		case err != nil:
			return nil, true, nil // SSH kommt etwas nach dem Netz
		}
		l.v, l.ziel = v, netipFest22()
	}
	w, err := l.werte(ctx, befehlFirmwareStand)
	if err != nil {
		l.v.Schliesse()
		l.v = nil
		return nil, true, nil
	}
	s2 := fwStandAus(w)
	if s2.Status == "unconfirmed" || s2.ruhig() {
		return w, false, nil
	}
	return w, true, nil
}

// firmwareAbschliessen prüft, dass es dasselbe Gerät mit der Firmware der
// Freigabe ist, bestätigt das Update und stellt Laufzeit und Netz so, wie der
// Lauf sie danach erwartet.
func (l *Lauf) firmwareAbschliessen(ctx context.Context, b protokoll.Beleg, w map[string]string, vorher string, beginn time.Time) (protokoll.Beleg, error) {
	soll := l.freigabe.Firmware.Fassung
	switch {
	case w["artikel"] != Artikel:
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.NichtNachweisbar, Grund: "Nach dem Firmware-Update meldet das Gerät die Bestellnummer " + orKeins(w["artikel"]) + " statt " + Artikel + "."}
	case l.seriennummer != "" && w["seriennummer"] != l.seriennummer:
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.NichtNachweisbar, Grund: "Nach dem Firmware-Update meldet das Gerät die Seriennummer " + orKeins(w["seriennummer"]) + " statt " + l.seriennummer + "."}
	case w["firmware"] != soll:
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCFirmwareAbgelehnt,
			Grund: "Nach dem Update meldet der PFC200 die Firmware " + orKeins(w["firmware"]) + " statt " + soll + ". Der Dienst bestätigt sie nicht; das Gerät kehrt nach höchstens 10 Minuten selbst zur alten Firmware zurück."}
	}
	b = b.Mit("wiedererkannt", "dieselbe MAC "+l.mac+", Seriennummer "+orKeins(w["seriennummer"])+", Host-Schlüssel "+l.host+", Werkspasswort von root")
	if _, err := l.fuehre(ctx, fwupdate+" finish", ""); err != nil {
		return b, err
	}
	var st fwStand
	if err := l.warteAuf(ctx, 5*time.Minute, func() error {
		w2, err := l.werte(ctx, befehlFirmwareStand)
		if err != nil {
			return err
		}
		if st = fwStandAus(w2); st.Status != "finished" {
			return fmt.Errorf("das Update ist noch nicht abgeschlossen (%s)", st)
		}
		w = w2
		return nil
	}); err != nil {
		return b, err
	}
	b = b.Mit("fwupdate_finish", st.String())
	l.firmware = soll

	// Die Auswahl der SPS-Laufzeit übernimmt das Update vom alten System. Ab
	// Werk steht FW22 auf CODESYS 2, das es auf 04.xx nicht gibt: Dort startete
	// dann gar keine Laufzeit. Der Stand ab Werk von 04.xx ist CODESYS 3.
	switch lz := w["laufzeit"]; lz {
	case laufzeitCodesys2:
		if _, err := l.fuehre(ctx, Werkzeuge+"/config_runtime runtime-version="+laufzeitCodesys3, ""); err != nil {
			return b, err
		}
		b = b.Mit("laufzeit", "CODESYS 2 (vom alten System übernommen, auf "+soll+" nicht vorhanden) -> CODESYS 3, wie "+soll+" ab Werk")
	default:
		b = b.Mit("laufzeit", "Auswahl "+orKeins(lz)+" übernommen (1 CODESYS 3, 3 e!RUNTIME; beide starten auf "+soll+")")
	}
	if w["docker_laeuft"] == "ja" {
		return b, lauf.Handgriff{Was: DockerAus, Fall: faelle.PFCDockerAn, Grund: "Nach dem Firmware-Update läuft Docker wieder."}
	}

	zeile, err := l.netzZurueck(ctx)
	if err != nil {
		return b, err
	}
	if zeile != "" {
		b = b.Mit("netz", zeile)
	}
	return b.Mit("firmware", fmt.Sprintf("%s -> %s, bestätigt, in %s", orKeins(vorher), soll, time.Since(beginn).Round(time.Second))), nil
}
