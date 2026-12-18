# Ausrollen: Heizstab und Wallbox nach Preis und Frist (Basis Zuhause)

Dieses Blatt beschreibt die genaue Änderung, die nach dem Merge für die Produktion nötig ist.
Es legt nichts um.
Produktion und Wartungsserver werden nur auf Ansage geändert; ausgerollt wird über `deploy-fast.yaml`.
Die Produktionswerte der Schalter stehen nicht im Repo und wurden hier nicht verglichen.

## Was der Code jetzt tut

- Eine Anlage mit Heizstab oder Wallbox wird auch ohne Speicher geplant.
  Der Optimierer legt für sie nur einen v2-Plan für diese Verbraucher an (`plan.nur_verbraucher`), nie einen Speicher-Fahrplan und keinen v1-Plan.
- Mit gebuchtem Modul `speicher-fahrplan` bekommt dieselbe Anlage Speicher und Verbraucher gemeinsam in einem Lauf.
  Ohne das Modul wird nur dann ein Speicher weggelassen, wenn `VOLTPILOT_MODULE_DURCHSETZUNG=true` ist; solange der Schalter aus ist, planen alle Speicher wie bisher.
  Lässt sich die Buchung nicht lesen, bleibt der Speicher geplant.
- Eine Anlage mit planbaren Verbrauchern erhält den v2-Plan ohne Eintrag in `VOLTPILOT_V2_PLAN_SITES`, sobald `OPTIMIZER_CONTROLLABLE_LOADS_ENABLED=true` ist.
  Die Liste bleibt ein Pilotfilter für Speicher-Schattenpläne.
- Ein beobachteter Speicher oder ein unbekannter Ladestand lässt den v2-Plan nicht mehr ausfallen: die Verbraucher werden ohne Speicher geplant.
- „Frist gefährdet“ im Portal warnt jetzt auch bei Energiezielen (zum Beispiel 20 kWh bis 06:00), wenn die Restenergie bei Nennleistung nicht mehr in die Restzeit passt.
  Ohne bekannten Fortschritt oder ohne Nennleistung warnt es nicht.

## Rückfall ohne frischen Plan

Kommt kein frischer Plan, startet der Kern der Box eine Frist-Aufgabe selbst (`flex_deadline_fallback`), unter allen Schutzgrenzen.
Das gilt für Docker-Box, Edge Light und Edge Industrie, weil sie denselben Kern nutzen, und nur mit `VP_CONSUMER_CONTROL_ENABLED=true` auf der Box und `flex_requirements` im Registry-Push.
„Günstig“ (nur Preis) hat keinen Ausführer auf der Box: ohne Plan fährt die OCPP-Säule „nur Sonne“, andere Verbraucher ihr Ausfallverhalten.

## Die Änderung zum Ausrollen

Reihenfolge, jeweils erst nach Ansage:

1. Merge dieser Änderung. Mit allen Schaltern auf dem Vorgabewert ändert sich im Betrieb nichts.
2. Optimierer (Dienste `optimization` und der Replan-Dienst in `docker-compose.prod.yml`):
   - `OPTIMIZER_CONTROLLABLE_LOADS_ENABLED=true`
   - Zum Gaten des Speichers nach Modul: `VOLTPILOT_MODULE_DURCHSETZUNG=true` (derselbe Name wie bei der API; der Schalter ist in `docker-compose*.yml` und den `.env*.example` durchgereicht, Vorgabe `false`).
3. API: `VOLTPILOT_CONSUMER_CONTROL_ENABLED=true`, `VOLTPILOT_CONSUMER_POLICY_COMPILER_ENABLED=true`, bei Bedarf `VOLTPILOT_MODULE_DURCHSETZUNG=true`.
4. Box je Anlage: `VP_CONSUMER_CONTROL_ENABLED=true` (Edge Light und Edge Industrie in der `konfig`, Docker-Box in `edge-app/.env`), danach Registry-Push abwarten.
5. Erst eine Pilotanlage, dann breit; `VOLTPILOT_V2_PLAN_SITES` bleibt für Speicher-Schattenpläne.

Vor Schritt 2 prüfen:

- Steht `VOLTPILOT_MODULE_DURCHSETZUNG=true`, brauchen alle Mandanten mit Speicher-Fahrplan eine Buchung in `tenant_modul`; sonst verlieren sie den Speicherplan.
- Der zuletzt retained v1-Fahrplan einer Anlage, deren Speicher durch das Modul-Tor wegfällt, wird nicht aktiv zurückgenommen; er veraltet.
  Die Box fährt dann nach ihrer Staleness-Regel.

Rücknahme: die Schalter in umgekehrter Reihenfolge auf `false`, danach `up -d optimization`.
Der Verbraucher-Plan veraltet; die Box fällt auf Ausfallverhalten und Frist-Rückfall zurück.

## Nachweis

`edge-app/test/preis-frist-probe.sh light|industrie|docker` spielt den Plan aus den echten Day-ahead-Preisen eines Tages (Energy-Charts, DE-LU, 16. Dezember 2026, `edge-app/test/fixtures/`) in den echten Kern der jeweiligen Box-Art und prüft Verbraucher-Simulatoren sowie den Frist-Rückfall.
`services/optimization/tests/test_nur_verbraucher.py` und `ConsumerRequirementLedgerTest` decken die Planung ohne Speicher, das Modul-Tor und die Frist-Warnung ab.
Nicht belegt: echte Hardware (Heizstab über Shelly, Wallbox) und Edge Industrie auf dem WAGO (ARMv7); der Nachweis läuft auf dem Rechner mit dem Programm für diese Architektur.
