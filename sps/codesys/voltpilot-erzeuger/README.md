# Koppelbild-Baustein aus „VoltPilot Erzeuger“ (Kopie, hier nicht ändern)

Der Baustein `FB_VP_Koppelbild` gehört zur SPS-Bibliothek **„VoltPilot Erzeuger“** im Repository voltpilot-sps (`bibliothek/erzeuger/`, ab Fassung 1.1, Entscheid EW-13 B).
Nur dort wird er gepflegt, übersetzt und als Bibliothek ausgeliefert; Beschreibung und Aufruf stehen in deren `README.md`, Abschnitt `FB_VP_Koppelbild`.

Die `.st`-Dateien hier sind **byte-gleiche Kopien** der Objekte, die der Baustein braucht: `FB_VP_Koppelbild`, die Abbilder `T_VP_KoppelWunsch` und `T_VP_KoppelQuittung`, `ST_VP_Angebot`, `ST_VP_Rueckmeldung`, `ST_VP_Wunsch`, die Funktionen `VP_Koppel…` und `F_VP_Bit`.
[`HERKUNFT.json`](HERKUNFT.json) nennt den Commit von voltpilot-sps, je Datei den sha256 und alle Objekte der Bibliothek.

Wozu die Kopie hier liegt:

- Grundprogramm, Probeprojekt und die Vorlagen PV und BHKW rufen den Baustein auf; [`pruefer/pruefe.py`](../pruefer/pruefe.py) führt ihn mit ihnen gegen die Vertragsvektoren aus ([`koppelbild-vectors.json`](../../../docs/contracts/v2/koppelbild-vectors.json) bleibt in voltpilot-ems), auch im Release-Lauf von Edge Light ohne voltpilot-sps.
- [`pruefer/plcopen.py`](../pruefer/plcopen.py) legt die Objekte in die Projektdateien unter `plcopen/`, damit Grundprogramm und Vorlagen ohne die installierte Bibliothek importieren und übersetzen.

Wer eine Datei hier von Hand ändert, macht `pruefe.py` rot.
Ändern heißt: in voltpilot-sps ändern und dort prüfen (`werkzeuge/pruefe_koppelbild.py`), dann hier nachziehen:

```
python3 sps/codesys/pruefer/erzeuger_kopie.py --uebernimm <voltpilot-sps>   # Dateien und HERKUNFT.json neu
python3 sps/codesys/pruefer/pruefe.py --schreibe                             # erwartung.json und plcopen/*.xml neu
python3 sps/codesys/pruefer/pruefe.py --sps <voltpilot-sps>                  # Kopie byte-gleich mit dem Checkout
```

`--uebernimm` liest, welche Objekte der Baustein braucht, aus voltpilot-sps selbst (`werkzeuge/pruefe_koppelbild.py`, `KOPPELBILD_OBJEKTE` und `AUS_DER_BIBLIOTHEK`) und verlangt dort einen sauberen Stand.
