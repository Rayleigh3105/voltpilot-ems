"""Stör- und Zustandswörter: docs/contracts/v2/geraete-stoerung.json gegen den Katalog und die Klartext-Tabelle.

Absicht (Teil "geraet-stoerungen"): die Box liest die Wörter nur lesend, im 60-Sekunden-Takt und unter
120 Werten je Minute; die Tabelle der API kennt zu jedem Wort des Vertrags eine Familie mit Herkunft,
und zu den Huawei-Wörtern steht die Quelle des Abgleichs im Katalog.
"""
from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
CONTRACT = json.loads((REPO / "docs/contracts/v2/geraete-stoerung.json").read_text(encoding="utf-8"))
TABLE = json.loads((REPO / "services/api/src/main/resources/geraetemeldungen/tabelle.json").read_text(encoding="utf-8"))
BUDGET = json.loads((REPO / "docs/contracts/v2/measurement-budget-vectors.json").read_text(encoding="utf-8"))
CATALOG = json.loads((ROOT / "dist" / f"measurement-point-catalog-{(ROOT / 'VERSION').read_text().strip()}.json").read_text())
POINTS = {p["point_key"]: p for p in CATALOG["points"]}
RUNTIME = json.loads((ROOT / "sources/builtin/inverter-runtime.json").read_text(encoding="utf-8"))


class GeraeteStoerungTest(unittest.TestCase):
    def test_every_word_exists_as_a_readable_state_or_bitfield_point_within_the_takt(self) -> None:
        for w in CONTRACT["woerter"]:
            with self.subTest(punkt=w["punkt"]):
                point = POINTS[w["punkt"]]
                self.assertEqual(point["aggregation_kind"], w["art"])
                self.assertEqual(point["family"], w["katalog_familie"])
                self.assertTrue(point["readable"])
                self.assertLessEqual(point["min_cadence_s"], w["takt_s"])
                self.assertEqual(point["value_type"][-2:], str(w["breite_bit"]))

    def test_the_budget_limit_of_the_contract_is_the_one_of_the_box(self) -> None:
        self.assertEqual(CONTRACT["weiche_grenze_je_minute"], BUDGET["limits"]["samples_soft"])
        self.assertEqual(CONTRACT["takt_s"], 60)

    def test_the_table_has_a_family_with_origin_for_every_word_and_no_word_the_contract_lacks(self) -> None:
        vertrag = {(w["familie"], w.get("tabelle_wort", w["wort"])) for w in CONTRACT["woerter"]}
        tabelle = {(f, name) for f, fam in TABLE["familien"].items() for name in fam["woerter"]}
        self.assertEqual(vertrag, tabelle)
        for f, fam in TABLE["familien"].items():
            with self.subTest(familie=f):
                self.assertGreater(len(fam["herkunft"]), 40)

    def test_every_table_entry_names_title_cause_next_step_and_a_known_severity(self) -> None:
        for f, fam in TABLE["familien"].items():
            for name, wort in fam["woerter"].items():
                for code, e in wort["codes"].items():
                    with self.subTest(familie=f, wort=name, code=code):
                        self.assertTrue(code.isdigit())
                        for feld in ("hersteller", "titel", "ursache", "schritt"):
                            self.assertTrue(e[feld].strip(), feld)
                        self.assertIn(e["lage"], {"ok", "hinweis", "stoerung"})

    def test_huawei_words_carry_the_source_of_the_comparison_in_the_catalog(self) -> None:
        familie = next(f for f in RUNTIME["families"] if f["family"] == "huawei_sun2000_luna")
        for quelle in ("V3.0", "SUN2000MB", "32008", "32089"):
            self.assertIn(quelle, familie["source_revision"])
        for punkt, adresse in (("alarm-1", 32008), ("alarm-2", 32009), ("alarm-3", 32010), ("device-status", 32089)):
            self.assertEqual(POINTS[f"huawei_sun2000_luna.{punkt}"]["address"]["registers"], [adresse])


    def test_every_easygen_entry_is_a_message_of_the_manual_sheet_with_its_manual_text(self) -> None:
        quelle = json.loads((REPO / "docs/contracts/v2/geraete-stoerung-easygen-quelle.json").read_text(encoding="utf-8"))
        blatt = {m["id"]: m["text"] for m in quelle["meldungen"]}
        codes = TABLE["familien"]["easygen"]["woerter"]["fehler"]["codes"]
        self.assertEqual({int(c) for c in codes}, set(blatt))
        for code, e in codes.items():
            with self.subTest(code=code):
                self.assertEqual(e["hersteller"], blatt[int(code)])


if __name__ == "__main__":
    unittest.main()