(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2612
   Vertrag „VoltPilot-Registerbild Erzeuger“ 1.0 · Bild 0x0100 (schlanke Fassung)

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; geprüft über den
   Python-Zwilling werkzeuge/bild_zwilling.py, Funktion bit, gegen die
   Vektoren (werkzeuge/pruefe_vektoren.py). Übersetzen: Captain (EZ-4).

   F_VP_Bit: ein Bit eines Bitfelds (Vertrag §4). Liefert das Wort mit
   genau diesem Bit gesetzt, wenn xWert TRUE ist, sonst 0; FB_VP_Bild
   verknüpft die Bits eines Felds mit OR. Bitnummern: GVL_VP_Konst.BIT_….
   ===================================================================== *)
FUNCTION F_VP_Bit : WORD
VAR_INPUT
    xWert : BOOL;
    iBit  : INT;     // 0 … 15
END_VAR

F_VP_Bit := SHL(BOOL_TO_WORD(xWert), iBit);
