"""Zeitvariables Netzentgelt (§ 14a EnWG, Modul 3) je Netzbetreiber.

Quelle: Par14a-Database (the78mole), CC BY 4.0, https://github.com/the78mole/Par14a-Database - je Jahr eine SQLite-Datei
als Release-Anhang mit SHA-256. Übernommen werden nur die Modul-3-Werte; geändert wird nur die Form: Zeitfenster je
Quartal und Stufe zu einer Zeile zusammengefasst, nicht genannte Quartale als ausgesetzt gespeichert.

Die Preise sind netto. Ein Netzbetreiber-Jahr, das die Prüfung nicht besteht, wird nicht gespeichert: dann gilt der
zuvor gespeicherte Stand weiter.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import sqlite3
import tempfile
from contextlib import closing
from dataclasses import dataclass
from typing import Callable, Mapping

logger = logging.getLogger("voltpilot.market_data.netzentgelt_modul3")

DEFAULT_BASE_URL = "https://github.com/the78mole/Par14a-Database/releases/download"
#: Die Datei eines Jahres ist wenige MB groß; alles weit darüber ist nicht diese Datei.
MAX_BYTES = 50 * 1024 * 1024
QUARTALE = (1, 2, 3, 4)
_ZEIT = re.compile(r"^([01]\d|2[0-3]):(00|15|30|45)$")


@dataclass(frozen=True)
class Quartal:
    jahr: int
    quartal: int
    aktiv: bool
    ht_ct: float
    st_ct: float
    nt_ct: float
    ht_fenster: str
    nt_fenster: str


@dataclass(frozen=True)
class Preisblatt:
    vnb_id: str
    name: str
    status: str
    url: str | None
    quartale: tuple[Quartal, ...]


@dataclass(frozen=True)
class Datenstand:
    jahr: int
    stand: str
    preisblaetter: tuple[Preisblatt, ...]
    #: Netzbetreiber, deren Werte die Prüfung nicht bestanden haben: (Name, Grund).
    abgelehnt: tuple[tuple[str, str], ...]


def _fenster(zeiten: list[tuple[str, str]]) -> tuple[str, set[int]]:
    """Die Fenster als ``"17:00-21:00|…"`` und die belegten Viertelstunden; ``ValueError``, wenn unbrauchbar."""
    texte: list[str] = []
    belegt: set[int] = set()
    for von, bis in sorted(zeiten):
        if bis == "00:00":
            bis = "24:00"
        if not _ZEIT.match(von) or not (bis == "24:00" or _ZEIT.match(bis)):
            raise ValueError(f"Zeitfenster {von}-{bis} nicht im 15-Minuten-Raster")
        start = int(von[:2]) * 4 + int(von[3:]) // 15
        ende = int(bis[:2]) * 4 + int(bis[3:]) // 15
        if start == ende % 96:
            raise ValueError(f"Zeitfenster {von}-{bis} ist leer oder der ganze Tag")
        # Ein Ende vor dem Beginn reicht über Mitternacht.
        slots = set(range(start, ende)) if start < ende else set(range(start, 96)) | set(range(ende))
        if slots & belegt:
            raise ValueError(f"Zeitfenster {von}-{bis} überschneidet sich")
        belegt |= slots
        texte.append(f"{von}-{bis}")
    return "|".join(texte), belegt


def _quartale(jahr: int, ht: float, st: float, nt: float, aktiv_text: str | None,
              zeilen: list[tuple[int, str, str, str]]) -> tuple[Quartal, ...]:
    if not ht >= st >= nt >= 0 or ht > 999:
        raise ValueError(f"Stufen nicht teuer >= normal >= günstig: {ht}/{st}/{nt}")
    if aktiv_text and aktiv_text.strip():
        aktiv = {int(teil) for teil in aktiv_text.split(",")}
    else:
        aktiv = {quartal for quartal, *_ in zeilen}
    if not aktiv or not aktiv <= set(QUARTALE):
        raise ValueError(f"aktive Quartale unbrauchbar: {aktiv_text!r}")
    ergebnis = []
    for quartal in QUARTALE:
        ht_text, ht_slots = _fenster([(v, b) for q, s, v, b in zeilen if q == quartal and s == "HT"])
        nt_text, nt_slots = _fenster([(v, b) for q, s, v, b in zeilen if q == quartal and s == "NT"])
        if ht_slots & nt_slots:
            raise ValueError(f"teures und günstiges Fenster überschneiden sich in Quartal {quartal}")
        if quartal in aktiv and not ht_slots and not nt_slots:
            raise ValueError(f"aktives Quartal {quartal} ohne Zeitfenster")
        ergebnis.append(Quartal(jahr, quartal, quartal in aktiv, ht, st, nt, ht_text, nt_text))
    return tuple(ergebnis)


def lesen(pfad: str, jahr: int) -> Datenstand:
    """Die Modul-3-Werte eines Jahres aus der SQLite-Datei."""
    with closing(sqlite3.connect(f"file:{pfad}?mode=ro", uri=True)) as db:
        meta = dict(db.execute("SELECT schluessel, wert FROM meta"))
        zeiten: dict[str, list[tuple[int, str, str, str]]] = {}
        for vnb_id, quartal, stufe, von, bis in db.execute(
                "SELECT vnb_id, quartal, stufe, von, bis FROM m3_zeitfenster WHERE jahr = ?", (jahr,)):
            zeiten.setdefault(vnb_id, []).append((quartal, stufe, von, bis))
        blaetter: list[Preisblatt] = []
        abgelehnt: list[tuple[str, str]] = []
        for vnb_id, name, status, url, ht, st, nt, aktiv in db.execute(
                "SELECT p.vnb_id, v.name, p.status, p.preisblatt_url, p.m3_ht_ct_kwh, p.m3_st_ct_kwh, "
                "p.m3_nt_ct_kwh, p.m3_quartale_aktiv FROM preisblatt p JOIN vnb v ON v.vnb_id = p.vnb_id "
                "WHERE p.jahr = ? AND p.m3_st_ct_kwh IS NOT NULL ORDER BY v.name", (jahr,)):
            try:
                if status not in ("vorlaeufig", "endgueltig"):
                    raise ValueError(f"Status {status!r}")
                if ht is None or nt is None:
                    raise ValueError("nicht alle drei Stufen")
                name = name.strip()
                if not name or len(name) > 160:
                    raise ValueError("Name unbrauchbar")
                quartale = _quartale(jahr, round(ht, 3), round(st, 3), round(nt, 3), aktiv,
                                     zeiten.get(vnb_id, []))
            except ValueError as fehler:
                abgelehnt.append((name, str(fehler)))
                continue
            blaetter.append(Preisblatt(vnb_id, name, status, url, quartale))
    return Datenstand(jahr, meta.get("version", "unbekannt"), tuple(blaetter), tuple(abgelehnt))


def _http_get(url: str) -> tuple[int, bytes]:
    import requests  # lazy: keeps import-time/test-time dependency-free

    response = requests.get(url, timeout=60)
    return response.status_code, response.content


def laden(jahr: int, env: Mapping[str, str], get: Callable[[str], tuple[int, bytes]] = _http_get) -> Datenstand | None:
    """Lädt und prüft die Datei eines Jahres; ``None``, wenn es für das Jahr noch keine gibt."""
    basis = env.get("PAR14A_BASE_URL", "").strip() or DEFAULT_BASE_URL
    url = f"{basis}/daten-{jahr}/par14a_{jahr}.sqlite"
    status, daten = get(url)
    if status == 404:
        return None
    if status != 200 or len(daten) > MAX_BYTES:
        raise RuntimeError(f"{url}: HTTP {status}, {len(daten)} Bytes")
    status, summe = get(url + ".sha256")
    if status != 200 or summe.split()[:1] != [hashlib.sha256(daten).hexdigest().encode()]:
        raise RuntimeError(f"{url}: Prüfsumme stimmt nicht")
    with tempfile.TemporaryDirectory() as ordner:
        pfad = os.path.join(ordner, f"par14a_{jahr}.sqlite")
        with open(pfad, "wb") as datei:
            datei.write(daten)
        return lesen(pfad, jahr)


def speichern(dsn: str, stand: Datenstand) -> int:
    """Schreibt Netzbetreiber und Quartale; gibt die Zahl der geänderten Quartalszeilen zurück.

    Ein Netzbetreiber wird über seine Kennung der Quelle wiedergefunden, beim ersten Mal über den Namen (so bekommt
    ein von Hand angelegter keinen Zwilling).
    """
    import psycopg

    geaendert = 0
    with psycopg.connect(dsn) as conn, conn.cursor() as cur:
        cur.execute("SELECT to_regclass('netz_modul3')")
        if cur.fetchone()[0] is None:
            logger.warning("netz_modul3 fehlt noch (Migration der API ausstehend)", extra={"context": {}})
            return 0
        cur.execute("SELECT id, lower(name), par14a_vnb_id FROM netz_betreiber")
        zeilen = cur.fetchall()
        nach_kennung = {kennung: nb for nb, _, kennung in zeilen if kennung}
        nach_name = {name: (nb, kennung) for nb, name, kennung in zeilen}
        for blatt in stand.preisblaetter:
            nb = nach_kennung.get(blatt.vnb_id)
            if nb is None:
                gleich = nach_name.get(blatt.name.lower())
                if gleich is None:
                    cur.execute(
                        "INSERT INTO netz_betreiber (name, created_by, par14a_vnb_id) VALUES (%s, 'par14a', %s) "
                        "RETURNING id", (blatt.name, blatt.vnb_id))
                    nb = cur.fetchone()[0]
                    nach_name[blatt.name.lower()] = (nb, blatt.vnb_id)
                elif gleich[1] is None:
                    nb = gleich[0]
                    cur.execute("UPDATE netz_betreiber SET par14a_vnb_id = %s WHERE id = %s", (blatt.vnb_id, nb))
                    nach_name[blatt.name.lower()] = (nb, blatt.vnb_id)
                else:
                    logger.warning("Netzbetreiber-Name doppelt",
                                   extra={"context": {"name": blatt.name, "vnb_id": blatt.vnb_id}})
                    continue
                nach_kennung[blatt.vnb_id] = nb
            for q in blatt.quartale:
                werte = (q.aktiv, q.ht_ct, q.st_ct, q.nt_ct, q.ht_fenster, q.nt_fenster, blatt.status)
                cur.execute(
                    "INSERT INTO netz_modul3 AS m (netz_betreiber_id, jahr, quartal, aktiv, ht_ct, st_ct, nt_ct, "
                    "ht_fenster, nt_fenster, status, stand, preisblatt_url) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
                    "ON CONFLICT (netz_betreiber_id, jahr, quartal) DO UPDATE SET aktiv = EXCLUDED.aktiv, "
                    "ht_ct = EXCLUDED.ht_ct, st_ct = EXCLUDED.st_ct, nt_ct = EXCLUDED.nt_ct, "
                    "ht_fenster = EXCLUDED.ht_fenster, nt_fenster = EXCLUDED.nt_fenster, status = EXCLUDED.status, "
                    "stand = EXCLUDED.stand, preisblatt_url = EXCLUDED.preisblatt_url, geladen_am = now() "
                    # Ein endgültiges Preisblatt ersetzt ein vorläufiges, nie umgekehrt.
                    "WHERE NOT (m.status = 'endgueltig' AND EXCLUDED.status = 'vorlaeufig') AND "
                    "(m.aktiv, m.ht_ct, m.st_ct, m.nt_ct, m.ht_fenster, m.nt_fenster, m.status) IS DISTINCT FROM "
                    "(EXCLUDED.aktiv, EXCLUDED.ht_ct, EXCLUDED.st_ct, EXCLUDED.nt_ct, EXCLUDED.ht_fenster, "
                    "EXCLUDED.nt_fenster, EXCLUDED.status)",
                    (nb, q.jahr, q.quartal, *werte, stand.stand, blatt.url))
                geaendert += cur.rowcount
    return geaendert


def aktualisieren(env: Mapping[str, str], jahr: int, dsn: str | None,
                  get: Callable[[str], tuple[int, bytes]] = _http_get) -> str:
    """Das laufende und das folgende Jahr holen und (mit ``dsn``) speichern."""
    teile = []
    for ziel in (jahr, jahr + 1):
        stand = laden(ziel, env, get)
        if stand is None:
            # Für das laufende Jahr ist das eine Lücke; das Folgejahr erscheint erst im Herbst.
            (logger.warning if ziel == jahr else logger.info)(
                "Par14a-Database: kein Datenstand", extra={"context": {"jahr": ziel}})
            teile.append(f"{ziel}: keine Daten")
            continue
        for name, grund in stand.abgelehnt:
            logger.warning("Par14a-Database: Netzbetreiber nicht übernommen",
                           extra={"context": {"jahr": ziel, "name": name, "grund": grund}})
        zeilen = speichern(dsn, stand) if dsn else 0
        teile.append(f"{ziel}: {len(stand.preisblaetter)} Netzbetreiber (Stand {stand.stand}), "
                     f"{len(stand.abgelehnt)} abgelehnt, {zeilen} Quartale geändert")
    return "voltpilot-market-data: Netzentgelt Modul 3 - " + "; ".join(teile)
