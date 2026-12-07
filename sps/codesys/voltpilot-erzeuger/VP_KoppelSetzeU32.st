(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2612
   Vertrag „VoltPilot-Koppelbild“ 1.1 · Wunsch 0x0100/0x0101, Quittung 0x0100
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/koppelbild.md
   und koppelbild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst
   läuft im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren
   K1–K29 (werkzeuge/pruefe_koppelbild.py). Übersetzen: Captain (EZ-4).
   Umgezogen aus voltpilot-ems sps/codesys/bibliothek/VP_KoppelPacken.st
   (voltpilot-ems main 2d8e48494 vom 07.12.2026, EW-13 B).

   VP_KoppelSetzeU32: ein 32-bit-Wert in zwei Wörter der Quittung, höherwertiges
   Wort zuerst (Wortfolge wie im Erzeuger-Bild). Auch der Prüfwert 16#01020304
   der Quittung geht hierüber (Vertrag §1), nie als zwei Konstanten.
   ===================================================================== *)
FUNCTION VP_KoppelSetzeU32 : BOOL
VAR_IN_OUT
    aQ : T_VP_KoppelQuittung;
END_VAR
VAR_INPUT
    uiAdresse : UINT;
    udiWert   : UDINT;
END_VAR
aQ[uiAdresse] := UDINT_TO_WORD(SHR(udiWert, 16));
aQ[uiAdresse + 1] := UDINT_TO_WORD(udiWert AND 16#FFFF);
VP_KoppelSetzeU32 := TRUE;
