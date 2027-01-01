const PFADE = {
  haus: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5.5h4V20"/>',
  betrieb: '<path d="M3 20V10l6 4v-4l6 4V5h6v15z"/><path d="M7 17h1M12 17h1M17 17h1"/>',
  ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  vor: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  datei: '<path d="M12 16V5M7.5 9.5 12 5l4.5 4.5"/><path d="M4 16v3h16v-3"/>',
  auf: '<path d="m6 9 6 6 6-6"/>',
  schutz: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
};
export const symbol = (name: keyof typeof PFADE) =>
  `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${PFADE[name]}</svg>`;
