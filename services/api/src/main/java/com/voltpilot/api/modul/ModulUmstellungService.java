package com.voltpilot.api.modul;

import com.voltpilot.api.modul.ModulNutzung.Nutzung;
import java.sql.Array;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Die Karte "Umstellung auf Pakete" der Verwaltung (VOE-156, Teil umstellung): je heutigem Kunden, was er nutzt,
 * was ohne Buchung aufhört und ob entschieden ist; dazu Start und Rücknahme der Durchsetzung. Vor dem Start ändert
 * sich für niemanden etwas: diese Klasse liest nur, außer der Entscheidung "Basis genügt" und dem Schalter.
 *
 * <p>Entschieden ist ein Kunde, wenn er nichts nutzt, was ein Modul trägt (Basis genügt), jedes davon gebucht hat
 * (gebucht) oder die Verwaltung das Ende der übrigen ausdrücklich hingenommen hat. Kommt danach eine weitere Nutzung
 * dazu, deckt die Hinnahme sie nicht: der Kunde steht wieder auf "entscheiden".
 */
@Service
public class ModulUmstellungService {

    public static final String GEBUCHT = "gebucht";
    public static final String BASIS_GENUEGT = "basis-genuegt";
    public static final String ENTSCHEIDEN = "entscheiden";

    public record Kunde(UUID tenantId, String name, String basis, List<Nutzung> nutzung, List<String> ohneBuchung,
            List<String> gebuchteModule, List<String> buchbar, String stand) {
    }

    public record Uebersicht(boolean durchsetzung, boolean umgebung, boolean boxenNeuSenden, Instant gestartetAm,
            String gestartetVon, Instant zurueckgenommenAm, String zurueckgenommenVon, int entschieden, int gesamt,
            boolean startbar, String startSperre, List<Kunde> kunden) {
    }

    private final ModulKatalog katalog;
    private final ModulNutzung nutzung;
    private final ModulBuchungRepository buchungen;
    private final ModulUmstellung umstellung;
    private final ModulProperties einstellungen;
    private final JdbcTemplate jdbc;
    private final Clock uhr;
    private final boolean einspeisegrenzeEigenerWeg;
    private ModulSperre sperre;

    @Autowired
    public ModulUmstellungService(ModulKatalog katalog, ModulNutzung nutzung, ModulBuchungRepository buchungen,
            ModulUmstellung umstellung, ModulProperties einstellungen,
            @Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate,
            @Value("${voltpilot.module.einspeisegrenze-eigener-weg:false}") boolean einspeisegrenzeEigenerWeg) {
        this(katalog, nutzung, buchungen, umstellung, einstellungen, adminJdbcTemplate,
                Clock.system(ModulLage.BETRIEBSZEIT), einspeisegrenzeEigenerWeg);
    }

    ModulUmstellungService(ModulKatalog katalog, ModulNutzung nutzung, ModulBuchungRepository buchungen,
            ModulUmstellung umstellung, ModulProperties einstellungen, JdbcTemplate jdbc, Clock uhr,
            boolean einspeisegrenzeEigenerWeg) {
        this.einspeisegrenzeEigenerWeg = einspeisegrenzeEigenerWeg;
        this.katalog = katalog;
        this.nutzung = nutzung;
        this.buchungen = buchungen;
        this.umstellung = umstellung;
        this.einstellungen = einstellungen;
        this.jdbc = jdbc;
        this.uhr = uhr;
    }

    @Autowired(required = false)
    void setModulSperre(ModulSperre sperre) {
        this.sperre = sperre;
    }

    public Uebersicht uebersicht() {
        ModulUmstellung.Zustand z = umstellung.neuLesen();
        LocalDate heute = LocalDate.now(uhr);
        Map<UUID, List<Nutzung>> nutzungen = nutzung.alle();
        Map<UUID, Set<String>> hingenommen = hingenommen();
        List<Kunde> kunden = new ArrayList<>();
        for (Map.Entry<UUID, String[]> k : kundenListe(nutzungen).entrySet()) {
            UUID id = k.getKey();
            String basis = katalog.basisFuerSegment(k.getValue()[1]).map(ModulKatalog.Basis::id).orElse(null);
            Set<String> gebucht = buchungen.kunde(id, heute).map(ModulBuchungRepository.Kunde::gebucht)
                    .orElse(Set.of());
            Set<String> bekannt = new LinkedHashSet<>();
            gebucht.stream().filter(m -> katalog.modul(m).isPresent()).sorted().forEach(bekannt::add);
            List<Nutzung> nutzt = nutzungen.getOrDefault(id, List.of());
            List<String> offen = nutzt.stream().filter(n -> !gebucht.contains(n.modul())).map(Nutzung::kennung)
                    .toList();
            List<String> buchbar = basis == null ? List.of()
                    : katalog.buchbar(basis, Set.copyOf(bekannt)).stream().map(ModulKatalog.Modul::id).toList();
            kunden.add(new Kunde(id, k.getValue()[0], basis, nutzt, offen, List.copyOf(bekannt), buchbar,
                    stand(nutzt, gebucht, hingenommen.getOrDefault(id, Set.of()))));
        }
        int entschieden = (int) kunden.stream().filter(k -> !ENTSCHEIDEN.equals(k.stand())).count();
        String sperre = startSperre();
        boolean startbar = entschieden == kunden.size() && !z.durchsetzung() && !einstellungen.durchsetzung()
                && sperre == null;
        return new Uebersicht(z.durchsetzung(), einstellungen.durchsetzung(), z.boxenNeuSenden(), z.gestartetAm(),
                z.gestartetVon(), z.zurueckgenommenAm(), z.zurueckgenommenVon(), entschieden, kunden.size(), startbar,
                sperre, List.copyOf(kunden));
    }

    /**
     * Warum Start gesperrt ist, unabhängig von den Entscheidungen; null, wenn nichts im Weg steht. Die Einspeisegrenze
     * kommt heute nur über den Plan des Speicher-Fahrplans zur Box (docs/ausrollen-preis-frist.md); die Durchsetzung
     * darf erst an, wenn sie einen eigenen Weg hat, denn sie darf an keinem Paket hängen.
     */
    private String startSperre() {
        return einspeisegrenzeEigenerWeg ? null
                : "Die Einspeisegrenze erreicht die Box noch nur über den Plan des Speicher-Fahrplans. "
                        + "Start geht erst, wenn sie einen eigenen Weg hat.";
    }

    private static String stand(List<Nutzung> nutzt, Set<String> gebucht, Set<String> hingenommen) {
        if (nutzt.isEmpty()) {
            return BASIS_GENUEGT;
        }
        List<String> offeneModule = nutzt.stream().map(Nutzung::modul).filter(m -> !gebucht.contains(m)).toList();
        if (offeneModule.isEmpty()) {
            return GEBUCHT;
        }
        return hingenommen.containsAll(offeneModule) ? BASIS_GENUEGT : ENTSCHEIDEN;
    }

    /** Die Verwaltung nimmt das Ende dessen hin, was dieser Kunde nutzt und nicht gebucht hat. */
    public Uebersicht basisGenuegt(UUID tenantId, String von) {
        Kunde kunde = uebersicht().kunden().stream().filter(k -> k.tenantId().equals(tenantId)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Kunde nicht in der Umstellung"));
        List<String> modulIds = kunde.nutzung().stream().filter(n -> kunde.ohneBuchung().contains(n.kennung()))
                .map(Nutzung::modul).distinct().toList();
        jdbc.update("INSERT INTO modul_umstellung_entscheidung (tenant_id, hingenommen, entschieden_von)"
                + " VALUES (?, ?::text[], ?) ON CONFLICT (tenant_id) DO UPDATE SET hingenommen = EXCLUDED.hingenommen,"
                + " entschieden_am = now(), entschieden_von = EXCLUDED.entschieden_von",
                tenantId, "{" + String.join(",", modulIds) + "}", von);
        return uebersicht();
    }

    /**
     * Schaltet die Durchsetzung ein, aber nur, wenn jeder Kunde entschieden ist - auch jetzt, nicht nur beim
     * Anzeigen der Karte. 409 sonst, oder wenn sie schon an ist.
     */
    public Uebersicht starten(String von) {
        Uebersicht heute = uebersicht();
        if (heute.durchsetzung() || heute.umgebung()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Die Durchsetzung ist schon eingeschaltet");
        }
        if (heute.startSperre() != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, heute.startSperre());
        }
        if (!heute.startbar()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    (heute.gesamt() - heute.entschieden()) + " Kunden sind noch nicht entschieden");
        }
        if (umstellung.starten(von) == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Die Durchsetzung ist schon eingeschaltet");
        }
        vergessen();
        return uebersicht();
    }

    /** Schaltet sie wieder aus; danach gilt der Stand von vor der Umstellung, und die Boxen bekommen ihn zurück. */
    public Uebersicht zuruecknehmen(String von) {
        if (einstellungen.durchsetzung()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Die Durchsetzung ist in der Umgebung eingeschaltet und lässt sich hier nicht zurücknehmen");
        }
        if (umstellung.zuruecknehmen(von) == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Die Umstellung läuft nicht");
        }
        vergessen();
        return uebersicht();
    }

    private void vergessen() {
        if (sperre != null) {
            sperre.vergessen();
        }
    }

    /** Id zu {Name, Segment} aller nicht beendeten Kunden in der Reihenfolge des Namens. */
    private Map<UUID, String[]> kundenListe(Map<UUID, List<Nutzung>> nutzungen) {
        Map<UUID, String[]> out = new java.util.LinkedHashMap<>();
        jdbc.query("SELECT id, name, segment FROM tenant WHERE (to_jsonb(tenant) ->> 'beendet_am') IS NULL"
                + " ORDER BY lower(name), id", rs -> {
            UUID id = rs.getObject("id", UUID.class);
            if (nutzungen.containsKey(id)) {
                out.put(id, new String[] {rs.getString("name"), rs.getString("segment")});
            }
        });
        return out;
    }

    private Map<UUID, Set<String>> hingenommen() {
        Map<UUID, Set<String>> out = new HashMap<>();
        jdbc.query("SELECT tenant_id, hingenommen FROM modul_umstellung_entscheidung", rs -> {
            Array a = rs.getArray("hingenommen");
            Set<String> ids = new LinkedHashSet<>();
            if (a != null) {
                for (Object o : (Object[]) a.getArray()) {
                    ids.add((String) o);
                }
            }
            out.put(rs.getObject("tenant_id", UUID.class), ids);
        });
        return out;
    }
}
