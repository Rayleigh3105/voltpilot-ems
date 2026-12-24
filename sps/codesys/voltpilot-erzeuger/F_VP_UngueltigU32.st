(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Erzeuger“ 1.0 · Bild 0x0100 (schlanke Fassung)

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; geprüft über den
   Python-Zwilling werkzeuge/bild_zwilling.py, Funktion ungueltig_u32, gegen die
   Vektoren (werkzeuge/pruefe_vektoren.py). Übersetzen: Captain (EZ-4).

   F_VP_UngueltigU32: der Wert, wenn er gültig ist, sonst das Typ-Maximum
   16#FFFFFFFF (Vertrag §1: ungültig ist nie 0). FB_VP_Bild nimmt sie für jeden
   Wert, den ein Gültig-Bit deckt (§4): ist das Bit 0, steht im Wort das
   Typ-Maximum, und der Leser liest es nicht.
   ===================================================================== *)
FUNCTION F_VP_UngueltigU32 : UDINT
VAR_INPUT
    xGueltig : BOOL;
    udiWert : UDINT;
END_VAR

IF xGueltig THEN
    F_VP_UngueltigU32 := udiWert;
ELSE
    F_VP_UngueltigU32 := GVL_VP_Konst.U32_UNGUELTIG;
END_IF
