/**
 * Wallboxen nach Marke und Modell (Katalog „Laden“) mit der kurzen Anleitung, wie ein OCPP-Modell bei der Box
 * anklopft. Grundlage sind die Herstellerunterlagen, je Anleitung mit Link, Fassung und Seite; was dort nicht steht,
 * steht hier nicht als Behauptung, sondern als „nicht genannt“. An keinem Gerät nachgestellt - das hält allein
 * `wallboxNachweise.ts` fest.
 *
 * `ocpp: false` heißt: dieses Modell bietet keine OCPP-Anbindung an die Box und es gibt noch kein Datenblatt, mit dem
 * die Box es anders ansprechen könnte - es ist deshalb nicht wählbar.
 */

export interface WallboxQuelle {
  titel: string;
  url: string;
  /** Fassung oder Stand des Dokuments; „ohne Datum“, wenn keiner genannt ist. */
  fassung: string;
  /** Die Seite(n) bzw. der Abschnitt; `null` bei einer Webseite. */
  seite: string | null;
}

export interface WallboxAnleitung {
  schritte: readonly string[];
  /**
   * Was in das Adressfeld gehört: `kurz` = die Wallbox hängt die Kennung selbst an; `voll` = die Adresse mit Kennung
   * wird so verwendet, wie sie dasteht; `offen` = die Unterlage sagt es nicht.
   */
  adresse: 'kurz' | 'voll' | 'offen';
  /** Ein Satz, den man vor dem Anklemmen wissen muss. */
  hinweis?: string;
  /** Wie VoltPilot die Wallbox steuert - reine Messkunden sehen ihn nicht. */
  steuern?: string;
  quellen: readonly WallboxQuelle[];
}

export interface WallboxModell {
  id: string;
  name: string;
  /** `null` = nicht über OCPP anbindbar. */
  anleitung: WallboxAnleitung | null;
  /** Zugehörige Vorlage mit Datenblatt, falls das Modell ohne OCPP über Modbus angebunden wird. */
  templateRef?: string;
}

export interface WallboxMarke {
  id: string;
  name: string;
  /** Die Unterzeile der Marken-Kachel. */
  modelleKurz: string;
  modelle: readonly WallboxModell[];
}

const q = (titel: string, url: string, fassung: string, seite: string | null = null): WallboxQuelle => ({
  titel,
  url,
  fassung,
  seite,
});

const ablEm4: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Laptop mit der Wallbox verbinden und „abl<Seriennummer>.local“ im Browser öffnen.',
    'Als „INSTALLER“ anmelden und „Connectivity › OCPP“ öffnen (neuere Software: „Configuration › OCPP“, Reiter „Backend connection“).',
    'OCPP-Version 1.6 wählen, Adresse unter „Central system address (URL)“ und die Kennung unter „Chargebox ID“ eintragen.',
    'Mit „Save“ speichern.',
  ],
  quellen: [
    q('ABL eM4 Web Admin', 'https://www.ablmobility.de/global/downloads/anleitungen/em4/ABL_eM4_WebAdmin_EN_b.pdf', 'b, 23.07.2025', 'S. 7, 9, 18'),
  ],
};

const ablEmh: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Laptop per LAN-Kabel an die Controller-Wallbox anschließen und „http://169.254.1.1:8300/“ öffnen.',
    'Über „Rollenwechsel“ die Rolle „Installer“ wählen.',
    'Unter „Konnektivität › OCPP“ die OCPP-Version wählen, die Adresse des Backends und die ChargeBox-ID eintragen und speichern.',
    'Danach „Wartung › System › Hard-Reset ausführen“.',
  ],
  hinweis: 'Gilt für die Controller-Variante; Extender werden über den Controller angebunden.',
  quellen: [
    q('ABL eMH3 Installationsanleitung', 'https://www.ablmobility.de/global/downloads/anleitungen/emh3/wallbox_emh3_installationsanleitung_de.pdf', '0301599_DE_c', 'S. 34, 37, 40'),
    q('ABL eMH2 Installationsanleitung', 'https://www.ablmobility.de/global/downloads/anleitungen/emh2/ABL_eMH2_DE.pdf', '0301764_DE_c, 06.08.2021', 'S. 32, 38'),
  ],
};

const alfen: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Auf einem Windows-Laptop den „ACE Service Installer“ von Alfen öffnen (Alfen-Konto nötig), Reiter „Connectivity“.',
    'Bei „Backoffice preset“ die manuelle Eingabe wählen und speichern.',
    'Unter „Network Profile 1“ die Adresse und die Kennung („Identity“) eintragen und speichern.',
    'Die Station neu starten, falls sie das nicht selbst tut.',
  ],
  quellen: [
    q('Alfen Wissensbasis KA-01098', 'https://aceservice.alfen.com/en-us/knowledgebase/article/KA-01098', 'Firmware ab 6.0, ohne Datum'),
  ],
};

const alpitronic: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Laptop mit der Ladesäule verbinden und ihre Weboberfläche öffnen.',
    'Anmelden und „OCPP Configuration“, Reiter „OCPP File“, öffnen.',
    '„WebSocketUrl“ (Adresse) und „chargePointIdentity“ (Kennung) setzen.',
    'Die Ladesäule neu starten.',
  ],
  hinweis: 'Die Unterlage ist älter (Software 1.0, HYC50); bei neueren Ständen kann die Oberfläche abweichen.',
  quellen: [
    q('Alpitronic Hypercharger Software (Händlerkopie)', 'https://solar-distribution.baywa-re.de/out/media/01_-_Alpitronic_HYC50_hypercharger_EN_HYC50_MAN_Software_V1-2.pdf', 'V1-2, 09.06.2021', 'S. 22, 37, 61, 64'),
  ],
};

const ambibox: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die IP-Adresse der Wallbox im Browser öffnen.',
    '„Einstellungen › ambiCHARGE › Open Charge Point Protocol“ öffnen und OCPP aktivieren.',
    'Adresse unter „Central System URI“ und die Kennung unter „Ladestation ID“ eintragen.',
    'Bei „Sicherheit“ „Ohne“ wählen.',
  ],
  steuern: 'VoltPilot nutzt diese Wallbox nur zum Laden, nicht zum Zurückspeisen aus dem Auto.',
  quellen: [q('ambibox Supportartikel', 'https://support.ambibox.de/space/SUP/4411293702.md', 'Bilder vom 15.01.2026')],
};

const bender: WallboxAnleitung = {
  adresse: 'kurz',
  schritte: [
    'Die Config-Oberfläche des Laderegler öffnen (per USB: „http://192.168.123.123/operator“) und als Operator anmelden.',
    'Unter „BACKEND › Connection“ den passenden „ConnectionType“ wählen.',
    'Unter „BACKEND › OCPP“ die „ChargeBoxIdentity“ (Kennung), „OCPPMode“ 1.6 JSON und die „OCPPBackendJSONURL“ (Adresse) eintragen.',
    'Speichern („Save“) und neu starten („Restart“).',
  ],
  quellen: [
    q('Bender: Connecting to the Backend', 'https://www.bender.de/docs/charge-controller/OCPP/ocpp-connecting/', 'v6.2.2, 08.06.2026'),
    q('Bender: OCPP-Parameter', 'https://www.bender.de/docs/charge-controller/OCPP/Reference/ocpp-parameter-table/', 'ohne Datum'),
  ],
};

const goe: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'In der go-e App den Tab „Internet“ und dort „OCPP“ öffnen.',
    'OCPP aktivieren und die Adresse des OCPP-Servers eintragen.',
    'Im selben Menü den Verbindungsstatus prüfen.',
  ],
  hinweis: 'In neueren App-Versionen kann das Menü anders heißen.',
  quellen: [q('go-e API-Beschreibung OCPP', 'https://github.com/goecharger/go-eCharger-API-v2/blob/main/ocpp-de.md', 'ohne Version')],
};

const hardyBarth: WallboxAnleitung = {
  adresse: 'voll',
  schritte: [
    'Die Weboberfläche der Ladesteuerung (Salia) öffnen: „Configuration“, Abschnitt „OCPP“.',
    'OCPP aktivieren und bei „URI/CPID“ die vollständige Adresse mit Kennung eintragen; „Verify CERT“ bleibt aus.',
    'Speichern und neu starten („Save and reboot“) - eine Änderung gilt erst danach.',
  ],
  hinweis: 'Nur für Modelle mit der Salia-Steuerung belegt.',
  quellen: [
    q('eCharge OCPP 1.6J', 'https://docs.echarge.de/ocpp/overview', 'Firmware ab 2.5.5'),
    q('eCharge Configuration guide Salia', 'https://www.echarge.de/0_uploads/echarge/download/configuration-manual-salia-english_9.pdf', 'V2.6', 'S. 25-27'),
  ],
};

const amperfied: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Das „myAMPERFIED Cockpit“ im Browser öffnen (Adresse und Passwort stehen auf dem Etikett der Unterlagen).',
    'Unter „Verbindungen“ den Reiter „Backend / OCPP“ öffnen.',
    'Im Feld „Backend“ „OCPP“ wählen und übernehmen; die Wallbox startet neu.',
    'Danach im Feld „OCPP“ Adresse und Kennung eintragen.',
  ],
  hinweis: 'Der Hersteller nennt „OCPP 1.6 (Secure)“. Ob die Wallbox die unverschlüsselte Adresse Ihrer Box (ws://) annimmt, ist nicht belegt.',
  quellen: [
    q('Amperfied Zusatzanleitung connect series', 'https://www.amperfied.de/wp-content/uploads/2024/07/2024_06_Zusatzbeileger-connect-series.pdf', '06/2024', 'S. 6, 9'),
  ],
};

const kebaP30: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die IP-Adresse der Wallbox im Router (oder im Display beim Neustart) ablesen und die Weboberfläche öffnen.',
    'Unter „Configuration“ den Bereich „OCPP“ öffnen.',
    'JSON wählen und Serveradresse und Kennung eintragen.',
  ],
  quellen: [
    q('KEBA P30 x-series Konfigurationshandbuch', 'https://a.storyblok.com/f/40131/x/59ba1b8440/kecontactp30x-series_konfde.pdf', 'V 4.21', 'S. 27, 33, 45'),
  ],
};

const kebaP40: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die IP-Adresse der Wallbox im Router ablesen und die Weboberfläche öffnen.',
    'Mit dem Benutzerpasswort vom Aufkleber anmelden.',
    'Unter „OCPP Einstellungen“ Adresse und Kennung eintragen.',
  ],
  hinweis: 'Das KEBA eMobility Portal und ein zweites Backend gehen nicht gleichzeitig.',
  quellen: [
    q('KEBA P40 Installationshandbuch', 'https://a.storyblok.com/f/40131/x/97ccaf545e/kecontactp40_ihde.pdf', 'V 2.01', 'S. 84, 90'),
  ],
};

const mennekesPro: WallboxAnleitung = {
  adresse: 'kurz',
  schritte: [
    'Die Weboberfläche öffnen („http://<IP-Adresse>/operator“); das Passwort steht auf dem Einrichtungsdatenblatt.',
    'Die „ChargeBoxIdentity“ (Kennung) eintragen und bei „OCPP Mode“ OCPP-J 1.6 wählen.',
    'Die Adresse unter „WebSockets JSON OCPP URL of the Backend“ eintragen, das HTTP-Basic-Passwort leer lassen.',
    'Speichern und neu starten.',
  ],
  quellen: [
    q('Mennekes AMTRON Professional(+) Anleitung (Händlerkopie)', 'https://www.memodo.de/mwdownloads/6a61a2561a5f5c49bbb0732193393e7a', 'Stand 2020/21', 'PDF-Seiten 21, 30'),
  ],
};

const mennekes4: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die App „AMTRON 4Installers“ oder die Weboberfläche der Wallbox öffnen, Rolle „Installer“.',
    'In der Backend-Anbindung Adresse und Kennung eintragen.',
    'Speichern und neu starten.',
  ],
  hinweis: 'Die Unterlage nennt für OCPP keine Menü- oder Feldnamen.',
  quellen: [
    q('Mennekes AMTRON 4You 500 Anleitung (Händlerkopie)', 'https://cdn.bueromarkt-ag.de/downloads/betriebsanweisungen/38671850.pdf', '3331767 v00, 14.08.2024', 'S. 23, 33'),
  ],
};

const spelsberg: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die Spelsberg-App öffnen (die Wallbox ist bereits eingerichtet und im Netzwerk).',
    'Unter „System › Einstellungen › erweiterte Einstellungen“ das „OCPP-Backend“ öffnen.',
    'Verbindung Ethernet oder WLAN, OCPP-J 1.6, „OCPP Charge Point ID“ (Kennung) und „OCPP backend URL“ (Adresse) eintragen.',
    'Die Daten per NFC auf die Wallbox übertragen.',
  ],
  quellen: [
    q('Spelsberg Backend Integration', 'https://www.spelsberg.com/service/support/e-mobility/wallbox/backend-integration/', 'ohne Datum'),
  ],
};

const webastoUnite: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die Weboberfläche öffnen; Zugangsdaten stehen auf dem Aufkleber vorn in den Unterlagen.',
    'Unter „OCPP Settings“ „OCPP Connection“ auf „Enabled“ und „OCPP Version“ auf „OCPP 1.6“ stellen.',
    '„Central System Address“ (Adresse) und „Charge Point ID“ (Kennung) eintragen und „Save“.',
  ],
  quellen: [
    q('Webasto Unite Bedienungs- und Installationsanleitung (Händlerkopie)', 'https://gzhls.at/blob/ldb/f/a/4/b/ee5652708c61c3669b124097f21e51629110.pdf', '5111967A', 'S. 19, 22'),
  ],
};

const webastoNext: WallboxAnleitung = {
  adresse: 'offen',
  schritte: [
    'Die Weboberfläche der Wallbox öffnen.',
    'In den Backend-Einstellungen Adresse und Kennung eintragen und neu starten.',
  ],
  hinweis: 'Eine aktuelle Herstellerunterlage mit den Feldnamen liegt uns nicht vor.',
  quellen: [
    q('Webasto Next Anleitung (Händlerkopie, alter Stand)', 'https://gzhls.at/blob/ldb/b/5/6/3/fa0f8bec2ce57370e550e12d22a82281246b.pdf', '5111232A', 'S. 15, 20'),
  ],
};

const m = (
  id: string,
  name: string,
  anleitung: WallboxAnleitung | null,
  templateRef?: string,
): WallboxModell => ({ id, name, anleitung, ...(templateRef ? { templateRef } : {}) });

export const WALLBOX_MARKEN: readonly WallboxMarke[] = [
  {
    id: 'abl', name: 'ABL', modelleKurz: 'eMH1, eMH2, eMH3, eM4',
    modelle: [m('abl-em4', 'ABL eM4', ablEm4), m('abl-emh3', 'ABL eMH3', ablEmh), m('abl-emh2', 'ABL eMH2', ablEmh), m('abl-emh1', 'ABL eMH1', null)],
  },
  {
    id: 'alfen', name: 'Alfen', modelleKurz: 'Eve Single, Eve Double',
    modelle: [m('alfen-eve-single', 'Alfen Eve Single', alfen), m('alfen-eve-double', 'Alfen Eve Double', alfen)],
  },
  { id: 'alpitronic', name: 'Alpitronic', modelleKurz: 'Hypercharger', modelle: [m('alpitronic-hypercharger', 'Alpitronic Hypercharger', alpitronic)] },
  { id: 'ambibox', name: 'Ambibox', modelleKurz: 'ambiCHARGE Home', modelle: [m('ambibox-ambicharge-home', 'ambiCHARGE Home', ambibox)] },
  {
    id: 'bender', name: 'Bender', modelleKurz: 'Laderegler CC612, CC613',
    modelle: [m('bender-cc612', 'Bender CC612', bender), m('bender-cc613', 'Bender CC613', bender)],
  },
  {
    id: 'goe', name: 'go-e', modelleKurz: 'V3, V4, V5, Pro',
    modelle: [m('goe-v3', 'go-e Charger V3', goe), m('goe-v4', 'go-e Charger V4', goe), m('goe-v5', 'go-e Charger V5', goe), m('goe-pro', 'go-e Charger PRO', goe)],
  },
  {
    id: 'hardy-barth', name: 'Hardy Barth', modelleKurz: 'cPH1, cPH2',
    modelle: [m('hardy-barth-cph1', 'Hardy Barth cPH1', hardyBarth), m('hardy-barth-cph2', 'Hardy Barth cPH2', hardyBarth)],
  },
  {
    id: 'heidelberg', name: 'Heidelberg, Amperfied', modelleKurz: 'Energy Control, connect',
    modelle: [m('amperfied-connect', 'Amperfied connect', amperfied), m('heidelberg-energy-control', 'Heidelberg Energy Control', null)],
  },
  {
    id: 'keba', name: 'KEBA', modelleKurz: 'P30, P40',
    modelle: [
      m('keba-p40', 'KEBA P40, P40 Pro', kebaP40),
      m('keba-p30-x', 'KEBA P30 x-series', kebaP30),
      m('keba-p30-c', 'KEBA P30 c-series', null, 'certified:keba:kecontact-p30-c-series'),
      m('keba-p20', 'KEBA P20', null, 'certified:keba:kecontact-p20'),
    ],
  },
  {
    id: 'mennekes', name: 'Mennekes', modelleKurz: 'Compact, 4You, 4Business',
    modelle: [
      m('mennekes-4you-400', 'AMTRON 4You 400/500', mennekes4),
      m('mennekes-4business', 'AMTRON 4Business', mennekes4),
      m('mennekes-professional', 'AMTRON Professional', mennekesPro),
      m('mennekes-compact', 'AMTRON Compact 2.0s', null),
      m('mennekes-4you-300', 'AMTRON 4You 300', null),
    ],
  },
  { id: 'spelsberg', name: 'Spelsberg', modelleKurz: 'Smart Pro', modelle: [m('spelsberg-smart-pro', 'Spelsberg Smart Pro', spelsberg)] },
  {
    id: 'webasto', name: 'Webasto', modelleKurz: 'Next, Unite',
    modelle: [m('webasto-next', 'Webasto Next', webastoNext), m('webasto-unite', 'Webasto Unite', webastoUnite)],
  },
];

export const ADRESSE_SATZ: Record<WallboxAnleitung['adresse'], string> = {
  kurz: 'Diese Wallbox hängt die Kennung selbst an: tragen Sie die kurze Adresse ohne Kennung ein.',
  voll: 'Tragen Sie die vollständige Adresse mit Kennung ein.',
  offen: 'Tragen Sie die Adresse mit Kennung ein. Meldet sich die Wallbox nicht, probieren Sie die Form ohne Kennung.',
};

export function wallboxMarke(id: string): WallboxMarke | null {
  return WALLBOX_MARKEN.find((marke) => marke.id === id) ?? null;
}

export function wallboxModell(id: string): WallboxModell | null {
  for (const marke of WALLBOX_MARKEN) {
    const modell = marke.modelle.find((x) => x.id === id);
    if (modell) return modell;
  }
  return null;
}
