import { api } from '../src/api';
import { modulAnfrageApi, type KundeSicht, type ModulAnfrage } from '../src/modulAnfrage';

/**
 * Der Kunde mit seiner Basis für die Bühnen von „Interesse melden“ (VOE-156): `tenant-context` meldet die Basis mit
 * durchgesetzten Modulen, und die drei Kunden-Routen sind ein ZUSTANDSBEHAFTETER Stummel mit den Regeln des Servers
 * (nur Buchbares, eine offene Anfrage je Leistung, Ausblenden je Person). `fehlschlag=interesse` lässt „Interesse
 * melden“ scheitern, damit die Bühne den Fehlerweg zeigt.
 */
export function modulKunde(
  basis: 'basis-zuhause' | 'basis-industrie',
  buchbar: string[],
  gebucht: string[] = [],
  // `null` für eine Bühne ohne eigenen Kontext (Einstellungen): die echte Route hätte dort kein Gegenüber.
  vorher: (() => ReturnType<typeof api.tenantContext>) | null = api.tenantContext,
) {
  Object.assign(api, {
    tenantContext: async () => ({
      ...(await vorher?.()),
      segment: basis === 'basis-zuhause' ? 'B2C' : 'CI',
      basis, durchsetzung: true, gebuchteModule: gebucht, buchbareModule: buchbar,
    }),
  });
  const fehlschlag = new URLSearchParams(location.search).get('fehlschlag') === 'interesse';
  let angefragt: ModulAnfrage[] = [];
  let ausgeblendet: string[] = [];
  const sicht = (): KundeSicht => ({ angefragt: structuredClone(angefragt), ausgeblendet: [...ausgeblendet] });
  Object.assign(modulAnfrageApi, {
    sicht: async () => sicht(),
    interesse: async (modul: string) => {
      if (fehlschlag) throw new Error('offline');
      if (!buchbar.includes(modul)) throw new Error('nicht buchbar');
      if (!angefragt.some((a) => a.modul === modul)) {
        angefragt = [...angefragt, {
          id: `a-${modul}`, modul, personName: 'Alex Beispiel', angefragtAm: '2027-01-12T09:30:00Z',
          status: 'angefragt', mailStatus: 'gesendet', mailFehler: null, entschiedenAm: null, entschiedenVon: null,
        }];
      }
      return sicht();
    },
    ausblenden: async (modul: string) => {
      ausgeblendet = [...new Set([...ausgeblendet, modul])];
      return sicht();
    },
  });
}

/**
 * Eine Bühne ohne Paket-Fall: die Seite fragt nach dem Kontext, um zu wissen, ob sie etwas anbieten darf. Ohne diesen
 * Stummel liefe die Frage ins Leere und stünde als Konsolenfehler im Lauf.
 */
export function ohnePaket() {
  Object.assign(api, { tenantContext: async () => ({ durchsetzung: false }) });
}
