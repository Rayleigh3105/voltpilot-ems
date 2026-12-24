(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   F_VP_TextIn16: einen Namen in 16 Wörter schreiben (Vertrag §9): 32 Zeichen,
   1 Byte je Zeichen (CODESYS STRING = ISO 8859-1), erstes Zeichen im
   höherwertigen Byte, nach dem ersten 0-Byte nur noch 0. Ein leerer Text gibt
   16 Nullwörter = „kein Name“. Wie F_VP_TextInBild, nur auf ein eigenes
   Feld von 16 Wörtern: das Biogas-Bild ist länger als das Erzeuger-Bild, ein
   ARRAY als VAR_IN_OUT muss aber genau dieselbe Länge haben.
   ===================================================================== *)
FUNCTION F_VP_TextIn16 : BOOL
VAR_INPUT
    sText : STRING(32);
END_VAR
VAR_IN_OUT
    aText : ARRAY[0..15] OF WORD;
END_VAR
VAR
    p     : POINTER TO BYTE;
    j     : INT;
    bHi   : BYTE;
    bLo   : BYTE;
    xEnde : BOOL;
END_VAR

p := ADR(sText);
xEnde := FALSE;
FOR j := 0 TO 15 DO
    IF (NOT xEnde) AND (p^ <> 0) THEN bHi := p^; p := p + 1; ELSE bHi := 0; xEnde := TRUE; END_IF
    IF (NOT xEnde) AND (p^ <> 0) THEN bLo := p^; p := p + 1; ELSE bLo := 0; xEnde := TRUE; END_IF
    aText[j] := SHL(BYTE_TO_WORD(bHi), 8) OR BYTE_TO_WORD(bLo);
END_FOR
F_VP_TextIn16 := TRUE;
