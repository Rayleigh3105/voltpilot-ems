(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   ST_VP_BiogasBehaelter: ein Behälter (§5). art und volumen gelten immer;
   temperatur und fuellstand deckt werte_gueltig, soll_temperatur deckt
   sollwert_gueltig. Ein Behälter ohne Soll lässt sollwert_gueltig FALSE.
   ===================================================================== *)
TYPE ST_VP_BiogasBehaelter :
STRUCT
    art               : UINT := 16#FFFF;      // GVL_VP_BiogasKonst.BEHAELTER_…
    werte_gueltig     : BOOL;                 // bits Bit 0
    sollwert_gueltig  : BOOL;                 // bits Bit 1
    stoerung          : BOOL;                 // bits Bit 2, Störung des Behälters (Sammelmeldung der Anlage)
    temperatur        : INT  := 16#7FFF;      // 0,1 °C
    soll_temperatur   : INT  := 16#7FFF;      // 0,1 °C
    fuellstand        : UINT := 16#FFFF;      // 0,1 %
    volumen           : UINT := 16#FFFF;      // m³, nicht gedeckt
    name              : STRING(32);           // Name im Bild, leer = keiner (ISO 8859-1)
END_STRUCT
END_TYPE
