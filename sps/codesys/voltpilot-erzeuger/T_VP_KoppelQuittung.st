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

   T_VP_KoppelQuittung: Abschnitt Q des Koppelbilds, 116 Wörter auf den
   Eingangsregistern 1000..1115; nur FB_VP_Koppelbild schreibt.
   ===================================================================== *)
(* Abschnitt Q: liegt auf den Eingangsregistern 1000..1115; nur der Baustein schreibt. *)
TYPE T_VP_KoppelQuittung : ARRAY[0..115] OF WORD;
END_TYPE
