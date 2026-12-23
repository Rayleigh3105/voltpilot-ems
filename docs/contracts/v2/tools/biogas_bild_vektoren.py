#!/usr/bin/env python3
"""Erzeugt docs/contracts/v2/biogas-bild-vectors.json (Vertrag biogas-bild.md).

Dies ist der EINE Kodierer der Vektordatei: er legt aus Zahlen rohe Wörter und rechnet die
Erwartung mit einer eigenen, vom Go- und Java-Leser unabhängigen Lese-Regel aus. Go und Java
prüfen sich gegen die Datei, nie gegeneinander. Aufruf:

    python3 docs/contracts/v2/tools/biogas_bild_vektoren.py          # schreibt die Datei
    python3 docs/contracts/v2/tools/biogas_bild_vektoren.py --pruefen  # Exit 1, wenn die Datei abweicht
"""
import json
import sys
from pathlib import Path

ZIEL = Path(__file__).resolve().parent.parent / "biogas-bild-vectors.json"

BASIS = 3000
KOPF = (3000, 10)
GAS = (3010, 20)
BEHAELTER = (3030, 8, 8)      # Start, Wörter je Block, höchstens
ANTRIEBE = (3094, 6, 16)
MOTOREN = (3190, 16, 4)
NAMEN = (3300, 16)            # Start, Wörter je Text
MAX_WOERTER_JE_ANFRAGE = 125
MAX_TEXTE_JE_ANFRAGE = 7
WERTE_GRENZE = 120            # unter 120 Werten je Minute

TYPEN = {"U16": (1, 0xFFFF, False), "S16": (1, 0x7FFF, True), "U32": (2, 0xFFFFFFFF, False),
         "S32": (2, 0x7FFFFFFF, True)}

# abschnitt, feld, versatz, typ, art, einheit, skala, kadenz_s, deckt, vokabular
GAS_BITS = ["ueberdruck", "unterdruck", "gaswarnung"]
GUELTIG_BITS = ["analyse_gueltig", "fackel_gueltig", "druck_gueltig", "gasmeldung_gueltig"]
B_BITS = ["werte_gueltig", "sollwert_gueltig", "stoerung"]
A_BITS = ["zustand_gueltig", "strom_gueltig"]
M_BITS = ["temperaturen_gueltig", "zaehler_gueltig", "wartung_gueltig", "fehler_gueltig"]

V_FACKEL = {0: "aus", 1: "an"}
V_B_ART = {1: "fermenter", 2: "nachgaerer", 3: "gaerrestlager", 4: "faulturm"}
V_A_ART = {1: "ruehrwerk", 2: "pumpe", 3: "gasgeblaese", 4: "eintrag"}
V_A_ZUSTAND = {0: "aus", 1: "laeuft", 2: "pause", 3: "stoerung", 4: "hand"}

# (abschnitt, feld, versatz, typ, art, einheit, skala, kadenz_s, deckt, vokabular, bits)
FELDER = [
    ("gas", "methan", 0, "U16", "gauge", "%", 0.1, 60, "analyse_gueltig", None, None),
    ("gas", "co2", 1, "U16", "gauge", "%", 0.1, 60, "analyse_gueltig", None, None),
    ("gas", "sauerstoff", 2, "U16", "gauge", "%", 0.01, 60, "analyse_gueltig", None, None),
    ("gas", "schwefelwasserstoff", 3, "U16", "gauge", "ppm", 1, 60, "analyse_gueltig", None, None),
    ("gas", "analyse_alter_s", 4, "U16", "gauge", "s", 1, 60, "analyse_gueltig", None, None),
    ("gas", "fackel", 5, "U16", "state", None, 1, 60, "fackel_gueltig", V_FACKEL, None),
    ("gas", "fackel_stunden", 6, "U32", "counter", "h", 0.1, 300, "fackel_gueltig", None, None),
    ("gas", "fackel_starts", 8, "U16", "counter", None, 1, 300, "fackel_gueltig", None, None),
    ("gas", "gas_bits", 9, "U16", "bitfield", None, 1, 60, "gasmeldung_gueltig", None, GAS_BITS),
    ("gas", "speicherdruck", 10, "S16", "gauge", "mbar", 1, 60, "druck_gueltig", None, None),
    ("b", "art", 0, "U16", "state", None, 1, 300, None, V_B_ART, None),
    ("b", "temperatur", 1, "S16", "gauge", "°C", 0.1, 60, "werte_gueltig", None, None),
    ("b", "soll_temperatur", 2, "S16", "gauge", "°C", 0.1, 60, "sollwert_gueltig", None, None),
    ("b", "fuellstand", 3, "U16", "gauge", "%", 0.1, 60, "werte_gueltig", None, None),
    ("b", "volumen", 4, "U16", "gauge", "m³", 1, 300, None, None, None),
    ("b", "bits", 5, "U16", "bitfield", None, 1, 300, None, None, B_BITS),
    ("a", "art", 0, "U16", "state", None, 1, 300, None, V_A_ART, None),
    ("a", "behaelter", 1, "U16", "state", None, 1, 300, None, "behaelter", None),
    ("a", "zustand", 2, "U16", "state", None, 1, 60, "zustand_gueltig", V_A_ZUSTAND, None),
    ("a", "strom", 3, "U16", "gauge", "A", 0.1, 60, "strom_gueltig", None, None),
    ("a", "laufzeit_heute", 4, "U16", "counter", "min", 1, 300, "zustand_gueltig", None, None),
    ("a", "bits", 5, "U16", "bitfield", None, 1, 300, None, None, A_BITS),
    ("m", "einheit", 0, "U16", "state", None, 1, 300, None, "einheit", None),
    ("m", "kuehlwasser", 1, "S16", "gauge", "°C", 0.1, 60, "temperaturen_gueltig", None, None),
    ("m", "abgas", 2, "S16", "gauge", "°C", 1, 60, "temperaturen_gueltig", None, None),
    ("m", "oeldruck", 3, "U16", "gauge", "bar", 0.01, 60, "temperaturen_gueltig", None, None),
    ("m", "betriebsstunden", 4, "U32", "counter", "h", 1, 300, "zaehler_gueltig", None, None),
    ("m", "starts", 6, "U32", "counter", None, 1, 300, "zaehler_gueltig", None, None),
    ("m", "energie", 8, "U32", "counter", "kWh", 1, 300, "zaehler_gueltig", None, None),
    ("m", "wartung", 10, "S16", "gauge", "h", 1, 300, "wartung_gueltig", None, None),
    ("m", "fehler1", 11, "U16", "state", None, 1, 60, "fehler_gueltig", None, None),
    ("m", "fehler2", 12, "U16", "state", None, 1, 60, "fehler_gueltig", None, None),
    ("m", "fehler3", 13, "U16", "state", None, 1, 60, "fehler_gueltig", None, None),
    ("m", "fehler4", 14, "U16", "state", None, 1, 60, "fehler_gueltig", None, None),
    ("m", "bits", 15, "U16", "bitfield", None, 1, 300, None, None, M_BITS),
]
BLOCK = {"gas": (GAS[0], 0), "b": (BEHAELTER[0], BEHAELTER[1]), "a": (ANTRIEBE[0], ANTRIEBE[1]),
         "m": (MOTOREN[0], MOTOREN[1])}
ZAEHL = {"b": BEHAELTER[2], "a": ANTRIEBE[2], "m": MOTOREN[2]}
BITWORT = {"b": 5, "a": 5, "m": 15}


def punkt(abschnitt, n, feld):
    return f"biogas.gas.{feld}" if abschnitt == "gas" else f"biogas.{abschnitt}[{n}].{feld}"


def vorlage(abschnitt, feld):
    return f"biogas.gas.{feld}" if abschnitt == "gas" else f"biogas.{abschnitt}[*].{feld}"


def adresse(abschnitt, n, versatz):
    start, laenge = BLOCK[abschnitt]
    return start + (n - 1) * laenge + versatz if abschnitt != "gas" else start + versatz


def packe(typ, roh):
    w, mx, vz = TYPEN[typ]
    if roh is None:
        roh = mx
    if vz and roh < 0:
        roh += 1 << (16 * w)
    assert 0 <= roh < (1 << (16 * w)), (typ, roh)
    return [(roh >> (16 * (w - 1 - i))) & 0xFFFF for i in range(w)]


def entpacke(typ, ws):
    w, mx, vz = TYPEN[typ]
    v = 0
    for x in ws:
        v = (v << 16) | x
    if v == mx:
        return None
    if vz and v >= 1 << (16 * w - 1):
        v -= 1 << (16 * w)
    return v


class Bild:
    """Ein Speicherabbild der Steuerung: Adresse -> Wort."""

    def __init__(self, nb=0, na=0, nm=0, herz=1000, gueltig=0x000F, version=0x0100, kopf=None):
        self.w = {}
        self.setze(3000, [0x5650, 0x4247, 0x0102, 0x0304, version, nb, na, nm, herz, gueltig] if kopf is None else kopf)
        for a in range(GAS[0], GAS[0] + GAS[1]):
            self.w[a] = 0
        for abschnitt, n in (("b", nb), ("a", na), ("m", nm)):
            for k in range(1, n + 1):
                start = adresse(abschnitt, k, 0)
                for a in range(start, start + BLOCK[abschnitt][1]):
                    self.w[a] = 0

    def setze(self, ab, ws):
        for i, x in enumerate(ws):
            self.w[ab + i] = x & 0xFFFF

    def feld(self, abschnitt, n, name, roh):
        f = next(x for x in FELDER if x[0] == abschnitt and x[1] == name)
        self.setze(adresse(abschnitt, n, f[2]), packe(f[3], roh))
        return self


def plane(nb, na, nm):
    """Anfragen je Zahlen: zusammenhängende Blöcke, höchstens 125 Wörter, ein Block nie geteilt."""
    bloecke = [(KOPF[0], KOPF[1] + GAS[1])]
    for (start, laenge, _), n in ((BEHAELTER, nb), (ANTRIEBE, na), (MOTOREN, nm)):
        if n:
            bloecke.append((start, laenge * n))
    out = []
    for start, anz in bloecke:
        if out and out[-1][0] + out[-1][1] == start and out[-1][1] + anz <= MAX_WOERTER_JE_ANFRAGE:
            out[-1] = (out[-1][0], out[-1][1] + anz)
        else:
            out.append((start, anz))
    return [[a, b] for a, b in out]


def segmente(bild, anfragen):
    return [{"ab": a, "woerter": [bild.w.get(x, 0) for x in range(a, a + n)]} for a, n in anfragen]


def lies(segs):
    """Die Lese-Regel des Vertrags §10, noch einmal und unabhängig von Go und Java geschrieben."""
    w = {}
    for s in segs:
        for i, x in enumerate(s["woerter"]):
            w[s["ab"] + i] = x

    def hat(ab, n):
        return all(a in w for a in range(ab, ab + n))

    if not hat(3000, 10):
        return {"ergebnis": "nicht_lesbar", "grund": "zu_wenig_woerter"}
    if (w[3000], w[3001]) != (0x5650, 0x4247):
        return {"ergebnis": "nicht_lesbar", "grund": "signatur_fremd"}
    if w[3004] >> 8 != 1:
        return {"ergebnis": "nicht_lesbar", "grund": "version_fremd"}
    if (w[3002], w[3003]) != (0x0102, 0x0304):
        return {"ergebnis": "nicht_lesbar", "grund": "wortfolge_falsch"}
    nb, na, nm = w[3005], w[3006], w[3007]
    if nb > BEHAELTER[2] or na > ANTRIEBE[2] or nm > MOTOREN[2]:
        return {"ergebnis": "nicht_lesbar", "grund": "anzahl_ungueltig"}
    kopf = {"version_haupt": w[3004] >> 8, "version_neben": w[3004] & 0xFF, "n_behaelter": nb,
            "n_antriebe": na, "n_motoren": nm, "herzschlag": w[3008]}
    need = [(3000, 30)]
    for (start, laenge, _), n in ((BEHAELTER, nb), (ANTRIEBE, na), (MOTOREN, nm)):
        if n:
            need.append((start, laenge * n))
    if not all(hat(a, n) for a, n in need):
        return {"ergebnis": "nicht_lesbar", "grund": "zu_wenig_woerter", "kopf": kopf}
    gueltig = w[3009]
    werte, gruende, bits = {}, {}, {}

    def decke(abschnitt, n, name):
        if name is None:
            return True
        if abschnitt == "gas":
            if gueltig == 0xFFFF:
                return False
            return bool(gueltig >> GUELTIG_BITS.index(name) & 1)
        wort = w[adresse(abschnitt, n, BITWORT[abschnitt])]
        if wort == 0xFFFF:
            return False
        liste = {"b": B_BITS, "a": A_BITS, "m": M_BITS}[abschnitt]
        return bool(wort >> liste.index(name) & 1)

    def eine(abschnitt, n, f):
        _, name, versatz, typ, art, _, _, _, deckt, vokab, bitsnamen = f
        key = punkt(abschnitt, n, name)
        ws = [w[adresse(abschnitt, n, versatz) + i] for i in range(TYPEN[typ][0])]
        roh = entpacke(typ, ws)
        if not decke(abschnitt, n, deckt):
            werte[key], gruende[key] = None, "gueltigkeit"
        elif roh is None:
            werte[key], gruende[key] = None, "ungueltig"
        elif vokab is not None and not (
                roh in vokab if isinstance(vokab, dict) else
                (0 <= roh <= 8 if vokab == "behaelter" else 1 <= roh <= 10)):
            werte[key], gruende[key] = None, "fremd"
        else:
            werte[key] = roh
        if bitsnamen is not None:
            if werte[key] is None:
                bits[key] = {b: None for b in bitsnamen}
            else:
                bits[key] = {b: bool(roh >> i & 1) for i, b in enumerate(bitsnamen)}

    for f in FELDER:
        if f[0] == "gas":
            eine("gas", 1, f)
    for abschnitt, n in (("b", nb), ("a", na), ("m", nm)):
        for k in range(1, n + 1):
            for f in FELDER:
                if f[0] == abschnitt:
                    eine(abschnitt, k, f)
    return {"ergebnis": "lesbar", "grund": None, "kopf": kopf, "werte": werte, "gruende": gruende,
            "bits": bits}


def werte_je_minute(nb, na, nm):
    """Alle Punkte der Zahlen, je Punkt 60 / Kadenz Werte je Minute, in Hundertstel gerechnet."""
    summe = 0
    for f in FELDER:
        n = 1 if f[0] == "gas" else {"b": nb, "a": na, "m": nm}[f[0]]
        summe += n * 6000 // f[7]
    return summe / 100


def namen_anfragen(nb, na, nm):
    texte = [NAMEN[0] + 16 * i for i in range(nb)]
    texte += [NAMEN[0] + 16 * (BEHAELTER[2] + j) for j in range(na)]
    texte += [NAMEN[0] + 16 * (BEHAELTER[2] + ANTRIEBE[2] + k) for k in range(nm)]
    out = []
    for a in texte:
        if out and out[-1][0] + out[-1][1] == a and (out[-1][1] // 16) < MAX_TEXTE_JE_ANFRAGE:
            out[-1][1] += 16
        else:
            out.append([a, 16])
    return out


def text_woerter(s):
    b = s.encode("latin-1")
    b = b[:32] + bytes(32 - len(b[:32]))
    return [(b[2 * i] << 8) | b[2 * i + 1] for i in range(16)]


def lies_text(ws):
    b = bytearray()
    for x in ws:
        b += bytes([x >> 8, x & 0xFF])
    b = bytes(b).split(b"\x00")[0]
    return b.decode("latin-1") if b else None


def urteil(vorher, jetzt):
    if vorher is None:
        return "erste_lesung"
    if jetzt == vorher:
        return "steht"
    if jetzt > vorher:
        return "laeuft"
    if jetzt + 65536 - vorher <= 600:
        return "ueberlauf"
    return "rueckwaerts"


def folge(name, why, herzen):
    vorher, steht, out = None, 0, []
    for h in herzen:
        if h is None:
            out.append({"herzschlag": None, "urteil": None, "steht": steht, "stale": steht >= 2})
            continue
        u = urteil(vorher, h)
        steht = steht + 1 if u == "steht" else 0
        out.append({"herzschlag": h, "urteil": u, "steht": steht, "stale": steht >= 2})
        vorher = h
    return {"name": name, "why": why, "lesungen": out}


def fall(name, why, bild, herkunft="vertrag", belegt=False, anfragen=None, segs=None):
    if segs is None:
        nb, na, nm = bild.w.get(3005, 0), bild.w.get(3006, 0), bild.w.get(3007, 0)
        if anfragen is None:
            anfragen = plane(nb, na, nm) if nb <= 8 + 1 and na <= 17 and nm <= 5 else [[3000, 30]]
        segs = segmente(bild, anfragen)
    return {"name": name, "why": why, "herkunft": herkunft, "belegt": belegt,
            "input": {"segmente": segs}, "expected": lies(segs)}


def voll_bild():
    """Ein Biogas-Hof: zwei Fermenter, Nachgärer, Lager, sechs Antriebe, zwei Motoren."""
    b = Bild(nb=4, na=6, nm=2, herz=40210)
    b.feld("gas", 1, "methan", 534).feld("gas", 1, "co2", 441).feld("gas", 1, "sauerstoff", 62)
    b.feld("gas", 1, "schwefelwasserstoff", 85).feld("gas", 1, "analyse_alter_s", 340)
    b.feld("gas", 1, "fackel", 0).feld("gas", 1, "fackel_stunden", 1873).feld("gas", 1, "fackel_starts", 14)
    b.feld("gas", 1, "gas_bits", 0).feld("gas", 1, "speicherdruck", 3)
    temps = [(1, 421, 420, 873, 1800, 0b011), (1, 418, 420, 861, 1800, 0b011),
             (2, 395, 400, 790, 1500, 0b011), (3, 120, None, 540, 3200, 0b001)]
    for i, (art, t, soll, fuell, vol, bt) in enumerate(temps, 1):
        b.feld("b", i, "art", art).feld("b", i, "temperatur", t).feld("b", i, "soll_temperatur", soll)
        b.feld("b", i, "fuellstand", fuell).feld("b", i, "volumen", vol).feld("b", i, "bits", bt)
    ant = [(1, 1, 1, 118, 840), (1, 2, 1, 121, 790), (1, 3, 2, 96, 120), (1, 4, 1, 54, 1100),
           (2, 1, 1, 77, 410), (2, 0, 4, None, 0)]
    for j, (art, beh, zu, strom, lauf) in enumerate(ant, 1):
        b.feld("a", j, "art", art).feld("a", j, "behaelter", beh).feld("a", j, "zustand", zu)
        b.feld("a", j, "strom", strom).feld("a", j, "laufzeit_heute", lauf)
        b.feld("a", j, "bits", 0b11 if strom is not None else 0b01)
    mot = [(1, 842, 438, 412, 31244, 2810, 5120000, 212, [0, 0, 0, 0]),
           (2, 836, 441, 405, 28870, 2664, 4388000, -14, [3012, 0, 0, 0])]
    for k, (e, kw, ab, oel, std, st, en, wa, fe) in enumerate(mot, 1):
        b.feld("m", k, "einheit", e).feld("m", k, "kuehlwasser", kw).feld("m", k, "abgas", ab)
        b.feld("m", k, "oeldruck", oel).feld("m", k, "betriebsstunden", std).feld("m", k, "starts", st)
        b.feld("m", k, "energie", en).feld("m", k, "wartung", wa)
        for q, c in enumerate(fe, 1):
            b.feld("m", k, f"fehler{q}", c)
        b.feld("m", k, "bits", 0b1111)
    return b


def max_bild():
    b = Bild(nb=8, na=16, nm=4, herz=65000)
    for i in range(1, 9):
        b.feld("b", i, "art", 1 + i % 3).feld("b", i, "temperatur", 400 + i).feld("b", i, "soll_temperatur", 420)
        b.feld("b", i, "fuellstand", 100 * i).feld("b", i, "volumen", 1000 + i).feld("b", i, "bits", 0b011)
    for j in range(1, 17):
        b.feld("a", j, "art", 1 + j % 4).feld("a", j, "behaelter", 1 + j % 8).feld("a", j, "zustand", j % 5)
        b.feld("a", j, "strom", 10 * j).feld("a", j, "laufzeit_heute", 60 * j).feld("a", j, "bits", 0b11)
    for k in range(1, 5):
        b.feld("m", k, "einheit", k).feld("m", k, "kuehlwasser", 800 + k).feld("m", k, "abgas", 430 + k)
        b.feld("m", k, "oeldruck", 400 + k).feld("m", k, "betriebsstunden", 10000 * k)
        b.feld("m", k, "starts", 900 * k).feld("m", k, "energie", 1000000 * k).feld("m", k, "wartung", 100 * k)
        for q in range(1, 5):
            b.feld("m", k, f"fehler{q}", 0 if q > 1 else 1000 + k)
        b.feld("m", k, "bits", 0b1111)
    b.feld("gas", 1, "methan", 551).feld("gas", 1, "co2", 430).feld("gas", 1, "sauerstoff", 10)
    b.feld("gas", 1, "schwefelwasserstoff", 40).feld("gas", 1, "analyse_alter_s", 60)
    b.feld("gas", 1, "fackel", 1).feld("gas", 1, "fackel_stunden", 70000).feld("gas", 1, "fackel_starts", 60000)
    b.feld("gas", 1, "gas_bits", 0b101).feld("gas", 1, "speicherdruck", -5)
    return b


def baue():
    faelle = []
    # B1 Engelhardt heute: nur der MAN-Motor steht in der Steuerung, sonst ist nichts angeschlossen.
    e = Bild(nb=0, na=0, nm=1, herz=4310, gueltig=0)
    for a in range(GAS[0], GAS[0] + GAS[1]):
        e.w[a] = 0xFFFF
    e.setze(GAS[0] + 10, [0x7FFF])
    e.setze(GAS[0] + 6, [0xFFFF, 0xFFFF])
    e.feld("m", 1, "einheit", 1)
    for f in FELDER:
        if f[0] == "m" and f[1] not in ("einheit", "bits"):
            e.feld("m", 1, f[1], None)
    e.feld("m", 1, "bits", 0)
    faelle.append(fall(
        "B1 engelhardt-heute",
        "Engelhardt (Biogas, ein MAN-Motor 100 kW) mit dem, was heute von der Anlage vorliegt: ein Motorblock, der den "
        "Motor des Erzeuger-Bilds (Einheit 1) benennt. Kein Gasspeicher-Signal, keine Analyse, keine Behälter, "
        "Antriebe oder Motorwerte sind angeschlossen: jedes Gültig-Bit steht auf 0, jedes Wort auf dem "
        "Typ-Maximum. Unbekannt, nie 0. Zwei Anfragen (Kopf und Gas, Motorblock).",
        e, herkunft="engelhardt-heute", belegt=False))
    faelle.append(fall(
        "B2 biogashof-vier-behaelter",
        "Ein Biogas-Hof, ausgedacht: zwei Fermenter, ein Nachgärer, ein Gärrestlager, sechs Antriebe, zwei Motoren "
        "(Motor 2 mit Fehlercode 3012 und überfälliger Wartung, Behälter 4 ohne Soll-Temperatur, Antrieb 6 in Hand "
        "ohne Strommessung). Kopf, Gas und vier Behälter in einer Anfrage, Antriebe und Motoren je eine.",
        voll_bild()))
    faelle.append(fall(
        "B3 voll-ausgebaut",
        "Der volle Ausbau: acht Behälter, sechzehn Antriebe, vier Motoren, 254 Wörter in drei Anfragen "
        "(94 + 96 + 64); Fackel an, Überdruck und Gaswarnung, Speicherdruck negativ, Zähler am oberen Rand.",
        max_bild()))
    fall_start = voll_bild()
    # Ein Lesbarer Kopf mit gültigem Bild in einer einzigen Anfrage statt der geplanten.
    faelle.append(fall(
        "B4 eine-grosse-anfrage",
        "Dasselbe Bild des Biogas-Hofs in einem Stück gelesen (Kopf bis Motoren, Lücken mit gelesen): der Leser "
        "nimmt die Wörter, wo sie liegen; wie die Anfragen geschnitten sind, ändert keinen Wert.",
        fall_start, anfragen=[[3000, 125], [3125, 125], [3250, 4]]))
    # Kopf-Gründe in der Prüfreihenfolge.
    k = Bild(nb=1, na=0, nm=0)
    faelle.append(fall("B5 kopf-zu-kurz", "Neun Kopfwörter: nicht lesbar, kein Wert (Grund 1).", k,
                       segs=[{"ab": 3000, "woerter": [k.w[3000 + i] for i in range(9)]}]))
    erzeuger = Bild(nb=1, na=0, nm=0, kopf=[0x5650, 0x455A, 0x0102, 0x0304, 0x0100, 1, 0, 0, 5, 0xF])
    faelle.append(fall("B6 signatur-erzeuger-bild", "Das Erzeuger-Bild (VP EZ) ist kein Biogas-Bild (VP BG): jeder "
                       "der beiden Leser lehnt das andere ab.", erzeuger))
    faelle.append(fall("B7 hauptversion-2", "Hauptversion 2: nicht lesbar, auch wenn alles andere stimmt.",
                       Bild(nb=1, version=0x0200)))
    faelle.append(fall("B8 wortfolge-falsch", "Ein Programm, das das niederwertige Wort zuerst packt: Prüfwert "
                       "0x0304 0x0102, nicht lesbar.", Bild(nb=1, kopf=[0x5650, 0x4247, 0x0304, 0x0102, 0x0100, 1, 0, 0, 5, 0xF])))
    faelle.append(fall("B9 neun-behaelter", "Neun Behälter sind mehr als das Bild trägt: nicht lesbar "
                       "(Grund anzahl_ungueltig), kein halbes Bild.", Bild(nb=9)))
    faelle.append(fall("B10 siebzehn-antriebe", "Siebzehn Antriebe: nicht lesbar.", Bild(na=17)))
    faelle.append(fall("B11 fuenf-motoren", "Fünf Motorblöcke: nicht lesbar.", Bild(nm=5)))
    faelle.append(fall("B12 anzahl-typ-maximum", "Anzahl 0xFFFF (Steuerung hat die Zahl nicht): nicht lesbar.",
                       Bild(kopf=[0x5650, 0x4247, 0x0102, 0x0304, 0x0100, 0xFFFF, 0, 0, 5, 0xF])))
    # Zu wenige Wörter: Antworten kürzer als die Zahlen verlangen.
    z = voll_bild()
    faelle.append(fall("B13 behaelter-fehlen", "Der Kopf sagt vier Behälter, die Antwort endet nach Gas: nicht "
                       "lesbar, der Kopf bleibt zu sehen.", z, segs=segmente(z, [[3000, 30]])))
    faelle.append(fall("B14 motorblock-fehlt", "Die Antwort für den Motorblock blieb aus: das ganze Bild ist "
                       "nicht lesbar, nie nur die halben Werte.", z, segs=segmente(z, plane(4, 6, 0))))
    # Nebenversion 1.1: übergeht unbekannte Bits.
    n = voll_bild()
    n.w[3004] = 0x0101
    n.w[3009] = 0x00FF
    faelle.append(fall("B15 nebenversion-1-1", "Nebenversion 1.1 und gesetzte unbekannte Bits im Gültig-Wort: "
                       "ein 1.0-Leser liest weiter und übergeht, was er nicht kennt.", n))
    # Gültig-Wort 0 und 0xFFFF
    g0 = voll_bild()
    g0.w[3009] = 0
    faelle.append(fall("B16 gas-nicht-gueltig", "Gültig-Wort 0: Analyse, Fackel, Druck und Gasmeldung sind "
                       "unbekannt, nie 0 - die Wörter darunter zählen nicht.", g0))
    gf = voll_bild()
    gf.w[3009] = 0xFFFF
    faelle.append(fall("B17 gueltig-wort-ungueltig", "Gültig-Wort 0xFFFF: jedes Bit ist unbekannt, jeder "
                       "gedeckte Wert auch.", gf))
    # Typ-Maxima trotz gesetztem Gültig-Bit, -1 als Wert, Fremdwörter
    t = Bild(nb=1, na=1, nm=1)
    t.w[3009] = 0xF
    for f in FELDER:
        if f[0] == "gas":
            t.feld("gas", 1, f[1], None)
    t.feld("b", 1, "art", 99).feld("b", 1, "temperatur", -1).feld("b", 1, "soll_temperatur", None)
    t.feld("b", 1, "fuellstand", None).feld("b", 1, "volumen", 32767).feld("b", 1, "bits", 0b011)
    t.feld("a", 1, "art", 0).feld("a", 1, "behaelter", 9).feld("a", 1, "zustand", 7)
    t.feld("a", 1, "strom", None).feld("a", 1, "laufzeit_heute", 1439).feld("a", 1, "bits", 0b11)
    t.feld("m", 1, "einheit", 11).feld("m", 1, "kuehlwasser", None).feld("m", 1, "abgas", -1)
    t.feld("m", 1, "oeldruck", 32767).feld("m", 1, "betriebsstunden", None).feld("m", 1, "starts", 0)
    t.feld("m", 1, "energie", None).feld("m", 1, "wartung", -1)
    t.feld("m", 1, "fehler1", 0).feld("m", 1, "fehler2", None).feld("m", 1, "fehler3", 65534)
    t.feld("m", 1, "fehler4", 0).feld("m", 1, "bits", 0b1111)
    faelle.append(fall("B18 ungueltig-und-fremd",
                       "Typ-Maximum im Wort trotz gesetztem Gültig-Bit ist unbekannt (Grund ungueltig); -1 in einem "
                       "S16-Feld ist ein Wert; 32 767 in einem U16-Feld ist ein Wert; Fehlercode 0 ist ein Wert "
                       "(kein Fehler); Wörter außerhalb des Vokabulars sind kein Wert (Grund fremd).", t))
    # Bits ohne Deckung: Bitfeld 0xFFFF
    bx = voll_bild()
    bx.feld("b", 1, "bits", None).feld("a", 2, "bits", None).feld("m", 2, "bits", None)
    faelle.append(fall("B19 block-bits-ungueltig", "Das Bitfeld eines Behälters, eines Antriebs und eines Motors "
                       "ist 0xFFFF: ihre gedeckten Werte sind unbekannt und kein Flag ist wahr oder falsch.", bx))
    # Behälter und Anzahl 0, nur Gas
    g = Bild(nb=0, na=0, nm=0, gueltig=0b1111)
    g.feld("gas", 1, "methan", 540).feld("gas", 1, "co2", 440).feld("gas", 1, "sauerstoff", 5)
    g.feld("gas", 1, "schwefelwasserstoff", 120).feld("gas", 1, "analyse_alter_s", 7300)
    g.feld("gas", 1, "fackel", 0).feld("gas", 1, "fackel_stunden", 15).feld("gas", 1, "fackel_starts", 2)
    g.feld("gas", 1, "gas_bits", 0b010).feld("gas", 1, "speicherdruck", -3)
    faelle.append(fall("B20 nur-gas", "Nur Kopf und Gas, null Blöcke: eine Anfrage mit 30 Wörtern; Unterdruck "
                       "gemeldet, Analyse über zwei Stunden alt (die Regel dazu gehört den Befunden, das Bild "
                       "meldet nur das Alter).", g))

    namen = {
        "ab": NAMEN[0], "woerter_je_text": 16, "zeichen_je_text": 32, "zeichensatz": "ISO-8859-1",
        "faelle": [
            {"name": "N1 behaelter-antriebe-motor", "nb": 2, "na": 2, "nm": 1,
             "anfragen": namen_anfragen(2, 2, 1),
             "texte": ["Fermenter 1", "Nachgärer", "Rührwerk F1 oben", None, "MAN E 2848"]},
            {"name": "N2 voll", "nb": 8, "na": 16, "nm": 4, "anfragen": namen_anfragen(8, 16, 4), "texte": None},
            {"name": "N3 null", "nb": 0, "na": 0, "nm": 0, "anfragen": [], "texte": []},
        ],
    }
    # Wörter der Namen-Fälle: Text je Block, Zeichen 32 ohne 0-Ende erlaubt
    for fl in namen["faelle"]:
        if fl["texte"] is not None:
            fl["woerter"] = [text_woerter(s) if s is not None else [0] * 16 for s in fl["texte"]]
            fl["erwartet"] = [lies_text(ws) for ws in fl["woerter"]]
            assert fl["erwartet"] == fl["texte"], (fl["erwartet"], fl["texte"])
        else:
            fl.pop("texte")
    namen["faelle"][0]["text_32_zeichen"] = {"text": "Ü" + "x" * 31, "woerter": text_woerter("Ü" + "x" * 31),
                                              "erwartet": "Ü" + "x" * 31}

    folgen = [
        folge("H1 laeuft", "Der Herzschlag zählt zwischen zwei Lesungen im Minutentakt weiter.", [100, 160, 220]),
        folge("H2 steht", "Der dritte gleiche Wert macht alles veraltet (stale); eine vierte bleibt es.",
              [500, 500, 500, 500, 560]),
        folge("H3 nicht-lesbar-dazwischen", "Eine nicht lesbare Lesung ist keine Beobachtung: sie unterbricht die "
              "Folge nicht und zählt nie als stehend.", [700, 700, None, 700]),
        folge("H4 ueberlauf", "65530 nach 20 ist ein Überlauf, kein Neustart (Schritt 26 ≤ 600).", [65500, 20]),
        folge("H5 neustart", "Ein Rücksprung um mehr als 600 ist ein Programmneustart.", [30000, 12]),
    ]
    frische = [{"alter_s": a, "urteil": "aktuell" if a <= 180 else "unbekannt"} for a in (0, 59, 179, 180, 181, 900)]
    frische.append({"alter_s": None, "urteil": "unbekannt", "why": "nie gelesen"})
    frische.append({"alter_s": -30, "urteil": "aktuell", "why": "Uhr der Box geht vor: wie 0 s"})

    plaene = []
    for nb, na, nm in ((0, 0, 0), (0, 0, 1), (1, 1, 1), (4, 6, 2), (8, 0, 0), (8, 1, 0), (8, 16, 0), (8, 16, 4),
                       (0, 16, 4), (0, 0, 4)):
        an = plane(nb, na, nm)
        assert all(n <= MAX_WOERTER_JE_ANFRAGE for _, n in an)
        plaene.append({"n_behaelter": nb, "n_antriebe": na, "n_motoren": nm, "anfragen": an,
                       "woerter": sum(n for _, n in an), "werte_je_minute": werte_je_minute(nb, na, nm)})

    felder = []
    for f in FELDER:
        a, name, v, typ, art, einheit, skala, kad, deckt, vokab, bitsn = f
        e = {"abschnitt": a, "feld": name, "versatz": v, "typ": typ, "woerter": TYPEN[typ][0], "art": art,
             "einheit": einheit, "skala": skala, "kadenz_s": kad, "deckt_durch": deckt, "punkt": vorlage(a, name)}
        if isinstance(vokab, dict):
            e["vokabular"] = {str(k_): w_ for k_, w_ in vokab.items()}
        elif vokab == "behaelter":
            e["vokabular"] = "0 (keiner) oder 1 bis 8"
        elif vokab == "einheit":
            e["vokabular"] = "1 bis 10"
        if bitsn:
            e["bits"] = bitsn
        felder.append(e)

    return {
        "_comment": ["VoltPilot-Biogas-Bild v1. Die Prosa steht in biogas-bild.md, der Aufbau, die Lese-Fälle, die",
                     "Pläne und die Frische stehen HIER. ERZEUGT von tools/biogas_bild_vektoren.py - nicht von Hand",
                     "ändern: Datei, Vertrag und beide Leser (Go, Java) ziehen gemeinsam nach."],
        "schema_version": "1.0",
        "vertrag": "./biogas-bild.md",
        "herkunft": "Plan VOE-293 Teil biogas-bild; Basis nur die Engelhardt-Daten von heute (Fall B1), alle anderen "
                    "Fälle sind ausgedacht (herkunft vertrag, belegt false)",
        "pruefer": ["edge-app/core/internal/biogasbild/vertrag_test.go",
                    "services/api/src/test/java/com/voltpilot/api/biogas/BiogasBildVektorenTest.java"],
        "registerbild": {"signatur": "VP BG", "signatur_woerter": [0x5650, 0x4247], "wortfolge_woerter": [0x0102, 0x0304],
                         "hauptversion": 1, "nebenversion": 0, "version_wort": 0x0100, "funktionscode": 4,
                         "basis": BASIS},
        "abschnitte": [
            {"kurz": "K", "titel": "Kopf", "start": KOPF[0], "woerter": KOPF[1]},
            {"kurz": "G", "titel": "Gas", "start": GAS[0], "woerter": GAS[1]},
            {"kurz": "B", "titel": "Behälter", "start": BEHAELTER[0], "block": BEHAELTER[1], "hoechstens": BEHAELTER[2]},
            {"kurz": "A", "titel": "Antriebe", "start": ANTRIEBE[0], "block": ANTRIEBE[1], "hoechstens": ANTRIEBE[2]},
            {"kurz": "M", "titel": "Motorwerte", "start": MOTOREN[0], "block": MOTOREN[1], "hoechstens": MOTOREN[2]},
            {"kurz": "N", "titel": "Namen", "start": NAMEN[0], "block": NAMEN[1],
             "hoechstens": BEHAELTER[2] + ANTRIEBE[2] + MOTOREN[2]},
        ],
        "kopf": {"signatur": 0, "wortfolge": 2, "version": 4, "n_behaelter": 5, "n_antriebe": 6, "n_motoren": 7,
                 "herzschlag": 8, "gueltig": 9},
        "gueltig_bits": GUELTIG_BITS,
        "typen": [{"typ": t, "woerter": v[0], "ungueltig": v[1], "vorzeichen": v[2]} for t, v in TYPEN.items()],
        "felder": felder,
        "lesen": {"max_woerter_je_anfrage": MAX_WOERTER_JE_ANFRAGE, "max_texte_je_anfrage": MAX_TEXTE_JE_ANFRAGE,
                  "lesetakt_s": 60, "werte_je_minute_grenze": WERTE_GRENZE, "frische_grenze_s": 180,
                  "stehtab_lesungen": 3, "ueberlauf_schritt_max": 600,
                  "gruende": ["zu_wenig_woerter", "signatur_fremd", "version_fremd", "wortfolge_falsch",
                              "anzahl_ungueltig"]},
        "faelle": faelle,
        "plaene": plaene,
        "folgen": folgen,
        "frische": frische,
        "namen": namen,
    }


def main():
    text = json.dumps(baue(), ensure_ascii=False, indent=1) + "\n"
    if "--pruefen" in sys.argv:
        sys.exit(0 if ZIEL.exists() and ZIEL.read_text() == text else 1)
    ZIEL.write_text(text)


if __name__ == "__main__":
    main()
