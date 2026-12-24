(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   F_VP_BiogasMotorStoerung: TRUE, wenn die Motorsteuerung mindestens einen
   Fehlercode meldet, der weder 0 (kein Fehler) noch 16#FFFF (unbekannt, auch der
   Startwert eines nicht gefüllten Felds) ist. Ohne gültige Fehlercodes ist die Antwort
   FALSE: wer nichts weiß, meldet keine Störung (das Bild selbst trägt dann
   „unbekannt“). Das Anlagenprogramm setzt damit die Sammelstörung des
   Erzeuger-Bilds: stBild.a_sammelstoerung := F_VP_BiogasMotorStoerung(stMotor);
   bei mehreren Motoren mit OR. Es liest nur; an den Motor geht nichts.
   ===================================================================== *)
FUNCTION F_VP_BiogasMotorStoerung : BOOL
VAR_INPUT
    stMotor : ST_VP_BiogasMotor;
END_VAR

F_VP_BiogasMotorStoerung := stMotor.fehler_gueltig
    AND (((stMotor.fehler1 <> 0) AND (stMotor.fehler1 <> 16#FFFF))
      OR ((stMotor.fehler2 <> 0) AND (stMotor.fehler2 <> 16#FFFF))
      OR ((stMotor.fehler3 <> 0) AND (stMotor.fehler3 <> 16#FFFF))
      OR ((stMotor.fehler4 <> 0) AND (stMotor.fehler4 <> 16#FFFF)));
