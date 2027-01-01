import { Icon, type IconName } from '../../designsystem/components/core/Icon';
import wortmarke from '../../designsystem/assets/voltpilot-wordmark.png';
import { adresse } from './sitzung';
import type { KachelId } from './welten';

const KACHEL_TEXTE: readonly { id: KachelId; icon: IconName; titel: string; was: string; wo: string }[] = [
  { id: 'zuhause', icon: 'home', titel: 'Zuhause', was: 'Solar, Speicher und Auto', wo: 'Haus Ulmenrain' },
  { id: 'betrieb', icon: 'building', titel: 'Betrieb', was: 'Lastspitzen und Verbrauch', wo: 'Werk Kupferlohe' },
  { id: 'erzeuger', icon: 'flame', titel: 'Erzeuger', was: 'Biogas, Solarpark und Windpark', wo: 'Amselhof, Distelfeld und Eulenkamm' },
  { id: 'viele', icon: 'layers', titel: 'Viele Anlagen', was: 'Für Installateure und Betreiber', wo: '12 Anlagen auf einen Blick' },
];

export function Startseite() {
  return (
    <main className="demo-start">
      <img className="demo-marke" src={wortmarke} alt="VoltPilot" />
      <h1>Was möchten Sie sich ansehen?</h1>
      <p>Das echte Portal mit erfundenen Anlagen. Ohne Anmeldung.</p>
      <ul className="demo-kacheln">
        {KACHEL_TEXTE.map((k) => (
          <li key={k.id}>
            <a className="demo-kachel" href={adresse(k.id)}>
              <Icon name={k.icon} size={28} />
              <span className="demo-kachel-titel">{k.titel}</span>
              <span>{k.was}</span>
              <span className="demo-kachel-wo">{k.wo}</span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
