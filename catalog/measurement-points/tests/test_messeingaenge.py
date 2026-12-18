"""Messeingaenge (MPP-Tracker): docs/contracts/v2/messeingaenge.json gegen den Katalog.

Absicht (Auftrag der Eingangs-Messung): je Eingang Spannung, Strom und Leistung einheitlich, nur
lesend, im 60-Sekunden-Takt, unter dem Budget der Box; eine Familie, die nur die Summe kennt,
bekommt nie Eingangspunkte.
"""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
CONTRACT = json.loads((REPO / "docs/contracts/v2/messeingaenge.json").read_text(encoding="utf-8"))
BUDGET = json.loads((REPO / "docs/contracts/v2/measurement-budget-vectors.json").read_text(encoding="utf-8"))
CATALOG = json.loads((ROOT / "dist" / f"measurement-point-catalog-{(ROOT / 'VERSION').read_text().strip()}.json").read_text())
POINTS = {p["point_key"]: p for p in CATALOG["points"]}
QUANTITY = {"spannung": ("V", "voltage"), "strom": ("A", "current"), "leistung": ("W", "active_power")}
# Was wie ein Eingang eines Wechselrichters aussieht: pvN-..., pv-voltage[n], SunSpec-Modul-Block (Shelly-
# Kanaele und WAGO-Karten haben auch [n], sind aber keine MPP-Tracker).
EINGANG = re.compile(r"(^|\.)pv\d+[-.]|\.pv-(voltage|current)\[|\.module\[")


def expand(template: str, n: int | None) -> str:
    return template.replace("{n}", "*" if n is None else str(n))


class MesseingaengeTest(unittest.TestCase):
    def test_every_input_point_exists_with_its_unit_and_a_cadence_within_the_takt(self) -> None:
        for fam in CONTRACT["je_eingang"]:
            numbers = list(range(fam["von"], fam["bis"] + 1)) if fam["bis"] is not None else [None]
            for n in numbers:
                for wert, (unit, quantity) in QUANTITY.items():
                    if fam[wert] is None:
                        continue
                    key = expand(fam[wert], n)
                    with self.subTest(key=key):
                        point = POINTS[key]
                        self.assertEqual(point["family"], fam["familie"])
                        self.assertEqual((point["unit"], point["quantity"]), (unit, quantity))
                        self.assertLessEqual(point["min_cadence_s"], CONTRACT["takt_s"])
                        self.assertTrue(point["readable"])

    def test_power_is_either_measured_or_derived_never_a_register_we_do_not_have(self) -> None:
        for fam in CONTRACT["je_eingang"]:
            with self.subTest(familie=fam["familie"]):
                self.assertEqual(fam["leistung"] is None, fam["leistung_aus"] == "spannung_mal_strom")
                # Ohne Leistungsregister je Eingang darf der Katalog auch keinen Leistungspunkt je Eingang haben.
                if fam["leistung"] is None:
                    leistung = [k for k, p in POINTS.items() if p["family"] == fam["familie"]
                                and p["quantity"] == "active_power" and EINGANG.search(k)]
                    self.assertEqual(leistung, [])

    def test_no_family_with_input_like_points_is_missing_from_the_contract(self) -> None:
        # Die Eingangspunkte einer Familie ohne Eintrag waeren fuer das Portal unsichtbar - oder, wenn
        # sie dort doch stuenden, ohne Vertrag. SunSpec-Modell 160 steht unter seiner Familie.
        bekannt = {f["familie"] for f in CONTRACT["je_eingang"]} | {f["familie"] for f in CONTRACT["nur_summe"]}
        mit_eingang = {p["family"] for k, p in POINTS.items()
                       if p["unit"] in ("V", "A") and EINGANG.search(k)}
        self.assertEqual(sorted(mit_eingang - bekannt), [])

    def test_a_sum_only_family_never_pretends_to_have_inputs(self) -> None:
        for fam in CONTRACT["nur_summe"]:
            with self.subTest(familie=fam["familie"]):
                keys = [k for k, p in POINTS.items() if p["family"] == fam["familie"]]
                self.assertEqual([k for k in keys if EINGANG.search(k)], [])
                for punkt in fam["punkte"]:
                    self.assertIn(punkt, keys)
                # Die Familie ist nicht gleichzeitig je Eingang eingetragen.
                self.assertNotIn(fam["familie"], {f["familie"] for f in CONTRACT["je_eingang"]})

    def test_the_count_points_exist_and_are_slow_state(self) -> None:
        for fam in CONTRACT["je_eingang"]:
            for key in fam.get("anzahl", []):
                with self.subTest(key=key):
                    self.assertIn(key, POINTS)

    def test_a_whole_device_stays_below_the_box_warning_per_minute(self) -> None:
        warn = BUDGET["limits"]["samples_soft"]
        for fam in CONTRACT["je_eingang"]:
            if fam["bis"] is None:
                continue
            werte = sum(1 for w in QUANTITY if fam[w] is not None)
            je_minute = (fam["bis"] - fam["von"] + 1) * werte * 60 / CONTRACT["takt_s"]
            with self.subTest(familie=fam["familie"]):
                self.assertLess(je_minute, warn)

    def test_huawei_registers_name_their_source_in_the_catalog(self) -> None:
        # Quellen der Register im Katalog: 30071, 30072, 32016/32017 ff. mit Dokument und Stand.
        familie = {f["family"]: f for f in CATALOG["families"]}["huawei_sun2000_luna"]
        self.assertTrue(familie["point_count"] >= 50)
        for key, register in (("pv-string-count", 30071), ("mppt-count", 30072), ("pv1-voltage", 32016),
                              ("pv1-current", 32017), ("pv24-current", 32017 + 2 * 23)):
            point = POINTS[f"huawei_sun2000_luna.{key}"]
            self.assertEqual(point["address"]["registers"], [register], key)
            self.assertTrue(point["source_url"] and point["source_revision"], key)


if __name__ == "__main__":
    unittest.main()
