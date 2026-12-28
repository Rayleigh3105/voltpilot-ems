package com.voltpilot.api.ueberwachung;

import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.strings.StringAnsicht;
import com.voltpilot.api.strings.StringDienst;
import com.voltpilot.api.strings.StringRepository;
import com.voltpilot.api.strings.StringVertrag;
import com.voltpilot.api.tenant.TenantContext;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Der {@code string_befund}-Leser: macht die Befunde des {@link StringDienst} zur Wertart {@code pv.string_auffaellig}
 * der Überwachung, Bezug Anlage. Ein offener Befund gilt, bis der Dienst ihn auf einen Beleg schließt. {@code ok} heißt
 * es nur, wenn jetzt Werte je Eingang ankommen; sonst ist der Wert UNBEKANNT und eine ausgelöste Meldung hält.
 */
@Component
public class StringBefundWerteLeser implements WerteLeser {

    public static final String FELD = "string_auffaellig";
    public static final String OK = "ok";
    public static final String AUFFAELLIG = "auffaellig";

    private static final DateTimeFormatter TAG = DateTimeFormatter.ofPattern("d.M.", Locale.GERMANY)
            .withZone(HistoryRange.ZONE);

    private final StringRepository repo;
    private final StringDienst dienst;
    private final StringAnsicht ansicht;
    private String basisUrl = "http://localhost:5173";

    public StringBefundWerteLeser(StringRepository repo, StringDienst dienst, StringAnsicht ansicht) {
        this.repo = repo;
        this.dienst = dienst;
        this.ansicht = ansicht;
    }

    @Autowired
    void setBasisUrl(@Value("${voltpilot.versand.bestaetigung-basis-url:http://localhost:5173}") String basisUrl) {
        this.basisUrl = basisUrl;
    }

    /** Grundlage der Aussaat: nur, wo der Kundenbereich das Modul hat und ein Wechselrichter Eingänge nennt. */
    List<UUID> anlagen() {
        return dienst.aktiv(TenantContext.get()) ? repo.anlagenMitEingaengen() : List.of();
    }

    @Override
    public Lesung lese(WerteKatalog.Eintrag eintrag, Bezug bezug, Instant jetzt) {
        if (!"anlage".equals(bezug.art()) || !dienst.aktiv(TenantContext.get())) {
            return Lesung.unbekannt();
        }
        List<StringRepository.Befund> offene = repo.offene(bezug.id());
        List<StringRepository.Komponente> komponenten = repo.derAnlage(bezug.id());
        List<String> saetze = new ArrayList<>();
        Instant messzeit = null;
        for (StringRepository.Befund b : offene) {
            var k = komponenten.stream().filter(x -> x.entityId().equals(b.entityId())).findFirst().orElse(null);
            if (k != null) {
                saetze.add(satz(k, b));
                messzeit = messzeit == null || b.bewertetAm().isAfter(messzeit) ? b.bewertetAm() : messzeit;
            }
        }
        if (!saetze.isEmpty()) {
            return Lesung.zustand(AUFFAELLIG, messzeit, String.join(" ", saetze));
        }
        boolean frisch = komponenten.stream().map(k -> ansicht.geraet(k, jetzt))
                .anyMatch(g -> g != null && g.gemessenAm() != null && !g.lernt());
        return frisch ? Lesung.zustand(OK, jetzt) : Lesung.unbekannt();
    }

    private String satz(StringRepository.Komponente k, StringRepository.Befund b) {
        String wort = StringVertrag.vertrag().familie(k.familie()).wort();
        boolean tot = StringDienst.TOT.equals(b.art()) || b.defizitProzent() >= 98;
        String basis = basisUrl.replaceAll("/+$", "");
        return k.name() + ": " + wort + " " + b.eingang()
                + (tot ? " liefert nichts, während die anderen liefern"
                        : " liefert " + Math.round(b.defizitProzent()) + " % weniger als die anderen")
                + ", seit dem " + TAG.format(b.seit()) + " Häufige Gründe: "
                + (tot ? "eine defekte Sicherung, ein gelöster Stecker oder ein ausgeschalteter Trenner"
                        : "Schatten, Schmutz oder eine defekte Sicherung")
                + ". Gerät ansehen: " + basis + "/#/anlage/" + k.siteId() + "/geraet/" + enc(k.boxRef()) + "/"
                + enc(k.geraetId()) + ".";
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
