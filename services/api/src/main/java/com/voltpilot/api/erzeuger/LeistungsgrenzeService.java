package com.voltpilot.api.erzeuger;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.consumers.ConsumerAuditRepository;
import com.voltpilot.api.consumers.ConsumerOverridePublisher;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.erzeuger.KoppelbildRepository.Freigabe;
import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository.Betriebsgrenzen;
import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository.Grenze;
import com.voltpilot.api.interventions.GrenzeRegel;
import com.voltpilot.api.interventions.Handeingriff;
import com.voltpilot.api.repo.DeviceOverrideRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.web.dto.LeistungsgrenzeDto;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/**
 * „Leistung begrenzen“: die Grenze von Hand an einer Anlagensteuerung (Entscheid vom 14.12.2026; Regeln in {@link
 * GrenzeRegel}, Weg an der Box in {@code docs/contracts/v2/koppelbild.md} §15).
 *
 * <ul>
 *   <li><b>Der Netzbetreiber geht vor.</b> Solange er begrenzt oder abgeschaltet hat - und solange niemand weiß, ob er
 *       es tut -, nimmt {@link #setzen} nichts Neues an (409). {@link #aufheben} geht immer. Eine laufende Grenze bleibt
 *       dabei stehen und gilt danach weiter; den Vorrang selbst entscheidet die Steuerung vor Ort.</li>
 *   <li><b>Nur mit Freigabe und nur an eine Box, die es kann</b> ({@value GrenzeRegel#FAEHIGKEIT}); eine ältere
 *       verwürfe den Auftrag still.</li>
 *   <li><b>Eine aufgehobene Grenze kommt nicht zurück.</b> Setzen, Aufheben und Erneuern senden jeweils in der
 *       Transaktion, die die Zeile in {@code device_override} hält: aufgehoben wird erst gelöscht und dann
 *       zurückgenommen, erneuert nur unter der Sperre der noch stehenden Zeile.</li>
 *   <li><b>Die Box vergisst.</b> Nach einem Neustart meldet ihr Herzschlag keinen Wunsch mehr; {@link #nachStand}
 *       sendet die Grenze dann nach - und ebenso eine Rücknahme, die sie nicht bekommen hat.</li>
 * </ul>
 */
@Service
public class LeistungsgrenzeService {

    private static final Logger log = LoggerFactory.getLogger(LeistungsgrenzeService.class);

    static final String KOMMANDO = "limit_kw";
    static final String ZIEL = "erzeugung_gesamt";
    static final String PAUSIERT = "pausiert";
    private static final String MOTOR = "bhkw_motor";
    private static final String HAND = "hand";

    /** So lange nach einer Aussendung urteilt der Herzschlag nicht über sie; zugleich der Abstand zweier Nachsendungen. */
    static final Duration RUHE_NACH_SENDEN = Duration.ofSeconds(60);
    /** So lange kann die Box eine Grenze noch halten, deren Rücknahme sie nicht bekam: ihre Kappe und etwas Luft. */
    static final Duration RUECKNAHME_BIS = Handeingriff.TTL_KAPPE.plus(Duration.ofMinutes(30));
    /** Wünsche, die eine Grenze von Hand ersetzt (Rang 75); netz, test und ein unbekannter Grund gehen ihr vor. */
    private static final Set<String> SCHWAECHER = Set.of("markt", "regel", "keiner");
    /** Die Grenze hat eine Nachkommastelle in kW: näher liegen zwei Werte nie beieinander. */
    private static final long GLEICH_W = 100;

    private final AnlagensteuerungRepository steuerungen;
    private final KoppelbildRepository koppelbild;
    private final LeistungsgrenzeRepository repo;
    private final DeviceOverrideRepository eingriffe;
    private final BoxFaehigkeiten faehigkeiten;
    private final ConsumerAuditRepository audit;
    private final ObjectProvider<ConsumerOverridePublisher> publisher;
    private final ObjectMapper json;
    private final TransactionTemplate tx;
    private final Clock uhr;

    @Autowired
    public LeistungsgrenzeService(AnlagensteuerungRepository steuerungen, KoppelbildRepository koppelbild,
            LeistungsgrenzeRepository repo, DeviceOverrideRepository eingriffe, BoxFaehigkeiten faehigkeiten,
            ConsumerAuditRepository audit, ObjectProvider<ConsumerOverridePublisher> publisher, ObjectMapper json,
            PlatformTransactionManager transaktionen) {
        this(steuerungen, koppelbild, repo, eingriffe, faehigkeiten, audit, publisher, json,
                new TransactionTemplate(transaktionen), Clock.systemUTC());
    }

    LeistungsgrenzeService(AnlagensteuerungRepository steuerungen, KoppelbildRepository koppelbild,
            LeistungsgrenzeRepository repo, DeviceOverrideRepository eingriffe, BoxFaehigkeiten faehigkeiten,
            ConsumerAuditRepository audit, ObjectProvider<ConsumerOverridePublisher> publisher, ObjectMapper json,
            TransactionTemplate tx, Clock uhr) {
        this.steuerungen = steuerungen;
        this.koppelbild = koppelbild;
        this.repo = repo;
        this.eingriffe = eingriffe;
        this.faehigkeiten = faehigkeiten;
        this.audit = audit;
        this.publisher = publisher;
        this.json = json;
        this.tx = tx;
        this.uhr = uhr;
    }

    // ------------------------------------------------------------------ ansehen

    /** Der Stand einer Anlagensteuerung der Anlage; eine fremde oder umzäunte ist 404. */
    public LeistungsgrenzeDto.Stand stand(UUID siteId, UUID geraetId) {
        return stand(steuerung(siteId, geraetId), uhr.instant());
    }

    private LeistungsgrenzeDto.Stand stand(Steuerung s, Instant jetzt) {
        Optional<KoppelbildRepository.StandZeile> zeile = koppelbild.juengsterStand(s.entityId());
        Koppelbild.Stand st = zeile.map(z -> Koppelbild.stand(lies(z.json()))).orElse(null);
        Freigabe frei = freigabe(koppelbild.freigaben(s.geraetId()));
        LeistungsgrenzeDto.Regler regler = frei == null ? null : regler(s, frei);
        String grund = grund(s, st, frei, regler);
        boolean erreichbar = zeile.isPresent() && !zeile.get().empfangenAt()
                .isBefore(jetzt.minusSeconds(AnlagensteuerungService.AKTUELL_BIS_S));
        Koppelbild.Platz platz = st == null || frei == null ? null : st.platz(frei.platz());
        Grenze g = repo.juengste(s.entityId()).filter(x -> x.laeuft(jetzt)).orElse(null);
        boolean nochHand = g == null && erreichbar && platz != null && platz.wunsch() != null
                && HAND.equals(platz.wunsch().grund());
        return new LeistungsgrenzeDto.Stand(grund == null, grund, frei != null, regler, sperre(s, jetzt),
                g == null ? null : grenze(g, platz), nochHand, new LeistungsgrenzeDto.Box(erreichbar,
                        zeile.map(z -> KoppelbildService.zeit(z.empfangenAt())).orElse(null)));
    }

    private LeistungsgrenzeDto.Grenze grenze(Grenze g, Koppelbild.Platz platz) {
        Instant gesendet = eingriffe.grenze(g.entityId()).map(DeviceOverrideRepository.Row::renewedAt).orElse(null);
        String urteil = platz != null && vonHand(platz, g.wertKw()) && platz.wunsch().folge() == zahl(platz.folge())
                ? platz.urteil() : null;
        return new LeistungsgrenzeDto.Grenze(g.id(), kw(g.wertKw()), KoppelbildService.zeit(g.gesetztAt()),
                g.gesetztName(), KoppelbildService.zeit(g.giltBis()), KoppelbildService.zeit(gesendet),
                KoppelbildService.zeit(GrenzeRegel.boxHaeltBis(gesendet, g.giltBis())), antwort(urteil), urteil);
    }

    /** Die Antwort der Steuerung in einem Wort; ohne Urteil zu genau diesem Wert ist sie offen. */
    static String antwort(String urteil) {
        if (urteil == null) {
            return "offen";
        }
        return switch (urteil) {
            case "angenommen", "begrenzt" -> "angenommen";
            case "ueberstimmt" -> "ueberstimmt";
            case "kein_wunsch", "abgelaufen" -> "offen";
            default -> "abgelehnt";
        };
    }

    /** Warum der Regler an dieser Steuerung fehlt; null = es gibt ihn. */
    private String grund(Steuerung s, Koppelbild.Stand st, Freigabe frei, LeistungsgrenzeDto.Regler regler) {
        if (frei == null && (st == null || st.plaetze() == null
                || st.plaetze().stream().noneMatch(p -> p.angebot() != null && ist(p.angebot())))) {
            return "kein_angebot";
        }
        if (box(s) == null) {
            return "box_kann_nicht";
        }
        if (frei == null) {
            return "nicht_freigegeben";
        }
        return regler.motor() && regler.mindestlastKw() == null && !regler.abstellenBestaetigt()
                ? "mindestlast_fehlt" : null;
    }

    private LeistungsgrenzeDto.Regler regler(Steuerung s, Freigabe frei) {
        boolean motor = steuerungen.einheiten(s.geraetId()).stream().anyMatch(t -> MOTOR.equals(t.einheitArt()))
                || steuerungen.fassung(s.geraetId()).map(f -> "bhkw".equals(f.anlagenart())).orElse(false);
        Betriebsgrenzen b = repo.betriebsgrenzen(s.geraetId());
        BigDecimal voll = watt(frei.form().max());
        BigDecimal band = watt(frei.form().min());
        BigDecimal unten = b.mindestlastKw() == null ? band : b.mindestlastKw().max(band);
        boolean aus = frei.form().min() == 0 && (!motor || b.abstellenBestaetigt());
        return new LeistungsgrenzeDto.Regler(kw(voll), kw(unten), aus, motor, kw(b.mindestlastKw()),
                b.abstellenBestaetigt());
    }

    /** Die Sperre: der Netzbetreiber ({@link GrenzeRegel#sperre}), danach eine Pause oder Ruhe der ganzen Anlage. */
    private LeistungsgrenzeDto.Sperre sperre(Steuerung s, Instant jetzt) {
        AnlagensteuerungRepository.Jungster n = steuerungen.juengste(TenantContext.get(), s.entityId(),
                List.of(VorgabenAbleitung.N_BITS)).stream().findFirst().orElse(null);
        GrenzeRegel.Sperre netz = GrenzeRegel.sperre(n == null || n.zahl() == null ? null : n.zahl().longValue(),
                n == null || n.zeit() == null ? null : Math.max(0, Duration.between(n.zeit(), jetzt).getSeconds()),
                n == null ? null : n.qualitaet());
        if (netz.gesperrt()) {
            return new LeistungsgrenzeDto.Sperre(true, netz.grund());
        }
        boolean pause = eingriffe.activePause(s.siteId()).isPresent();
        return new LeistungsgrenzeDto.Sperre(pause, pause ? PAUSIERT : null);
    }

    // ------------------------------------------------------------------ setzen und aufheben

    /**
     * Setzt oder ändert die Grenze. 409 ohne Regler (Freigabe, Box, Mindestlast) und solange die Sperre gilt; 400 bei
     * einem Wert außerhalb des Reglers oder ohne Wahl der Dauer. Ab 100 % hebt sie eine laufende Grenze auf - das geht
     * wie jedes Aufheben auch unter der Sperre.
     */
    public LeistungsgrenzeDto.Stand setzen(UUID siteId, UUID geraetId, LeistungsgrenzeDto.Anfrage in, String subject) {
        Steuerung s = steuerung(siteId, geraetId);
        Instant jetzt = uhr.instant();
        tx.executeWithoutResult(t -> {
            Freigabe frei = freigabe(koppelbild.freigabenSperren(geraetId));
            LeistungsgrenzeDto.Regler regler = frei == null ? null : regler(s, frei);
            BigDecimal wert = regler == null ? null : oder400(() -> GrenzeRegel.wert(in == null ? null : in.wertKw(),
                    regler.untenKw(), regler.vollKw(), regler.ausErlaubt()));
            if (regler != null && wert == null) {
                beenden(s, jetzt, LeistungsgrenzeRepository.AUFGEHOBEN, subject);
                return;
            }
            String grund = grund(s, koppelbild.juengsterStand(s.entityId())
                    .map(z -> Koppelbild.stand(lies(z.json()))).orElse(null), frei, regler);
            if (grund != null) {
                throw konflikt(satzOhneRegler(grund));
            }
            LeistungsgrenzeDto.Sperre sperre = sperre(s, jetzt);
            if (sperre.gesperrt()) {
                throw konflikt(satzGesperrt(sperre.grund()));
            }
            Instant ende = oder400(() -> GrenzeRegel.ende(new GrenzeRegel.Dauer(in.dauerMin(),
                    in.endetAt() == null ? null : in.endetAt().toInstant(), Boolean.TRUE.equals(in.ohneEnde())),
                    jetzt));
            repo.beenden(s.entityId(), jetzt, LeistungsgrenzeRepository.ERSETZT, wer(subject));
            repo.anlegen(TenantContext.get(), s.siteId(), geraetId, s.entityId(), wert, regler.vollKw(), jetzt, ende,
                    wer(subject));
            eingriffe.putGrenze(s.siteId(), s.entityId(), wert, ende, subject);
            audit.append(s.siteId(), s.entityId(), "device_override_started", null, null, subject, GrenzeRegel.ART
                    + " " + wert.toPlainString() + " kW " + (ende == null ? "ohne Ende" : "bis " + ende));
            senden(s, wert, ende, jetzt);
        });
        return stand(s, uhr.instant());
    }

    /** Hebt die Grenze auf; geht immer und ist idempotent. */
    public LeistungsgrenzeDto.Stand aufheben(UUID siteId, UUID geraetId, String subject) {
        Steuerung s = steuerung(siteId, geraetId);
        tx.executeWithoutResult(t -> beenden(s, uhr.instant(), LeistungsgrenzeRepository.AUFGEHOBEN, subject));
        return stand(s, uhr.instant());
    }

    /**
     * Die Freigabe der Leistungsgrenze ist weggefallen (zurückgenommen oder anderes Angebot): damit endet auch die
     * Grenze von Hand. In der Transaktion des Aufrufers; ohne Grenze oder mit noch geltender Freigabe geschieht nichts.
     */
    public void freigabeEntfallen(UUID geraetId) {
        if (freigabe(koppelbild.freigaben(geraetId)) != null) {
            return;
        }
        steuerungen.steuerung(geraetId).ifPresent(s -> beenden(s, uhr.instant(),
                LeistungsgrenzeRepository.FREIGABE_ENTFALLEN, null));
    }

    /** Erst die Zeile, dann die Rücknahme: eine laufende Erneuerung ist bis dahin fertig, eine spätere findet nichts. */
    private void beenden(Steuerung s, Instant jetzt, String wie, String subject) {
        boolean stand = eingriffe.clearGrenze(s.entityId());
        boolean lief = repo.beenden(s.entityId(), jetzt, wie, subject == null ? null : wer(subject));
        if (!stand && !lief) {
            return;
        }
        if (lief) {
            audit.append(s.siteId(), s.entityId(), "device_override_cleared", null, null,
                    subject == null ? KoppelbildService.SYSTEM : subject, GrenzeRegel.ART + " " + wie);
        }
        zuruecknehmen(s);
    }

    // ------------------------------------------------------------------ erneuern und nachsenden

    /**
     * Der Takt: sendet eine fällige Grenze neu (stündlich; sofort, wenn das erste Senden scheiterte). Fehlt die
     * Steuerung oder ihre Freigabe inzwischen, endet die Grenze hier. Im Mandanten der Zeile; {@code true} = gesendet.
     */
    public boolean erneuern(UUID entityId, Instant jetzt) {
        return Boolean.TRUE.equals(tx.execute(t -> {
            DeviceOverrideRepository.Row zeile = eingriffe.grenzeSperren(entityId).orElse(null);
            if (zeile == null || !GrenzeRegel.erneuernFaellig(zeile.renewedAt(), zeile.endsAt(), jetzt)) {
                return false;
            }
            Steuerung s = steuerungZu(entityId);
            if (s == null || freigabe(koppelbild.freigaben(s.geraetId())) == null) {
                eingriffe.clearGrenze(entityId);
                if (repo.beenden(entityId, jetzt, LeistungsgrenzeRepository.FREIGABE_ENTFALLEN, null)) {
                    audit.append(zeile.siteId(), entityId, "device_override_cleared", null, null,
                            KoppelbildService.SYSTEM, GrenzeRegel.ART + " " + LeistungsgrenzeRepository.FREIGABE_ENTFALLEN);
                }
                if (s != null) {
                    zuruecknehmen(s);
                }
                return false;
            }
            return senden(s, zeile.targetValue(), zeile.endsAt(), jetzt);
        }));
    }

    /** Was der Herzschlag der Box verlangt. */
    enum Schritt { NICHTS, SENDEN, ZURUECKNEHMEN }

    /**
     * Passt, was die Box gerade an die Steuerung schreibt, zur gesetzten Grenze? Geurteilt wird nur über einen Stand,
     * den die Box NACH der letzten Aussendung las, bei bereiter Steuerung und ohne laufenden Schalt-Test.
     */
    static Schritt abgleich(Koppelbild.Stand st, Integer platzNr, Grenze g, Instant gesendet, boolean pausiert,
            Instant jetzt) {
        Koppelbild.Platz p = st == null || platzNr == null || !"bereit".equals(st.lage()) ? null : st.platz(platzNr);
        if (p == null || p.test() || st.gelesenAt() == null || g == null) {
            return Schritt.NICHTS;
        }
        Koppelbild.Wunsch w = p.wunsch();
        Instant ende = g.ende(jetzt);
        if (ende != null) {
            boolean nochHand = w != null && HAND.equals(w.grund()) && st.gelesenAt().isAfter(ende.plus(RUHE_NACH_SENDEN))
                    && jetzt.isBefore(ende.plus(RUECKNAHME_BIS));
            return nochHand ? Schritt.ZURUECKNEHMEN : Schritt.NICHTS;
        }
        if (gesendet == null) {
            return Schritt.SENDEN;
        }
        if (pausiert || !st.gelesenAt().isAfter(gesendet.plus(RUHE_NACH_SENDEN))) {
            return Schritt.NICHTS;
        }
        if (w == null || SCHWAECHER.contains(String.valueOf(w.grund()))
                || HAND.equals(w.grund()) && !vonHand(p, g.wertKw())) {
            return Schritt.SENDEN;
        }
        return Schritt.NICHTS;
    }

    /**
     * Nach jedem Herzschlag mit Koppelbild, im Mandanten der Box und nach dem Commit des Stands: nach einem Neustart der
     * Box ist die Grenze so ohne Zutun wieder da.
     */
    public void nachStand(UUID geraetId, UUID siteId, UUID entityId, Koppelbild.Stand st) {
        Instant jetzt = uhr.instant();
        Grenze g = repo.juengste(entityId).orElse(null);
        if (g == null) {
            return;
        }
        Freigabe frei = freigabe(koppelbild.freigaben(geraetId));
        Instant gesendet = eingriffe.grenze(entityId).map(DeviceOverrideRepository.Row::renewedAt).orElse(null);
        Schritt schritt = abgleich(st, frei == null ? null : frei.platz(), g, gesendet,
                eingriffe.activePause(siteId).isPresent(), jetzt);
        if (schritt == Schritt.NICHTS) {
            return;
        }
        tx.executeWithoutResult(t -> {
            if (schritt == Schritt.ZURUECKNEHMEN) {
                // Unter der Sperre der Freigaben: eine Grenze, die gerade jemand setzt, wird so nie zurückgenommen.
                koppelbild.freigabenSperren(geraetId);
                if (eingriffe.grenze(entityId).isEmpty()) {
                    steuerungen.steuerung(geraetId).ifPresent(this::zuruecknehmen);
                }
                return;
            }
            DeviceOverrideRepository.Row zeile = eingriffe.grenzeSperren(entityId).orElse(null);
            Steuerung s = steuerungen.steuerung(geraetId).orElse(null);
            if (zeile != null && s != null && java.util.Objects.equals(zeile.renewedAt(), gesendet)
                    && senden(s, zeile.targetValue(), zeile.endsAt(), jetzt)) {
                log.info("Leistungsgrenze an {} nachgesendet: die Box meldete sie nicht", geraetId);
            }
        });
    }

    /** Sendet die Grenze an die Box der Steuerung und stempelt sie; ohne Erfolg bleibt sie für den Takt fällig. */
    private boolean senden(Steuerung s, BigDecimal wertKw, Instant ende, Instant jetzt) {
        UUID box = box(s);
        ConsumerOverridePublisher p = publisher.getIfAvailable();
        if (box == null || p == null || !p.publishGrenze(TenantContext.get(), s.siteId(), box, s.entityId(), wertKw,
                GrenzeRegel.ttlSekunden(ende, jetzt), jetzt)) {
            return false;
        }
        eingriffe.grenzeGesendet(s.entityId(), jetzt);
        return true;
    }

    private void zuruecknehmen(Steuerung s) {
        UUID box = box(s);
        ConsumerOverridePublisher p = publisher.getIfAvailable();
        if (box != null && p != null) {
            p.publishWithdraw(TenantContext.get(), s.siteId(), box, s.entityId());
        }
    }

    // ------------------------------------------------------------------ Mindestlast und Abstellen

    /** Trägt Mindestlast und „stellt bei 0 kW sauber ab“ ein; eine laufende Grenze bleibt, wie sie ist. */
    public LeistungsgrenzeDto.Stand betriebsgrenzen(UUID geraetId, LeistungsgrenzeDto.BetriebsgrenzenAnfrage in,
            String subject) {
        Steuerung s = steuerungen.steuerung(geraetId)
                .orElseThrow(() -> nichtGefunden("Anlagensteuerung nicht gefunden."));
        BigDecimal mindest = in == null || in.mindestlastKw() == null ? null
                : in.mindestlastKw().setScale(1, RoundingMode.HALF_UP);
        Freigabe frei = freigabe(koppelbild.freigaben(geraetId));
        if (mindest != null && (mindest.signum() <= 0
                || frei != null && mindest.compareTo(watt(frei.form().max())) >= 0)) {
            throw bad("Die Mindestlast liegt über 0 kW und unter der vollen Leistung.");
        }
        Betriebsgrenzen neu = new Betriebsgrenzen(mindest, in != null && Boolean.TRUE.equals(in.abstellenBestaetigt()));
        Instant jetzt = uhr.instant();
        tx.executeWithoutResult(t -> {
            repo.betriebsgrenzenSetzen(TenantContext.get(), s.siteId(), geraetId, neu, jetzt, wer(subject));
            audit.append(s.siteId(), s.entityId(), neu.abstellenBestaetigt() ? "switch_released" : "switch_revoked",
                    null, null, subject, "Leistungsgrenze: "
                    + (mindest == null ? "Mindestlast nicht bekannt" : "Mindestlast " + mindest.toPlainString() + " kW")
                    + ", Abstellen bei 0 kW " + (neu.abstellenBestaetigt() ? "bestätigt" : "nicht bestätigt"));
        });
        return stand(s, jetzt);
    }

    // ------------------------------------------------------------------ Hilfen

    /** Die geltende Freigabe der Leistungsgrenze für die ganze Erzeugung; null ohne eine. */
    static Freigabe freigabe(List<Freigabe> alle) {
        return alle.stream().filter(f -> f.aktiv() && ist(f.form())).findFirst().orElse(null);
    }

    private static boolean ist(Koppelbild.Angebot a) {
        return KOMMANDO.equals(a.kommando()) && ZIEL.equals(a.ziel());
    }

    /** Schreibt die Box auf diesem Platz genau diese Grenze von Hand? */
    private static boolean vonHand(Koppelbild.Platz p, BigDecimal wertKw) {
        return p.wunsch() != null && HAND.equals(p.wunsch().grund())
                && Math.abs(p.wunsch().wert() - wertKw.movePointRight(3).longValue()) < GLEICH_W;
    }

    /** Die Box, die die Steuerung jetzt liest, wenn sie eine Grenze von Hand annimmt; sonst null. */
    private UUID box(Steuerung s) {
        UUID box = s.dataSourceId() == null ? null : steuerungen.leser(s.dataSourceId()).orElse(null);
        return box != null && faehigkeiten.kann(box, GrenzeRegel.FAEHIGKEIT) ? box : null;
    }

    private Steuerung steuerungZu(UUID entityId) {
        KoppelbildRepository.Komponente k = koppelbild.komponenten(List.of(entityId)).get(entityId);
        return k == null ? null : steuerungen.steuerung(k.geraetId()).orElse(null);
    }

    private Steuerung steuerung(UUID siteId, UUID geraetId) {
        if (!steuerungen.anlageSichtbar(siteId)) {
            throw nichtGefunden("Anlage nicht gefunden.");
        }
        return steuerungen.steuerung(geraetId).filter(x -> x.siteId().equals(siteId))
                .orElseThrow(() -> nichtGefunden("Anlagensteuerung nicht gefunden."));
    }

    private static ProtokollAkteur wer(String subject) {
        return ProtokollAkteur.angemeldetAls(subject)
                .orElseGet(() -> ProtokollAkteur.fuer(subject, subject, false));
    }

    static String satzOhneRegler(String grund) {
        return switch (grund) {
            case "box_kann_nicht" -> "Die VoltPilot-Box kann die Leistung noch nicht von Hand begrenzen. Sie braucht "
                    + "zuerst die neue Version.";
            case "nicht_freigegeben" -> "Die Leistungsgrenze ist noch nicht freigegeben. Davor braucht es einmal einen "
                    + "Schalt-Test am laufenden Motor.";
            case "mindestlast_fehlt" -> "Die Mindestlast des Motors ist noch nicht eingetragen. Vorher lässt sich die "
                    + "Leistung nicht begrenzen.";
            default -> "Diese Steuerung bietet keine Leistungsgrenze an.";
        };
    }

    static String satzGesperrt(String grund) {
        return switch (grund) {
            case GrenzeRegel.NETZBETREIBER -> "Der Netzbetreiber begrenzt gerade. Setzen geht erst wieder, wenn er "
                    + "freigibt.";
            case GrenzeRegel.NOT_AUS -> "Not-Aus vom Netzbetreiber. Setzen geht erst wieder, wenn er die Anlage "
                    + "freigibt.";
            case PAUSIERT -> "VoltPilot steuert diese Anlage gerade nicht. Setzen geht erst wieder, wenn die Steuerung "
                    + "läuft.";
            default -> "Ob der Netzbetreiber gerade begrenzt, ist nicht bekannt. Setzen geht erst wieder, wenn die "
                    + "Steuerung aktuelle Werte meldet.";
        };
    }

    private static BigDecimal watt(long w) {
        return BigDecimal.valueOf(w).movePointLeft(3);
    }

    /** Eine Nachkommastelle, wie die Fläche sie zeigt und der Regler sie stellt. */
    private static BigDecimal kw(BigDecimal kw) {
        return kw == null ? null : kw.setScale(1, RoundingMode.HALF_UP);
    }

    private static int zahl(Integer n) {
        return n == null ? -1 : n;
    }

    private JsonNode lies(String text) {
        try {
            return json.readTree(text);
        } catch (Exception e) {
            return null;
        }
    }

    private static <T> T oder400(Supplier<T> arbeit) {
        try {
            return arbeit.get();
        } catch (Handeingriff.Abgelehnt e) {
            throw bad(e.getMessage());
        }
    }

    private static ResponseStatusException nichtGefunden(String grund) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, grund);
    }

    private static ResponseStatusException konflikt(String grund) {
        return new ResponseStatusException(HttpStatus.CONFLICT, grund);
    }

    private static ResponseStatusException bad(String grund) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, grund);
    }
}
