# Marktdaten

Lädt Day-Ahead-Preise und ergänzende Marktwerte hinter Provider-Adaptern. Standard für Preise ist `energy-charts` ohne Token; ENTSO-E bleibt über `--source entsoe` mit `ENTSOE_SECURITY_TOKEN` verfügbar.

Fällt `energy-charts` aus und ist `ENTSOE_SECURITY_TOKEN` gesetzt, holt derselbe Abruf die Preise sofort bei ENTSO-E (Protokoll: `price_source.fallback_used`); erst wenn beide ausfallen, folgen Wiederholungen und der gespeicherte Stand. `day_ahead_prices.source` nennt die Quelle, die geantwortet hat. Mit `--source entsoe` gibt es keinen Ersatz. Aus ENTSO-E zählt nur die SDAC-Auktion (Sequenz 1 oder ohne Angabe); ein Tag, für den nur eine andere Auktion vorliegt (DE-LU: EXAA, Sequenz 2), gilt als noch nicht veröffentlicht.

```mermaid
flowchart LR
    Anbieter["energy-charts / ENTSO-E"] --> Adapter["Adapter, Retry, Abdeckungsprüfung"]
    Adapter --> DB[("day_ahead_prices")]
    DB --> Optimierung
    DB --> Portal
```

## Start und Tests

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e '.[dev]'
python -m voltpilot_market_data --help
python -m voltpilot_market_data fetch --zone DE-LU
pytest
```

`fetch` holt Preise; `--persist` schreibt in die konfigurierte Datenbank. `serve --persist` aktualisiert periodisch. Ohne Tagesangabe zielt `fetch` auf den nächsten Liefertag. Ein noch nicht veröffentlichter Folgetag ist kein erfundener Nullpreis.

## Daten und Konfiguration

| Thema | Maßgebliche Quelle |
|---|---|
| Quelle, Zone und CLI | `voltpilot_market_data/cli.py` |
| Vollständigkeit und Wiederholung | `refresh.py`, `resilience.py` |
| Liefertag, Zeitzone und Speicherung | `service.py`, `persistence.py` |
| Zeitabhängiges Netzentgelt (§ 14a Modul 3) | `netzentgelt_modul3.py` |
| Marktwerte und Solarerzeugung | `market_value_service.py`, `netztransparenz*.py`, `solar_generation.py` |

`netzentgelte [--persist]` holt die Modul-3-Werte des laufenden und des folgenden Jahres aus der [Par14a-Database](https://github.com/the78mole/Par14a-Database) (the78mole, CC BY 4.0) und prüft sie; `serve --persist` tut das einmal am Tag.
Geändert wird nur die Form (Fenster je Quartal und Stufe, nicht genannte Quartale als ausgesetzt).
Braucht ausgehend `github.com`; `PAR14A_BASE_URL` zeigt auf einen Spiegel, `PAR14A_ENABLED=false` schaltet den Abruf ab.
Schreibt `netz_betreiber` und `netz_modul3` (Schema der API).

Die Dateinamen beziehen sich auf `voltpilot_market_data/`. Liefertage und Sommerzeit nicht mit pauschal 24 Stunden gleichsetzen. API/Flyway, Service-Migrationen und Bootstrap müssen kompatibel bleiben.

Compose-Profil: `feeds`. [Betriebsvertrag und Metriken](../../docs/k8s-readiness.md), [Optimierung](../optimization/README.md).
