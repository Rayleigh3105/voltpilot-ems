/**
 * Einstieg der Demo: erst die Nähte (Netz, Anmeldung, Speicher), dann entweder die erste Seite mit den Kacheln
 * oder das Portal selbst in der gewählten Welt. Die App wird erst nach den Nähten geladen.
 */
import ReactDOM from 'react-dom/client';
import '../../designsystem/tokens/fonts.css';
import '../../designsystem/tokens/colors.css';
import '../../designsystem/tokens/typography.css';
import '../../designsystem/tokens/spacing.css';
import '../../designsystem/tokens/effects.css';
import '../../designsystem/components/core/core.css';
import '../../designsystem/components/shell/shell.css';
import '../index.css';
import './demo.css';
import { setzeDemoKarte } from './karte';
import { installiereNetz } from './netz';
import { oeffne, setzeZurueck, wahlAus } from './sitzung';
import { Startseite } from './Startseite';

const { kachel, sicht } = wahlAus(location.search);
const root = ReactDOM.createRoot(document.getElementById('root')!);

installiereNetz();
setzeDemoKarte();
setzeZurueck();

if (!kachel) {
  root.render(<Startseite />);
} else {
  oeffne(kachel);
  void import('./portal').then((m) => m.zeigePortal(root, kachel, sicht));
}
