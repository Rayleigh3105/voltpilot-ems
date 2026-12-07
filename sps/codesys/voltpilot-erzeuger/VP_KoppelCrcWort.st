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

   VP_KoppelCrcWort: ein Wort in die CRC-16/MODBUS (Polynom 16#A001 gespiegelt),
   erst das höherwertige Byte (Siegel, Vertrag §8).
   ===================================================================== *)
(* Ein Wort in die CRC-16/MODBUS (Polynom 16#A001 gespiegelt): erst das höherwertige Byte. *)
FUNCTION VP_KoppelCrcWort : WORD
VAR_INPUT
    wCrc  : WORD;
    wWort : WORD;
END_VAR
VAR
    wC    : WORD;
    wByte : WORD;
    k     : INT;
    i     : INT;
END_VAR
wC := wCrc;
FOR k := 0 TO 1 DO
    IF k = 0 THEN
        wByte := SHR(wWort, 8);
    ELSE
        wByte := wWort AND 16#00FF;
    END_IF
    wC := wC XOR wByte;
    FOR i := 1 TO 8 DO
        IF (wC AND 16#0001) <> 0 THEN
            wC := SHR(wC, 1) XOR 16#A001;
        ELSE
            wC := SHR(wC, 1);
        END_IF
    END_FOR
END_FOR
VP_KoppelCrcWort := wC;
