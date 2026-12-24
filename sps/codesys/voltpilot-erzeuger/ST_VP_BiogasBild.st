(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   ST_VP_BiogasBild: alle Werte des Biogas-Bilds, wie das Anlagenprogramm sie
   kennt. FB_VP_BiogasBild packt daraus die Wörter. Behälter, Antriebe und
   Motoren zählen in Feldern ab 1 (wie die Schlüssel biogas.b[1] des Vertrags);
   anzahl_… sagt, wie viele davon im Bild stehen. Mehr als der Vertrag
   erlaubt (8, 16, 4) ist der Fehlerweg des Bausteins.
   ===================================================================== *)
TYPE ST_VP_BiogasBild :
STRUCT
    gas              : ST_VP_BiogasGas;
    anzahl_behaelter : UINT;                  // 0 bis 8
    anzahl_antriebe  : UINT;                  // 0 bis 16
    anzahl_motoren   : UINT;                  // 0 bis 4
    behaelter        : ARRAY[1..8]  OF ST_VP_BiogasBehaelter;
    antriebe         : ARRAY[1..16] OF ST_VP_BiogasAntrieb;
    motoren          : ARRAY[1..4]  OF ST_VP_BiogasMotor;
END_STRUCT
END_TYPE
