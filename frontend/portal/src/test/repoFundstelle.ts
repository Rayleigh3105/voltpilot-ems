import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(process.cwd(), '../..');

/**
 * Was eine Fundstelle `pfad/datei.json#/a/b` (JSON-Zeiger, RFC 6901) im Repository nennt; `undefined`, wenn es die
 * Stelle nicht gibt. Ein Zeiger statt einer Zeilennummer, weil jede Zeile, die jemand weiter oben in der Zieldatei
 * einfügt, die Nummer verschiebt und den Vertragstest rot macht, obwohl die Zahl stimmt.
 */
export function repoWert(fundstelle: string): unknown {
  const [datei, zeiger] = fundstelle.split('#/');
  let stelle: any = JSON.parse(readFileSync(resolve(REPO, datei), 'utf8'));
  for (const teil of zeiger.split('/')) stelle = stelle?.[teil.replace(/~1/g, '/').replace(/~0/g, '~')];
  return stelle;
}
