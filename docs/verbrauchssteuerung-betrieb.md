# Verbrauchersteuerung betreiben

Für wirksame Steuerung müssen Datenmodell, Geräteverbindung, Freigaben und Ausführungspfad zusammenpassen. [Funktionsmodell](verbrauchssteuerung.md), [go-e](../edge-app/nodered/GOE.md), [Shelly](../edge-app/nodered/SHELLY.md), [OCPP](edge-runtime.md#ocpp-und-lokale-netze).

## Freigaben

| Flag | Ebene | Code-/Vorlagendefault |
|---|---|---|
| `VOLTPILOT_CONSUMER_CONTROL_ENABLED` | API: Aktivierung / wirksame Handeingriffe | `false` |
| `VOLTPILOT_CONSUMER_POLICY_COMPILER_ENABLED` | API: Policy kompilieren und ausrollen | `false` |
| `OPTIMIZER_CONTROLLABLE_LOADS_ENABLED` | Optimierung: Verbraucher einplanen | `false` |
| `VOLTPILOT_MODULE_DURCHSETZUNG` | API und Optimierung: ohne gebuchtes Modul `speicher-fahrplan` kein Speicher-Fahrplan; Heizstab und Wallbox werden in der Basis Zuhause weiter geplant, sonst nur mit `ladepark` (Wallbox) oder `weitere-geraete-regeln` (Heizstab und andere Geräte); ohne `lastspitzen` plant der Speicher ohne Leistungspreis und Spitzenreserve; zusätzlich schaltet die Umstellung in der Verwaltung dieselbe Durchsetzung zur Laufzeit ein ([Umstellung](contracts/v2/modul-katalog.md#umstellung-auf-pakete-plattform-verwaltung-seite-benutzer)) | `false` |
| `VP_CONSUMER_CONTROL_ENABLED` | Box: Verbraucherkommandos und Deadline-Fallback | `false` |
| `OPTIMIZER_STORAGE_RELEASE_ENABLED` | Optimierung: Speicheruntergrenze für „Sonne + Speicher“; aus = alle solchen Ladepunkte fahren „Nur Sonne“ | `true` |
| `OPTIMIZER_BATTERY_CONTROL_ENABLED` | Optimierung: gemeldeten Steuerstand lesen; nicht gesteuerter Speicher als Eigenverbrauch, Untergrenze ohne Handelsprüfung. Aus = jeder Speicher gesteuert | `true` |
| `OPTIMIZER_BATTERY_CONTROL_MAX_AGE_MINUTES` | Optimierung: höchstes Alter der Meldung; älter = gesteuert | `10` |

`VP_CONTROL_ENABLED` ist zusätzlich die globale Edge-Freigabe. Anlagen mit planbaren Verbrauchern bekommen den v2-Plan bei `OPTIMIZER_CONTROLLABLE_LOADS_ENABLED=true` auch ohne Speicher und ohne Eintrag in `VOLTPILOT_V2_PLAN_SITES` (das bleibt der Pilotfilter für Speicher-Schattenpläne). Ausrollreihenfolge: [Preis und Frist ausrollen](ausrollen-preis-frist.md). Der **effektive Deploymentwert** kann vom Codedefault abweichen; auf Cloud und Box getrennt prüfen.

Ein abgeschaltetes Aktivierungsflag verhindert neue wirksame Aktivierungen. **Stoppen und Pausieren müssen dennoch bereits ausgerollte Artefakte zurückziehen.** Beleg: `ConsumerPolicyActivationBrokerTest`.

## Geordnete Inbetriebnahme

```mermaid
flowchart LR
    Modell["Modellfähigkeit und Freigabe"] --> Verbindung["Verbindung und Rückmeldung testen"]
    Verbindung --> Regeln["Policy prüfen"]
    Regeln --> Aktiv["Passende Pfade freischalten"]
    Aktiv --> Messen["Plan, Ausführung und Messung vergleichen"]
```

1. Tatsächlich freigegebenen Gerätetyp im Katalog/Plattformregister prüfen. Ein generischer Simulator beweist keinen realen Treiber.
2. Gerät zuordnen und Verbindungstest am physischen Gerät durchführen. Typzertifizierung und dieser Verbindungstest sind unterschiedliche Nachweise.
3. Grenzen, Failsafe, Mindestzeiten und erlaubte Energiequellen setzen; Policy validieren/simulieren.
4. Nur benötigte Cloud-/Edge-Pfade freischalten. Den tatsächlichen Zustand im Portal und an der Box prüfen.
5. Gemessene Leistung, Readback und Aufgabenfortschritt vergleichen; nicht nur eine Zustellbestätigung ansehen.

## Diagnose

| Symptom | Prüfen |
|---|---|
| Gespeichert, aber nicht aktiv | API-Flags, Validierung, Compilerergebnis, Gerätebestätigung |
| Plan ohne Verbraucher | v2-Anlagenwahl, Optimizer-Flag, Verbindung, Regelgültigkeit |
| Plan da, Gerät steht | Edge-Flags, Modell-/Gerätefreigabe, Guards, Mindestzeiten |
| Aufgabe ohne Fortschritt | Messkanal, Frische und bestätigter Verbrauch |
| Frist gefährdet/verpasst | Restbedarf, gültiges Zeitfenster, Grenzen und Fallbackgrund |
| Regel bleibt nach Stop aktiv | Retained Artefaktrücknahme und Empfang an der Box |
| „Sonne + Speicher“ gibt nichts frei | `ev_release_reason` im Fahrplan, `storage_release_mode`/`_note` im Herzschlag der Box (Portal: Erklärzeile am Ladepunkt). `speicherpfad` mit „ohne bestätigte Rückmeldung“: gesteuerter Speicher, Rücklesung prüfen. `wirkung` bei `frei_beobachtet` davor: der nicht gesteuerte Wechselrichter deckt die Wallbox nicht (Arbeitsmodus am Gerät prüfen) |
| Beobachteter Speicher bekommt nachts keine Untergrenze (`plan_handelt`) | Steuerstand: `SELECT state, state_since, reported_at FROM device_battery_control WHERE device_id = …`. Keine Zeile = Box ohne Meldung (älteres Image) oder API ohne Migration; `reported_at` älter als 10 min = Box meldet nicht mehr. Optimierer-Log: `EIGENVERBRAUCH (Speicher nicht gesteuert)` in der Zeile der Anlage, `battery_observed` in `storage_release.planned` |

## Beobachtung und Rücknahme

Metriken unter API-`/metrics`: `voltpilot_consumers*`, `voltpilot_consumer_tasks`, `voltpilot_consumer_tasks_at_risk`, `voltpilot_consumer_clamped`, `voltpilot_consumer_overrides_active` und `voltpilot_consumer_metrics_collect_age_seconds`. Der Collector muss selbst aktuell sein.

Zum Rücknehmen Policy pausieren/deaktivieren und die Rücknahme am Gerät kontrollieren. Danach bei Bedarf die zugehörigen Freigaben abschalten. Nur ein Flag umzulegen belegt weder eine gelöschte Regel noch den physischen Gerätezustand.

Ein erneuter Start benötigt wieder gültige Signale und Voraussetzungen. Historische Anforderungs-/Auditdaten nicht löschen, um einen Fehler scheinbar zu beheben.
