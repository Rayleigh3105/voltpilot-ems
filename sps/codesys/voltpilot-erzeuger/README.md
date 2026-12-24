# Koppelbild und Biogas-Bild aus „VoltPilot Erzeuger“ (Kopie, hier nicht ändern)

Die Bausteine `FB_VP_Koppelbild` und `FB_VP_BiogasBild` gehören zur SPS-Bibliothek **„VoltPilot Erzeuger“** im Repository voltpilot-sps (`bibliothek/erzeuger/`, ab Fassung 1.1, Entscheid EW-13 B; das Biogas-Bild ab Bibliotheksstand 2615).
Nur dort werden sie gepflegt, übersetzt und als Bibliothek ausgeliefert; Beschreibung und Aufruf stehen in deren `README.md`, Abschnitte `FB_VP_Koppelbild` und `FB_VP_BiogasBild`.

Die `.st`-Dateien hier sind **byte-gleiche Kopien** der Objekte, die beide Bausteine und die Vorlage BHKW brauchen:

- Koppelbild: `FB_VP_Koppelbild`, die Abbilder `T_VP_KoppelWunsch` und `T_VP_KoppelQuittung`, `ST_VP_Angebot`, `ST_VP_Rueckmeldung`, `ST_VP_Wunsch`, die Funktionen `VP_Koppel…` und `F_VP_Bit`.
- Biogas-Bild: `FB_VP_BiogasBild`, `ST_VP_BiogasBild` und seine Teilstrukturen `ST_VP_BiogasGas`, `…Behaelter`, `…Antrieb`, `…Motor`, die Konstanten `GVL_VP_Konst` und `GVL_VP_BiogasKonst`, die Packfunktionen `F_VP_WortHoch`, `F_VP_WortTief`, `F_VP_S16`, `F_VP_Ungueltig…` und `F_VP_TextIn16`.
- Für die Vorlage BHKW: `F_VP_BiogasMotorStoerung`, mit dem sie die Sammelstörung im Erzeuger-Bild setzt.

[`HERKUNFT.json`](HERKUNFT.json) nennt den Commit von voltpilot-sps, je Datei den sha256 und alle Objekte der Bibliothek.
`FB_VP_Analog420` (4 bis 20 mA) ist nicht kopiert: keine Vorlage hier ruft ihn auf.

Wozu die Kopie hier liegt:

- Grundprogramm, Probeprojekt und die Vorlagen PV und BHKW rufen das Koppelbild auf, die Vorlage BHKW dazu das Biogas-Bild; [`pruefer/pruefe.py`](../pruefer/pruefe.py) führt beide mit ihnen gegen die Vertragsvektoren aus ([`koppelbild-vectors.json`](../../../docs/contracts/v2/koppelbild-vectors.json) und [`biogas-bild-vectors.json`](../../../docs/contracts/v2/biogas-bild-vectors.json) bleiben in voltpilot-ems), auch im Release-Lauf von Edge Light ohne voltpilot-sps.
- [`pruefer/plcopen.py`](../pruefer/plcopen.py) legt die Objekte in die Projektdateien unter `plcopen/`, damit Grundprogramm und Vorlagen ohne die installierte Bibliothek importieren und übersetzen.

Wer eine Datei hier von Hand ändert, macht `pruefe.py` rot.
Ändern heißt: in voltpilot-sps ändern und dort prüfen (`werkzeuge/pruefe_koppelbild.py`, `werkzeuge/pruefe_biogasbild.py`), dann hier nachziehen:

```
python3 sps/codesys/pruefer/erzeuger_kopie.py --uebernimm <voltpilot-sps>   # Dateien und HERKUNFT.json neu
python3 sps/codesys/pruefer/pruefe.py --schreibe                             # erwartung.json und plcopen/*.xml neu
python3 sps/codesys/pruefer/pruefe.py --sps <voltpilot-sps>                  # Kopie byte-gleich mit dem Checkout
```

`--uebernimm` liest, welche Objekte die Bausteine brauchen, aus voltpilot-sps selbst (`werkzeuge/pruefe_koppelbild.py`: `KOPPELBILD_OBJEKTE` und `AUS_DER_BIBLIOTHEK`; `werkzeuge/pruefe_biogasbild.py`: `OBJEKTE`) und verlangt dort einen sauberen Stand.
`F_VP_BiogasMotorStoerung` steht in keiner dieser Listen, weil `FB_VP_BiogasBild` ihn nicht aufruft; `erzeuger_kopie.py` nennt ihn selbst (`VORLAGE_BRAUCHT`).
