"""Der Pruefer als Test (python3 -m unittest discover -s sps/codesys/pruefer) - und der Interpreter
gegen die Rechenregeln, auf die sich der Pruefer verlaesst."""

import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import erzeuger_kopie  # noqa: E402
import pruefe  # noqa: E402
import st  # noqa: E402


def rechne(rumpf: str, deklaration: str = "") -> dict:
    p = st.Projekt()
    quelle = Path(__file__).resolve().parent / "_probe.st"
    quelle.write_text(f"PROGRAM P\nVAR\n{deklaration}\nEND_VAR\n{rumpf}\nEND_PROGRAM\n", encoding="utf-8")
    try:
        p.lade(quelle)
    finally:
        quelle.unlink()
    p.zyklus("P")
    return p.programm("P").werte


class Interpreter(unittest.TestCase):
    def test_schneidet_wie_codesys_beim_speichern(self):
        w = rechne("u := 65535; u := u + 1; i := 32767; i := i + 1; w := DINT_TO_WORD(-950); "
                   "d := DINT_TO_UDINT(-1200);",
                   "u : UINT; i : INT; w : WORD; d : UDINT;")
        self.assertEqual((w["u"], w["i"], w["w"], w["d"]), (0, -32768, 0xFC4A, 0xFFFFFB50))

    def test_zeichen_einer_zeichenkette_als_byte(self):
        w = rechne("s := 'Grün'; b := s[2]; n := LEN(s);", "s : STRING(32); b : BYTE; n : INT;")
        self.assertEqual((w["b"], w["n"]), (0xFC, 4))

    def test_min_max_limit_wie_iec(self):
        w = rechne("a := MIN(5, -3, 7); b := MAX(udi, 2); c := LIMIT(0, 300000, 265000); d := LIMIT(0, -5, 10);",
                   "a : DINT; b : UDINT; c : DINT; d : DINT; udi : UDINT := 9;")
        self.assertEqual((w["a"], w["b"], w["c"], w["d"]), (-3, 9, 265000, 0))

    def test_xor_und_shr_auf_woertern(self):
        w = rechne("c := 16#FFFF; c := c XOR 16#0031; c := SHR(c, 1) XOR 16#A001;", "c : WORD;")
        self.assertEqual(w["c"], ((0xFFFF ^ 0x31) >> 1) ^ 0xA001)

    def test_feldgrenze_ist_ein_fehler(self):
        with self.assertRaises(st.StFehler):
            rechne("a[3] := 1;", "a : ARRAY[0..2] OF WORD;")

    def test_baustein_endet_am_dateiende_wie_im_editor_von_codesys(self):
        with tempfile.TemporaryDirectory() as tmp:
            quelle = Path(tmp) / "F_Drei.st"
            quelle.write_text("(* Kopf *)\nFUNCTION F_Drei : INT\nVAR_INPUT\n    i : INT;  // Zahl\nEND_VAR\n"
                              "F_Drei := i + 3;\n", encoding="utf-8")
            p = st.Projekt()
            p.lade(quelle)
            self.assertEqual(p.pous["F_Drei"].rumpf_text, "F_Drei := i + 3;")
            self.assertEqual(p.pous["F_Drei"].doc.strip(), "Kopf")
            quelle.write_text("FUNCTION F_Drei : INT\nF_Drei := 3;\nEND_PROGRAM\n", encoding="utf-8")
            with self.assertRaises(st.StFehler):
                st.Projekt().lade(quelle)


def falsches_sps(ziel: Path, h: dict) -> Path:
    """Ein Checkout von voltpilot-sps, wie erzeuger_kopie.py ihn liest - gebaut aus der Kopie selbst."""
    bib = ziel / "bibliothek" / "erzeuger"
    bib.mkdir(parents=True)
    for name in h["objekte_der_bibliothek"]:
        if f"{name}.st" in h["dateien"]:
            shutil.copyfile(erzeuger_kopie.KOPIE / f"{name}.st", bib / f"{name}.st")
        else:
            (bib / f"{name}.st").write_text(f"(* {name} *)\n", encoding="utf-8")
    objekte = [n[:-3] for n in h["dateien"]]
    # Koppelbild bis vor GVL_VP_Konst, dahinter das Biogas-Bild; F_VP_BiogasMotorStoerung nennt nur erzeuger_kopie.py
    biogas_ab = objekte.index("GVL_VP_Konst")
    biogas = [o for o in objekte[biogas_ab:] if o not in erzeuger_kopie.VORLAGE_BRAUCHT]
    (ziel / "werkzeuge").mkdir()
    (ziel / "werkzeuge" / "pruefe_koppelbild.py").write_text(
        f"KOPPELBILD_OBJEKTE = {objekte[1:biogas_ab]!r}\nAUS_DER_BIBLIOTHEK = {objekte[:1]!r}\n", encoding="utf-8")
    (ziel / "werkzeuge" / "pruefe_biogasbild.py").write_text(f"OBJEKTE = {biogas!r}\n", encoding="utf-8")
    git = ["git", "-C", str(ziel), "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]
    subprocess.run(["git", "init", "-q", str(ziel)], check=True)
    subprocess.run(git + ["add", "-A"], check=True)
    subprocess.run(git + ["commit", "-qm", "probe"], check=True)
    return ziel


class ErzeugerKopie(unittest.TestCase):
    """Koppelbild und Biogas-Bild kommen aus voltpilot-sps; hier liegen sie nur byte-gleich (erzeuger_kopie.py)."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.kopie = self.tmp / "voltpilot-erzeuger"
        shutil.copytree(erzeuger_kopie.KOPIE, self.kopie)
        for name, wert in (("KOPIE", self.kopie), ("HERKUNFT", self.kopie / "HERKUNFT.json")):
            patcher = mock.patch.object(erzeuger_kopie, name, wert)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_kopie_ist_byte_gleich(self):
        self.assertEqual(erzeuger_kopie.pruefe_kopie(), [])

    def test_geaenderte_oder_fremde_datei_faellt_auf(self):
        fb = self.kopie / "FB_VP_Koppelbild.st"
        fb.write_bytes(fb.read_bytes().replace(b"16#0101", b"16#0100"))
        (self.kopie / "VP_Eigen.st").write_text("(* von Hand *)\n", encoding="utf-8")
        fehler = " ".join(erzeuger_kopie.pruefe_kopie())
        self.assertIn("FB_VP_Koppelbild.st ist nicht mehr byte-gleich", fehler)
        self.assertIn("VP_Eigen.st liegt in voltpilot-erzeuger/", fehler)

    def test_doppelter_name_mit_dieser_bibliothek_faellt_auf(self):
        h = erzeuger_kopie.herkunft()
        h["objekte_der_bibliothek"] = h["objekte_der_bibliothek"] + ["VP_Bit"]
        b = pruefe.Bericht()
        with mock.patch.object(erzeuger_kopie, "herkunft", return_value=h):
            pruefe.pruefe_koppel_kopie(b)
        self.assertTrue(any("VP_Bit" in f for f in b.fehler), b.zeilen)

    def test_gegen_voltpilot_sps_und_nachzug(self):
        h = erzeuger_kopie.herkunft()
        sps = falsches_sps(self.tmp / "voltpilot-sps", h)
        fehler, commit = erzeuger_kopie.vergleiche_mit_sps(sps)
        self.assertEqual(fehler, [])
        # Nachzug: dieselben Dateien in derselben Reihenfolge, derselbe sha256, der Commit des Checkouts
        for alt in self.kopie.glob("*.st"):
            alt.unlink()
        neu = erzeuger_kopie.uebernimm(sps)
        self.assertEqual(neu["commit"], commit)
        self.assertEqual(list(neu["dateien"].items()), list(h["dateien"].items()))
        self.assertEqual(neu["objekte_der_bibliothek"], h["objekte_der_bibliothek"])
        self.assertEqual(json.loads((self.kopie / "HERKUNFT.json").read_text(encoding="utf-8"))["fassung"], h["fassung"])
        # Aendert voltpilot-sps den Baustein, faellt die Kopie auf
        fb = sps / "bibliothek" / "erzeuger" / "FB_VP_Koppelbild.st"
        fb.write_bytes(fb.read_bytes() + b"\n")
        fehler, _ = erzeuger_kopie.vergleiche_mit_sps(sps)
        self.assertTrue(any("FB_VP_Koppelbild.st weicht" in f for f in fehler), fehler)


class Pruefer(unittest.TestCase):
    def test_bibliothek_gegen_die_vektoren(self):
        ausgabe = io.StringIO()
        with redirect_stdout(ausgabe):
            rc = pruefe.main([])
        self.assertEqual(rc, 0, ausgabe.getvalue())


if __name__ == "__main__":
    unittest.main()
