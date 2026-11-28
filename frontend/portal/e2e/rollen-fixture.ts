import { setSelbstauskunft } from '../src/rollen';
import { rechteSeed } from '../src/test/rollenFixtures';

/**
 * Standalone-Komponenten laden keine Schale: ihre gestellte /me-Antwort ist explizit.
 * `?rechteFall=<Vertragsfall>` wählt einen Fall beim Namen (z. B. `sprung-lena-sieht-alle-standorte`,
 * die Plattform-Administration im Mandantensprung) - sonst der erste Fall der Person `?person=` (Standard JW).
 */
const rechteFrage = new URLSearchParams(location.search);
export const rollenMoment = rechteSeed(rechteFrage.get('person') ?? 'JW', rechteFrage.get('rechteFall') ?? undefined).me;
setSelbstauskunft(rollenMoment);
