(*
 * Die Abbilder, die der Modbus-TCP-Server des Geräts ausliefert und annimmt. Im CODESYS-Projekt
 * liegt diese Liste unter der Applikation; das Gerät "Modbus TCP Server" bildet ab (README,
 * Abschnitt "Was nur in der IDE geht"):
 *   - Eingangsregister 0..331 auf aErzeugerBild (Funktionscode 4),
 *   - Eingangsregister 1000..1115 auf aKoppelQuittung (Funktionscode 4),
 *   - Eingangsregister 2000..2683 auf aWagoBild (Funktionscode 4), wo das Anlagenprogramm
 *     Energiekarten kopiert (FB_VP_WagoBild),
 *   - Eingangsregister 3000..3747 auf aBiogasBild (Funktionscode 4), wo das Anlagenprogramm
 *     eine Biogas-Anlage beschreibt (FB_VP_BiogasBild, Vorlage BHKW),
 *   - Halteregister 0..63 auf aKoppelWunsch (Funktionscode 16, nur die Edge schreibt).
 * xProbeLampe liegt auf dem Ausgang mit der Lampe am Gerät (Probe-Stellplatz 8).
 * T_VP_KoppelQuittung, T_VP_KoppelWunsch und GVL_VP_BiogasKonst kommen aus der Bibliothek "VoltPilot Erzeuger"
 * (voltpilot-sps).
 *)
VAR_GLOBAL
    aErzeugerBild   : T_VP_ErzeugerBild;
    aKoppelQuittung : T_VP_KoppelQuittung;
    aKoppelWunsch   : T_VP_KoppelWunsch;
    aWagoBild       : T_VP_WagoBild;
    aBiogasBild     : ARRAY[0..GVL_VP_BiogasKonst.BILD_WOERTER - 1] OF WORD;
    xProbeLampe     : BOOL;
END_VAR
