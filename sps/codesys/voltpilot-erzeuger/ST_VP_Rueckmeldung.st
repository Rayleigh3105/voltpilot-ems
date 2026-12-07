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

   ST_VP_Rueckmeldung: was das Anlagenprogramm für das Ziel eines Stellplatzes
   gerade anwendet, gleich woher es kommt (Quittung „wirksam“, Urteil „überstimmt“).
   ===================================================================== *)
(* Was das Anlagenprogramm für das Ziel eines Stellplatzes gerade anwendet, gleich woher es kommt. *)
TYPE ST_VP_Rueckmeldung :
STRUCT
    diWirksam       : DINT;
    (* FALSE: niemand begrenzt oder stellt gerade - im Bild steht dann das Typ-Maximum *)
    xWirksamBekannt : BOOL;
    (* eine Stelle mit Vorrang bestimmt statt des Wunschs *)
    xUeberstimmt    : BOOL;
END_STRUCT
END_TYPE
