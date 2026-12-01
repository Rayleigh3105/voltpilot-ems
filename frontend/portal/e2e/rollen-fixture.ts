import { setSelbstauskunft, setTechnikSchalter } from '../src/rollen';
import { rechteSeed } from '../src/test/rollenFixtures';

/**
 * Standalone-Komponenten laden keine Schale: ihre gestellte /me-Antwort ist explizit.
 * `?rechteFall=<Vertragsfall>` wählt einen Fall beim Namen (z. B. `sprung-lena-sieht-alle-standorte`,
 * die Plattform-Administration im Mandantensprung) - sonst der erste Fall der Person `?person=` (Standard JW).
 */
const rechteFrage = new URLSearchParams(location.search);
export const rollenMoment = rechteSeed(rechteFrage.get('person') ?? 'JW', rechteFrage.get('rechteFall') ?? undefined).me;
setSelbstauskunft(rollenMoment);
/**
 * Anlage v1 §6.8 (Scheibe S7): an für jede Bühne, die diese Datei lädt - sie zeigte technische Inhalte
 * bisher allein über die Rolle, ohne den neuen Schalter „Technik" zu kennen; ohne dieses Voreinstellen
 * verschwände das stillschweigend aus Dutzenden Bühnen. `?technik=aus` schaltet ihn ab, wo eine Probe
 * ausdrücklich die Kundinnen-Sicht (Schalter aus) braucht.
 *
 * Als Microtask: diese Datei importiert `import './rollen-fixture'` zumeist GANZ OBEN, vor der
 * eigenen Rollen-/E-Mail-Kür der Bühne (z. B. `help-fixtures.ts` setzt `currentUser().email` erst
 * danach) - der Schlüssel des Schalters hängt an genau dieser E-Mail. Sofort geschrieben läge der
 * Eintrag unter der FALSCHEN (noch leeren) E-Mail; eine Microtask läuft erst, nachdem der
 * synchrone Teil des Bühnen-Skripts (seine eigene Kür) fertig ist.
 */
if (rechteFrage.get('technik') !== 'aus') queueMicrotask(() => setTechnikSchalter(true));
