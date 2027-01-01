package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

// MonateBehalten ist die Haltbarkeit der Summen. Die Logs (14 Tage) und Messwerte (30 Tage) des Clusters reichen
// dafür nicht, deshalb hält der Zähler seine Summen selbst.
const MonateBehalten = 24

// Kacheln ist die geschlossene Liste dessen, was gezählt wird. Nichts, was ein Aufrufer schickt, wird sonst
// gespeichert: so kann über diesen Weg nichts Personenbezogenes in die Datei oder die Messwerte gelangen.
var Kacheln = []string{"zuhause", "betrieb", "erzeuger", "viele"}

// Zaehler hält je Monat (yyyy-MM, Europe/Berlin) und Kachel eine Summe und sonst nichts.
type Zaehler struct {
	mu     sync.Mutex
	datei  string
	jetzt  func() time.Time
	zone   *time.Location
	monate map[string]map[string]uint64
}

// Oeffne liest die Summen aus datei. Eine fehlende Datei ist der Anfang; eine unlesbare ist ein Fehler, damit ein
// Neustart die Summen nicht still auf null setzt.
func Oeffne(datei string, jetzt func() time.Time) (*Zaehler, error) {
	zone, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		return nil, err
	}
	z := &Zaehler{datei: datei, jetzt: jetzt, zone: zone, monate: map[string]map[string]uint64{}}
	roh, err := os.ReadFile(datei)
	if errors.Is(err, fs.ErrNotExist) {
		return z, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(roh, &z.monate); err != nil {
		return nil, err
	}
	return z, nil
}

// Zaehle erhöht die Summe der Kachel im laufenden Monat. false: diese Kachel gibt es nicht.
func (z *Zaehler) Zaehle(kachel string) (bool, error) {
	if !slices.Contains(Kacheln, kachel) {
		return false, nil
	}
	z.mu.Lock()
	defer z.mu.Unlock()
	monat := z.jetzt().In(z.zone).Format("2006-01")
	if z.monate[monat] == nil {
		z.monate[monat] = map[string]uint64{}
	}
	z.monate[monat][kachel]++
	z.vergiss()
	return true, z.schreibe()
}

// Summen ist eine Kopie der gehaltenen Monate.
func (z *Zaehler) Summen() map[string]map[string]uint64 {
	z.mu.Lock()
	defer z.mu.Unlock()
	z.vergiss()
	kopie := make(map[string]map[string]uint64, len(z.monate))
	for monat, je := range z.monate {
		kopie[monat] = maps.Clone(je)
	}
	return kopie
}

// vergiss entfernt Monate, die älter als MonateBehalten sind (der laufende zählt mit).
func (z *Zaehler) vergiss() {
	t := z.jetzt().In(z.zone)
	// Vom Monatsersten aus gerechnet: AddDate am 31. springt sonst über einen kurzen Monat hinweg.
	aeltester := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, z.zone).AddDate(0, -(MonateBehalten - 1), 0).Format("2006-01")
	maps.DeleteFunc(z.monate, func(monat string, _ map[string]uint64) bool { return monat < aeltester })
}

// schreibe ersetzt die Datei in einem Schritt: ein Abbruch mitten im Schreiben lässt den alten Stand stehen.
func (z *Zaehler) schreibe() error {
	roh, err := json.Marshal(z.monate)
	if err != nil {
		return err
	}
	neu, err := os.CreateTemp(filepath.Dir(z.datei), ".zaehler-*")
	if err != nil {
		return err
	}
	defer os.Remove(neu.Name())
	_, err = neu.Write(roh)
	if err = errors.Join(err, neu.Sync(), neu.Close()); err != nil {
		return err
	}
	return os.Rename(neu.Name(), z.datei)
}
