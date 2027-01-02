package com.voltpilot.api.ueberwachung;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.InstanzZeile;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.RegelMitSchalter;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.uems.EnergiezielService;
import com.voltpilot.api.uems.KennzahlRepository;
import com.voltpilot.api.uems.KennzahlService;
import com.voltpilot.api.web.dto.DingMeldungDto;
import com.voltpilot.api.web.dto.UeberwachungDto;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.zugriff.RechtPruefung;
import com.voltpilot.api.zugriff.RechtZiel;
import com.voltpilot.api.uems.RechteAbleitung.Benutzer;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Meldungen je Ding. Ein Ereignis ist eine Überwachung ab Werk: die der Anlage gilt für jedes gleiche Ding, bis
 * eines für sich geändert wird und damit seine eigene Zeile bekommt ({@code bezug.ding}). Selbst angelegte
 * Überwachungen stehen unter {@code weitere} an jedem Ding, das sie betreffen, sonst an der Anlage.
 */
@Service
public class DingMeldungenService {

    private static final ObjectMapper JSON = new ObjectMapper();

    private final UeberwachungRepository repo;
    private final WerteKatalog katalog;
    private final Dinge dinge;
    private final UeberwachungsService dienst;
    private final UeberwachungAnlegenService anlegen;
    private final Geltungsbereich geltungsbereich;

    private final RechtPruefung rechte;
    private final KennzahlRepository orte;
    private final KennzahlService kennzahlen;
    private final EnergiezielService energieziele;

    public DingMeldungenService(UeberwachungRepository repo, WerteKatalog katalog, Dinge dinge,
            UeberwachungsService dienst, UeberwachungAnlegenService anlegen, Geltungsbereich geltungsbereich,
            KennzahlRepository orte, KennzahlService kennzahlen, EnergiezielService energieziele,
            RechtPruefung rechte) {
        this.rechte = rechte;
        this.orte = orte;
        this.kennzahlen = kennzahlen;
        this.energieziele = energieziele;
        this.repo = repo;
        this.katalog = katalog;
        this.dinge = dinge;
        this.dienst = dienst;
        this.anlegen = anlegen;
        this.geltungsbereich = geltungsbereich;
    }

    /** Alle Dinge der Anlage; ohne Anlage die Zähler, Kennzahlen und Energieziele. */
    public DingMeldungDto.Liste liste(UUID anlageId) {
        if (anlageId != null) {
            geltungsbereich.requireSite(anlageId);
        }
        List<RegelMitSchalter> regeln = repo.alleRegeln();
        var namen = repo.anzeigenamen(regeln.stream()
                .flatMap(r -> UeberwachungAnlegenService.personen(r.regel().empfaenger()).stream()).toList());
        Map<String, List<UeberwachungDto>> weitere = weitere(regeln, anlageId, namen);
        boolean nurMessen = repo.nurMessen();
        List<DingMeldungDto.Ding> out = new ArrayList<>();
        for (Dinge.Teil teil : alle(anlageId)) {
            String art = Dinge.art(teil.ding());
            // Wer nur misst, sieht nichts über Steuern und Optimieren - außer, was er schon eingerichtet hat.
            boolean steuern = Fertigmeldungen.PREIS.equals(art) || Fertigmeldungen.NETZ.equals(art);
            List<DingMeldungDto.Ereignis> ereignisse = new ArrayList<>();
            for (Fertigmeldungen.Ereignis e : Fertigmeldungen.fuer(art)) {
                DingMeldungDto.Ereignis zeile = ereignis(e, teil, anlageId, regeln, namen);
                if (!nurMessen || !steuern || zeile.regel() != null) {
                    ereignisse.add(zeile);
                }
            }
            List<UeberwachungDto> eigene = new ArrayList<>();
            weitere.forEach((schluessel, liste) -> {
                if (teil.ist(schluessel)) {
                    eigene.addAll(liste);
                }
            });
            if (!steuern || !nurMessen || !ereignisse.isEmpty() || !eigene.isEmpty()) {
                out.add(new DingMeldungDto.Ding(teil.ding(), art, teil.name(),
                        anlageId == null ? null : anlageId.toString(), ereignisse, eigene));
            }
        }
        return new DingMeldungDto.Liste(out);
    }

    /** Was eine Zeile ab Werk ohne Anlage in "Das melden wir" heißt: ihr Ereignis und ihr Zähler oder Ziel. */
    public record Zeile(String ereignis, String ding) {}

    public Map<UUID, Zeile> zeilenOhneAnlage(List<RegelMitSchalter> regeln) {
        Map<String, String> namen = dinge.ohneAnlage().stream()
                .collect(java.util.stream.Collectors.toMap(Dinge.Teil::ding, Dinge.Teil::name));
        Map<UUID, Zeile> out = new LinkedHashMap<>();
        for (RegelMitSchalter r : regeln) {
            for (Fertigmeldungen.Ereignis e : Fertigmeldungen.ALLE) {
                if (!passt(r.regel(), e) || !r.regel().bezug().hasNonNull(e.ding())) {
                    continue;
                }
                String name = namen.get(Dinge.schluessel(e.ding(), r.regel().bezug().path(e.ding()).asText()));
                if (name != null) {
                    out.put(r.regel().id(), new Zeile(e.name(), name));
                }
            }
        }
        return out;
    }

    public DingMeldungDto.Ding eines(String ding, UUID anlageId) {
        return liste(anlageId).dinge().stream().filter(d -> d.ding().equals(ding)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Dieses Ding gibt es nicht."));
    }

    @Transactional
    public DingMeldungDto.Ding aendern(String ding, String ereignis, DingMeldungDto.Aendern anfrage,
            Benutzer aufrufer, Instant jetzt) {
        if (anfrage == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Anfrage fehlt");
        }
        String art = Dinge.art(ding);
        UUID anlageId = anlage(art, anfrage.anlage());
        if (anlageId != null) {
            geltungsbereich.requireSite(anlageId);
        }
        Dinge.Teil teil = alle(anlageId).stream().filter(t -> t.ding().equals(ding)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Dieses Ding gibt es nicht."));
        // Was die Abfrage dem Kunden nicht zeigt, lässt sich auch nicht ändern.
        boolean gezeigt = eines(ding, anlageId).ereignisse().stream().anyMatch(x -> x.ereignis().equals(ereignis));
        Fertigmeldungen.Ereignis e = Fertigmeldungen.ereignis(art, ereignis);
        if (e == null || !gezeigt) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Dieses Ereignis gibt es hier nicht.");
        }
        if (anfrage.wartezeitS() != null && anfrage.wartezeitS() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Die Wartezeit darf nicht negativ sein.");
        }
        WerteKatalog.Eintrag eintrag = katalog.eintrag(e.wertart());
        Ziel ziel = ziel(eintrag, teil, anlageId);
        // Ohne Daten dieses Dings träfe jede Änderung die gemeinsame Regel der anderen.
        if (ziel.grund() != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, ziel.grund());
        }
        boolean einschalten = Boolean.TRUE.equals(anfrage.an());
        String grund = dienst.nichtVerfuegbar(eintrag);
        if (einschalten && grund != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, grund);
        }
        boolean fassung = anfrage.wartezeitS() != null || anfrage.wichtigkeit() != null
                || anfrage.empfaenger() != null || anfrage.grenze() != null;
        RegelMitSchalter eigene = regel(repo.alleRegeln(), e, teil, anlageId, ziel.schluessel());
        if (!fassung && (anfrage.an() == null || eigene == null && !einschalten)) {
            return eines(ding, anlageId);
        }
        UUID id;
        if (eigene == null) {
            id = anlegen(e, eintrag, ziel, teil, anlageId, anfrage.grenze());
        } else if (ziel.schluessel() != null && !eigene.regel().bezug().hasNonNull("ding")) {
            id = abzweigen(eigene.regel().id(), anlageId, ziel.schluessel());
        } else {
            id = eigene.regel().id();
        }
        if (fassung) {
            UeberwachungZeile r = repo.einzelneRegel(id).orElseThrow();
            ObjectNode bedingung = r.bedingung().deepCopy();
            if (anfrage.wartezeitS() != null) {
                bedingung.put("dauer_s", anfrage.wartezeitS());
            }
            if (anfrage.grenze() != null) {
                String feld = grenzFeld(bedingung);
                if (!bedingung.has(feld)) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                            "Dieses Ereignis hat keine Grenze.");
                }
                if (bedingung.has("rueckkehr")) {
                    double abstand = bedingung.path("rueckkehr").asDouble() - bedingung.path(feld).asDouble();
                    bedingung.put("rueckkehr", anfrage.grenze() + abstand);
                }
                bedingung.put(feld, anfrage.grenze());
            }
            anlegen.aendern(id, new UeberwachungDto.Aendern(bedingung,
                    anfrage.wichtigkeit() != null ? anfrage.wichtigkeit() : r.schwere(), r.name(),
                    anfrage.empfaenger(), null), aufrufer, jetzt);
        }
        if (anfrage.an() != null) {
            anlegen.schalten(id, anfrage.an(), aufrufer, jetzt);
        }
        return eines(ding, anlageId);
    }

    /**
     * @param schluessel unter welchem Ding die eigene Zeile läuft; {@code null}, wenn die Regel der Anlage (oder des
     *                   Zählers) selbst die des Dings ist
     * @param grund      warum dieses Ding das Ereignis nicht hat
     */
    private record Ziel(String schluessel, String grund) {}

    private Ziel ziel(WerteKatalog.Eintrag eintrag, Dinge.Teil teil, UUID anlageId) {
        if (anlageId == null) {
            return new Ziel(null, null);
        }
        List<Dinge.Teil> teile = dinge.teile(eintrag, anlageId);
        if (teile.isEmpty()) {
            return new Ziel(null, null);
        }
        return teile.stream().filter(t -> t.ist(teil.ding())).findFirst().map(t -> new Ziel(t.ding(), null))
                .orElse(new Ziel(null, "Von diesem Gerät kommen dafür keine Daten."));
    }

    private DingMeldungDto.Ereignis ereignis(Fertigmeldungen.Ereignis e, Dinge.Teil teil, UUID anlageId,
            List<RegelMitSchalter> regeln, Map<String, String> namen) {
        WerteKatalog.Eintrag eintrag = katalog.eintrag(e.wertart());
        Ziel ziel = ziel(eintrag, teil, anlageId);
        String grund = ziel.grund() != null ? ziel.grund() : dienst.nichtVerfuegbar(eintrag);
        RegelMitSchalter r = ziel.grund() != null ? null : regel(regeln, e, teil, anlageId, ziel.schluessel());
        if (r == null) {
            Double grenze = anlageId == null ? e.schwelle() : dienst.schwelleVorgabe(anlageId, e);
            return new DingMeldungDto.Ereignis(e.ereignis(), e.name(), false, grund == null, grund,
                    e.wartezeitSekunden(), e.wichtigkeit(), rollenAbWerk(), grenze, null);
        }
        UeberwachungDto dto = UeberwachungAnlegenService.listenDto(r.regel(), r.aktiv(), namen);
        var schwelle = r.regel().bedingung().get(grenzFeld(r.regel().bedingung()));
        return new DingMeldungDto.Ereignis(e.ereignis(), e.name(), r.aktiv() && grund == null, grund == null, grund,
                r.regel().bedingung().path("dauer_s").asInt(0), r.regel().schwere(), dto.empfaenger(),
                schwelle == null ? null : schwelle.asDouble(), r.regel().id().toString());
    }

    /** Unter welchem Namen eine Bedingung ihre Grenze führt: der Vergleich mit der Vorperiode in Prozent. */
    private static String grenzFeld(com.fasterxml.jackson.databind.JsonNode bedingung) {
        return bedingung.has("schwelle_prozent") ? "schwelle_prozent" : "schwelle";
    }

    /** Die eigene Zeile des Dings, sonst die der Anlage; {@code null}, wenn es keine gibt. */
    private static RegelMitSchalter regel(List<RegelMitSchalter> regeln, Fertigmeldungen.Ereignis e, Dinge.Teil teil,
            UUID anlageId, String schluessel) {
        RegelMitSchalter geteilt = null;
        for (RegelMitSchalter r : regeln) {
            if (!passt(r.regel(), e)) {
                continue;
            }
            var bezug = r.regel().bezug();
            if (anlageId == null) {
                if (Dinge.kennung(teil.ding()).equals(bezug.path(Dinge.art(teil.ding())).asText(null))) {
                    return r;
                }
            } else if (anlageId.toString().equals(bezug.path("anlage").asText(null))) {
                String ding = bezug.path("ding").asText(null);
                if (ding == null) {
                    geteilt = r;
                } else if (ding.equals(schluessel) || teil.ist(ding)) {
                    return r;
                }
            }
        }
        return geteilt;
    }

    private static boolean passt(UeberwachungZeile r, Fertigmeldungen.Ereignis e) {
        return "ab_werk".equals(r.herkunft()) && r.wertart().equals(e.wertart())
                && Fertigmeldungen.bedingungsart(e).equals(r.bedingung().path("art").asText(null));
    }

    /** Legt das Ereignis ausgeschaltet an; Wahl und Rechte-Prüfung folgen über die gewöhnlichen Wege. */
    private UUID anlegen(Fertigmeldungen.Ereignis e, WerteKatalog.Eintrag eintrag, Ziel ziel, Dinge.Teil teil,
            UUID anlageId, Double grenze) {
        Double schwelle = grenze != null || anlageId == null ? grenze : dienst.schwelleVorgabe(anlageId, e);
        boolean mitGrenze = e.bedingung() == Fertigmeldungen.Bedingung.UNTER
                || e.bedingung() == Fertigmeldungen.Bedingung.UEBER;
        if (mitGrenze && schwelle == null && e.schwelle() == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Dafür braucht es eine Grenze.");
        }
        ObjectNode bezug = JSON.createObjectNode();
        UUID standortId;
        if (anlageId == null) {
            String art = Dinge.art(teil.ding());
            UUID id = UUID.fromString(Dinge.kennung(teil.ding()));
            bezug.put(art, id.toString());
            standortId = standort(art, id);
        } else {
            bezug.put("anlage", anlageId.toString());
            if (ziel.schluessel() != null) {
                bezug.put("ding", ziel.schluessel());
            }
            standortId = repo.standortHeute(anlageId);
        }
        UUID id = repo.seedEreignis(standortId, eintrag.name(), e.wertart(), bezug.toString(),
                Fertigmeldungen.bedingung(e, eintrag, schwelle), e.wichtigkeit(),
                UeberwachungRepository.EMPFAENGER_AB_WERK, false);
        if (id == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Diese Meldung gibt es schon.");
        }
        return id;
    }

    private UUID standort(String art, UUID id) {
        return switch (art) {
            case Fertigmeldungen.MESSSTELLE ->
                    orte.standortVonMessstelle(id, LocalDate.now(HistoryRange.ZONE)).orElse(null);
            case Fertigmeldungen.KENNZAHL -> kennzahlen.eine(id).standortId();
            default -> energieziele.eines(id).standortId();
        };
    }

    /** Das Ding bekommt seine eigene Zeile und nimmt seinen Stand samt offener Meldung mit. */
    private UUID abzweigen(UUID vorlage, UUID anlageId, String schluessel) {
        UUID id = repo.kopiereFuerDing(vorlage, schluessel);
        String kennung = WerteLeser.Bezug.ding(anlageId, schluessel).kennung();
        InstanzZeile stand = repo.instanz(vorlage, kennung);
        repo.instanzKopieren(vorlage, id, kennung);
        if (stand.offenerAlarm() != null) {
            repo.alarmUmhaengen(stand.offenerAlarm(), id, kennung);
        }
        repo.instanzLoeschen(vorlage, kennung);
        return id;
    }

    private static UUID anlage(String art, String anlage) {
        if (Fertigmeldungen.MESSSTELLE.equals(art) || Fertigmeldungen.KENNZAHL.equals(art)
                || Fertigmeldungen.ENERGIEZIEL.equals(art)) {
            return null;
        }
        try {
            return UUID.fromString(anlage);
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "anlage fehlt");
        }
    }

    private List<Dinge.Teil> alle(UUID anlageId) {
        if (anlageId == null) {
            return sichtbareOhneAnlage();
        }
        List<Dinge.Teil> out = new ArrayList<>(dinge.boxen(anlageId));
        out.addAll(dinge.wechselrichter(anlageId));
        out.addAll(dinge.speicher(anlageId));
        out.addAll(dinge.wallboxen(anlageId));
        List<Dinge.Teil> motoren = dinge.motoren(anlageId);
        out.addAll(motoren);
        if (!motoren.isEmpty()) {
            out.add(new Dinge.Teil(Fertigmeldungen.GAS, "Gasspeicher"));
        }
        out.add(new Dinge.Teil(Fertigmeldungen.PREIS, "Strompreis"));
        out.add(new Dinge.Teil(Fertigmeldungen.NETZ, "Netzanschluss"));
        if (dinge.hatDirektvermarktung(anlageId)) {
            out.add(new Dinge.Teil(Fertigmeldungen.DIREKTVERMARKTUNG, "Direktvermarktung"));
        }
        out.add(new Dinge.Teil(Fertigmeldungen.ANLAGE, "Anlage"));
        return out;
    }

    /** Zähler, Kennzahlen und Energieziele, die der Aufrufer auch auf ihren eigenen Wegen sähe. */
    private List<Dinge.Teil> sichtbareOhneAnlage() {
        var lesbareKennzahlen = kennzahlen.liste().kennzahlen().stream().map(k -> k.id())
                .collect(java.util.stream.Collectors.toSet());
        var lesbareZiele = energieziele.liste(List.of(), null, null).energieziele().stream()
                .filter(z -> lesbareKennzahlen.contains(z.kennzahl().id())).map(z -> z.id())
                .collect(java.util.stream.Collectors.toSet());
        return dinge.ohneAnlage().stream().filter(t -> {
            UUID id = UUID.fromString(Dinge.kennung(t.ding()));
            return switch (Dinge.art(t.ding())) {
                // Die Regel eines Zählers ohne Standort gilt unternehmensweit. Wer nur einen Standort hat, sähe sie
                // als "aus" und könnte sie nicht schalten.
                case Fertigmeldungen.MESSSTELLE -> rechte.lesbar(RechtZiel.MESSSTELLE, id)
                        && (repo.unternehmensweit() || standort(Fertigmeldungen.MESSSTELLE, id) != null);
                case Fertigmeldungen.KENNZAHL -> lesbareKennzahlen.contains(id);
                default -> lesbareZiele.contains(id);
            };
        }).toList();
    }

    /** Was kein Ereignis eines Dings ist, je Ding, zu dem sein Bezug gehört - sonst an der Anlage. */
    private Map<String, List<UeberwachungDto>> weitere(List<RegelMitSchalter> regeln, UUID anlageId,
            Map<String, String> namen) {
        Map<String, List<UeberwachungDto>> out = new LinkedHashMap<>();
        List<String> komponenten = anlageId == null ? List.of()
                : java.util.stream.Stream.concat(dinge.wechselrichter(anlageId).stream(),
                        dinge.speicher(anlageId).stream()).map(t -> Dinge.kennung(t.ding())).toList();
        for (RegelMitSchalter r : regeln) {
            UeberwachungZeile regel = r.regel();
            if (Fertigmeldungen.ALLE.stream().anyMatch(e -> passt(regel, e))) {
                continue;
            }
            var bezug = regel.bezug();
            String schluessel = null;
            if (anlageId == null) {
                for (String art : List.of(Fertigmeldungen.MESSSTELLE, Fertigmeldungen.KENNZAHL,
                        Fertigmeldungen.ENERGIEZIEL)) {
                    if (bezug.hasNonNull(art)) {
                        schluessel = Dinge.schluessel(art, bezug.path(art).asText());
                    }
                }
            } else if (anlageId.toString().equals(bezug.path("anlage").asText(null))) {
                schluessel = bezug.path("ding").asText(Fertigmeldungen.ANLAGE);
            } else if (bezug.hasNonNull("alle") && dienst.betrifftAnlage(regel, anlageId)) {
                WerteKatalog.Eintrag eintrag = katalog.eintrag(regel.wertart());
                List<Dinge.Teil> teile = eintrag == null ? List.of() : dinge.teile(eintrag, anlageId);
                if (teile.isEmpty()) {
                    schluessel = Fertigmeldungen.ANLAGE;
                } else {
                    var dto = mitGrund(r, namen);
                    teile.forEach(t -> out.computeIfAbsent(t.ding(), k -> new ArrayList<>()).add(dto));
                }
            } else if (bezug.hasNonNull("komponente")) {
                String komponente = bezug.path("komponente").asText();
                if (komponenten.contains(komponente)) {
                    schluessel = Dinge.schluessel(Fertigmeldungen.WECHSELRICHTER, komponente);
                } else if (anlageId.equals(repo.anlageDerKomponente(UUID.fromString(komponente)))) {
                    schluessel = Fertigmeldungen.ANLAGE;
                }
            }
            if (schluessel != null) {
                out.computeIfAbsent(schluessel, k -> new ArrayList<>())
                        .add(mitGrund(r, namen));
            }
        }
        return out;
    }

    /** Eine eigene oder ältere Regel mit demselben Grund, den {@code GET /regeln} nennt. */
    private UeberwachungDto mitGrund(RegelMitSchalter r, Map<String, String> namen) {
        UeberwachungZeile regel = r.regel();
        return UeberwachungAnlegenService.listenDto(regel, r.aktiv(), namen)
                .mitNichtVerfuegbar(dienst.ruhtGrund(regel.herkunft(), regel.wertart()));
    }

    private static List<UeberwachungDto.EmpfaengerAnzeige> rollenAbWerk() {
        try {
            List<UeberwachungDto.EmpfaengerAnzeige> out = new ArrayList<>();
            JSON.readTree(UeberwachungRepository.EMPFAENGER_AB_WERK).forEach(
                    r -> out.add(new UeberwachungDto.EmpfaengerAnzeige(null, r.path("rolle").asText(), null)));
            return out;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
