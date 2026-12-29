# Meldepflicht nach dem Cyber Resilience Act (Artikel 14)

Diese Seite führt von der ersten Kenntnis eines Angriffs bis zum Abschlussbericht.
Sie gilt für die Boxen aus voltpilot-ems und die SPS-Programme aus voltpilot-sps.
Sie ist **keine Rechtsberatung**, sondern eine Arbeitshilfe nach unserer Lesart der [Verordnung (EU) 2024/2847](https://eur-lex.europa.eu/legal-content/DE/ALL/?uri=CELEX:32024R2847), Stand 29.12.2026.
Die Meldepflicht gilt seit dem 11.09.2026, auch für Boxen, die schon verkauft sind.

```mermaid
flowchart LR
    A[Kenntnis: Uhrzeit notieren] --> B[Protokolle sichern]
    B --> C[24 h: Frühwarnung]
    C --> D[72 h: Meldung]
    D --> E[Abschlussbericht]
    C --> F[Betroffene Kunden informieren]
```

## Was eine Meldung auslöst

Es gibt nur zwei Fälle.

| Fall | Bedeutung | Beispiele |
|---|---|---|
| **Aktiv ausgenutzte Schwachstelle** | Es gibt verlässliche Belege, dass jemand in böswilliger Absicht eine Lücke in unserem Produkt ohne Erlaubnis ausgenutzt hat. Fremde Bestandteile wie OpenWrt, Node-RED oder die WAGO-Firmware zählen mit. | Jemand übernimmt eine Box über eine Weboberfläche. |
| **Schwerwiegender Sicherheitsvorfall** | Ein Vorfall beeinträchtigt oder kann beeinträchtigen, wie das Produkt Verfügbarkeit, Echtheit, Unversehrtheit oder Vertraulichkeit wichtiger Daten oder Funktionen schützt, oder er hat Schadcode in ein Produkt oder Kundennetz gebracht oder kann das (Art. 14 Abs. 5). | Ein Signaturschlüssel wird gestohlen, ein Update oder ein SPS-Programm wird manipuliert. |

**Nicht zu melden** ist für sich allein:

- eine Lücke, die nur bekannt ist und die niemand in unseren Produkten ausgenutzt hat, auch wenn sie anderswo ausgenutzt wird,
- ein Port-Scan oder veröffentlichter Angriffscode,
- der Hinweis einer Person, die eine Lücke in guter Absicht gefunden hat, ohne dass sie böswillig genutzt wurde,
- eine Ausnutzung, die uns schon vor dem 11.09.2026 bekannt war.

Eine nicht meldepflichtige Lücke wird trotzdem behoben.
Die Fristen beginnen mit der Kenntnis: wenn nach einer sofortigen ersten Prüfung hinreichend sicher ist, dass einer der beiden Fälle vorliegt.
Die Prüfung darf nicht liegen bleiben, um die Frist später beginnen zu lassen.

Bekannte Lücken in den Box-Fassungen meldet der [tägliche Abgleich](../tools/stueckliste/README.md) als Issue.
Ein Treffer dort, auch ein als ausgenutzt markierter, ist für sich keine meldepflichtige Schwachstelle.

## Wer entscheidet und meldet

| Rolle | Person | Aufgabe |
|---|---|---|
| Entscheidet und meldet | **Moritz** | stuft den Fall ein, meldet auf der Plattform, gibt die Kundennachricht frei |
| Vertritt | **Max** | übernimmt alles davon, wenn Moritz nicht innerhalb von zwei Stunden erreichbar ist |

Wer zuerst von einem Verdacht erfährt, ruft Moritz an und notiert Uhrzeit, Quelle und Beobachtung.
Die Fristen laufen auch nachts, am Wochenende und im Urlaub.

## Vorher: EU-Login anlegen

Moritz und Max brauchen **je ein eigenes** EU-Login mit zweitem Faktor.
Ein gemeinsames Konto ist nicht zulässig, denn EU-Logins sind persönlich.

1. [Konto anlegen](https://ecas.ec.europa.eu/cas/eim/external/register.cgi): Vorname, Nachname, eigene Arbeitsadresse, Datenschutzhinweis, „Create an account“.
2. Den Link in der Bestätigungsmail öffnen und ein Passwort setzen.
3. Einen zweiten Faktor einrichten, am einfachsten die App „EU Login“ auf dem eigenen Telefon oder einen Passkey ([Anleitungen der EU](https://trusted-digital-identity.europa.eu/creating-managing-and-using-your-eu-login-account/what-second-factor-can-i-configure-my-account_en)).

**Auf der Meldeplattform registriert sich vorab niemand.**
ENISA und BSI raten, das erst im Ernstfall zu tun.

## Ablauf im Ernstfall

### Sofort

1. Uhrzeit der Kenntnis notieren, mit Zeitzone.
2. [Protokolle sichern](#protokolle-sichern), bevor eine Box neu startet oder ein Update bekommt.
3. Fall einstufen und die Entscheidung mit Begründung aufschreiben, auch ein Nein.
4. Schaden begrenzen, ohne Spuren zu löschen.
   Auf eine Kundenbox verbindet sich niemand ohne Freigabe.

### Bis 24 Stunden: Frühwarnung

1. [Meldeplattform der ENISA](https://portal.cra-srp.enisa.europa.eu/) öffnen, Rolle „Assigned Representative“ wählen, Land **Germany**.
   Damit geht die Meldung an CERT-Bund im BSI und zugleich an ENISA.
2. Mit dem eigenen EU-Login anmelden, Bedingungen annehmen, Personendaten prüfen.
3. Als Hersteller „VoltPilot Vogt & Wüstholz GbR“ eintragen.
4. „Submit new notification“ wählen, Fallart auswählen, die [Vorlage](#vorlage-frühwarnung-englisch) einsetzen und **absenden**.
   Alle Texte auf Englisch.
   Ein nur gespeicherter Entwurf gilt nicht als Meldung, und nur wer ihn angelegt hat, sieht ihn.
5. Bestätigungsmail und Meldungsnummer ablegen.

Die Meldung ist sofort möglich, auch wenn CERT-Bund die Zuordnung zum Hersteller noch nicht bestätigt hat.

**Vertretung:** Wer sich als Erstes registriert, ist „Primary Assigned Representative“.
Erst wenn CERT-Bund diese Zuordnung bestätigt hat, lässt sich die zweite Person einladen; die Einladung gilt sieben Tage.
Das geschieht gleich nach der Bestätigung.
Ist Moritz noch nicht registriert und nicht erreichbar, registriert sich Max selbst als erste Person.
Ist Moritz registriert, Max noch nicht eingeladen und Moritz nicht erreichbar, wendet sich Max an CERT-Bund.

**Plattform nicht erreichbar:** CERT-Bund per E-Mail an certbund@bsi.bund.de informieren ([Kontakt und Schlüssel](https://bsi.bund.de/EN/Themen/Unternehmen-und-Organisationen/Cyber-Sicherheitslage/Reaktion/CERT-Bund/Kontakt/kontakt_node.html)).
Die Meldung auf der Plattform wird trotzdem nachgeholt, sobald sie wieder läuft.

**Kunden:** Betroffene Nutzer werden unverzüglich informiert, mit den Schritten, die sie selbst gehen können (Art. 14 Abs. 8).
Dafür dient die [Kundenvorlage](#vorlage-kundennachricht).

### Bis 72 Stunden: Meldung

Die bestehende Meldung öffnen und den Reiter „72-hour Notification“ ergänzen.

- **Schwachstelle:** allgemeine Beschreibung der Lücke und ihrer Ausnutzung (Pflichtfeld).
- **Vorfall:** Art des Vorfalls und erste Bewertung.
- **Beide:** was schon dagegen getan ist, was Nutzer tun können und wie vertraulich die Angaben sind.

### Abschlussbericht

| Fall | Frist | Inhalt |
|---|---|---|
| Schwachstelle | spätestens 14 Tage, nachdem eine Abhilfe verfügbar ist | Beschreibung, Schwere, Folgen, Angreifer soweit bekannt, Sicherheitsupdate oder andere Abhilfe und seit wann verfügbar |
| Vorfall | spätestens einen Monat nach der 72-Stunden-Meldung | ausführliche Beschreibung, Schwere, Folgen, Art der Bedrohung oder wahrscheinliche Ursache, erfolgte und laufende Maßnahmen |

Nach dem Absenden des Abschlussberichts lässt sich die Meldung nicht mehr ändern.

## Protokolle sichern

Gesichert wird **vor** jedem Neustart, Update oder Neuaufsetzen, auf den eigenen Rechner und nicht auf die Box.
Die Sicherung enthält Kundendaten und teils Zugangsdaten: verschlüsselt ablegen, nie in Git oder in einen Chat.
Solange gesichert wird, im Portal keinen Neustart auslösen und kein Release zuweisen.

Die Befehle laufen aus einem neuen, leeren Ordner je Box und Vorfall.
Über die Fernwartung heißt die Anmeldung `ssh -p 2222 root@<Box-Adresse>` in einem offenen Fenster.

### Mango-Box (Edge Light)

Das Protokoll (`logread`), `dmesg` und alles unter `/tmp` liegen im Arbeitsspeicher und sind nach einem Neustart weg.
`logread` nur einmal und nie zweimal gleichzeitig aufrufen, sonst kann das Protokoll verloren gehen ([Begründung](../edge-light/docs/mango.md)).

```bash
ssh root@<box> 'logread' > logread.txt
ssh root@<box> 'dmesg' > dmesg.txt
ssh root@<box> 'date -u; uptime; ps w; netstat -tulnp; nft list ruleset; cat /etc/openwrt_release /etc/passwd /etc/dropbear/authorized_keys /etc/crontabs/root /etc/rc.local; apk list -I' > zustand.txt 2>&1
ssh root@<box> 'cd / && tar -c tmp etc/vp-wartung/ereignisse etc/vp-edge-light/ota etc/init.d etc/rc.d usr/libexec | gzip' > dateien.tar.gz
```

`etc/vp-wartung/ereignisse` ist die [Liste der Fernwartungs-Anmeldungen](fernwartung.md#wer-wann-auf-einer-box-war).
Fehlt eine Datei auf der Box, meldet `tar` das und sichert den Rest.

### Docker-Box

Die Container-Protokolle überstehen einen Neustart, **nicht** aber das Neuanlegen der Container durch ein Update, `update.sh` oder `docker compose up -d` mit neuem Abbild.
Die Befehle laufen auf der Box im Ordner mit der `docker-compose.yml`; den Ergebnisordner danach auf den eigenen Rechner holen.

```bash
docker compose logs --no-color --timestamps > compose-logs.txt
docker compose stop updater
docker compose ps -a > zustand.txt
docker inspect $(docker compose ps -aq) > container.json
for c in $(docker compose ps -aq); do echo "== $c"; docker diff "$c"; done > geaenderte-dateien.txt
docker compose cp core:/data core-data
docker compose cp nodered:/data nodered-data
sudo journalctl --since "14 days ago" > journal.txt
```

`core-data`, `nodered-data` und `container.json` enthalten Schlüssel und Passwörter.
`updater` bleibt angehalten, bis der Fall geklärt ist; danach `docker compose start updater`.

### PFC200 (Edge Industrie) und SPS-Programme

Loader, Programm und Tunnel schreiben ins syslog; wo das Gerät es ablegt und ob es einen Neustart übersteht, ist nicht belegt.
Deshalb gilt es als flüchtig.

```bash
ssh root@<pfc> 'date -u; uptime; ps; netstat -tulnp; cat /etc/passwd; ls -l /var/log' > zustand.txt 2>&1
ssh root@<pfc> 'dmesg' > dmesg.txt
ssh root@<pfc> 'cd / && tar -c var/log tmp/vp-edge-industrie home/voltpilot/konfig home/voltpilot/daten/ota home/voltpilot/wartung/ereignisse etc/init.d etc/rc.d | gzip' > dateien.tar.gz
```

Dazu vor einem Neustart oder Download:

- in der Weboberfläche des Geräts die angebotenen Protokolle speichern,
- bei einem Verdacht gegen die SPS in CODESYS das Geräteprotokoll exportieren und den laufenden Programmstand festhalten ([voltpilot-sps](https://git.tecmaxx.de/mamotec/voltpilot-sps), `bibliothek/erzeuger/PROGRAMMSTAENDE.md`).

### Außerhalb der Box

Bei einem Verdacht gegen Portal, Update-Weg oder Signaturschlüssel vor dem nächsten Deploy die Protokolle der betroffenen Dienste und des Release-Laufs speichern.
Schlüsseltausch: [Rotation und Verlust](ota-signing.md#rotation-und-verlust).

## Vorlage Frühwarnung (Englisch)

Die Feldnamen folgen dem [Glossar der Plattform](https://www.enisa.europa.eu/topics/product-security/single-reporting-platform-srp/cra-srp-glossary2).
Eckige Klammern ersetzen, Nichtzutreffendes streichen, nur Belegtes schreiben.

```text
Notification type: [Vulnerability | Incident]

Title:
[Actively exploited vulnerability | Severe security incident] affecting VoltPilot [product] [version]

Summary:
On [date, time, UTC] we became aware of [an actively exploited vulnerability in | a severe security incident affecting] VoltPilot [product], version [version].
Observed so far: [facts].
Affected component: [component and version, or "not yet known"].
Known impact: [impact, or "under investigation"].
Current status: [containment taken | mitigation being prepared | under investigation].
This is an early warning; details will follow.

Manufacturer name: VoltPilot Vogt & Wüstholz GbR
Member States where product available: Germany [add every other Member State where an affected unit was supplied]
Product name: [VoltPilot Edge Light (GL.iNet GL-MT300N-V2) | VoltPilot Edge (Docker) | VoltPilot Edge Industrie (WAGO PFC200) | VoltPilot PLC program <name>]
Product version: [exact versions]
Date and time of awareness: [YYYY-MM-DD HH:MM UTC]

Only for incidents - suspected unlawful or malicious act: [Yes | No]
Optional - user action able to reduce impact: [action, or leave empty]
```

## Vorlage Kundennachricht

Jede Mail geht erst nach Moritz' OK für genau diese Mail hinaus (vertretungsweise Max), mit Max in Kopie.
Empfänger sind nur die betroffenen Kunden, je Kunde eine eigene Mail.

```text
Cc: m.wuestholz@voltpilot.de
Betreff: Sicherheitshinweis zu Ihrer VoltPilot-Box - [was jetzt zu tun ist]

Guten Tag [Name],

wir haben am [Datum] [eine Sicherheitslücke, die aktiv ausgenutzt wird, | einen Sicherheitsvorfall] festgestellt.
Betroffen ist [Gerät, Anlage, Versionsstand].

Was passiert ist:
[zwei, drei Sätze, nur Belegtes]

Was das für Sie bedeutet:
[Folgen für Anlage, Daten und Netz; offen Ungeklärtes als solches nennen]

Was wir tun:
[Maßnahmen und wann die Abhilfe kommt]

Was Sie bitte tun:
[konkrete Schritte, oder: Sie müssen nichts unternehmen.]

Wir melden uns bis [Datum] wieder, früher, falls sich etwas ändert.
Bei Fragen antworten Sie auf diese Mail oder rufen Sie uns an: [Telefonnummer].

Freundliche Grüße
VoltPilot Vogt & Wüstholz GbR
```

## Quellen

- [Verordnung (EU) 2024/2847](https://eur-lex.europa.eu/legal-content/DE/ALL/?uri=CELEX:32024R2847), Art. 3, 14, 69 und 71
- [Leitlinien der EU-Kommission, C/2026/6013](https://eur-lex.europa.eu/eli/C/2026/6013) (nicht bindend)
- [BSI zur Meldeplattform](https://www.bsi.bund.de/dok/cra-srp)
- [ENISA: Fragen und Antworten](https://www.enisa.europa.eu/topics/product-security/single-reporting-platform-srp/frequently-asked-questions) und [Handbuch für Meldende](https://www.enisa.europa.eu/sites/default/files/2026-11/SRP%20-%20User%20Manual%20-%20ARs%20v1.3.pdf)
