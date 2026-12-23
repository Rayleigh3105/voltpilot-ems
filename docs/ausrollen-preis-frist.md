# Ausrollen: Heizstab und Wallbox nach Preis und Frist (Basis Zuhause)

Dieses Blatt beschreibt die genaue Änderung, die nach dem Merge für die Produktion nötig ist.
Es legt nichts um.
Produktion und Wartungsserver werden nur auf Ansage geändert; ausgerollt wird über „Build & Deploy (fast)“ (`deploy-fast.yaml`).
Die Produktionswerte der Schalter stehen nicht im Repo und wurden hier nicht verglichen.

## Was der Code jetzt tut

- Eine Anlage mit Heizstab oder Wallbox wird auch ohne Speicher geplant.
  Der Optimierer legt für sie nur einen v2-Plan für diese Verbraucher an (`plan.nur_verbraucher`), nie einen Speicher-Fahrplan und keinen v1-Plan.
- Mit gebuchtem Modul `speicher-fahrplan` bekommt dieselbe Anlage Speicher und Verbraucher gemeinsam in einem Lauf.
  Ohne das Modul wird nur dann ein Speicher weggelassen, wenn die Durchsetzung an ist (`VOLTPILOT_MODULE_DURCHSETZUNG=true` oder Start der Umstellung in der Verwaltung); solange sie aus ist, planen alle Speicher wie bisher.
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

Die Produktion läuft über Forgejo, GitOps und Argo CD ([Deployment](deploy.md)); die Cluster-Manifeste liegen im Repository `mamotec/gitops` (`apps/voltpilot/overlays/prod`) und wurden hier nicht eingesehen.
Compose wird für die Produktion nicht benutzt: ein `compose up` des Optimierers neben dem Cluster startet einen zweiten Optimierer.
Die Compose-Dateien und `.env*.example` im Repository tragen nur die Vorgabewerte (`false`).

Die Änderung besteht aus Umgebungswerten, nicht aus Code:

| Dienst (GitOps-Manifest) | Wert | Wirkung |
|---|---|---|
| Optimierer, Takt und Neuplan | `OPTIMIZER_CONTROLLABLE_LOADS_ENABLED=true` | Anlagen mit planbaren Verbrauchern bekommen einen v2-Plan, auch ohne Speicher. Der Schalter gilt für alle Anlagen zugleich. |
| Optimierer | `VOLTPILOT_MODULE_DURCHSETZUNG=true` oder Start der Umstellung in der Verwaltung | Mandanten ohne gebuchtes `speicher-fahrplan` bekommen keinen Speicherplan mehr. Heizstab und Wallbox werden in der Basis Zuhause weiter geplant, sonst nur mit `ladepark` (Wallbox) oder `weitere-geraete-regeln` (Heizstab und andere Geräte); ohne `lastspitzen` plant der Speicher ohne Leistungspreis und Spitzenreserve. |
| API | `VOLTPILOT_CONSUMER_CONTROL_ENABLED=true`, `VOLTPILOT_CONSUMER_POLICY_COMPILER_ENABLED=true`, bei Bedarf `VOLTPILOT_MODULE_DURCHSETZUNG=true` | Steuerarten anlegen und ausrollen; Modul-Durchsetzung in der API. |
| Box (Edge Light, Edge Industrie: `konfig`; Docker-Box: `edge-app/.env`) | `VP_CONSUMER_CONTROL_ENABLED=true` | Die Box führt Verbraucherbefehle aus und nutzt den Frist-Rückfall. |

Reihenfolge, jeweils erst auf Ansage:

1. Merge dieser Änderung und Image-Bau über „Build & Deploy (fast)“. Mit allen Schaltern auf dem Vorgabewert ändert sich nichts.
2. Die Boxen einzeln auf `VP_CONSUMER_CONTROL_ENABLED=true` stellen und den Registry-Push abwarten. Das ist der eigentliche Pilot: der Optimierer-Schalter ist global, aber nur Boxen mit eingeschaltetem Verbraucher-Schalter folgen einem Verbraucherplan sofort.
3. API-Schalter, dann Optimierer-Schalter `OPTIMIZER_CONTROLLABLE_LOADS_ENABLED`.
4. Zuletzt die Durchsetzung (Optimierer und API gemeinsam): entweder `VOLTPILOT_MODULE_DURCHSETZUNG` oder der Start der Umstellung auf der Seite Benutzer, der sich wieder zurücknehmen lässt. Der Start bleibt gesperrt, bis die Einspeisegrenze (siehe unten) einen eigenen Weg hat.

Vor Schritt 4 prüfen:

- Alle Mandanten mit Speicher-Fahrplan haben eine Buchung in `tenant_modul`; sonst verlieren sie den Speicherplan.
- **Einspeisegrenze:** der v1-Plan ist der einzige Träger von `grid_export_limit_kw` zur Einspeise-Schranke der Box. Fällt er für eine Anlage weg, behält die Box zwar die letzte bekannte Grenze, aber eine neue oder getauschte Box oder eine geänderte Grenze käme nie an. Netzbetreiber-Vorgaben dürfen an kein Paket gebunden sein. Vor dem Schalter `VOLTPILOT_MODULE_DURCHSETZUNG` muss die Grenze einen eigenen Weg zur Box haben (v2-Plan oder Registry, Arbeit auf Edge Light und Edge Industrie). Das ist noch nicht gebaut; es ist als eigene Aufgabe abgelegt.
- Der zuletzt retained v1-Fahrplan einer Anlage, deren Speicher durch das Modul-Tor wegfällt, wird nicht aktiv zurückgenommen; er veraltet, danach gilt die Staleness-Regel der Box.

Rücknahme: die Werte im GitOps-Manifest auf `false` zurücksetzen und über Argo CD synchronisieren, in umgekehrter Reihenfolge.
Der Verbraucher-Plan veraltet; die Box fällt auf Ausfallverhalten und Frist-Rückfall zurück.

## Nachweis

`edge-app/test/preis-frist-probe.sh light|industrie|docker` spielt den Plan aus den echten Day-ahead-Preisen eines Tages (Energy-Charts, DE-LU, 16. Dezember 2026, `edge-app/test/fixtures/`) in den echten Kern der jeweiligen Box-Art und prüft Verbraucher-Simulatoren sowie den Frist-Rückfall.
`services/optimization/tests/test_nur_verbraucher.py` und `ConsumerRequirementLedgerTest` decken die Planung ohne Speicher, das Modul-Tor und die Frist-Warnung ab.
Nicht belegt: echte Hardware (Heizstab über Shelly, Wallbox) und Edge Industrie auf dem WAGO (ARMv7); der Nachweis läuft auf dem Rechner mit dem Programm für diese Architektur.
