/**
 * Prüfbühne „Anzeige-Werte gehen nach dem Runden auf" (`flussBilanz.anzeigeWerte`): der Captain-Befund,
 * Anlage „Zuhause“, 28.11.2026 20:13 - Speicher „entlädt 0,4 kW“, Haus „0,5 kW Verbrauch“, obwohl die
 * Bilanz stimmt (0,44 kW Speicher und 0,46 kW Haus runden unabhängig voneinander auseinander).
 *
 * Aufruf: `/e2e/cockpit-fluss-rundung.html?fall=entladen` (der Captain-Fall), `?fall=laden`
 * (Sonnenüberschuss, Speicher lädt UND Einspeisung), `?fall=nacht` (reiner Netzbezug, kein Speicher aktiv),
 * `?fall=einspeisung` (Einspeisung, keine Anlage ohne Speicher).
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import { CockpitHero } from '../src/components/CockpitHero';
import type { LiveSnapshot } from '../src/live';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

const FAELLE: Record<string, LiveSnapshot> = {
  entladen: { pvKw: 0.02, loadKw: 0.46, gridKw: 0.03, battKw: -0.44, socPct: 82, socAt: '2026-11-28T20:13:00Z' },
  laden: { pvKw: 6, loadKw: 1.2, gridKw: -2.3, battKw: 2.5, socPct: 60, socAt: '2026-11-28T20:13:00Z' },
  nacht: { pvKw: 0, loadKw: 0.5, gridKw: 0.5, battKw: 0, socPct: 40, socAt: '2026-11-28T20:13:00Z' },
  einspeisung: { pvKw: 3.0, loadKw: 1.0, gridKw: -2.0, battKw: null, socPct: null, socAt: null },
};
const snapshot = FAELLE[new URLSearchParams(location.search).get('fall') ?? 'entladen'] ?? FAELLE.entladen;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <main style={{ maxWidth: 1120, margin: '0 auto', padding: 16 }}>
    <h1>Zuhause</h1>
    <CockpitHero topology={null} snapshot={snapshot} onOpenSub={() => {}} showRail={false} />
  </main>,
);
