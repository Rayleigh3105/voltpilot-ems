(* =====================================================================
   VoltPilot-Bibliothek „Erzeuger“ · Fassung 1.1 · Bibliotheksstand 2615
   Vertrag „VoltPilot-Registerbild Erzeuger“ 1.0 · Bild 0x0100 (schlanke Fassung)
   Quelle der Wahrheit: voltpilot-ems docs/contracts/v2/erzeuger-registerbild.md
   und erzeuger-registerbild-vectors.json (Kopie: registerbild/).

   NICHT ÜBERSETZT. In diesem Repository gibt es kein CODESYS. Die Zahlen hier
   prüft werkzeuge/pruefe_vektoren.py gegen die Vektor-Datei; der Python-Zwilling
   werkzeuge/bild_zwilling.py liest sie aus dieser Datei. Übersetzen und Einspielen
   macht der Captain in CODESYS V3.5 SP21 (EZ-4).

   GVL_VP_Konst: alle Konstanten des Registerbilds. Jede Zahl nennt die Stelle
   im Vertrag (§ = Abschnitt von erzeuger-registerbild.md).
   ===================================================================== *)
{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT
    // ---------- Bibliothek ----------
    BIBLIOTHEK_FASSUNG : STRING(8) := '1.1';     // Fassung dieser Bibliothek (README, PROGRAMMSTAENDE.md); FB_VP_Koppelbild meldet sie als 16#0101
    BIBLIOTHEK_STAND   : UINT := 2615;           // JJMM, an dem sich die Bibliothek zuletzt änderte (PROGRAMMSTAENDE.md)

    // ---------- Kopf: feste Werte ----------
    SIGNATUR_WORT_0     : WORD  := 16#5650;      // §3 Adresse 0, §11: „VP“; als einzelnes Wort wie in E5
    SIGNATUR_WORT_1     : WORD  := 16#455A;      // §3 Adresse 1, §11: „EZ“ (WAGO-Energiekarten-Bild: „RB“, E3)
    WORTFOLGE_PRUEFWERT : UDINT := 16#01020304;  // §3 Adresse 2, §1 Lesart 9: EIN 32-bit-Wert, geht über F_VP_WortHoch/F_VP_WortTief
    BILDFASSUNG         : UINT  := 16#0100;      // §3 Adresse 4, §10: Hauptversion 1, Nebenversion 0
    ZAEHLER_MAX         : UINT  := 65535;        // §8: herzschlag, n_zaehler, d_zaehler laufen 65535 → 0, kein Ungültig-Wert
    SEIT_MAX            : UINT  := 65534;        // §1 Dauern, §3 n_seit_s/d_seit_s: höchstens 65534 s

    // ---------- Ungültig = Typ-Maximum, nie 0 (§1) ----------
    U16_UNGUELTIG : UINT  := 16#FFFF;
    S16_UNGUELTIG : INT   := 16#7FFF;
    U32_UNGUELTIG : UDINT := 16#FFFFFFFF;
    S32_UNGUELTIG : DINT  := 16#7FFFFFFF;

    // ---------- Abschnitte (§2) ----------
    ADR_KOPF             : INT := 0;    // K Kopf 0–11
    ADR_ANLAGE           : INT := 12;   // A Anlage und Netzpunkt 12–21
    ADR_NETZBETREIBER    : INT := 22;   // N Netzbetreiber 22–27
    ADR_DIREKTVERMARKTER : INT := 28;   // D Direktvermarkter 28–33
    ADR_WIRKUNG          : INT := 34;   // S Wirkung 34–37
    ADR_EINHEITEN        : INT := 38;   // T Einheit n bei 38 + (n − 1) · 10
    EINHEIT_WOERTER      : INT := 10;   // §2: je Einheit 10 Wörter
    EINHEITEN_MAX        : INT := 10;   // §2: 1 bis 10 Einheiten
    NAMEN_AB             : INT := 140;  // §6: Vorgabe für beschreibung_ab
    TEXT_WOERTER         : INT := 16;   // §6: 16 Wörter je Text
    TEXT_ZEICHEN         : INT := 32;   // §6: 32 Zeichen, 1 Byte je Zeichen
    BILD_WOERTER         : INT := 332;  // §6: 140 + 32 + 16 · 10 – Platz für 10 Einheiten mit Namen (README, Befund B1)

    // ---------- Felder Kopf, Anlage, Netzbetreiber, Direktvermarkter, Wirkung (§3) ----------
    ADR_SIGNATUR            : INT := 0;
    ADR_WORTFOLGE           : INT := 2;
    ADR_VERSION             : INT := 4;
    ADR_TE_ANZAHL           : INT := 5;
    ADR_HERZSCHLAG          : INT := 6;
    ADR_PROGRAMMSTAND       : INT := 7;
    ADR_STEUERUNG_ID        : INT := 8;
    ADR_ANLAGENART          : INT := 10;
    ADR_BESCHREIBUNG_AB     : INT := 11;
    ADR_A_GUELTIG           : INT := 12;
    ADR_A_ALTER_S           : INT := 13;
    ADR_P_NVP_W             : INT := 14;
    ADR_P_ERZEUGUNG_W       : INT := 16;
    ADR_ANLAGE_ZUSTAND      : INT := 18;
    ADR_A_BITS              : INT := 19;
    ADR_SPEICHER_FUELLSTAND : INT := 20;
    ADR_P_INSTALLIERT_KW    : INT := 21;
    ADR_N_KANAL             : INT := 22;
    ADR_N_BITS              : INT := 23;
    ADR_N_P_PROZENT         : INT := 24;
    ADR_N_COSPHI            : INT := 25;
    ADR_N_SEIT_S            : INT := 26;
    ADR_N_ZAEHLER           : INT := 27;
    ADR_D_KANAL             : INT := 28;
    ADR_D_BITS              : INT := 29;
    ADR_D_SOLL_W            : INT := 30;
    ADR_D_SEIT_S            : INT := 32;
    ADR_D_ZAEHLER           : INT := 33;
    ADR_QUELLE_P            : INT := 34;
    ADR_S_BITS              : INT := 35;
    ADR_P_GRENZE_W          : INT := 36;

    // ---------- Felder je Einheit: Versatz im Block (§3, Adresse für Einheit 1 minus 38) ----------
    OFS_T_ZUSTAND  : INT := 0;
    OFS_T_BITS     : INT := 1;
    OFS_T_ART      : INT := 2;
    OFS_T_NENN_KW  : INT := 3;
    OFS_T_P_IST_W  : INT := 4;
    OFS_T_P_SOLL_W : INT := 6;
    OFS_T_E        : INT := 8;

    // ---------- Namen: Versatz ab beschreibung_ab (§6) ----------
    OFS_NETZBETREIBER_NAME    : INT := 0;
    OFS_DIREKTVERMARKTER_NAME : INT := 16;
    OFS_T_TYP_NAME            : INT := 32;   // Einheit n bei 32 + (n − 1) · 16

    // ---------- Bits (§4); was ein Bit deckt, steht in FB_VP_Bild ----------
    // a_gueltig
    BIT_A_NETZPUNKT_GUELTIG   : INT := 0;    // deckt p_nvp_w
    BIT_A_NETZPUNKT_BERECHNET : INT := 1;
    BIT_A_NETZPUNKT_TOT       : INT := 2;
    BIT_A_ERZEUGUNG_GUELTIG   : INT := 3;    // deckt p_erzeugung_w
    BIT_A_GASSPEICHER_GUELTIG : INT := 4;    // deckt speicher_fuellstand
    // a_bits
    BIT_A_NOT_AUS             : INT := 0;
    BIT_A_NA_SCHUTZ           : INT := 1;
    BIT_A_SAMMELSTOERUNG      : INT := 2;
    BIT_A_HAND_ORT            : INT := 3;
    BIT_A_WARTUNG             : INT := 4;
    // n_bits
    BIT_N_VORGABE_GUELTIG       : INT := 0;  // deckt n_p_prozent, n_cosphi; Wort 24 trägt ohne es den Ersatzwert (§3)
    BIT_N_VERBINDUNG_STEHT      : INT := 1;
    BIT_N_WIRKLEISTUNG_BEGRENZT : INT := 2;
    BIT_N_NOT_AUS               : INT := 3;
    BIT_N_COSPHI_VORGABE        : INT := 4;
    BIT_N_KENNLINIE             : INT := 5;
    // d_bits
    BIT_D_ABSCHNITT_GUELTIG : INT := 0;      // deckt d_soll_w, d_seit_s, d_zaehler und die Bits 1–4
    BIT_D_AKTIVIERUNG       : INT := 1;
    BIT_D_STOPP             : INT := 2;
    BIT_D_BEREIT_GEMELDET   : INT := 3;
    BIT_D_AKTIV_GEMELDET    : INT := 4;
    // s_bits
    BIT_S_GUELTIG      : INT := 0;           // deckt quelle_p, p_grenze_w und Bit 1
    BIT_S_ANLAGE_FOLGT : INT := 1;
    // t_bits
    BIT_T_WERTE_GUELTIG          : INT := 0; // deckt t_zustand, t_p_ist_w, t_e
    BIT_T_SOLLWERT_GUELTIG       : INT := 1; // deckt t_p_soll_w
    BIT_T_DV_BEREIT              : INT := 2;
    BIT_T_DV_AKTIV               : INT := 3;
    BIT_T_GRUND_STOERUNG         : INT := 4;
    BIT_T_GRUND_NETZBETREIBER    : INT := 5;
    BIT_T_GRUND_HAND_ORT         : INT := 6;
    BIT_T_GRUND_WARTUNG          : INT := 7;
    BIT_T_GRUND_GASSPEICHER_LEER : INT := 8;
    BIT_T_GRUND_SONSTIGER        : INT := 9;

    // ---------- Aufzählungen (§5); anlage_zustand und t_zustand teilen ein Vokabular ----------
    ANLAGENART_PV       : UINT := 1;
    ANLAGENART_BHKW     : UINT := 2;
    ANLAGENART_GEMISCHT : UINT := 3;

    ZUSTAND_AUS             : UINT := 0;
    ZUSTAND_BEREIT          : UINT := 1;
    ZUSTAND_LAEUFT          : UINT := 2;
    ZUSTAND_LAEUFT_BEGRENZT : UINT := 3;
    ZUSTAND_STOERUNG        : UINT := 4;
    ZUSTAND_HAND_WARTUNG    : UINT := 5;
    ZUSTAND_NOT_AUS         : UINT := 6;

    N_KANAL_KEINER          : UINT := 0;
    N_KANAL_FESTE_GRENZE    : UINT := 1;
    N_KANAL_STUFEN          : UINT := 2;
    N_KANAL_FERNWIRKTECHNIK : UINT := 3;

    D_KANAL_KEINER        : UINT := 0;
    D_KANAL_RELAIS_UND_MA : UINT := 1;
    D_KANAL_MODBUS        : UINT := 2;
    D_KANAL_BOX           : UINT := 3;   // über die VoltPilot-Box: der Direktvermarkter stellt an der Box, sie wünscht über das
                                         // Koppelbild (Grund vertrag); Nachtrag E2-A vom 07.12.2026 (Engelhardt, luox)

    QUELLE_KEINE_GRENZE       : UINT := 0;
    QUELLE_NETZBETREIBER      : UINT := 1;
    QUELLE_DIREKTVERMARKTER   : UINT := 2;
    QUELLE_NETZPUNKT_REGELUNG : UINT := 3;
    QUELLE_HAND               : UINT := 4;
    QUELLE_NOT_AUS            : UINT := 5;
    QUELLE_ERSATZWERT         : UINT := 6;

    T_ART_PV_WECHSELRICHTER : UINT := 1;
    T_ART_BHKW_MOTOR        : UINT := 2;

    // ---------- Koppelbild: Grund eines Wunschs (Vertrag „VoltPilot-Koppelbild“ v1 §7, Nebenversion 1.1) ----------
    // Das Koppelbild selbst füllt FB_VP_Koppelbild (seit Fassung 1.1 in dieser Bibliothek, aus voltpilot-ems
    // umgezogen nach EW-13 B). Der Grund ist Auskunft, keine Weiche: der Baustein reicht ihn unverändert an das
    // Anlagenprogramm durch. Trägt der bindende Wunsch KOPPEL_GRUND_VERTRAG, meldet das Anlagenprogramm im
    // Erzeuger-Bild quelle_p = QUELLE_DIREKTVERMARKTER und füllt Abschnitt D (d_soll_w), damit die Chronik
    // den Direktvermarkter als Urheber führt (Direktvermarktungs-Konzept d2 §5.5, Stufe 4 PFC200).
    // Kopie des Vokabulars: registerbild/koppelbild-grund.json, geprüft von tests/test_koppel_grund.py.
    KOPPEL_GRUND_KEINER  : UINT := 0;   // ohne Angabe
    KOPPEL_GRUND_MARKT   : UINT := 1;   // Fahrplan, Preis
    KOPPEL_GRUND_NETZ    : UINT := 2;   // Grenze oder Vorgabe am Netzanschluss
    KOPPEL_GRUND_REGEL   : UINT := 3;   // Regel oder Steuerlogik der Anlage
    KOPPEL_GRUND_HAND    : UINT := 4;   // Handeingriff im Portal oder an der Box
    KOPPEL_GRUND_TEST    : UINT := 5;   // Schalt-Test, Werkstatt
    KOPPEL_GRUND_VERTRAG : UINT := 6;   // Direktvermarkter oder anderer Vertragspartner (ab Nebenversion 1.1)
END_VAR
