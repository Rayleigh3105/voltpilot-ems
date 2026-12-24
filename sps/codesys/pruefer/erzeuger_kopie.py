"""Koppelbild und Biogas-Bild aus der Bibliothek "VoltPilot Erzeuger" (voltpilot-sps) - hier nur als byte-gleiche Kopie.

    python3 sps/codesys/pruefer/erzeuger_kopie.py                         # Kopie gegen HERKUNFT.json, Exit 1 bei Abweichung
    python3 sps/codesys/pruefer/erzeuger_kopie.py --sps <voltpilot-sps>    # dazu byte-gleich mit einem Checkout von voltpilot-sps
    python3 sps/codesys/pruefer/erzeuger_kopie.py --uebernimm <voltpilot-sps>   # Nachzug: Dateien kopieren, HERKUNFT.json neu

Die einzige gepflegte Quelle von FB_VP_Koppelbild und FB_VP_BiogasBild ist voltpilot-sps bibliothek/erzeuger
(Entscheid EW-13 B, Bibliothek "VoltPilot Erzeuger" ab Fassung 1.1). In voltpilot-ems liegen davon nur die Objekte,
die die zwei Bausteine und die BHKW-Vorlage brauchen, unter sps/codesys/voltpilot-erzeuger/ - Datei fuer Datei
byte-gleich, mit Commit und sha256 in HERKUNFT.json. Wozu:

- pruefe.py fuehrt die Bausteine mit Grundprogramm, Probeprojekt und den Vorlagen gegen die Vertragsvektoren aus
  (koppelbild-vectors.json und biogas-bild-vectors.json liegen hier), auch im Release-Lauf von Edge Light, der kein
  voltpilot-sps hat;
- plcopen.py legt die Objekte in die importierbaren Projektdateien, damit Grundprogramm und Vorlagen ohne die
  installierte Bibliothek uebersetzen.

Wer die Kopie von Hand aendert, macht pruefe.py rot. Geaendert wird in voltpilot-sps; danach hier --uebernimm.
Welche Objekte die Bausteine brauchen, sagt voltpilot-sps selbst: werkzeuge/pruefe_koppelbild.py (KOPPELBILD_OBJEKTE
und AUS_DER_BIBLIOTHEK) und werkzeuge/pruefe_biogasbild.py (OBJEKTE, die Ladeliste des Interpreters dort);
--uebernimm liest die Listen, ohne die Dateien auszufuehren. Dazu kommt, was nur die BHKW-Vorlage hier aufruft
(VORLAGE_BRAUCHT).
"""

from __future__ import annotations

import ast
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
CODESYS = HIER.parent
KOPIE = CODESYS / "voltpilot-erzeuger"
HERKUNFT = KOPIE / "HERKUNFT.json"
# Dateien im Ordner, die nicht aus voltpilot-sps kommen
EIGENE = {"HERKUNFT.json", "README.md"}

SPS_BIBLIOTHEK = Path("bibliothek") / "erzeuger"
SPS_LISTE = Path("werkzeuge") / "pruefe_koppelbild.py"
SPS_BIOGAS_LISTE = Path("werkzeuge") / "pruefe_biogasbild.py"
# F_VP_BiogasMotorStoerung: die BHKW-Vorlage setzt damit die Sammelstoerung des Erzeuger-Bilds; FB_VP_BiogasBild
# selbst ruft sie nicht auf, darum fehlt sie in OBJEKTE (der Ladeliste von pruefe_biogasbild.py).
VORLAGE_BRAUCHT = ["F_VP_BiogasMotorStoerung"]
SPS_KONSTANTEN = SPS_BIBLIOTHEK / "GVL_VP_Konst.st"
# nur lesen: git soll im Checkout von voltpilot-sps nicht einmal den Index auffrischen
GIT_NUR_LESEN = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}


def sha256(pfad: Path) -> str:
    return hashlib.sha256(pfad.read_bytes()).hexdigest()


def herkunft() -> dict:
    return json.loads(HERKUNFT.read_text(encoding="utf-8"))


def dateien() -> list[Path]:
    """Die kopierten .st-Dateien in der Reihenfolge von HERKUNFT.json (= Reihenfolge des Anlegens in CODESYS)."""
    return [KOPIE / name for name in herkunft()["dateien"]]


def fassung_wort(fassung: str) -> int:
    """'1.1' -> 16#0101 (16#HHNN, Koppelbild-Vertrag Quittung Wort 1007 bibliothek)."""
    haupt, neben = (int(x) for x in fassung.split("."))
    return haupt << 8 | neben


def pruefe_kopie() -> list[str]:
    """Abweichungen der Kopie von HERKUNFT.json: fehlende, fremde oder geaenderte Dateien."""
    h = herkunft()
    fehler = []
    da = {p.name for p in KOPIE.iterdir() if p.is_file()} - EIGENE
    for name in sorted(da - set(h["dateien"])):
        fehler.append(f"{name} liegt in voltpilot-erzeuger/, steht aber nicht in HERKUNFT.json")
    for name, soll in h["dateien"].items():
        pfad = KOPIE / name
        if not pfad.exists():
            fehler.append(f"{name} fehlt")
        elif sha256(pfad) != soll:
            fehler.append(f"{name} ist nicht mehr byte-gleich mit voltpilot-sps {h['commit'][:10]} "
                          f"(sha256 {sha256(pfad)[:12]}... statt {soll[:12]}...) - in voltpilot-sps aendern, dann --uebernimm")
    return fehler


def _liste(quelltext: str, name: str, datei: Path) -> list[str]:
    for knoten in ast.parse(quelltext).body:
        if isinstance(knoten, ast.Assign) and any(isinstance(z, ast.Name) and z.id == name for z in knoten.targets):
            return list(ast.literal_eval(knoten.value))
    raise ValueError(f"{datei} hat keine Liste {name}")


def _sps_stand(sps: Path) -> dict:
    """Was voltpilot-sps heute sagt: Objekte der Bausteine, alle Objekte der Bibliothek, Fassung, Commit."""
    text = (sps / SPS_LISTE).read_text(encoding="utf-8")
    objekte = _liste(text, "AUS_DER_BIBLIOTHEK", SPS_LISTE) + _liste(text, "KOPPELBILD_OBJEKTE", SPS_LISTE)
    biogas = _liste((sps / SPS_BIOGAS_LISTE).read_text(encoding="utf-8"), "OBJEKTE", SPS_BIOGAS_LISTE)
    objekte += [o for o in biogas + VORLAGE_BRAUCHT if o not in objekte]
    konst = (sps / SPS_KONSTANTEN).read_text(encoding="utf-8")
    m = re.search(r"BIBLIOTHEK_FASSUNG\s*:\s*STRING(?:\(\d+\))?\s*:=\s*'([^']+)'", konst)
    if not m:
        raise ValueError(f"{SPS_KONSTANTEN} nennt keine BIBLIOTHEK_FASSUNG")
    commit = subprocess.run(["git", "-C", str(sps), "rev-parse", "HEAD"], capture_output=True, text=True,
                            check=True, env=GIT_NUR_LESEN).stdout.strip()
    alle = sorted(p.stem for p in (sps / SPS_BIBLIOTHEK).glob("*.st"))
    return {"objekte": objekte, "alle": alle, "fassung": m.group(1), "commit": commit}


def vergleiche_mit_sps(sps: Path) -> tuple[list[str], str]:
    """(Abweichungen, Commit des Checkouts): die Kopie gegen einen Checkout von voltpilot-sps."""
    h = herkunft()
    s = _sps_stand(sps)
    fehler = []
    if [f"{o}.st" for o in s["objekte"]] != list(h["dateien"]):
        fehler.append(f"voltpilot-sps nennt fuer die Bausteine {s['objekte']}, kopiert sind {list(h['dateien'])}")
    for name in h["dateien"]:
        quelle = sps / SPS_BIBLIOTHEK / name
        if not quelle.exists():
            fehler.append(f"{name} gibt es in voltpilot-sps {SPS_BIBLIOTHEK} nicht mehr")
        elif (KOPIE / name).exists() and quelle.read_bytes() != (KOPIE / name).read_bytes():
            fehler.append(f"{name} weicht von voltpilot-sps {s['commit'][:10]} ab - --uebernimm")
    if s["alle"] != h["objekte_der_bibliothek"]:
        fehler.append("die Objekte der Bibliothek in voltpilot-sps sind andere als in HERKUNFT.json - --uebernimm "
                      "(und pruefe.py prueft die Namen erneut gegen sps/codesys/bibliothek)")
    if s["fassung"] != h["fassung"]:
        fehler.append(f"voltpilot-sps hat Fassung {s['fassung']}, HERKUNFT.json {h['fassung']} - --uebernimm")
    return fehler, s["commit"]


def uebernimm(sps: Path) -> dict:
    """Nachzug: die Objekte der Bausteine aus einem sauberen Checkout von voltpilot-sps kopieren."""
    schmutz = subprocess.run(["git", "-C", str(sps), "status", "--porcelain", "--", str(SPS_BIBLIOTHEK), str(SPS_LISTE),
                              str(SPS_BIOGAS_LISTE)],
                             capture_output=True, text=True, check=True, env=GIT_NUR_LESEN).stdout.strip()
    if schmutz:
        raise SystemExit(f"voltpilot-sps hat ungespeicherte Aenderungen in {SPS_BIBLIOTHEK} - erst committen:\n{schmutz}")
    s = _sps_stand(sps)
    KOPIE.mkdir(exist_ok=True)
    for alt in KOPIE.glob("*.st"):
        alt.unlink()
    neu = {}
    for o in s["objekte"]:
        ziel = KOPIE / f"{o}.st"
        shutil.copyfile(sps / SPS_BIBLIOTHEK / ziel.name, ziel)
        neu[ziel.name] = sha256(ziel)
    h = {
        "_comment": [
            "ERZEUGT von sps/codesys/pruefer/erzeuger_kopie.py --uebernimm <voltpilot-sps>; nicht von Hand aendern.",
            "Die .st-Dateien daneben sind byte-gleiche Kopien aus voltpilot-sps bibliothek/erzeuger (Bibliothek "
            "\"VoltPilot Erzeuger\"): die Objekte, die FB_VP_Koppelbild, FB_VP_BiogasBild und die BHKW-Vorlage "
            "brauchen. Gepflegt werden sie nur dort (EW-13 B).",
            "objekte_der_bibliothek: alle Objekte der Bibliothek zu diesem Commit; pruefe.py verlangt, dass "
            "sps/codesys/bibliothek keinen dieser Namen traegt (beide Bibliotheken in einem Projekt ohne Namensraum)."],
        "bibliothek": "VoltPilot Erzeuger",
        "fassung": s["fassung"],
        "repository": "voltpilot-sps",
        "pfad": str(SPS_BIBLIOTHEK),
        "commit": s["commit"],
        "dateien": neu,
        "objekte_der_bibliothek": s["alle"],
    }
    HERKUNFT.write_text(json.dumps(h, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return h


def main(argv: list[str]) -> int:
    if "--uebernimm" in argv:
        h = uebernimm(Path(argv[argv.index("--uebernimm") + 1]).resolve())
        print(f"uebernommen: {len(h['dateien'])} Dateien aus voltpilot-sps {h['commit'][:10]} "
              f"(\"{h['bibliothek']}\" {h['fassung']}); jetzt pruefe.py --schreibe")
        return 0
    fehler = pruefe_kopie()
    if "--sps" in argv:
        mehr, commit = vergleiche_mit_sps(Path(argv[argv.index("--sps") + 1]).resolve())
        fehler += mehr
        if not mehr:
            print(f"byte-gleich mit voltpilot-sps {commit[:10]}")
    for f in fehler:
        print("FEHLER", f)
    if not fehler:
        h = herkunft()
        print(f"Kopie in Ordnung: {len(h['dateien'])} Dateien, \"{h['bibliothek']}\" {h['fassung']}, "
              f"voltpilot-sps {h['commit'][:10]}")
    return 1 if fehler else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
