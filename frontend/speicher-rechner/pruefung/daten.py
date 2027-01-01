"""Die Beispiel-Fälle der Gegenproben, unabhängig vom Rechenkern aufgebaut."""
import json
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

DATEN = Path(__file__).resolve().parent.parent / "test" / "daten"
SLOTS = 35040


def lade(name="reihen.bin"):
    roh = (DATEN / name).read_bytes()
    laenge = struct.unpack("<I", roh[:4])[0]
    kopf = json.loads(roh[4:4 + laenge])
    o = 4 + laenge
    reihen = {}
    for n, faktor in kopf["reihen"]:
        reihen[n] = np.frombuffer(roh, "<i2", SLOTS, o).astype(float) * faktor
        o += 2 * SLOTS
    return reihen


@dataclass
class Fall:
    last: np.ndarray
    solar: np.ndarray
    boerse: np.ndarray
    kauf: np.ndarray
    erloes: np.ndarray
    netz: tuple | None
    einspeisegrenze: float
    netzladen: bool
    wirkungsgrad: float
    mittlere_kapazitaet: float
    leistung_je_kwh: float
    verschleiss: float
    standby_eur: float
    ap_im_kauf: float = 0.0
    kosten_ohne: float = 0.0

    def jahreskosten(self, kauf, erloes, bezug, spitze, mit_speicher):
        kosten = kauf - erloes + (self.standby_eur if mit_speicher else 0.0)
        if self.netz:
            lp1, ap1, lp2, ap2 = self.netz
            lp, ap = (lp2, ap2) if bezug / spitze >= 2500 else (lp1, ap1)
            kosten += bezug * (ap - self.ap_im_kauf) + spitze * lp
        return kosten


def ohne_speicher(f):
    netz = np.maximum(f.last - f.solar, -f.einspeisegrenze)
    bezug = np.maximum(netz, 0)
    einsp = np.maximum(-netz, 0)
    return (bezug * f.kauf).sum() * 0.25, (einsp * f.erloes).sum() * 0.25, bezug.sum() * 0.25, bezug.max()


def fall(art, reihen=None, last=None):
    r = reihen or lade()
    if art == "haus":
        L = last if last is not None else r["H2"] * (4500 / (r["H2"].sum() / 4))
        S = r["S"] * 10
        f = Fall(L, S, r["p25"], np.full(SLOTS, 0.33), np.where(r["p25"] < 0, 0.0, 0.07), None, 5.0, False,
                 0.90, 0.85, 0.5, 0.02, 10 * 8.76 * 0.33)
    else:
        L = last if last is not None else r["LG29"] * (389000 / (r["LG29"].sum() / 4))
        S = r["OW"] * 90
        spot = r["p25"] / 1000
        f = Fall(L, S, r["p25"], spot + 0.0483, np.where(spot < 0, 0.0, 0.062),
                 (16.86, 0.0719, 162.98, 0.0135), 1e9, True, 0.88, 0.92, 0.5, 0.02, 60 * 8.76 * 0.2)
        _, _, bezug, spitze = ohne_speicher(f)
        f.ap_im_kauf = 0.0135 if bezug / spitze >= 2500 else 0.0719
        f.kauf = f.kauf + f.ap_im_kauf
    kauf, erloes, bezug, spitze = ohne_speicher(f)
    f.kosten_ohne = f.jahreskosten(kauf, erloes, bezug, spitze, mit_speicher=False)
    return f
