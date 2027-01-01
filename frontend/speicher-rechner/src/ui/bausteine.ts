/** HTML-Bausteine. `data-f` benennt ein Element über einen Neuaufbau hinweg, damit der Fokus bleibt. */
import { html } from "./format";
import { symbol } from "./symbole";

export function regler(k: string, titel: string, min: number, max: number, step: number, wert: number, text: string, hinweis = "") {
  return `<div class="feld"><label for="vr-${k}"><span>${titel}</span><output data-o="${k}" aria-hidden="true">${text}</output></label>
<input id="vr-${k}" data-f="${k}" data-r="${k}" type="range" min="${min}" max="${max}" step="${step}" value="${wert}" aria-valuetext="${html(text)}">
${hinweis && `<p class="hin">${hinweis}</p>`}</div>`;
}

export function wahlen(k: string, titel: string, optionen: [string, string][], wert: string, hinweis = "") {
  return `<div class="feld" role="group" aria-label="${html(titel)}"><div class="lab">${titel}</div><div class="seg">${optionen
    .map(([v, t]) => `<button type="button" data-f="${k}-${v}" data-w="${k}" data-v="${v}" aria-pressed="${v === wert}">${t}</button>`)
    .join("")}</div>${hinweis && `<p class="hin">${hinweis}</p>`}</div>`;
}

export function schalter(k: string, titel: string, unter: string, an: boolean) {
  return `<button type="button" class="schalter" data-f="${k}" data-t="${k}" aria-pressed="${an}"><span><b>${titel}</b><small>${unter}</small></span><i></i></button>`;
}

export function auswahl(k: string, titel: string, optionen: [string, string][], wert: string, hinweis = "") {
  return `<div class="feld"><label for="vr-${k}">${titel}</label><select id="vr-${k}" data-f="${k}" data-s="${k}">${optionen
    .map(([v, t]) => `<option value="${html(v)}"${v === wert ? " selected" : ""}>${html(t)}</option>`)
    .join("")}</select>${hinweis && `<p class="hin">${hinweis}</p>`}</div>`;
}

export function textfeld(k: string, titel: string, wert: string, attribute = 'type="text" inputmode="decimal"', hinweis = "") {
  return `<div class="feld"><label for="vr-${k}">${titel}</label><input id="vr-${k}" data-f="${k}" data-x="${k}" ${attribute} value="${html(wert)}">${hinweis && `<p class="hin">${hinweis}</p>`}</div>`;
}

export const haekchen = (k: string, text: string, an: boolean) =>
  `<label class="haekchen"><input type="checkbox" data-f="${k}" data-c="${k}"${an ? " checked" : ""}><span>${text}</span></label>`;

export const klapp = (k: string, titel: string, offen: boolean, inhalt: () => string) =>
  `<div class="klapp"><button type="button" class="kk" data-f="k-${k}" data-k="${k}" aria-expanded="${offen}">${titel}${symbol("auf")}</button>${offen ? `<div class="kin">${inhalt()}</div>` : ""}</div>`;
