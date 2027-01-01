package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Der Werte-Katalog (Alerting Scheibe 1, §6.3): "ONE truth" wie {@code ConsumerSignalCatalog} - rein,
 * ohne Datenbank.
 */
class WerteKatalogTest {

    private final WerteKatalog katalog = new WerteKatalog();

    @Test
    void kenntDieBeidenWertartenDieserScheibe() {
        assertThat(katalog.eintrag("box.erreichbar")).isNotNull();
        assertThat(katalog.eintrag("box.erreichbar").leser().art()).isEqualTo("zustand");
        assertThat(katalog.eintrag("datenquelle.liefert_daten")).isNotNull();
        assertThat(katalog.eintrag("datenquelle.liefert_daten").leser().art()).isEqualTo("zustand");
    }

    @Test
    void kenntDenEreignisLeser() {
        WerteKatalog.Eintrag luecke = katalog.eintrag("box.luecke");
        assertThat(luecke.leser().art()).isEqualTo("ereignis");
        assertThat(luecke.leser().arten()).containsExactly("data_gap");
    }

    @Test
    void einUnbekannterWertartSchluesselLiefertNull() {
        assertThat(katalog.eintrag("nicht_vorhanden")).isNull();
    }

    @Test
    void eineFehlendeWertartLiefertNullStattEinerAusnahme() {
        // Ein unvollständiger Anfragekörper (z. B. "{}") liefert hier null statt
        // NullPointerException - UeberwachungAnlegenService.anlegen macht daraus den sauberen
        // 400 "unbekannte Wertart" wie für jeden anderen unbekannten Schlüssel.
        assertThat(katalog.eintrag(null)).isNull();
    }

    @Test
    void nurDieAbWerkEintraegeHabenEinenVorschlag() {
        // Scheibe 1: box.erreichbar, datenquelle.liefert_daten. "Ein Ort fürs Laden" Scheibe 4 (E6 = A) fügt
        // die zwei Ladepunkt-Meldungen ab Werk hinzu (eigener Test unten für ihre Vorgaben); Steuerlogik Stufe 3
        // die Störung einer scharfen Logik (Bericht 8.5: Störungen gehen als Meldung hinaus). Die Direktvermarktung
        // (Konzept d2 §5.7 "Alarme") sät ihre fünf nur an Anlagen mit einem Anschluss über den Entwurf hinaus.
        assertThat(katalog.mitVorschlagAbWerk())
                .extracting(WerteKatalog.Eintrag::wertart)
                .containsExactlyInAnyOrder("box.erreichbar", "datenquelle.liefert_daten",
                        "ladepunkt.wallbox_meldet_sich_nicht", "ladepunkt.ziel_wird_knapp", "steuerlogik.stoerung",
                        "direktvermarktung.verbindung_weg", "direktvermarktung.partner_liest_nicht",
                        "direktvermarktung.anlage_folgt_nicht", "direktvermarktung.zugang_laeuft_ab",
                        "direktvermarktung.zugang_laeuft_gleich_ab",
                        // „Leistung begrenzen“: gesät erst an einer Anlage, an der jemand eine Grenze gesetzt hat.
                        "erzeuger.grenze_von_hand",
                        // PV-Befunde (Leserart pv_befund): gesät nur an Anlagen mit einer bestätigten PV-Einheit.
                        "pv.wechselrichter_liefert_nichts", "pv.unter_erwartung",
                        // Strings und Anomalien (Leserart string_befund): gesät an Anlagen mit einem Wechselrichter mit Eingängen.
                        "pv.string_auffaellig", "pv.string_hinweis",
                        // Biogas-Befunde (Leserart biogas_befund): gesät nur an Anlagen mit einem BHKW-Motor.
                        "biogas.motor_steht", "biogas.motor_steht_ohne_grund", "biogas.gasspeicher_voll",
                        "biogas.gasspeicher_voll_motor_steht", "biogas.gasspeicher_fast_leer", "biogas.sammelstoerung",
                        "biogas.ueberdruck", "biogas.unterdruck", "biogas.fackel", "biogas.gasqualitaet",
                        "biogas.behaelter_zu_warm", "biogas.behaelter_zu_kalt", "biogas.antrieb_gestoert",
                        "biogas.antrieb_steht_lang", "biogas.behaelter_fast_voll",
                        // Gerät meldet Störung (Leserart geraet_meldet): gesät an Anlagen mit einem Wechselrichter der Karte.
                        "geraet.meldet_stoerung",
                        // Motorsteuerung meldet Störung: gesät an Anlagen mit einem BHKW-Motor.
                        "geraet.motorsteuerung_meldet_stoerung",
                        // Grenze in der Hochlastzeit (Leserart hochlast): gesät an Anlagen mit Hochlastfenstern.
                        "hochlast.grenze");
    }

    @Test
    void dieVorgabenAusEntscheid2AStehenImKatalog() {
        WerteKatalog.Eintrag box = katalog.eintrag("box.erreichbar");
        assertThat(box.vorschlag().dauerS()).isEqualTo(900);
        assertThat(box.vorschlag().schwere()).isEqualTo("warnung");
        assertThat(box.vorschlag().ziel()).containsExactly("nicht_erreichbar");

        WerteKatalog.Eintrag quelle = katalog.eintrag("datenquelle.liefert_daten");
        assertThat(quelle.vorschlag().dauerS()).isEqualTo(3600);
        assertThat(quelle.vorschlag().schwere()).isEqualTo("warnung");
    }

    // ----------------------------------------------------------- Scheibe 2 (§6.3, §7 Scheibe 2)

    @Test
    void kenntDieAnlagenflussWertartenMitIhrenLesefeldern() {
        record Erwartet(String wertart, String feld) {}
        for (Erwartet e : java.util.List.of(
                new Erwartet("anlage.netz.leistung", "netz"),
                new Erwartet("anlage.pv.leistung", "pv"),
                new Erwartet("anlage.speicher.leistung", "speicher_leistung"),
                new Erwartet("anlage.speicher.ladestand", "speicher_ladestand"),
                new Erwartet("anlage.verbrauch.leistung", "verbrauch"),
                new Erwartet("anlage.ladepunkte.leistung", "ladepunkte"),
                new Erwartet("anlage.preis.jetzt", "preis"))) {
            WerteKatalog.Eintrag eintrag = katalog.eintrag(e.wertart());
            assertThat(eintrag).as(e.wertart()).isNotNull();
            assertThat(eintrag.leser().art()).as(e.wertart()).isEqualTo("anlagenfluss");
            assertThat(eintrag.leser().feld()).as(e.wertart()).isEqualTo(e.feld());
            assertThat(eintrag.bezug()).as(e.wertart()).isEqualTo("anlage");
            assertThat(eintrag.form()).as(e.wertart()).isEqualTo("zahl");
            assertThat(eintrag.bedingungen()).as(e.wertart()).contains("ueber", "unter");
        }
    }

    @Test
    void dieMessreiheFamilieDecktJedenGemessenenKanalOhneSondercodeAb() {
        WerteKatalog.Eintrag eintrag = katalog.eintrag("geraet.messwert");
        assertThat(eintrag.leser().art()).isEqualTo("messreihe");
        assertThat(eintrag.bezug()).isEqualTo("komponente");
        assertThat(eintrag.bedingungen()).contains("ueber", "unter", "ausserhalb", "keine_daten");
        // Kein Vorschlag ab Werk für die Familie - der Preis-Hinweis sät sich separat (15C).
        assertThat(eintrag.vorschlag()).isNull();
    }

    @Test
    void derPreisEintragHatKeinenGenerischenVorschlagDieAussaatLaeuftSeparat() {
        // 15C: der Preis-Hinweis wird ab Werk gesät, aber NICHT über WerteKatalog.mitVorschlagAbWerk()
        // (dessen Vorgaben-Modell kennt nur Ziel-Zustände, keine Zahl) - siehe UeberwachungsService.
        assertThat(katalog.eintrag("anlage.preis.jetzt").vorschlag()).isNull();
        assertThat(katalog.mitVorschlagAbWerk()).extracting(WerteKatalog.Eintrag::wertart)
                .doesNotContain("anlage.preis.jetzt");
    }

    // ----------------------------------------------------------- Scheibe 5 (§6.3, §7 Scheibe 5)

    @Test
    void kenntDenKennzahlLeser() {
        WerteKatalog.Eintrag bezugsbasis = katalog.eintrag("kennzahl.bezugsbasis");
        assertThat(bezugsbasis.leser().art()).isEqualTo("kennzahl");
        assertThat(bezugsbasis.bezug()).isEqualTo("kennzahl");
        assertThat(bezugsbasis.form()).isEqualTo("zahl");
        assertThat(bezugsbasis.bedingungen()).contains("ueber", "unter", "ausserhalb", "keine_daten");

        WerteKatalog.Eintrag kurs = katalog.eintrag("energieziel.kurs");
        assertThat(kurs.leser().art()).isEqualTo("kennzahl");
        assertThat(kurs.bezug()).isEqualTo("energieziel");
        assertThat(kurs.form()).isEqualTo("zustand");
        assertThat(kurs.zustaende()).containsExactly("noch_keine_aussage", "auf_kurs", "knapp_dahinter",
                "nicht_auf_kurs");
        assertThat(kurs.bedingungen()).containsExactly("zustand");
    }

    @Test
    void kenntDenZaehlungLeser() {
        WerteKatalog.Eintrag menge = katalog.eintrag("messstelle.menge");
        assertThat(menge.leser().art()).isEqualTo("zaehlung");
        assertThat(menge.bezug()).isEqualTo("messstelle");
        assertThat(menge.bedingungen()).contains("periode", "aenderung");

        WerteKatalog.Eintrag beobachtung = katalog.eintrag("messstelle.beobachtung");
        assertThat(beobachtung.leser().art()).isEqualTo("zaehlung");
        assertThat(beobachtung.zustaende()).containsExactly("liefert", "liefert_nicht_seit",
                "wartet_auf_erste_daten", "keine_datenquelle");

        WerteKatalog.Eintrag monat = katalog.eintrag("messstelle.monat_unvollstaendig");
        assertThat(monat.leser().art()).isEqualTo("zaehlung");
        assertThat(monat.zustaende()).containsExactly("vollstaendig", "unvollstaendig");
    }

    @Test
    void entscheid9aKeinScheibe5EintragHatEinenVorschlagAbWerk() {
        // 9A: kein Läufer legt ab Werk eine Überwachung auf Energiemanagement-Zahlen an - nur
        // eine selbst angelegte. mitVorschlagAbWerk() bleibt darum bei den Scheibe-1-, Ladepunkt-,
        // Steuerlogik-, Direktvermarktung- und Hochlast-Einträgen (siehe nurDieAbWerkEintraegeHabenEinenVorschlag oben).
        for (String wertart : List.of("kennzahl.bezugsbasis", "energieziel.kurs", "messstelle.menge",
                "messstelle.beobachtung", "messstelle.monat_unvollstaendig")) {
            assertThat(katalog.eintrag(wertart).vorschlag()).as(wertart).isNull();
        }
        assertThat(katalog.mitVorschlagAbWerk()).extracting(WerteKatalog.Eintrag::wertart)
                .allSatisfy(wertart -> assertThat(wertart.startsWith("kennzahl.") || wertart.startsWith("messstelle.")
                        || wertart.startsWith("energieziel.") || wertart.startsWith("anlage.")).isFalse());
    }

    @Test
    void dieErzeugerVorlagenHabenStabileKennungenUndWerdenNieGesaet() {
        // EZ-11: die Wertart IST die Kennung, unter der EZ-15 (Anlege-Schritt) die Vorlagen anbietet - umbenennen
        // bricht gespeicherte Regeln und den Anlege-Schritt. Gefiltert auf "erzeuger.*": seit "Ein Ort fürs
        // Laden" Scheibe 4 trägt der Katalog auch die "ladepunkt.*"-Vorlagen (eigener Test unten).
        List<WerteKatalog.Eintrag> erzeugerVorlagen = katalog.vorlagen().stream()
                .filter(e -> e.wertart().startsWith("erzeuger.")).toList();
        assertThat(erzeugerVorlagen).extracting(WerteKatalog.Eintrag::wertart).containsExactly(
                "erzeuger.fernsteuerung_nicht_bereit", "erzeuger.daten_veraltet", "erzeuger.anlage_folgt_nicht",
                "erzeuger.netzbetreiber_abgeschaltet", "erzeuger.fernwirk_verbindung_weg",
                "erzeuger.programmstand_veraltet", "erzeuger.koppel_nimmt_nicht_an", "erzeuger.bibliothek_veraltet",
                "erzeuger.zweiter_schreiber");
        for (WerteKatalog.Eintrag e : erzeugerVorlagen) {
            assertThat(e.leser().art()).as(e.wertart()).isEqualTo("erzeuger");
            assertThat(e.vorschlag()).as(e.wertart() + ": nie ab Werk gesät").isNull();
            assertThat(e.vorlage().nurMitAnlagensteuerung()).as(e.wertart()).isTrue();
            assertThat(e.zustaende()).as(e.wertart()).containsAll(e.vorlage().ziel());
            assertThat(e.bedingungen()).as(e.wertart()).containsExactly("zustand");
        }
        WerteKatalog.Vorlage folgt = katalog.eintrag("erzeuger.anlage_folgt_nicht").vorlage();
        assertThat(folgt.schwellen()).containsEntry("toleranz_prozent", 5.0).containsEntry("toleranz_kw", 5.0);
        assertThat(folgt.dauerS()).isEqualTo(300);
        assertThat(katalog.eintrag("erzeuger.fernwirk_verbindung_weg").vorlage().dauerS()).isEqualTo(600);
        assertThat(katalog.eintrag("erzeuger.netzbetreiber_abgeschaltet").vorlage().dauerS()).isZero();
        assertThat(katalog.eintrag("erzeuger.programmstand_veraltet").vorlage().dauerS()).isEqualTo(86_400); // EZ-11b: 24 h
        // PFC200 Stufe 4: die Koppelbild-Vorlagen.
        assertThat(katalog.eintrag("erzeuger.koppel_nimmt_nicht_an").vorlage().dauerS()).isEqualTo(300);
        assertThat(katalog.eintrag("erzeuger.bibliothek_veraltet").vorlage().dauerS()).isEqualTo(86_400);
        assertThat(katalog.eintrag("erzeuger.zweiter_schreiber").vorlage().dauerS()).isEqualTo(60);
    }

    @Test
    void dieLadepunktEintraegeSindVollstaendigUndKonsistent() {
        // "Ein Ort fürs Laden" Scheibe 4 (E6 = A): zwei Meldungen ab Werk EINGESCHALTET
        // (wallbox_meldet_sich_nicht, ziel_wird_knapp), zwei wählbar (auto_angesteckt, ladung_fertig) -
        // alle vier mit demselben Leser "ladepunkt" und Bezug "anlage" wie box.erreichbar.
        for (String wertart : List.of("ladepunkt.wallbox_meldet_sich_nicht", "ladepunkt.ziel_wird_knapp",
                "ladepunkt.auto_angesteckt", "ladepunkt.ladung_fertig")) {
            WerteKatalog.Eintrag e = katalog.eintrag(wertart);
            assertThat(e).as(wertart).isNotNull();
            assertThat(e.leser().art()).as(wertart).isEqualTo("ladepunkt");
            assertThat(e.bezug()).as(wertart).isEqualTo("anlage");
            assertThat(e.recht()).as(wertart).isEqualTo("messwerte.ansehen");
            assertThat(e.zustaende()).as(wertart).containsAll(
                    e.vorschlag() != null ? e.vorschlag().ziel() : e.vorlage().ziel());
        }
        assertThat(katalog.eintrag("ladepunkt.wallbox_meldet_sich_nicht").vorschlag().ziel())
                .containsExactly("nicht_erreichbar");
        assertThat(katalog.eintrag("ladepunkt.ziel_wird_knapp").vorschlag().ziel()).containsExactly("knapp");
        assertThat(katalog.eintrag("ladepunkt.auto_angesteckt").vorlage().ziel()).containsExactly("angesteckt");
        assertThat(katalog.eintrag("ladepunkt.ladung_fertig").vorlage().ziel()).containsExactly("fertig");
    }

    @Test
    void dieDirektvermarktungEintraegeTragenDieKonzeptFristen() {
        // Konzept vp-direktvermarktung-konzept d2 §5.7 "Alarme": verbindung_weg 15 Min. (3 Min. Handshake-
        // Frische des Lesers + 720 s), partner_liest_nicht 60 Min. (15 Min. Abfrage-Frische + 2700 s),
        // anlage_folgt_nicht 5 Min., zugang_laeuft_ab 30 und - als eigene Wertart, weil ein aktiver Alarm
        // keine zweite Meldung schickt - 7 Tage. Alle ab Werk gesät an Anlagen mit Anschluss, "Unbekannt hält".
        for (String wertart : List.of("direktvermarktung.verbindung_weg", "direktvermarktung.partner_liest_nicht",
                "direktvermarktung.anlage_folgt_nicht", "direktvermarktung.zugang_laeuft_ab",
                "direktvermarktung.zugang_laeuft_gleich_ab")) {
            WerteKatalog.Eintrag e = katalog.eintrag(wertart);
            assertThat(e).as(wertart).isNotNull();
            assertThat(e.leser().art()).as(wertart).isEqualTo("direktvermarktung");
            assertThat(e.bezug()).as(wertart).isEqualTo("anlage");
            assertThat(e.recht()).as(wertart).isEqualTo("messwerte.ansehen");
            assertThat(e.bedingungen()).as(wertart).containsExactly("zustand");
            assertThat(e.zustaende()).as(wertart).containsAll(e.vorschlag().ziel());
        }
        assertThat(katalog.eintrag("direktvermarktung.verbindung_weg").vorschlag().dauerS()).isEqualTo(720);
        assertThat(katalog.eintrag("direktvermarktung.partner_liest_nicht").vorschlag().dauerS()).isEqualTo(2700);
        assertThat(katalog.eintrag("direktvermarktung.anlage_folgt_nicht").vorschlag().dauerS()).isEqualTo(300);
        assertThat(katalog.eintrag("direktvermarktung.zugang_laeuft_ab").vorschlag().schwere()).isEqualTo("hinweis");
        assertThat(katalog.eintrag("direktvermarktung.zugang_laeuft_gleich_ab").vorschlag().schwere())
                .isEqualTo("warnung");
    }
}
