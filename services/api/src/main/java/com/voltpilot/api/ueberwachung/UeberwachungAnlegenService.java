package com.voltpilot.api.ueberwachung;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.EnergiezielService;
import com.voltpilot.api.uems.KennzahlAbgelehnt;
import com.voltpilot.api.uems.KennzahlRepository;
import com.voltpilot.api.uems.KennzahlService;
import com.voltpilot.api.uems.RechteAbleitung;
import com.voltpilot.api.uems.RechteAbleitung.Benutzer;
import com.voltpilot.api.uems.RechteAbleitung.Kundenbereich;
import com.voltpilot.api.uems.RechteAbleitung.Person;
import com.voltpilot.api.uems.RechteAbleitung.Rolle;
import com.voltpilot.api.uems.RechteAbleitung.Standort;
import com.voltpilot.api.uems.RechteAbleitung.Ziel;
import com.voltpilot.api.uems.VerbesserungAbgelehnt;
import com.voltpilot.api.web.dto.UeberwachungDto;
import com.voltpilot.api.zugriff.RechtFehlt;
import com.voltpilot.api.zugriff.RechteMatrixDatei;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * "Vom Wert zur fertigen Regel: drei Taps" (Alerting Scheibe 2, Konzept §6.8): eine Person legt am
 * Menü "..." eines Werts selbst eine Überwachung an - {@code herkunft = 'eigen'}, additiv seit
 * {@code V20261015140000}. Vorgaben nach §9 füllt diese Stelle, wenn das Blatt sie nicht schon
 * mitschickt (Dauer 5 Min für Momentanwerte, Rückkehr 5 % der Schwelle, Erholdauer 5 Min).
 *
 * <p><b>Rechte (Entscheid 5A, §6.6):</b> {@code ueberwachung.eigene} für eine Regel, die NUR die
 * anlegende Person selbst benachrichtigt; {@code ueberwachung.verwalten} für andere Personen oder
 * Rollen als Empfänger. Die Route selbst trägt nur den groben Vorprüf-Gate
 * ({@code @Recht(..., ziel = RechtZiel.DIENST)}); diese Klasse ist die genaue Prüfung
 * ({@code RechtRoutenArchitekturTest.DIENST}), am Standort der Anlage - dieselbe reine Funktion
 * {@code RechteAbleitung.darf} wie {@link UeberwachungSichtPruefungImpl} beim Versand.
 */
@Service
public class UeberwachungAnlegenService {

    private static final List<String> SCHWEREN = List.of("hinweis", "warnung", "dringend");
    /** "ab_werk"/"vorschlag" bleiben serverseitige Vorgaben - nie über diese Route setzbar (Alerting
     * Scheibe 6, Entscheid 10A: "steuerung" ist der einzige WEITERE Wert, den der Client wählen darf). */
    private static final List<String> CLIENT_HERKUNFT = List.of("eigen", "steuerung");
    private static final long VORGABE_DAUER_S = 300;
    private static final long VORGABE_ERHOLEN_S = 300;
    private static final double VORGABE_RUECKKEHR_PROZENT = 0.05;

    /** 30-Tage-Probelauf (§6.4, §6.8 Entwurf 1): jede EIGENE Überwachung startet damit, nie ab Werk. */
    static final long PROBELAUF_TAGE = ProbelaufService.FENSTER_TAGE;

    private final UeberwachungRepository repo;
    private final WerteKatalog katalog;
    private final ZugriffRepository zugriffe;
    private final KennzahlRepository messstellenOrte;
    private final KennzahlService kennzahlen;
    private final EnergiezielService energieziele;
    /** UEMS EZ-11: prüft „nur mit Anlagensteuerung“; ohne Spring (reine Tests) {@code null} - dann keine Prüfung. */
    private ErzeugerWerteLeser erzeugerLeser;

    @Autowired(required = false)
    void setErzeugerLeser(ErzeugerWerteLeser erzeugerLeser) {
        this.erzeugerLeser = erzeugerLeser;
    }

    public UeberwachungAnlegenService(UeberwachungRepository repo, WerteKatalog katalog,
            ZugriffRepository zugriffe, KennzahlRepository messstellenOrte, KennzahlService kennzahlen,
            EnergiezielService energieziele) {
        this.repo = repo;
        this.katalog = katalog;
        this.zugriffe = zugriffe;
        this.messstellenOrte = messstellenOrte;
        this.kennzahlen = kennzahlen;
        this.energieziele = energieziele;
    }

    public UeberwachungDto anlegen(UeberwachungDto.Anlegen anfrage, Benutzer aufrufer, Instant jetzt) {
        WerteKatalog.Eintrag eintrag = katalog.eintrag(anfrage.wertart());
        if (eintrag == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "unbekannte Wertart '" + anfrage.wertart() + "'");
        }
        if (eintrag.nichtAngeboten() != null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT, eintrag.nichtAngeboten());
        }
        String bedingungsart = anfrage.bedingung() == null ? null : anfrage.bedingung().path("art").asText(null);
        if (bedingungsart == null || !eintrag.bedingungen().contains(bedingungsart)) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Bedingungsart '" + bedingungsart + "' passt nicht zu '" + anfrage.wertart() + "'");
        }
        if (!SCHWEREN.contains(anfrage.schwere())) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "unbekannte Schwere '" + anfrage.schwere() + "'");
        }
        String herkunft = anfrage.herkunft() == null || anfrage.herkunft().isBlank() ? "eigen" : anfrage.herkunft();
        if (!CLIENT_HERKUNFT.contains(herkunft)) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "unbekannte Herkunft '" + herkunft + "'");
        }

        boolean auswahl = anfrage.bezug() != null && anfrage.bezug().alle() != null;
        UUID standortId;
        String bezugJson;
        if (auswahl) {
            if (!"anlage".equals(eintrag.bezug())) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Auswahl passt nicht zur Wertart '" + eintrag.wertart() + "'");
            }
            if (!"anlage".equals(anfrage.bezug().alle()) && !"box".equals(anfrage.bezug().alle())) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "unbekannte Auswahl '" + anfrage.bezug().alle() + "'");
            }
            standortId = anfrage.bezug().standort() == null ? null : uuid(anfrage.bezug().standort());
            bezugJson = auswahlBezugJson(anfrage.bezug());
        } else {
            WerteLeser.Bezug bezug = bezugAus(eintrag, anfrage.bezug());
            standortId = standortDesBezugs(bezug, jetzt);
            bezugJson = bezugJson(bezug);
            if (eintrag.vorlage() != null && eintrag.vorlage().nurMitAnlagensteuerung() && erzeugerLeser != null
                    && !erzeugerLeser.hatAnlagensteuerung(bezug.id())) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
                        "Die Vorlage '" + eintrag.wertart() + "' gilt nur für Anlagen mit Anlagensteuerung");
            }
        }

        List<UeberwachungDto.EmpfaengerEintrag> empfaenger = anfrage.empfaenger() == null || anfrage.empfaenger().isEmpty()
                ? List.of(new UeberwachungDto.EmpfaengerEintrag(aufrufer.kennung(), null))
                : anfrage.empfaenger();
        boolean nurIchSelbst = !auswahl && empfaenger.size() == 1 && aufrufer.kennung().equals(empfaenger.get(0).person())
                && empfaenger.get(0).rolle() == null;
        // Eine Auswahl ("alle Anlagen des Standorts X"/"alle Boxen") betrifft immer mehr als den
        // eigenen Bezug und braucht darum IMMER ueberwachung.verwalten (§6.4 "Gilt für", §6.6
        // Entscheid 5A) - "nur ich selbst" gibt es bei einer Auswahl nicht.
        String benoetigtesRecht = nurIchSelbst ? "ueberwachung.eigene" : "ueberwachung.verwalten";

        Kundenbereich kundenbereich = kundenbereich(jetzt);
        Ziel ziel = standortId == null ? Ziel.unternehmen() : zielFuerStandort(repo.standortKurzzeichen(standortId));
        RechteAbleitung.DarfErgebnis darf = RechteAbleitung.darf(RechteMatrixDatei.matrix(),
                AufruferStandorte.mitKurzzeichen(aufrufer, zugriffe.standorte()), kundenbereich,
                benoetigtesRecht, ziel, jetzt);
        if (!darf.darf()) {
            throw new RechtFehlt(benoetigtesRecht, darf);
        }

        ObjectNode bedingung = vorgabenAnwenden(vorlageAnwenden(eintrag, (ObjectNode) anfrage.bedingung()));
        paarPruefen(bedingung);
        String empfaengerJson = empfaengerJson(empfaenger);
        // Kunden-Alarmierung P2 (KA-3 A): eine eigene Überwachung meldet sofort. „Erst 30 Tage mitzählen, nichts
        // senden“ ist eine Wahl ({@code probelauf = true}), Vorgabe aus. Eine Alarm-Vorlage (EZ-11) ist immer ab dem
        // Anlegen scharf: ihre Werte haben keine Rückschau, die ein Probelauf nachspielen könnte (EW-9 A).
        boolean probelaufGewaehlt = Boolean.TRUE.equals(anfrage.probelauf()) && eintrag.vorlage() == null;
        Instant probelaufBis = probelaufGewaehlt ? jetzt.plus(Duration.ofDays(PROBELAUF_TAGE)) : null;
        String name = anfrage.name() == null && eintrag.vorlage() != null ? eintrag.name() : anfrage.name();
        UUID id = repo.erstelleSelbstAngelegt(standortId, name, anfrage.wertart(), bezugJson,
                bedingung.toString(), anfrage.schwere(), empfaengerJson, herkunft, aufrufer.kennung(), probelaufBis);
        return new UeberwachungDto(id.toString(), name, anfrage.wertart(), anfrage.schwere(), herkunft,
                true, probelaufBis, bezugJson);
    }

    /**
     * Die Vorbelegung einer Alarm-Vorlage (EZ-11): Ziel-Zustand, Dauer, Erholdauer und die eigenen Schwellen der
     * Vorlage, soweit die Anfrage sie nicht selbst mitbringt - jede Schwelle bleibt je Anlage änderbar. Ohne
     * Vorlage unverändert.
     */
    static ObjectNode vorlageAnwenden(WerteKatalog.Eintrag eintrag, ObjectNode bedingung) {
        WerteKatalog.Vorlage v = eintrag.vorlage();
        if (v == null) {
            return bedingung;
        }
        if (!bedingung.has("ziel")) {
            ArrayNode ziel = bedingung.putArray("ziel");
            v.ziel().forEach(ziel::add);
        }
        if (!bedingung.has("dauer_s")) {
            bedingung.put("dauer_s", v.dauerS());
        }
        if (!bedingung.has("erholen_s")) {
            bedingung.put("erholen_s", v.erholenS());
        }
        v.schwellen().forEach((name, vorgabe) -> {
            if (!bedingung.has(name)) {
                bedingung.put(name, vorgabe);
            }
            if (!bedingung.path(name).isNumber() || bedingung.path(name).asDouble() < 0) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Schwelle '" + name + "' muss eine Zahl ab 0 sein");
            }
        });
        if (bedingung.path("dauer_s").asLong(0) < 0 || bedingung.path("erholen_s").asLong(0) < 0) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Dauer und Erholdauer dürfen nicht negativ sein");
        }
        return bedingung;
    }

    /** {@code {"standort":"<id>","alle":"anlage"}} oder {@code {"alle":"box"}} (§6.4 "Gilt für", §6.7 Skizze). */
    private static String auswahlBezugJson(UeberwachungDto.BezugEintrag b) {
        ObjectNode n = JSON.createObjectNode();
        if (b.standort() != null) {
            n.put("standort", uuid(b.standort()).toString());
        }
        n.put("alle", b.alle());
        return n.toString();
    }

    /**
     * "Jetzt scharf schalten" (§6.8 Entwurf 1): beendet den Probelauf einer eigenen Regel vor
     * Ablauf der 30 Tage. Dasselbe Rechte-Muster wie {@link #anlegen} - {@code ueberwachung.eigene},
     * wenn die Regel nur die anlegende Person selbst benachrichtigt, sonst {@code ueberwachung.verwalten}.
     */
    public UeberwachungDto scharfSchalten(UUID id, Benutzer aufrufer, Instant jetzt) {
        UeberwachungZeile regel = repo.einzelneRegel(id)
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        boolean nurIchSelbst = istNurIchSelbst(regel.empfaenger(), aufrufer.kennung());
        String benoetigtesRecht = nurIchSelbst ? "ueberwachung.eigene" : "ueberwachung.verwalten";

        Kundenbereich kundenbereich = kundenbereich(jetzt);
        Ziel ziel = regel.standortId() == null ? Ziel.unternehmen()
                : zielFuerStandort(repo.standortKurzzeichen(regel.standortId()));
        RechteAbleitung.DarfErgebnis darf = RechteAbleitung.darf(RechteMatrixDatei.matrix(),
                AufruferStandorte.mitKurzzeichen(aufrufer, zugriffe.standorte()), kundenbereich,
                benoetigtesRecht, ziel, jetzt);
        if (!darf.darf()) {
            throw new RechtFehlt(benoetigtesRecht, darf);
        }

        repo.scharfSchalten(id);
        return new UeberwachungDto(id.toString(), regel.name(), regel.wertart(), regel.schwere(), regel.herkunft(),
                true, null, regel.bezug().toString());
    }

    /**
     * Löschen (Abnahme-Befund aus Produktion: "wie kann ich diese denn wieder löschen?") - Soft-Delete,
     * der Verlauf bleibt erhalten (Entscheid 3B). Dasselbe Rechte-Muster wie {@link #anlegen}/
     * {@link #scharfSchalten} - {@code ueberwachung.eigene}, wenn die Regel nur die anlegende Person
     * selbst benachrichtigt, sonst {@code ueberwachung.verwalten}. Nur eine selbst angelegte/aus der
     * Steuerung umgewandelte Regel ({@link #CLIENT_HERKUNFT}) ist über diese Route löschbar - eine
     * ab-Werk-Regel bliebe sonst dauerhaft weg: {@code seedAbWerk} sät sie nur EINMAL je Wertart und
     * Anlage ({@code uq_ueberwachung_ab_werk} prüft nicht auf gelöscht).
     */
    public void loeschen(UUID id, Benutzer aufrufer, Instant jetzt) {
        UeberwachungZeile regel = repo.einzelneRegel(id)
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        if (!CLIENT_HERKUNFT.contains(regel.herkunft())) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "eine ab-Werk-Überwachung lässt sich über diese Route nicht löschen");
        }
        boolean nurIchSelbst = istNurIchSelbst(regel.empfaenger(), aufrufer.kennung());
        String benoetigtesRecht = nurIchSelbst ? "ueberwachung.eigene" : "ueberwachung.verwalten";

        Kundenbereich kundenbereich = kundenbereich(jetzt);
        Ziel ziel = regel.standortId() == null ? Ziel.unternehmen()
                : zielFuerStandort(repo.standortKurzzeichen(regel.standortId()));
        RechteAbleitung.DarfErgebnis darf = RechteAbleitung.darf(RechteMatrixDatei.matrix(),
                AufruferStandorte.mitKurzzeichen(aufrufer, zugriffe.standorte()), kundenbereich,
                benoetigtesRecht, ziel, jetzt);
        if (!darf.darf()) {
            throw new RechtFehlt(benoetigtesRecht, darf);
        }

        for (UeberwachungRepository.AlarmZeile alarm : repo.offeneAlarmeDerRegel(id)) {
            repo.alarmSchliessenRegelGeloescht(alarm.id(), jetzt);
            repo.alarmVerlauf(alarm.id(), "geloescht", aufrufer.kennung(),
                    "Überwachung gelöscht von " + aufrufer.kennung(), null);
            repo.alarmVerlauf(alarm.id(), "erledigt", null, "erledigt (Überwachung gelöscht)", null);
        }
        repo.loeschen(id, aufrufer.kennung(), jetzt);
    }

    /**
     * Eine Überwachung ändern (Kunden-Alarmierung P3, Konzept B8): Bedingung, Schwere, Name, wahlweise Empfänger
     * und Probelauf - Wertart und Bezug bleiben. Dieselben Prüfungen wie beim {@link #anlegen} (Bedingungsart aus dem
     * Katalog, Vorgaben, verdrehtes Paar) und dasselbe Rechte-Muster wie {@link #scharfSchalten}/{@link #loeschen},
     * angewandt auf die GESPEICHERTEN und - falls neu genannt - die NEUEN Empfänger: wer eine Rollen-Regel auf sich
     * selbst umstellt, braucht trotzdem {@code ueberwachung.verwalten}.
     *
     * <p>Die neue Fassung beginnt neu: offene Meldungen der Regel schließen mit {@code regel_geaendert}, der
     * technische Stand je Bezug wird vergessen. Eine Regel ab Werk lässt sich so anpassen (Wartezeit, Stufe), aber
     * nicht löschen - sie bleibt die eine Zeile, die die Aussaat nie ein zweites Mal anlegt.
     */
    public UeberwachungDto aendern(UUID id, UeberwachungDto.Aendern anfrage, Benutzer aufrufer, Instant jetzt) {
        UeberwachungZeile regel = repo.einzelneRegel(id)
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        if (anfrage == null || anfrage.bedingung() == null || !anfrage.bedingung().isObject()) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Bedingung fehlt");
        }
        WerteKatalog.Eintrag eintrag = katalog.eintrag(regel.wertart());
        String bedingungsart = anfrage.bedingung().path("art").asText(null);
        if (eintrag != null && (bedingungsart == null || !eintrag.bedingungen().contains(bedingungsart))) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Bedingungsart '" + bedingungsart + "' passt nicht zu '" + regel.wertart() + "'");
        }
        if (!SCHWEREN.contains(anfrage.schwere())) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "unbekannte Schwere '" + anfrage.schwere() + "'");
        }
        if (anfrage.name() != null && anfrage.name().isBlank()) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Ein Name darf nicht leer sein - ohne Namen bitte keinen senden.");
        }
        boolean auswahl = regel.bezug() != null && regel.bezug().has("alle");
        String empfaengerJson = regel.empfaenger() == null ? "[]" : regel.empfaenger().toString();
        // Wie beim Anlegen: eine Auswahl ("alle Anlagen") ist nie "nur ich selbst".
        boolean nurIchSelbst = !auswahl && istNurIchSelbst(regel.empfaenger(), aufrufer.kennung());
        if (anfrage.empfaenger() != null) {
            if (anfrage.empfaenger().isEmpty()) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Eine Überwachung braucht mindestens einen Empfänger.");
            }
            // Eine Probewoche (Einträge mit bis/ab) zeigt die Liste nur mit den heute geltenden Empfängern; schickt der
            // Aufrufer genau diese zurück, ist das keine Änderung und die Fristen bleiben.
            empfaengerJson = zeigtGeltende(regel.empfaenger(), anfrage.empfaenger(), jetzt)
                    ? empfaengerJson : empfaengerJson(anfrage.empfaenger());
            nurIchSelbst = nurIchSelbst && anfrage.empfaenger().size() == 1
                    && aufrufer.kennung().equals(anfrage.empfaenger().get(0).person())
                    && anfrage.empfaenger().get(0).rolle() == null;
        }
        rechtPruefen(regel, nurIchSelbst, aufrufer, jetzt);

        ObjectNode bedingung = anfrage.bedingung().deepCopy();
        if (eintrag != null) {
            bedingung = vorlageAnwenden(eintrag, bedingung);
        }
        bedingung = vorgabenAnwenden(bedingung);
        paarPruefen(bedingung);

        Instant probelaufBis = regel.probelaufBis();
        if (Boolean.FALSE.equals(anfrage.probelauf())) {
            probelaufBis = null;
        } else if (Boolean.TRUE.equals(anfrage.probelauf()) && !regel.imProbelauf(jetzt)
                && (eintrag == null || eintrag.vorlage() == null)) {
            // Wie beim Anlegen (Kunden-Alarmierung P2, KA-3 A): nur gewählt, und nie bei einer Alarm-Vorlage.
            probelaufBis = jetzt.plus(Duration.ofDays(PROBELAUF_TAGE));
        }

        if (!repo.aendern(id, anfrage.name(), bedingung.toString(), anfrage.schwere(), empfaengerJson, probelaufBis,
                jetzt)) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND);
        }
        neuBeginnen(id, aufrufer, jetzt, "Überwachung geändert");
        return dto(id);
    }

    /**
     * An- oder ausschalten (Kunden-Alarmierung P3: "Das melden wir" als Schalterliste). Dasselbe Rechte-Muster wie
     * {@link #scharfSchalten}/{@link #loeschen} anhand der GESPEICHERTEN Empfänger - eine Regel ab Werk (an Rollen)
     * braucht also {@code ueberwachung.verwalten}. Anders als Löschen auch für Regeln ab Werk: ausgeschaltet bleibt
     * die Zeile stehen und lässt sich wieder einschalten. Beim Ausschalten schließen offene Meldungen mit
     * {@code regel_geaendert}; wiederholtes Schalten in dieselbe Richtung ändert nichts.
     */
    public UeberwachungDto schalten(UUID id, boolean aktiv, Benutzer aufrufer, Instant jetzt) {
        UeberwachungZeile regel = repo.einzelneRegel(id)
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        rechtPruefen(regel, istNurIchSelbst(regel.empfaenger(), aufrufer.kennung()), aufrufer, jetzt);
        if (repo.schalten(id, aktiv, jetzt) && !aktiv) {
            neuBeginnen(id, aufrufer, jetzt, "Überwachung ausgeschaltet");
        }
        return dto(id);
    }

    /** Kürzeste und längste Frist der Vertretung in Sekunden (Spalte {@code vertretung_nach_s}). */
    public static final int VERTRETUNG_MIN_S = 300;
    public static final int VERTRETUNG_MAX_S = 86400;

    /**
     * Vertretung und Frist einer Überwachung setzen. IMMER {@code ueberwachung.verwalten} am Standort der Regel:
     * die Vertretung bekommt Meldungen, die sie nie bestellt hat - das ist nie "nur ich selbst". Beginnt keine neue
     * Fassung und schließt keine offene Meldung.
     */
    public UeberwachungDto vertretungSetzen(UUID id, UeberwachungDto.Vertretung anfrage, Benutzer aufrufer,
            Instant jetzt) {
        UeberwachungZeile regel = repo.einzelneRegel(id)
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        if (anfrage == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Anfrage fehlt");
        }
        int nachS = anfrage.nachS() != null ? anfrage.nachS()
                : repo.vertretung(id).map(UeberwachungRepository.VertretungZeile::nachS).orElse(1800);
        if (nachS < VERTRETUNG_MIN_S || nachS > VERTRETUNG_MAX_S) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Die Frist liegt zwischen " + VERTRETUNG_MIN_S / 60 + " Minuten und " + VERTRETUNG_MAX_S / 3600
                            + " Stunden.");
        }
        List<UeberwachungDto.EmpfaengerEintrag> eintraege =
                anfrage.vertretung() == null ? List.of() : anfrage.vertretung();
        for (UeberwachungDto.EmpfaengerEintrag e : eintraege) {
            boolean person = e.person() != null && !e.person().isBlank();
            boolean rolle = e.rolle() != null && bekannteRolle(e.rolle());
            if (person == rolle) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Eine Vertretung ist genau eine Person oder genau eine bekannte Rolle.");
            }
        }
        rechtPruefen(regel, false, aufrufer, jetzt);
        String json = eintraege.isEmpty() ? null : empfaengerJson(eintraege);
        if (!repo.vertretungSetzen(id, json, nachS, jetzt)) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND);
        }
        return dto(id);
    }

    private static boolean bekannteRolle(String code) {
        try {
            return Rolle.vonCode(code) != null;
        } catch (IllegalArgumentException e) {
            return false; // vonCode wirft bei einem unbekannten Wort, statt null zu liefern
        }
    }

    /** Offene Meldungen der Regel schließen ({@code regel_geaendert}) und den Stand je Bezug vergessen. */
    private void neuBeginnen(UUID id, Benutzer aufrufer, Instant jetzt, String grund) {
        for (UeberwachungRepository.AlarmZeile alarm : repo.offeneAlarmeDerRegel(id)) {
            repo.alarmSchliessenRegelGeaendert(alarm.id(), jetzt);
            repo.alarmVerlauf(alarm.id(), "erledigt", aufrufer.kennung(), "erledigt (" + grund + ")", null);
        }
        repo.instanzenZuruecksetzen(id);
    }

    /** Die Regel nach einer Änderung, wie die Liste "Das melden wir" sie liest. */
    private UeberwachungDto dto(UUID id) {
        UeberwachungZeile r = repo.einzelneRegel(id)
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
        boolean aktiv = repo.aktiv(id).orElse(false);
        var v = repo.vertretung(id).orElse(null);
        var namen = repo.anzeigenamen(java.util.stream.Stream.concat(personen(r.empfaenger()).stream(),
                v == null ? java.util.stream.Stream.<String>empty() : personen(v.vertretung()).stream()).toList());
        return mitVertretung(listenDto(r, aktiv, namen), v, namen);
    }

    /** Hängt Vertretung und Frist an die Listenform; ohne gespeicherte Zeile gilt keine Vertretung, Frist 30 Minuten. */
    public static UeberwachungDto mitVertretung(UeberwachungDto dto, UeberwachungRepository.VertretungZeile v,
            java.util.Map<String, String> namen) {
        List<UeberwachungDto.EmpfaengerAnzeige> liste = new java.util.ArrayList<>();
        if (v != null && v.gesetzt()) {
            for (JsonNode e : v.vertretung()) {
                String person = e.hasNonNull("person") ? e.path("person").asText() : null;
                String rolle = e.hasNonNull("rolle") ? e.path("rolle").asText() : null;
                liste.add(new UeberwachungDto.EmpfaengerAnzeige(person, rolle,
                        person == null ? null : namen.get(person)));
            }
        }
        return dto.mitVertretung(liste, v == null ? 1800 : v.nachS());
    }

    /**
     * Eine Regel in der Form der Liste (Kunden-Alarmierung P3): mit Bedingung, Empfängern (Personen mit
     * Anzeigenamen) und Fassung. Öffentlich, weil {@code GET /regeln} dieselbe Form liefert.
     */
    public static UeberwachungDto listenDto(UeberwachungZeile r, boolean aktiv, java.util.Map<String, String> namen) {
        List<UeberwachungDto.EmpfaengerAnzeige> empfaenger = new java.util.ArrayList<>();
        if (r.empfaenger() != null && r.empfaenger().isArray()) {
            Instant jetzt = Instant.now();
            for (JsonNode e : r.empfaenger()) {
                if (!UeberwachungsService.gilt(e, jetzt)) {
                    continue; // Probewoche: zeigt nur, wer heute Meldungen bekommt
                }
                String person = e.hasNonNull("person") ? e.path("person").asText() : null;
                String rolle = e.hasNonNull("rolle") ? e.path("rolle").asText() : null;
                empfaenger.add(new UeberwachungDto.EmpfaengerAnzeige(person, rolle,
                        person == null ? null : namen.get(person)));
            }
        }
        return new UeberwachungDto(r.id().toString(), r.name(), r.wertart(), r.schwere(), r.herkunft(), aktiv,
                r.probelaufBis(), r.bezug() == null ? null : r.bezug().toString(),
                r.standortId() == null ? null : r.standortId().toString(), r.bedingung(), empfaenger, r.fassung());
    }

    /** Die Personen-Kennungen unter den Empfängern einer Regel (für die Anzeigenamen). */
    public static List<String> personen(JsonNode empfaenger) {
        List<String> subs = new java.util.ArrayList<>();
        if (empfaenger != null && empfaenger.isArray()) {
            for (JsonNode e : empfaenger) {
                if (e.hasNonNull("person")) {
                    subs.add(e.path("person").asText());
                }
            }
        }
        return subs;
    }

    /** {@code ueberwachung.eigene} für "nur ich selbst", sonst {@code ueberwachung.verwalten} - am Standort der Regel. */
    private void rechtPruefen(UeberwachungZeile regel, boolean nurIchSelbst, Benutzer aufrufer, Instant jetzt) {
        String benoetigtesRecht = nurIchSelbst ? "ueberwachung.eigene" : "ueberwachung.verwalten";
        Kundenbereich kundenbereich = kundenbereich(jetzt);
        Ziel ziel = regel.standortId() == null ? Ziel.unternehmen()
                : zielFuerStandort(repo.standortKurzzeichen(regel.standortId()));
        RechteAbleitung.DarfErgebnis darf = RechteAbleitung.darf(RechteMatrixDatei.matrix(),
                AufruferStandorte.mitKurzzeichen(aufrufer, zugriffe.standorte()), kundenbereich,
                benoetigtesRecht, ziel, jetzt);
        if (!darf.darf()) {
            throw new RechtFehlt(benoetigtesRecht, darf);
        }
    }

    private static boolean istNurIchSelbst(com.fasterxml.jackson.databind.JsonNode empfaenger, String eigeneKennung) {
        if (empfaenger == null || !empfaenger.isArray() || empfaenger.size() != 1) {
            return false;
        }
        com.fasterxml.jackson.databind.JsonNode einziger = empfaenger.get(0);
        return einziger.has("person") && eigeneKennung.equals(einziger.path("person").asText())
                && !einziger.has("rolle");
    }

    /** Package-sichtbar: {@link ProbelaufService} braucht dieselbe Bezug-Auflösung für die Vorschau. */
    static WerteLeser.Bezug bezugAus(WerteKatalog.Eintrag eintrag, UeberwachungDto.BezugEintrag b) {
        if (b == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Bezug fehlt");
        }
        if ("anlage".equals(eintrag.bezug()) && b.anlage() != null) {
            return WerteLeser.Bezug.anlage(uuid(b.anlage()));
        }
        if ("komponente".equals(eintrag.bezug()) && b.komponente() != null) {
            if (b.kanal() == null || b.kanal().isBlank()) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "kanal fehlt");
            }
            return WerteLeser.Bezug.komponente(uuid(b.komponente()), b.kanal());
        }
        if ("messstelle".equals(eintrag.bezug()) && b.messstelle() != null) {
            return WerteLeser.Bezug.messstelle(uuid(b.messstelle()));
        }
        if ("kennzahl".equals(eintrag.bezug()) && b.kennzahl() != null) {
            return WerteLeser.Bezug.kennzahl(uuid(b.kennzahl()));
        }
        if ("energieziel".equals(eintrag.bezug()) && b.energieziel() != null) {
            return WerteLeser.Bezug.energieziel(uuid(b.energieziel()));
        }
        throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "Bezug passt nicht zur Wertart '" + eintrag.wertart() + "'");
    }

    /**
     * Der Standort EINES Bezugs (nicht einer Auswahl) für die Rechte-Prüfung (Entscheid 5A, §6.6):
     * Anlage/Komponente wie bisher über ihre Anlage; Messstelle/Kennzahl/Energieziel (Scheibe 5)
     * haben kein Anlage-Zwischenglied - ihr eigener, schon vorhandener Standort-Resolver gilt
     * (derselbe wie {@code kennzahl.standort_definieren}/{@code kennzahl.unternehmen_definieren},
     * §6.6 Entscheid 5A: eine Kennzahl ohne Standort ist Unternehmen-weit, kein 404).
     */
    private UUID standortDesBezugs(WerteLeser.Bezug bezug, Instant jetzt) {
        return switch (bezug.art()) {
            case "anlage" -> repo.standortHeute(bezug.id());
            case "komponente" -> {
                UUID anlageId = repo.anlageDerKomponente(bezug.id());
                if (anlageId == null) {
                    throw new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND);
                }
                yield repo.standortHeute(anlageId);
            }
            case "messstelle" -> messstellenOrte.standortVonMessstelle(bezug.id(), heute(jetzt)).orElse(null);
            case "kennzahl" -> kennzahlStandortOderAbgelehnt(bezug.id());
            case "energieziel" -> energielzielStandortOderAbgelehnt(bezug.id());
            default -> throw new IllegalStateException("unbekannter Bezug " + bezug.art());
        };
    }

    private UUID kennzahlStandortOderAbgelehnt(UUID id) {
        try {
            return kennzahlen.eine(id).standortId();
        } catch (KennzahlAbgelehnt e) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.valueOf(e.status()), e.getMessage());
        }
    }

    private UUID energielzielStandortOderAbgelehnt(UUID id) {
        try {
            return energieziele.eines(id).standortId();
        } catch (VerbesserungAbgelehnt e) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.valueOf(e.status()), e.getMessage());
        }
    }

    private static LocalDate heute(Instant jetzt) {
        return jetzt.atZone(com.voltpilot.api.history.HistoryRange.ZONE).toLocalDate();
    }

    private static UUID uuid(String text) {
        try {
            return UUID.fromString(text);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "ungültige Kennung");
        }
    }

    /**
     * Vorgaben nach §9: Dauer 5 Min, Rückkehr 5 % der Schwelle, Erholdauer 5 Min - im Satz nennbar,
     * änderbar. Package-sichtbar: {@link ProbelaufService} wendet dieselben Vorgaben auf die
     * Vorschau an.
     */
    static ObjectNode vorgabenAnwenden(ObjectNode bedingung) {
        if (!bedingung.has("dauer_s")) {
            bedingung.put("dauer_s", VORGABE_DAUER_S);
        }
        if (!bedingung.has("erholen_s")) {
            bedingung.put("erholen_s", VORGABE_ERHOLEN_S);
        }
        if (bedingung.has("schwelle") && !bedingung.has("rueckkehr")) {
            double schwelle = bedingung.path("schwelle").asDouble();
            // Der Abstand vom BETRAG der Schwelle: bei einer negativen Schwelle (Einspeisung, negativer Preis) lag die
            // Vorgabe sonst auf der falschen Seite. Gerundet, damit kein Rechenrest (7,6000000000000005) gespeichert wird.
            double abstand = Math.abs(schwelle) * VORGABE_RUECKKEHR_PROZENT;
            double rueckkehr = obenAusgeloest(bedingung) ? schwelle - abstand : schwelle + abstand;
            bedingung.put("rueckkehr", ohneRechenrest(rueckkehr));
        }
        return bedingung;
    }

    /**
     * Ein verdrehtes Paar aus Schwelle und Rückkehrschwelle lehnt der Server ab (Kunden-Alarmierung P0, B8): bei
     * „über“ muss die Rückkehr bei oder unter der Schwelle liegen, bei „unter“ bei oder über ihr. Sonst schließt
     * eine Meldung im selben Takt, in dem sie öffnet, und öffnet gleich wieder - im Labor flatterte so eine Regel
     * mit Schwelle 5 und Rückkehr 7,6 ct/kWh. „Außerhalb“ prüft beide Grenzen und dass die untere unter der oberen
     * liegt. Package-sichtbar: {@link ProbelaufService} prüft die Vorschau gleich.
     */
    static void paarPruefen(ObjectNode bedingung) {
        String art = bedingung.path("art").asText("");
        if (("ueber".equals(art) || "unter".equals(art) || "periode".equals(art)) && bedingung.has("schwelle")
                && bedingung.has("rueckkehr")) {
            double schwelle = zahl(bedingung, "schwelle");
            double rueckkehr = zahl(bedingung, "rueckkehr");
            if (obenAusgeloest(bedingung) ? rueckkehr > schwelle : rueckkehr < schwelle) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        obenAusgeloest(bedingung)
                                ? "Die Rückkehrschwelle muss bei oder unter der Schwelle liegen."
                                : "Die Rückkehrschwelle muss bei oder über der Schwelle liegen.");
            }
        }
        if ("ausserhalb".equals(art) && bedingung.has("schwelle_unten") && bedingung.has("schwelle_oben")) {
            double unten = zahl(bedingung, "schwelle_unten");
            double oben = zahl(bedingung, "schwelle_oben");
            double ruUnten = bedingung.has("rueckkehr_unten") ? zahl(bedingung, "rueckkehr_unten") : unten;
            double ruOben = bedingung.has("rueckkehr_oben") ? zahl(bedingung, "rueckkehr_oben") : oben;
            if (!(unten < oben) || ruUnten < unten || ruOben > oben || ruUnten > ruOben) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Die Grenzen passen nicht zusammen: unten < oben, die Rückkehr liegt zwischen den Grenzen.");
            }
        }
    }

    /** „über“ (und „periode“ mit {@code richtung = ueber}, der Vorgabe) löst oberhalb der Schwelle aus. */
    private static boolean obenAusgeloest(ObjectNode bedingung) {
        String art = bedingung.path("art").asText("");
        if ("periode".equals(art)) {
            return !"unter".equals(bedingung.path("richtung").asText("ueber"));
        }
        return !"unter".equals(art);
    }

    private static double zahl(ObjectNode bedingung, String feld) {
        JsonNode n = bedingung.path(feld);
        if (!n.isNumber() || !Double.isFinite(n.asDouble())) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "'" + feld + "' muss eine Zahl sein");
        }
        return n.asDouble();
    }

    /** Auf sechs Nachkommastellen - genug für jede Einheit des Katalogs, ohne Binär-Rechenrest. */
    static double ohneRechenrest(double x) {
        return java.math.BigDecimal.valueOf(x).setScale(6, java.math.RoundingMode.HALF_UP).stripTrailingZeros().doubleValue();
    }

    // Jackson statt Zeichenketten-Verkettung: eine Kundeneingabe (Kanalname, Rollenwort, Person)
    // mit einem Anführungszeichen darf nie als JSON-Struktur ausbrechen können.
    private static final ObjectMapper JSON = new ObjectMapper();

    private static String bezugJson(WerteLeser.Bezug bezug) {
        ObjectNode n = JSON.createObjectNode();
        switch (bezug.art()) {
            case "anlage" -> n.put("anlage", bezug.id().toString());
            case "komponente" -> {
                n.put("komponente", bezug.id().toString());
                n.put("kanal", bezug.parameter());
            }
            case "messstelle" -> n.put("messstelle", bezug.id().toString());
            case "kennzahl" -> n.put("kennzahl", bezug.id().toString());
            case "energieziel" -> n.put("energieziel", bezug.id().toString());
            default -> throw new IllegalStateException("unbekannter Bezug " + bezug.art());
        }
        return n.toString();
    }

    static boolean zeigtGeltende(JsonNode gespeichert, List<UeberwachungDto.EmpfaengerEintrag> neu, Instant jetzt) {
        if (gespeichert == null || !gespeichert.isArray()) {
            return false;
        }
        boolean mitFrist = false;
        java.util.Set<String> geltende = new java.util.HashSet<>();
        for (JsonNode e : gespeichert) {
            mitFrist |= e.has("bis") || e.has("ab");
            if (UeberwachungsService.gilt(e, jetzt)) {
                geltende.add(e.hasNonNull("person") ? "p:" + e.path("person").asText() : "r:" + e.path("rolle").asText());
            }
        }
        java.util.Set<String> gesendet = new java.util.HashSet<>();
        for (UeberwachungDto.EmpfaengerEintrag e : neu) {
            gesendet.add(e.person() != null ? "p:" + e.person() : "r:" + e.rolle());
        }
        return mitFrist && geltende.equals(gesendet);
    }

    private static String empfaengerJson(List<UeberwachungDto.EmpfaengerEintrag> empfaenger) {
        ArrayNode arr = JSON.createArrayNode();
        for (UeberwachungDto.EmpfaengerEintrag e : empfaenger) {
            ObjectNode n = JSON.createObjectNode();
            if (e.person() != null) {
                n.put("person", e.person());
            } else if (e.rolle() != null) {
                n.put("rolle", e.rolle());
            } else {
                continue;
            }
            arr.add(n);
        }
        return arr.toString();
    }

    private static Ziel zielFuerStandort(String kurzzeichen) {
        return kurzzeichen == null ? Ziel.unternehmen() : Ziel.standort(kurzzeichen);
    }

    /** Derselbe Aufbau wie {@link UeberwachungSichtPruefungImpl#kundenbereich} - der Kundenbereich des Aufrufers. */
    private Kundenbereich kundenbereich(Instant jetzt) {
        ZugriffRepository.KundenbereichKopf kopf = zugriffe.kundenbereichKopf();
        List<Standort> standorte = zugriffe.standorte().stream()
                .map(s -> new Standort(s.kurzzeichen(), s.name())).toList();
        List<Person> kundenadministratoren = zugriffe.wirksamImKundenbereich(Rolle.KUNDENADMINISTRATOR, jetzt)
                .stream().map(m -> new Person(m.zeile().benutzerSub(), m.name())).toList();
        return new Kundenbereich(kopf.name(), standorte, kundenadministratoren);
    }
}
