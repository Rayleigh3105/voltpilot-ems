package fernneustart

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// DateiName ist die Ablage im Datenverzeichnis der Box. Auf Edge Light liegt
// sie im Flash (/etc/vp-edge-light): sie muss einen Box-Neustart überleben,
// sonst gäbe es weder die Einmal-Regel noch die Nachmeldung. Geschrieben wird
// je Auftrag höchstens zweimal (Annahme, Nachmeldung); die Abstände je Stufe
// begrenzen das.
const DateiName = "fern-neustart.json"

// Eintrag ist ein angenommener Auftrag.
type Eintrag struct {
	AuftragID    string    `json:"auftrag_id"`
	Stufe        string    `json:"stufe"`
	AngenommenAm time.Time `json:"angenommen_am"`
	// BootID ist die Boot-Kennung des Kernels bei der Annahme (nur Stufe box):
	// eine andere Kennung nach dem Start beweist den Neustart, ohne der Uhr zu
	// glauben (eine Mango ohne Echtzeituhr startet mit einer geschätzten Zeit).
	BootID string `json:"boot_id,omitempty"`
	// Gemeldet: die Endquittung (ausgefuehrt, fehlgeschlagen) ist gesendet.
	Gemeldet bool `json:"gemeldet"`
}

// Ablage hält die letzten MerkenHoechstens Aufträge in einer Datei. Ein
// leerer Pfad hält sie nur im Speicher (Testaufbau).
type Ablage struct {
	pfad string
	mu   sync.Mutex
	nur  []Eintrag
}

// NeueAblage legt die Ablage in verzeichnis an ("" = nur im Speicher).
func NeueAblage(verzeichnis string) *Ablage {
	if verzeichnis == "" {
		return &Ablage{}
	}
	return &Ablage{pfad: filepath.Join(verzeichnis, DateiName)}
}

// Lesen liefert die Einträge, jüngste zuletzt. Eine fehlende oder kaputte
// Datei ist leer: dann gilt nur die Frist des Auftrags (120 s).
func (a *Ablage) Lesen() []Eintrag {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.lesen()
}

func (a *Ablage) lesen() []Eintrag {
	if a.pfad == "" {
		return slicesClone(a.nur)
	}
	raw, err := os.ReadFile(a.pfad)
	if err != nil {
		return nil
	}
	var d struct {
		Auftraege []Eintrag `json:"auftraege"`
	}
	if json.Unmarshal(raw, &d) != nil {
		return nil
	}
	return d.Auftraege
}

// Aendern liest, ändert und schreibt unter einer Sperre - atomar über eine
// temporäre Datei (fsync, umbenennen, Verzeichnis fsync). Strom weg lässt die
// alte oder die neue Fassung zurück, nie eine halbe.
func (a *Ablage) Aendern(f func([]Eintrag) []Eintrag) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	neu := f(a.lesen())
	sort.SliceStable(neu, func(i, j int) bool { return neu[i].AngenommenAm.Before(neu[j].AngenommenAm) })
	if len(neu) > MerkenHoechstens {
		neu = neu[len(neu)-MerkenHoechstens:]
	}
	if a.pfad == "" {
		a.nur = slicesClone(neu)
		return nil
	}
	raw, err := json.Marshal(map[string]any{"auftraege": neu})
	if err != nil {
		return err
	}
	return atomarSchreiben(a.pfad, raw)
}

func atomarSchreiben(pfad string, inhalt []byte) error {
	if err := os.MkdirAll(filepath.Dir(pfad), 0o755); err != nil {
		return err
	}
	tmp := pfad + ".neu"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, werr := f.Write(inhalt)
	serr := f.Sync()
	cerr := f.Close()
	if err := errors.Join(werr, serr, cerr); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, pfad); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if d, err := os.Open(filepath.Dir(pfad)); err == nil {
		_ = d.Sync()
		_ = d.Close()
	}
	return nil
}

func slicesClone(in []Eintrag) []Eintrag {
	if in == nil {
		return nil
	}
	return append([]Eintrag(nil), in...)
}
