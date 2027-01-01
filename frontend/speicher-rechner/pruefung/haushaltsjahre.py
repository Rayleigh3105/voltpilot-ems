#!/usr/bin/env python3
"""Baut test/daten/haushaltsjahre.bin: gemessene Haushalte über mehrere Kalenderjahre.

Aufruf: haushaltsjahre.py household_data_15min.csv household_power_consumption.txt
Quellen stehen in test/daten/README.md.
"""
import json
import struct
import sys

import numpy as np
import pandas as pd

import daten

ZIELJAHR = 2025
OPSD = {"A": ("residential4", (2016, 2017)), "B": ("residential5", (2016, 2017, 2018)),
        "C": ("residential6", (2016, 2017))}
UCI = (2007, 2008, 2009)


def opsd(pfad, haus):
    p = f"DE_KN_{haus}_"
    spalten = pd.read_csv(pfad, nrows=0).columns
    gesucht = [c for c in (p + "grid_import", p + "pv", p + "grid_export") if c in spalten]
    df = pd.read_csv(pfad, usecols=["utc_timestamp", *gesucht], index_col="utc_timestamp")
    df.index = pd.to_datetime(df.index, utc=True)
    # Zählerstände: Differenz ist die Energie der Viertelstunde davor
    d = df.diff()
    last = d[p + "grid_import"]
    for name, vorzeichen in (("pv", 1), ("grid_export", -1)):
        if p + name in d:
            last = last + vorzeichen * d[p + name].fillna(0)
    last.index = (d.index - pd.Timedelta(minutes=15)).tz_convert("Europe/Berlin").tz_localize(None)
    return (last.clip(lower=0) * 4).dropna()


def uci(pfad):
    df = pd.read_csv(pfad, sep=";", usecols=["Date", "Time", "Global_active_power"], na_values="?")
    t = pd.to_datetime(df["Date"] + " " + df["Time"], format="%d/%m/%Y %H:%M:%S")
    return pd.Series(df["Global_active_power"].to_numpy(), index=t).resample("15min").mean().dropna()


def ein_jahr(kw, jahr):
    """Ein Kalenderjahr in Viertelstunden, Wochentage auf das Zieljahr ausgerichtet."""
    j = kw[kw.index.year == jahr].groupby(level=0).mean()
    tage = {}
    for tag, w in j.groupby(j.index.normalize()):
        v = np.full(96, np.nan)
        v[(w.index.hour * 4 + w.index.minute // 15)] = w.to_numpy()
        if np.isfinite(v).sum() >= 48:
            tage[tag] = v
    for tag, v in tage.items():
        for d in (-7, 7, -14, 14, -1, 1):
            w = tage.get(tag + pd.Timedelta(days=d))
            if w is not None:
                v[np.isnan(v)] = w[np.isnan(v)]
        v[np.isnan(v)] = np.nanmean(v)
    reihe = []
    for i in range(365):
        ziel = pd.Timestamp(ZIELJAHR, 1, 1) + pd.Timedelta(days=i)
        passend = [t for t in tage if t.day_of_week == ziel.day_of_week]
        naechster = min(passend, key=lambda t: (min(abs(t.day_of_year - 1 - i), 365 - abs(t.day_of_year - 1 - i)), t))
        reihe.append(tage[naechster])
    return np.concatenate(reihe), len(tage)


def main(opsd_pfad, uci_pfad):
    reihen = {}
    for haus, (name, jahre) in OPSD.items():
        kw = opsd(opsd_pfad, name)
        for jahr in jahre:
            reihen[f"{haus}{jahr}"] = ein_jahr(kw, jahr)
    kw = uci(uci_pfad)
    for jahr in UCI:
        reihen[f"D{jahr}"] = ein_jahr(kw, jahr)
    kopf, teile = [], []
    for name, (v, tage) in reihen.items():
        faktor = float(v.max() / 32000)
        kopf.append([name, faktor])
        teile.append(np.round(v / faktor).astype("<i2").tobytes())
        print(name, "Tage", tage, "kWh", round(v.sum() / 4), "Spitze", round(float(v.max()), 2))
    j = json.dumps({"angaben": {"quellen": "siehe README.md"}, "reihen": kopf}).encode()
    j += b" " * (-len(j) % 4)
    (daten.DATEN / "haushaltsjahre.bin").write_bytes(struct.pack("<I", len(j)) + j + b"".join(teile))


if __name__ == "__main__":
    main(*sys.argv[1:3])
