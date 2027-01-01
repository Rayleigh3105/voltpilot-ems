"""Import des zeitabhängigen Netzentgelts (§ 14a Modul 3).

Intent: Auftrag VOE-635 - die Par14a-Database holen, prüfen (teuer >= normal >= günstig, 15-Minuten-Raster,
Mitternacht) und je Netzbetreiber, Jahr und Quartal speichern; ausgesetzte Quartale zählen als normal.
"""

from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

import pytest

from voltpilot_market_data import netzentgelt_modul3 as modul3

AUSZUG = Path(__file__).parent / "fixtures" / "par14a_2027_auszug.sql"


def _datei(tmp_path: Path, aenderung: str = "") -> Path:
    pfad = tmp_path / "par14a_2027.sqlite"
    db = sqlite3.connect(pfad)
    db.executescript(AUSZUG.read_text(encoding="utf-8") + aenderung)
    db.commit()
    db.close()
    return pfad


def _blatt(stand, name):
    return next(b for b in stand.preisblaetter if b.name == name)


def test_uebernimmt_die_stufen_und_fenster_vom_preisblatt(tmp_path):
    stand = modul3.lesen(str(_datei(tmp_path)), 2027)

    assert stand.stand == "2026-12-29+ba77298"
    assert stand.abgelehnt == ()
    nergie = _blatt(stand, "N-ERGIE Netz GmbH")
    assert nergie.status == "vorlaeufig"
    assert [(q.quartal, q.aktiv, q.ht_ct, q.st_ct, q.nt_ct) for q in nergie.quartale] == [
        (n, True, 10.78, 5.39, 2.06) for n in (1, 2, 3, 4)
    ]
    assert nergie.quartale[0].ht_fenster == "17:00-21:00"
    assert nergie.quartale[0].nt_fenster == "00:00-06:00|11:00-15:00|23:00-24:00"


def test_nicht_genannte_quartale_sind_ausgesetzt(tmp_path):
    bayernwerk = _blatt(modul3.lesen(str(_datei(tmp_path)), 2027), "Bayernwerk Netz GmbH")

    assert [q.aktiv for q in bayernwerk.quartale] == [False, True, True, False]
    assert bayernwerk.quartale[0].ht_fenster == ""


def test_fenster_ueber_mitternacht_bleibt_ein_fenster(tmp_path):
    blatt = _blatt(modul3.lesen(str(_datei(tmp_path)), 2027), "Stadtwerke Ludwigsfelde GmbH")

    assert blatt.quartale[0].nt_fenster == "23:00-06:45"


@pytest.mark.parametrize(
    "aenderung",
    [
        "UPDATE preisblatt SET m3_ht_ct_kwh = 2.0 WHERE vnb_id = '479';",
        "UPDATE m3_zeitfenster SET bis = '21:10' WHERE vnb_id = '479' AND stufe = 'HT';",
        "UPDATE m3_zeitfenster SET bis = '18:00' WHERE vnb_id = '479' AND von = '11:00';",
    ],
    ids=["teuer-unter-normal", "neben-dem-raster", "fenster-ueberschneiden-sich"],
)
def test_ein_unstimmiges_preisblatt_wird_nicht_uebernommen(tmp_path, aenderung):
    stand = modul3.lesen(str(_datei(tmp_path, aenderung)), 2027)

    assert [name for name, _ in stand.abgelehnt] == ["N-ERGIE Netz GmbH"]
    assert {b.name for b in stand.preisblaetter} == {"Bayernwerk Netz GmbH", "Stadtwerke Ludwigsfelde GmbH"}


def _release(tmp_path, summe=None):
    daten = _datei(tmp_path).read_bytes()
    summe = summe or hashlib.sha256(daten).hexdigest()
    basis = f"{modul3.DEFAULT_BASE_URL}/daten-2027/par14a_2027.sqlite"
    antworten = {basis: (200, daten), basis + ".sha256": (200, f"{summe}  par14a_2027.sqlite\n".encode())}
    return lambda url: antworten.get(url, (404, b""))


def test_laedt_das_release_eines_jahres_und_meldet_ein_fehlendes(tmp_path):
    get = _release(tmp_path)

    assert len(modul3.laden(2027, {}, get).preisblaetter) == 3
    assert modul3.laden(2028, {}, get) is None


def test_eine_falsche_pruefsumme_bricht_ab(tmp_path):
    with pytest.raises(RuntimeError, match="Prüfsumme"):
        modul3.laden(2027, {}, _release(tmp_path, summe="0" * 64))
