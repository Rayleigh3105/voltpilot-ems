// Die Portfolio-Seiten des Referenzunternehmens, die `startansicht.tsx` nicht stellt: Energiemanagement mit Aufgaben,
// Audits, Dokumenten und Mappen, Maßnahmen, Energieziele und die Managementbewertung. Die Antworten kommen aus denselben
// Bühnen-Fixtures wie die Spezifikationen dieser Seiten (`src/test/*Fixtures.ts`); der Klicktest ergänzt nichts Eigenes.
import { api } from '../src/apiVoll';
import { benutzerApi } from '../src/benutzer';
import { keycloak } from '../src/auth';
import { anlagenCheckApi } from '../src/anlagenCheckApi';
import { auditFeststellungBuehne } from '../src/test/auditFeststellungFixtures';
import { ahrenbergEinsaetze, bewertungBuehne } from '../src/test/bewertungFixtures';
import { energiemanagementBuehne } from '../src/test/energiemanagementFixtures';
import { managementbewertungBuehne } from '../src/test/managementbewertungFixtures';
import { mappeBuehne } from '../src/test/mappeFixtures';
import { kontenAhrenberg, massnahmeBuehne } from '../src/test/massnahmeFixtures';
import { abweichungBuehne } from '../src/test/abweichungFixtures';
import { energiezielBuehne } from '../src/test/energiezielFixtures';
import { gasAblesungen } from '../src/test/werteEingabeFixtures';
import { wvLeer } from '../src/test/wiedervorlageFixtures';

export function installIndustrieDaten(): void {
  const person = { kennung: String(keycloak.tokenParsed?.sub ?? 'JW'), name: String(keycloak.tokenParsed?.name ?? 'Jonas Wendlinger') };
  const jetzt = () => new Date().toISOString();
  const tag = jetzt().slice(0, 10);
  // `bewertungBuehne` bringt eine verkürzte Quellenliste mit; die Messstellen-Seite liest die vollständige der Referenzbühne.
  const quellen = api.messstelleQuellen;
  const em = energiemanagementBuehne('ahrenberg', person, jetzt, ahrenbergEinsaetze().map((e) => ({ id: e.id, kennzeichen: e.kennzeichen, name: e.name })));
  Object.assign(api, em.routen, bewertungBuehne('voll', person.kennung, tag), {
    energiemanagementWiedervorlage: async () => ({ ...wvLeer(), stichtag: jetzt() }),
  });
  Object.assign(benutzerApi, { liste: async () => kontenAhrenberg() });
  Object.assign(api, massnahmeBuehne('leer', tag, person.name, { sub: person.kennung }));
  Object.assign(api, auditFeststellungBuehne('leer', person, jetzt, async () => (await api.massnahmen()).massnahmen, { vieraugen: false }).routen);
  Object.assign(api, managementbewertungBuehne('leer', jetzt, {
    name: async (id) => (await api.energiemanagementPersonen()).personen.find((p) => p.id === id)?.name ?? null,
    leitungAm: async (t) => (await api.energiemanagementAufgaben(t)).leitung.map((p) => p.id),
    objekt: async () => null,
  }).routen);
  Object.assign(api, energiezielBuehne('juli', false, person.kennung, person.name), abweichungBuehne('register', tag, person.name), {
    ablesungen: async () => gasAblesungen(),
  });
  // Die Reihenfolge „Schlechteste Erwartung zuerst“ liest eine Quote je Anlage; die erste liegt darunter, die zweite im Plan.
  Object.assign(anlagenCheckApi, {
    quoten: async (ids: readonly string[]) => ({ quoten: ids.map((siteId, i) => ({ siteId, quote: i === 0 ? 0.82 : 1.04, gesamt: i === 0 ? 'weniger' : 'wie_erwartet' })) }),
  });
  const mp = mappeBuehne('leer', jetzt, { name: person.name });
  Object.assign(api, mp.routen);
  Object.assign(benutzerApi, mp.benutzer);
  api.messstelleQuellen = quellen;
}
