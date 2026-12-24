(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   ST_VP_BiogasAntrieb: ein Antrieb, Rührwerk, Pumpe, Gasgebläse oder Eintrag
   (§6). Das Bild liest nur Zustand und Strom; schalten tut es nie.
   behaelter ist 0 (keiner) oder 1 bis 8, der Behälter, in dem der Antrieb arbeitet.
   ===================================================================== *)
TYPE ST_VP_BiogasAntrieb :
STRUCT
    art               : UINT := 16#FFFF;      // GVL_VP_BiogasKonst.ANTRIEB_…
    behaelter         : UINT := 16#FFFF;      // 0 keiner, 1 bis 8
    zustand_gueltig   : BOOL;                 // bits Bit 0, deckt zustand und laufzeit_heute
    strom_gueltig     : BOOL;                 // bits Bit 1, deckt strom
    zustand           : UINT := 16#FFFF;      // GVL_VP_BiogasKonst.ZUSTAND_…
    strom             : UINT := 16#FFFF;      // 0,1 A
    laufzeit_heute    : UINT := 16#FFFF;      // min
    name              : STRING(32);
END_STRUCT
END_TYPE
