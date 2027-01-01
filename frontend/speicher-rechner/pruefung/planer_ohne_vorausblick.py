#!/usr/bin/env python3
"""Unabhängiger Planer ohne Blick in die Zukunft: die Gegenprobe zum Rechenkern.

Alle 15 Minuten ein neues lineares Programm (HiGHS) über 24 Stunden. Er kennt die laufende
Viertelstunde, die Börsenpreise von heute (ab 13 Uhr auch von morgen) und die Vergangenheit:
Last als Mittel der gleichen Wochenzeit der letzten vier Wochen, Solarertrag als Mittel der
letzten drei Tage, beides mit der Abweichung der letzten Stunde nachgeführt.
Er teilt keinen Code mit dem Rechenkern; Fall und Abrechnung stehen hier ein zweites Mal.

Aufruf: planer_ohne_vorausblick.py haus|betrieb KWH [ANTEIL]
ANTEIL (Betrieb): Anteil der Kapazität, der für Lastspitzen gefüllt bleiben soll.
"""
import json
import sys

import highspy
import numpy as np
import scipy.sparse as sp

import daten

DT = 0.25
H = 96
TAG = 96


def spitzenziel(x, kwh, leistung, eta):
    unten, oben = max(0.0, x.max() - leistung), x.max()
    for _ in range(18):
        m = (unten + oben) / 2
        s, ok = kwh, True
        for v in x:
            if v > m:
                s -= (v - m) * DT / eta
                if s < 0:
                    ok = False
                    break
            else:
                s = min(kwh, s + min(leistung, m - v) * DT * eta)
        unten, oben = (unten, m) if ok else (m, oben)
    return oben


def prognosen(last, solar):
    n = len(last)
    lf, sf = np.zeros(n), np.zeros(n)
    for t in range(n):
        wochen = [last[t - 672 * k] for k in (1, 2, 3, 4) if t - 672 * k >= 0]
        lf[t] = np.mean(wochen) if wochen else (last[t - TAG] if t >= TAG else 0.0)
        tage = [solar[t - TAG * k] for k in (1, 2, 3) if t - TAG * k >= 0]
        sf[t] = np.mean(tage) if tage else 0.0
    return lf, sf


def fahre(fall, kwh, anteil):
    L, S, pi, pe = fall.last, fall.solar, fall.kauf, fall.erloes
    T = len(L)
    eta = fall.wirkungsgrad ** 0.5
    Ek = kwh * fall.mittlere_kapazitaet
    P = Ek * fall.leistung_je_kwh
    F = fall.einspeisegrenze
    Z = 1e9
    boden = 0.0
    if fall.netz and anteil > 0:
        Z = spitzenziel(L - S, Ek * anteil, P, eta) * 1.003
        boden = anteil * Ek

    I = sp.identity(H, format="csr")
    O = sp.csr_matrix((H, H))
    sub = sp.diags([np.ones(H - 1)], [-1], format="csr")
    # Spalten: Laden aus Solar, aus Netz, Entladen, Einspeisen, Stand, über Ziel, unter Boden, abgeregelt
    A = sp.vstack([
        sp.hstack([-I * DT * eta, -I * DT * eta, I * DT / eta, O, I - sub, O, O, O]),
        sp.hstack([I, I, O, O, O, O, O, O]),
        sp.hstack([I, O, O, I, O, O, O, I]),
        sp.hstack([O, I, -I, O, O, -I, O, O]),
        sp.hstack([O, O, O, O, I, O, I, O]),
    ], format="csr")
    N, M = 8 * H, 5 * H
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    h.setOptionValue("threads", 1)
    lp = highspy.HighsLp()
    lp.num_col_, lp.num_row_ = N, M
    lp.col_cost_ = np.zeros(N)
    lp.col_lower_, lp.col_upper_ = np.zeros(N), np.full(N, 1e30)
    lp.row_lower_, lp.row_upper_ = np.full(M, -1e30), np.full(M, 1e30)
    lp.a_matrix_.format_ = highspy.MatrixFormat.kRowwise
    lp.a_matrix_.start_, lp.a_matrix_.index_, lp.a_matrix_.value_ = A.indptr, A.indices, A.data
    h.passModel(lp)
    spalten = np.arange(N, dtype=np.int32)
    zeilen = [int(i) for i in range(M)]

    lf_all, sf_all = prognosen(L, S)
    abkling = np.exp(-np.arange(H) / 8)
    soc = Ek * 0.5
    kauf = erloes = bezug = spitze = 0.0
    netzladen = fall.netzladen
    for t in range(T):
        k = np.arange(t, t + H)
        k = np.where(k < T, k, T - 1)
        lf, sf = lf_all[k].copy(), sf_all[k].copy()
        if t >= 4:
            lf = np.maximum(0, lf + (L[t - 4:t] - lf_all[t - 4:t]).mean() * abkling)
            sf = np.maximum(0, sf + (S[t - 4:t] - sf_all[t - 4:t]).mean() * abkling)
        lf[0], sf[0] = L[t], S[t]
        bekannt_bis = (t // TAG + (2 if (t % TAG) >= 52 else 1)) * TAG
        kp = np.where(k < bekannt_bis, k, np.maximum(k - TAG, 0))
        pf, ef = pi[kp], pe[kp]
        x = lf - sf
        ueber, bedarf = np.maximum(0, -x), np.maximum(0, x)
        c = np.concatenate([
            np.zeros(H), pf * DT, -pf * DT + fall.verschleiss * DT, -ef * DT, np.zeros(H),
            np.full(H, 20.0), np.full(H, 0.06), np.zeros(H),
        ])
        # bei Gleichstand früher laden statt später
        c[:H] += np.arange(H) * 1e-6
        c[5 * H - 1] -= pf.mean() * eta * 0.9
        oben = np.concatenate([
            np.minimum(ueber, P), np.full(H, P if netzladen else 0.0), np.minimum(bedarf, P),
            np.minimum(ueber, F), np.full(H, Ek), np.full(H, 1e30), np.full(H, 1e30), ueber,
        ])
        stand = np.zeros(H)
        stand[0] = soc
        unten_z = np.concatenate([stand, np.full(H, -1e30), ueber, np.full(H, -1e30), np.full(H, boden)])
        oben_z = np.concatenate([
            stand, np.full(H, P), ueber, (Z if Z < 1e8 else 1e30) - bedarf,
            np.full(H, 1e30),
        ])
        h.changeColsCost(N, spalten, c)
        h.changeColsBounds(N, spalten, np.zeros(N), oben)
        for i in zeilen:
            h.changeRowBounds(i, unten_z[i], oben_z[i])
        h.run()
        s = h.getSolution().col_value
        b = s[0] + s[H] - s[2 * H]
        xr = L[t] - S[t]
        if xr + b > Z:
            b = max(Z - xr, -P, -soc * eta / DT)
        b = min(b, P, (Ek - soc) / (DT * eta))
        b = max(b, -P, -soc * eta / DT)
        g = max(xr + b, -F)
        if g > 0:
            kauf += g * DT * pi[t]
            bezug += g * DT
            spitze = max(spitze, g)
            Z = max(Z, g) if Z < 1e8 else Z
        else:
            erloes -= g * DT * pe[t]
        soc = min(Ek, max(0.0, soc + b * DT * (eta if b > 0 else 1 / eta)))
    kosten = fall.jahreskosten(kauf, erloes, bezug, spitze, mit_speicher=True)
    return {"kwh": kwh, "anteil": anteil, "vorteil": fall.kosten_ohne - kosten, "spitze": spitze}


if __name__ == "__main__":
    fall = daten.fall(sys.argv[1])
    print(json.dumps(fahre(fall, float(sys.argv[2]), float(sys.argv[3]) if len(sys.argv) > 3 else 0.0)))
