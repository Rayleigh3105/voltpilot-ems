const zahlen = (stellen: number) =>
  new Intl.NumberFormat("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
const N = [zahlen(0), zahlen(1), zahlen(2)];

export const z0 = (x: number) => N[0].format(Math.round(x) || 0);
export const z1 = (x: number) => N[1].format(x);
export const z2 = (x: number) => N[2].format(x);
export const eur = (x: number) => `${Math.round(x) < 0 ? "−" : ""}${z0(Math.abs(x))}\u00a0€`;
export const kwh = (x: number) => `${z0(x)}\u00a0kWh`;
/** Tag 0 bis 364 der Rechenreihen, die ein Jahr aus 365 Tagen sind. */
export const tagesname = (jahr: number, tag: number) =>
  new Date(Date.UTC(jahr, 0, 1 + tag)).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
export const datum = (iso: string) => iso.split("-").reverse().join(".");
export const html = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
