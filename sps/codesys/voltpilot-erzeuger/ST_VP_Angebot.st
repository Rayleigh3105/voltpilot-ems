(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2612
   Vertrag „VoltPilot-Koppelbild“ 1.1 · Wunsch 0x0100/0x0101, Quittung 0x0100
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/koppelbild.md
   und koppelbild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst
   läuft im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren
   K1–K29 (werkzeuge/pruefe_koppelbild.py). Übersetzen: Captain (EZ-4).
   Umgezogen aus voltpilot-ems sps/codesys/bibliothek/VP_KoppelTypen.st
   (voltpilot-ems main 2d8e48494 vom 07.12.2026, EW-13 B).

   ST_VP_Angebot: was ein Stellplatz anbietet. Das Anlagenprogramm sieht keine
   Register: es trägt je Stellplatz ein Angebot ein, liest den Wunsch am
   Ausgang von FB_VP_Koppelbild und meldet zurück, was es wirklich anwendet.
   Codes (Vertrag §7):
     Art  0 keiner, 1 limit_w (W), 2 limit_pct (0,1 %), 3 setpoint_w (W, Speicher + lädt),
          4 on_off (0/1), 5 mode (1..8), 6 setpoint_c (0,1 °C)
     Ziel 1 erzeugung_gesamt, 2 erzeugungseinheit, 3 speicher, 4 verbraucher, 5 netzbezug,
          6 einspeisung, 7 probe
   ===================================================================== *)
(* Was ein Stellplatz anbietet. uiArt 0 = Platz leer. Band in den Einheiten der Art. *)
TYPE ST_VP_Angebot :
STRUCT
    uiArt           : UINT;
    uiZiel          : UINT;
    uiNr            : UINT;
    diMin           : DINT;
    diMax           : DINT;
    (* der Stellplatz kann jetzt gestellt werden *)
    xBereit         : BOOL;
    (* Gründe für "nicht bereit"; Hand/Ort setzt der Baustein aus xHandOrt selbst *)
    xGrundStoerung  : BOOL;
    xGrundHandOrt   : BOOL;
    xGrundWartung   : BOOL;
    (* eine Stelle mit Vorrang bestimmt gerade (Netzbetreiber, Direktvermarkter, Schutz) *)
    xGrundVorrang   : BOOL;
    xGrundSonstiger : BOOL;
END_STRUCT
END_TYPE
