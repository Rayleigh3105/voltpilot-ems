"""Kundenbereich „beendet": die Python-Schreiber lassen ihn aus (UEMS AP-20, E10 = A).

Prognose, Wetter, Bewertung und Optimierer lesen ihre Anlagenliste einmal je
Zyklus und schreiben danach je Anlage in Tabellen OHNE Fremdschlüssel auf den
Mandanten (``forecast``, ``forecast_model_state``, ``forecast_accuracy``,
``plan_accuracy``, ``weather_forecast``, ``schedule``, ``site_plan_run``,
``entity_plan_slot``). Zwei Schichten, beide nötig:

* **Anlagenliste:** jede Liste, aus der ein Zyklus schreibt, verbindet ``site``
  mit ``tenant t`` und filtert :data:`NICHT_BEENDET`. Ein beendeter Bereich
  bekommt keine Prognose, kein Wetter, keine Bewertung und keinen Plan.
* **Schreibsperre:** :func:`lebenden_bereich_sperren` steht in jeder
  Schreibtransaktion VOR den INSERTs; die INSERTs bleiben, wie sie waren. Sie
  nimmt ``FOR KEY SHARE`` auf die Mandantenzeile (dieselbe Sperre, die ein
  Fremdschlüssel beim Einfügen nimmt, dasselbe Muster wie die Rollups in
  api ``V20260926004700``) und hält sie bis zum Commit:

  - Zyklus sperrt zuerst: der Löschzug wartet an seiner ersten Sperre
    (``KundenbereichLoeschung.Wache#vorDemAbbau``, ``FOR UPDATE``) bis zum
    Commit und löscht die frischen Zeilen mit.
  - Löschzug sperrt zuerst: ``SKIP LOCKED`` -> ``False``, ohne zu warten.
  - Löschzug hat committet, oder der Bereich ist beendet (auch mitten im
    Zyklus): keine Zeile -> ``False``.

  Ohne die Sperre legte ein Zyklus, der seine Liste vor dem Löschzug las,
  nach dessen Commit Zeilen des gelöschten Bereichs an, die der Löschnachweis
  nicht sieht. Eine Sperre je Transaktion statt einer Unterabfrage je INSERT:
  ein Plan sind mehrere Anweisungen (Lauf + Slots, 192 Zeilen per
  ``executemany``) - EINE Entscheidung gilt für alle, nie ein halber Plan.

``beendet_am`` wird über ``to_jsonb`` gelesen: vor der api-Migration
``V20260925170000`` gibt es die Spalte nicht, und genau das heißt „kein
Bereich beendet" (Muster ``voltpilot_optimization.inputs.load_grenzblaetter``).
Im Cluster starten die Dienste nicht erst nach der api.
"""

from __future__ import annotations

#: Bedingung für ``tenant t`` in einer Anlagenliste: der Bereich ist nicht beendet.
NICHT_BEENDET = "(to_jsonb(t) ->> 'beendet_am') IS NULL"

_SPERRE_SQL = (
    "SELECT 1 FROM tenant t WHERE t.id = %s AND "
    + NICHT_BEENDET
    + " FOR KEY SHARE OF t SKIP LOCKED"
)


def lebenden_bereich_sperren(cur, tenant_id) -> bool:  # noqa: ANN001 - psycopg optional
    """Sperrt die Mandantenzeile bis zum Commit; ``False`` = nichts schreiben.

    ``False`` heißt: der Bereich ist beendet, gelöscht oder gerade im Löschzug
    gesperrt. Der Aufrufer schreibt dann in DIESER Transaktion nichts für ihn.
    """
    cur.execute(_SPERRE_SQL, (str(tenant_id),))
    return cur.fetchone() is not None


# ---------------------------------------------------------------------------
# Module (VOE-156): was der Kunde gebucht hat, entscheidet, was geplant wird.
# ---------------------------------------------------------------------------

#: Derselbe Schalter wie in der api (``voltpilot.module.durchsetzung``); dazu gilt die Umstellung im Portal
#: (:func:`durchsetzung_in_db`). Aus: jede Bedingung unten ist ``TRUE`` und die Abfragen bleiben, wie sie waren.
MODUL_DURCHSETZUNG_ENV = "VOLTPILOT_MODULE_DURCHSETZUNG"

#: Der Tag der Buchung in der Betriebszeit der api (``ModulLage.BETRIEBSZEIT``).
_HEUTE = "(now() AT TIME ZONE 'Europe/Berlin')::date"

#: ``segment`` der Basis Zuhause (``docs/contracts/v2/modul-katalog.json``, ``basen``); der Test
#: ``test_modul_buchung`` bindet diese Werte an den Vertrag.
SEGMENT_ZUHAUSE = "B2C"
#: Entitätstypen, die die Basis Zuhause ohne Modul trägt (Heizstab, Wallbox; ``nach_ziel_regel.in_basis``).
TYPEN_IN_BASIS_ZUHAUSE = ("heating-rod", "wallbox", "ev-charger")
#: Modul je Entitätstyp, wo die Basis es nicht trägt (``nach_ziel_regel.sonst``).
MODUL_JE_TYP = {"heating-rod": "weitere-geraete-regeln", "wallbox": "ladepark", "ev-charger": "ladepark"}
MODUL_ANDERES = "weitere-geraete-regeln"


#: Wie lange ein aus der Datenbank gelesener Schalter gilt (Sekunden). Kurz genug, dass Start und Rücknahme der
#: Umstellung im Portal beim nächsten Takt greifen, lang genug, dass kein Takt die Datenbank je Anlage fragt.
DB_SCHALTER_ALTER_S = 10.0
_db_schalter: dict[str, tuple[float, bool]] = {}


def schalter_vergessen() -> None:
    """Der nächste Aufruf liest den Schalter der Umstellung neu (Tests, nach Start oder Rücknahme)."""
    _db_schalter.clear()


def durchsetzung_in_db(dsn: str) -> bool:
    """Der Schalter der Umstellung im Portal (``modul_umstellung.durchsetzung``, api-Migration
    ``V20261223100000``). Nicht lesbar - Tabelle fehlt, Datenbank gestört - heißt aus: ein Lesefehler
    nimmt keinem Kunden Plan oder Verbraucher."""
    import logging
    import time

    jetzt = time.monotonic()
    gelesen = _db_schalter.get(dsn)
    if gelesen is not None and jetzt - gelesen[0] < DB_SCHALTER_ALTER_S:
        return gelesen[1]
    try:
        import psycopg  # lazy: optional [db] extra

        with psycopg.connect(dsn) as conn:
            zeile = conn.execute("SELECT durchsetzung FROM modul_umstellung WHERE id").fetchone()
        an = bool(zeile and zeile[0])
    except Exception:
        logging.getLogger("voltpilot.forecast.kundenbereich").warning(
            "modul.umstellung_not_readable", exc_info=True
        )
        an = False
    _db_schalter[dsn] = (jetzt, an)
    return an


def durchsetzung_an(env=None, dsn=None) -> bool:  # noqa: ANN001 - mapping
    """Ob fehlende Module greifen: die Umgebung (``VOLTPILOT_MODULE_DURCHSETZUNG``) ODER, mit ``dsn``
    und ohne übergebene ``env``, die Umstellung im Portal. Vorgabe aus; ein ungueltiger Wert faellt laut
    auf, statt still als aus zu gelten."""
    import os

    quelle = os.environ if env is None else env
    roh = quelle.get(MODUL_DURCHSETZUNG_ENV)
    wert = "" if roh is None else str(roh).strip().lower()
    if wert in ("true", "1", "yes", "on"):
        return True
    if wert not in ("", "false", "0", "no", "off"):
        raise ValueError(f"{MODUL_DURCHSETZUNG_ENV} must be a boolean, got {roh!r}")
    return dsn is not None and env is None and durchsetzung_in_db(dsn)


def modul_gebucht(modul: str, tenant_alias: str = "t", *, an: bool | None = None) -> str:
    """SQL-Bedingung: ``tenant_alias`` hat das Modul heute (``endet_am`` zählt noch mit).

    ``modul`` ist eine feste Kennung aus dem Katalog, nie eine Eingabe. Bei
    ausgeschalteter Durchsetzung ``TRUE``.
    """
    if not (durchsetzung_an() if an is None else an):
        return "TRUE"
    return (
        "EXISTS (SELECT 1 FROM tenant_modul m WHERE m.tenant_id = "
        + tenant_alias
        + ".id AND m.modul = '"
        + modul
        + "' AND m.gebucht_ab <= "
        + _HEUTE
        + " AND (m.endet_am IS NULL OR m.endet_am >= "
        + _HEUTE
        + "))"
    )


def verbraucher_im_paket(
    typ_spalte: str, tenant_alias: str = "t", *, an: bool | None = None
) -> str:
    """SQL-Bedingung: das Paket des Kunden trägt einen Verbraucher dieses Entitätstyps.

    Heizstab und Wallbox gehören zur Basis Zuhause, jedes andere Gerät und die
    anderen Basen brauchen das Modul der ``nach_ziel_regel``. Bei
    ausgeschalteter Durchsetzung ``TRUE``.
    """
    if not (durchsetzung_an() if an is None else an):
        return "TRUE"
    in_basis = ", ".join("'" + t + "'" for t in TYPEN_IN_BASIS_ZUHAUSE)
    faelle = " ".join(
        "WHEN '" + typ + "' THEN " + modul_gebucht(modul, tenant_alias, an=True)
        for typ, modul in MODUL_JE_TYP.items()
    )
    return (
        "(("
        + tenant_alias
        + ".segment = '"
        + SEGMENT_ZUHAUSE
        + "' AND "
        + typ_spalte
        + " IN ("
        + in_basis
        + ")) OR CASE "
        + typ_spalte
        + " "
        + faelle
        + " ELSE "
        + modul_gebucht(MODUL_ANDERES, tenant_alias, an=True)
        + " END)"
    )
