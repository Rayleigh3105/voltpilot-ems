"""Zeitvariables Netzentgelt (§ 14a EnWG, Modul 3) als Aufschlag je Viertelstunde.

Preis = heutiger Preis + (Stufe - normale Stufe) x (1 + USt). Zwilling: ``netz_modul3_aufschlag_ct`` (SQL,
V20270102150000, rechnet alle Werte der api); gemeinsame Prüfwerte in ``docs/contracts/netzentgelt-modul3-vectors.json``.

Die Wahl einer Anlage kommt aus ihren Preisfassungen (``anlage_preiszeitraum``), nicht aus ``site``: so plant der
Optimierer jede Viertelstunde mit derselben Wahl, mit der die api sie bewertet, auch ab einem künftigen Tag.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

logger = logging.getLogger("voltpilot.optimization.netzentgelt_modul3")

_BERLIN = ZoneInfo("Europe/Berlin")


@dataclass(frozen=True)
class Stufen:
    """Die drei Netzentgelte eines Quartals (ct/kWh netto) und die Fenster der teuren und günstigen Stufe."""

    ht_ct: float
    st_ct: float
    nt_ct: float
    ht_fenster: str
    nt_fenster: str


@dataclass(frozen=True)
class Abschnitt:
    """Ein Zeitraum [von, bis) mit gewähltem Modul 3. ``jahre`` bildet (Jahr, Quartal) auf die Stufen ab; ein
    ausgesetztes Quartal steht mit ``None`` drin. Von Hand eingetragene Werte stehen im Jahr 0 und gelten so für jedes
    Jahr. ``von``/``bis`` ``None`` = offen."""

    von: datetime | None
    bis: datetime | None
    ust_pct: float
    jahre: dict[tuple[int, int], Stufen | None]


def _minute(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:5])


def _im_fenster(fenster: str, minute: int) -> bool:
    for teil in filter(None, fenster.split("|")):
        von, bis = (_minute(t) for t in teil.split("-"))
        if von < bis and von <= minute < bis:
            return True
        if von > bis and (minute >= von or minute < bis):
            return True
    return False


def _stufen(abschnitte: tuple[Abschnitt, ...], at: datetime) -> tuple[Stufen | None, float]:
    """Die Stufen des Quartals, in dem ``at`` liegt, samt USt-Faktor; ``None`` ohne Wahl, Daten oder ausgesetzt."""
    for a in abschnitte:
        if (a.von is not None and at < a.von) or (a.bis is not None and at >= a.bis):
            continue
        lokal = at.astimezone(_BERLIN)
        # Fehlt ein Jahr, gilt das jüngste ältere weiter.
        jahr = max((j for j, _ in a.jahre if j <= lokal.year), default=None)
        stufen = a.jahre.get((jahr, (lokal.month - 1) // 3 + 1)) if jahr is not None else None
        return stufen, 1.0 + a.ust_pct / 100.0
    return None, 1.0


def aufschlag_ct_kwh(abschnitte: tuple[Abschnitt, ...], at: datetime) -> float:
    """(Stufe - normale Stufe) x (1 + USt) der Viertelstunde ab ``at``; 0 ohne Wahl oder Daten."""
    stufen, ust = _stufen(abschnitte, at)
    if stufen is None:
        return 0.0
    lokal = at.astimezone(_BERLIN)
    minute = lokal.hour * 60 + lokal.minute
    if _im_fenster(stufen.ht_fenster, minute):
        return (stufen.ht_ct - stufen.st_ct) * ust
    if _im_fenster(stufen.nt_fenster, minute):
        return (stufen.nt_ct - stufen.st_ct) * ust
    return 0.0


def in_guenstigster_stufe(abschnitte: tuple[Abschnitt, ...], at: datetime, *, sonst_normal: bool) -> bool:
    """Liegt ``at`` in der billigsten Stufe seines Quartals? Ohne günstige Stufe zählt die normale nur mit
    ``sonst_normal``."""
    stufen, ust = _stufen(abschnitte, at)
    tief = min(0.0, (stufen.nt_ct - stufen.st_ct) * ust) if stufen is not None and stufen.nt_fenster else 0.0
    if tief == 0.0 and not sonst_normal:
        return False
    return aufschlag_ct_kwh(abschnitte, at) <= tief + 1e-9


def eigene_jahre(eigen: dict) -> dict[tuple[int, int], Stufen | None]:
    stufen = Stufen(float(eigen["htCt"]), float(eigen["stCt"]), float(eigen["ntCt"]),
                    eigen["htFenster"], eigen["ntFenster"])
    return {(0, q): stufen if q in eigen["quartale"] else None for q in (1, 2, 3, 4)}


def load_modul3(dsn: str, site_id: UUID | None = None) -> dict[UUID, tuple[Abschnitt, ...]]:
    """Je Anlage die Zeiträume mit Modul 3, die noch nicht vorbei sind. Anlagen, die es nie gewählt haben, fehlen;
    eine Anlage mit nur früherer Wahl steht ohne Zeiträume drin."""
    import psycopg  # lazy: optional [db] extra

    try:
        with psycopg.connect(dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT site_id,
                       CASE WHEN von = '-infinity' THEN NULL ELSE von END,
                       CASE WHEN bis = 'infinity' THEN NULL ELSE bis END,
                       COALESCE(ust_pct, 19), modul3_netzbetreiber_id, modul3_eigen::text
                  FROM anlage_preiszeitraum
                 WHERE modul3 AND bis > now() - interval '2 days'
                   AND (%(site_id)s::uuid IS NULL OR site_id = %(site_id)s::uuid)
                 ORDER BY site_id, von
                """,
                {"site_id": str(site_id) if site_id is not None else None},
            )
            fassungen = cur.fetchall()
            # Auch aufgehobene Fassungen: sonst verschwände eine von Anfang an zurückgenommene Wahl.
            cur.execute(
                """
                SELECT DISTINCT site_id FROM anlage_preisfassung
                 WHERE modul3 AND (%(site_id)s::uuid IS NULL OR site_id = %(site_id)s::uuid)
                """,
                {"site_id": str(site_id) if site_id is not None else None},
            )
            je_gewaehlt = [r[0] for r in cur.fetchall()]
            betreiber = sorted({str(r[4]) for r in fassungen if r[4] is not None and r[5] is None})
            netz: dict[str, dict[tuple[int, int], Stufen | None]] = {}
            if betreiber:
                cur.execute(
                    """
                    SELECT netz_betreiber_id, jahr, quartal, aktiv, ht_ct, st_ct, nt_ct, ht_fenster, nt_fenster
                      FROM netz_modul3 WHERE netz_betreiber_id = ANY (%s::uuid[])
                    """,
                    (betreiber,),
                )
                for (nb, jahr, quartal, aktiv, ht, st, nt, ht_f, nt_f) in cur.fetchall():
                    netz.setdefault(str(nb), {})[(jahr, quartal)] = (
                        Stufen(float(ht), float(st), float(nt), ht_f, nt_f) if aktiv else None
                    )
    except (psycopg.errors.UndefinedTable, psycopg.errors.UndefinedColumn):
        # Der Optimierer kann vor der Migration der api ausgerollt sein; dann gibt es noch keine Wahl.
        logger.warning("netzentgelt_modul3.schema_fehlt", exc_info=True)
        return {}
    result: dict[UUID, list[Abschnitt]] = {sid: [] for sid in je_gewaehlt}
    for (sid, von, bis, ust, nb, eigen) in fassungen:
        jahre = eigene_jahre(json.loads(eigen)) if eigen is not None else netz.get(str(nb), {})
        if jahre:
            result.setdefault(sid, []).append(Abschnitt(von, bis, float(ust), jahre))
    return {sid: tuple(a) for sid, a in result.items()}
