(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   ST_VP_BiogasMotor: die Werte eines Motors aus der Motorsteuerung (§7), zum
   Beispiel easYgen über Modbus. Nur lesen: nichts davon geht an den Motor.
   einheit ist die Nummer des Motors im Erzeuger-Bild (1 bis 10). Die Wartung
   zählt Betriebsstunden bis zur nächsten Wartung, negativ = überfällig.
   Fehlercode 0 heißt kein Fehler und ist mit fehler_gueltig ein Wert.
   ===================================================================== *)
TYPE ST_VP_BiogasMotor :
STRUCT
    einheit               : UINT := 16#FFFF;  // 1 bis 10, nicht gedeckt
    temperaturen_gueltig  : BOOL;             // bits Bit 0, deckt kuehlwasser, abgas, oeldruck
    zaehler_gueltig       : BOOL;             // bits Bit 1, deckt betriebsstunden, starts, energie
    wartung_gueltig       : BOOL;             // bits Bit 2, deckt wartung
    fehler_gueltig        : BOOL;             // bits Bit 3, deckt fehler1 bis fehler4
    kuehlwasser           : INT  := 16#7FFF;  // 0,1 °C
    abgas                 : INT  := 16#7FFF;  // °C
    oeldruck              : UINT := 16#FFFF;  // 0,01 bar
    betriebsstunden       : UDINT := 16#FFFFFFFF; // h
    starts                : UDINT := 16#FFFFFFFF;
    energie               : UDINT := 16#FFFFFFFF; // kWh
    wartung               : INT  := 16#7FFF;  // h bis zur Wartung
    fehler1               : UINT := 16#FFFF;  // Fehlercodes der Motorsteuerung, 0 = kein Fehler
    fehler2               : UINT := 16#FFFF;
    fehler3               : UINT := 16#FFFF;
    fehler4               : UINT := 16#FFFF;
    name                  : STRING(32);
END_STRUCT
END_TYPE
