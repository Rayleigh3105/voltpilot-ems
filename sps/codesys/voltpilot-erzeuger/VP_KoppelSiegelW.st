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

   VP_KoppelSiegelW: Siegel des Wunschs über die Wörter 0..14 und 16..63
   (Vertrag §8); Startwert 16#FFFF.
   ===================================================================== *)
(* Siegel des Wunschs: über die Wörter 0..14 und 16..63 (Vertrag §8). *)
FUNCTION VP_KoppelSiegelW : WORD
VAR_IN_OUT
    aW : T_VP_KoppelWunsch;
END_VAR
VAR
    wC : WORD;
    i  : UINT;
END_VAR
wC := 16#FFFF;
FOR i := 0 TO 63 DO
    IF i <> 15 THEN
        wC := VP_KoppelCrcWort(wCrc := wC, wWort := aW[i]);
    END_IF
END_FOR
VP_KoppelSiegelW := wC;
