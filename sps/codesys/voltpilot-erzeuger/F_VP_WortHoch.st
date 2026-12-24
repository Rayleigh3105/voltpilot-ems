(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Erzeuger“ 1.0 · Bild 0x0100 (schlanke Fassung)

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; geprüft über den
   Python-Zwilling werkzeuge/bild_zwilling.py, Funktion wort_hoch, gegen die
   Vektoren (werkzeuge/pruefe_vektoren.py). Übersetzen: Captain (EZ-4).

   F_VP_WortHoch: höherwertiges Wort eines 32-bit-Werts. Jeder 32-bit-Wert
   steht im Bild höherwertiges Wort zuerst (Vertrag §1): Adresse a bekommt
   F_VP_WortHoch, Adresse a + 1 F_VP_WortTief. Auch der Prüfwert der
   Wortfolge geht hier durch (§1 Lesart 9) – packt diese Funktion falsch,
   meldet der Leser „wortfolge_falsch“ (E5) statt falscher Zahlen.
   UDINT: UDINT_TO_DWORD(x); DINT: F_VP_S32(x).
   ===================================================================== *)
FUNCTION F_VP_WortHoch : WORD
VAR_INPUT
    dwWert : DWORD;
END_VAR

F_VP_WortHoch := DWORD_TO_WORD(SHR(dwWert, 16));
