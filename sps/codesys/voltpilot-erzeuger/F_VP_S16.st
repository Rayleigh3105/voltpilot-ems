(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Erzeuger“ 1.0 · Bild 0x0100 (schlanke Fassung)

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; geprüft über den
   Python-Zwilling werkzeuge/bild_zwilling.py, Funktion s16, gegen die
   Vektoren (werkzeuge/pruefe_vektoren.py). Übersetzen: Captain (EZ-4).

   F_VP_S16: INT als Wort im Zweierkomplement (Vertrag §1, §7 Schritt 4):
   −1 → 16#FFFF, −950 → 16#FC4A (n_cosphi in E1), 32767 → 16#7FFF (der
   Ungültig-Wert eines S16-Felds). Das Bitmuster bleibt, nur der Typ wechselt.
   ===================================================================== *)
FUNCTION F_VP_S16 : WORD
VAR_INPUT
    iWert : INT;
END_VAR

F_VP_S16 := INT_TO_WORD(iWert);
