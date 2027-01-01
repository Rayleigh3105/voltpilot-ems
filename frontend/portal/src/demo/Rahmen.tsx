/** Leiste oben und Hinweis unten - alles, was die Demo dem Portal hinzufügt. */
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { fuehrung } from './fuehrung';
import { adresse, anfrageAdresse, blendeHinweiseAus, hinweiseAus } from './sitzung';
import type { Welt } from './welten';

const NAME_DER_KACHEL: Record<Welt['kachel'], string> = { zuhause: 'Zuhause', betrieb: 'Betrieb', erzeuger: 'Erzeuger', viele: 'Viele Anlagen' };

const pfad = (hash: string) => hash.split('?')[0].replace(/\/$/, '');

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    // Das Portal ersetzt manche Adressen ohne `hashchange`; der Takt holt sie nach.
    const lies = () => setHash(location.hash);
    window.addEventListener('hashchange', lies);
    window.addEventListener('popstate', lies);
    const takt = window.setInterval(lies, 400);
    return () => {
      window.removeEventListener('hashchange', lies);
      window.removeEventListener('popstate', lies);
      window.clearInterval(takt);
    };
  }, []);
  return hash;
}

function Anfrage({ children, klasse }: { children: ReactNode; klasse?: string }) {
  // Die Adresse entsteht beim Klick: sie nennt die Kacheln, die bis dahin offen waren.
  return (
    <a className={klasse} href={anfrageAdresse()} target="_blank" rel="noopener noreferrer"
      onClick={(e) => { e.currentTarget.href = anfrageAdresse(); }}>{children}</a>
  );
}

function Hinweis({ welt }: { welt: Welt }) {
  const hash = useHash();
  const [aus, setAus] = useState(hinweiseAus);
  const folge = fuehrung(welt);
  const i = folge.findIndex((s) => s.sicht === welt.sicht && pfad(s.hash) === pfad(hash));
  const zeige = aus ? undefined : folge[i]?.zeige;
  useEffect(() => {
    if (!zeige) return;
    // Die Seite lädt ihre Karten erst nach dem Wechsel: warten, bis das Element da ist.
    const warte = new MutationObserver(ruecke);
    function ruecke() {
      const ziel = document.querySelector(zeige!);
      if (!ziel) return;
      warte.disconnect();
      ziel.scrollIntoView({ block: 'center' });
    }
    warte.observe(document.body, { childList: true, subtree: true });
    ruecke();
    return () => warte.disconnect();
  }, [zeige]);
  if (aus || i < 0) return null;
  const weiter = folge[i + 1];
  const gehe = () => {
    if (!weiter) return;
    if (weiter.sicht !== welt.sicht) location.assign(adresse(welt.kachel, weiter.sicht) + weiter.hash);
    else location.hash = weiter.hash;
  };
  return (
    <aside className="demo-hinweis" aria-label="Hinweis zur Demo">
      <small>{NAME_DER_KACHEL[welt.kachel]} · {i + 1} von {folge.length}</small>
      <p>{folge[i].text()}</p>
      <div>
        {weiter ? <Button size="sm" onClick={gehe}>Weiter</Button> : <Anfrage klasse="vp-btn vp-btn--primary vp-btn--sm">Anfrage</Anfrage>}
        <Button size="sm" variant="ghost" onClick={() => { blendeHinweiseAus(); setAus(true); }}>Ausblenden</Button>
      </div>
    </aside>
  );
}

export function Rahmen({ welt, children }: { welt: Welt; children: ReactNode }) {
  const viele = welt.kachel === 'viele';
  return (
    <>
      <div className="demo-leiste" role="region" aria-label="Demo">
        <span className="demo-leiste-text">
          <b>Demo</b>
          <span className="demo-nur-breit"> · {welt.titel}</span>
          <span className={viele ? 'demo-nur-breit' : undefined}> · erfundene Daten</span>
        </span>
        {viele && (
          <span className="demo-sicht" role="group" aria-label="Sicht">
            <a aria-current={welt.sicht === 'alle' ? 'true' : undefined} href={adresse('viele')}>
              <span className="demo-nur-breit">Alle Anlagen</span><span className="demo-nur-schmal">Alle</span>
            </a>
            <a aria-current={welt.sicht === 'kunde' ? 'true' : undefined} href={adresse('viele', 'kunde')}>
              <span className="demo-nur-breit">Kundensicht</span><span className="demo-nur-schmal">Kunde</span>
            </a>
          </span>
        )}
        <a className="demo-knopf" href={adresse(null)}>Auswahl</a>
        <Anfrage klasse="demo-knopf demo-knopf-anfrage">Anfrage</Anfrage>
      </div>
      {children}
      <Hinweis welt={welt} />
    </>
  );
}
