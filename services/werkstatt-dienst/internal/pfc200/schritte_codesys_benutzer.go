package pfc200

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/protokoll"
)

// ---- CODESYS-Benutzer ------------------------------------------------------------------
//
// Bindet die Benutzerverwaltung der CODESYS-V3.5-Laufzeit an die
// Linux-Anmeldung (PAM) an: Danach meldet sich admin bei CODESYS mit genau
// dem Linux-Passwort an, das der Schritt zugaenge gesetzt hat (dem
// Bitwarden-Passwort der Werkstatt) - nicht mit einem eigenen,
// CODESYS-internen Passwort. Entscheid des Captains vom 09.12.2026
// ("Soll die Werkstatt CODESYS so einrichten, dass admin mit dem
// Bitwarden-Passwort auch in CODESYS gilt?": ja).
//
// Vorgeschichte: Auf diesem Gerät (FW30 04.08.09) ist die PAM-Anbindung
// optional und von Hand einzurichten - texte.go behauptete vorher
// fälschlich, das Passwort von admin gelte "für CODESYS" schon ohne diesen
// Schritt; am Test-Gerät edge-qdtaj8c antwortete CODESYS am 06.12.2026 mit
// "ungueltige Benutzerauthentifizierung". Erst ab Firmware 04.08.14 ist die
// Anbindung ab Werk an.
//
// Belegt:
//   - WAGO-Release-Notes "WAGO-I/O-SYSTEM Controller PFC200, 2. Generation -
//     750-8X1X", Abschnitt "1 Firmware Release 04.08.09 (30) – CODESYS 3",
//     1.3 Runtime System: "[NEW] CODESYS PAM connection can be setup in
//     "etc/codesys3.d/RtsCore.cfg"" (dort auch der Dateipfad); dieselbe
//     Firmware brachte "Runtime update to CODESYS 3.5.21.2 Hotfix 1".
//   - CODESYS-Dokumentation "Connecting CODESYS PLC User Management to Linux
//     User Management via PAM" (content.helpme-codesys.com): ab Laufzeit
//     4.15.0.0 der Linux-SL-Produkte; Einrichtung über eine Linux-Gruppe
//     "codesyscontroladmin" (Mitglied werden die Benutzer, die sich über PAM
//     anmelden dürfen) und den Abschnitt
//
//     [CmpUserMgr]
//     UserDBBackend=0x0000007A
//     UserDBConfigBackend=0
//     UserGroupsDBBackend=0x0000007A
//     UserGroupsDBConfigBackend=0
//
//     in der cfg-Datei der Laufzeit, danach ein Neustart der Laufzeit. Das
//     Backend ist nur lesend (CODESYS schreibt nie in die Linux-Benutzer-
//     oder Gruppenverwaltung); angemeldet wird mit dem Linux-Benutzernamen
//     und seinem Linux-Passwort.
//
// Nicht WAGO-belegt, aber plausibel: dass "groupadd" und "usermod -aG" auf
// diesem Gerät die volle shadow-utils-Fassung sind (nicht die schmale
// BusyBox-Variante) - der Schritt zugaenge verlässt sich schon auf
// "usermod -p" mit vollen Shadow-Feldern aus demselben Werkzeugpaket
// (PTXCONF_SHADOW_USERMOD, siehe dort), und das Firmware-Paket führt "pam"
// in seiner Paketliste.
//
// Wie der Rest dieses Pakets ab dem Schritt zugaenge nicht an einem echten
// Gerät gelaufen (README: „nicht an einem echten Gerät gelaufen“); dieser
// Schritt setzt nie ein Passwort und liest nie eines - nur Benutzername und
// Gruppenname gehen über die Verbindung.

// codesysPamGruppe ist die Linux-Gruppe, über die CODESYS die
// PAM-Anmeldung zulässt (siehe Paketkommentar oben).
const codesysPamGruppe = "codesyscontroladmin"

// codesysRtsCoreCfg ist die Einstellungsdatei der CODESYS-Laufzeit, belegt
// in den WAGO-Release-Notes (siehe oben).
const codesysRtsCoreCfg = "/etc/codesys3.d/RtsCore.cfg"

// codesysPamAbschnitt ist der Abschnitt der PAM-Anbindung, wortgleich aus der
// CODESYS-Dokumentation (siehe Paketkommentar oben).
const codesysPamAbschnitt = `[CmpUserMgr]
UserDBBackend=0x0000007A
UserDBConfigBackend=0
UserGroupsDBBackend=0x0000007A
UserGroupsDBConfigBackend=0`

// codesysPamMindestFirmware ist die kleinste WAGO-Firmware mit der
// PAM-Anbindung (siehe Paketkommentar oben): 04.08.09. Älter als das: keine
// PAM-Anbindung möglich, Fall PFCCodesysPamAlt statt eines Versuchs ins
// Ungewisse.
var codesysPamMindestFirmware = [3]int{4, 8, 9}

// firmwareTripel liest Haupt-, Neben- und Patch-Version vor der Klammer
// ("04.08.09(30)" -> [4, 8, 9]); zu wenige oder unlesbare Zahlen: nicht ok.
func firmwareTripel(firmware string) ([3]int, bool) {
	teil, _, _ := strings.Cut(strings.TrimSpace(firmware), "(")
	stuecke := strings.Split(teil, ".")
	if len(stuecke) < 3 {
		return [3]int{}, false
	}
	var t [3]int
	for i := 0; i < 3; i++ {
		n, err := strconv.Atoi(strings.TrimSpace(stuecke[i]))
		if err != nil {
			return [3]int{}, false
		}
		t[i] = n
	}
	return t, true
}

// firmwareMindestens sagt, ob firmware mindestens mindest ist (Haupt- vor
// Neben- vor Patch-Version); eine unlesbare Firmware gilt als zu alt.
func firmwareMindestens(firmware string, mindest [3]int) bool {
	t, ok := firmwareTripel(firmware)
	if !ok {
		return false
	}
	for i := 0; i < 3; i++ {
		if t[i] != mindest[i] {
			return t[i] > mindest[i]
		}
	}
	return true
}

// befehlCodesysBenutzerPruefen liest, ohne etwas zu ändern: ist admin
// Mitglied der PAM-Gruppe, steht der Abschnitt [CmpUserMgr] genau einmal in
// der cfg-Datei, und stehen seine beiden Backend-Zeilen darin?
const befehlCodesysBenutzerPruefen = `echo "gruppe=$(groups admin 2>/dev/null)"
echo "abschnitte=$(grep -c '^\[CmpUserMgr\]' '` + codesysRtsCoreCfg + `' 2>/dev/null || echo 0)"
if grep -qF 'UserDBBackend=0x0000007A' '` + codesysRtsCoreCfg + `' 2>/dev/null && grep -qF 'UserGroupsDBBackend=0x0000007A' '` + codesysRtsCoreCfg + `' 2>/dev/null; then
  echo "abschnitt_inhalt=passt"
else
  echo "abschnitt_inhalt=fehlt"
fi`

func (l *Lauf) codesysBenutzerAnbinden(ctx context.Context, _ *lauf.Kontext) (protokoll.Beleg, error) {
	b := protokoll.Beleg{}.Mit("firmware", orKeins(l.firmware))

	// Übergehen statt Handgriff: Die Linie vor 04.xx (e!COCKPIT/CODESYS 2, wie
	// grundprogramm sie behandelt) hat gar keine CODESYS-V3.5-Laufzeit und
	// damit auch keine CmpUserMgr-Benutzerverwaltung zum Anbinden - anders als
	// eine 04.xx-Firmware, die die Laufzeit hat, aber zu alt für die
	// PAM-Anbindung ist (dort ist ein Handgriff richtig, siehe unten).
	if haupt, ok := firmwareHauptlinie(l.firmware); !ok || haupt < CodesysMindestlinie {
		text := fmt.Sprintf("Firmware %s (Hauptlinie vor %02d.xx): keine CODESYS-V3.5-Laufzeit, also keine PAM-Anbindung möglich - übersprungen", orKeins(l.firmware), CodesysMindestlinie)
		l.belege["codesys_benutzer"] = "Schritt codesys_benutzer: " + text + ". Am Gerät ist nichts geändert."
		return b.Mit("codesys_benutzer", text), nil
	}

	if !firmwareMindestens(l.firmware, codesysPamMindestFirmware) {
		return b, lauf.Handgriff{Was: ZurSeite, Fall: faelle.PFCCodesysPamAlt,
			Grund: fmt.Sprintf("Firmware %s: Die CODESYS-PAM-Anbindung (admin meldet sich bei CODESYS mit dem Linux-Passwort an) gibt es erst ab Firmware 04.08.09. Am Gerät ist nichts geändert.",
				orKeins(l.firmware))}
	}

	// 1. Die Gruppe, über die CODESYS per PAM anmeldet; admin als Mitglied.
	// Beides idempotent: ein zweiter Lauf (nach einem Abbruch) legt die
	// Gruppe nicht doppelt an und nimmt admin nicht zweimal auf.
	if _, err := l.fuehre(ctx, "groupadd "+codesysPamGruppe+" 2>/dev/null; usermod -aG "+codesysPamGruppe+" admin", ""); err != nil {
		return b, fmt.Errorf("Gruppe %s und Mitgliedschaft von admin: %w", codesysPamGruppe, err)
	}

	// 2. Der Abschnitt [CmpUserMgr] in der cfg-Datei der Laufzeit: andere
	// Abschnitte (etwa [SysFile]) bleiben stehen, ein vorhandener
	// [CmpUserMgr]-Abschnitt (von einem früheren, nicht fertigen Lauf) wird
	// ersetzt statt verdoppelt.
	skript := `set -e
D=$(dirname '` + codesysRtsCoreCfg + `')
F='` + codesysRtsCoreCfg + `'
mkdir -p "$D"
[ -f "$F" ] || : > "$F"
awk 'BEGIN{skip=0} /^\[CmpUserMgr\]/{skip=1;next} skip && /^\[/{skip=0} skip{next} {print}' "$F" > "$F.neu"
{
  cat "$F.neu"
  printf '%s\n' ` + shellWort(codesysPamAbschnitt) + `
} > "$F.neu2"
mv "$F.neu2" "$F"
rm -f "$F.neu"
sync`
	if _, err := l.fuehre(ctx, skript, ""); err != nil {
		return b, fmt.Errorf("Abschnitt [CmpUserMgr] in %s: %w", codesysRtsCoreCfg, err)
	}

	// 3. Ohne Neustart der Laufzeit liest sie die geänderte cfg-Datei nicht.
	if err := l.codesysNeustart(ctx); err != nil {
		return b, fmt.Errorf("CODESYS-Laufzeit für die PAM-Anbindung neu starten: %w", err)
	}

	// 4. Belege: Mitgliedschaft und Abschnitt stehen, genau einmal, mit dem
	// richtigen Inhalt; kein Passwort wird dabei gelesen oder gesetzt.
	w, err := l.werte(ctx, befehlCodesysBenutzerPruefen)
	if err != nil {
		return b, err
	}
	b = b.Mit("gruppe_admin", orKeins(w["gruppe"])).Mit("abschnitte_cmpusermgr", orKeins(w["abschnitte"]))
	if !strings.Contains(w["gruppe"], codesysPamGruppe) {
		return b, fmt.Errorf("admin ist laut Gerät nicht Mitglied der Gruppe %s (%q)", codesysPamGruppe, orKeins(w["gruppe"]))
	}
	if w["abschnitte"] != "1" {
		return b, fmt.Errorf("%s nennt %s statt genau einen Abschnitt [CmpUserMgr]", codesysRtsCoreCfg, orKeins(w["abschnitte"]))
	}
	if w["abschnitt_inhalt"] != "passt" {
		return b, fmt.Errorf("der Abschnitt [CmpUserMgr] in %s hat nicht den erwarteten Inhalt", codesysRtsCoreCfg)
	}
	l.belege["codesys_benutzer"] = "Schritt codesys_benutzer: admin Mitglied der Linux-Gruppe " + codesysPamGruppe +
		", Abschnitt [CmpUserMgr] in " + codesysRtsCoreCfg + " gesetzt (PAM-Backend), CODESYS-Laufzeit neu gestartet; " +
		"CODESYS meldet admin jetzt mit seinem Linux-Passwort an (kein eigenes CODESYS-Passwort, keines gelesen oder gesetzt)"
	return b.Mit("laeuft", "CODESYS läuft"), nil
}
