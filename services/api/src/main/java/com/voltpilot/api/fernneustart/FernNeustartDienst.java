package com.voltpilot.api.fernneustart;

import static com.voltpilot.api.fernneustart.FernNeustartVertrag.ANGENOMMEN;
import static com.voltpilot.api.fernneustart.FernNeustartVertrag.ABGELEHNT;
import static com.voltpilot.api.fernneustart.FernNeustartVertrag.GESENDET;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.fernneustart.FernNeustartRepository.Auftrag;
import com.voltpilot.api.fernneustart.FernNeustartRepository.Box;
import com.voltpilot.api.uems.ProtokollAkteur;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * Fern-Neustart einer Box durch einen Plattform-Admin ({@code docs/contracts/v2/mqtt-fern-neustart.md} §5): prüft,
 * protokolliert und sendet einen Auftrag mit einer der drei festen Stufen, und schreibt die Quittungen der Box fort.
 * Die Route ({@code AdminFernNeustartController}) ist nur für {@code platform-admin} - dieser Dienst hat keinen
 * anderen Aufrufer als sie und den Quittungs-Eingang.
 */
@Service
public class FernNeustartDienst {

    private static final Logger log = LoggerFactory.getLogger(FernNeustartDienst.class);
    /** So viele Aufträge zeigt die Akte. */
    public static final int VERLAUF = 20;

    /** Ob eine Stufe jetzt geht, sonst der erste Grund (und bei zu_oft ab wann wieder). */
    public record StufeStand(String stufe, boolean moeglich, String code, String satz, Instant wiederAb) {
    }

    /** Ein Auftrag mit Lesezustand. */
    public record AuftragStand(Auftrag auftrag, String lesezustand) {
    }

    /** Was die Akte zeigt. */
    public record Stand(String externalRef, String boxName, boolean unterstuetzt, Instant herzschlagAm,
            List<StufeStand> stufen, List<AuftragStand> verlauf, Instant jetzt) {
    }

    private final FernNeustartRepository repo;
    private final ObjectProvider<FernNeustartVersand> versand;
    private final ObjectMapper mapper;
    private Clock uhr = Clock.systemUTC();

    public FernNeustartDienst(FernNeustartRepository repo, ObjectProvider<FernNeustartVersand> versand,
            ObjectMapper mapper) {
        this.repo = repo;
        this.versand = versand;
        this.mapper = mapper;
    }

    /** Testnaht: eine feste Uhr. */
    void uhr(Clock uhr) {
        this.uhr = uhr;
    }

    // ------------------------------------------------------------------ Lesen

    public Stand stand(String ref) {
        Instant jetzt = jetzt();
        Box box = box(ref);
        List<Auftrag> verlauf = repo.letzte(box.deviceId(), VERLAUF);
        List<StufeStand> stufen = new ArrayList<>();
        for (String stufe : FernNeustartVertrag.STUFEN) {
            Optional<FernNeustartAbgelehnt> grund = pruefen(box, stufe, verlauf, jetzt);
            stufen.add(grund.map(g -> new StufeStand(stufe, false, g.code(), g.getMessage(), g.wiederAb()))
                    .orElse(new StufeStand(stufe, true, null, null, null)));
        }
        return new Stand(box.externalRef(), box.name(), box.supports().contains(FernNeustartVertrag.FAEHIGKEIT),
                box.herzschlagAm(), stufen,
                verlauf.stream().map(a -> new AuftragStand(a, lesezustand(a, jetzt))).toList(), jetzt);
    }

    // ------------------------------------------------------------------ Auslösen

    /**
     * Prüft unter der Sperre der Box (Reihenfolge wie §5), legt den Protokolleintrag an und sendet den Auftrag -
     * in EINER Transaktion: erreicht der Auftrag den Broker nicht, rollt der Eintrag zurück (503
     * {@code nicht_gesendet}). {@code bestaetigtFuer} ist die Referenz, die der Bestätigungsdialog genannt hat.
     */
    public AuftragStand ausloesen(String ref, String stufe, String bestaetigtFuer, ProtokollAkteur wer) {
        if (stufe == null || !FernNeustartVertrag.STUFEN.contains(stufe)) {
            throw new FernNeustartAbgelehnt(HttpStatus.BAD_REQUEST, "stufe_unbekannt",
                    "Nur die Stufen programm, tunnel und box gibt es.", null);
        }
        if (bestaetigtFuer == null || !bestaetigtFuer.equals(ref)) {
            throw new FernNeustartAbgelehnt(HttpStatus.BAD_REQUEST, "bestaetigung_fehlt",
                    "Der Neustart braucht die Bestätigung für genau diese Box.", null);
        }
        Box vorab = box(ref);
        return repo.unterSperre(vorab.deviceId(), () -> {
            Instant jetzt = jetzt();
            Box b = box(ref);
            List<Auftrag> verlauf = repo.letzte(b.deviceId(), VERLAUF);
            pruefen(b, stufe, verlauf, jetzt).ifPresent(g -> {
                throw g;
            });
            FernNeustartVersand weg = versand.getIfAvailable();
            if (weg == null) {
                throw nichtGesendet();
            }
            Instant am = jetzt.truncatedTo(ChronoUnit.SECONDS);
            Auftrag a = new Auftrag(UUID.randomUUID(), b.deviceId(), b.externalRef(), b.tenantId(), b.siteId(),
                    stufe, am, am.plus(FernNeustartVertrag.FRIST), wer.sub(), wer.name(), GESENDET, null, null, null,
                    null);
            repo.anlegen(a);
            byte[] nutzlast = FernNeustartVertrag.auftrag(mapper, b.tenantId(), b.siteId(), b.deviceId(), a.id(),
                    stufe, am, wer.sub());
            if (!weg.senden(FernNeustartVertrag.topicAuftrag(b.tenantId(), b.siteId(), b.deviceId()), nutzlast)) {
                throw nichtGesendet();
            }
            log.info("fern-neustart: Auftrag {} stufe={} box={} von {}", a.id(), stufe, b.externalRef(), wer.sub());
            return new AuftragStand(a, GESENDET);
        });
    }

    /**
     * Die Prüfungen nach 404 (§5): ausgebaut → box_offline → nicht_unterstuetzt → laeuft_schon → zu_oft. Leer =
     * die Stufe geht.
     */
    Optional<FernNeustartAbgelehnt> pruefen(Box b, String stufe, List<Auftrag> verlauf, Instant jetzt) {
        if (b.ausgebautAm() != null) {
            return Optional.of(new FernNeustartAbgelehnt(HttpStatus.CONFLICT, "ausgebaut",
                    "Die Box ist ausgebaut.", null));
        }
        if (b.herzschlagAm() == null || jetzt.isAfter(b.herzschlagAm().plus(FernNeustartVertrag.OFFLINE_NACH))) {
            return Optional.of(new FernNeustartAbgelehnt(HttpStatus.CONFLICT, "box_offline",
                    "Die Box hat sich seit mehr als 5 Minuten nicht gemeldet.", null));
        }
        if (!b.supports().contains(FernNeustartVertrag.FAEHIGKEIT)) {
            return Optional.of(new FernNeustartAbgelehnt(HttpStatus.CONFLICT, "nicht_unterstuetzt",
                    "Diese Box kann den Fern-Neustart nicht (nur Edge Light ab dieser Fassung).", null));
        }
        for (Auftrag a : verlauf) {
            String z = lesezustand(a, jetzt);
            if (GESENDET.equals(z) || ANGENOMMEN.equals(z)) {
                return Optional.of(new FernNeustartAbgelehnt(HttpStatus.CONFLICT, "laeuft_schon",
                        "Ein Neustart dieser Box läuft noch.", null));
            }
        }
        for (Auftrag a : verlauf) {
            if (!a.stufe().equals(stufe) || ABGELEHNT.equals(a.zustand())) {
                continue;
            }
            Instant wieder = a.ausgeloestAm().plus(FernNeustartVertrag.abstand(stufe));
            if (jetzt.isBefore(wieder)) {
                return Optional.of(new FernNeustartAbgelehnt(HttpStatus.TOO_MANY_REQUESTS, "zu_oft",
                        "Diese Stufe ging an diese Box vor weniger als "
                                + FernNeustartVertrag.abstand(stufe).toMinutes() + " Minuten.",
                        wieder));
            }
            break; // der jüngste nicht abgelehnte Auftrag dieser Stufe entscheidet
        }
        return Optional.empty();
    }

    // ------------------------------------------------------------------ Quittung

    /**
     * Schreibt eine Quittung fort, nur vorwärts ({@link FernNeustartVertrag#weiter}). Verworfen (false): kein
     * Auftrag mit dieser Kennung, Box oder Stufe passen nicht, oder der Übergang gilt nicht. Die Zeiten sind die
     * der Cloud - die Uhr der Box ist für Fristen nicht maßgeblich (Edge Light hat keine RTC).
     */
    public boolean quittungEmpfangen(FernNeustartVertrag.Quittung q, Instant empfangenUm) {
        return Boolean.TRUE.equals(repo.inTransaktion(() -> {
            Optional<Auftrag> gefunden = repo.zumFortschreiben(q.auftragId());
            if (gefunden.isEmpty()) {
                log.warn("fern-neustart: Quittung zu unbekanntem Auftrag {} von Box {}", q.auftragId(), q.deviceId());
                return false;
            }
            Auftrag a = gefunden.get();
            if (!a.deviceId().equals(q.deviceId()) || !a.tenantId().equals(q.tenantId())
                    || !a.siteId().equals(q.siteId()) || !a.stufe().equals(q.stufe())) {
                log.warn("fern-neustart: Quittung zu Auftrag {} passt nicht (Box oder Stufe)", a.id());
                return false;
            }
            String nach = FernNeustartVertrag.weiter(a.zustand(), q.zustand());
            if (nach == null) {
                return false;
            }
            Instant angenommen = ANGENOMMEN.equals(nach) ? empfangenUm : a.angenommenAm();
            Instant beendet = FernNeustartVertrag.endzustand(nach) ? empfangenUm : null;
            repo.fortschreiben(a.id(), nach, q.grund(), angenommen, beendet, q.laeuftSeit());
            log.info("fern-neustart: Auftrag {} stufe={} {} → {}{}", a.id(), a.stufe(), a.zustand(), nach,
                    q.grund() == null ? "" : " (" + q.grund() + ")");
            return true;
        }));
    }

    // ------------------------------------------------------------------ Hilfen

    static String lesezustand(Auftrag a, Instant jetzt) {
        return FernNeustartVertrag.lesezustand(a.zustand(), a.stufe(), a.ausgeloestAm(), a.angenommenAm(), jetzt);
    }

    private Box box(String ref) {
        return repo.box(ref).orElseThrow(() -> new FernNeustartAbgelehnt(HttpStatus.NOT_FOUND, "unbekannt",
                "Keine verbundene Box mit dieser Kennung.", null));
    }

    private static FernNeustartAbgelehnt nichtGesendet() {
        return new FernNeustartAbgelehnt(HttpStatus.SERVICE_UNAVAILABLE, "nicht_gesendet",
                "Der Auftrag hat den Broker nicht erreicht; nichts wurde ausgelöst.", null);
    }

    private Instant jetzt() {
        return uhr.instant();
    }
}
