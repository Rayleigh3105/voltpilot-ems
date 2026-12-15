package com.voltpilot.api.lage;

import com.voltpilot.api.lage.LageAbleitung.Umfeld;
import com.voltpilot.api.lage.LageAbleitung.Urteil;
import com.voltpilot.api.uems.DataSourceStatusListener;
import com.voltpilot.api.web.dto.LageDto;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Hält die Lage jeder Anlage bereit. Gerechnet wird im Takt für die ganze Flotte ({@link LageLaeufer}), gelesen aus
 * dem Speicher: eine Anfrage kostet keine Abfrage, und die Lage stimmt auch, solange die Datenbank nicht schreibt.
 *
 * <p>Die Regeln stehen in {@link LageAbleitung} und {@link StoerungsWaechter}; hier steht, was sie sich merken. Steht
 * der Takt still, gibt es KEINE Lage statt einer alten ({@link #GILT}) - das Portal verhält sich dann wie ohne
 * dieses Feld.
 *
 * <p>Ein Prozess, ein Stand: wie die MQTT-Listener setzt das genau eine api-Replik voraus. Im rollenden Wechsel
 * laufen für Sekunden zwei; beide rechnen aus denselben Zeilen dasselbe.
 */
@Service
public class LageDienst {

    private static final Logger log = LoggerFactory.getLogger(LageDienst.class);

    /** So lange gilt ein gerechneter Stand. */
    static final Duration GILT = Duration.ofSeconds(60);
    private static final Duration RUECKBLICK = Duration.ofDays(7);

    private record Bild(Instant um, Map<UUID, LageDto> je) {
    }

    private final LageRepository repo;
    private final Supplier<Boolean> broker;
    private final String thema;

    private final StoerungsWaechter waechter = new StoerungsWaechter();
    private final Map<UUID, LageMerker> merker = new HashMap<>();
    private final Map<UUID, LageMerker> gespeichert = new HashMap<>();
    private final Map<UUID, Urteil> urteile = new HashMap<>();
    private final Map<UUID, Boolean> verbunden = new HashMap<>();
    private final Map<UUID, Instant> verbundenSeit = new HashMap<>();
    private final Map<UUID, Nachlieferungstempo> tempo = new HashMap<>();
    private final Map<Instant, Stoerung> stoerungUngespeichert = new HashMap<>();
    private boolean geladen;
    private boolean schreibfehler;

    private volatile Bild bild = new Bild(Instant.EPOCH, Map.of());

    /** Ob das Schweigen einer Box nach diesem Takt etwas über die Box sagt. */
    private record Gehoer(Instant um, boolean offen) {
    }

    private volatile Gehoer gehoer = new Gehoer(Instant.EPOCH, false);

    @Autowired
    public LageDienst(LageRepository repo, ObjectProvider<DataSourceStatusListener> herzschlag,
            @Value("${voltpilot.lage.thema:telemetry.raw}") String thema) {
        this(repo, () -> {
            DataSourceStatusListener l = herzschlag.getIfAvailable();
            return l == null ? null : l.verbunden();
        }, thema);
    }

    /** Test-Naht: {@code broker} liefert {@code null}, wenn dieser Prozess nicht zuhört. */
    LageDienst(LageRepository repo, Supplier<Boolean> broker, String thema) {
        this.repo = repo;
        this.broker = broker;
        this.thema = thema;
    }

    /** Die Lage einer Anlage; {@code null} = keine Aussage. Der Aufrufer hat die Anlage selbst unter RLS gelesen. */
    public LageDto fuer(UUID siteId) {
        return fuer(siteId, Instant.now());
    }

    /**
     * Ob noch Werte für die Zeit bis jetzt eintreffen: während einer Störung bei VoltPilot, beim Aufholen und bis auch
     * der Verlauf gebildet ist.
     */
    public boolean liefertNach(UUID siteId) {
        LageDto l = fuer(siteId);
        return l != null && (LageAbleitung.HOLT_AUF.equals(l.zustand())
                || LageAbleitung.STOERUNG_VOLTPILOT.equals(l.zustand()) || l.verlaufBis() != null);
    }

    /**
     * Ob die gespeicherten Messwerte alt sind, weil die neuen noch unterwegs sind. Eine Schwelle über solchen Werten
     * urteilte über eine vergangene Stunde, als wäre es jetzt.
     */
    public boolean werteUnterwegs(UUID siteId) {
        return werteUnterwegs(siteId, Instant.now());
    }

    boolean werteUnterwegs(UUID siteId, Instant jetzt) {
        LageDto l = fuer(siteId, jetzt);
        return l != null && (LageAbleitung.HOLT_AUF.equals(l.zustand())
                || LageAbleitung.STOERUNG_VOLTPILOT.equals(l.zustand()));
    }

    /**
     * Ob sich gerade nicht sagen lässt, dass eine Box schweigt: während einer Störung bei VoltPilot, kurz danach,
     * solange sich die Boxen erst wieder melden, und bis dieser Prozess selbst lange genug zuhört.
     */
    public boolean boxUrteilOffen() {
        return boxUrteilOffen(Instant.now());
    }

    boolean boxUrteilOffen(Instant jetzt) {
        Gehoer g = gehoer;
        return g.offen() && !Schreibweg.aelter(g.um(), jetzt, GILT);
    }

    LageDto fuer(UUID siteId, Instant jetzt) {
        Bild b = bild;
        return Schreibweg.aelter(b.um(), jetzt, GILT) ? null : b.je().get(siteId);
    }

    /** Ein Takt. Wirft nie; was scheitert, versucht der nächste. */
    public synchronized void aktualisieren(Instant jetzt) {
        boolean schreibt = schreibt();
        if (!geladen) {
            laden();
        }
        List<AnlageFakten> flotte;
        Schreibweg schreibweg;
        try {
            flotte = repo.flotte();
            schreibweg = Schreibweg.aus(repo.schreibweg(), thema, jetzt);
        } catch (RuntimeException e) {
            log.warn("Lage der Anlagen nicht gelesen: {}", e.getMessage());
            pruefe(new StoerungsWaechter.Zeichen(broker.get(), schreibt, Schreibweg.UNBEKANNT, null), jetzt);
            return;
        }
        pruefe(new StoerungsWaechter.Zeichen(broker.get(), schreibt, schreibweg,
                StoerungsWaechter.annahmeSteht(flotte, schreibweg, jetzt)), jetzt);

        Umfeld umfeld = new Umfeld(schreibweg, waechter.laufend(), waechter.lauscht(jetzt), waechter.wiederDa());
        Map<UUID, Instant> verdichtet = verdichtet(flotte);
        Instant naechsterLauf = verdichtet.isEmpty() ? null : naechsterLauf();
        Map<UUID, LageDto> neu = new HashMap<>();
        for (AnlageFakten f : flotte) {
            LageDto dto = lage(f, umfeld, verdichtet.get(f.siteId()), naechsterLauf, jetzt);
            if (dto != null) {
                neu.put(f.siteId(), dto);
            }
        }
        vergiss(flotte);
        bild = new Bild(jetzt, Map.copyOf(neu));
        if (schreibt) {
            sichern();
        }
    }

    private LageDto lage(AnlageFakten f, Umfeld umfeld, Instant verdichtetBis, Instant naechsterLauf,
            Instant jetzt) {
        UUID id = f.siteId();
        boolean da = LageAbleitung.verbunden(f, jetzt);
        Boolean war = verbunden.put(id, da);
        LageMerker alt = merker.get(id);
        // Nach einem Neustart sagt der gespeicherte Merker, dass die Box eben noch weg war.
        boolean kommtWieder = war == null ? alt != null && alt.holtAufSeit() == null : !war;
        if (da && kommtWieder) {
            verbundenSeit.put(id, jetzt);
        }
        Urteil u = LageAbleitung.urteil(f, umfeld, urteile.get(id), verbundenSeit.get(id), jetzt);
        urteile.put(id, u);
        LageMerker m = LageAbleitung.fortschreiben(alt, u, f, waechter.alle(), verdichtetBis, jetzt);
        if (m == null) {
            merker.remove(id);
        } else {
            merker.put(id, m);
        }
        if (u.zustand() == null) {
            return null;
        }
        boolean holtAuf = LageAbleitung.HOLT_AUF.equals(u.zustand());
        boolean nachlauf = m != null && m.aufgeholtAm() != null;
        Instant fertig = null;
        if (holtAuf) {
            Nachlieferungstempo t = tempo.computeIfAbsent(id, k -> new Nachlieferungstempo());
            t.merke(jetzt, f.messzeit());
            Duration rest = t.rest();
            fertig = rest == null ? null : LageAbleitung.verlaufFertig(jetzt.plus(rest), naechsterLauf);
        } else {
            tempo.remove(id);
            fertig = nachlauf ? LageAbleitung.verlaufFertig(jetzt, naechsterLauf) : null;
        }
        Instant seit = switch (u.zustand()) {
            case LageAbleitung.BOX_NICHT_VERBUNDEN -> f.herzschlag() != null ? f.herzschlag() : f.ankunft();
            case LageAbleitung.STOERUNG_VOLTPILOT -> umfeld.stoerung() == null ? null : umfeld.stoerung().beginn();
            case LageAbleitung.HOLT_AUF -> m == null ? null : m.holtAufSeit();
            default -> null;
        };
        return new LageDto(u.zustand(), f.messzeit(), m == null ? null : m.werteVon(), seit,
                m == null ? null : m.ursache(), fertig == null ? null : LageAbleitung.minutenBis(fertig, jetzt),
                u.quelle(), holtAuf || nachlauf ? verdichtetBis : null, Herzschlagbild.aus(f, jetzt));
    }

    /** Nur für Anlagen, die gerade etwas nachzuholen haben: im Alltag keine Abfrage. */
    private Map<UUID, Instant> verdichtet(List<AnlageFakten> flotte) {
        Set<UUID> offen = new HashSet<>();
        for (AnlageFakten f : flotte) {
            if (merker.containsKey(f.siteId())) {
                offen.add(f.siteId());
            }
        }
        try {
            return repo.verdichtetBis(offen);
        } catch (RuntimeException e) {
            log.debug("Stand der Verdichtung nicht lesbar: {}", e.getMessage());
            return Map.of();
        }
    }

    private Instant naechsterLauf() {
        try {
            return repo.naechsteVerdichtung();
        } catch (RuntimeException e) {
            log.debug("Nächste Verdichtung nicht lesbar: {}", e.getMessage());
            return null;
        }
    }

    private boolean schreibt() {
        try {
            repo.schreibprobe();
            schreibfehler = false;
            return true;
        } catch (RuntimeException e) {
            if (!schreibfehler) { // eine Zeile je Episode, nicht alle zehn Sekunden
                log.warn("Die Datenbank nimmt keine Schreibzugriffe an: {}", e.getMessage());
            }
            schreibfehler = true;
            return false;
        }
    }

    private void laden() {
        try {
            waechter.laden(repo.stoerungen(RUECKBLICK));
            for (LageMerker m : repo.merker()) {
                merker.put(m.siteId(), m);
                gespeichert.put(m.siteId(), m);
            }
            geladen = true;
        } catch (RuntimeException e) {
            log.warn("Gemerkte Lage nicht geladen: {}", e.getMessage());
        }
    }

    private void pruefe(StoerungsWaechter.Zeichen zeichen, Instant jetzt) {
        melde(waechter.pruefe(zeichen, jetzt));
        gehoer = new Gehoer(jetzt, waechter.laufend() != null || !waechter.lauscht(jetzt)
                || LageAbleitung.laeuftAn(waechter.wiederDa(), jetzt));
    }

    private void melde(Stoerung s) {
        if (s == null) {
            return;
        }
        if (s.laeuft()) {
            log.warn("Störung bei VoltPilot seit {} ({}): Kunden sehen den Hinweis", s.beginn(), s.grund());
        } else {
            log.info("Störung bei VoltPilot beendet: {} bis {} ({})", s.beginn(), s.ende(), s.grund());
        }
        stoerungUngespeichert.put(s.beginn(), s);
    }

    /** Eine Anlage, die es nicht mehr gibt oder die keine Box mehr hat, hinterlässt nichts. */
    private void vergiss(List<AnlageFakten> flotte) {
        Set<UUID> da = new HashSet<>();
        flotte.forEach(f -> da.add(f.siteId()));
        for (Map<UUID, ?> je : List.of(merker, urteile, verbunden, verbundenSeit, tempo)) {
            je.keySet().retainAll(da);
        }
    }

    private void sichern() {
        try {
            for (Stoerung s : List.copyOf(stoerungUngespeichert.values())) {
                repo.speichere(s);
                stoerungUngespeichert.remove(s.beginn());
            }
            for (LageMerker m : merker.values()) {
                if (!m.gespeichertWie(gespeichert.get(m.siteId()))) {
                    repo.speichere(m);
                    gespeichert.put(m.siteId(), m);
                }
            }
            for (UUID id : gespeichert.keySet().stream().filter(k -> !merker.containsKey(k)).toList()) {
                repo.loesche(id);
                gespeichert.remove(id);
            }
        } catch (RuntimeException e) {
            log.warn("Lage der Anlagen nicht gesichert: {}", e.getMessage());
        }
    }
}
