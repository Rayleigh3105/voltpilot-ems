package com.voltpilot.api.web;

import com.voltpilot.api.ueberwachung.DingMeldungenService;
import com.voltpilot.api.ueberwachung.ExterneEmpfaengerRepository;
import com.voltpilot.api.ueberwachung.ExterneEmpfaengerService;
import com.voltpilot.api.ueberwachung.ProbelaufService;
import com.voltpilot.api.ueberwachung.UeberwachungAnlegenService;
import com.voltpilot.api.ueberwachung.UeberwachungRepository;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.AlarmZeile;
import com.voltpilot.api.ueberwachung.UeberwachungsService;
import com.voltpilot.api.web.dto.DingMeldungDto;
import com.voltpilot.api.web.dto.MeldungDto;
import com.voltpilot.api.versand.VersandRepository;
import com.voltpilot.api.web.dto.UeberwachungDto;
import com.voltpilot.api.web.dto.ZustellstandDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtPruefung;
import com.voltpilot.api.zugriff.RechtZiel;
import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Das Meldungs-Center (Alerting Scheibe 1, Konzept §6.8, Entscheid 4A): {@code #/meldungen} mit den
 * Reitern Jetzt/Verlauf. Keine eigene Rechte-Prüfung je Zeile - der Standort-Zaun ({@code site_scope}
 * auf {@code alarm}) entscheidet bereits, welche Meldungen die Verbindung überhaupt sieht, wie bei
 * jeder anderen reinen Leseroute dieser Ebene (§6.6 "zweifach gesichert").
 *
 * <p>"Gesehen" (Entscheid 3B) ist keine Quittierungspflicht - wer eine Meldung sieht, darf sie als
 * gesehen markieren; das ändert nur den Verlauf, hält aber den Zustandsübergang nicht auf.
 */
@RestController
@RequestMapping("/api/v1/meldungen")
public class MeldungenController {

    private static final int LIMIT = 200;

    private final UeberwachungRepository repo;
    private final UeberwachungsService dienst;
    private final UeberwachungAnlegenService anlegen;
    private final ProbelaufService probelauf;
    private final ExterneEmpfaengerService externeEmpfaenger;
    private final VersandRepository versand;

    private final DingMeldungenService jeDing;

    public MeldungenController(UeberwachungRepository repo, UeberwachungsService dienst, DingMeldungenService jeDing,
            UeberwachungAnlegenService anlegen, ProbelaufService probelauf,
            ExterneEmpfaengerService externeEmpfaenger, VersandRepository versand) {
        this.versand = versand;
        this.jeDing = jeDing;
        this.repo = repo;
        this.dienst = dienst;
        this.anlegen = anlegen;
        this.probelauf = probelauf;
        this.externeEmpfaenger = externeEmpfaenger;
    }

    @GetMapping
    public MeldungDto.Liste liste(@RequestParam(required = false) String status,
            @RequestParam(required = false) String anlage) {
        boolean verlauf = "verlauf".equals(status);
        List<AlarmZeile> alarme = repo.liste(verlauf, LIMIT).stream()
                .filter(a -> anlage == null || anlage.equals(anlageId(a)))
                .toList();
        var angaben = repo.textAngaben(alarme.stream().map(AlarmZeile::id).toList());
        List<MeldungDto> meldungen = alarme.stream()
                .map(a -> dto(a, angaben.get(a.id())))
                .toList();
        return new MeldungDto.Liste(meldungen);
    }

    /** Höchstens so viele Meldungen fragt eine Anfrage nach ihrem Zustellstand (so viele zeigt auch die Liste). */
    static final int ZUSTELLUNG_HOECHSTENS = LIMIT;

    /**
     * Der Zustellstand je Meldung (Kunden-Alarmierung P4): was mit diesen Meldungen an DIE PERSON ging, die fragt -
     * „Gemeldet: E-Mail 12:34 · Push 12:34“ oder ehrlich „Nicht gesendet: …“. Rechte wie {@link #liste}: keine eigene
     * Prüfung je Zeile, der Standort-Zaun ({@code site_scope} auf {@code alarm}) entscheidet, welche Meldungen die
     * Verbindung sieht; eine unbekannte, fremde oder verborgene Kennung fehlt in der Antwort einfach. Der Mandant kommt
     * aus dem Anmelde-Token, die Person aus {@code sub} - nie aus der Anfrage.
     */
    @GetMapping("/zustellung")
    public ZustellstandDto.Liste zustellung(@RequestParam(name = "ids") List<String> ids, Authentication auth) {
        List<UUID> kennungen;
        try {
            kennungen = ids.stream().flatMap(t -> java.util.Arrays.stream(t.split(","))).map(String::trim)
                    .filter(t -> !t.isEmpty()).map(UUID::fromString).distinct().toList();
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ids sind Kennungen von Meldungen");
        }
        if (kennungen.size() > ZUSTELLUNG_HOECHSTENS) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "höchstens " + ZUSTELLUNG_HOECHSTENS + " Meldungen je Anfrage");
        }
        String sub = auth != null && auth.getPrincipal() instanceof Jwt jwt ? jwt.getSubject()
                : auth == null ? null : auth.getName();
        if (sub == null || sub.isBlank()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        List<AlarmZeile> alarme = repo.alarme(kennungen);
        List<UUID> sichtbar = alarme.stream().map(AlarmZeile::id).toList();
        var heuteSchon = repo.heuteSchonGemeldet(sichtbar);
        var nurImPortal = repo.nurImPortal(sichtbar);
        var schonVorher = repo.schonVorher(sichtbar);
        var zeilen = versand.zustellungen(sub, sichtbar).stream()
                .collect(java.util.stream.Collectors.groupingBy(VersandRepository.Zustellung::alarmId));
        java.util.Map<UUID, String> elternKennzeichen = new java.util.HashMap<>();
        for (AlarmZeile a : alarme) {
            if (a.unterdrueckDurch() != null) {
                elternKennzeichen.put(a.id(), repo.alarm(a.unterdrueckDurch()).map(AlarmZeile::kennzeichen)
                        .orElse(null));
            }
        }
        var belege = belegeJeMeldung(sub, sichtbar);
        List<ZustellstandDto> stand = alarme.stream().map(a -> {
            String still = a.probelauf() ? "probelauf" : a.unterdrueckDurch() != null ? "abhaengig"
                    : nurImPortal.contains(a.id()) ? "alter_ausfall"
                    : schonVorher.contains(a.id()) ? "bestand"
                    : heuteSchon.contains(a.id()) ? "heute_schon" : null;
            List<ZustellstandDto.Weg> wege = zeilen.getOrDefault(a.id(), List.of()).stream()
                    .map(z -> new ZustellstandDto.Weg(z.weg(), z.anlass(), z.zustand(), z.grund(), z.am(),
                            z.versuche()))
                    .toList();
            return new ZustellstandDto(a.id().toString(), still, elternKennzeichen.get(a.id()), wege,
                    belege.getOrDefault(a.id(), List.of()));
        }).toList();
        return new ZustellstandDto.Liste(stand);
    }

    /**
     * Der Beleg je Meldung, Weg und Empfänger: wer die Meldung bekam und wann. Namen aus dem Benutzerspiegel, bei
     * einem gewählten Installateur seine Bezeichnung; eine freie Adresse bleibt namenlos ("Externe Adresse" zeigt
     * das Portal) und eine Adresse steht nie in der Antwort. Wer die Meldung als Vertretung bekam, trägt die Art
     * {@code vertretung} - auch, wenn sie auf anderen Wegen als Empfänger der Regel kam, steht dann eine eigene
     * Zeile je Art, damit "Vertretung 11:05" nicht in der Zeile der Regel-Empfänger verschwindet.
     */
    private java.util.Map<UUID, List<ZustellstandDto.Empfaenger>> belegeJeMeldung(String sub, List<UUID> alarmIds) {
        var alle = versand.zustellungenAlle(alarmIds);
        var personen = alle.stream().filter(z -> !z.extern()).map(z -> z.empfaengerSub())
                .collect(java.util.stream.Collectors.toSet());
        var namen = repo.anzeigenamen(personen);
        var externe = externeEmpfaenger.bezeichnungen(alle.stream().filter(z -> z.extern())
                .map(z -> externeKennung(z.empfaengerSub())).filter(java.util.Objects::nonNull).distinct().toList());
        java.util.Map<UUID, List<ZustellstandDto.Empfaenger>> je = new java.util.LinkedHashMap<>();
        var nachMeldung = alle.stream().collect(java.util.stream.Collectors.groupingBy(
                VersandRepository.ZustellungJeEmpfaenger::alarmId, java.util.LinkedHashMap::new,
                java.util.stream.Collectors.toList()));
        nachMeldung.forEach((alarmId, zeilen) -> {
            var nachEmpfaenger = zeilen.stream().collect(java.util.stream.Collectors.groupingBy(
                    z -> z.empfaengerSub() + "|" + "vertretung".equals(z.anlass()), java.util.LinkedHashMap::new,
                    java.util.stream.Collectors.toList()));
            List<ZustellstandDto.Empfaenger> liste = new java.util.ArrayList<>();
            for (var gruppe : nachEmpfaenger.values()) {
                var erste = gruppe.get(0);
                boolean vertretung = "vertretung".equals(erste.anlass());
                String name;
                String art;
                if (erste.extern()) {
                    var b = externe.get(externeKennung(erste.empfaengerSub()));
                    art = b != null && b.installateur() ? "installateur" : "extern";
                    name = b == null ? null : b.name();
                } else {
                    art = vertretung ? "vertretung" : "person";
                    name = namen.get(erste.empfaengerSub());
                }
                var wege = gruppe.stream().map(z -> new ZustellstandDto.Weg(z.weg(), z.anlass(), z.zustand(),
                        z.grund(), z.am(), z.versuche())).toList();
                liste.add(new ZustellstandDto.Empfaenger(name, art, !erste.extern() && erste.empfaengerSub().equals(sub),
                        wege));
            }
            je.put(alarmId, liste);
        });
        return je;
    }

    /** {@code extern:<Zeile>} aus {@code ExterneEmpfaengerService#benachrichtigen}; {@code null}, wenn es keine ist. */
    private static UUID externeKennung(String empfaengerSub) {
        if (empfaengerSub == null || !empfaengerSub.startsWith("extern:")) {
            return null;
        }
        try {
            return UUID.fromString(empfaengerSub.substring("extern:".length()));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @GetMapping("/zahl")
    public MeldungDto.Zahl zahl() {
        return new MeldungDto.Zahl(repo.ungeseheneZahl(), repo.hatUngeseheneDringende());
    }

    /**
     * Verlauf je Periode als CSV (Entscheid 14A, §6.4 Nr. 8): {@code von}/{@code bis} als ISO-Zeitpunkt
     * (halboffenes Fenster {@code [von, bis)}, dieselbe Form wie {@link com.voltpilot.api.ueberwachung.PeriodenFenster}).
     * Keine eigene Rechte-Prüfung über die Matrix - wie jede andere reine Leseroute dieser Ebene liest
     * sie nur, was der Standort-Zaun ({@code site_scope}) ohnehin zulässt (§6.6 "zweifach gesichert").
     * MX4: dieser Export behauptet nirgends, eine Norm zu erfüllen.
     */
    @GetMapping(value = "/verlauf.csv", produces = "text/csv")
    public ResponseEntity<byte[]> verlaufCsv(@RequestParam String von, @RequestParam String bis) {
        Instant vonZeit;
        Instant bisZeit;
        try {
            vonZeit = Instant.parse(von);
            bisZeit = Instant.parse(bis);
        } catch (java.time.format.DateTimeParseException e) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "von/bis brauchen einen ISO-Zeitpunkt");
        }
        byte[] datei = com.voltpilot.api.ueberwachung.MeldungenCsv.datei(repo.verlaufJePeriode(vonZeit, bisZeit));
        return ResponseEntity.ok()
                .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=meldungen-verlauf.csv")
                .contentType(org.springframework.http.MediaType.parseMediaType("text/csv;charset=UTF-8"))
                .body(datei);
    }

    /**
     * Die Meldungen je Ding: mit {@code anlage} deren Geräte, Preis, Netz und Anlage, ohne sie Zähler, Kennzahlen und
     * Energieziele.
     */
    @GetMapping("/dinge")
    public DingMeldungDto.Liste dinge(@RequestParam(required = false) UUID anlage) {
        return jeDing.liste(anlage);
    }

    @GetMapping("/dinge/{ding}")
    public DingMeldungDto.Ding ding(@PathVariable String ding, @RequestParam(required = false) UUID anlage) {
        return jeDing.eines(ding, anlage);
    }

    /**
     * Ein Ereignis eines Dings an- oder ausschalten und Wartezeit, Wichtigkeit, Empfänger oder Grenze ändern. Recht
     * wie bei jeder Regel - die genaue Prüfung steht in {@link UeberwachungAnlegenService#aendern} und
     * {@link UeberwachungAnlegenService#schalten} ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @PutMapping("/dinge/{ding}/{ereignis}")
    @Recht(value = {"ueberwachung.eigene", "ueberwachung.verwalten"}, ziel = RechtZiel.DIENST)
    public DingMeldungDto.Ding dingAendern(@PathVariable String ding, @PathVariable String ereignis,
            @RequestBody DingMeldungDto.Aendern anfrage) {
        return jeDing.aendern(ding, ereignis, anfrage, aufruferOderVerboten(), Instant.now());
    }

    /**
     * Die Regeln des Kundenbereichs, ab Werk und eigene gemeinsam (§6.8) - seit Kunden-Alarmierung P3 auch die
     * ausgeschalteten ({@code aktiv = false}), mit Bedingung, Empfängern und Fassung: die Liste "Das melden wir"
     * zeigt je Zeile Wartezeit und Empfänger und schaltet sie an und aus.
     */
    @GetMapping("/regeln")
    public UeberwachungDto.Liste regeln() {
        List<UeberwachungRepository.RegelMitSchalter> regeln = repo.alleRegeln();
        var vertretungen = repo.vertretungen();
        var namen = repo.anzeigenamen(regeln.stream()
                .flatMap(r -> java.util.stream.Stream.concat(
                        UeberwachungAnlegenService.personen(r.regel().empfaenger()).stream(),
                        vertretungen.get(r.regel().id()) == null ? java.util.stream.Stream.<String>empty()
                                : UeberwachungAnlegenService.personen(vertretungen.get(r.regel().id()).vertretung())
                                        .stream()))
                .collect(java.util.stream.Collectors.toSet()));
        var zeilen = jeDing.zeilenOhneAnlage(regeln);
        List<UeberwachungDto> liste = regeln.stream()
                .map(r -> UeberwachungAnlegenService.mitVertretung(
                        UeberwachungAnlegenService.listenDto(r.regel(), r.aktiv(), namen),
                        vertretungen.get(r.regel().id()), namen)
                        .mitNichtVerfuegbar(dienst.ruhtGrund(r.regel().herkunft(), r.regel().wertart())))
                .map(dto -> {
                    var zeile = zeilen.get(UUID.fromString(dto.id()));
                    return zeile == null ? dto : dto.mitZeile(zeile.ereignis(), zeile.ding());
                })
                .toList();
        return new UeberwachungDto.Liste(liste);
    }

    /**
     * Eine Überwachung ändern (Kunden-Alarmierung P3, Konzept B8): die ganze neue Fassung aus Bedingung, Schwere,
     * Name, wahlweise Empfängern und Probelauf; Wertart und Bezug bleiben. Offene Meldungen der Regel schließen mit
     * {@code regel_geaendert}. Recht wie beim Anlegen - die genaue Prüfung steht in
     * {@link UeberwachungAnlegenService#aendern} ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @PutMapping("/regeln/{id}")
    @Recht(value = {"ueberwachung.eigene", "ueberwachung.verwalten"}, ziel = RechtZiel.DIENST)
    public UeberwachungDto aendern(@PathVariable UUID id, @RequestBody UeberwachungDto.Aendern anfrage) {
        return anlegen.aendern(id, anfrage, aufruferOderVerboten(), Instant.now());
    }

    /**
     * Vertretung und Frist einer Überwachung: eine dringende Meldung, die nach der Frist niemand als gesehen markiert
     * hat, geht einmal an die Vertretung. Recht: immer {@code ueberwachung.verwalten} - die genaue Prüfung steht in
     * {@link UeberwachungAnlegenService#vertretungSetzen} ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @PutMapping("/regeln/{id}/vertretung")
    @Recht(value = "ueberwachung.verwalten", ziel = RechtZiel.DIENST)
    public UeberwachungDto vertretung(@PathVariable UUID id, @RequestBody UeberwachungDto.Vertretung anfrage) {
        return anlegen.vertretungSetzen(id, anfrage, aufruferOderVerboten(), Instant.now());
    }

    /**
     * Eine Überwachung an- oder ausschalten (Kunden-Alarmierung P3: "Das melden wir" als Schalter), auch eine ab
     * Werk. Ausschalten schließt offene Meldungen mit {@code regel_geaendert}. Recht wie beim Anlegen - die genaue
     * Prüfung steht in {@link UeberwachungAnlegenService#schalten} ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @PutMapping("/regeln/{id}/aktiv")
    @Recht(value = {"ueberwachung.eigene", "ueberwachung.verwalten"}, ziel = RechtZiel.DIENST)
    public UeberwachungDto schalten(@PathVariable UUID id, @RequestBody UeberwachungDto.Schalten anfrage) {
        if (anfrage == null || anfrage.aktiv() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "aktiv ist ein Pflichtfeld.");
        }
        return anlegen.schalten(id, anfrage.aktiv(), aufruferOderVerboten(), Instant.now());
    }

    /**
     * "Jetzt scharf schalten" (§6.8 Entwurf 1, per Tipper statt nach 30 Tagen) - beendet den
     * Probelauf einer eigenen Regel. Recht wie beim Anlegen: {@code ueberwachung.eigene}, wenn die
     * Regel nur die anlegende Person selbst benachrichtigt, sonst {@code ueberwachung.verwalten}.
     */
    @PostMapping("/regeln/{id}/scharf")
    @Recht(value = {"ueberwachung.eigene", "ueberwachung.verwalten"}, ziel = RechtZiel.DIENST)
    public UeberwachungDto scharfSchalten(@PathVariable UUID id) {
        var aufrufer = RechtPruefung.aufrufer()
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN));
        return anlegen.scharfSchalten(id, aufrufer, Instant.now());
    }

    /**
     * "Was diese Regel in den letzten 30 Tagen gemeldet hätte" (§6.4, §6.8 Entwurf 1) - die
     * Vorschau im Blatt, BEVOR eine Person "Überwachung starten" tippt. Keine eigene Rechte-Prüfung
     * über die Matrix (wie jede andere reine Leseroute dieser Ebene) - {@link ProbelaufService}
     * prüft den Standort-Zaun selbst (Geltungsbereich.requireSite), bevor sie überhaupt liest.
     */
    @PostMapping("/regeln/probelauf")
    public com.voltpilot.api.web.dto.ProbelaufDto probelauf(@RequestBody UeberwachungDto.Anlegen entwurf) {
        return probelauf.vorschau(entwurf, Instant.now());
    }

    /**
     * "Vom Wert zur fertigen Regel: drei Taps" (Alerting Scheibe 2, §6.8): eine eigene Überwachung
     * anlegen. Recht: {@code ueberwachung.eigene} (nur sich selbst benachrichtigen) oder
     * {@code ueberwachung.verwalten} (andere Personen oder Rollen) an der Geltung der Anlage - die
     * genaue Prüfung steht in {@link UeberwachungAnlegenService} ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @PostMapping("/regeln")
    @Recht(value = {"ueberwachung.eigene", "ueberwachung.verwalten"}, ziel = RechtZiel.DIENST)
    public ResponseEntity<UeberwachungDto> anlegen(@RequestBody UeberwachungDto.Anlegen anfrage) {
        var aufrufer = RechtPruefung.aufrufer()
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN));
        UeberwachungDto neu = anlegen.anlegen(anfrage, aufrufer, Instant.now());
        return ResponseEntity.created(URI.create("/api/v1/meldungen/regeln/" + neu.id())).body(neu);
    }

    /**
     * Löschen (Abnahme-Befund aus Produktion: "wie kann ich diese denn wieder löschen?") - Soft-Delete
     * einer eigenen Regel, der Verlauf bleibt erhalten (Entscheid 3B). Offene Alarme/Meldungen der
     * Regel werden dabei geschlossen. Dasselbe Rechte-Muster wie beim Anlegen/Scharfschalten -
     * {@code ueberwachung.eigene}/{@code ueberwachung.verwalten} anhand der GESPEICHERTEN Empfänger
     * der Regel, die genaue Prüfung steht in {@link UeberwachungAnlegenService#loeschen}
     * ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @DeleteMapping("/regeln/{id}")
    @Recht(value = {"ueberwachung.eigene", "ueberwachung.verwalten"}, ziel = RechtZiel.DIENST)
    public ResponseEntity<Void> loeschen(@PathVariable UUID id) {
        var aufrufer = aufruferOderVerboten();
        anlegen.loeschen(id, aufrufer, Instant.now());
        return ResponseEntity.noContent().build();
    }

    // --------------------------------------------------------------------- Externe Empfänger (Alerting Scheibe 6, Entscheid 11B)

    /** Entweder eine freie {@code email} oder ein gewählter {@code installateur} (Kennung aus {@code /installateure}). */
    public record ExterneEmpfaengerAnfrage(String email, String installateur) {}

    /** {@code bezeichnung}: Anzeigename eines gewählten Installateurs, sonst {@code null}. */
    public record ExterneEmpfaengerDto(String id, String email, boolean bestaetigt, boolean aktiv,
            java.time.Instant erstelltAm, String bezeichnung, boolean installateur) {
        static ExterneEmpfaengerDto aus(ExterneEmpfaengerRepository.ExternerEmpfaenger e,
                ExterneEmpfaengerRepository.Bezeichnung b) {
            return new ExterneEmpfaengerDto(e.id().toString(), e.email(), e.bestaetigt(), e.aktiv(), e.erstelltAm(),
                    b == null ? null : b.name(), b != null && b.installateur());
        }
    }

    /** Ein wählbarer Installateur: Kennung zum Wählen und Anzeigename - nie seine Adresse. */
    public record InstallateurDto(String id, String name) {}

    @GetMapping("/regeln/{id}/externe-empfaenger")
    public List<ExterneEmpfaengerDto> externeEmpfaenger(@PathVariable UUID id) {
        var aufrufer = aufruferOderVerboten();
        var eigene = externeEmpfaenger.eigene(id, aufrufer, Instant.now());
        var bezeichnungen = externeEmpfaenger.bezeichnungenDerRegel(id);
        return eigene.stream().map(e -> ExterneEmpfaengerDto.aus(e, bezeichnungen.get(e.id()))).toList();
    }

    /**
     * Die Installateure dieser Anlage, die als Empfänger wählbar sind (Partner-Konten mit Installateur-Zugriff am
     * Standort der Regel). Recht wie das Eintragen einer Adresse - die genaue Prüfung steht in
     * {@link ExterneEmpfaengerService#installateure}.
     */
    @GetMapping("/regeln/{id}/installateure")
    public List<InstallateurDto> installateure(@PathVariable UUID id) {
        return externeEmpfaenger.installateure(id, aufruferOderVerboten(), Instant.now()).stream()
                .map(i -> new InstallateurDto(i.sub(), i.name())).toList();
    }

    /**
     * Entscheid 11B: freie externe E-Mail-Empfänger NUR mit Bestätigung - der Aufruf reiht nur die
     * Anfrage ein. Recht: IMMER {@code ueberwachung.verwalten} (ein externer Empfänger ist nie "nur
     * ich selbst") - die genaue Prüfung steht in {@link ExterneEmpfaengerService}
     * ({@code RechtRoutenArchitekturTest.DIENST}).
     */
    @PostMapping("/regeln/{id}/externe-empfaenger")
    @Recht(value = "ueberwachung.verwalten", ziel = RechtZiel.DIENST)
    public ResponseEntity<ExterneEmpfaengerDto> externenEmpfaengerHinzufuegen(@PathVariable UUID id,
            @RequestBody ExterneEmpfaengerAnfrage anfrage) {
        boolean installateur = anfrage.installateur() != null && !anfrage.installateur().isBlank();
        boolean adresse = anfrage.email() != null && !anfrage.email().isBlank();
        if (installateur == adresse) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Entweder email oder installateur, nicht beides und nicht keins.");
        }
        var aufrufer = aufruferOderVerboten();
        try {
            var neu = installateur
                    ? externeEmpfaenger.installateurHinzufuegen(id, anfrage.installateur(), aufrufer, Instant.now())
                    : externeEmpfaenger.hinzufuegen(id, anfrage.email(), aufrufer, Instant.now());
            var bezeichnung = externeEmpfaenger.bezeichnungen(List.of(neu.id())).get(neu.id());
            return ResponseEntity.status(HttpStatus.CREATED).body(ExterneEmpfaengerDto.aus(neu, bezeichnung));
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Dieser Empfänger ist schon eingetragen.");
        }
    }

    @DeleteMapping("/regeln/{id}/externe-empfaenger/{empfaengerId}")
    @Recht(value = "ueberwachung.verwalten", ziel = RechtZiel.DIENST)
    public ResponseEntity<Void> externenEmpfaengerEntfernen(@PathVariable UUID id, @PathVariable UUID empfaengerId) {
        var aufrufer = aufruferOderVerboten();
        boolean geaendert = externeEmpfaenger.entfernen(id, empfaengerId, aufrufer, Instant.now());
        if (!geaendert) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.noContent().build();
    }

    /** Öffentlich, ohne Anmeldung - der Link aus der Bestätigungs-Mail (derselbe Vertrag wie {@code ZustellwegController#bestaetigen}). */
    @GetMapping("/externe-empfaenger/bestaetigen")
    public ResponseEntity<Void> externenEmpfaengerBestaetigen(@RequestParam String token) {
        return externeEmpfaenger.bestaetigen(token) ? ResponseEntity.ok().build() : ResponseEntity.status(410).build();
    }

    /** Öffentlich, ohne Anmeldung - der Abbestellen-Link in jeder externen Mail (Entscheid 11B), immer idempotent. */
    @GetMapping("/externe-empfaenger/abbestellen")
    public ResponseEntity<Void> externenEmpfaengerAbbestellen(@RequestParam String token) {
        externeEmpfaenger.abbestellen(token);
        return ResponseEntity.ok().build();
    }

    private static com.voltpilot.api.uems.RechteAbleitung.Benutzer aufruferOderVerboten() {
        return RechtPruefung.aufrufer()
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN));
    }

    /** "Gesehen" (Entscheid 3B): freiwillig, speist nur den Verlauf - keine Quittierungspflicht. */
    @PostMapping("/{id}/gesehen")
    public MeldungDto gesehen(@PathVariable UUID id, Authentication auth) {
        String wer = gesehenName(auth);
        dienst.gesehen(id, wer, Instant.now());
        return repo.alarm(id).map(a -> dto(a, repo.textAngaben(List.of(id)).get(id)))
                .orElseThrow(() -> new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND));
    }

    /**
     * Wer „gesehen“ tippt, steht mit seinem Namen im Verlauf (Kunden-Alarmierung P0): der Aufrufer der Rechte-Ableitung
     * trägt als Namen nur die Kennung, darum zuerst der Name aus dem Token, dann die Anmeldung, zuletzt die Kennung.
     */
    static String gesehenName(Authentication auth) {
        if (auth != null && auth.getPrincipal() instanceof Jwt jwt) {
            for (String claim : List.of("name", "preferred_username")) {
                Object wert = jwt.getClaims().get(claim);
                if (wert != null && !wert.toString().isBlank()) {
                    return wert.toString().trim();
                }
            }
        }
        return RechtPruefung.aufrufer().map(b -> b.name() != null ? b.name() : b.kennung()).orElse("unbekannt");
    }

    private MeldungDto dto(AlarmZeile a, com.voltpilot.api.ueberwachung.UeberwachungRepository.TextAngaben angaben) {
        String anlageId = anlageId(a);
        String anlageName = anlageId == null ? null : repo.anlageName(UUID.fromString(anlageId));
        return new MeldungDto(a.id().toString(), a.kennzeichen(), a.wertart(), a.schwere(), anlageId, anlageName,
                a.standortId() == null ? null : a.standortId().toString(), a.ausgeloestAm(), a.zustand(),
                a.wiederNormalAm(), a.gesehenVon(), a.gesehenAm(), a.erledigtAm(), a.bezugKennung(),
                dienst.textEingabe(a, angaben), a.ueberwachungId().toString());
    }

    /** Jede Ablehnung erreicht die Oberfläche als deutscher {@code {message}}-Körper. */
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Object> handle(ResponseStatusException e) {
        HttpStatus status = HttpStatus.valueOf(e.getStatusCode().value());
        String message = e.getReason() == null ? status.getReasonPhrase() : e.getReason();
        return ResponseEntity.status(status).body(Map.of("message", message));
    }

    private static String anlageId(AlarmZeile a) {
        String[] teile = a.bezugKennung().split(":", 2);
        return teile.length == 2 && "anlage".equals(teile[0]) ? teile[1].split(";", 2)[0] : null;
    }
}
