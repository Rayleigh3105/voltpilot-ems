(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Erzeuger“ 1.0 · Bild 0x0100 (schlanke Fassung)

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; geprüft über den
   Python-Zwilling werkzeuge/bild_zwilling.py, Funktion wort_tief, gegen die
   Vektoren (werkzeuge/pruefe_vektoren.py). Übersetzen: Captain (EZ-4).

   F_VP_WortTief: niederwertiges Wort eines 32-bit-Werts; steht im Bild an
   der zweiten Adresse (Vertrag §1). Gegenstück zu F_VP_WortHoch.
   ===================================================================== *)
FUNCTION F_VP_WortTief : WORD
VAR_INPUT
    dwWert : DWORD;
END_VAR

F_VP_WortTief := DWORD_TO_WORD(dwWert AND 16#0000FFFF);
