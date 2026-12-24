(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Biogas“ 1.0 · Bild 0x0100 (Register ab 3000)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/biogas-bild.md
   und biogas-bild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. Kein CODESYS in diesem Repository; der ST-Text selbst läuft
   im Interpreter werkzeuge/st_interpreter.py gegen die Vektoren des Vertrags
   (werkzeuge/pruefe_biogasbild.py). Übersetzen: Captain (EZ-4).

   GVL_VP_BiogasKonst: alle Konstanten des Biogas-Bilds. Adressen sind Indizes
   im Abbild aBild: Index 0 ist Eingangsregister 3000 (Vertrag §2). Jede Zahl
   nennt die Stelle im Vertrag (§ = Abschnitt von biogas-bild.md).
   ===================================================================== *)
{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT
    // ---------- Kopf (§3) ----------
    REGISTER_BASIS      : INT  := 3000;       // §2: Eingangsregister, erstes Wort des Bilds
    SIGNATUR_WORT_0     : WORD := 16#5650;    // §3 Wort 3000: „VP“
    SIGNATUR_WORT_1     : WORD := 16#4247;    // §3 Wort 3001: „BG“ (Erzeuger-Bild: „EZ“)
    WORTFOLGE_PRUEFWERT : UDINT := 16#01020304; // §3 Wort 3002: EIN 32-bit-Wert über F_VP_WortHoch/Tief
    BILDFASSUNG         : UINT := 16#0100;    // §3 Wort 3004: Hauptversion 1, Nebenversion 0
    ZAEHLER_MAX         : UINT := 65535;      // §11: der Herzschlag läuft 65535 → 0
    HERZSCHLAG_MS       : UDINT := 500;       // §11: 120 Schritte je Minute, mitten in 60 bis 600 (Zyklus der Task egal)

    // ---------- Größe (§2) ----------
    BEHAELTER_MAX : INT := 8;
    ANTRIEBE_MAX  : INT := 16;
    MOTOREN_MAX   : INT := 4;
    NAMEN_MAX     : INT := 28;                // 8 + 16 + 4
    TEXT_WOERTER  : INT := 16;                // §9: 32 Zeichen ISO 8859-1
    BILD_WOERTER  : INT := 748;               // 3000 bis 3747: Namen bis 3300 + 16 · 28 (§2)

    // ---------- Adressen im Abbild: Registeradresse − 3000 (§2) ----------
    ADR_SIGNATUR  : INT := 0;
    ADR_WORTFOLGE : INT := 2;
    ADR_VERSION   : INT := 4;
    ADR_N_BEHAELTER : INT := 5;
    ADR_N_ANTRIEBE  : INT := 6;
    ADR_N_MOTOREN   : INT := 7;
    ADR_HERZSCHLAG  : INT := 8;
    ADR_GUELTIG     : INT := 9;
    ADR_GAS         : INT := 10;
    ADR_BEHAELTER   : INT := 30;              // + 8 · i, i ab 0
    BEHAELTER_WOERTER : INT := 8;
    ADR_ANTRIEBE    : INT := 94;              // + 6 · j, j ab 0
    ANTRIEB_WOERTER : INT := 6;
    ADR_MOTOREN     : INT := 190;             // + 16 · k, k ab 0
    MOTOR_WOERTER   : INT := 16;
    ADR_NAMEN       : INT := 300;             // + 16 · n; Behälter n = i, Antrieb n = 8 + j, Motor n = 24 + k
    NAME_ANTRIEBE_AB : INT := 8;
    NAME_MOTOREN_AB  : INT := 24;

    // ---------- Gültig-Wort 3009 (§3) ----------
    BIT_ANALYSE_GUELTIG    : INT := 0;
    BIT_FACKEL_GUELTIG     : INT := 1;
    BIT_DRUCK_GUELTIG      : INT := 2;
    BIT_GASMELDUNG_GUELTIG : INT := 3;

    // ---------- Gas, Versatz (§4) ----------
    OFS_G_METHAN        : INT := 0;
    OFS_G_CO2           : INT := 1;
    OFS_G_SAUERSTOFF    : INT := 2;
    OFS_G_H2S           : INT := 3;
    OFS_G_ANALYSE_ALTER : INT := 4;
    OFS_G_FACKEL        : INT := 5;
    OFS_G_FACKEL_STUNDEN : INT := 6;          // U32, 0,1 h
    OFS_G_FACKEL_STARTS : INT := 8;
    OFS_G_GAS_BITS      : INT := 9;
    OFS_G_SPEICHERDRUCK : INT := 10;
    BIT_G_UEBERDRUCK    : INT := 0;
    BIT_G_UNTERDRUCK    : INT := 1;
    BIT_G_GASWARNUNG    : INT := 2;

    // ---------- Behälter, Versatz (§5) ----------
    OFS_B_ART             : INT := 0;
    OFS_B_TEMPERATUR      : INT := 1;
    OFS_B_SOLL_TEMPERATUR : INT := 2;
    OFS_B_FUELLSTAND      : INT := 3;
    OFS_B_VOLUMEN         : INT := 4;
    OFS_B_BITS            : INT := 5;
    BIT_B_WERTE_GUELTIG   : INT := 0;
    BIT_B_SOLLWERT_GUELTIG : INT := 1;
    BIT_B_STOERUNG        : INT := 2;

    // ---------- Antriebe, Versatz (§6) ----------
    OFS_A_ART            : INT := 0;
    OFS_A_BEHAELTER      : INT := 1;
    OFS_A_ZUSTAND        : INT := 2;
    OFS_A_STROM          : INT := 3;
    OFS_A_LAUFZEIT_HEUTE : INT := 4;
    OFS_A_BITS           : INT := 5;
    BIT_A_ZUSTAND_GUELTIG : INT := 0;
    BIT_A_STROM_GUELTIG   : INT := 1;

    // ---------- Motorwerte, Versatz (§7) ----------
    OFS_M_EINHEIT         : INT := 0;
    OFS_M_KUEHLWASSER     : INT := 1;
    OFS_M_ABGAS           : INT := 2;
    OFS_M_OELDRUCK        : INT := 3;
    OFS_M_BETRIEBSSTUNDEN : INT := 4;         // U32
    OFS_M_STARTS          : INT := 6;         // U32
    OFS_M_ENERGIE         : INT := 8;         // U32
    OFS_M_WARTUNG         : INT := 10;
    OFS_M_FEHLER1         : INT := 11;        // fehler2 bis fehler4 folgen
    OFS_M_BITS            : INT := 15;
    BIT_M_TEMPERATUREN_GUELTIG : INT := 0;
    BIT_M_ZAEHLER_GUELTIG      : INT := 1;
    BIT_M_WARTUNG_GUELTIG      : INT := 2;
    BIT_M_FEHLER_GUELTIG       : INT := 3;

    // ---------- Aufzählungen (§4 bis §6) ----------
    FACKEL_AUS : UINT := 0;
    FACKEL_AN  : UINT := 1;
    BEHAELTER_FERMENTER    : UINT := 1;
    BEHAELTER_NACHGAERER   : UINT := 2;
    BEHAELTER_GAERRESTLAGER : UINT := 3;
    BEHAELTER_FAULTURM     : UINT := 4;
    ANTRIEB_RUEHRWERK   : UINT := 1;
    ANTRIEB_PUMPE       : UINT := 2;
    ANTRIEB_GASGEBLAESE : UINT := 3;
    ANTRIEB_EINTRAG     : UINT := 4;
    ZUSTAND_AUS      : UINT := 0;
    ZUSTAND_LAEUFT   : UINT := 1;
    ZUSTAND_PAUSE    : UINT := 2;
    ZUSTAND_STOERUNG : UINT := 3;
    ZUSTAND_HAND     : UINT := 4;
END_VAR
