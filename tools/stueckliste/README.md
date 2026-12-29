# Stückliste je Box-Fassung und täglicher Lücken-Abgleich

Jede Box-Fassung bekommt beim Release eine Stückliste (CycloneDX 1.6, JSON).
Ein täglicher Lauf vergleicht alle Stücklisten mit bekannten Lücken und mit der ENISA-Liste ausgenutzter Lücken.
Er liest und legt Issues an; kein Release wartet auf ihn und keine Box wird geändert.

## Was in den Stücklisten steht

| Linie | Anhang am Release | Inhalt |
|---|---|---|
| Docker-Box (`edge-*`) | `stueckliste-docker.cdx.json` | Die Images Kern, Node-RED und Updater samt Grundabbild, je für amd64 und arm64 (syft) |
| Edge Light (`edge-light-*`) | `stueckliste-edge-light.cdx.json` | Go-Fassung und Module der beiden Programme, das OpenWrt-Abbild der Werkstatt-Fassung und die nachinstallierten Pakete |
| Edge Industrie (`edge-industrie-*`) | `stueckliste-edge-industrie.cdx.json` | Go-Fassung und Module beider Programme, die WAGO-Firmware der Werkstatt-Fassung samt CODESYS-Laufzeit |

Der Inhalt der WAGO-Firmware steht nicht in einer maschinenlesbaren Quelle.
Er ist aus den Release Notes in [komponenten.json](komponenten.json) eingetragen.
Hebt die Werkstatt die Firmware an, muss dort ein Eintrag für die neue Fassung dazukommen; sonst vermerkt die Stückliste die Bestandteile als unbekannt.
Stücklisten beschreiben den Stand beim Release, nicht den Zustand einer einzelnen Box.

[bestand/](bestand/) enthält die Stücklisten des Standes vor den Updates von OpenWrt und Go, damit auch die schon ausgelieferten Boxen geprüft werden.
Die Docker-Images darin wurden aus den damaligen Dockerfiles nachgebaut (nur arm64) und sind nicht die veröffentlichten Images.
Ein Eintrag wird gelöscht, sobald keine Box mehr auf diesem Stand läuft.

## Quellen

| Quelle | Wofür |
|---|---|
| [OSV](https://osv.dev) | Go, npm, Alpine |
| Sicherheitshinweise von OpenWrt auf GitHub (`openwrt`, `luci`, `uhttpd`, `packages`) | OpenWrt-Pakete und das Abbild |
| [NVD](https://nvd.nist.gov) | Bestandteile mit CPE (WAGO, CODESYS, Node, einzelne OpenWrt-Pakete) |
| [ENISA EUVD](https://euvd.enisa.europa.eu), Liste ausgenutzter Lücken | Markierung "ausgenutzt" und der Linux-Kernel |

Der Linux-Kernel wird nur gegen die ausgenutzten Lücken geprüft, weil nach Version allein Tausende Treffer entstünden.
"(möglich)" heißt: die Quelle nennt keinen lesbaren Versionsbereich.
Das Ende der Pflege eines Grundabbildes (etwa eine alte Alpine- oder Node-RED-Linie) ist keine Lücke und wird nicht gemeldet.

## Was gemeldet wird

Neue Treffer kommen als Issue "Lücken in Box-Versionen", ausgenutzte zuerst.
Ein schon gemeldeter Treffer kommt nur wieder, wenn die Lücke inzwischen als ausgenutzt gelistet ist.
Gemerkt wird das in den Issues selbst (Kommentar `vp-treffer` im Text): sie dürfen geschlossen, aber nicht gelöscht werden.
Releases ab dem 30.12.2026 ohne Stückliste werden einmal genannt.
Ob eine gemeldete Lücke zu melden ist, regelt [die Meldepflicht](../../docs/cra-meldepflicht.md).

## Wenn der Lauf ausfällt

| Fall | Meldung |
|---|---|
| Eine Quelle ist nicht lesbar oder der Lauf bricht ab | Issue "Stückliste-Abgleich ausgefallen", weitere Ausfälle als Kommentar; der nächste vollständige Lauf schließt ihn |
| Der Lauf startet gar nicht | [stueckliste-waechter.yaml](../../.forgejo/workflows/stueckliste-waechter.yaml) prüft bei jedem Push auf `main` den Stand im Issue "Stückliste-Abgleich: Stand" und meldet nach 36 Stunden |

Steht der Runner selbst, läuft auch der Wächter nicht; dann ist nur das Datum im Stand-Issue alt.

## Einrichtung

Zeitplan: [stueckliste-abgleich.yaml](../../.forgejo/workflows/stueckliste-abgleich.yaml), täglich 05:40 UTC, auch von Hand startbar.
Er nutzt die vorhandenen Secrets `FORGEJO_USERNAME` und `FORGEJO_PASSWORD`.
Die Issues werden der Variable `STUECKLISTE_EMPFAENGER` zugewiesen (Vorgabe `mamotec`).
Die Secrets `NVD_API_KEY` und `STUECKLISTE_GH_TOKEN` sind freiwillig und heben nur Abrufgrenzen an.
Ein Lauf braucht wegen der Grenzen der NVD einige Minuten.

## Von Hand

```bash
python3 tools/stueckliste/abgleich.py pruefen tools/stueckliste/bestand/*.cdx.json
python3 -m unittest discover -s tools/stueckliste/tests
```
