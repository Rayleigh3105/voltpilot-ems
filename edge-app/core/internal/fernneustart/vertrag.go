// Package fernneustart ist die Box-Seite des Fern-Neustarts über die Cloud
// (docs/contracts/v2/mqtt-fern-neustart.md, Fälle fern-neustart-vectors.json):
// ein Plattform-Admin startet über die bestehende Cloud-Verbindung eine von
// drei FESTEN Stufen - das Edge-Programm neu, den Wartungstunnel neu oder die
// ganze Box neu. Der Auftrag trägt nur das Wort der Stufe; was eine Stufe tut,
// steht allein in diesem Programm (Ausfuehrer). Kein Feld des Auftrags wird je
// zu einem Befehl, einem Argument oder einem Pfad.
//
// vertrag.go liest den Auftrag und baut die Quittung, leitung.go entscheidet und
// führt aus, ablage.go merkt sich die Aufträge über einen Neustart, openwrt.go
// sind die festen Befehle von Edge Light.
package fernneustart

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"time"
)

const (
	// Schema ist die einzige Fassung, die diese Box liest und sendet.
	Schema = "1.0"
	// Faehigkeit ist das Wort im Herzschlag (supports), an dem die Cloud fragt.
	Faehigkeit = "fern_neustart"
	// TopicAuftrag und TopicQuittung sind die Blätter unter ems/{t}/{s}/{d}/.
	TopicAuftrag  = "v2/fern-neustart"
	TopicQuittung = "v2/fern-neustart-quittung"

	StufeProgramm = "programm"
	StufeTunnel   = "tunnel"
	StufeBox      = "box"

	Angenommen     = "angenommen"
	Ausgefuehrt    = "ausgefuehrt"
	Abgelehnt      = "abgelehnt"
	Fehlgeschlagen = "fehlgeschlagen"

	GrundAbgelaufen           = "abgelaufen"
	GrundZuOft                = "zu_oft"
	GrundNichtUnterstuetzt    = "nicht_unterstuetzt"
	GrundUpdateLaeuft         = "update_laeuft"
	GrundLaeuftSchon          = "laeuft_schon"
	GrundUngueltig            = "ungueltig"
	GrundBefehlFehlgeschlagen = "befehl_fehlgeschlagen"
	GrundKeinNeustart         = "kein_neustart"
	GrundUnterbrochen         = "unterbrochen"

	// Frist: gueltig_bis liegt höchstens so weit nach ausgeloest_am.
	Frist = 120 * time.Second
	// MerkenHoechstens: so viele Aufträge hält die Ablage (Einmal-Regel).
	MerkenHoechstens = 8
	// NachmeldenHoechstens: ein älterer offener Auftrag wird nur gestrichen.
	NachmeldenHoechstens = 24 * time.Hour
	// AusfuehrenNach: so lange nach der Annahme beginnt die Ausführung - die
	// MQTT-Nachricht ist dann längst quittiert (kein Nachliefern nach dem
	// Neustart).
	AusfuehrenNach = 2 * time.Second
	// BefehlZeitlimit: ein fester Befehl darf höchstens so lange laufen.
	BefehlZeitlimit = 60 * time.Second
	// NeustartSpaetestens: läuft das Programm so lange nach einem
	// ausgelösten Neustart (programm, box) noch, hat er nichts bewirkt
	// (fehlgeschlagen/kein_neustart).
	NeustartSpaetestens = 3 * time.Minute
)

// Stufen ist das geschlossene Vokabular in der Reihenfolge der Vektoren.
var Stufen = []string{StufeProgramm, StufeTunnel, StufeBox}

// GruendeAbgelehnt und GruendeFehlgeschlagen sind die Gründe je Zustand.
var (
	GruendeAbgelehnt = []string{GrundAbgelaufen, GrundZuOft, GrundNichtUnterstuetzt, GrundUpdateLaeuft,
		GrundLaeuftSchon, GrundUngueltig}
	GruendeFehlgeschlagen = []string{GrundBefehlFehlgeschlagen, GrundKeinNeustart, GrundUnterbrochen}
)

// Abstand ist der kleinste Abstand zwischen zwei angenommenen Aufträgen
// derselben Stufe (stufen[].abstand_s der Vektoren): höchstens ein
// Box-Neustart je 15 min. Dieselben Zahlen prüft die Cloud.
func Abstand(stufe string) time.Duration {
	switch stufe {
	case StufeBox:
		return 15 * time.Minute
	case StufeProgramm, StufeTunnel:
		return 5 * time.Minute
	}
	return 0
}

// Identitaet ist die Box, an die ein Auftrag gerichtet sein muss.
type Identitaet struct {
	TenantID, SiteID, DeviceID string
}

// Auftrag ist ein gelesener Auftrag. Er trägt keine Felder außer diesen.
type Auftrag struct {
	AuftragID     string
	Stufe         string
	AusgeloestAm  time.Time
	GueltigBis    time.Time
	AusgeloestVon string
}

// Urteile des Lesers.
const (
	Annehmen  = "annehmen"
	Ablehnen  = "ablehnen"
	Verwerfen = "verwerfen"
)

// Urteil ist, was der Leser über eine Nutzlast sagt. Bei Ablehnen nennt Grund
// den Grund der Quittung; bei Verwerfen geht keine Quittung hinaus.
type Urteil struct {
	Art     string
	Grund   string
	Auftrag Auftrag
	// Warum erklärt ein Verwerfen für das Log.
	Warum string
}

var uuidMuster = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// Lies urteilt über eine Nutzlast auf .../v2/fern-neustart (Familie auftrag der
// Vektoren). Unbekannte Felder werden überlesen - auch ein "befehl": die Box
// führt nur die feste Stufe aus.
func Lies(nutzlast []byte, id Identitaet, jetzt time.Time) Urteil {
	var w struct {
		SchemaVersion string  `json:"schema_version"`
		TenantID      string  `json:"tenant_id"`
		SiteID        string  `json:"site_id"`
		DeviceID      string  `json:"device_id"`
		AuftragID     string  `json:"auftrag_id"`
		Stufe         *string `json:"stufe"`
		AusgeloestAm  *string `json:"ausgeloest_am"`
		GueltigBis    *string `json:"gueltig_bis"`
		AusgeloestVon string  `json:"ausgeloest_von"`
	}
	if err := json.Unmarshal(nutzlast, &w); err != nil {
		return Urteil{Art: Verwerfen, Warum: "kein JSON-Objekt"}
	}
	if w.SchemaVersion != Schema {
		return Urteil{Art: Verwerfen, Warum: "schema_version " + w.SchemaVersion}
	}
	if id.TenantID == "" || w.TenantID != id.TenantID || w.SiteID != id.SiteID || w.DeviceID != id.DeviceID {
		return Urteil{Art: Verwerfen, Warum: "Identität passt nicht zu dieser Box"}
	}
	if !uuidMuster.MatchString(w.AuftragID) {
		return Urteil{Art: Verwerfen, Warum: "auftrag_id fehlt oder ist keine UUID"}
	}
	if w.Stufe == nil || !slices.Contains(Stufen, *w.Stufe) {
		return Urteil{Art: Verwerfen, Warum: "Stufe fehlt oder ist unbekannt"}
	}
	a := Auftrag{AuftragID: w.AuftragID, Stufe: *w.Stufe, AusgeloestVon: w.AusgeloestVon}
	ablehnen := func(grund string) Urteil { return Urteil{Art: Ablehnen, Grund: grund, Auftrag: a} }
	if w.AusgeloestAm == nil || w.GueltigBis == nil {
		return ablehnen(GrundUngueltig)
	}
	am, err1 := time.Parse(time.RFC3339Nano, *w.AusgeloestAm)
	bis, err2 := time.Parse(time.RFC3339Nano, *w.GueltigBis)
	if err1 != nil || err2 != nil {
		return ablehnen(GrundUngueltig)
	}
	a.AusgeloestAm, a.GueltigBis = am, bis
	if !bis.After(am) || bis.Sub(am) > Frist {
		return ablehnen(GrundUngueltig)
	}
	if jetzt.After(bis) {
		return ablehnen(GrundAbgelaufen)
	}
	return Urteil{Art: Annehmen, Auftrag: a}
}

// Quittung ist die Antwort der Box auf .../v2/fern-neustart-quittung.
type Quittung struct {
	AuftragID  string
	Stufe      string
	Zustand    string
	Grund      string
	LaeuftSeit *time.Time
	Ts         time.Time
}

// Pruefe ist die strenge Sende-Regel (Schema mqtt-fern-neustart-quittung): die
// Box sendet nie eine Quittung, die die Cloud verwerfen müsste.
func (q Quittung) Pruefe() error {
	if !uuidMuster.MatchString(q.AuftragID) {
		return fmt.Errorf("fern-neustart: auftrag_id %q", q.AuftragID)
	}
	if !slices.Contains(Stufen, q.Stufe) {
		return fmt.Errorf("fern-neustart: stufe %q", q.Stufe)
	}
	switch q.Zustand {
	case Angenommen, Ausgefuehrt:
		if q.Grund != "" {
			return fmt.Errorf("fern-neustart: %s mit Grund %q", q.Zustand, q.Grund)
		}
	case Abgelehnt:
		if !slices.Contains(GruendeAbgelehnt, q.Grund) {
			return fmt.Errorf("fern-neustart: abgelehnt mit Grund %q", q.Grund)
		}
	case Fehlgeschlagen:
		if !slices.Contains(GruendeFehlgeschlagen, q.Grund) {
			return fmt.Errorf("fern-neustart: fehlgeschlagen mit Grund %q", q.Grund)
		}
	default:
		return fmt.Errorf("fern-neustart: zustand %q", q.Zustand)
	}
	if q.LaeuftSeit != nil && (q.Stufe == StufeTunnel || q.Zustand == Angenommen || q.Zustand == Abgelehnt) {
		return fmt.Errorf("fern-neustart: laeuft_seit nur zur Ausführung von programm und box")
	}
	if q.Ts.IsZero() {
		return fmt.Errorf("fern-neustart: ts fehlt")
	}
	return nil
}

// Nutzlast baut die geprüfte 1.0-Quittung mit der Identität der Box.
func (q Quittung) Nutzlast(id Identitaet) ([]byte, error) {
	if err := q.Pruefe(); err != nil {
		return nil, err
	}
	m := map[string]any{
		"schema_version": Schema,
		"tenant_id":      id.TenantID,
		"site_id":        id.SiteID,
		"device_id":      id.DeviceID,
		"auftrag_id":     q.AuftragID,
		"stufe":          q.Stufe,
		"zustand":        q.Zustand,
		"ts":             q.Ts.UTC().Format(time.RFC3339Nano),
	}
	if q.Grund != "" {
		m["grund"] = q.Grund
	}
	if q.LaeuftSeit != nil {
		m["laeuft_seit"] = q.LaeuftSeit.UTC().Format(time.RFC3339Nano)
	}
	return json.Marshal(m)
}
