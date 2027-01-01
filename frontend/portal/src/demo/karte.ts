/** Das erfundene Kartenbild der Demo: eine Kachel, deren Wege an den Rändern aneinander anschließen. */
import { kartenquelle } from '../kartenquelle';

const KACHEL = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
<rect width="256" height="256" fill="#eef0e6"/>
<path d="M0 0h96v70H0zM150 130h106v80H150z" fill="#dfe9d2"/>
<path d="M120 0h60v56h-60zM20 150h84v66H20z" fill="#e7e2d4"/>
<path d="M0 96C60 80 90 120 128 112s70-34 128-16" fill="none" stroke="#c4dbe8" stroke-width="7"/>
<path d="M0 128h256M112 0v256" fill="none" stroke="#fff" stroke-width="9"/>
<path d="M0 220h112M112 60h144M200 60v68" fill="none" stroke="#fff" stroke-width="4"/>
</svg>`;

export function setzeDemoKarte(): void {
  kartenquelle.url = `data:image/svg+xml,${encodeURIComponent(KACHEL)}`;
  kartenquelle.attribution = 'Karte erfunden';
}
