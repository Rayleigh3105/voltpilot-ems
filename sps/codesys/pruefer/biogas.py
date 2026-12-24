"""Pruefung der Vorlage BHKW mit dem Biogas-Bild (FB_VP_BiogasBild, Vertrag biogas-bild.md).

Gerufen von pruefe.py. Die Vorlage laeuft im Interpreter mit den Werten von Fall B2 aus
docs/contracts/v2/biogas-bild-vectors.json in stBiogas; ihr Bild in GVL_VoltPilot.aBiogasBild liest
die Lese-Regel des Vertrags (docs/contracts/v2/tools/biogas_bild_vektoren.py, unabhaengig vom
Baustein und von den Lesern in Go und Java). Den Baustein selbst prueft voltpilot-sps gegen alle
Faelle (werkzeuge/pruefe_biogasbild.py); hier geht es um die Vorlage: das Bild liegt, wo der
Vertrag es verlangt, der Herzschlag zaehlt nach der Zeit (§11), die Sammelstoerung im Erzeuger-Bild
kommt aus F_VP_BiogasMotorStoerung.
"""

from __future__ import annotations

import importlib.util
import json

import vertrag

REPO = None  # gesetzt von pruefe.py
FALL = "B2"
# Herzschlag-Regel §11: +1 alle 500 ms ab dem ersten Durchlauf, unabhaengig vom Zyklus
HERZ_ZEITEN = (0, 950, 1000, 2250, 2500)
HERZ_ERWARTET = [0, 1, 2, 4, 5]


def regel():
    """Die Lese-Regel des Vertrags als Modul (das Werkzeug, das auch die Vektordatei schreibt)."""
    pfad = REPO / "docs" / "contracts" / "v2" / "tools" / "biogas_bild_vektoren.py"
    spec = importlib.util.spec_from_file_location("biogas_bild_vektoren", pfad)
    modul = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modul)
    return modul


def fall(name: str) -> dict:
    faelle = json.loads((REPO / "docs" / "contracts" / "v2" / "biogas-bild-vectors.json").read_text())["faelle"]
    return next(f for f in faelle if f["name"].split()[0] == name)


def roh(typ: str, ws: list[int]) -> int:
    """Der Wert, den das Anlagenprogramm meint, Typ-Maximum eingeschlossen."""
    r = (ws[0] << 16) | ws[1] if typ in ("U32", "S32") else ws[0]
    return vertrag.mit_vorzeichen(r, typ)


def fuelle(r, st_bild: dict, segmente: list[dict]):
    """stBiogas so, dass FB_VP_BiogasBild genau die Woerter der Segmente schreibt (nur aus der Feldtabelle)."""
    w = {s["ab"] + i: x for s in segmente for i, x in enumerate(s["woerter"])}
    st_bild["anzahl_behaelter"], st_bild["anzahl_antriebe"], st_bild["anzahl_motoren"] = w[3005], w[3006], w[3007]
    gas = st_bild["gas"]
    for i, name in enumerate(r.GUELTIG_BITS):
        gas[name] = bool(w[3009] >> i & 1)
    bloecke = {"gas": (gas, 1), "b": (st_bild["behaelter"], w[3005]), "a": (st_bild["antriebe"], w[3006]),
               "m": (st_bild["motoren"], w[3007])}
    for abschnitt, (ziel, anzahl) in bloecke.items():
        for n in range(1, anzahl + 1):
            s = ziel if abschnitt == "gas" else ziel.werte[n - 1]
            for _, feld, versatz, typ, *_rest, bits in (f for f in r.FELDER if f[0] == abschnitt):
                a = r.adresse(abschnitt, n, versatz)
                wert = roh(typ, [w[a + i] for i in range(r.TYPEN[typ][0])])
                if bits is not None:
                    s.update({b: bool(wert >> i & 1) for i, b in enumerate(bits)})
                elif feld == "fackel":
                    s["fackel_an"] = wert == 1
                else:
                    s[feld] = wert


def sammelstoerung(p) -> bool:
    werte = vertrag.lies(list(p.globale["GVL_VoltPilot"]["aErzeugerBild"].werte))["werte"]
    return bool(werte["a_bits"] >> vertrag.bit_von(vertrag.FELDER["a_bits"], "sammelstoerung") & 1)


def lies_bild(r, p, segmente: list[dict]) -> dict:
    """aBiogasBild (Adresse 3000 = Index 0) in den Anfragen des Falls, gelesen nach dem Vertrag."""
    bild = list(p.globale["GVL_VoltPilot"]["aBiogasBild"].werte)
    return r.lies([{"ab": s["ab"], "woerter": bild[s["ab"] - 3000:s["ab"] - 3000 + len(s["woerter"])]}
                   for s in segmente])


def pruefe_vorlage_bhkw(b, projekt, vorlage, anzeige: list[str] | None = None):
    r = regel()
    f = fall(FALL)
    segmente, erwartet = f["input"]["segmente"], f["expected"]
    fehler = []

    def neu():
        p = projekt(vorlage)
        prg = p.programm("PLC_PRG")
        prg.werte["auiNennKw"].werte[0] = 66
        prg.werte["auiNennKw"].werte[1] = 33
        return p, prg

    def zyklus(p, t: int):
        p.uhr_ms = t
        p.zyklus()

    # Ohne Werte: ein lesbares Bild ohne Bloecke, jedes Gas-Feld unbekannt, keine Sammelstoerung.
    p, prg = neu()
    herz = []
    for t in range(0, HERZ_ZEITEN[2] + 1, 50):
        zyklus(p, t)
        if t in HERZ_ZEITEN:
            herz.append(p.globale["GVL_VoltPilot"]["aBiogasBild"].werte[8])
    leer = lies_bild(r, p, [{"ab": 3000, "woerter": [0] * 30}])
    if leer["ergebnis"] != "lesbar" or (leer["kopf"]["n_behaelter"], leer["kopf"]["n_antriebe"],
                                        leer["kopf"]["n_motoren"]) != (0, 0, 0) \
            or any(g != "gueltigkeit" for g in leer["gruende"].values()) or any(v is not None for v in leer["werte"].values()):
        fehler.append(f"ohne Werte: {leer['ergebnis']} {leer.get('grund')} {leer.get('kopf')}")
    if sammelstoerung(p):
        fehler.append("ohne Werte steht die Sammelstoerung")
    for t in HERZ_ZEITEN[3:]:
        zyklus(p, t)
        herz.append(p.globale["GVL_VoltPilot"]["aBiogasBild"].werte[8])
    if herz != HERZ_ERWARTET:
        fehler.append(f"Herzschlag zu {list(HERZ_ZEITEN)} ms: {herz} statt {HERZ_ERWARTET}")

    # Fall B2: dasselbe Bild wie im Vertrag (bis auf den Herzschlag der Vorlage), Motor 2 meldet 3012.
    fuelle(r, prg.werte["stBiogas"], segmente)
    zyklus(p, 3000)
    gelesen = lies_bild(r, p, segmente)
    kopf_soll = dict(erwartet["kopf"], herzschlag=6)   # 3000 ms nach dem ersten Durchlauf
    if gelesen["ergebnis"] != "lesbar":
        fehler.append(f"{FALL}: {gelesen['ergebnis']} {gelesen['grund']}")
    else:
        for teil in ("werte", "gruende", "bits"):
            anders = sorted(k for k in set(gelesen[teil]) | set(erwartet[teil])
                            if gelesen[teil].get(k) != erwartet[teil].get(k))
            if anders:
                fehler.append(f"{FALL} {teil} weichen ab: {', '.join(anders[:5])}")
        if gelesen["kopf"] != kopf_soll:
            fehler.append(f"{FALL} Kopf {gelesen['kopf']} statt {kopf_soll}")
    if gelesen.get("werte", {}).get("biogas.m[2].fehler1") != 3012 or not sammelstoerung(p):
        fehler.append(f"{FALL}: Motor 2 mit Fehlercode 3012 setzt die Sammelstoerung nicht")
    if anzeige is not None:
        anzeige += zeilen(r, gelesen, sammelstoerung(p))

    motor2 = prg.werte["stBiogas"]["motoren"].werte[1]
    stoerung = {}
    motor2["fehler1"] = 0xFFFF
    zyklus(p, 3100)
    stoerung["Fehlercode 16#FFFF (unbekannt)"] = sammelstoerung(p)
    motor2["fehler1"] = 3012
    motor2["fehler_gueltig"] = False
    zyklus(p, 3200)
    stoerung["Fehlercodes nicht gueltig"] = sammelstoerung(p)
    motor2["fehler_gueltig"] = True
    prg.werte["stBiogas"]["anzahl_motoren"] = 1
    zyklus(p, 3300)
    stoerung["Motor 2 nicht im Bild"] = sammelstoerung(p)
    falsch = [k for k, v in stoerung.items() if v]
    if falsch:
        fehler.append("Sammelstoerung trotz " + ", ".join(falsch))

    if fehler:
        b.nein("Vorlage BHKW, Biogas-Bild: " + "; ".join(fehler))
    else:
        b.ok(f"Vorlage BHKW, Biogas-Bild: GVL_VoltPilot.aBiogasBild (3000..3747) gelesen nach dem Vertrag gleich "
             f"Fall {FALL}; Herzschlag +1 je 500 ms bei 50-ms-Zyklus; Sammelstoerung aus F_VP_BiogasMotorStoerung "
             f"nur bei gueltigem Fehlercode eines Motors im Bild")


def zeilen(r, lesung: dict, stoerung: bool) -> list[str]:
    """Das gelesene Bild zum Ansehen: Adresse, Punkt, Wert in Einheit (oder warum keiner)."""
    if lesung["ergebnis"] != "lesbar":
        return [f"Biogas-Bild nicht lesbar: {lesung['grund']}"]
    k = lesung["kopf"]
    out = [f"Biogas-Bild der Vorlage BHKW mit den Werten von Fall {FALL} (Eingangsregister ab 3000), "
           f"gelesen nach biogas-bild.md:",
           f"  Kopf: Fassung {k['version_haupt']}.{k['version_neben']}, {k['n_behaelter']} Behaelter, "
           f"{k['n_antriebe']} Antriebe, {k['n_motoren']} Motoren, Herzschlag {k['herzschlag']}",
           f"  Sammelstoerung im Erzeuger-Bild (a_bits Bit 2): {'gesetzt' if stoerung else 'nicht gesetzt'}"]
    anzahl = {"gas": 1, "b": k["n_behaelter"], "a": k["n_antriebe"], "m": k["n_motoren"]}
    for abschnitt in ("gas", "b", "a", "m"):
        for n in range(1, anzahl[abschnitt] + 1):
            for _, feld, versatz, _typ, _art, einheit, skala, _kad, _deckt, vokab, bits in \
                    (f for f in r.FELDER if f[0] == abschnitt):
                punkt = r.punkt(abschnitt, n, feld)
                wert = lesung["werte"][punkt]
                if wert is None:
                    text = f"unbekannt ({lesung['gruende'][punkt]})"
                elif bits is not None:
                    text = ", ".join(b for b, an in lesung["bits"][punkt].items() if an) or "keins"
                elif isinstance(vokab, dict):
                    text = f"{wert} ({vokab[wert]})"
                elif einheit:
                    text = f"{round(wert * skala, 2):g} {einheit}"
                else:
                    text = str(wert)
                out.append(f"  {r.adresse(abschnitt, n, versatz)}  {punkt:<34} {text}")
    return out
