#!/usr/bin/env python3
"""Taeglicher Abgleich der Stuecklisten mit bekannten und ausgenutzten Luecken.

  abgleich.py pruefen DATEI...   Treffer zu Stuecklisten-Dateien ausgeben
  abgleich.py lauf               Release-Anhaenge und bestand/ pruefen, Neues als Issue melden
  abgleich.py ausfall GRUND      den Ausfall des Laufs melden
  abgleich.py waechter           melden, wenn seit 36 Stunden kein Lauf gelungen ist

Gemeldet und gemerkt wird in den Issues des Repositories selbst: jeder
Meldungs-Issue traegt die Schluessel seiner Treffer in einem HTML-Kommentar,
und was dort schon steht, wird nicht noch einmal gemeldet. Es wird nur gelesen
und gemeldet; kein Release und keine Box wird angefasst.
"""
import base64
import datetime as dt
import glob
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

HIER = os.path.dirname(os.path.abspath(__file__))
# Auch unter `python3 -I`, das den Ordner des Skripts nicht in den Suchpfad nimmt.
sys.path.insert(0, HIER)

import quellen  # noqa: E402

# Box-Fassungen ab diesem Tag muessen eine Stueckliste als Release-Anhang tragen.
STICHTAG = "2026-12-30"
FRIST = dt.timedelta(hours=36)
HERZSCHLAG = "Stückliste-Abgleich: Stand"
AUSFALL = "Stückliste-Abgleich ausgefallen"
LINIEN = {"docker": "Docker-Box", "edge-light": "Edge Light", "edge-industrie": "Edge Industrie"}
JE_ISSUE = 250


class Forge:
    def __init__(self):
        basis = os.environ.get("GITHUB_SERVER_URL", "https://git.tecmaxx.de").rstrip("/")
        self.repo = os.environ.get("GITHUB_REPOSITORY", "mamotec/voltpilot-ems")
        self.api = f"{basis}/api/v1/repos/{self.repo}"
        token = os.environ.get("VP_OTA_FORGEJO_TOKEN")
        if token:
            self.auth = f"token {token}"
        else:
            nutzer, passwort = os.environ.get("FORGEJO_USERNAME"), os.environ.get("FORGEJO_PASSWORD")
            if not nutzer or not passwort:
                raise SystemExit("VP_OTA_FORGEJO_TOKEN oder FORGEJO_USERNAME/FORGEJO_PASSWORD fehlen")
            self.auth = "Basic " + base64.b64encode(f"{nutzer}:{passwort}".encode()).decode()

    def _ruf(self, methode, url, daten=None):
        kopf = {"Authorization": self.auth, "Content-Type": "application/json", "User-Agent": "stueckliste-abgleich"}
        anfrage = urllib.request.Request(url, method=methode, headers=kopf,
                                         data=json.dumps(daten).encode() if daten is not None else None)
        with urllib.request.urlopen(anfrage, timeout=120) as antwort:
            return json.load(antwort)

    def alle(self, pfad):
        seite, ergebnis = 1, []
        while True:
            trenner = "&" if "?" in pfad else "?"
            stueck = self._ruf("GET", f"{self.api}{pfad}{trenner}limit=50&page={seite}")
            if not stueck:
                return ergebnis
            ergebnis += stueck
            seite += 1

    def issues(self):
        return self.alle("/issues?state=all&type=issues")

    def anlegen(self, titel, text):
        daten = {"title": titel, "body": text}
        empfaenger = [e for e in os.environ.get("STUECKLISTE_EMPFAENGER", "").replace(",", " ").split() if e]
        if empfaenger:
            try:
                return self._ruf("POST", f"{self.api}/issues", {**daten, "assignees": empfaenger})
            except urllib.error.HTTPError as f:
                print(f"Zuweisung an {empfaenger} abgelehnt (HTTP {f.code}); Issue ohne Zuweisung", file=sys.stderr)
        return self._ruf("POST", f"{self.api}/issues", daten)

    def aendern(self, nummer, **felder):
        return self._ruf("PATCH", f"{self.api}/issues/{nummer}", felder)

    def kommentieren(self, nummer, text):
        return self._ruf("POST", f"{self.api}/issues/{nummer}/comments", {"body": text})

    def releases(self):
        return self.alle("/releases")

    def anhang(self, url):
        anfrage = urllib.request.Request(url, headers={"Authorization": self.auth, "User-Agent": "stueckliste-abgleich"})
        with urllib.request.urlopen(anfrage, timeout=300) as antwort:
            return json.load(antwort)


def jetzt():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def linie_von(tag):
    for praefix, linie in (("edge-light-", "edge-light"), ("edge-industrie-", "edge-industrie"), ("edge-", "docker")):
        if tag.startswith(praefix):
            return linie
    return None


def stuecklisten(forge):
    """Stuecklisten der Releases samt Bestand; dazu die Fassungen, denen ihre fehlt."""
    listen = []
    for datei in sorted(glob.glob(os.path.join(HIER, "bestand", "*.cdx.json"))):
        with open(datei, encoding="utf-8") as f:
            listen.append(json.load(f))
    ohne = []
    for release in forge.releases():
        linie = linie_von(release["tag_name"])
        if not linie or release.get("draft"):
            continue
        anhaenge = [a for a in release.get("assets") or []
                    if a["name"].startswith("stueckliste-") and a["name"].endswith(".cdx.json")]
        listen += [forge.anhang(a["browser_download_url"]) for a in anhaenge]
        if not anhaenge and release["created_at"][:10] >= STICHTAG:
            ohne.append((linie, release["tag_name"]))
    return listen, ohne


def schluessel(t):
    ende = "!" if t["ausgenutzt"] else ""
    return [f"{t['linie']}|{t['paket']}|{k}{ende}" for k in sorted(t["kennungen"])]


def bekannte(issues):
    gemerkt = set()
    for issue in issues:
        for block in re.findall(r"<!-- vp-treffer\n(.*?)\n-->", issue.get("body") or "", re.S):
            gemerkt.update(block.split("\n"))
    return gemerkt


def neue(treffer, gemerkt):
    """Noch nie gemeldet - oder bisher nur als bekannt gemeldet und jetzt ausgenutzt."""
    return [t for t in treffer
            if not any(s in gemerkt or s + "!" in gemerkt for s in schluessel(t))]


def kennung(t):
    for anfang in ("CVE-", "GHSA-", "GO-", "EUVD-"):
        for k in sorted(t["kennungen"]):
            if k.startswith(anfang):
                return k
    return sorted(t["kennungen"])[0]


def datum(enisa):
    m = re.match(r"\w{3} \d{1,2}, \d{4}", enisa)
    if not m:
        return enisa
    return dt.datetime.strptime(m.group(0), "%b %d, %Y").strftime("%d.%m.%Y")


def liste(namen, hoechstens=4):
    namen = sorted(namen)
    return ", ".join(namen[:hoechstens]) + (f" und {len(namen) - hoechstens} weitere" if len(namen) > hoechstens else "")


def bericht(treffer):
    """Markdown eines Meldungs-Issues: ausgenutzte einzeln und zuerst, der Rest je Paket."""
    zeilen = []
    ausgenutzt = [t for t in treffer if t["ausgenutzt"]]
    if ausgenutzt:
        zeilen += ["## Ausgenutzt laut ENISA", ""]
        for t in ausgenutzt:
            zweifel = "" if t["sicher"] else " **Version nicht bestätigt, bitte prüfen.**"
            zeilen.append(
                f"- **[{kennung(t)}]({t['link']})** in {t['paket']} {liste(t['versionen'])}, "
                f"{LINIEN[t['linie']]} ({liste(t['teile'])}), ausgenutzt seit {datum(t['ausgenutzt'])}.{zweifel} "
                f"{t['titel']} Fassungen: {liste(t['fassungen'])}.")
        zeilen.append("")
    for linie, titel in LINIEN.items():
        rest = {}
        for t in treffer:
            if not t["ausgenutzt"] and t["linie"] == linie:
                rest.setdefault((t["paket"], liste(t["versionen"]), liste(t["teile"])), []).append(t)
        if not rest:
            continue
        zeilen += [f"## Weitere neue Lücken: {titel}", "", "| Bestandteil | Version | Teil | Lücken | Fassungen |",
                   "|---|---|---|---|---|"]
        for (paket, version, teile), liste_t in sorted(rest.items()):
            links = ", ".join(f"[{kennung(t)}]({t['link']}){'' if t['sicher'] else ' (möglich)'}" for t in liste_t)
            fassungen = liste(set().union(*(t["fassungen"] for t in liste_t)))
            zeilen.append(f"| {paket} | {version} | {teile} | {links} | {fassungen} |")
        zeilen.append("")
    zeilen += [
        "Die Treffer beruhen auf dem Vergleich der Versionen; ob eine Lücke auf der Box erreichbar ist, ist nicht geprüft. "
        "Kein Release wurde angehalten und keine Box geändert. Meldepflichtig wird eine Lücke erst, wenn sie in unseren "
        "Boxen ausgenutzt wird: docs/cra-meldepflicht.md.", "",
        "<!-- vp-treffer", *sorted({s for t in treffer for s in schluessel(t)}), "-->"]
    return "\n".join(zeilen)


def ohne_stueckliste(fassungen):
    zeilen = ["Diese Fassungen haben keine Stückliste als Release-Anhang und werden deshalb nicht geprüft.",
              "Der Release-Lauf sagt im Schritt „Stückliste“, warum.", ""]
    zeilen += [f"- {LINIEN[linie]}: {tag}" for linie, tag in fassungen]
    zeilen += ["", "<!-- vp-treffer", *[f"{linie}|stueckliste|{tag}" for linie, tag in fassungen], "-->"]
    return "\n".join(zeilen)


def melde(forge, treffer, ohne, issues, heute):
    gemerkt = bekannte(issues)
    frisch = neue(treffer, gemerkt)
    for i in range(0, len(frisch), JE_ISSUE):
        stueck = frisch[i:i + JE_ISSUE]
        n = sum(1 for t in stueck if t["ausgenutzt"])
        titel = f"Lücken in Box-Versionen {heute}: " + (
            f"{n} ausgenutzt, {len(stueck) - n} weitere" if n else f"{len(stueck)} neu")
        if len(frisch) > JE_ISSUE:
            titel += f" (Teil {i // JE_ISSUE + 1})"
        forge.anlegen(titel, bericht(stueck))
    fehlen = [(linie, tag) for linie, tag in ohne if f"{linie}|stueckliste|{tag}" not in gemerkt]
    if fehlen:
        forge.anlegen(f"Box-Fassungen ohne Stückliste {heute}", ohne_stueckliste(fehlen))
    return frisch, fehlen


def offen(issues, titel):
    return next((i for i in issues if i["title"] == titel and i["state"] == "open"), None)


def herzschlag_text(zeit, satz):
    return f"{satz}\n\nDieser Issue wird vom Lauf fortgeschrieben; bitte offen lassen.\n\n<!-- vp-herzschlag {zeit.isoformat()} -->"


def schlage(forge, issues, satz):
    stand = offen(issues, HERZSCHLAG)
    text = herzschlag_text(jetzt(), satz)
    if stand:
        forge.aendern(stand["number"], body=text)
    else:
        forge.anlegen(HERZSCHLAG, text)


def ausfall(forge, grund, jedes_mal=True):
    lauf_url = ""
    if os.environ.get("GITHUB_RUN_NUMBER"):
        basis = os.environ.get("GITHUB_SERVER_URL", "").rstrip("/")
        lauf_url = f"\n\nLauf: {basis}/{forge.repo}/actions/runs/{os.environ['GITHUB_RUN_NUMBER']}"
    text = f"{grund}\n\nSolange dieser Issue offen ist, kann eine neue Lücke unbemerkt bleiben.{lauf_url}"
    alarm = offen(forge.issues(), AUSFALL)
    if not alarm:
        forge.anlegen(AUSFALL, text)
    elif jedes_mal:
        forge.kommentieren(alarm["number"], text)


def lauf(forge, netz=None):
    listen, ohne = stuecklisten(forge)
    if not listen:
        raise SystemExit("Keine einzige Stückliste gefunden")
    treffer, ausfaelle = quellen.pruefe(listen, netz)
    issues = forge.issues()
    frisch, fehlen = melde(forge, treffer, ohne, issues, jetzt().strftime("%d.%m.%Y"))
    satz = (f"{len(listen)} Stücklisten geprüft, {len(treffer)} Treffer, davon {len(frisch)} neu gemeldet; "
            f"{len(fehlen)} Fassungen neu ohne Stückliste.")
    print(satz)
    if ausfaelle:
        grund = "Nicht alle Quellen waren lesbar, der Lauf ist unvollständig:\n\n" + "\n".join(f"- {a}" for a in ausfaelle)
        # Gemeldet wird er vom Schritt "Ausfall melden" des Workflows, der auch jeden Abbruch meldet.
        print(grund, file=sys.stderr)
        if os.environ.get("AUSFALL_GRUND"):
            with open(os.environ["AUSFALL_GRUND"], "w", encoding="utf-8") as f:
                f.write(grund)
        return 1
    schlage(forge, issues, f"Letzter vollständiger Lauf: {jetzt().strftime('%d.%m.%Y %H:%M')} UTC. {satz}")
    alarm = offen(issues, AUSFALL)
    if alarm:
        forge.kommentieren(alarm["number"], "Der Lauf ist wieder vollständig durchgelaufen.")
        forge.aendern(alarm["number"], state="closed")
    return 0


def waechter(forge):
    """Unabhaengig vom Zeitplan: ohne Herzschlag beginnt die Frist mit dem ersten Aufruf."""
    issues = forge.issues()
    stand = offen(issues, HERZSCHLAG)
    m = stand and re.search(r"<!-- vp-herzschlag (\S+) -->", stand.get("body") or "")
    if not m:
        schlage(forge, issues, "Noch kein vollständiger Lauf.")
        return 0
    alter = jetzt() - dt.datetime.fromisoformat(m.group(1))
    if alter <= FRIST:
        print(f"Letzter Lauf vor {int(alter.total_seconds() // 3600)} Stunden.")
        return 0
    ausfall(forge, f"Seit {int(alter.total_seconds() // 3600)} Stunden ist kein Abgleich vollständig gelaufen. "
            "Prüfen, ob der Workflow „stueckliste-abgleich.yaml“ startet und der Runner läuft.", jedes_mal=False)
    return 1


def main(argv):
    if not argv or argv[0] not in ("pruefen", "lauf", "ausfall", "waechter"):
        print(__doc__, file=sys.stderr)
        return 2
    befehl, rest = argv[0], argv[1:]
    if befehl == "pruefen":
        listen = []
        for datei in rest:
            with open(datei, encoding="utf-8") as f:
                listen.append(json.load(f))
        treffer, ausfaelle = quellen.pruefe(listen)
        print(bericht(treffer))
        for a in ausfaelle:
            print(f"Quelle ausgefallen: {a}", file=sys.stderr)
        return 1 if ausfaelle else 0
    forge = Forge()
    if befehl == "lauf":
        return lauf(forge)
    if befehl == "ausfall":
        ausfall(forge, " ".join(rest) or "Der Lauf ist abgebrochen.")
        return 0
    return waechter(forge)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
