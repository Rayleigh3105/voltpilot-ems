package cloud

// Herzschlag mit Blöcken nur bei Änderung (docs/contracts/mqtt-status-bloecke.md).
//
// Die status-Nachricht kam alle 15 s mit allen Blöcken, obwohl fast alle davon
// zwischen zwei Schlägen gleich blieben. Jetzt trägt jeder Schlag Kennungen,
// Zeit, Netz, Steuerquelle und eine Prüfsumme je Block; der Block selbst folgt
// nur, wenn sich sein Inhalt (ohne Zeitstempel) geändert hat, beim
// Verbindungsaufbau, auf Anforderung des Portals und spätestens alle
// StatusVollAlle vollständig.
//
// Der Marker `bloecke.stand` sagt dem Empfänger, wie er einen fehlenden Block
// liest: "teil" = unverändert, "voll" = so da, wie gesendet. Eine alte Box
// sendet den Marker nicht und gilt wie bisher: fehlt ein Block, gibt es ihn
// nicht.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sync"
	"time"
)

const (
	// StatusStandVoll: alle Blöcke stehen in der Nachricht; ein fehlender
	// Block existiert nicht (so liest ihn auch jede alte Box).
	StatusStandVoll = "voll"
	// StatusStandTeil: ein fehlender Block ist unverändert gegenüber dem
	// letzten Stand, den das Portal von dieser Box hat.
	StatusStandTeil = "teil"

	// StatusVollAlle ist die Obergrenze, wie lange ein Block ungesendet
	// bleibt: ein Portal, das einen Stand verpasst hat, wird nach dieser Frist
	// von selbst wieder richtig.
	StatusVollAlle = 15 * time.Minute

	// TopicStatusAnforderung: das Portal bittet die Box um einen vollen
	// Herzschlag (nicht retained, QoS 1).
	TopicStatusAnforderung = "v2/status-anforderung"
)

// statusDeltaBloecke sind die Blöcke, die nur bei Änderung folgen. Geprüft ist
// für jeden, dass sein Empfänger im Portal einen fehlenden Block als
// unverändert behandelt. Bewusst NICHT dabei: control, curtailment, network
// (tragen Prüfzeiten und Erreichbarkeit, deren Alter das Portal beurteilt),
// consumers, chargers, data_sources, gemeinsame_steuerung, battery_control,
// register_writes - sie ändern sich je Schlag oder ihr Alter ist selbst eine
// Aussage. Ebenso nicht dabei: logik, koppel, direktvermarktung - ihre
// Portal-Leser messen eine Frist (2 bis 10 min) an der Ankunft des Blocks, und
// ein unveränderter Block würde dort als veraltet gelten.
var statusDeltaBloecke = []string{
	"entities", "sources", "supports", "update", "flows", "flow_node_status",
}

// statusFluechtig sind Felder, die allein durch Zeitablauf wechseln. Sie
// zählen für die Prüfsumme nicht: ein Block, der sich nur durch einen neuen
// Zeitstempel unterscheidet, ist inhaltlich derselbe.
var statusFluechtig = map[string]bool{
	"ts": true, "reported_at": true, "read_at": true, "seen_at": true,
	"since": true,
}

// statusGrob sind Zeitstempel, die das Portal als Alter anzeigt ("letzte
// Messung vor 3 min"). Sie zählen nur auf diese Genauigkeit: ein Block mit
// einer Entität, die laufend misst, folgt dadurch etwa jede Minute statt jeden
// Schlag, und das angezeigte Alter ist nie älter als diese Frist.
var statusGrob = map[string]time.Duration{
	"last_telemetry_at": time.Minute,
}

// statusLesewerte sind die Messwerte je Quelle im sources-Block. Sie gehen
// jeden Schlag in `source_readings`, nicht im Block, und zählen deshalb nicht
// für dessen Prüfsumme.
var statusLesewerte = map[string]bool{
	"pv_kw": true, "power_kw": true, "load_kw": true, "bms": true,
}

// statusDelta hält, was die Box dem Portal zuletzt gesagt hat.
type statusDelta struct {
	mu         sync.Mutex
	summen     map[string]string
	letzteVoll time.Time
	vollNoetig bool
}

func newStatusDelta() *statusDelta { return &statusDelta{vollNoetig: true} }

// Voll verlangt, dass der nächste Herzschlag alle Blöcke trägt: nach jedem
// Verbindungsaufbau und auf Anforderung des Portals.
func (d *statusDelta) Voll() {
	d.mu.Lock()
	d.vollNoetig = true
	d.mu.Unlock()
}

// plan entscheidet für diesen Schlag und schreibt die Blöcke in payload um:
// Marker mit Prüfsummen, bei "teil" ohne die unveränderten Blöcke. Der
// Rückgabewert macht den Stand rückgängig, wenn das Senden scheitert.
func (d *statusDelta) plan(payload map[string]any, now time.Time) (undo func()) {
	summen := map[string]string{}
	for _, name := range statusDeltaBloecke {
		v, ok := payload[name]
		if !ok {
			continue
		}
		summen[name] = blockSumme(name, v)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	voll := d.vollNoetig || now.Sub(d.letzteVoll) >= StatusVollAlle || verschwunden(d.summen, summen)
	stand := StatusStandVoll
	if !voll {
		stand = StatusStandTeil
		for name, s := range summen {
			if d.summen[name] != s {
				continue
			}
			if src, ok := payload[name].(*SourcesSummary); ok {
				// Die Messwerte je Quelle kommen jeden Schlag mit, auch wenn der Block fehlt.
				payload["source_readings"] = quelleLesewerte(src, asString(payload["ts"]))
			}
			delete(payload, name)
		}
	}
	marker := map[string]any{"stand": stand}
	if len(summen) > 0 {
		marker["pruefsumme"] = summen
	}
	payload["bloecke"] = marker
	vorherSummen, vorherVoll := d.summen, d.letzteVoll
	d.summen = summen
	if stand == StatusStandVoll {
		d.letzteVoll = now
		d.vollNoetig = false
	}
	return func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		// Das Portal hat diesen Schlag vielleicht nicht bekommen: der nächste trägt alles.
		d.summen, d.letzteVoll, d.vollNoetig = vorherSummen, vorherVoll, true
	}
}

// verschwunden: ein Block, den das Portal kennt, fehlt jetzt. Aus einer
// "teil"-Nachricht ließe sich das nicht von "unverändert" unterscheiden.
func verschwunden(alt, neu map[string]string) bool {
	for name := range alt {
		if _, ok := neu[name]; !ok {
			return true
		}
	}
	return false
}

// blockSumme ist die Prüfsumme des Blocks ohne flüchtige Felder: die ersten
// acht Byte von SHA-256 über die sortierte JSON-Form, hex (16 Zeichen).
func blockSumme(name string, block any) string {
	raw, err := json.Marshal(block)
	if err != nil {
		return ""
	}
	var baum any
	if err := json.Unmarshal(raw, &baum); err != nil {
		return ""
	}
	baum = ohneFluechtiges(baum, name == "sources")
	kanon, err := json.Marshal(baum) // Go sortiert Schlüssel von Maps
	if err != nil {
		return ""
	}
	h := sha256.Sum256(kanon)
	return hex.EncodeToString(h[:8])
}

func ohneFluechtiges(v any, lesewerte bool) any {
	switch t := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(t))
		for k, e := range t {
			if statusFluechtig[k] || (lesewerte && statusLesewerte[k]) {
				continue
			}
			if raster, ok := statusGrob[k]; ok {
				if text, isText := e.(string); isText {
					if at, err := time.Parse(time.RFC3339Nano, text); err == nil {
						out[k] = at.UnixNano() / int64(raster)
						continue
					}
				}
			}
			out[k] = ohneFluechtiges(e, lesewerte)
		}
		return out
	case []any:
		out := make([]any, len(t))
		for i, e := range t {
			out[i] = ohneFluechtiges(e, lesewerte)
		}
		return out
	default:
		return v
	}
}

// SourceReading sind die Messwerte EINER Quelle in einem "teil"-Herzschlag:
// dieselben Felder wie im sources-Block, das Lesealter als Sekunden vor `ts`
// statt als Zeitstempel (kürzer, und die Uhr der Box bleibt die einzige).
type SourceReading struct {
	ID      string             `json:"id"`
	PvKw    *float64           `json:"pv_kw,omitempty"`
	PowerKw *float64           `json:"power_kw,omitempty"`
	LoadKw  *float64           `json:"load_kw,omitempty"`
	AgeS    *int64             `json:"age_s,omitempty"`
	Bms     map[string]float64 `json:"bms,omitempty"`
}

func quelleLesewerte(src *SourcesSummary, tsText string) []SourceReading {
	if src == nil {
		return nil
	}
	ts, _ := time.Parse(time.RFC3339Nano, tsText)
	out := make([]SourceReading, 0, len(src.Entries))
	for _, e := range src.Entries {
		r := SourceReading{ID: e.ID, PvKw: e.PvKw, PowerKw: e.PowerKw, LoadKw: e.LoadKw, Bms: e.Bms}
		if at, err := time.Parse(time.RFC3339Nano, e.ReadAt); err == nil && !ts.IsZero() {
			age := int64(ts.Sub(at).Seconds())
			if age < 0 {
				age = 0
			}
			r.AgeS = &age
		}
		out = append(out, r)
	}
	return out
}

func asString(v any) string {
	s, _ := v.(string)
	return s
}
