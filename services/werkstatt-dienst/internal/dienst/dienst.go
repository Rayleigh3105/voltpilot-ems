// Package dienst ist die Schleife des Werkstatt-Dienstes: Im Takt hält er
// die Werkbank-Brücke bereit (einrichten, pflegen, Status lesen), liest die
// Freigabe und stellt beides für Anzeige und Metriken bereit.
//
// Steckt am Werkstatt-Anschluss genau eine Mango ab Werk (192.168.8.1) oder
// mit frischem OpenWrt (192.168.1.1) und läuft eine Freigabe, beginnt ihr
// Lauf (internal/mango), sobald sie fertig gestartet ist. Eine Box, deren
// Lauf zu Ende ist (fertig oder angehalten), fasst der Dienst nicht noch
// einmal an, bis ihre MAC einen Takt lang weg war. Eine Box unter dem
// LAN-Netz ist eingerichtet und wird nie angefasst; nur wenn ein unfertiger
// Lauf dieser Werkstatt ihre MAC kennt, prüft ein Lauf ohne Anmeldung, ob sie
// zurückgesetzt werden darf (mango.HalbImLan).
package dienst

import (
	"context"
	"errors"
	"log/slog"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/box"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/faelle"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/fernlauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/freigabe"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/gehaeuse"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/geheim"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/lauf"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/mango"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/metriken"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/pfc200"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/portal"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/protokoll"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/werkbank"
)

// EinrichtenPause: Nach einem gescheiterten Einrichten oder Pflegen versucht
// der Dienst es erst nach dieser Zeit wieder (Status liest er weiter im Takt).
const EinrichtenPause = 10 * time.Minute

// AnsichtSchema ist das Schema der Ansicht, wie sie an die Portal-API geht
// (docs/contracts/werkstatt-ansicht-v1.md).
const AnsichtSchema = "vp-werkstatt-ansicht.v1"

// Ansicht ist der Stand für Anzeige, Metriken und die Werkstatt-Bildschirme
// im Portal.
type Ansicht struct {
	Schema   string          `json:"schema"`
	Zeit     time.Time       `json:"zeit"`
	Werkbank WerkbankAnsicht `json:"werkbank"`
	Freigabe FreigabeAnsicht `json:"freigabe"`
	// FreigabePFC200 ist die Freigabe für den WAGO PFC200 (additiv); fehlt,
	// solange der Dienst keine PFC200 einrichtet. Freigabe bleibt die der Mango.
	FreigabePFC200 *FreigabeAnsicht `json:"freigabe_pfc200,omitempty"`
	// AnschlussGeraet nennt das Gerät am Werkstatt-Anschluss, sobald der
	// Dienst es an seiner Adresse erkennt (additiv): mango oder pfc200.
	AnschlussGeraet string `json:"anschluss_geraet,omitempty"`
	// Anschluss sagt in Alltagsworten, was am Werkstatt-Anschluss steckt.
	Anschluss string `json:"anschluss,omitempty"`
	// AnschlussFall ist der Code dazu (internal/faelle), solange kein Lauf
	// arbeitet; AnschlussLoesung, was zu tun ist.
	AnschlussFall    string          `json:"anschluss_fall,omitempty"`
	AnschlussLoesung *faelle.Loesung `json:"anschluss_loesung,omitempty"`
	Lauf             *lauf.Stand     `json:"lauf,omitempty"`
	// Gehaeuse: Box-Druckdateien, die im Portal noch nicht liegen (additiv,
	// Schritt 19/P10) - für die Box-Seite im Portal: „Druckdatei wird
	// erstellt …“ oder, bei fehler, ein ruhiger Satz mit „Erneut erstellen“.
	// Fehlt ohne Gehäuse-Bau; leer, solange jede offene Box fertig ist.
	Gehaeuse []GehaeuseAnsicht `json:"gehaeuse,omitempty"`
	// Fernlauf (additiv, Konzept vp-update-vor-zuordnung S1): ob der Dienst
	// Fernläufe durch den Wartungstunnel kann (bereit, sonst grund) und der
	// laufende. Fehlt ohne API; die Portal-API bietet den Knopf nur mit bereit.
	Fernlauf *fernlauf.Ansicht `json:"fernlauf,omitempty"`
}

// GehaeuseAnsicht ist ein offener Gehäuse-Auftrag (noch nicht als Druckdatei
// im Portal): referenz, zustand (wartet, baut, fertig, fehler) und grund nur
// bei fehler.
type GehaeuseAnsicht struct {
	Referenz string    `json:"referenz"`
	Zustand  string    `json:"zustand"`
	Grund    string    `json:"grund,omitempty"`
	Bestellt time.Time `json:"bestellt"`
}

func gehaeuseAnsicht(offen []gehaeuse.Auftrag) []GehaeuseAnsicht {
	if len(offen) == 0 {
		return nil
	}
	out := make([]GehaeuseAnsicht, 0, len(offen))
	for _, a := range offen {
		out = append(out, GehaeuseAnsicht{Referenz: a.Referenz, Zustand: string(a.Zustand), Grund: a.Grund, Bestellt: a.Bestellt})
	}
	return out
}

// WerkbankAnsicht ist der Stand der Brücke.
type WerkbankAnsicht struct {
	Adresse        string           `json:"adresse"`
	Bereit         bool             `json:"bereit"`
	Grund          string           `json:"grund,omitempty"`
	Fassung        string           `json:"fassung_soll"`
	HostSchluessel string           `json:"host_schluessel,omitempty"`
	Status         *werkbank.Status `json:"status,omitempty"`
	StatusZeit     time.Time        `json:"status_zeit,omitzero"`
	Einrichten     *Einrichten      `json:"einrichten,omitempty"`
}

// Einrichten ist das letzte Einrichten oder Pflegen der Brücke.
type Einrichten struct {
	Zeit    time.Time `json:"zeit"`
	Weg     string    `json:"weg"`
	Fassung string    `json:"fassung,omitempty"`
	Fehler  string    `json:"fehler,omitempty"`
	Ausgabe string    `json:"ausgabe,omitempty"`
}

// FreigabeAnsicht ist der Stand der Freigabe.
type FreigabeAnsicht struct {
	Laufend  bool               `json:"laufend"`
	Grund    string             `json:"grund,omitempty"`
	Freigabe *freigabe.Freigabe `json:"freigabe,omitempty"`
	Boxen    int                `json:"boxen"`
}

// Dienst ist der Werkstatt-Dienst.
type Dienst struct {
	Log       *slog.Logger
	Werkbank  *werkbank.Client
	Adresse   string
	Freigaben freigabe.Quelle
	Ablage    *protokoll.Ablage
	Laeufer   *lauf.Laeufer
	Takt      time.Duration
	Jetzt     func() time.Time
	// Mango: Konfiguration der Läufe an der Box; nil heißt: keine Läufe
	// (nur Brücke und Freigabe).
	Mango *mango.Konfig
	// PFC200: Konfiguration der Läufe am WAGO PFC200 (Edge Industrie) und
	// die Quelle seiner Freigabe; nil heißt: Der Dienst richtet keine PFC200
	// ein und sieht unter ihrer Adresse nicht nach.
	PFC200          *pfc200.Konfig
	FreigabenPFC200 freigabe.Quelle
	// Melder meldet die Ansicht jeden Takt an die Portal-API (V1, die
	// Werkstatt-Bildschirme); nil heißt: nur die eigene Anzeige.
	Melder       Melder
	melderFehler string
	// Fernlauf fährt Aufträge „aufspielen“ durch den Wartungstunnel (nur mit
	// API); nil: keine Fernläufe.
	Fernlauf *fernlauf.Dienst

	ctx           context.Context
	aktiv         *aktiverLauf
	letzter       *lauf.Lauf
	letzterMAC    string          // die MAC der Box des letzten Laufs (für „Nochmal versuchen“)
	letzterZugang *zugang         // Zugang des letzten, nicht fertigen PFC200-Laufs (Punkt 2); nil sonst
	gesperrt      map[string]bool // MACs, deren Lauf zu Ende ist, bis sie abgezogen waren
	kandidat      *kandidat       // die Box im letzten Takt, solange ihr Lauf noch nicht begann
	unterspannung bool            // die Brücke meldet Unterspannung (Takt)

	mu                           sync.Mutex
	ansicht                      Ansicht
	pauseBis                     time.Time
	laeuft                       atomic.Bool
	beendet                      atomic.Bool
	letzterGrund, letzteFreigabe string
	letzteFreigabePFC            string

	mBereit, mAlter, mKabel, mGeraete, mFreigabe, mWartet metriken.Messwert
	mEinrichten                                           metriken.Zaehler
}

type aktiverLauf struct {
	l *lauf.Lauf
	m geraeteLauf
}

// geraeteLauf ist der Lauf an einem Gerät (mango.Lauf, pfc200.Lauf).
type geraeteLauf interface {
	MAC() string
	Schliesse()
	// FortsetzZugang gibt den Lauf-Schlüssel zurück, mit dem ein nächster Lauf
	// dasselbe, noch nicht fertige Gerät ohne Werksreset fortsetzt (PFC200,
	// Punkt 2) - nur solange der Schlüssel auf dem Gerät liegt. ok=false sonst.
	FortsetzZugang() (schluessel ssh.Signer, host string, ok bool)
}

// zugang ist der mitnehmbare Zugang eines angehaltenen Laufs für den nächsten
// Lauf desselben Geräts (Punkt 2): der Lauf-Schlüssel, der Host-Schlüssel des
// Geräts und die Kennung des Laufs, der ihn setzte. Lebt nur im Speicher.
type zugang struct {
	schluessel ssh.Signer
	host       string
	lauf       string
}

// Neu legt den Dienst an und meldet seine Metriken an.
func Neu(d *Dienst, reg *metriken.Register) *Dienst {
	if d.Jetzt == nil {
		d.Jetzt = time.Now
	}
	d.mBereit = reg.Messwert("vp_werkstatt_werkbank_bereit", "1, wenn die Werkbank-Brücke eingerichtet ist und ihr Status passt.")
	d.mAlter = reg.Messwert("vp_werkstatt_werkbank_status_alter_seconds", "Sekunden seit dem letzten gelesenen Status der Brücke. Fehlt, solange keiner gelesen wurde.")
	d.mKabel = reg.Messwert("vp_werkstatt_werkbank_kabel", "1, wenn am Werkstatt-Anschluss ein Kabel steckt. Fehlt ohne Status.")
	d.mGeraete = reg.Messwert("vp_werkstatt_werkbank_geraete", "Geräte (MACs), die an den Box-Adressen des Werkstatt-Anschlusses antworten. Fehlt ohne Status.")
	d.mFreigabe = reg.Messwert("vp_werkstatt_freigabe_laufend", "1, solange eine Freigabe läuft.")
	d.mEinrichten = reg.Zaehler("vp_werkstatt_werkbank_einrichten_total", "Einrichten und Pflegen der Brücke nach Ergebnis.", "ergebnis")
	d.mEinrichten.Null("ok")
	d.mEinrichten.Null("fehler")
	d.mWartet = reg.Messwert("vp_werkstatt_lauf_wartet", "1, solange ein Lauf auf eine Eingabe des Betreibers wartet (Tunnel-Adresse aus dem Portal).")
	d.mBereit.Setze(0)
	d.mFreigabe.Setze(0)
	d.mWartet.Setze(0)
	d.gesperrt = map[string]bool{}
	d.ansicht.Werkbank.Adresse = d.Adresse
	d.letzterGrund, d.letzteFreigabe, d.letzteFreigabePFC = "\x00", "\x00", "\x00" // der erste Stand wird immer geloggt
	return d
}

// Bereit sagt, ob die Schleife läuft (Readiness).
func (d *Dienst) Bereit() bool { return d.laeuft.Load() && !d.beendet.Load() }

// Melder nimmt die Ansicht entgegen (portal.Client) und gibt die Aufträge
// des Portals zurück, die seit der letzten Meldung kamen.
type Melder interface {
	AnsichtMelden(ctx context.Context, ansicht any) ([]portal.Auftrag, error)
}

// Ansicht gibt eine Kopie des Stands.
func (d *Dienst) Ansicht() Ansicht {
	d.mu.Lock()
	defer d.mu.Unlock()
	a := d.ansicht
	a.Schema = AnsichtSchema
	switch {
	case d.aktiv != nil:
		s := d.aktiv.l.Stand()
		a.Lauf = &s
	case d.letzter != nil:
		s := d.letzter.Stand()
		a.Lauf = &s
	}
	if d.Mango != nil && d.Mango.Gehaeuse != nil {
		a.Gehaeuse = gehaeuseAnsicht(d.Mango.Gehaeuse.Offene())
	}
	if d.Fernlauf != nil {
		f := d.Fernlauf.Ansicht()
		a.Fernlauf = &f
	}
	return a
}

// Eingabe reicht eine Eingabe des Betreibers an den laufenden Lauf.
func (d *Dienst) Eingabe(ctx context.Context, name, wert string) error {
	d.mu.Lock()
	a := d.aktiv
	d.mu.Unlock()
	if a == nil {
		return errors.New("es läuft kein Lauf")
	}
	switch {
	case name == "tunnel_adresse" && (d.Mango != nil || d.PFC200 != nil):
		boxNetz := netip.Prefix{}
		if d.Mango != nil {
			boxNetz = d.Mango.BoxNetz
		} else {
			boxNetz = d.PFC200.BoxNetz
		}
		if _, err := mango.PruefeTunnelAdresse(wert, boxNetz); err != nil {
			return err
		}
	case name == "probe":
		if err := mango.PruefeProbe(wert); err != nil {
			return err
		}
	}
	return a.l.Gib(ctx, name, wert)
}

// SchliesseOffene beendet im Protokoll die Läufe, die ein früherer Prozess
// nicht zu Ende bringen konnte.
func (d *Dienst) SchliesseOffene() {
	offen, err := d.Ablage.Offene()
	if err != nil {
		d.Log.Error("offene Läufe nicht lesbar", "fehler", err)
		return
	}
	for _, k := range offen {
		_ = d.Ablage.Schreibe(protokoll.Eintrag{Lauf: k, Art: protokoll.LaufBeendet, Zustand: string(lauf.Angehalten), Angaben: map[string]string{"fall": faelle.DienstNeuGestartet},
			Grund: "Der Dienst wurde neu gestartet; dieser Lauf ist unterbrochen. Das Kabel kurz abziehen und wieder einstecken: Der Dienst erkennt, wie weit sie war (ohne Passwort beginnt ein neuer Lauf; mit einem Passwort dieser Werkstatt nennt er den Reset-Knopf)."})
		d.Log.Warn("Lauf durch Neustart des Dienstes unterbrochen", "request_id", k)
	}
}

// Laufe führt die Schleife bis zum Ende von ctx.
func (d *Dienst) Laufe(ctx context.Context) {
	d.mu.Lock()
	d.ctx = ctx
	d.mu.Unlock()
	d.laeuft.Store(true)
	defer d.beendet.Store(true)
	t := time.NewTicker(d.Takt)
	defer t.Stop()
	for {
		d.Runde(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Runde ist ein Takt der Schleife.
func (d *Dienst) Runde(ctx context.Context) {
	jetzt := d.Jetzt()
	d.runeWerkbank(ctx, jetzt)
	d.runeFreigabe(jetzt)
	d.runeAnschluss(ctx, jetzt)
	d.mu.Lock()
	d.ansicht.Zeit = jetzt.UTC()
	wartet := d.aktiv != nil && d.aktiv.l.Stand().Zustand == lauf.Wartet
	d.mu.Unlock()
	d.mWartet.Wahr(wartet)
	d.melde(ctx)
}

// melde gibt die Ansicht an das Portal. Ein Fehler hält nichts an; geloggt
// wird nur der Wechsel, nicht jeder Takt.
func (d *Dienst) melde(ctx context.Context) {
	if d.Melder == nil {
		return
	}
	mctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	auftraege, err := d.Melder.AnsichtMelden(mctx, d.Ansicht())
	for _, a := range auftraege {
		d.auftrag(a)
	}
	text := ""
	if err != nil {
		text = geheim.Schwaerze(err.Error())
	}
	if text != d.melderFehler {
		if text == "" {
			d.Log.Info("Ansicht ans Portal: wieder gemeldet")
		} else {
			d.Log.Warn("Ansicht ans Portal nicht gemeldet", "fehler", text)
		}
		d.melderFehler = text
	}
}

// auftrag führt einen Auftrag des Portals aus. "nochmal" (Entscheid E1 A der
// Lauf-Seite) tut dasselbe wie das orange Kabel kurz abzuziehen: Ist genau
// dieser Lauf der letzte, angehalten mit einem Fall ohne Handgriff an der Box
// (faelle.Nochmal), gibt der Dienst die Sperre seiner Box frei; steckt sie
// noch, beginnt ihr neuer Lauf nach der üblichen Startprüfung. Nichts an der
// Box wird gelöscht. Ins Protokoll des beendeten Laufs schreibt der Auftrag
// nichts (sonst gälte er als offen); er steht im Log und als nochmal_seit im
// Stand. "gehaeuse" (Box-Seite, „Erneut erstellen“ P10): a.Lauf trägt hier die
// Edge-Referenz, kein Lauf; der Auftrag reiht ihren Bau noch einmal ein, auch
// einen schon fertigen (Nachdruck, nach einem behobenen Fehler). "aufspielen"
// (Fernlauf, a.ID ist der Auftrag, a.Lauf die Referenz der Box) reiht ihn in
// die Fernläufe ein; das Portal nennt ihn, bis er angenommen ist. Jeder andere
// Auftrag steht nur im Log.
func (d *Dienst) auftrag(a portal.Auftrag) {
	d.mu.Lock()
	defer d.mu.Unlock()
	log := d.Log.With("auftrag", a.ID, "art", a.Art, "request_id", a.Lauf)
	switch a.Art {
	case "nochmal":
		if d.aktiv != nil || d.letzter == nil || d.letzter.Kennung() != a.Lauf {
			log.Warn("Nochmal versuchen: nicht der letzte angehaltene Lauf, nichts getan")
			return
		}
		if !d.letzter.Nochmal(d.Jetzt()) {
			log.Warn("Nochmal versuchen: dieser Lauf darf nicht neu angestoßen werden", "fall", d.letzter.Stand().Fall)
			return
		}
		delete(d.gesperrt, d.letzterMAC)
		d.kandidat = nil
		log.Info("Nochmal versuchen: Sperre der Box frei, der Dienst beginnt neu", "mac", d.letzterMAC)
	case "gehaeuse":
		if d.Mango == nil || d.Mango.Gehaeuse == nil {
			log.Warn("Druckdatei erneut erstellen: kein Gehäuse-Bau eingerichtet, nichts getan")
			return
		}
		if _, err := d.Mango.Gehaeuse.Bestelle(a.Lauf, "", true); err != nil {
			log.Warn("Druckdatei erneut erstellen: nicht eingereiht", "fehler", err)
			return
		}
		log.Info("Druckdatei erneut erstellen: eingereiht")
	case portal.FernlaufArt:
		if d.Fernlauf == nil {
			log.Warn("Fernlauf: in diesem Dienst nicht eingerichtet, nichts getan")
			return
		}
		ctx := d.ctx
		if ctx == nil {
			ctx = context.Background()
		}
		d.Fernlauf.Annehmen(ctx, a.ID)
	default:
		log.Warn("Auftrag des Portals unbekannt, nicht ausgeführt")
	}
}

// StartFrist: So lange wartet der Dienst nach dem ersten Erkennen einer Box
// darauf, dass sie SSH annimmt, bevor er ihren Lauf trotzdem beginnt (der
// nennt dann den Grund und den Handgriff).
const StartFrist = 5 * time.Minute

// kandidat ist die Box, die im letzten Takt am Anschluss stand.
type kandidat struct {
	mac     string
	adresse netip.Addr
	seit    time.Time
	// geraet: mango oder pfc200 (freigabe.Mango, freigabe.PFC200); einstieg:
	// wo sein Lauf beginnt (mango.Einstieg, pfc200.Einstieg).
	geraet   string
	einstieg string
}

// name ist das Gerät in Alltagsworten.
func (k kandidat) name() string {
	if k.geraet == freigabe.PFC200 {
		return "PFC200"
	}
	return "Mango"
}

// wort ist das Fürwort dazu (die Mango, der PFC200).
func (k kandidat) wort() string {
	if k.geraet == freigabe.PFC200 {
		return "er"
	}
	return "sie"
}

// runeAnschluss sieht nach, was am Werkstatt-Anschluss steckt, und beginnt
// gegebenenfalls einen Lauf. Eine Box gilt erst als da, wenn sie in zwei
// Takten hintereinander mit derselben MAC unter derselben Adresse antwortet
// und SSH annimmt (ab Werk genügt die Web-Schnittstelle der GL-Firmware: ab
// 4.3.30 ist SSH bis zur Ersteinrichtung zu): Beim Start zeigt jede OpenWrt-Firmware für ein paar
// Sekunden 192.168.1.1 (Preinit), und Dropbear kommt nach dem Netz (Läufe
// 113810-d74e, 115040-8287). Bis dahin beginnt kein Lauf und nichts wird gesperrt.
func (d *Dienst) runeAnschluss(ctx context.Context, jetzt time.Time) {
	d.mu.Lock()
	k, ok := d.anschlussKandidat(jetzt)
	d.mu.Unlock()
	if !ok {
		return
	}
	// Nimmt die Box SSH an? Außerhalb der Sperre: Das kann dauern.
	var weg box.Weg
	if k.geraet == freigabe.PFC200 {
		weg = d.PFC200.Werkbank
	} else {
		weg = d.Mango.Werkbank
	}
	pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	conn, err := weg.Dial(pctx, netip.AddrPortFrom(k.adresse, 22))
	cancel()
	if err == nil {
		_ = conn.Close()
	}
	werk := ""
	if err != nil && k.geraet == freigabe.Mango && k.einstieg == string(mango.AbWerk) && !brueckeWeg(err) {
		// Ab GL 4.3.30 bleibt SSH bis zur Ersteinrichtung zu. Antwortet die
		// Web-Schnittstelle, ist die Mango fertig gestartet: Der Lauf richtet
		// sie selbst ein, ohne die Startfrist abzuwarten.
		if w, werr := mango.FrageWerk(ctx, d.Mango.Werkbank); werr == nil && w.RPC {
			err, werk = nil, w.Text
		}
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.aktiv != nil || d.kandidat == nil || *d.kandidat != k {
		return
	}
	if err != nil && brueckeWeg(err) {
		// Der Weg zur Brücke ist weg, nicht die Box (Lauf 114050-9ef8): kein
		// Lauf, und die Startfrist beginnt neu, sobald die Brücke wieder antwortet.
		d.kandidat.seit = jetzt
		d.amAnschluss(faelle.BrueckeNichtBereit, "Die Brücke antwortet gerade nicht ("+geheim.Schwaerze(err.Error())+"). Am Raspberry Pi Strom und WLAN prüfen.")
		return
	}
	if err != nil && jetzt.Sub(k.seit) < StartFrist {
		d.amAnschluss(faelle.Startet, k.name()+" erkannt unter "+k.adresse.String()+"; "+k.wort()+" startet noch ("+geheim.Schwaerze(err.Error())+"). Nicht abziehen.")
		return
	}
	if werk != "" {
		d.Log.Info("Werksfirmware ohne SSH, Web-Schnittstelle antwortet: Lauf beginnt", "mac", k.mac, "werksfassung", werk)
	}
	d.beginneLauf(jetzt, k)
}

// brueckeWeg: Der Weg zur Brücke ist weg, nicht die Box.
func brueckeWeg(err error) bool {
	return strings.HasPrefix(err.Error(), "Brücke ") && strings.Contains(err.Error(), "nicht erreichbar")
}

// anschlussKandidat entscheidet unter der Sperre, ob am Anschluss eine Box
// steht, deren Lauf beginnen darf (ok), und mit welchem Einstieg.
func (d *Dienst) anschlussKandidat(jetzt time.Time) (kandidat, bool) {
	if (d.Mango == nil && d.PFC200 == nil) || d.Laeufer == nil {
		return kandidat{}, false
	}
	d.ansicht.AnschlussGeraet = ""
	d.unterspannung = d.ansicht.Werkbank.Status != nil && d.ansicht.Werkbank.Status.Unterspannung()
	if d.aktiv != nil {
		d.ansicht.AnschlussGeraet = d.aktiv.l.Stand().BoxArt
		d.amAnschluss("", "Ein Lauf arbeitet an der Box. Nicht abziehen.")
		return kandidat{}, false
	}
	vorher := d.kandidat
	d.kandidat = nil
	w := d.ansicht.Werkbank
	if !w.Bereit || w.Status == nil {
		d.amAnschluss(faelle.BrueckeNichtBereit, "Die Brücke ist nicht bereit.")
		return kandidat{}, false
	}
	s := *w.Status
	da := map[string]bool{}
	for _, a := range s.Antworten {
		for _, m := range a.MACs {
			da[m] = true
		}
	}
	for m := range d.gesperrt {
		if !da[m] {
			delete(d.gesperrt, m) // abgezogen oder neu gestartet: dann ist sie neu
		}
	}
	if !s.Werkstatt.Kabel {
		d.amAnschluss(faelle.KeinKabel, "Kein Kabel am Werkstatt-Anschluss.")
		return kandidat{}, false
	}
	if len(s.Antworten) == 0 {
		text := "Am orangen Kabel steckt keine Box (oder sie startet noch)."
		if d.PFC200 != nil {
			text += " Ein PFC200 ab Werk antwortet erst nach dem Handgriff „feste Adresse“: " + pfc200.FesteAdresseHandgriff
		}
		d.amAnschluss(faelle.KeineBox, text)
		return kandidat{}, false
	}
	e, err := mango.Einzeln(s)
	if err != nil {
		d.amAnschluss(faelle.ZweiGeraete, geheim.Schwaerze(err.Error()))
		return kandidat{}, false
	}
	k := kandidat{mac: e.MAC, adresse: e.Adresse, seit: jetzt, geraet: freigabe.Mango}
	eingerichtet := func() (kandidat, bool) {
		d.amAnschluss(faelle.Eingerichtet, "Unter "+e.Adresse.String()+" steckt eine eingerichtete Box. Der Dienst fasst sie nicht an: abziehen.")
		return kandidat{}, false
	}
	// Welches Gerät das ist, sagt seine Adresse; im LAN-Netz, das Mango und
	// PFC200 teilen, die Herkunft der MAC.
	bekannt := true
	switch {
	case d.PFC200 != nil && e.Adresse == pfc200.FesteAdresse:
		k.geraet, k.einstieg = freigabe.PFC200, string(pfc200.AbWerk)
	case d.Mango != nil && e.Adresse == mango.WerksAdresse:
		k.einstieg = string(mango.AbWerk)
	case d.Mango != nil && e.Adresse == mango.OpenWrtAdresse:
		k.einstieg = string(mango.AbOpenWrt)
	case d.PFC200 != nil && e.Adresse == d.PFC200.LanNetz.Addr() && pfc200.IstWago(e.MAC):
		k.geraet, k.einstieg = freigabe.PFC200, string(pfc200.HalbImLan)
	case d.Mango != nil && e.Adresse == d.Mango.LanNetz.Addr():
		k.einstieg = string(mango.HalbImLan)
	default:
		bekannt = false
	}
	if bekannt {
		d.ansicht.AnschlussGeraet = k.geraet
	}
	if d.gesperrt[e.MAC] {
		d.amAnschluss(faelle.Gesperrt, "Die Box "+e.MAC+" hatte schon ihren Lauf. Abziehen; dann die nächste Box einstecken.")
		return kandidat{}, false
	}
	if !bekannt {
		return eingerichtet()
	}
	if k.einstieg == string(mango.HalbImLan) {
		// Unter dem LAN-Netz ist eine Box eingerichtet. Nur wenn ein Lauf
		// dieser Werkstatt ihr ein Passwort gesetzt und sie nicht übergeben
		// hat, prüft ein Lauf (ohne Anmeldung), ob sie zurückgesetzt werden darf.
		if d.Ablage == nil {
			return eingerichtet()
		}
		sp, ok, err := d.Ablage.SpurDerMAC(e.MAC, "")
		if err != nil || !ok || sp.Fertig() {
			return eingerichtet()
		}
	}
	f := d.ansicht.Freigabe
	if k.geraet == freigabe.PFC200 {
		f = FreigabeAnsicht{Grund: "für den PFC200 gibt es keine Freigabe"}
		if d.ansicht.FreigabePFC200 != nil {
			f = *d.ansicht.FreigabePFC200
		}
	}
	if !f.Laufend || f.Freigabe == nil {
		d.amAnschluss(faelle.NichtFreigegeben, k.name()+" erkannt, aber die Werkstatt ist nicht freigegeben: "+f.Grund)
		return kandidat{}, false
	}
	if vorher != nil && vorher.mac == k.mac && vorher.adresse == k.adresse {
		k.seit = vorher.seit
		d.kandidat = &k
		return k, true
	}
	d.kandidat = &k
	d.amAnschluss(faelle.Startet, k.name()+" erkannt unter "+e.Adresse.String()+"; der Dienst wartet, bis "+k.wort()+" fertig gestartet ist. Nicht abziehen.")
	return kandidat{}, false
}

// amAnschluss setzt Satz und Fall am Anschluss. Meldet die Brücke
// Unterspannung, während der Dienst auf eine Box wartet, ist das der Fall:
// Eine Mango am USB des Pi kann sie dann nicht hochbringen.
func (d *Dienst) amAnschluss(fall, text string) {
	if d.unterspannung && (fall == faelle.KeineBox || fall == faelle.Startet || fall == faelle.BrueckeNichtBereit) {
		fall = faelle.BrueckeUnterspannung
		text += " Die Brücke meldet Unterspannung: die Mango an ein eigenes USB-Netzteil."
	}
	// Die Lösung nennt das Gerät, das am Kabel erkannt ist; solange keines
	// erkannt ist und der Dienst auch PFC200 einrichtet, beide (mit dem
	// Handgriff „feste Adresse“: Ein PFC200 ab Werk antwortet sonst gar nicht).
	loesung := faelle.AmAnschluss(fall, d.PFC200 != nil)
	if d.ansicht.AnschlussGeraet == freigabe.PFC200 {
		loesung = faelle.ZuFuer(freigabe.PFC200, fall)
	} else if d.ansicht.AnschlussGeraet == freigabe.Mango {
		loesung = faelle.Zu(fall)
	}
	d.ansicht.Anschluss, d.ansicht.AnschlussFall, d.ansicht.AnschlussLoesung = text, fall, loesung
}

// beginneLauf beginnt den Lauf einer Box (unter der Sperre).
func (d *Dienst) beginneLauf(jetzt time.Time, k kandidat) {
	d.kandidat = nil
	var (
		l        *lauf.Lauf
		gl       geraeteLauf
		schritte []lauf.Schritt
		angaben  map[string]string
		err      error
	)
	if k.geraet == freigabe.PFC200 {
		fr := d.ansicht.FreigabePFC200.Freigabe
		l = lauf.Neu(jetzt, fr.Kennung, freigabe.PFC200)
		var pl *pfc200.Lauf
		if pl, err = pfc200.NeuerLauf(*d.PFC200, *fr, l.Kennung()); err == nil {
			// Zugang des letzten, nicht fertigen PFC200-Laufs mitgeben: Ein
			// eigenes, halb fertiges Gerät setzt erkennen damit ohne Werksreset
			// fort (Punkt 2). Ob es dasselbe Gerät ist, entscheidet erst
			// erkennen (der Schlüssel muss passen); hier nur als Angebot.
			if d.letzterZugang != nil {
				pl.SetzeVorschluessel(d.letzterZugang.schluessel)
			}
			gl, schritte = pl, pl.Schritte(pfc200.Einstieg(k.einstieg))
		}
		i := fr.EdgeIndustrie
		angaben = map[string]string{
			"einstieg":       k.einstieg,
			"mac":            k.mac,
			"adresse":        k.adresse.String(),
			"edge_industrie": i.Fassung + ", Programm sha256 " + i.ProgrammSha256 + ", Skripte sha256 " + i.SkripteSha256 + ", Tunnel-Programm sha256 " + i.WartungSha256,
			"firmware":       fr.Firmware.Fassung + " " + fr.Firmware.Datei + " sha256 " + fr.Firmware.Sha256,
			"lan_netz":       d.PFC200.LanNetz.String(),
			"bauart":         pfc200.Bauart,
		}
	} else {
		fr := d.ansicht.Freigabe.Freigabe
		l = lauf.Neu(jetzt, fr.Kennung, freigabe.Mango)
		var ml *mango.Lauf
		if ml, err = mango.NeuerLauf(*d.Mango, *fr, l.Kennung()); err == nil {
			gl, schritte = ml, ml.Schritte(mango.Einstieg(k.einstieg))
		}
		angaben = map[string]string{
			"einstieg":   k.einstieg,
			"mac":        k.mac,
			"adresse":    k.adresse.String(),
			"openwrt":    fr.OpenWrt.Fassung + " " + fr.OpenWrt.Datei + " sha256 " + fr.OpenWrt.Sha256,
			"edge_light": fr.EdgeLight.Fassung + ", Programm sha256 " + fr.EdgeLight.ProgrammSha256 + ", Skripte sha256 " + fr.EdgeLight.SkripteSha256,
			"lan_netz":   d.Mango.LanNetz.String(),
			"bauart":     d.Mango.Bauart,
		}
	}
	if err != nil {
		d.amAnschluss(faelle.SchrittGescheitert, "Lauf nicht begonnen: "+geheim.Schwaerze(err.Error()))
		d.Log.Error("Lauf nicht begonnen", "fehler", err)
		return
	}
	d.aktiv = &aktiverLauf{l: l, m: gl}
	d.gesperrt[k.mac] = true
	d.ansicht.AnschlussGeraet = k.geraet
	d.amAnschluss("", "Ein Lauf arbeitet an der Box. Nicht abziehen.")
	ctx := d.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	go func() {
		z := d.Laeufer.Fahre(ctx, l, angaben, schritte)
		mac := gl.MAC()
		// Hielt der Lauf an, während sein Lauf-Schlüssel noch auf dem Gerät liegt
		// (nach zugaenge, vor internet_weg), kann der nächste Lauf desselben
		// Geräts damit ohne Werksreset fortsetzen (Punkt 2). Sonst keiner.
		var zug *zugang
		if z == lauf.Angehalten {
			if s, host, ok := gl.FortsetzZugang(); ok {
				zug = &zugang{schluessel: s, host: host, lauf: l.Kennung()}
			}
		}
		gl.Schliesse()
		if mac == "" {
			mac = k.mac
		}
		d.mu.Lock()
		d.aktiv, d.letzter, d.letzterMAC, d.letzterZugang = nil, l, mac, zug
		// Ein PFC200 zeigt im Anlagennetz eine andere MAC als unter der
		// festen Adresse: beide gelten als „hatte ihren Lauf“.
		d.gesperrt[mac] = true
		d.gesperrt[k.mac] = true
		d.mu.Unlock()
	}()
}

func (d *Dienst) runeWerkbank(ctx context.Context, jetzt time.Time) {
	paket, err := d.Werkbank.Paket()
	if err != nil {
		d.werkbankStand(jetzt, nil, "", err)
		return
	}
	s, err := d.Werkbank.Status(ctx)
	braucht := (err == nil && (s.Fassung != paket.Fassung || s.Pflegbar())) || werkbank.Abgewiesen(err)
	d.mu.Lock()
	pause := jetzt.Before(d.pauseBis)
	d.mu.Unlock()
	if braucht && !pause {
		var erg *werkbank.Ergebnis
		s, erg, err = d.Werkbank.Bereit(ctx)
		e := &Einrichten{Zeit: jetzt.UTC()}
		if erg != nil {
			e.Weg, e.Fassung, e.Ausgabe = erg.Weg, erg.Fassung, letzte(erg.Ausgabe, 40)
		}
		if err != nil && (erg == nil) {
			e.Weg = "gescheitert"
			e.Fehler = geheim.Schwaerze(err.Error())
			d.mEinrichten.Plus("fehler")
			d.mu.Lock()
			d.pauseBis = jetzt.Add(EinrichtenPause)
			d.mu.Unlock()
			d.Log.Error("Brücke einrichten gescheitert, nächster Versuch später", "fehler", err, "pause", EinrichtenPause.String())
		} else if erg != nil {
			d.mEinrichten.Plus("ok")
		}
		d.mu.Lock()
		d.ansicht.Werkbank.Einrichten = e
		d.mu.Unlock()
	} else if braucht && err == nil {
		err = errors.New("Brücke trägt eine andere Fassung oder ihre Firewall fehlt; neuer Versuch nach der Pause")
	}
	var status *werkbank.Status
	if err == nil || s.Schema != "" {
		status = &s
	}
	if err == nil {
		err = s.Pruefe(paket.Fassung)
	}
	d.werkbankStand(jetzt, status, paket.Fassung, err)
}

func (d *Dienst) werkbankStand(jetzt time.Time, s *werkbank.Status, fassung string, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	w := &d.ansicht.Werkbank
	w.Fassung = fassung
	w.HostSchluessel = d.Werkbank.HostSchluessel()
	if s != nil {
		w.Status = s
		w.StatusZeit = jetzt.UTC()
		d.mKabel.Wahr(s.Werkstatt.Kabel)
		n := 0
		for _, a := range s.Antworten {
			n += len(a.MACs)
		}
		d.mGeraete.Setze(float64(n))
	}
	if !w.StatusZeit.IsZero() {
		d.mAlter.Setze(jetzt.Sub(w.StatusZeit).Seconds())
	}
	w.Bereit = err == nil
	w.Grund = ""
	if err != nil {
		w.Grund = geheim.Schwaerze(err.Error())
	}
	d.mBereit.Wahr(w.Bereit)
	if w.Grund != d.letzterGrund {
		if w.Bereit {
			d.Log.Info("Brücke bereit", "fassung", fassung)
		} else {
			d.Log.Warn("Brücke nicht bereit", "grund", w.Grund)
		}
		d.letzterGrund = w.Grund
	}
}

func (d *Dienst) runeFreigabe(jetzt time.Time) {
	a := d.liesFreigabe(jetzt, d.Freigaben, &d.letzteFreigabe, "")
	d.mFreigabe.Wahr(a.Laufend)
	var p *FreigabeAnsicht
	if d.PFC200 != nil && d.FreigabenPFC200 != nil {
		pa := d.liesFreigabe(jetzt, d.FreigabenPFC200, &d.letzteFreigabePFC, " für den PFC200")
		p = &pa
	}
	d.mu.Lock()
	d.ansicht.Freigabe, d.ansicht.FreigabePFC200 = a, p
	d.mu.Unlock()
}

// liesFreigabe liest die Freigabe einer Quelle und loggt, wenn sich ihr Stand ändert.
func (d *Dienst) liesFreigabe(jetzt time.Time, quelle freigabe.Quelle, letzte *string, wofuer string) FreigabeAnsicht {
	f, err := quelle.Aktuell()
	a := FreigabeAnsicht{}
	if err == nil {
		a.Freigabe = &f
		a.Boxen, err = d.Ablage.Begonnen(f.Kennung)
		if err == nil {
			err = f.Laufend(jetzt, a.Boxen)
		}
	}
	a.Laufend = err == nil
	if err != nil {
		a.Grund = geheim.Schwaerze(err.Error())
	}
	merk := a.Grund
	if a.Freigabe != nil {
		merk = a.Freigabe.Kennung + "|" + a.Grund
	}
	if merk != *letzte {
		var keine freigabe.Keine
		switch {
		case a.Laufend && a.Freigabe.BoxArt == freigabe.PFC200:
			d.Log.Info("Freigabe läuft"+wofuer, "freigabe", a.Freigabe.Kennung, "bis", a.Freigabe.GueltigBis.Format(time.RFC3339), "edge_industrie", a.Freigabe.EdgeIndustrie.Fassung)
		case a.Laufend:
			d.Log.Info("Freigabe läuft"+wofuer, "freigabe", a.Freigabe.Kennung, "bis", a.Freigabe.GueltigBis.Format(time.RFC3339), "openwrt", a.Freigabe.OpenWrt.Fassung, "edge_light", a.Freigabe.EdgeLight.Fassung)
		case errors.As(err, &keine):
			d.Log.Info("Keine laufende Freigabe"+wofuer, "grund", a.Grund)
		default:
			d.Log.Error("Freigabe"+wofuer+" nicht lesbar", "fehler", err)
		}
		*letzte = merk
	}
	return a
}

func letzte(s string, n int) string {
	z := 0
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '\n' {
			z++
			if z == n {
				return s[i+1:]
			}
		}
	}
	return s
}
