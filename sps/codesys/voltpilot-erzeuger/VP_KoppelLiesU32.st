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

   VP_KoppelLiesU32: ein 32-bit-Wert aus zwei Wörtern des Wunschs, höherwertiges
   Wort zuerst.
   ===================================================================== *)
(* Ein 32-bit-Wert aus zwei Wörtern des Wunschs, höherwertiges Wort zuerst. *)
FUNCTION VP_KoppelLiesU32 : UDINT
VAR_IN_OUT
    aW : T_VP_KoppelWunsch;
END_VAR
VAR_INPUT
    uiAdresse : UINT;
END_VAR
VP_KoppelLiesU32 := SHL(WORD_TO_UDINT(aW[uiAdresse]), 16) OR WORD_TO_UDINT(aW[uiAdresse + 1]);
