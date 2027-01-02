package com.voltpilot.api.ueberwachung;

import com.fasterxml.jackson.databind.JsonNode;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.repo.PeakShavingRepository;
import com.voltpilot.api.repo.PriceRepository;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.AlarmZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.InstanzZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.EnergiezielService;
import com.voltpilot.api.uems.KennzahlAbgelehnt;
import com.voltpilot.api.uems.KennzahlService;
import com.voltpilot.api.uems.MessstelleRepository;
import com.voltpilot.api.uems.RechteAbleitung.Rolle;
import com.voltpilot.api.uems.VerbesserungAbgelehnt;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.web.dto.EnergiezielDto;
import com.voltpilot.api.web.dto.KennzahlDto;
import com.voltpilot.api.web.dto.PriceRangeSummaryDto;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Der EINE Takt der Überwachung im Kundenbereich des {@link com.voltpilot.api.tenant.TenantContext}
 * (den der {@link UeberwachungsLaeufer} mitbringt, wie {@code AblaufLaeufer} es für die
 * Unterstützung tut): sät die Vorschläge ab Werk (Entscheid 2A), wertet jede aktive Regel aus und
 * schreibt Zustandsübergänge in {@code alarm}/{@code alarm_verlauf} (§6.5).
 *
 * <p>Scheibe 1 kannte nur den Bezug {@code anlage} und die Bedingungsart {@code zustand}; Scheibe 2
 * fügt den Bezug {@code komponente} (Familie {@code geraet.messwert}, §6.3 Nr. 1) und die
 * Bedingungsarten {@code ueber}/{@code unter}/{@code ausserhalb}/{@code keine_daten} additiv hinzu
 * ({@link BedingungsPruefung}). Scheibe 4 fügt die AUSWAHL hinzu (§6.4 "Gilt für": {@code alle}
 * = {@code anlage}/{@code box}, wahlweise auf einen {@code standort} eingeschränkt) - {@link #lauf}
 * löst sie JEDEN Takt frisch in ihre aktuellen Mitglieder auf ({@link #bezuegeAus}), damit ein neu
 * hinzugekommener Bezug sofort mit überwacht ist, und die Bedingungsarten {@code periode}/
 * {@code aenderung} für die periodischen Leserarten {@code menge}/{@code geld} - nie im
 * Minutentakt ({@link #PERIODISCH_MINDESTABSTAND}). <b>Quittierungspflicht (Entscheid 3B): keine.</b>
 * "Gesehen" ist eine freiwillige Aktion, die nur den Verlauf speist (siehe {@link #gesehen}) - sie
 * hält den Zustandsübergang nicht auf: ein Alarm wird erledigt, sobald sein Wert zurückkehrt,
 * unabhängig davon, ob jemand ihn gesehen hat.
 */
@Service
public class UeberwachungsService {

    private static final Logger log = LoggerFactory.getLogger(UeberwachungsService.class);

    public record Lauf(int gesaet, int ausgeloest, int erledigt) {}

    /** Periodische Leser (menge, geld) werden höchstens in diesem Abstand neu gelesen - NIE im
     * Minutentakt (§6.7: "wenn ihr Läufer neue Werte geschrieben hat, sonst einmal täglich"; diese
     * Scheibe wählt einen festen, einfachen Mindestabstand statt die Verdichter-Läufe zu beobachten). */
    static final java.time.Duration PERIODISCH_MINDESTABSTAND = java.time.Duration.ofMinutes(5);

    /** Bündelfenster (§6.4 Nr. 6, §9): Auslöser derselben Regel innerhalb dieser Zeit gehen in EINE
     * Nachricht - ein fester, UTC-ausgerichteter Tumbling-Bucket (keine echte Sliding-Window-Bündelung:
     * zwei Auslöser kurz vor/nach einer Bucket-Grenze bündeln nicht zusammen - bewusste Vereinfachung). */
    static final long BUENDELFENSTER_S = 30;

    /** Wertarten, deren aktiver Alarm abhängige Meldungen DERSELBEN Anlage unterdrückt (§6.4 Nr. 7). */
    private static final List<String> GATENDE_WERTARTEN = List.of("box.erreichbar", "datenquelle.liefert_daten");

    private final UeberwachungRepository repo;
    private final WerteKatalog katalog;
    private final ZustandWerteLeser zustandLeser;
    private final EreignisWerteLeser ereignisLeser;
    private final AnlagenflussWerteLeser anlagenflussLeser;
    private final MessreiheWerteLeser messreiheLeser;
    private final MengeWerteLeser mengeLeser;
    private final GeldWerteLeser geldLeser;
    private final KennzahlWerteLeser kennzahlLeser;
    private final ZaehlungWerteLeser zaehlungLeser;
    private final LadepunktWerteLeser ladepunktLeser;
    /** Steuerlogik Stufe 3 (optional, damit von Hand gebaute Tests unverändert bleiben). */
    private SteuerlogikWerteLeser steuerlogikLeser;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void steuerlogikLeser(SteuerlogikWerteLeser steuerlogikLeser) {
        this.steuerlogikLeser = steuerlogikLeser;
    }

    /** PV-Befunde (VOE-280 Teil pv-befunde); optional wie der Steuerlogik-Leser. */
    private PvBefundWerteLeser pvBefundLeser;
    private StringBefundWerteLeser stringBefundLeser;

    @Autowired(required = false)
    void stringBefundLeser(StringBefundWerteLeser stringBefundLeser) {
        this.stringBefundLeser = stringBefundLeser;
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void pvBefundLeser(PvBefundWerteLeser pvBefundLeser) {
        this.pvBefundLeser = pvBefundLeser;
    }

    /** Biogas-Befunde (VOE-293 Teil bhkw-befunde); optional wie der PV-Befund-Leser. */
    private BiogasBefundWerteLeser biogasBefundLeser;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void biogasBefundLeser(BiogasBefundWerteLeser biogasBefundLeser) {
        this.biogasBefundLeser = biogasBefundLeser;
    }

    /** Direktvermarktung-Zustellung §6 (optional wie der Steuerlogik-Leser). */
    private DirektvermarktungWerteLeser direktvermarktungLeser;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void direktvermarktungLeser(DirektvermarktungWerteLeser direktvermarktungLeser) {
        this.direktvermarktungLeser = direktvermarktungLeser;
    }
    /** Stör- und Zustandswörter der Wechselrichter (geraete-stoerung.md); optional wie der Direktvermarktungs-Leser. */
    private GeraeteMeldetWerteLeser geraeteMeldetLeser;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void geraeteMeldetLeser(GeraeteMeldetWerteLeser geraeteMeldetLeser) {
        this.geraeteMeldetLeser = geraeteMeldetLeser;
    }
    private final ZugriffRepository zugriffe;
    private final PriceRepository preise;
    private final PeakShavingRepository peakShaving;
    private final MessstelleRepository messstellen;
    private final KennzahlService kennzahlen;
    private final EnergiezielService energieziele;
    private BenachrichtigungAusgang ausgang = BenachrichtigungAusgang.STUMM;
    /** Die Adresse des Portals für die Links einer Mail (dieselbe wie im Bestätigungs-Link der Wege). */
    private String basisUrl = "http://localhost:5173";
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON =
            new com.fasterxml.jackson.databind.ObjectMapper();
    /** Alerting Scheibe 6, Entscheid 11B: ohne Spring (reine Tests) bleibt es {@code null} - keine externen
     * Empfänger werden benachrichtigt. */
    private ExterneEmpfaengerService externeEmpfaenger;
    /** UEMS EZ-11: die Wertequelle „Erzeuger“; ohne Spring (reine Tests) {@code null} - ihre Vorlagen ruhen dann. */
    private ErzeugerWerteLeser erzeugerLeser;

    public UeberwachungsService(UeberwachungRepository repo, WerteKatalog katalog,
            ZustandWerteLeser zustandLeser, EreignisWerteLeser ereignisLeser,
            AnlagenflussWerteLeser anlagenflussLeser, MessreiheWerteLeser messreiheLeser,
            MengeWerteLeser mengeLeser, GeldWerteLeser geldLeser,
            KennzahlWerteLeser kennzahlLeser, ZaehlungWerteLeser zaehlungLeser,
            LadepunktWerteLeser ladepunktLeser,
            ZugriffRepository zugriffe, PriceRepository preise, PeakShavingRepository peakShaving,
            MessstelleRepository messstellen, KennzahlService kennzahlen, EnergiezielService energieziele) {
        this.repo = repo;
        this.katalog = katalog;
        this.zustandLeser = zustandLeser;
        this.ereignisLeser = ereignisLeser;
        this.anlagenflussLeser = anlagenflussLeser;
        this.messreiheLeser = messreiheLeser;
        this.mengeLeser = mengeLeser;
        this.geldLeser = geldLeser;
        this.kennzahlLeser = kennzahlLeser;
        this.zaehlungLeser = zaehlungLeser;
        this.ladepunktLeser = ladepunktLeser;
        this.zugriffe = zugriffe;
        this.preise = preise;
        this.peakShaving = peakShaving;
        this.messstellen = messstellen;
        this.kennzahlen = kennzahlen;
        this.energieziele = energieziele;
    }

    /** Die EINE Stelle, die {@code leser.art} auf ihre Implementierung abbildet (§6.3 Nr. 3). */
    private WerteLeser leserFuer(String art) {
        return switch (art) {
            case "zustand" -> zustandLeser;
            case "ereignis" -> ereignisLeser;
            case "anlagenfluss" -> anlagenflussLeser;
            case "messreihe" -> messreiheLeser;
            case "menge" -> mengeLeser;
            case "geld" -> geldLeser;
            case "kennzahl" -> kennzahlLeser;
            case "zaehlung" -> zaehlungLeser;
            case "erzeuger" -> erzeugerLeser;
            case "ladepunkt" -> ladepunktLeser;
            case "steuerlogik" -> steuerlogikLeser;
            case "direktvermarktung" -> direktvermarktungLeser;
            case "geraet_meldet" -> geraeteMeldetLeser;
            case "pv_befund" -> pvBefundLeser;
            case "string_befund" -> stringBefundLeser;
            case "biogas_befund" -> biogasBefundLeser;
            default -> null;
        };
    }

    /** Ob eine Leserart periodisch ist (§6.7: nie im Minutentakt) - entscheidet die Drossel in {@link #werte}.
     * Scheibe 5: {@code kennzahl} (eigene, seltener aktualisierte Läufe) und {@code zaehlung} (Messstellen-Werte,
     * nur monatlich) sind ebenso periodisch. */
    private static boolean periodisch(String leserArt) {
        return "menge".equals(leserArt) || "geld".equals(leserArt) || "kennzahl".equals(leserArt)
                || "zaehlung".equals(leserArt);
    }

    /** Nachgereicht wie {@code VersandRepository}: Scheibe-0-Ausgang, in Tests austauschbar. */
    @Autowired(required = false)
    public void setAusgang(BenachrichtigungAusgang ausgang) {
        this.ausgang = ausgang == null ? BenachrichtigungAusgang.STUMM : ausgang;
    }

    @Autowired(required = false)
    void setBasisUrl(@org.springframework.beans.factory.annotation.Value(
            "${voltpilot.versand.bestaetigung-basis-url:http://localhost:5173}") String basisUrl) {
        this.basisUrl = basisUrl;
    }

    @Autowired(required = false)
    public void setExterneEmpfaenger(ExterneEmpfaengerService externeEmpfaenger) {
        this.externeEmpfaenger = externeEmpfaenger;
    }

    @Autowired(required = false)
    public void setErzeugerLeser(ErzeugerWerteLeser erzeugerLeser) {
        this.erzeugerLeser = erzeugerLeser;
    }

    /**
     * Welche Überwachungen der Kunde gebucht hat (VOE-156, Teil alarme); ohne Spring (reine Tests) {@code null} - dann
     * läuft jede Regel wie vor den Modulen.
     */
    private ModulSperre modulSperre;

    @Autowired(required = false)
    public void setModulSperre(ModulSperre modulSperre) {
        this.modulSperre = modulSperre;
    }

    /** Läuft die Überwachung dieser Herkunft und Wertart für den Kunden dieses Takts? */
    private boolean laeuft(String herkunft, String wertart) {
        return modulSperre == null
                || modulSperre.ueberwachungLaeuft(com.voltpilot.api.tenant.TenantContext.get(), herkunft, wertart);
    }

    /** Die Dinge je Anlage; ohne Spring (reine Tests) {@code null} - dann wertet jede Regel die Anlage als Ganzes aus. */
    private Dinge dinge;
    private Pruefungen pruefungen;
    private com.voltpilot.api.uems.KennzahlRepository orte;

    @Autowired(required = false)
    void setDinge(Dinge dinge) {
        this.dinge = dinge;
    }

    @Autowired(required = false)
    void setPruefungen(Pruefungen pruefungen) {
        this.pruefungen = pruefungen;
    }

    @Autowired(required = false)
    void setOrte(com.voltpilot.api.uems.KennzahlRepository orte) {
        this.orte = orte;
    }

    private boolean verfuegbar(WerteKatalog.Eintrag eintrag) {
        return pruefungen == null || pruefungen.verfuegbar(eintrag);
    }

    private static final String PRUEFUNG_AUS = "Die Prüfung dafür läuft noch nicht.";
    private static final String NICHT_GEBUCHT = "Diese Überwachung ist nicht gebucht.";

    /**
     * Warum diese gespeicherte Regel gerade nicht ausgewertet wird; {@code null}, wenn sie läuft. Anders als beim
     * Angebot eines Ereignisses zählen nur ihre Prüfung und ihr eigenes Modul: eine Regel, die läuft und verschickt,
     * behält ihren Schalter, auch wenn ihre Art nicht mehr angeboten wird oder die fertige Meldung dazu nicht gebucht
     * ist.
     */
    public String ruhtGrund(String herkunft, String wertart) {
        WerteKatalog.Eintrag eintrag = katalog.eintrag(wertart);
        if (eintrag == null) {
            return null;
        }
        if (!verfuegbar(eintrag)) {
            return PRUEFUNG_AUS;
        }
        return laeuft(herkunft, wertart) ? null : NICHT_GEBUCHT;
    }

    /** Warum dieses Ereignis heute nicht angeboten wird; {@code null}, wenn es sich einschalten lässt. */
    String nichtVerfuegbar(WerteKatalog.Eintrag eintrag) {
        if (eintrag.nichtAngeboten() != null) {
            return eintrag.nichtAngeboten();
        }
        if (!verfuegbar(eintrag)) {
            return PRUEFUNG_AUS;
        }
        return laeuft("ab_werk", eintrag.wertart()) ? null : NICHT_GEBUCHT;
    }

    /** Die Grenze, mit der ein Ereignis dieser Anlage beginnt; {@code null}, wenn ihre Daten keine hergeben. */
    Double schwelleVorgabe(UUID anlageId, Fertigmeldungen.Ereignis ereignis) {
        if (Fertigmeldungen.PREIS.equals(ereignis.ding())) {
            String zone = repo.biddingZone(anlageId);
            return zone == null ? null : preisMittelCtKwh(zone, Instant.now());
        }
        if (Fertigmeldungen.NETZ.equals(ereignis.ding())) {
            BigDecimal spitze = peakShaving.laufendePeriodenSpitzeKw(anlageId,
                    LocalDate.now(HistoryRange.ZONE));
            return spitze == null || spitze.signum() <= 0 ? null : spitze.doubleValue() * LASTSPITZE_SCHWELLE_ANTEIL;
        }
        return ereignis.schwelle();
    }

    /** Die Lage der Anlagen; ohne Spring (reine Tests) {@code null} - dann urteilt jede Regel wie bisher. */
    private LageDienst lage;

    @Autowired(required = false)
    public void setLage(LageDienst lage) {
        this.lage = lage;
    }

    /** Felder des Anlagenflusses, die nicht aus der Messwert-Kette kommen (Herzschlag, Börse). */
    private static final Set<String> OHNE_MESSWERTE = Set.of("ladepunkte", "preis");

    /**
     * Ob diese Wertart gerade nicht urteilen kann, weil es an VoltPilot liegt und nicht an der Anlage: die Messwerte
     * sind noch unterwegs, oder niemand hört die Boxen. Was die Box über ihre Geräte selbst meldet
     * ({@code datenquelle.liefert_daten}), gilt auch dann - diese Warnungen bleiben.
     */
    private boolean ruht(WerteKatalog.Eintrag eintrag, UUID anlageId) {
        if (lage == null || anlageId == null) {
            return false;
        }
        String feld = eintrag.leser().feld();
        return switch (eintrag.leser().art()) {
            case "anlagenfluss" -> !OHNE_MESSWERTE.contains(feld) && lage.werteUnterwegs(anlageId);
            case "messreihe" -> lage.werteUnterwegs(anlageId);
            // Die Vorgaben hängen oft weiter zurück als die Leistung, deshalb bis alles nachgeliefert ist.
            case "erzeuger" -> ErzeugerWerteLeser.FELD_DATENLAGE.equals(feld) && lage.liefertNach(anlageId);
            case "zustand" -> ZustandWerteLeser.FELD_BOX_ERREICHBAR.equals(feld) && lage.boxUrteilOffen();
            case "ladepunkt" -> LadepunktWerteLeser.FELD_WALLBOX_MELDET_SICH_NICHT.equals(feld)
                    && lage.boxUrteilOffen();
            default -> false;
        };
    }

    public Lauf lauf(Instant jetzt) {
        if (pruefungen != null) {
            pruefungen.abschaltbare().forEach((pruefung, an) -> repo.pruefungStand(pruefung, an, jetzt));
        }
        Map<String, Instant> pruefungSeit = pruefungen == null ? Map.of() : repo.pruefungenSeit();
        int gesaet = aussaat();
        int ausgeloest = 0;
        int erledigt = 0;
        List<UeberwachungZeile> regeln = repo.aktive();
        Map<String, Set<String>> eigene = dinge == null ? Map.of() : repo.eigeneDinge();
        for (UeberwachungZeile regel : regeln) {
            WerteKatalog.Eintrag eintrag = katalog.eintrag(regel.wertart());
            if (!laeuft(regel.herkunft(), regel.wertart()) || eintrag != null && !verfuegbar(eintrag)) {
                // Ruht: gespeichert und eingeschaltet, aber ohne das gebuchte Modul weder ausgewertet noch gemeldet.
                // Eine offene Meldung schließt sich, sonst bliebe sie in der Glocke stehen, ohne dass jemand sie
                // je wieder aufhebt; nach der Buchung entsteht sie neu, wenn der Wert noch trifft.
                repo.ruhenLassen(regel.id(), jetzt);
                continue;
            }
            WerteLeser leser = eintrag == null ? null : leserFuer(eintrag.leser().art());
            if (leser == null) {
                continue; // unbekannte/entfernte Wertart oder Leserart
            }
            boolean auswahl = regel.bezug().has("alle");
            List<WerteLeser.Bezug> bezuege = bezuegeAus(regel.bezug());
            if (leser == erzeugerLeser && erzeugerLeser.jeEinheit(eintrag)) {
                // EZ-11: je Einheit eine eigene Meldung - wie eine Auswahl gebündelt, damit drei Wechselrichter,
                // die zugleich ausfallen, in EINER Nachricht ankommen.
                bezuege = bezuege.stream().flatMap(b -> erzeugerLeser.einheiten(b.id()).stream()).toList();
                auswahl = true;
            }
            JsonNode anlageBezug = regel.bezug().path("anlage");
            if (dinge != null && anlageBezug.isTextual() && alsUuid(anlageBezug.asText()) != null
                    && leser != erzeugerLeser) {
                UUID anlage = alsUuid(anlageBezug.asText());
                String eigenesDing = regel.bezug().path("ding").asText(null);
                if (eigenesDing != null) {
                    String heute = dinge.teile(eintrag, anlage).stream().filter(t -> t.ist(eigenesDing))
                            .map(Dinge.Teil::ding).findFirst().orElse(eigenesDing);
                    bezuege = mitVerwaisten(regel, eintrag, anlage, List.of(WerteLeser.Bezug.ding(anlage, heute)),
                            jetzt);
                    auswahl = true;
                } else {
                    // Nur die gemeinsame Regel ab Werk tritt hinter die eigene Zeile eines Dings zurück.
                    Set<String> vergeben = !"ab_werk".equals(regel.herkunft()) ? Set.of()
                            : eigene.getOrDefault(UeberwachungRepository.dingSchluessel(regel.wertart(),
                                    anlageBezug.asText(), regel.bedingung().path("art").asText(null)), Set.of());
                    auswahl |= !dinge.teile(eintrag, anlage).isEmpty();
                    bezuege = jeDing(regel, eintrag, leser, anlage, vergeben, regeln, jetzt);
                }
            } else if (dinge != null && auswahl && leser != erzeugerLeser) {
                bezuege = bezuege.stream()
                        .flatMap(b -> jeDing(regel, eintrag, leser, b.id(), Set.of(), regeln, jetzt).stream())
                        .toList();
            }
            for (WerteLeser.Bezug bezug : bezuege) {
                UUID anlageId = anlageFuerBezug(bezug);
                if (anlageId == null && brauchtAnlage(bezug.art())) {
                    continue; // Bezug zeigt auf nichts (mehr) Sichtbares - Instanz bleibt unverändert liegen
                }
                Ergebnis e = werte(regel, eintrag, leser, bezug, anlageId, auswahl, pruefungSeit, jetzt);
                ausgeloest += e.ausgeloest ? 1 : 0;
                erledigt += e.erledigt ? 1 : 0;
            }
        }
        if (gesaet + ausgeloest + erledigt > 0) {
            log.info("Überwachung: {} gesät, {} ausgelöst, {} erledigt", gesaet, ausgeloest, erledigt);
        }
        return new Lauf(gesaet, ausgeloest, erledigt);
    }

    /** Die Bezüge einer Regel an einer Anlage: je Ding, wo die Wertart in Dinge zerfällt. */
    private List<WerteLeser.Bezug> jeDing(UeberwachungZeile regel, WerteKatalog.Eintrag eintrag, WerteLeser leser,
            UUID anlageId, Set<String> vergeben, List<UeberwachungZeile> regeln, Instant jetzt) {
        List<Dinge.Teil> teile = dinge.teile(eintrag, anlageId);
        List<WerteLeser.Bezug> bezuege = List.of(WerteLeser.Bezug.anlage(anlageId));
        if (!teile.isEmpty()) {
            bezuege = teile.stream().filter(t -> vergeben.stream().noneMatch(t::ist))
                    .map(t -> WerteLeser.Bezug.ding(anlageId, t.ding())).toList();
            if (!ruht(eintrag, anlageId)) {
                uebernehmen(regel, eintrag, leser, anlageId, bezuege, regeln, jetzt);
            }
        }
        return mitVerwaisten(regel, eintrag, anlageId, bezuege, jetzt);
    }

    /**
     * Aus dem Stand der ganzen Anlage wird der Stand je Ding. Eine offene Meldung geht an das erste betroffene Ding
     * über; weitere, die schon ausgefallen sind, stehen mit ihrem Beginn nur in der Liste - über sie hat die alte
     * Meldung schon gesprochen. Eine laufende Wartezeit läuft für jedes betroffene Ding weiter.
     */
    private void uebernehmen(UeberwachungZeile regel, WerteKatalog.Eintrag eintrag, WerteLeser leser, UUID anlageId,
            List<WerteLeser.Bezug> teile, List<UeberwachungZeile> regeln, Instant jetzt) {
        String alteKennung = WerteLeser.Bezug.anlage(anlageId).kennung();
        InstanzZeile alt = repo.instanz(regel.id(), alteKennung);
        if (alt.seit() == null && alt.offenerAlarm() == null && alt.gesundAm() == null) {
            return;
        }
        if (alt.gesundAm() != null) {
            teile.forEach(teil -> repo.gesundGesehen(regel.id(), teil.kennung(), alt.gesundAm(), alt.gesundAm()));
        }
        if (!teile.isEmpty() && (alt.offenerAlarm() != null || "ausstehend".equals(alt.zustand()))) {
            Map<WerteLeser.Bezug, WerteLeser.Lesung> betroffen = new java.util.LinkedHashMap<>();
            for (WerteLeser.Bezug teil : teile) {
                WerteLeser.Lesung lesung = leser.lese(eintrag, teil, jetzt);
                if (BedingungsPruefung.pruefen(regel.bedingung(), lesung).ausgeloest()) {
                    betroffen.put(teil, lesung);
                }
            }
            if (alt.offenerAlarm() == null) {
                betroffen.keySet().forEach(teil -> repo.instanzSpeichern(regel.id(), teil.kennung(), "ausstehend",
                        alt.seit(), null, null, null, jetzt));
            } else {
                WerteLeser.Bezug erbe = betroffen.isEmpty() ? teile.get(0) : betroffen.keySet().iterator().next();
                repo.alarmUmhaengen(alt.offenerAlarm(), regel.id(), erbe.kennung());
                repo.instanzSpeichern(regel.id(), erbe.kennung(), alt.zustand(), alt.seit(), null, null,
                        alt.offenerAlarm(), jetzt);
                betroffen.forEach((teil, lesung) -> {
                    if (!teil.equals(erbe)) {
                        UUID alarmId = ausloesen(regel, teil, anlageId, true, jetzt, jetzt, lesung, true);
                        repo.instanzSpeichern(regel.id(), teil.kennung(), "aktiv", jetzt, wertJson(lesung),
                                lesung.messzeit(), alarmId, jetzt);
                    }
                });
            }
        }
        if (teile.isEmpty() && alt.offenerAlarm() != null) {
            anEigeneZeileUebergeben(regel, eintrag, leser, anlageId, alt, regeln, jetzt);
        }
        repo.instanzLoeschen(regel.id(), alteKennung);
    }

    /**
     * Jedes Ding hat schon seine eigene Zeile: die offene Meldung der Anlage geht an die eines betroffenen Dings,
     * sonst schließt sie sich, damit sie nicht für immer offen bleibt.
     */
    private void anEigeneZeileUebergeben(UeberwachungZeile regel, WerteKatalog.Eintrag eintrag, WerteLeser leser,
            UUID anlageId, InstanzZeile alt, List<UeberwachungZeile> regeln, Instant jetzt) {
        for (UeberwachungZeile r : regeln) {
            String ding = r.bezug().path("ding").asText(null);
            if (ding == null || !"ab_werk".equals(r.herkunft()) || !r.wertart().equals(regel.wertart())
                    || !anlageId.toString().equals(r.bezug().path("anlage").asText(null))
                    || !r.bedingung().path("art").equals(regel.bedingung().path("art"))) {
                continue;
            }
            WerteLeser.Bezug bezug = WerteLeser.Bezug.ding(anlageId, ding);
            if (repo.instanz(r.id(), bezug.kennung()).offenerAlarm() == null
                    && BedingungsPruefung.pruefen(r.bedingung(), leser.lese(eintrag, bezug, jetzt)).ausgeloest()) {
                repo.alarmUmhaengen(alt.offenerAlarm(), r.id(), bezug.kennung());
                repo.instanzSpeichern(r.id(), bezug.kennung(), alt.zustand(), alt.seit(), null, null,
                        alt.offenerAlarm(), jetzt);
                return;
            }
        }
        repo.alarmSchliessenSichtVerloren(alt.offenerAlarm(), jetzt);
        repo.alarmVerlauf(alt.offenerAlarm(), "erledigt", "system", "erledigt (jetzt je Gerät gemeldet)", null);
    }

    /**
     * Stände von Dingen, die nicht mehr da sind. Eine Wallbox bleibt in der Auswertung: ob sie entfernt ist oder nur an
     * einer ausgebauten Box hängt, entscheidet ihr Leser. Alles andere schließt sich.
     */
    private List<WerteLeser.Bezug> mitVerwaisten(UeberwachungZeile regel, WerteKatalog.Eintrag eintrag, UUID anlageId,
            List<WerteLeser.Bezug> bezuege, Instant jetzt) {
        String vorsatz = WerteLeser.Bezug.anlage(anlageId).kennung() + ";ding=";
        Set<String> aktuell = bezuege.stream().map(WerteLeser.Bezug::kennung)
                .collect(java.util.stream.Collectors.toSet());
        List<WerteLeser.Bezug> out = new java.util.ArrayList<>(bezuege);
        for (String kennung : repo.instanzKennungen(regel.id())) {
            if (!kennung.startsWith(vorsatz) || aktuell.contains(kennung)) {
                continue;
            }
            String ding = kennung.substring(vorsatz.length());
            InstanzZeile instanz = repo.instanz(regel.id(), kennung);
            if (LadepunktWerteLeser.FELD_WALLBOX_MELDET_SICH_NICHT.equals(eintrag.leser().feld())
                    && instanz.offenerAlarm() != null) {
                out.add(WerteLeser.Bezug.ding(anlageId, ding));
                continue;
            }
            if (instanz.offenerAlarm() != null) {
                repo.alarmSchliessenSichtVerloren(instanz.offenerAlarm(), jetzt);
                repo.alarmVerlauf(instanz.offenerAlarm(), "erledigt", "system", "erledigt (Gerät entfernt)", null);
            }
            repo.instanzLoeschen(regel.id(), kennung);
        }
        return out;
    }

    /**
     * Die Bezüge EINER Regel als {@link WerteLeser.Bezug} (§6.3 Wertverweis-Syntax): {@code anlage}
     * (Scheibe 1), {@code komponente} mit Messkanal (Scheibe 2, Familie {@code geraet.messwert})
     * oder eine AUSWAHL (Scheibe 4, §6.4 "Gilt für": {@code alle = "anlage"} oder {@code "box"},
     * wahlweise auf einen {@code standort} eingeschränkt) - "eine Auswahl ergibt je Bezug eine
     * eigene Instanz mit eigener Meldung", die Mitgliederliste wird JEDEN Lauf frisch gelesen, damit
     * ein neu hinzugekommener Bezug sofort mit überwacht ist.
     */
    private List<WerteLeser.Bezug> bezuegeAus(JsonNode bezug) {
        JsonNode anlage = bezug.path("anlage");
        if (anlage.isTextual()) {
            UUID id = alsUuid(anlage.asText());
            return id == null ? List.of() : List.of(WerteLeser.Bezug.anlage(id));
        }
        JsonNode komponente = bezug.path("komponente");
        if (komponente.isTextual()) {
            UUID id = alsUuid(komponente.asText());
            return id == null ? List.of() : List.of(WerteLeser.Bezug.komponente(id, bezug.path("kanal").asText(null)));
        }
        JsonNode messstelle = bezug.path("messstelle");
        if (messstelle.isTextual()) {
            UUID id = alsUuid(messstelle.asText());
            return id == null ? List.of() : List.of(WerteLeser.Bezug.messstelle(id));
        }
        JsonNode kennzahl = bezug.path("kennzahl");
        if (kennzahl.isTextual()) {
            UUID id = alsUuid(kennzahl.asText());
            return id == null ? List.of() : List.of(WerteLeser.Bezug.kennzahl(id));
        }
        JsonNode energieziel = bezug.path("energieziel");
        if (energieziel.isTextual()) {
            UUID id = alsUuid(energieziel.asText());
            return id == null ? List.of() : List.of(WerteLeser.Bezug.energieziel(id));
        }
        JsonNode alle = bezug.path("alle");
        if (alle.isTextual()) {
            return auswahlAnlagen(bezug, alle.asText()).stream().map(WerteLeser.Bezug::anlage).toList();
        }
        return List.of();
    }

    /** Gilt diese Regel für die Anlage? Für {@link GrenzeErinnerungService}: wer sie bekommt, bekommt Meldungen dazu. */
    boolean betrifftAnlage(UeberwachungZeile regel, UUID anlageId) {
        return bezuegeAus(regel.bezug()).stream().anyMatch(b -> anlageId.equals(anlageFuerBezug(b)));
    }

    private List<UUID> auswahlAnlagen(JsonNode bezug, String alle) {
        JsonNode standort = bezug.path("standort");
        UUID standortId = standort.isTextual() ? alsUuid(standort.asText()) : null;
        return switch (alle) {
            case "anlage" -> standortId != null ? repo.anlagenDesStandorts(standortId) : repo.alleAnlagen();
            case "box" -> standortId != null ? repo.anlagenDesStandortsMitBox(standortId)
                    : repo.anlagenMitAngenommenerBox();
            default -> List.of();
        };
    }

    private static UUID alsUuid(String text) {
        try {
            return UUID.fromString(text);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** Die Anlage, an der ein Bezug tatsächlich hängt - für Standort, Name und die Lesung selbst.
     * Scheibe 5: Messstelle/Kennzahl/Energieziel hängen an keiner Anlage - {@code null} ist hier
     * normal, kein fehlender Bezug (siehe {@link #brauchtAnlage}). */
    private UUID anlageFuerBezug(WerteLeser.Bezug bezug) {
        return switch (bezug.art()) {
            case "anlage" -> bezug.id();
            case "komponente" -> repo.anlageDerKomponente(bezug.id());
            case "einheit" -> erzeugerLeser == null ? null : erzeugerLeser.anlageDerSteuerung(bezug.id());
            default -> null;
        };
    }

    /** Ob ein Bezug OHNE Anlage ein fehlendes Ziel ist (dann überspringt {@link #lauf} ihn) oder normal
     * (Scheibe 5: Messstelle, Kennzahl, Energieziel haben nie eine Anlage). */
    private static boolean brauchtAnlage(String bezugArt) {
        return "anlage".equals(bezugArt) || "komponente".equals(bezugArt) || "einheit".equals(bezugArt);
    }

    // --------------------------------------------------------------------- Aussaat (§7 Nr. 7, Entscheid 2A)

    /** Der Verlauf-Eintrag einer Hinweis-Meldung, die KA-4 B „höchstens einmal am Tag“ still hält; der Zustellstand
     * (Kunden-Alarmierung P4) liest ihn. */
    public static final String VERSAND_HEUTE_SCHON = "heute schon gemeldet - kein Versand";

    /** Der Verlauf-Eintrag eines Ausfalls, der beim Erkennen schon alt war; der Zustellstand liest ihn. */
    public static final String VERSAND_NUR_PORTAL = "nur im Portal: Ausfall beim Erkennen schon über einen Tag alt";

    /** Der Verlauf-Eintrag eines Zustands, der schon bestand, bevor seine Meldung ihn sehen konnte. */
    public static final String VERSAND_BESTAND = "nur im Portal: der Zustand bestand schon vorher";

    /** So lange nach dem Einschalten kann eine Prüfung „in Ordnung“ lesen, weil sie noch gar nicht lief. */
    static final java.time.Duration PRUEFUNG_ANLAUF = java.time.Duration.ofMinutes(5);

    private static final java.time.Duration ALTER_AUSFALL = java.time.Duration.ofDays(1);

    private static final String WERTART_PREIS_JETZT = "anlage.preis.jetzt";

    /** KA-4 B: „Strom gerade günstig“ geht höchstens einmal am Tag je Anlage als Push hinaus. */
    private static final Set<String> HINWEIS_EINMAL_AM_TAG = Set.of(WERTART_PREIS_JETZT);

    /** 5 % über der Schwelle (Hausregel §9: Rückkehr mindestens die Auflösung, hier ein fester Aufschlag). */
    private static final double PREIS_RUECKKEHR_AUFSCHLAG = 1.05;

    /**
     * Sät die Regeln ab Werk, die noch fehlen. Der Takt liest die gesäten Paare EINMAL je Kundenbereich ({@link
     * UeberwachungRepository#abWerkGesaet()}) und sät nur die fehlenden: ohne Anweisungen je Anlage, Wertart und Takt,
     * ohne die 30-Tage-Preisstatistik je Anlage und ohne die Periodenspitze je Anlage (Lasttest vp-lasttest, Befund
     * B3: 25,9 s je Takt bei 128 Kundenbereichen). Eine geänderte oder ausgeschaltete Regel ab Werk bleibt, wie sie
     * ist; eine gelöschte fehlt im Bestand und wird im nächsten Takt neu gesät. Gezählt wird nur, was wirklich gesät
     * wurde.
     */
    private int aussaat() {
        Set<String> gesaet = repo.abWerkGesaet();
        boolean bestand = repo.istBestand();
        int n = 0;
        for (WerteKatalog.Eintrag katalogEintrag : katalog.mitVorschlagAbWerk()) {
            Fertigmeldungen.Ereignis ereignis = bestand ? null : Fertigmeldungen.jeWertart(katalogEintrag.wertart());
            if (ereignis != null && !ereignis.an()) {
                continue;
            }
            WerteKatalog.Eintrag eintrag = ereignis == null ? katalogEintrag : mitVorgabe(katalogEintrag, ereignis);
            if (!laeuft("ab_werk", eintrag.wertart()) || !verfuegbar(eintrag)) {
                continue; // ohne das Modul wird die Meldung nicht gesät; nach der Buchung holt der nächste Takt es nach
            }
            List<UUID> anlagen = switch (eintrag.leser().feld()) {
                case "box_erreichbar" -> repo.anlagenMitAngenommenerBox();
                case "datenquelle_status" -> repo.anlagenMitDatenquelle();
                case "wallbox_meldet_sich_nicht", "ziel_wird_knapp" -> repo.anlagenMitLadepunkt();
                case "motor_stoerung" -> biogasBefundLeser == null ? List.of() : biogasBefundLeser.anlagenMitBhkw();
                case "stoerung" -> "geraet_meldet".equals(eintrag.leser().art())
                        ? (geraeteMeldetLeser == null ? List.of() : geraeteMeldetLeser.anlagenMitGeraetemeldung())
                        : repo.anlagenMitScharferLogik();
                case "hand_folgen" -> repo.anlagenMitGrenzeVonHand();
                case "liefert_nichts", "unter_erwartung" -> pvBefundLeser == null ? List.of() : pvBefundLeser.anlagenMitPvEinheiten();
                case "motor_steht", "motor_steht_ohne_grund", "gasspeicher_voll", "gasspeicher_voll_motor_steht",
                        "gasspeicher_fast_leer", "sammelstoerung", "ueberdruck", "unterdruck", "fackel",
                        "gasqualitaet" ->
                        biogasBefundLeser == null ? List.of() : biogasBefundLeser.anlagenMitBhkw();
                case "behaelter_zu_warm", "behaelter_zu_kalt", "behaelter_fast_voll", "antrieb_gestoert",
                        "antrieb_steht_lang" ->
                        biogasBefundLeser == null ? List.of() : biogasBefundLeser.anlagenMitBehaeltern(eintrag.leser().feld());
                case "string_auffaellig", "string_hinweis" -> stringBefundLeser == null ? List.of() : stringBefundLeser.anlagen();
                case "verbindung", "partner_abfrage", "einspeisegrenze", "zugang_frist_30", "zugang_frist_7" ->
                        repo.anlagenMitDirektvermarktung();
                default -> List.of();
            };
            for (UUID anlageId : anlagen) {
                if (gesaet.contains(UeberwachungRepository.abWerkSchluessel(eintrag.wertart(), anlageId))) {
                    continue;
                }
                boolean biogas = "biogas_befund".equals(eintrag.leser().art());
                repo.seedAbWerk(anlageId, repo.standortHeute(anlageId), eintrag,
                        biogas && biogasBefundLeser != null ? biogasBefundLeser.probewoche(anlageId, Instant.now()) : null);
                n++;
            }
        }
        n += aussaatPreisHinweis(gesaet, bestand);
        n += aussaatLastspitzeDrohtGewerbe(gesaet, bestand);
        if (!bestand) {
            n += aussaatMessstellenUndZiele(gesaet);
        }
        return n;
    }

    private static WerteKatalog.Eintrag mitVorgabe(WerteKatalog.Eintrag e, Fertigmeldungen.Ereignis vorgabe) {
        WerteKatalog.Vorschlag v = e.vorschlag();
        return new WerteKatalog.Eintrag(e.wertart(), e.name(), e.satzname(), e.bezug(), e.form(), e.leser(), e.recht(),
                e.zustaende(), e.bedingungen(), new WerteKatalog.Vorschlag(vorgabe.wartezeitSekunden(), v.erholenS(),
                        vorgabe.wichtigkeit(), v.ziel()),
                e.vorlage(), e.nichtAngeboten());
    }

    /** Die Vorgaben für Zähler und Energieziele; Bestandskunden legen diese Meldungen selbst an. */
    private int aussaatMessstellenUndZiele(Set<String> gesaet) {
        int n = 0;
        for (Fertigmeldungen.Ereignis e : Fertigmeldungen.ALLE) {
            boolean messstelle = Fertigmeldungen.MESSSTELLE.equals(e.ding());
            if (!e.an() || !messstelle && !Fertigmeldungen.ENERGIEZIEL.equals(e.ding())
                    || !laeuft("ab_werk", e.wertart())) {
                continue;
            }
            WerteKatalog.Eintrag eintrag = katalog.eintrag(e.wertart());
            for (UUID id : messstelle ? repo.alleMessstellen() : repo.alleEnergieziele()) {
                if (gesaet.contains(UeberwachungRepository.abWerkSchluessel(e.wertart(), id))) {
                    continue;
                }
                UUID standort = messstelle
                        ? orte == null ? null : orte.standortVonMessstelle(id, LocalDate.now(HistoryRange.ZONE))
                                .orElse(null)
                        : standortDesEnergieziels(id);
                // Eine Regel behält den Standort, mit dem sie entsteht: ein gemessener Zähler ohne Ort ist noch ein
                // Entwurf und wird erst mit ihm gesät. Berechnete und am Unternehmen sitzende Zähler haben keinen
                // Standort und bekommen ihre Meldungen unternehmensweit.
                if (messstelle && standort == null && repo.wartetAufOrt(id)) {
                    continue;
                }
                if (repo.seedEreignis(standort, eintrag.name(), e.wertart(),
                        "{\"" + (messstelle ? "messstelle" : "energieziel") + "\":\"" + id + "\"}",
                        Fertigmeldungen.bedingung(e, eintrag, null), e.wichtigkeit(),
                        UeberwachungRepository.EMPFAENGER_AB_WERK, true) != null) {
                    n++;
                }
            }
        }
        return n;
    }

    private UUID standortDesEnergieziels(UUID id) {
        try {
            return energieziele.eines(id).standortId();
        } catch (VerbesserungAbgelehnt e) {
            return null;
        }
    }

    /**
     * Wie lange ein 30-Tage-Mittel des Börsenpreises je Gebotszone wiederverwendet wird. Der Preis-Hinweis braucht ihn
     * nur als Schwelle beim Säen; das Mittel über 30 Tage bewegt sich in 15 Minuten nicht merklich. Die Preisreihe hat
     * keine Mandantentrennung (eine Reihe je Zone für alle), der Zwischenspeicher gilt also über alle Kundenbereiche
     * hinweg - vorher rechnete jeder Takt die Statistik je Anlage neu (Lasttest: 604 gleiche Abfragen in 40 s).
     */
    static final Duration PREIS_MITTEL_GUELTIG = Duration.ofMinutes(15);

    private record PreisMittel(Instant gelesen, Double ctKwh) {}

    private final ConcurrentHashMap<String, PreisMittel> preisMittelJeZone = new ConcurrentHashMap<>();

    /** Das 30-Tage-Mittel einer Zone in ct/kWh, oder {@code null} ohne Preise (zu junge Reihe, fremde Zone). */
    private Double preisMittelCtKwh(String zone, Instant jetzt) {
        PreisMittel m = preisMittelJeZone.get(zone);
        if (m != null && jetzt.isBefore(m.gelesen().plus(PREIS_MITTEL_GUELTIG))) {
            return m.ctKwh();
        }
        PriceRangeSummaryDto stat = preise.summarize(zone, jetzt.minus(Duration.ofDays(30)), jetzt);
        Double ctKwh = stat.count() == 0 || stat.avgEurMwh() == null
                ? null
                : stat.avgEurMwh().doubleValue() / 10.0; // ct/kWh, dieselbe Umrechnung wie der Leser
        preisMittelJeZone.put(zone, new PreisMittel(jetzt, ctKwh));
        return ctKwh;
    }

    private static final String WERTART_LASTSPITZE_LAUFEND = "anlage.netz.lastspitze_laufend";

    /** Die Schwelle ist 95 % der Grenze (§6.10 Punkt 3); die Rückkehrschwelle ist dieselbe
     * §9-Vorgabe (5 % unter der Schwelle) wie jede andere freie Schwelle - KEIN Sonderfall. */
    private static final double LASTSPITZE_SCHWELLE_ANTEIL = 0.95;
    private static final double LASTSPITZE_RUECKKEHR_ANTEIL = 0.95;

    /**
     * "Lastspitze droht" ab Werk EINGESCHALTET (Entscheid 2A, §6.10 Punkt 3; Bestand dringend, neue
     * Kunden nach ihrer Vorgabe), nur wo ein Leistungspreis gilt
     * ({@code site.leistungspreis_eur_kw IS NOT NULL}). "Die Grenze" ist die bisher höchste
     * gemessene Spitze der laufenden Abrechnungsperiode ({@link PeakShavingRepository}) - das
     * Datenmodell kennt keine separate "vereinbarte Leistung" (§6.10 Punkt 3 nennt beides als
     * Alternativen); ohne eine einzige gemessene Spitze gibt es noch keine Schwelle (§6.1 Nr. 9
     * "Vorgaben, die meistens passen" - keine erfundene Zahl ohne eigene Daten).
     */
    private int aussaatLastspitzeDrohtGewerbe(Set<String> gesaet, boolean bestand) {
        WerteKatalog.Eintrag eintrag = katalog.eintrag(WERTART_LASTSPITZE_LAUFEND);
        if (eintrag == null || !laeuft("ab_werk", eintrag.wertart()) || !bestand && repo.nurMessen()) {
            return 0;
        }
        Instant jetzt = Instant.now();
        LocalDate heute = jetzt.atZone(HistoryRange.ZONE).toLocalDate();
        int n = 0;
        for (UUID anlageId : repo.anlagenMitLeistungspreis()) {
            if (gesaet.contains(UeberwachungRepository.abWerkSchluessel(eintrag.wertart(), anlageId))) {
                continue;
            }
            BigDecimal grenze = peakShaving.laufendePeriodenSpitzeKw(anlageId, heute);
            if (grenze == null || grenze.doubleValue() <= 0) {
                continue;
            }
            double schwelle = grenze.doubleValue() * LASTSPITZE_SCHWELLE_ANTEIL;
            double rueckkehr = schwelle * LASTSPITZE_RUECKKEHR_ANTEIL;
            Fertigmeldungen.Ereignis vorgabe = Fertigmeldungen.jeWertart(WERTART_LASTSPITZE_LAUFEND);
            repo.seedAbWerkLastspitze(anlageId, repo.standortHeute(anlageId), eintrag, schwelle, rueckkehr,
                    bestand ? "dringend" : vorgabe.wichtigkeit(), bestand ? 60 : vorgabe.wartezeitSekunden());
            n++;
        }
        return n;
    }

    /**
     * Preis-Hinweis ab Werk EINGESCHALTET (Entscheid 15C, §6.10 Punkt 4): im Bestand für Privatkunden, bei neuen
     * Kunden für alle, die nicht nur messen; die Schwelle ist der eigene Durchschnittspreis der letzten
     * 30 Tage (§6.1 Nr. 9 "Vorgaben, die meistens passen") - kein Preis-Hinweis ohne eigene
     * Preisreihe (unbekannte/keine Gebotszone, zu junge Anlage).
     */
    private int aussaatPreisHinweis(Set<String> gesaet, boolean bestand) {
        WerteKatalog.Eintrag eintrag = katalog.eintrag(WERTART_PREIS_JETZT);
        if (eintrag == null || !laeuft("ab_werk", eintrag.wertart()) || (bestand ? !repo.istEndkunde() : repo.nurMessen())) {
            return 0;
        }
        int n = 0;
        for (UUID anlageId : repo.alleAnlagen()) {
            if (gesaet.contains(UeberwachungRepository.abWerkSchluessel(eintrag.wertart(), anlageId))) {
                continue;
            }
            String zone = repo.biddingZone(anlageId);
            if (zone == null) {
                continue;
            }
            Double schwelleOderNull = preisMittelCtKwh(zone, Instant.now());
            if (schwelleOderNull == null) {
                continue;
            }
            double schwelle = schwelleOderNull;
            if (bestand) {
                repo.seedAbWerkPreis(anlageId, repo.standortHeute(anlageId), eintrag, schwelle,
                        schwelle * PREIS_RUECKKEHR_AUFSCHLAG);
            } else {
                Fertigmeldungen.Ereignis vorgabe = Fertigmeldungen.jeWertart(WERTART_PREIS_JETZT);
                repo.seedEreignis(repo.standortHeute(anlageId), eintrag.name(), eintrag.wertart(),
                        "{\"anlage\":\"" + anlageId + "\"}", Fertigmeldungen.bedingung(vorgabe, eintrag, schwelle),
                        vorgabe.wichtigkeit(), UeberwachungRepository.EMPFAENGER_AB_WERK, true);
            }
            n++;
        }
        return n;
    }

    // --------------------------------------------------------------------- Auswertung (§6.5)

    private record Ergebnis(boolean ausgeloest, boolean erledigt) {
        static final Ergebnis NICHTS = new Ergebnis(false, false);
    }

    /**
     * Wertet eine Regel an ihrem Bezug aus. {@link BedingungsPruefung#pruefen} liefert zwei
     * Stufen (§6.4 Nr. 2-4, §9): {@code ausgeloest} - die STRENGE Schwelle - entscheidet
     * {@code normal → ausstehend} und ob die Dauer weiterläuft; {@code nochAktiv} - die LOCKERE
     * Rückkehrschwelle (Hysterese) - entscheidet, ob eine schon ausgelöste Regel {@code aktiv}
     * bleibt bzw. während der Erholdauer zurückfällt. Ohne eigene Rückkehrschwelle (Bedingungsart
     * {@code zustand}, {@code keine_daten}) sind beide Stufen identisch - unverändertes Verhalten
     * gegenüber Scheibe 1.
     */
    private Ergebnis werte(UeberwachungZeile regel, WerteKatalog.Eintrag eintrag, WerteLeser leser,
            WerteLeser.Bezug bezug, UUID anlageId, boolean auswahl, Map<String, Instant> pruefungSeit, Instant jetzt) {
        InstanzZeile instanz = repo.instanz(regel.id(), bezug.kennung());
        String leserArt = eintrag.leser().art();
        if (periodisch(leserArt) && instanz.ausgewertetAm() != null
                && jetzt.isBefore(instanz.ausgewertetAm().plus(PERIODISCH_MINDESTABSTAND))) {
            return Ergebnis.NICHTS; // §6.7: menge/geld NIE im Minutentakt lesen
        }
        JsonNode bedingung = regel.bedingung();
        String bedingungsart = bedingung.path("art").asText("");
        WerteLeser.Lesung lesung;
        BedingungsPruefung.Erfuellung erfuellung;
        if (ruht(eintrag, anlageId)) {
            // Nichts Neues auslösen und nichts Offenes aufheben, bis wieder ein Wert von jetzt da ist.
            lesung = WerteLeser.Lesung.unbekannt();
            erfuellung = new BedingungsPruefung.Erfuellung(false, true);
        } else if ("aenderung".equals(bedingungsart)) {
            String periode = bedingung.path("periode").asText("tag");
            lesung = leser.lesePeriode(eintrag, bezug, periode, false, jetzt);
            WerteLeser.Lesung vorperiode = leser.leseVorperiode(eintrag, bezug, periode, jetzt);
            erfuellung = BedingungsPruefung.aenderung(bedingung, lesung, vorperiode);
        } else if ("periode".equals(bedingungsart)) {
            String periode = bedingung.path("periode").asText("tag");
            boolean nurEndgueltig = bedingung.path("endgueltig").asBoolean(false);
            lesung = leser.lesePeriode(eintrag, bezug, periode, nurEndgueltig, jetzt);
            erfuellung = BedingungsPruefung.pruefen(bedingung, lesung);
        } else if (leser == erzeugerLeser) {
            lesung = erzeugerLeser.lese(eintrag, bezug, bedingung, jetzt);
            erfuellung = BedingungsPruefung.pruefen(bedingung, lesung);
            if (!lesung.bekannt()) {
                // EZ-11: veraltete Werte der Steuerung sagen nicht, dass die Anlage wieder bereit ist oder folgt -
                // ein ausgelöster Erzeuger-Alarm HÄLT, bis ein aktueller Wert zurückkommt (das Veralten selbst
                // meldet die Vorlage „Daten veraltet“); auslösen kann Unbekannt weiterhin nie.
                erfuellung = new BedingungsPruefung.Erfuellung(false, true);
            }
        } else {
            lesung = leser.lese(eintrag, bezug, jetzt);
            erfuellung = BedingungsPruefung.pruefen(bedingung, lesung);
            if (((leser == direktvermarktungLeser && direktvermarktungLeser != null)
                    || (leser == geraeteMeldetLeser && geraeteMeldetLeser != null)
                    || (leser == pvBefundLeser && pvBefundLeser != null)
                    || (leser == stringBefundLeser && stringBefundLeser != null)
                    || (leser == biogasBefundLeser && biogasBefundLeser != null)) && !lesung.bekannt()) {
                // "Unbekannt hält" (Konzept §5.7): eine stumme Box sagt nicht, dass der Partner wieder
                // liest, die Anlage wieder folgt oder der Wechselrichter wieder liefert - ein ausgelöster Alarm
                // HÄLT wie beim Erzeuger-Leser; auslösen kann Unbekannt weiterhin nie.
                erfuellung = new BedingungsPruefung.Erfuellung(false, true);
            }
        }
        Instant eingeschaltet = pruefungSeit.get(leserArt);
        boolean sichtVerloren = false;
        if (leser == ladepunktLeser && instanz.offenerAlarm() != null && !erfuellung.nochAktiv()
                && LadepunktWerteLeser.FELD_WALLBOX_MELDET_SICH_NICHT.equals(eintrag.leser().feld())) {
            // Weder „unbekannt“ noch eine andere, erreichbare Wallbox sagt, dass die ausgefallene wieder da ist.
            LadepunktWerteLeser.Rueckkehr rueckkehr = rueckkehr(instanz.offenerAlarm(), anlageId);
            if (rueckkehr == LadepunktWerteLeser.Rueckkehr.OFFEN) {
                erfuellung = new BedingungsPruefung.Erfuellung(false, true);
            }
            sichtVerloren = rueckkehr == LadepunktWerteLeser.Rueckkehr.ENTFERNT;
        }
        long dauerS = bedingung.path("dauer_s").asLong(0);
        long erholenS = bedingung.path("erholen_s").asLong(300);

        String letzterWertJson = wertJson(lesung);

        switch (instanz.zustand()) {
            case "normal" -> {
                if (eingeschaltet != null && !erfuellung.ausgeloest() && lesung.bekannt()
                        && !jetzt.isBefore(eingeschaltet.plus(PRUEFUNG_ANLAUF))
                        && !gesundSeit(instanz, eingeschaltet)) {
                    repo.gesundGesehen(regel.id(), bezug.kennung(), eingeschaltet.plus(PRUEFUNG_ANLAUF), jetzt);
                }
                if (erfuellung.ausgeloest()) {
                    repo.instanzSpeichern(regel.id(), bezug.kennung(), "ausstehend", jetzt, letzterWertJson,
                            lesung.messzeit(), null, jetzt);
                } else if (periodisch(leserArt)) {
                    // Drossel-Zeitstempel fortschreiben (§6.7): sonst bliebe ausgewertet_am stehen und
                    // die Drossel am Anfang dieser Methode würde nach dem ERSTEN Mindestabstand
                    // wirkungslos (immer "längst überfällig").
                    repo.instanzSpeichern(regel.id(), bezug.kennung(), "normal", null, letzterWertJson,
                            lesung.messzeit(), null, jetzt);
                }
                return Ergebnis.NICHTS;
            }
            case "ausstehend" -> {
                if (!erfuellung.ausgeloest()) {
                    repo.instanzSpeichern(regel.id(), bezug.kennung(), "normal", null, letzterWertJson,
                            lesung.messzeit(), null, jetzt);
                    return Ergebnis.NICHTS;
                }
                if (jetzt.getEpochSecond() - instanz.seit().getEpochSecond() >= dauerS) {
                    if (eingeschaltet != null && leser == geraeteMeldetLeser && geraeteMeldetLeser != null) {
                        lesung = lesung.seit(geraeteMeldetLeser.beginn(eintrag, bezug, jetzt));
                    }
                    UUID alarmId = ausloesen(regel, bezug, anlageId, auswahl, instanz.seit(), jetzt, lesung,
                            bestandSchon(bezug, anlageId, instanz, eingeschaltet, lesung));
                    repo.instanzSpeichern(regel.id(), bezug.kennung(), "aktiv", jetzt, letzterWertJson,
                            lesung.messzeit(), alarmId, jetzt);
                    return new Ergebnis(true, false);
                }
                return Ergebnis.NICHTS; // Dauer läuft noch
            }
            case "aktiv" -> {
                if (erfuellung.nochAktiv()) {
                    return Ergebnis.NICHTS; // unverändert aktiv (noch über der Rückkehrschwelle)
                }
                repo.instanzSpeichern(regel.id(), bezug.kennung(), "erholend", jetzt, letzterWertJson,
                        lesung.messzeit(), instanz.offenerAlarm(), jetzt);
                return Ergebnis.NICHTS;
            }
            case "erholend" -> {
                if (erfuellung.nochAktiv()) {
                    // Rückfall in der Erholdauer: dieselbe Meldung, keine neue Nachricht (§6.4 Nr. 4).
                    repo.instanzSpeichern(regel.id(), bezug.kennung(), "aktiv", instanz.seit(), letzterWertJson,
                            lesung.messzeit(), instanz.offenerAlarm(), jetzt);
                    return Ergebnis.NICHTS;
                }
                if (jetzt.getEpochSecond() - instanz.seit().getEpochSecond() >= erholenS) {
                    if (sichtVerloren) {
                        repo.alarmSchliessenSichtVerloren(instanz.offenerAlarm(), jetzt);
                        repo.alarmVerlauf(instanz.offenerAlarm(), "erledigt", "system", "erledigt (Wallbox entfernt)",
                                null);
                    } else {
                        wiederNormal(regel, instanz.offenerAlarm(), bezug, anlageId, auswahl, jetzt, lesung);
                    }
                    repo.instanzSpeichern(regel.id(), bezug.kennung(), "normal", null, letzterWertJson,
                            lesung.messzeit(), null, jetzt);
                    return new Ergebnis(false, true);
                }
                return Ergebnis.NICHTS; // Erholdauer läuft noch
            }
            default -> {
                return Ergebnis.NICHTS;
            }
        }
    }

    private LadepunktWerteLeser.Rueckkehr rueckkehr(UUID alarmId, UUID anlageId) {
        UeberwachungRepository.TextAngaben angaben = repo.textAngaben(List.of(alarmId)).get(alarmId);
        JsonNode wert = angaben == null ? null : angaben.wert();
        List<String> kennungen = new java.util.ArrayList<>();
        if (wert != null) {
            wert.path("wallboxen").forEach(k -> kennungen.add(k.asText()));
        }
        return ladepunktLeser.rueckkehr(anlageId, kennungen,
                repo.alarm(alarmId).map(AlarmZeile::ausgeloestAm).orElseThrow());
    }

    /** {@code {"zustand":"..."}} (Scheibe 1) oder {@code {"wert":<Zahl>,"einheit":"..."}} (Scheibe 2). */
    private static String wertJson(WerteLeser.Lesung lesung) {
        if (!lesung.bekannt()) {
            return null;
        }
        if (lesung.zustandswort() != null) {
            return "{\"zustand\":\"" + lesung.zustandswort() + "\"}";
        }
        String einheit = lesung.einheit() == null ? "null" : "\"" + lesung.einheit() + "\"";
        return "{\"wert\":" + lesung.zahlenwert() + ",\"einheit\":" + einheit + "}";
    }

    // --------------------------------------------------------------------- Ausgelöst / wieder normal (§6.8)

    /**
     * Bestand dieser Zustand schon, als seine Prüfung eingeschaltet wurde? Ja, wenn er vorher begann, oder wenn es sein
     * Ding damals schon gab und es seither nie in Ordnung war: ein Befund nennt oft nur, seit wann die Prüfung ihn
     * belegen kann. Ein später hinzugekommenes Gerät ist von Anfang an eine neue Störung.
     */
    private boolean bestandSchon(WerteLeser.Bezug bezug, UUID anlageId, InstanzZeile instanz, Instant eingeschaltet,
            WerteLeser.Lesung lesung) {
        if (eingeschaltet == null) {
            return false;
        }
        Instant beginn = beginnDesZustands(lesung);
        if (beginn != null && beginn.isBefore(eingeschaltet)) {
            return true;
        }
        if (gesundSeit(instanz, eingeschaltet)) {
            return false;
        }
        Instant angelegt = repo.angelegtAm(bezug, anlageId);
        return angelegt == null || !angelegt.isAfter(eingeschaltet);
    }

    private static boolean gesundSeit(InstanzZeile instanz, Instant eingeschaltet) {
        return instanz.gesundAm() != null && !instanz.gesundAm().isBefore(eingeschaltet.plus(PRUEFUNG_ANLAUF));
    }

    private static Instant beginnDesZustands(WerteLeser.Lesung lesung) {
        if (lesung.begonnen() != null) {
            return lesung.begonnen();
        }
        return lesung.ausfall() != null ? lesung.ausfall().seit() : null;
    }

    /**
     * Die offene Meldung, unter der eine neue an diesem Bezug steht: die einer ungeteilten Regel oder einer Box gilt
     * der ganzen Anlage, die einer Datenquelle nur dem Ding, das über sie gelesen wird.
     */
    private UUID gatenderAlarm(UUID anlageId, WerteLeser.Bezug bezug) {
        String anlage = WerteLeser.Bezug.anlage(anlageId).kennung();
        String eigenes = "komponente".equals(bezug.art())
                ? Dinge.schluessel(Fertigmeldungen.WECHSELRICHTER, bezug.id()) : bezug.ding();
        List<Dinge.Teil> quellen = null;
        for (UeberwachungRepository.OffenerAlarm a : repo.offeneAlarmeAufAnlage(anlageId, GATENDE_WERTARTEN)) {
            if (a.bezugKennung().equals(anlage)) {
                return a.id();
            }
            String ding = a.bezugKennung().substring(a.bezugKennung().indexOf(";ding=") + ";ding=".length());
            if (Fertigmeldungen.BOX.equals(Dinge.art(ding))) {
                return a.id();
            }
            if (eigenes != null && dinge != null) {
                quellen = quellen == null ? dinge.quellen(anlageId) : quellen;
                if (quellen.stream().anyMatch(q -> q.ist(ding) && q.ist(eigenes))) {
                    return a.id();
                }
            }
        }
        return null;
    }

    /**
     * @param bekannt der Zustand ist nicht neu: er steht mit seinem Beginn in der Liste und geht nicht hinaus
     */
    private UUID ausloesen(UeberwachungZeile regel, WerteLeser.Bezug bezug, UUID anlageId, boolean auswahl,
            Instant erkanntAm, Instant jetzt, WerteLeser.Lesung lesung, boolean bekannt) {
        String wertJson = wertJson(lesung);
        boolean probelauf = regel.imProbelauf(jetzt);
        // Abhängige Meldungen schweigen (§6.4 Nr. 7): meldet sich die Box/Datenquelle dieser Anlage
        // nicht, geht diese Meldung nicht einzeln hinaus, sondern steht unter deren Alarm - außer sie
        // IST selbst die gatende Meldung (keine Selbst-Unterdrückung). Ohne Anlage (Scheibe 5: Messstelle,
        // Kennzahl, Energieziel) gibt es diese Abhängigkeit nicht.
        UUID unterdrueckDurch = anlageId == null || GATENDE_WERTARTEN.contains(regel.wertart()) ? null
                : gatenderAlarm(anlageId, bezug);
        // Der jüngste Ausfall entscheidet: eine längst tote Wallbox darf den frischen Ausfall nicht stumm schalten.
        boolean nurPortal = lesung.ausfall() != null
                && lesung.ausfall().juengster().plus(ALTER_AUSFALL).isBefore(erkanntAm);
        com.fasterxml.jackson.databind.node.ObjectNode beimAusloesen = alarmWert(lesung);
        Instant beginnBekannt = bekannt ? beginnDesZustands(lesung) : null;
        if (bekannt && beimAusloesen == null) {
            beimAusloesen = JSON.createObjectNode();
        }
        if (nurPortal || bekannt) {
            beimAusloesen.put("nur_portal", true);
        }
        if (beginnBekannt != null) {
            beimAusloesen.put("seit", beginnBekannt.toString());
        }
        UUID alarmId = repo.alarmErzeugen(regel, bezug.kennung(), regel.standortId() != null
                ? regel.standortId() : repo.standortHeute(anlageId), beginnBekannt != null ? beginnBekannt : jetzt,
                beimAusloesen == null ? null : beimAusloesen.toString(), probelauf, unterdrueckDurch);
        // Kunden-Alarmierung P1: EIN Text für Mail, Push und Portal (MeldungsText, Vorlagen im Katalog).
        MeldungsText.Eingabe eingabe = new MeldungsText.Eingabe(regel.wertart(), regel.herkunft(), regel.name(),
                regel.schwere(), bezug.art(), ortName(bezug, anlageId), regel.bedingung(), textWert(lesung),
                lesung.ausfall() != null ? lesung.ausfall().seit() : MeldungsText.beginn(jetzt, regel.bedingung()),
                null);
        MeldungsText.Nachricht nachricht = katalog.meldungsText().ausgeloest(eingabe, jetzt);
        repo.alarmVerlauf(alarmId, "ausgeloest", null, nachricht.titel()
                + (probelauf ? " (Probelauf - hätte gemeldet)" : ""), wertJson);
        if (unterdrueckDurch != null) {
            String kennzeichenEltern = repo.alarm(unterdrueckDurch).map(AlarmZeile::kennzeichen).orElse("?");
            repo.alarmVerlauf(alarmId, "versand", null,
                    "unterdrückt (abhängig von " + kennzeichenEltern + ")", null);
            return alarmId;
        }
        // Probelauf (§6.4, §6.8 Entwurf 1): ausgewertet und im Verlauf nachweisbar, aber OHNE
        // Versand - "was sie gemeldet hätte", nicht was sie wirklich gemeldet hat.
        if (probelauf) {
            repo.alarmVerlauf(alarmId, "versand", null, "Probelauf - kein Versand", null);
            return alarmId;
        }
        if (bekannt) {
            repo.alarmVerlauf(alarmId, "versand", null, VERSAND_BESTAND, null);
            return alarmId;
        }
        if (nurPortal) {
            repo.alarmVerlauf(alarmId, "versand", null, VERSAND_NUR_PORTAL, null);
            return alarmId;
        }
        boolean hinweis = "hinweis".equals(regel.schwere());
        // Kunden-Alarmierung P2 (KA-4 B): ein Hinweis ist leise - er zählt nicht in der Glocke und geht nur als Push
        // an Geräte, an denen die Person „ab Hinweis“ eingeschaltet hat. „Strom gerade günstig“ höchstens einmal am
        // Tag je Anlage: eine zweite Auslösung desselben Tages steht in der Liste, geht aber nicht hinaus.
        if (hinweis && HINWEIS_EINMAL_AM_TAG.contains(regel.wertart())
                && repo.heuteSchonAusgeloest(regel.id(), bezug.kennung(), alarmId,
                        tagesBeginn(jetzt, repo.alarm(alarmId).map(AlarmZeile::standortId).orElse(null)))) {
            repo.alarmVerlauf(alarmId, "versand", null, VERSAND_HEUTE_SCHON, null);
            return alarmId;
        }
        String kennzeichen = repo.alarm(alarmId).map(AlarmZeile::kennzeichen).orElse("?");
        versenden(regel, alarmId, "ausgeloest", nachricht, kennzeichen, auswahl, jetzt);
        repo.alarmVerlauf(alarmId, "versand", null, hinweis ? "Versand eingereiht (nur Push)" : "Versand eingereiht",
                null);
        return alarmId;
    }

    private void wiederNormal(UeberwachungZeile regel, UUID alarmId, WerteLeser.Bezug bezug, UUID anlageId,
            boolean auswahl, Instant jetzt, WerteLeser.Lesung lesung) {
        if (alarmId == null) {
            return;
        }
        // 3B: keine Quittierungspflicht - jeder Alarm wird erledigt, sobald sein Wert zurückkehrt.
        repo.alarmWiederNormal(alarmId, jetzt, true);
        repo.alarmVerlauf(alarmId, "wieder_normal", null, "wieder normal", null);
        repo.alarmVerlauf(alarmId, "erledigt", null, "erledigt (Wert zurück)", null);
        // Derselbe Alarm, dieselbe Probelauf-/Unterdrückungs-Marke wie beim Auslösen (§6.4, §6.8
        // Entwurf 1) - nicht regel.imProbelauf(jetzt) neu befragen: die Regel könnte in der
        // Zwischenzeit scharf geschaltet worden sein, ihr erster Alarm bleibt trotzdem ohne Versand.
        Optional<AlarmZeile> zeile = repo.alarm(alarmId);
        boolean probelauf = zeile.map(AlarmZeile::probelauf).orElse(false);
        boolean unterdrueckt = zeile.map(AlarmZeile::unterdrueckDurch).isPresent();
        UeberwachungRepository.TextAngaben angaben = repo.textAngaben(List.of(alarmId)).get(alarmId);
        boolean nurPortal = angaben != null && angaben.wert() != null && angaben.wert().path("nur_portal").asBoolean();
        if (!probelauf && !unterdrueckt && !nurPortal && !"hinweis".equals(regel.schwere()) && zeile.isPresent()) {
            AlarmZeile alarm = zeile.get();
            MeldungsText.Eingabe eingabe = new MeldungsText.Eingabe(regel.wertart(), regel.herkunft(), regel.name(),
                    regel.schwere(), bezug.art(), ortName(bezug, anlageId), regel.bedingung(),
                    textWert(angaben),
                    beginn(angaben, alarm.ausgeloestAm(), regel.bedingung()),
                    MeldungsText.ende(jetzt, regel.bedingung()));
            MeldungsText.Nachricht nachricht = katalog.meldungsText().entwarnung(eingabe, jetzt);
            versenden(regel, alarmId, "wieder_normal", nachricht, alarm.kennzeichen(), auswahl, jetzt);
        }
    }

    // --------------------------------------------------------------------- Text einer Meldung (P1)

    /**
     * Der Name, mit dem eine Meldung ihren Ort nennt (Kunden-Alarmierung P1): die Anlage (auch für Komponente und
     * Einheit), sonst Messstelle, Kennzahl oder Energieziel - {@code null}, wenn keiner da ist (der Text sagt dann
     * „Ihre Anlage“), nie eine Kennung.
     */
    private String ortName(WerteLeser.Bezug bezug, UUID anlageId) {
        return switch (bezug.art()) {
            case "messstelle" -> messstellen.finde(bezug.id()).map(MessstelleRepository.Messstelle::name).orElse(null);
            case "kennzahl" -> kennzahlName(bezug.id());
            case "energieziel" -> energiezielName(bezug.id());
            default -> anlageId == null ? null : repo.anlageName(anlageId);
        };
    }

    private String kennzahlName(UUID id) {
        try {
            KennzahlDto.Kennzahl k = kennzahlen.eine(id);
            return k.name() != null ? k.name() : k.kennzeichen();
        } catch (KennzahlAbgelehnt e) {
            return null;
        }
    }

    private String energiezielName(UUID id) {
        try {
            EnergiezielDto.Energieziel z = energieziele.eines(id);
            return z.wortlaut() != null ? z.wortlaut() : z.kennzeichen();
        } catch (VerbesserungAbgelehnt e) {
            return null;
        }
    }

    private static MeldungsText.Wert textWert(WerteLeser.Lesung lesung) {
        if (!lesung.bekannt()) {
            return MeldungsText.Wert.UNBEKANNT;
        }
        return new MeldungsText.Wert(lesung.zustandswort() == null ? lesung.zahlenwert() : null, lesung.einheit(),
                lesung.zustandswort(), lesung.text(),
                lesung.ausfall() != null && lesung.ausfall().ursacheGenannt());
    }

    /** Der Wert beim Auslösen aus {@code alarm.wert_beim_ausloesen} - dieselbe Form, die das Portal bekommt. */
    static MeldungsText.Wert textWert(UeberwachungRepository.TextAngaben angaben) {
        JsonNode w = angaben == null ? null : angaben.wert();
        if (w == null || w.isNull() || w.isMissingNode()) {
            return MeldungsText.Wert.UNBEKANNT;
        }
        return new MeldungsText.Wert(w.hasNonNull("wert") ? w.path("wert").asDouble() : null,
                w.hasNonNull("einheit") ? w.path("einheit").asText() : null,
                w.hasNonNull("zustand") ? w.path("zustand").asText() : null,
                w.hasNonNull("satz") ? w.path("satz").asText() : null, w.path("ursache_genannt").asBoolean());
    }

    /** Der beim Auslösen bekannte Beginn, sonst Auslösezeit minus Wartezeit. */
    private static Instant beginn(UeberwachungRepository.TextAngaben angaben, Instant ausgeloestAm, JsonNode bedingung) {
        JsonNode wert = angaben == null ? null : angaben.wert();
        return wert != null && wert.hasNonNull("seit") ? Instant.parse(wert.path("seit").asText())
                : MeldungsText.beginn(ausgeloestAm, bedingung);
    }

    /**
     * Die Text-Eingabe einer gespeicherten Meldung (Portal, Erinnerung, Tages-Zusammenfassung): derselbe Text wie
     * beim Versand, aus Alarm, Regel und dem Wert beim Auslösen; die Entwarnung nur, wenn der Wert zurückkam.
     */
    public MeldungsText.Eingabe textEingabe(AlarmZeile alarm, UeberwachungRepository.TextAngaben angaben) {
        return textEingabe(alarm, angaben, bezug -> ortName(bezug, anlageFuerBezug(bezug)));
    }

    /**
     * Ohne Spring-Kontext (Tests, die Erinnerung oder Zusammenfassung von Hand bauen): derselbe Text, der Ort nur
     * für einen Anlagen-Bezug aufgelöst.
     */
    static MeldungsText.Eingabe textEingabeNurRepo(UeberwachungRepository repo, AlarmZeile alarm) {
        return textEingabe(alarm, repo.textAngaben(List.of(alarm.id())).get(alarm.id()),
                bezug -> "anlage".equals(bezug.art()) ? repo.anlageName(bezug.id()) : null);
    }

    private static MeldungsText.Eingabe textEingabe(AlarmZeile alarm, UeberwachungRepository.TextAngaben angaben,
            java.util.function.Function<WerteLeser.Bezug, String> ort) {
        WerteLeser.Bezug bezug = bezugAusKennung(alarm.bezugKennung());
        JsonNode bedingung = angaben == null ? null : angaben.bedingung();
        Instant ende = alarm.wiederNormalAm() == null ? null : MeldungsText.ende(alarm.wiederNormalAm(), bedingung);
        return new MeldungsText.Eingabe(alarm.wertart(), angaben == null ? null : angaben.herkunft(),
                angaben == null ? null : angaben.regelName(), alarm.schwere(), bezug == null ? null : bezug.art(),
                bezug == null ? null : ort.apply(bezug), bedingung, textWert(angaben),
                beginn(angaben, alarm.ausgeloestAm(), bedingung), ende);
    }

    /** Wie {@link #textEingabe(AlarmZeile, UeberwachungRepository.TextAngaben)}, die Angaben selbst gelesen. */
    public MeldungsText.Eingabe textEingabe(AlarmZeile alarm) {
        return textEingabe(alarm, repo.textAngaben(List.of(alarm.id())).get(alarm.id()));
    }

    /** {@code art:<uuid>} mit optionalem {@code ;te=<n>}/{@code ;kanal=<k>} zurück in einen Bezug ({@link WerteLeser.Bezug#kennung}). */
    static WerteLeser.Bezug bezugAusKennung(String kennung) {
        if (kennung == null) {
            return null;
        }
        String[] artRest = kennung.split(":", 2);
        if (artRest.length != 2) {
            return null;
        }
        String[] idParam = artRest[1].split(";", 2);
        UUID id = alsUuid(idParam[0]);
        if (id == null) {
            return null;
        }
        String parameter = idParam.length == 2 && idParam[1].contains("=") ? idParam[1].split("=", 2)[1] : null;
        return new WerteLeser.Bezug(artRest[0], id, parameter);
    }

    /** Kunden-Alarmierung P1: der Wert beim Auslösen MIT dem Satz des Lesers - Mail und Portal lesen denselben. */
    private static com.fasterxml.jackson.databind.node.ObjectNode alarmWert(WerteLeser.Lesung lesung) {
        if (!lesung.bekannt()) {
            return null;
        }
        com.fasterxml.jackson.databind.node.ObjectNode n = JSON.createObjectNode();
        if (lesung.zustandswort() != null) {
            n.put("zustand", lesung.zustandswort());
        } else {
            n.put("wert", lesung.zahlenwert());
            n.put("einheit", lesung.einheit());
        }
        if (lesung.text() != null) {
            n.put("satz", lesung.text());
        }
        if (lesung.ausfall() != null) {
            n.put("seit", lesung.ausfall().seit().toString());
            n.put("ursache_genannt", lesung.ausfall().ursacheGenannt());
            lesung.ausfall().kennungen().forEach(n.putArray("wallboxen")::add);
        }
        return n;
    }

    // --------------------------------------------------------------------- Empfänger auflösen (§6.6)

    /**
     * Reiht EINE E-Mail je aufgelöstem Empfänger in den zentralen Ausgang ein (Scheibe 0,
     * {@link BenachrichtigungAusgang}). Rollen werden HIER aufgelöst (nicht erst beim Versand,
     * anders als die Idealform des Konzepts) - dieselbe Praxis wie
     * {@code UnterstuetzungService} für die Kundenadministratoren (§6.2 "Inseln, die in der
     * Mechanik aufgehen"); die SICHT je Empfänger prüft trotzdem erst der Zusteller zur
     * Sendezeit (§6.6) - ein Rollenwechsel zwischen Einreihen und Versand bleibt also sicher.
     */
    /**
     * Reiht EINE Zustellung je aufgelöstem Empfänger ein. {@code auswahl} (§6.4 Nr. 6, §9): eine
     * Mehrfach-Regel bekommt einen Bündel-Schlüssel und einen auf das 30-Sekunden-Fenster
     * verzögerten Versand, damit mehrere binnen dieser Zeit ausgelöste Bezüge derselben Regel beim
     * {@code Zusteller} zu EINER Nachricht zusammenfinden; eine einfache Regel (Scheibe 1-3) sendet
     * unverändert sofort ohne Schlüssel.
     */
    private void versenden(UeberwachungZeile regel, UUID alarmId, String anlass, MeldungsText.Nachricht nachricht,
            String kennzeichen, boolean auswahl, Instant jetzt) {
        String buendelSchluessel = auswahl ? buendelSchluessel(regel.id(), anlass, jetzt) : null;
        Instant naechsterVersuch = auswahl ? buendelFensterEnde(jetzt) : jetzt;
        String betreff = nachricht.betreff();
        String inhalt = katalog.meldungsText().mailText(nachricht, kennzeichen, basisUrl);
        // KA-4 B: ein Hinweis geht nur als Push (der Zusteller nimmt nur Geräte „ab Hinweis“), nie per E-Mail,
        // Team-Kanal, Telegram oder an Außenstehende.
        boolean nurPush = "hinweis".equals(regel.schwere());
        UUID standortId = repo.alarm(alarmId).map(AlarmZeile::standortId).orElse(null);
        for (String sub : empfaengerAufloesen(regel, standortId)) {
            ausgang.webpush("alarm", alarmId, sub, anlass, 0, nachricht.pushTitel(), nachricht.pushText(),
                    naechsterVersuch, regel.schwere(), buendelSchluessel);
            if (nurPush) {
                continue;
            }
            ausgang.email("alarm", alarmId, sub, anlass, 0, betreff, inhalt, naechsterVersuch, regel.schwere(),
                    buendelSchluessel);
            ausgang.webhook("alarm", alarmId, sub, anlass, 0, betreff, inhalt, naechsterVersuch, regel.schwere(),
                    buendelSchluessel);
            ausgang.telegram("alarm", alarmId, sub, anlass, 0, betreff, inhalt, naechsterVersuch, regel.schwere(),
                    buendelSchluessel);
        }
        if (externeEmpfaenger != null && !nurPush) {
            // Entscheid 11B: Außenstehende bekommen nur den Namen, keine Schwelle und keinen Messwert.
            WerteKatalog.Eintrag eintrag = katalog.eintrag(regel.wertart());
            String name = regel.name() != null ? regel.name() : eintrag != null ? eintrag.name() : "Überwachung";
            externeEmpfaenger.benachrichtigen(regel.id(), alarmId, name, jetzt);
        }
    }

    private static String buendelSchluessel(UUID regelId, String anlass, Instant jetzt) {
        return regelId + ":" + anlass + ":" + (jetzt.getEpochSecond() / BUENDELFENSTER_S);
    }

    private static Instant buendelFensterEnde(Instant jetzt) {
        long bucket = jetzt.getEpochSecond() / BUENDELFENSTER_S;
        return Instant.ofEpochSecond((bucket + 1) * BUENDELFENSTER_S);
    }

    /** Rollen werden HIER aufgelöst (§6.6 "Inseln, die in der Mechanik aufgehen") - die Sicht je Empfänger
     * prüft trotzdem erst der Zusteller zur Sendezeit. Package-sichtbar: {@link ErinnerungsService} teilt
     * dieselbe Auflösung. */
    Set<String> empfaengerAufloesen(UeberwachungZeile regel) {
        return empfaengerAufloesen(regel, null);
    }

    /**
     * Wie {@link #empfaengerAufloesen(UeberwachungZeile)}, für die Meldung an EINEM Standort (Kunden-Alarmierung P2,
     * KA-5 A): wer eine Rolle nur an anderen Standorten hält (Bearbeiter, Bedienberechtigt, Leser), wird gar nicht
     * erst eingereiht - sonst stünde für jede solche Person eine Zeile „unterdrückt · keine_sicht“ im Protokoll.
     * Das ist nur Ordnung: die Sicht-Prüfung des Zustellers beim Senden bleibt die Grenze.
     */
    Set<String> empfaengerAufloesen(UeberwachungZeile regel, UUID standortDerMeldung) {
        return empfaengerAufloesen(regel.empfaenger(), standortDerMeldung);
    }

    /** Dieselbe Auflösung für jede Liste aus {@code person}/{@code rolle}-Einträgen, z. B. die Vertretung. */
    Set<String> empfaengerAufloesen(JsonNode liste, UUID standortDerMeldung) {
        Set<String> empfaenger = new LinkedHashSet<>();
        Instant jetzt = Instant.now();
        for (JsonNode e : liste) {
            if (!gilt(e, jetzt)) {
                continue;
            }
            if (e.has("person")) {
                empfaenger.add(e.get("person").asText());
            } else if (e.has("rolle")) {
                var rolle = Rolle.vonCode(e.get("rolle").asText());
                if (rolle != null) {
                    for (var m : zugriffe.wirksamImKundenbereich(rolle, Instant.now())) {
                        UUID standortDerRolle = m.zeile().standortId();
                        if (standortDerRolle != null && standortDerMeldung != null
                                && !standortDerRolle.equals(standortDerMeldung)) {
                            continue;
                        }
                        empfaenger.add(m.zeile().benutzerSub());
                    }
                }
            }
        }
        return empfaenger;
    }

    /**
     * Ob ein Empfänger-Eintrag jetzt gilt: {@code bis} und {@code ab} (ISO-Zeitpunkte) begrenzen ihn - so geht die Probewoche
     * einer Biogas-Meldung nur an die Person, die die Anlage eingerichtet hat, und danach an die Rollen ab Werk, ohne dass
     * jemand die Regel ändert. Ein unlesbarer Zeitpunkt zählt nicht als Grenze.
     */
    static boolean gilt(JsonNode eintrag, Instant jetzt) {
        return !grenzeErreicht(eintrag.path("bis"), jetzt, true) && !grenzeErreicht(eintrag.path("ab"), jetzt, false);
    }

    private static boolean grenzeErreicht(JsonNode zeit, Instant jetzt, boolean bis) {
        if (!zeit.isTextual()) {
            return false;
        }
        try {
            Instant t = Instant.parse(zeit.asText());
            return bis ? !jetzt.isBefore(t) : jetzt.isBefore(t);
        } catch (java.time.format.DateTimeParseException e) {
            return false;
        }
    }

    /** Beginn des Kalendertags in der Zeitzone des Standorts (sonst Europe/Berlin) - für KA-4 B „einmal am Tag“. */
    private Instant tagesBeginn(Instant jetzt, UUID standortId) {
        String zone = repo.standortZeitzone(standortId);
        java.time.ZoneId z = zone == null ? java.time.ZoneId.of("Europe/Berlin") : java.time.ZoneId.of(zone);
        return jetzt.atZone(z).toLocalDate().atStartOfDay(z).toInstant();
    }

    /** "Gesehen" (Entscheid 3B, freiwillig - speist nur den Verlauf, hält nichts auf). */
    public boolean gesehen(UUID alarmId, String wer, Instant jetzt) {
        boolean geaendert = repo.gesehen(alarmId, wer, jetzt);
        if (geaendert) {
            repo.alarmVerlauf(alarmId, "gesehen", wer, "gesehen von " + wer, null);
        }
        return geaendert;
    }
}
