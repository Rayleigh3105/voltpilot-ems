(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   FB_VP_BiogasBild: der Bild-Baustein des Biogas-Bilds. Packt in jedem Aufruf
   das ganze Bild nach dem Vertrag in aBild; das Anlagenprogramm legt aBild auf
   die Eingangsregister (FC4) ab Adresse 3000 seines Modbus-TCP-Servers, neben
   das Erzeuger-Bild ab 0 (FB_VP_Bild), das unverändert bleibt.
   - Nur lesen: der Baustein hat keinen Ausgang außer dem Bild, dem Herzschlag
     und xFehler. Er schreibt nichts an einen Motor, eine Motorsteuerung oder
     einen Wechselrichter; die Werte der Motorsteuerung (zum Beispiel easYgen
     über Modbus) liest das Anlagenprogramm in ST_VP_BiogasBild.
   - Ein Gültig-Flag auf FALSE: jeder gedeckte Wert als Typ-Maximum, jedes
     gedeckte Bit als 0 (Vertrag §1, §3): unbekannt, nie 0.
   - Herzschlag (Wort 3008): Start 0, +1 alle HERZSCHLAG_MS (500 ms) nach der
     Systemzeit, unabhängig von der Zykluszeit der Task, 65535 → 0 (Vertrag §11).
     Ein Aufruf nach mehr als 500 ms zählt die verstrichenen Schritte nach; der
     Rest unter einem Schritt geht in den nächsten Aufruf. Das sind 120 Schritte
     je Minute, mitten im Bereich 60 bis 600, für den die Überlauf-Regel der Box
     gilt. Ein Zähler je Aufruf käme in der 50-ms-Task der Engelhardt-Steuerung
     auf 1200 je Minute, und die Box läse einen Überlauf als Neustart.
   - Anzahl Behälter, Antriebe oder Motoren über dem Höchstwert (8, 16, 4) ist
     der Fehlerweg: die Anzahl steht wie gegeben im Kopf (der Leser lehnt das Bild
     mit anzahl_ungueltig ab und zeigt den Kopf), keine Blöcke, keine Namen,
     xFehler = TRUE.
   - Namen nur mit xNamen = TRUE und nur für Blöcke, die im Bild stehen.
   - Alle Wörter, die der Vertrag nicht belegt, sind 0.
   Aufruf: einmal je Zyklus in derselben Task wie die Werte, NACH dem
   Programm, das sie rechnet.
   ===================================================================== *)
FUNCTION_BLOCK FB_VP_BiogasBild
VAR_INPUT
    stBild : ST_VP_BiogasBild;                // die typisierten Werte
    xNamen : BOOL := TRUE;                    // FALSE: keine Namen im Bild
END_VAR
VAR_OUTPUT
    aBild        : ARRAY[0..GVL_VP_BiogasKonst.BILD_WOERTER - 1] OF WORD;
    uiHerzschlag : UINT;      // wie Wort 3008
    xFehler      : BOOL;      // eine Anzahl über dem Höchstwert
END_VAR
VAR
    udJetztMs  : UDINT;
    udLetztMs  : UDINT;
    udRestMs   : UDINT;
    xGestartet : BOOL;
    iBehaelter : INT;
    iAntriebe  : INT;
    iMotoren   : INT;
    i          : INT;
    k          : INT;         // erstes Wort des Blocks
    n          : INT;         // Nummer des Namens
    w          : WORD;
    dw         : DWORD;
    aText      : ARRAY[0..15] OF WORD;
    xText      : BOOL;
END_VAR

// ---- 1 Herzschlag: +1 alle 500 ms, Start 0, 65535 → 0 (Vertrag §11) ----
// TIME() = ms seit Systemstart; die UDINT-Differenz stimmt auch nach dem
// Überlauf des ms-Zählers nach 49,7 Tagen.
udJetztMs := TIME_TO_UDINT(TIME());
IF NOT xGestartet THEN
    udLetztMs  := udJetztMs;
    xGestartet := TRUE;
END_IF
udRestMs  := udRestMs + (udJetztMs - udLetztMs);
udLetztMs := udJetztMs;
WHILE udRestMs >= GVL_VP_BiogasKonst.HERZSCHLAG_MS DO
    udRestMs := udRestMs - GVL_VP_BiogasKonst.HERZSCHLAG_MS;
    IF uiHerzschlag = GVL_VP_BiogasKonst.ZAEHLER_MAX THEN
        uiHerzschlag := 0;
    ELSE
        uiHerzschlag := uiHerzschlag + 1;
    END_IF
END_WHILE

// ---- 2 Bild leeren: jedes Wort 0, dann die belegten schreiben ----
FOR i := 0 TO GVL_VP_BiogasKonst.BILD_WOERTER - 1 DO
    aBild[i] := 0;
END_FOR
xFehler := (stBild.anzahl_behaelter > INT_TO_UINT(GVL_VP_BiogasKonst.BEHAELTER_MAX))
        OR (stBild.anzahl_antriebe  > INT_TO_UINT(GVL_VP_BiogasKonst.ANTRIEBE_MAX))
        OR (stBild.anzahl_motoren   > INT_TO_UINT(GVL_VP_BiogasKonst.MOTOREN_MAX));
IF xFehler THEN
    iBehaelter := 0;
    iAntriebe  := 0;
    iMotoren   := 0;
ELSE
    iBehaelter := UINT_TO_INT(stBild.anzahl_behaelter);
    iAntriebe  := UINT_TO_INT(stBild.anzahl_antriebe);
    iMotoren   := UINT_TO_INT(stBild.anzahl_motoren);
END_IF

// ---- 3 Kopf, Wörter 3000 bis 3009 ----
aBild[GVL_VP_BiogasKonst.ADR_SIGNATUR]     := GVL_VP_BiogasKonst.SIGNATUR_WORT_0;
aBild[GVL_VP_BiogasKonst.ADR_SIGNATUR + 1] := GVL_VP_BiogasKonst.SIGNATUR_WORT_1;
dw := UDINT_TO_DWORD(GVL_VP_BiogasKonst.WORTFOLGE_PRUEFWERT);      // nie als zwei Konstanten (§1, §3)
aBild[GVL_VP_BiogasKonst.ADR_WORTFOLGE]     := F_VP_WortHoch(dw);
aBild[GVL_VP_BiogasKonst.ADR_WORTFOLGE + 1] := F_VP_WortTief(dw);
aBild[GVL_VP_BiogasKonst.ADR_VERSION]       := UINT_TO_WORD(GVL_VP_BiogasKonst.BILDFASSUNG);
aBild[GVL_VP_BiogasKonst.ADR_N_BEHAELTER]   := UINT_TO_WORD(stBild.anzahl_behaelter);
aBild[GVL_VP_BiogasKonst.ADR_N_ANTRIEBE]    := UINT_TO_WORD(stBild.anzahl_antriebe);
aBild[GVL_VP_BiogasKonst.ADR_N_MOTOREN]     := UINT_TO_WORD(stBild.anzahl_motoren);
aBild[GVL_VP_BiogasKonst.ADR_HERZSCHLAG]    := UINT_TO_WORD(uiHerzschlag);
aBild[GVL_VP_BiogasKonst.ADR_GUELTIG] :=
    F_VP_Bit(stBild.gas.analyse_gueltig,    GVL_VP_BiogasKonst.BIT_ANALYSE_GUELTIG)
 OR F_VP_Bit(stBild.gas.fackel_gueltig,     GVL_VP_BiogasKonst.BIT_FACKEL_GUELTIG)
 OR F_VP_Bit(stBild.gas.druck_gueltig,      GVL_VP_BiogasKonst.BIT_DRUCK_GUELTIG)
 OR F_VP_Bit(stBild.gas.gasmeldung_gueltig, GVL_VP_BiogasKonst.BIT_GASMELDUNG_GUELTIG);

// ---- 4 Gas, Wörter 3010 bis 3029 ----
k := GVL_VP_BiogasKonst.ADR_GAS;
aBild[k + GVL_VP_BiogasKonst.OFS_G_METHAN] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.analyse_gueltig, stBild.gas.methan));
aBild[k + GVL_VP_BiogasKonst.OFS_G_CO2] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.analyse_gueltig, stBild.gas.co2));
aBild[k + GVL_VP_BiogasKonst.OFS_G_SAUERSTOFF] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.analyse_gueltig, stBild.gas.sauerstoff));
aBild[k + GVL_VP_BiogasKonst.OFS_G_H2S] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.analyse_gueltig, stBild.gas.schwefelwasserstoff));
aBild[k + GVL_VP_BiogasKonst.OFS_G_ANALYSE_ALTER] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.analyse_gueltig, stBild.gas.analyse_alter_s));
IF stBild.gas.fackel_an THEN
    n := UINT_TO_INT(GVL_VP_BiogasKonst.FACKEL_AN);
ELSE
    n := UINT_TO_INT(GVL_VP_BiogasKonst.FACKEL_AUS);
END_IF
aBild[k + GVL_VP_BiogasKonst.OFS_G_FACKEL] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.fackel_gueltig, INT_TO_UINT(n)));
dw := UDINT_TO_DWORD(F_VP_UngueltigU32(stBild.gas.fackel_gueltig, stBild.gas.fackel_stunden));
aBild[k + GVL_VP_BiogasKonst.OFS_G_FACKEL_STUNDEN]     := F_VP_WortHoch(dw);
aBild[k + GVL_VP_BiogasKonst.OFS_G_FACKEL_STUNDEN + 1] := F_VP_WortTief(dw);
aBild[k + GVL_VP_BiogasKonst.OFS_G_FACKEL_STARTS] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.fackel_gueltig, stBild.gas.fackel_starts));
w := F_VP_Bit(stBild.gas.ueberdruck, GVL_VP_BiogasKonst.BIT_G_UEBERDRUCK)
  OR F_VP_Bit(stBild.gas.unterdruck, GVL_VP_BiogasKonst.BIT_G_UNTERDRUCK)
  OR F_VP_Bit(stBild.gas.gaswarnung, GVL_VP_BiogasKonst.BIT_G_GASWARNUNG);
aBild[k + GVL_VP_BiogasKonst.OFS_G_GAS_BITS] :=
    UINT_TO_WORD(F_VP_UngueltigU16(stBild.gas.gasmeldung_gueltig, WORD_TO_UINT(w)));
aBild[k + GVL_VP_BiogasKonst.OFS_G_SPEICHERDRUCK] :=
    F_VP_S16(F_VP_UngueltigS16(stBild.gas.druck_gueltig, stBild.gas.speicherdruck));

// ---- 5 Behälter, ab Wort 3030, je 8 Wörter ----
FOR i := 1 TO iBehaelter DO
    k := GVL_VP_BiogasKonst.ADR_BEHAELTER + (i - 1) * GVL_VP_BiogasKonst.BEHAELTER_WOERTER;
    aBild[k + GVL_VP_BiogasKonst.OFS_B_ART] := UINT_TO_WORD(stBild.behaelter[i].art);        // immer lesbar
    aBild[k + GVL_VP_BiogasKonst.OFS_B_TEMPERATUR] :=
        F_VP_S16(F_VP_UngueltigS16(stBild.behaelter[i].werte_gueltig, stBild.behaelter[i].temperatur));
    aBild[k + GVL_VP_BiogasKonst.OFS_B_SOLL_TEMPERATUR] :=
        F_VP_S16(F_VP_UngueltigS16(stBild.behaelter[i].sollwert_gueltig, stBild.behaelter[i].soll_temperatur));
    aBild[k + GVL_VP_BiogasKonst.OFS_B_FUELLSTAND] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.behaelter[i].werte_gueltig, stBild.behaelter[i].fuellstand));
    aBild[k + GVL_VP_BiogasKonst.OFS_B_VOLUMEN] := UINT_TO_WORD(stBild.behaelter[i].volumen);   // immer lesbar
    aBild[k + GVL_VP_BiogasKonst.OFS_B_BITS] :=
        F_VP_Bit(stBild.behaelter[i].werte_gueltig,    GVL_VP_BiogasKonst.BIT_B_WERTE_GUELTIG)
     OR F_VP_Bit(stBild.behaelter[i].sollwert_gueltig, GVL_VP_BiogasKonst.BIT_B_SOLLWERT_GUELTIG)
     OR F_VP_Bit(stBild.behaelter[i].stoerung,         GVL_VP_BiogasKonst.BIT_B_STOERUNG);
END_FOR

// ---- 6 Antriebe, ab Wort 3094, je 6 Wörter ----
FOR i := 1 TO iAntriebe DO
    k := GVL_VP_BiogasKonst.ADR_ANTRIEBE + (i - 1) * GVL_VP_BiogasKonst.ANTRIEB_WOERTER;
    aBild[k + GVL_VP_BiogasKonst.OFS_A_ART]       := UINT_TO_WORD(stBild.antriebe[i].art);
    aBild[k + GVL_VP_BiogasKonst.OFS_A_BEHAELTER] := UINT_TO_WORD(stBild.antriebe[i].behaelter);
    aBild[k + GVL_VP_BiogasKonst.OFS_A_ZUSTAND] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.antriebe[i].zustand_gueltig, stBild.antriebe[i].zustand));
    aBild[k + GVL_VP_BiogasKonst.OFS_A_STROM] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.antriebe[i].strom_gueltig, stBild.antriebe[i].strom));
    aBild[k + GVL_VP_BiogasKonst.OFS_A_LAUFZEIT_HEUTE] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.antriebe[i].zustand_gueltig, stBild.antriebe[i].laufzeit_heute));
    aBild[k + GVL_VP_BiogasKonst.OFS_A_BITS] :=
        F_VP_Bit(stBild.antriebe[i].zustand_gueltig, GVL_VP_BiogasKonst.BIT_A_ZUSTAND_GUELTIG)
     OR F_VP_Bit(stBild.antriebe[i].strom_gueltig,   GVL_VP_BiogasKonst.BIT_A_STROM_GUELTIG);
END_FOR

// ---- 7 Motorwerte, ab Wort 3190, je 16 Wörter ----
FOR i := 1 TO iMotoren DO
    k := GVL_VP_BiogasKonst.ADR_MOTOREN + (i - 1) * GVL_VP_BiogasKonst.MOTOR_WOERTER;
    aBild[k + GVL_VP_BiogasKonst.OFS_M_EINHEIT] := UINT_TO_WORD(stBild.motoren[i].einheit);   // immer lesbar
    aBild[k + GVL_VP_BiogasKonst.OFS_M_KUEHLWASSER] :=
        F_VP_S16(F_VP_UngueltigS16(stBild.motoren[i].temperaturen_gueltig, stBild.motoren[i].kuehlwasser));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_ABGAS] :=
        F_VP_S16(F_VP_UngueltigS16(stBild.motoren[i].temperaturen_gueltig, stBild.motoren[i].abgas));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_OELDRUCK] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.motoren[i].temperaturen_gueltig, stBild.motoren[i].oeldruck));
    dw := UDINT_TO_DWORD(F_VP_UngueltigU32(stBild.motoren[i].zaehler_gueltig, stBild.motoren[i].betriebsstunden));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_BETRIEBSSTUNDEN]     := F_VP_WortHoch(dw);
    aBild[k + GVL_VP_BiogasKonst.OFS_M_BETRIEBSSTUNDEN + 1] := F_VP_WortTief(dw);
    dw := UDINT_TO_DWORD(F_VP_UngueltigU32(stBild.motoren[i].zaehler_gueltig, stBild.motoren[i].starts));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_STARTS]     := F_VP_WortHoch(dw);
    aBild[k + GVL_VP_BiogasKonst.OFS_M_STARTS + 1] := F_VP_WortTief(dw);
    dw := UDINT_TO_DWORD(F_VP_UngueltigU32(stBild.motoren[i].zaehler_gueltig, stBild.motoren[i].energie));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_ENERGIE]     := F_VP_WortHoch(dw);
    aBild[k + GVL_VP_BiogasKonst.OFS_M_ENERGIE + 1] := F_VP_WortTief(dw);
    aBild[k + GVL_VP_BiogasKonst.OFS_M_WARTUNG] :=
        F_VP_S16(F_VP_UngueltigS16(stBild.motoren[i].wartung_gueltig, stBild.motoren[i].wartung));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_FEHLER1] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.motoren[i].fehler_gueltig, stBild.motoren[i].fehler1));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_FEHLER1 + 1] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.motoren[i].fehler_gueltig, stBild.motoren[i].fehler2));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_FEHLER1 + 2] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.motoren[i].fehler_gueltig, stBild.motoren[i].fehler3));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_FEHLER1 + 3] :=
        UINT_TO_WORD(F_VP_UngueltigU16(stBild.motoren[i].fehler_gueltig, stBild.motoren[i].fehler4));
    aBild[k + GVL_VP_BiogasKonst.OFS_M_BITS] :=
        F_VP_Bit(stBild.motoren[i].temperaturen_gueltig, GVL_VP_BiogasKonst.BIT_M_TEMPERATUREN_GUELTIG)
     OR F_VP_Bit(stBild.motoren[i].zaehler_gueltig,      GVL_VP_BiogasKonst.BIT_M_ZAEHLER_GUELTIG)
     OR F_VP_Bit(stBild.motoren[i].wartung_gueltig,      GVL_VP_BiogasKonst.BIT_M_WARTUNG_GUELTIG)
     OR F_VP_Bit(stBild.motoren[i].fehler_gueltig,       GVL_VP_BiogasKonst.BIT_M_FEHLER_GUELTIG);
END_FOR

// ---- 8 Namen, ab Wort 3300, je 16 Wörter ----
IF xNamen THEN
    FOR i := 1 TO iBehaelter DO
        xText := F_VP_TextIn16(stBild.behaelter[i].name, aText);
        k := GVL_VP_BiogasKonst.ADR_NAMEN + (i - 1) * GVL_VP_BiogasKonst.TEXT_WOERTER;
        FOR n := 0 TO GVL_VP_BiogasKonst.TEXT_WOERTER - 1 DO
            aBild[k + n] := aText[n];
        END_FOR
    END_FOR
    FOR i := 1 TO iAntriebe DO
        xText := F_VP_TextIn16(stBild.antriebe[i].name, aText);
        k := GVL_VP_BiogasKonst.ADR_NAMEN
           + (GVL_VP_BiogasKonst.NAME_ANTRIEBE_AB + i - 1) * GVL_VP_BiogasKonst.TEXT_WOERTER;
        FOR n := 0 TO GVL_VP_BiogasKonst.TEXT_WOERTER - 1 DO
            aBild[k + n] := aText[n];
        END_FOR
    END_FOR
    FOR i := 1 TO iMotoren DO
        xText := F_VP_TextIn16(stBild.motoren[i].name, aText);
        k := GVL_VP_BiogasKonst.ADR_NAMEN
           + (GVL_VP_BiogasKonst.NAME_MOTOREN_AB + i - 1) * GVL_VP_BiogasKonst.TEXT_WOERTER;
        FOR n := 0 TO GVL_VP_BiogasKonst.TEXT_WOERTER - 1 DO
            aBild[k + n] := aText[n];
        END_FOR
    END_FOR
END_IF
