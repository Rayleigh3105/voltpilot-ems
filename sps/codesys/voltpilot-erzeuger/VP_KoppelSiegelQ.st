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

   VP_KoppelSiegelQ: Siegel der Quittung über die Wörter 1000..1018 und
   1020..1115, hier 0..18 und 20..115 (Vertrag §8); Startwert 16#FFFF.
   ===================================================================== *)
(* Siegel der Quittung: über die Wörter 1000..1018 und 1020..1115, hier 0..18 und 20..115. *)
FUNCTION VP_KoppelSiegelQ : WORD
VAR_IN_OUT
    aQ : T_VP_KoppelQuittung;
END_VAR
VAR
    wC : WORD;
    i  : UINT;
END_VAR
wC := 16#FFFF;
FOR i := 0 TO 115 DO
    IF i <> 19 THEN
        wC := VP_KoppelCrcWort(wCrc := wC, wWort := aQ[i]);
    END_IF
END_FOR
VP_KoppelSiegelQ := wC;
