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

   ST_VP_Wunsch: der zugelassene Wunsch eines Stellplatzes, Ausgang von
   FB_VP_Koppelbild. Ohne xGilt fährt das Anlagenprogramm mit eigenen Werten.
   Grund (Vertrag §7): 0 keiner, 1 markt, 2 netz, 3 regel, 4 hand, 5 test,
     6 vertrag (Nebenversion 1.1; GVL_VP_Konst.KOPPEL_GRUND_…). Auskunft, keine
     Weiche: der Baustein reicht ihn unverändert durch; trägt der bindende Wunsch
     6 vertrag, meldet das Anlagenprogramm im Erzeuger-Bild quelle_p 2.
   ===================================================================== *)
(* Der zugelassene Wunsch eines Stellplatzes. Ohne xGilt fährt das Anlagenprogramm mit eigenen Werten. *)
TYPE ST_VP_Wunsch :
STRUCT
    xGilt    : BOOL;
    (* auf das Band des Angebots begrenzt; 0, solange xGilt FALSE ist *)
    diWert   : DINT;
    (* Auskunft, keine Weiche *)
    uiGrund  : UINT;
    (* Urteil wie im Bild (q_urteil): 0 kein_wunsch, 1 angenommen, 2 begrenzt, 3 art_fremd,
       4 wert_ungueltig, 5 nicht_bereit, 6 ueberstimmt, 7 abgelaufen *)
    uiUrteil : UINT;
END_STRUCT
END_TYPE
