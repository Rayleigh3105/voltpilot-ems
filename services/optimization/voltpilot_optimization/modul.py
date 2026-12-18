"""Das gebuchte Modul „Speicher-Fahrplan" je Mandant (VOE-156, Modul-Katalog).

Basis Zuhause plant Heizstab und Wallbox, nie den Speicher; wer das Modul
``speicher-fahrplan`` gebucht hat, bekommt beides zusammen. Der Optimierer liest
dafuer die Buchungen ``tenant_modul`` (Schema und Katalog gehoeren der api,
``docs/contracts/v2/modul-katalog.md``) und folgt demselben Schalter wie die
api: ``VOLTPILOT_MODULE_DURCHSETZUNG``, Vorgabe aus. Solange er aus ist, plant
der Optimierer jeden Speicher wie vor den Modulen.
"""

from __future__ import annotations

import logging
import os
from dataclasses import replace
from datetime import date, datetime
from zoneinfo import ZoneInfo

logger = logging.getLogger("voltpilot.optimization.modul")

DURCHSETZUNG_ENV = "VOLTPILOT_MODULE_DURCHSETZUNG"
SPEICHER_FAHRPLAN = "speicher-fahrplan"
#: Die Buchung rechnet in Kalendertagen; ``tenant_modul.endet_am`` ist der
#: LETZTE Tag, an dem das Modul gilt.
ZONE = ZoneInfo("Europe/Berlin")


def modul_durchsetzung(env=None) -> bool:
    """Ob fehlende Module greifen. Vorgabe aus; ein ungueltiger Wert faellt laut
    auf (dieselbe Disziplin wie die anderen Schalter)."""
    env = os.environ if env is None else env
    raw = env.get(DURCHSETZUNG_ENV)
    if raw is None or raw.strip() == "":
        return False
    v = raw.strip().lower()
    if v in ("true", "1", "yes", "on"):
        return True
    if v in ("false", "0", "no", "off"):
        return False
    raise ValueError(f"{DURCHSETZUNG_ENV} must be a boolean, got {raw!r}")


def mandanten_mit_speicher_fahrplan(dsn: str, heute: date) -> frozenset | None:
    """Die Mandanten, die ``speicher-fahrplan`` am Tag ``heute`` gebucht haben.
    ``None`` heisst „nicht lesbar" (Tabelle fehlt, Datenbank gestoert): der
    Aufrufer plant dann wie bisher, statt einem zahlenden Kunden den Fahrplan
    wegen eines Lesefehlers zu nehmen."""
    import psycopg  # lazy: optional [db] extra

    try:
        with psycopg.connect(dsn) as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT DISTINCT tenant_id FROM tenant_modul"
                " WHERE modul = %s AND gebucht_ab <= %s"
                " AND (endet_am IS NULL OR endet_am >= %s)",
                (SPEICHER_FAHRPLAN, heute, heute),
            )
            return frozenset(row[0] for row in cur.fetchall())
    except Exception:
        logger.warning("modul.speicher_fahrplan_not_readable", exc_info=True)
        return None


def speicher_nach_modul(sites, dsn: str, jetzt: datetime, env=None):
    """Setzt ``speicher_geplant=False`` an jeder Anlage, deren Mandant das Modul
    nicht gebucht hat. Ohne Durchsetzung (Vorgabe) und bei nicht lesbarer
    Buchung kommt die Liste unveraendert zurueck."""
    if not modul_durchsetzung(env) or not sites:
        return sites
    gebucht = mandanten_mit_speicher_fahrplan(dsn, jetzt.astimezone(ZONE).date())
    if gebucht is None:
        return sites
    return [
        s if s.tenant_id in gebucht or not s.speicher_geplant
        else replace(s, speicher_geplant=False)
        for s in sites
    ]
