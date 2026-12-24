(*
 * VoltPilot-Vorlage BHKW (Entscheid E3 = A): Anlagenprogramm einer Biogas-Anlage mit bis zu 10
 * Motoren, das den Wunsch der Box annimmt. Der Fachbetrieb passt die mit ANPASSEN markierten Zeilen
 * an: Eingänge der Anlage, Vorgaben von Netzbetreiber und Direktvermarkter, Ausgabe an die Motoren.
 *
 * Stellplatz 1: limit_w auf die ganze Erzeugung, Band 0 W bis Summe der Nennleistungen.
 * Stellplatz 2: on_off auf Motor 1 (Ziel erzeugungseinheit, Nummer 1).
 * Vorrang bleibt im Anlagenprogramm: der Direktvermarkter (Sollwert) und der Netzbetreiber gehen vor
 * jedem Wunsch; läuft ein Abruf des Direktvermarkters, bleibt Motor 1 an, und ein Wunsch "aus" ist
 * überstimmt. Ohne gültigen Wunsch fährt die Anlage mit ihren eigenen Werten.
 * Im Erzeuger-Bild nennt quelle_p, wer die wirksame Grenze bestimmt (Vertrag §3, §5): bei Gleichstand
 * der Netzbetreiber; bestimmt ein Wunsch sie, der Direktvermarkter (2), wenn der Wunsch Grund vertrag
 * trägt (Direktvermarkter über die VoltPilot-Box, d_kanal 3), sonst keine Stelle (0) - die Grenze
 * steht dann trotzdem in p_grenze_w, wer stellt, sagt die Quittung. Begrenzt niemand, ist p_grenze_w
 * kein Wert (Typ-Maximum).
 *
 * Biogas-Bild (Vertrag biogas-bild.md, Eingangsregister 3000..3747): das Anlagenprogramm schreibt die Werte
 * der Motorsteuerung, von Gasanalyse, Fackel, Behältern und Antrieben in stBiogas; FB_VP_BiogasBild packt sie
 * nach GVL_VoltPilot.aBiogasBild. Die Sammelstörung im Erzeuger-Bild (a_bits Bit 2) ist gesetzt, sobald eine
 * Motorsteuerung im Bild einen Fehlercode meldet (F_VP_BiogasMotorStoerung); weitere Störmeldungen der
 * Anlage nimmt der Fachbetrieb dort mit OR dazu. Das Biogas-Bild liest nur: nichts davon geht an einen Motor.
 *
 * Bibliotheken: die VoltPilot-Bibliothek (Erzeuger-Bild FB_VP_ErzeugerBild) und "VoltPilot Erzeuger" 1.1
 * aus voltpilot-sps (Koppelbild: FB_VP_Koppelbild, ST_VP_Angebot, ST_VP_Rueckmeldung; Biogas-Bild:
 * FB_VP_BiogasBild, ST_VP_BiogasBild, F_VP_BiogasMotorStoerung); gepflegt werden diese Bausteine nur dort,
 * sps/codesys/voltpilot-erzeuger ist eine byte-gleiche Kopie.
 *)
PROGRAM PLC_PRG
VAR
    (* ANPASSEN: von VoltPilot vergeben *)
    udiSteuerungId : UDINT := 2;
    uiProgrammstand : UINT := 2611;
    (* ANPASSEN: Motoren *)
    uiTeAnzahl     : UINT := 2;
    auiNennKw      : ARRAY[1..10] OF UINT;
    (* ANPASSEN: Eingänge der Anlage *)
    xSchluesselFern : BOOL := TRUE;
    xHandOrt       : BOOL;
    axStoerung     : ARRAY[1..10] OF BOOL;
    (* ANPASSEN: Netzbetreiber, 0,1 % der Nennleistung *)
    xNbVorgabe     : BOOL;
    uiNbZehntelProzent : UINT := 1000;
    (* ANPASSEN: Direktvermarkter, Sollwert in W *)
    xDvAbruf       : BOOL;
    udiDvSollW     : UDINT;
    (* Ausgabe an die Motoren - ANPASSEN an den Feldbus *)
    axMotorEin     : ARRAY[1..10] OF BOOL;
    audiSollW      : ARRAY[1..10] OF UDINT;
    (* ANPASSEN: Werte für das Biogas-Bild, aus der Motorsteuerung (zum Beispiel easYgen über Modbus) und
       den Messungen der Anlage; anzahl_motoren, anzahl_behaelter und anzahl_antriebe nennen, was im Bild
       steht. Ohne Werte bleibt jedes Feld unbekannt (Typ-Maximum), nie 0. *)
    stBiogas       : ST_VP_BiogasBild;

    fbBild     : FB_VP_ErzeugerBild;
    fbKoppel   : FB_VP_Koppelbild;
    fbBiogas   : FB_VP_BiogasBild;
    stAnlage   : ST_VP_ErzeugerAnlage;
    stNb       : ST_VP_ErzeugerNetzbetreiber;
    stDv       : ST_VP_ErzeugerDirektvermarkter;
    stWirkung  : ST_VP_ErzeugerWirkung;
    astEinheit : ARRAY[1..10] OF ST_VP_ErzeugerEinheit;
    aAngebot   : ARRAY[1..8] OF ST_VP_Angebot;
    aRueck     : ARRAY[1..8] OF ST_VP_Rueckmeldung;
    udiNennW   : UDINT;
    udiLaufW   : UDINT;
    diNenn     : DINT;
    diNb       : DINT;
    diVorrang  : DINT;
    diGrenze   : DINT;
    xWunschAus : BOOL;
    n          : UINT;
END_VAR

udiNennW := 0;
FOR n := 1 TO uiTeAnzahl DO
    udiNennW := udiNennW + UINT_TO_UDINT(auiNennKw[n]) * 1000;
END_FOR
diNenn := UDINT_TO_DINT(udiNennW);

(* --- Angebot ------------------------------------------------------------------------------- *)
aAngebot[1].uiArt := 1;    (* limit_w *)
aAngebot[1].uiZiel := 1;   (* erzeugung_gesamt *)
aAngebot[1].diMin := 0;
aAngebot[1].diMax := diNenn;
aAngebot[1].xBereit := TRUE;
aAngebot[2].uiArt := 4;    (* on_off *)
aAngebot[2].uiZiel := 2;   (* erzeugungseinheit *)
aAngebot[2].uiNr := 1;
aAngebot[2].diMin := 0;
aAngebot[2].diMax := 1;
aAngebot[2].xBereit := NOT axStoerung[1];
aAngebot[2].xGrundStoerung := axStoerung[1];

fbKoppel(udiSteuerungId := udiSteuerungId, xFernsteuerungFrei := xSchluesselFern, xHandOrt := xHandOrt,
    aAngebot := aAngebot, aRueckmeldung := aRueck, aWunschRegister := GVL_VoltPilot.aKoppelWunsch,
    aQuittungRegister := GVL_VoltPilot.aKoppelQuittung);

(* --- Vorrang: Netzbetreiber, Direktvermarkter, dann der Wunsch ----------------------------- *)
diNb := diNenn;
IF xNbVorgabe THEN
    diNb := MIN(diNenn, UDINT_TO_DINT(udiNennW * UINT_TO_UDINT(uiNbZehntelProzent) / 1000));
END_IF
diVorrang := diNb;
IF xDvAbruf THEN
    diVorrang := MIN(diVorrang, UDINT_TO_DINT(udiDvSollW));
END_IF
diGrenze := diVorrang;
IF fbKoppel.aWunsch[1].xGilt THEN
    diGrenze := MIN(diGrenze, fbKoppel.aWunsch[1].diWert);
END_IF
aRueck[1].diWirksam := diGrenze;
aRueck[1].xWirksamBekannt := diGrenze < diNenn;
aRueck[1].xUeberstimmt := fbKoppel.aWunsch[1].xGilt AND diVorrang < fbKoppel.aWunsch[1].diWert;
aAngebot[1].xGrundVorrang := diVorrang < diNenn;

(* Motor 1: aus nur auf Wunsch und nie gegen einen Abruf des Direktvermarkters *)
xWunschAus := fbKoppel.aWunsch[2].xGilt AND fbKoppel.aWunsch[2].diWert = 0;
axMotorEin[1] := NOT axStoerung[1] AND (NOT xWunschAus OR xDvAbruf);
aRueck[2].diWirksam := BOOL_TO_DINT(axMotorEin[1]);
aRueck[2].xWirksamBekannt := TRUE;
aRueck[2].xUeberstimmt := xWunschAus AND xDvAbruf;
aAngebot[2].xGrundVorrang := xDvAbruf;
FOR n := 2 TO uiTeAnzahl DO
    axMotorEin[n] := NOT axStoerung[n];
END_FOR

(* --- Ausgabe: die Grenze auf die laufenden Motoren, nach Nennleistung ---------------------- *)
udiLaufW := 0;
FOR n := 1 TO uiTeAnzahl DO
    IF axMotorEin[n] THEN
        udiLaufW := udiLaufW + UINT_TO_UDINT(auiNennKw[n]) * 1000;
    END_IF
END_FOR
FOR n := 1 TO uiTeAnzahl DO
    audiSollW[n] := 0;
    IF axMotorEin[n] AND udiLaufW > 0 THEN
        audiSollW[n] := MIN(DINT_TO_UDINT(diGrenze), udiLaufW) / 1000 * UINT_TO_UDINT(auiNennKw[n]) * 1000 / (udiLaufW / 1000);
    END_IF
    astEinheit[n].xSollwertGueltig := TRUE;
    astEinheit[n].udiPSollW := audiSollW[n];
    astEinheit[n].uiArt := 2;
    astEinheit[n].uiNennKw := auiNennKw[n];
    astEinheit[n].xDvAktiv := xDvAbruf;
END_FOR

stAnlage.uiInstalliertKw := UDINT_TO_UINT(udiNennW / 1000);
stAnlage.xHandOrt := xHandOrt;
(* Sammelstörung: ein Fehlercode einer Motorsteuerung, die im Biogas-Bild steht.
   ANPASSEN: weitere Störmeldungen der Anlage hier mit OR dazunehmen. *)
stAnlage.xSammelstoerung := FALSE;
FOR n := 1 TO MIN(stBiogas.anzahl_motoren, INT_TO_UINT(GVL_VP_BiogasKonst.MOTOREN_MAX)) DO
    stAnlage.xSammelstoerung := stAnlage.xSammelstoerung OR F_VP_BiogasMotorStoerung(stBiogas.motoren[n]);
END_FOR
stNb.uiKanal := 1;
stNb.xVorgabeGueltig := xNbVorgabe;
stNb.uiPZehntelProzent := uiNbZehntelProzent;
(* ANPASSEN: 3, wenn der Direktvermarkter über die VoltPilot-Box kommt (Wunsch mit Grund vertrag) *)
stDv.uiKanal := 1;
stDv.udiSollW := udiDvSollW;
stWirkung.xGueltig := TRUE;
stWirkung.udiGrenzeW := DINT_TO_UDINT(diGrenze);
IF fbKoppel.aWunsch[1].xGilt AND fbKoppel.aWunsch[1].diWert < diVorrang THEN
    IF fbKoppel.aWunsch[1].uiGrund = 6 THEN
        stWirkung.uiQuelle := 2;   (* direktvermarkter über die VoltPilot-Box (Grund vertrag) *)
    ELSE
        stWirkung.uiQuelle := 0;   (* keine Stelle; der Wunsch steht in der Quittung *)
    END_IF
ELSIF diVorrang < diNenn THEN
    IF xNbVorgabe AND diNb = diVorrang THEN
        stWirkung.uiQuelle := 1;   (* netzbetreiber, auch bei Gleichstand *)
    ELSE
        stWirkung.uiQuelle := 2;   (* direktvermarkter *)
    END_IF
ELSE
    stWirkung.uiQuelle := 0;
    stWirkung.udiGrenzeW := 16#FFFFFFFF;   (* begrenzt niemand: kein Wert *)
END_IF
fbBild(udiSteuerungId := udiSteuerungId, uiProgrammstand := uiProgrammstand, uiAnlagenart := 2,
    uiTeAnzahl := uiTeAnzahl, stAnlage := stAnlage, stNetzbetreiber := stNb, stDirektvermarkter := stDv,
    stWirkung := stWirkung, astEinheit := astEinheit, xMitNamen := FALSE, aBild := GVL_VoltPilot.aErzeugerBild);

(* --- Biogas-Bild: nach den Werten, in derselben Task ---------------------------------------- *)
fbBiogas(stBild := stBiogas, xNamen := TRUE);
GVL_VoltPilot.aBiogasBild := fbBiogas.aBild;
END_PROGRAM
