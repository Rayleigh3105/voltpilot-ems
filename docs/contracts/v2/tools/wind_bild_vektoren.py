#!/usr/bin/env python3
"""Erzeugt docs/contracts/v2/wind-bild-vectors.json (Vertrag wind-bild.md).

Dies ist der EINE Kodierer der Vektordatei: er legt aus Zahlen rohe Wörter und rechnet die
Erwartung mit einer eigenen, von den Lesern in Go, Java und TypeScript unabhängigen Lese-Regel aus.
Die Leser prüfen sich gegen die Datei, nie gegeneinander. Aufruf:

    python3 docs/contracts/v2/tools/wind_bild_vektoren.py            # schreibt die Datei
    python3 docs/contracts/v2/tools/wind_bild_vektoren.py --pruefen  # Exit 1, wenn die Datei abweicht
"""
import json
import sys
from pathlib import Path

ZIEL = Path(__file__).resolve().parent.parent / "wind-bild-vectors.json"

BASIS = 4000
KOPF = (4000, 10)
PARK = (4010, 20)
RAD = (4030, 16, 20)          # Start, Wörter je Windrad, höchstens
MAX_WOERTER_JE_ANFRAGE = 125
WERTE_GRENZE = 120            # unter 120 Werten je Minute

TYPEN = {"U16": (1, 0xFFFF, False), "S32": (2, 0x7FFFFFFF, True), "U32": (2, 0xFFFFFFFF, False)}

PARK_BITS = ["werte_gueltig", "energie_gueltig", "vorgabe_netzbetreiber_gueltig",
             "vorgabe_direktvermarkter_gueltig"]
RAD_BITS = ["werte_gueltig", "zustand_gueltig", "stoerung_gueltig", "energie_gueltig"]
BITWORT = 11

V_ZUSTAND = {1: "laeuft", 2: "wartet_auf_wind", 3: "begrenzt", 4: "wartung", 5: "geplanter_halt",
             6: "stoerung", 7: "keine_daten"}
V_GRUND = {0: "keiner", 1: "schattenwurf", 2: "fledermaus", 3: "eis", 4: "sturm", 5: "netzbetreiber",
           6: "direktvermarkter", 7: "sonstiger"}

# abschnitt, feld, versatz, typ, art, einheit, skala, kadenz_s, deckt, vokabular, bei_aenderung
FELDER = [
    ("park", "leistung", 0, "S32", "gauge", "W", 1, 60, "werte_gueltig", None, False),
    ("park", "moegliche_leistung", 2, "U32", "gauge", "W", 1, 60, "werte_gueltig", None, False),
    ("park", "wind", 4, "U16", "gauge", "m/s", 0.1, 60, "werte_gueltig", None, False),
    ("park", "vorgabe_netzbetreiber", 5, "U16", "gauge", "%", 0.1, 60, "vorgabe_netzbetreiber_gueltig", None, False),
    ("park", "vorgabe_direktvermarkter", 6, "U16", "gauge", "%", 0.1, 60, "vorgabe_direktvermarkter_gueltig", None, False),
    ("park", "energie", 8, "U32", "counter", "kWh", 10, 300, "energie_gueltig", None, False),
    ("rad", "leistung", 0, "S32", "gauge", "W", 1, 60, "werte_gueltig", None, False),
    ("rad", "moegliche_leistung", 2, "U32", "gauge", "W", 1, 60, "werte_gueltig", None, False),
    ("rad", "wind", 4, "U16", "gauge", "m/s", 0.1, 60, "werte_gueltig", None, False),
    ("rad", "zustand", 5, "U16", "state", None, 1, 60, "zustand_gueltig", V_ZUSTAND, True),
    ("rad", "stoerung", 6, "U32", "state", None, 1, 60, "stoerung_gueltig", None, True),
    ("rad", "energie", 8, "U32", "counter", "kWh", 10, 300, "energie_gueltig", None, False),
    ("rad", "grund", 10, "U16", "state", None, 1, 300, "zustand_gueltig", V_GRUND, True),
]


def punkt(abschnitt, n, feld):
    return f"wind.park.{feld}" if abschnitt == "park" else f"wind.rad[{n}].{feld}"


def vorlage(abschnitt, feld):
    return f"wind.park.{feld}" if abschnitt == "park" else f"wind.rad[*].{feld}"


def adresse(abschnitt, n, versatz):
    return PARK[0] + versatz if abschnitt == "park" else RAD[0] + (n - 1) * RAD[1] + versatz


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

    def __init__(self, n=0, herz=1000, gueltig=0x000F, version=0x0100, kopf=None):
        self.w = {}
        self.setze(BASIS, [0x5650, 0x5749, 0x0102, 0x0304, version, n, 0, 0, herz, gueltig] if kopf is None else kopf)
        for a in range(PARK[0], PARK[0] + PARK[1]):
            self.w[a] = 0
        for k in range(1, min(n, RAD[2]) + 1):
            for a in range(adresse("rad", k, 0), adresse("rad", k, 0) + RAD[1]):
                self.w[a] = 0

    def setze(self, ab, ws):
        for i, x in enumerate(ws):
            self.w[ab + i] = x & 0xFFFF

    def feld(self, abschnitt, n, name, roh):
        f = next(x for x in FELDER if x[0] == abschnitt and x[1] == name)
        self.setze(adresse(abschnitt, n, f[2]), packe(f[3], roh))
        return self

    def bits(self, n, wort):
        self.setze(adresse("rad", n, BITWORT), [wort])
        return self


def plane(n):
    """Kopf und Park zuerst, dann Windrad-Blöcke; höchstens 125 Wörter, ein Block nie geteilt."""
    out = [[BASIS, KOPF[1] + PARK[1]]]
    for k in range(1, n + 1):
        start = adresse("rad", k, 0)
        if out[-1][0] + out[-1][1] == start and out[-1][1] + RAD[1] <= MAX_WOERTER_JE_ANFRAGE:
            out[-1][1] += RAD[1]
        else:
            out.append([start, RAD[1]])
    return out


def segmente(bild, anfragen):
    return [{"ab": a, "woerter": [bild.w.get(x, 0) for x in range(a, a + n)]} for a, n in anfragen]


def lies(segs):
    """Die Lese-Regel des Vertrags §8, noch einmal und unabhängig von den Lesern geschrieben."""
    w = {}
    for s in segs:
        for i, x in enumerate(s["woerter"]):
            w[s["ab"] + i] = x

    def hat(ab, n):
        return all(a in w for a in range(ab, ab + n))

    if not hat(BASIS, 10):
        return {"ergebnis": "nicht_lesbar", "grund": "zu_wenig_woerter"}
    if (w[4000], w[4001]) != (0x5650, 0x5749):
        return {"ergebnis": "nicht_lesbar", "grund": "signatur_fremd"}
    if w[4004] >> 8 != 1:
        return {"ergebnis": "nicht_lesbar", "grund": "version_fremd"}
    if (w[4002], w[4003]) != (0x0102, 0x0304):
        return {"ergebnis": "nicht_lesbar", "grund": "wortfolge_falsch"}
    n = w[4005]
    if n > RAD[2]:
        return {"ergebnis": "nicht_lesbar", "grund": "anzahl_ungueltig"}
    kopf = {"version_haupt": w[4004] >> 8, "version_neben": w[4004] & 0xFF, "n_windraeder": n,
            "herzschlag": w[4008]}
    if not hat(BASIS, KOPF[1] + PARK[1]) or (n and not hat(RAD[0], RAD[1] * n)):
        return {"ergebnis": "nicht_lesbar", "grund": "zu_wenig_woerter", "kopf": kopf}
    werte, gruende = {}, {}

    def eine(k, f):
        abschnitt, name, versatz, typ, _, _, _, _, deckt, vokab, _ = f
        key = punkt(abschnitt, k, name)
        wort = w[4009] if abschnitt == "park" else w[adresse("rad", k, BITWORT)]
        liste = PARK_BITS if abschnitt == "park" else RAD_BITS
        roh = entpacke(typ, [w[adresse(abschnitt, k, versatz) + i] for i in range(TYPEN[typ][0])])
        if wort == 0xFFFF or not wort >> liste.index(deckt) & 1:
            werte[key], gruende[key] = None, "gueltigkeit"
        elif roh is None:
            werte[key], gruende[key] = None, "ungueltig"
        elif vokab is not None and roh not in vokab:
            werte[key], gruende[key] = None, "fremd"
        else:
            werte[key] = roh

    for f in FELDER:
        if f[0] == "park":
            eine(1, f)
    for k in range(1, n + 1):
        for f in FELDER:
            if f[0] == "rad":
                eine(k, f)
    return {"ergebnis": "lesbar", "grund": None, "kopf": kopf, "werte": werte, "gruende": gruende}


def werte_je_minute(n):
    """Alle Punkte bei n Windrädern, je Punkt 60 / Kadenz Werte je Minute, in Hundertstel gerechnet."""
    return sum((1 if f[0] == "park" else n) * 6000 // f[7] for f in FELDER) / 100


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


def fall(name, why, bild, anfragen=None, segs=None):
    if segs is None:
        segs = segmente(bild, anfragen or plane(min(bild.w.get(4005, 0), RAD[2])))
    return {"name": name, "why": why, "herkunft": "vertrag", "belegt": False,
            "input": {"segmente": segs}, "expected": lies(segs)}


def windrad(b, k, leistung, moeglich, wind, zustand, stoerung, energie, grund, bits=0b1111):
    for name, roh in (("leistung", leistung), ("moegliche_leistung", moeglich), ("wind", wind),
                      ("zustand", zustand), ("stoerung", stoerung), ("energie", energie), ("grund", grund)):
        b.feld("rad", k, name, roh)
    return b.bits(k, bits)


def park(b, leistung, moeglich, wind, netz, dv, energie):
    for name, roh in (("leistung", leistung), ("moegliche_leistung", moeglich), ("wind", wind),
                      ("vorgabe_netzbetreiber", netz), ("vorgabe_direktvermarkter", dv), ("energie", energie)):
        b.feld("park", 1, name, roh)
    return b


def acht_bild():
    """Park mit acht Windrädern: jeder Zustand der Liste kommt vor."""
    b = Bild(n=8, herz=40210)
    park(b, 7_412_000, 11_200_000, 78, 600, 1000, 4_812_300)
    windrad(b, 1, 1_840_000, 1_860_000, 81, 1, 0, 512_340, 0)
    windrad(b, 2, 0, 0, 18, 2, 0, 498_765, 0)
    windrad(b, 3, 1_210_000, 1_900_000, 82, 3, 0, 500_100, 5)
    windrad(b, 4, 0, 1_700_000, 76, 4, 0, 480_000, 0)
    windrad(b, 5, -12_000, 1_750_000, 77, 5, 0, 490_500, 2)
    windrad(b, 6, -9_000, 1_800_000, 79, 6, 3012, 470_010, 0)
    windrad(b, 7, None, None, None, 7, None, None, None, bits=0b0010)
    windrad(b, 8, 1_790_000, 1_810_000, 80, 1, 0, 505_000, 0)
    return b


def zwanzig_bild():
    b = Bild(n=20, herz=65000)
    park(b, 36_000_000, 47_000_000, 91, 1000, 1000, 400_000_000)
    for k in range(1, 21):
        windrad(b, k, 1_800_000 + 1000 * k, 2_350_000, 80 + k, 1, 0, 100_000 * k, 0)
    return b


def baue():
    faelle = [
        fall("W1 park-acht-windraeder",
             "Ein Park mit acht Windrädern, ausgedacht: 1 und 8 laufen, 2 wartet auf Wind, 3 ist vom Netzbetreiber "
             "begrenzt, 4 Wartung, 5 geplanter Halt (Fledermaus, Eigenverbrauch als negative Leistung), 6 Störung "
             "3012, 7 keine Daten (nur der Zustand ist gültig, alles andere unbekannt, nie 0).", acht_bild()),
        fall("W2 zwanzig-windraeder",
             "Der volle Ausbau: 20 Windräder, 350 Wörter in vier Anfragen (110 + 112 + 112 + 16).", zwanzig_bild()),
    ]
    p = Bild(n=0, herz=12)
    park(p, 4_947_000, None, 63, None, None, None)
    p.w[4009] = 0b0001
    faelle.append(fall("W3 nur-park",
                       "Kein Windrad-Block: nur der Parkregler liefert Leistung und Wind. Mögliche Leistung steht auf "
                       "dem Typ-Maximum, Energie und beide Vorgaben sind nicht gültig - alle vier unbekannt, nie 0.", p))
    g0 = acht_bild()
    g0.w[4009] = 0
    g0.bits(1, 0)
    g0.bits(2, 0xFFFF)
    faelle.append(fall("W4 nicht-gueltig",
                       "Park-Gültig-Wort 0, Bit-Wort von Windrad 1 ist 0 und von Windrad 2 0xFFFF: ihre Wörter zählen "
                       "nicht.", g0))
    faelle.append(fall("W5 genullte-bloecke",
                       "Gesetzte Gültig-Bits über genullten Wörtern: Zustand 0 steht nicht in der Liste (Grund fremd) "
                       "und wird nie zu einem Zustand; Leistung 0 ist ein Wert.", _genullt()))
    t = Bild(n=1)
    park(t, -1, 0, 65534, 1000, 0, 0)
    windrad(t, 1, -1, 0, None, 8, 0xFFFFFFFE, None, 8)
    faelle.append(fall("W6 ungueltig-und-fremd",
                       "Typ-Maximum trotz gesetztem Bit ist unbekannt; -1 in S32 ist ein Wert; Zustand 8 und Grund 8 "
                       "stehen nicht in der Liste.", t))
    k = Bild(n=1)
    faelle.append(fall("W7 kopf-zu-kurz", "Neun Kopfwörter: nicht lesbar, kein Wert.", k,
                       segs=[{"ab": BASIS, "woerter": [k.w[BASIS + i] for i in range(9)]}]))
    faelle.append(fall("W8 signatur-biogas-bild", "Das Biogas-Bild (VP BG) ist kein Wind-Bild (VP WI).",
                       Bild(kopf=[0x5650, 0x4247, 0x0102, 0x0304, 0x0100, 0, 0, 0, 5, 0xF])))
    faelle.append(fall("W9 hauptversion-2", "Hauptversion 2: nicht lesbar.", Bild(n=1, version=0x0200)))
    faelle.append(fall("W10 wortfolge-falsch", "Niederwertiges Wort zuerst gepackt: Prüfwert 0x0304 0x0102.",
                       Bild(n=1, kopf=[0x5650, 0x5749, 0x0304, 0x0102, 0x0100, 1, 0, 0, 5, 0xF])))
    faelle.append(fall("W11 einundzwanzig-windraeder", "21 Windräder sind mehr als das Bild trägt: nicht lesbar, "
                       "kein halbes Bild.", Bild(n=21)))
    faelle.append(fall("W12 anzahl-typ-maximum", "Anzahl 0xFFFF: nicht lesbar.",
                       Bild(kopf=[0x5650, 0x5749, 0x0102, 0x0304, 0x0100, 0xFFFF, 0, 0, 5, 0xF])))
    z = zwanzig_bild()
    faelle.append(fall("W13 block-fehlt", "Die letzte Anfrage blieb aus: das ganze Bild ist nicht lesbar, nie die "
                       "halben Werte.", z, segs=segmente(z, plane(20)[:-1])))
    n = acht_bild()
    n.w[4004] = 0x0101
    n.w[4009] = 0x00FF
    faelle.append(fall("W14 nebenversion-1-1", "Nebenversion 1.1 und unbekannte gesetzte Bits: ein 1.0-Leser liest "
                       "weiter.", n))

    folgen = []
    for name, herzen in (("H1 laeuft", [100, 160, 220]), ("H2 steht", [500, 500, 500, 500, 560]),
                         ("H3 nicht-lesbar-dazwischen", [700, 700, None, 700]), ("H4 ueberlauf", [65500, 20]),
                         ("H5 neustart", [30000, 12])):
        vorher, steht, out = None, 0, []
        for h in herzen:
            if h is None:
                out.append({"herzschlag": None, "urteil": None, "steht": steht, "stale": steht >= 2})
                continue
            u = urteil(vorher, h)
            steht = steht + 1 if u == "steht" else 0
            out.append({"herzschlag": h, "urteil": u, "steht": steht, "stale": steht >= 2})
            vorher = h
        folgen.append({"name": name, "lesungen": out})

    plaene = []
    for n in (0, 1, 5, 6, 12, 13, 19, 20):
        an = plane(n)
        plaene.append({"n_windraeder": n, "anfragen": an, "woerter": sum(x for _, x in an),
                       "werte_je_minute": werte_je_minute(n)})
    assert werte_je_minute(20) < WERTE_GRENZE

    felder = []
    for a, name, versatz, typ, art, einheit, skala, kadenz, deckt, vokab, aenderung in FELDER:
        e = {"abschnitt": a, "feld": name, "versatz": versatz, "typ": typ, "woerter": TYPEN[typ][0], "art": art,
             "einheit": einheit, "skala": skala, "kadenz_s": kadenz, "deckt_durch": deckt, "bei_aenderung": aenderung,
             "punkt": vorlage(a, name)}
        if vokab:
            e["vokabular"] = {str(c): wort for c, wort in vokab.items()}
        felder.append(e)

    return {
        "_comment": ["VoltPilot-Wind-Bild v1. Die Prosa steht in wind-bild.md, der Aufbau, die Lese-Fälle, die",
                     "Pläne und die Herzschlag-Folgen stehen HIER. ERZEUGT von tools/wind_bild_vektoren.py - nicht",
                     "von Hand ändern: Datei, Vertrag und alle Leser ziehen gemeinsam nach."],
        "schema_version": "1.0",
        "vertrag": "./wind-bild.md",
        "pruefer": ["edge-app/core/internal/windbild/vertrag_test.go",
                    "services/api/src/test/java/com/voltpilot/api/wind/WindBildVektorenTest.java",
                    "frontend/portal/src/windBild.test.ts"],
        "registerbild": {"signatur": "VP WI", "signatur_woerter": [0x5650, 0x5749],
                         "wortfolge_woerter": [0x0102, 0x0304], "hauptversion": 1, "nebenversion": 0,
                         "version_wort": 0x0100, "funktionscode": 4, "basis": BASIS},
        "abschnitte": [
            {"kurz": "K", "titel": "Kopf", "start": KOPF[0], "woerter": KOPF[1]},
            {"kurz": "P", "titel": "Park", "start": PARK[0], "woerter": PARK[1]},
            {"kurz": "R", "titel": "Windrad", "start": RAD[0], "block": RAD[1], "hoechstens": RAD[2]},
        ],
        "kopf": {"signatur": 0, "wortfolge": 2, "version": 4, "n_windraeder": 5, "herzschlag": 8, "gueltig": 9},
        "park_bits": PARK_BITS,
        "rad_bits": RAD_BITS,
        "rad_bit_wort": BITWORT,
        "typen": [{"typ": t, "woerter": v[0], "ungueltig": v[1], "vorzeichen": v[2]} for t, v in TYPEN.items()],
        "felder": felder,
        "lesen": {"max_woerter_je_anfrage": MAX_WOERTER_JE_ANFRAGE, "lesetakt_s": 60,
                  "werte_je_minute_grenze": WERTE_GRENZE, "frische_grenze_s": 180, "stehtab_lesungen": 3,
                  "ueberlauf_schritt_max": 600,
                  "gruende": ["zu_wenig_woerter", "signatur_fremd", "version_fremd", "wortfolge_falsch",
                              "anzahl_ungueltig"]},
        "faelle": faelle,
        "plaene": plaene,
        "folgen": folgen,
    }


def _genullt():
    b = Bild(n=2, herz=7)
    b.bits(1, 0b1111)
    b.bits(2, 0b1111)
    return b


def main():
    text = json.dumps(baue(), ensure_ascii=False, indent=1) + "\n"
    if "--pruefen" in sys.argv:
        sys.exit(0 if ZIEL.exists() and ZIEL.read_text() == text else 1)
    ZIEL.write_text(text)


if __name__ == "__main__":
    main()
