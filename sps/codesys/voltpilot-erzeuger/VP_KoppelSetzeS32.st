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

   VP_KoppelSetzeS32: ein vorzeichenbehafteter 32-bit-Wert in zwei Wörter der
   Quittung; ohne xBekannt das Typ-Maximum 16#7FFF_FFFF (ungültig, Vertrag §1).
   ===================================================================== *)
FUNCTION VP_KoppelSetzeS32 : BOOL
VAR_IN_OUT
    aQ : T_VP_KoppelQuittung;
END_VAR
VAR_INPUT
    uiAdresse : UINT;
    diWert    : DINT;
    xBekannt  : BOOL;
END_VAR
IF xBekannt THEN
    (* Zweierkomplement: DINT_TO_UDINT behält das Bitmuster *)
    VP_KoppelSetzeU32(aQ := aQ, uiAdresse := uiAdresse, udiWert := DINT_TO_UDINT(diWert));
ELSE
    aQ[uiAdresse] := 16#7FFF;
    aQ[uiAdresse + 1] := 16#FFFF;
END_IF
VP_KoppelSetzeS32 := xBekannt;
