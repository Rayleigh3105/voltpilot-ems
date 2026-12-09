package pfc200

// Die Texte, die ein Mensch an der Werkbank oder im Portal liest, stehen hier
// an einer Stelle. Der PFC200 heißt als Box „Edge Industrie“ (die Mango: Edge
// Light); das Gerät selbst heißt weiter PFC200.

// Name ist der Name der Box-Software auf dem PFC200.
const Name = "Edge Industrie"

// Titel der Schritte.
const (
	titelErkennen          = "PFC200 erkennen"
	titelErkennenHalb      = "Halb eingerichteten PFC200 erkennen"
	titelDocker            = "Docker ausschalten"
	titelFassungen         = "Fassungen der Freigabe bereitlegen"
	titelFirmware          = "Firmware auf den Stand der Freigabe bringen"
	titelInternet          = "Internet über die Brücke (befristet) und Uhr stellen"
	titelZugaenge          = "Zugänge: drei Passwörter, Anmeldung mit ihnen oder mit Schlüssel"
	titelCodesysBenutzer   = "CODESYS-Anmeldung mit dem Linux-Passwort von admin verbinden (PAM)"
	titelNotfall           = "Notfall-Schlüssel"
	titelGrundprogramm     = "Grundprogramm einspielen"
	titelProgramm          = Name + " einspielen"
	titelDirektvermarktung = "Direktvermarktung-bereit prüfen"
	titelTunnelSchluessel  = "Tunnel-Schlüssel erzeugen"
	titelEinloesen         = "Einmal-Code einlösen"
	titelTunnelAdresse     = "Tunnel-Adresse aus dem Portal"
	titelTunnel            = "Tunnel einrichten"
	titelNetze             = "Netze trennen und Firewall einschalten"
	titelNeustart          = "Neustart-Probe"
	titelProbe             = "Probe im Fenster"
	titelInternetWeg       = "Werkstatt-Internet und Lauf-Schlüssel entfernen"
	titelUebergabe         = "Belege für die Abnahme"
)

// Handgriffe, wie sie im Lauf stehen (lauf.handgriff). Die Lösung in
// Alltagsworten steht in internal/faelle. Exportiert, weil der Vektor der
// Ansicht (internal/dienst, Zustände eines Laufs am PFC200) dieselben Sätze
// zeigt wie der echte Lauf.
const (
	ZurSeite = "PFC200 abziehen und zur Seite legen; den Grund im Portal oder beim Betreiber melden."
	// Werksreset ist der eine Handgriff für einen PFC200, in den der Dienst
	// nicht hineinkommt, den er aber zurücksetzen lassen darf: ein Gerät, das
	// diese Werkstatt begonnen und nicht fertig gemacht hat. Danach ist das
	// Gerät wie ab Werk und wartet wieder auf eine Adresse.
	Werksreset = "Werksreset: Den Reset-Taster (RST) gedrückt halten, dabei den Betriebsartenschalter auf RESET drücken und beides halten, bis die Leuchte SYS abwechselnd rot und grün blinkt; dann RST loslassen. " +
		"Jetzt den Betriebsartenschalter zurück auf RUN stellen und warten, bis SYS stetig grün leuchtet (der PFC200 startet neu, ein bis zwei Minuten); er ist danach wie ab Werk. " +
		"Blinkt SYS weiter rot und grün, steht der Schalter noch auf RESET - dann auf RUN stellen. Danach die feste Adresse geben: " + FesteAdresseHandgriff
	// FesteAdresseHandgriff gibt dem PFC200 vorübergehend die Adresse 192.168.1.17.
	FesteAdresseHandgriff = "Betriebsartenschalter auf STOP, Reset-Taster (RST) länger als 8 Sekunden halten, bis die Leuchte SYS orange blinkt, dann den Schalter wieder auf RUN."
	SchalterAufRun        = "Den Betriebsartenschalter des PFC200 auf RUN stellen. Der Dienst macht von selbst weiter."
	KabelInX2             = "Das orange Kabel WERKSTATT in die Buchse X2 des PFC200 stecken, die Buchse X1 bleibt leer. Der Dienst macht von selbst weiter."
	// FirmwareUnterbrochen ist der Handgriff, wenn ein Firmware-Update nicht
	// in seiner Frist zu Ende kam (Fall PFCFirmwareUnterbrochen): Das Gerät
	// macht es selbst fertig oder kehrt selbst zur alten Firmware zurück und
	// antwortet danach wieder unter der festen Adresse.
	FirmwareUnterbrochen = "Strom und Kabel am PFC200 stecken lassen und warten, bis die Leuchte SYS stetig grün leuchtet (bis zu 15 Minuten): Er macht das Firmware-Update selbst fertig oder kehrt von selbst zur alten Firmware zurück. Dann „Nochmal versuchen“ drücken."
	// DockerAus ist der Handgriff, wenn der Dienst Docker nicht selbst
	// ausschalten konnte (Schritt docker, Fall PFCDockerAn): der Fallback von Hand.
	DockerAus = "In der Web-Oberfläche des PFC200 (WBM) unter „Docker“ den Dienst ausschalten. Dann das orange Kabel kurz abziehen."
)

// Sätze an der Abnahme und auf der Abschlussseite.
const (
	// HinweisZugaenge sagt, wo die Passwörter stehen und wie der Betreiber an
	// das von admin kommt (er braucht es für CODESYS und die Web-Oberfläche).
	// Für CODESYS gilt das erst seit dem Schritt codesys_benutzer (PAM-Anbindung
	// an den Linux-Benutzer admin; vorher hatte CODESYS eine eigene,
	// unabhängige Benutzerverwaltung - Entscheid des Captains vom 09.12.2026).
	HinweisZugaenge = "Die Passwörter von root, admin und user stehen nur verschlüsselt an der Abnahme, für den age-Schlüssel „Box-Passwörter“. " +
		"Für CODESYS (über die PAM-Anbindung an den Linux-Benutzer) und die Web-Oberfläche des PFC200 (beide Benutzer admin) entschlüsselst du sie selbst: age -d -i <Schlüssel Box-Passwörter>. Entschlüsselt steht je Zugang eine Zeile da."
	// HinweisCodesys sagt, wo CODESYS nach dem Lauf anliegt.
	HinweisCodesys = "CODESYS, die Web-Oberfläche, SSH sowie FTP und FTPS (etwa für WAGOupload) erreichen den PFC200 an beiden Buchsen: an X1 im Kundennetz (auch per VPN dorthin) und an X2 im Anlagennetz. " +
		"SSH und FTP nehmen die drei Passwörter. Über die Fernwartung im offenen Fenster: CODESYS unter <Box-Adresse>:11740, die Web-Oberfläche unter https://<Box-Adresse>."
	// HinweisVersand ist der Satz zum Versand (Entscheid 5c), wie bei der Mango.
	HinweisVersand = "Nicht versenden: erst nach dem Laborbeweis und dem ersten Update über das Portal (Entscheid 5c, U-6)"
)

// HinweisTunnel sagt, was der Betreiber ohne API für die Tunnel-Adresse tut.
func HinweisTunnel(ref, pub string) string {
	return "Im Portal unter Geräte › Fernwartung „Tunnel-Schlüssel hinterlegen“: Referenz " + ref + ", Schlüssel " + pub +
		". Dann die zugeteilte Adresse eintragen: kubectl -n werkstatt-prod exec deploy/werkstatt-dienst -- vp-werkstatt-dienst eingabe tunnel_adresse <adresse>"
}

// HinweisProbe sagt, was der Betreiber ohne API für die Probe im Fenster tut.
func HinweisProbe(ref, host string) string {
	return "Im Portal unter Geräte › Werkstatt bei " + ref + ": Fenster „Werkstatt-Probe“ öffnen, dich durch den Tunnel anmelden, den Host-Schlüssel lesen (hier im Netz gelesen: " + host +
		"), das Fenster schließen und den abgewiesenen Versuch machen. Dann: kubectl -n werkstatt-prod exec deploy/werkstatt-dienst -- vp-werkstatt-dienst eingabe probe erledigt"
}
