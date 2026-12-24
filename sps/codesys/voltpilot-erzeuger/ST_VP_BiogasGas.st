(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   ST_VP_BiogasGas: Gas, Fackel und Druck in den Einheiten des Bilds (§4).
   Der Aufrufer rechnet in diese Einheiten um: Methan und CO2 in 0,1 %,
   Sauerstoff in 0,01 %, Fackelstunden in 0,1 h, Druck in mbar. Ein Gültig-
   Flag auf FALSE macht jeden gedeckten Wert im Bild zum Typ-Maximum
   (unbekannt, nie 0). Startwerte: Typ-Maximum, Flags FALSE, Zähler 0.
   ===================================================================== *)
TYPE ST_VP_BiogasGas :
STRUCT
    analyse_gueltig    : BOOL;                // Gültig-Bit 0, deckt methan bis analyse_alter_s
    methan             : UINT := 16#FFFF;     // 0,1 %
    co2                : UINT := 16#FFFF;     // 0,1 %
    sauerstoff         : UINT := 16#FFFF;     // 0,01 %
    schwefelwasserstoff : UINT := 16#FFFF;    // ppm
    analyse_alter_s    : UINT := 16#FFFF;     // s seit der letzten Messung der Analyse

    fackel_gueltig     : BOOL;                // Gültig-Bit 1, deckt fackel, fackel_stunden, fackel_starts
    fackel_an          : BOOL;                // fackel 1, sonst 0
    fackel_stunden     : UDINT := 16#FFFFFFFF; // 0,1 h
    fackel_starts      : UINT := 16#FFFF;

    gasmeldung_gueltig : BOOL;                // Gültig-Bit 3, deckt die drei Bits von gas_bits
    ueberdruck         : BOOL;                // gas_bits Bit 0, Zustand der Gasmeldung
    unterdruck         : BOOL;                // gas_bits Bit 1
    gaswarnung         : BOOL;                // gas_bits Bit 2

    druck_gueltig      : BOOL;                // Gültig-Bit 2, deckt speicherdruck
    speicherdruck      : INT := 16#7FFF;      // mbar, negativ = Unterdruck
END_STRUCT
END_TYPE
