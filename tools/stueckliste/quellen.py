"""Die vier Quellen des Abgleichs und wie ein Bestandteil gegen sie gelesen wird.

OSV (Go, npm, Alpine), die Sicherheitshinweise von OpenWrt auf GitHub, die NVD
(Bestandteile mit CPE) und die ENISA-Liste ausgenutzter Luecken (EUVD). Alle
ohne Anmeldung. Jede Quelle meldet ihren Ausfall als QuellenFehler; "keine
Treffer" darf nie aus einer nicht gelesenen Quelle entstehen.
"""
import concurrent.futures
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

OSV = "https://api.osv.dev/v1"
EUVD = "https://euvdservices.enisa.europa.eu/api/search?exploited=true&size=100&page={}"
NVD = "https://services.nvd.nist.gov/rest/json/cves/2.0"
GHSA = "https://api.github.com/repos/openwrt/{}/security-advisories?state=published&per_page=100"
OPENWRT_REPOS = ("openwrt", "luci", "uhttpd", "packages")
# Die NVD laesst ohne Schluessel 5 Anfragen je 30 s zu.
NVD_ABSTAND = 6.5
# Hersteller, deren ausgenutzte Luecken auch ohne Versionstreffer gemeldet werden.
EIGENE_HERSTELLER = ("openwrt", "wago", "codesys", "node-red")


class QuellenFehler(Exception):
    pass


class Netz:
    def __init__(self):
        self._nvd_zuletzt = 0.0

    def json(self, url, daten=None, kopf=None):
        kopf = {"User-Agent": "stueckliste-abgleich", "Accept": "application/json", **(kopf or {})}
        if url.startswith(NVD):
            schluessel = os.environ.get("NVD_API_KEY")
            if schluessel:
                kopf["apiKey"] = schluessel
            time.sleep(max(0.0, self._nvd_zuletzt + NVD_ABSTAND - time.monotonic()))
        if daten is not None:
            kopf["Content-Type"] = "application/json"
            daten = json.dumps(daten).encode()
        for versuch in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, data=daten, headers=kopf), timeout=120) as a:
                    return json.load(a), dict(a.headers)
            except urllib.error.HTTPError as f:
                if f.code == 404:
                    return None, {}
                if f.code not in (403, 429, 500, 502, 503, 504) or versuch == 3:
                    raise QuellenFehler(f"{url.split('?')[0]}: HTTP {f.code}") from f
            except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as f:
                if versuch == 3:
                    raise QuellenFehler(f"{url.split('?')[0]}: {f}") from f
            finally:
                if url.startswith(NVD):
                    self._nvd_zuletzt = time.monotonic()
            # Wartezeit nach einer Absage der Quelle, bevor derselbe Abruf noch einmal geht.
            time.sleep(10 * (versuch + 1))


def reihe(version):
    return [(1, int(t)) if t.isdigit() else (0, t) for t in re.findall(r"\d+|[a-z]+", version.lower())]


def vergleiche(a, b):
    """-1, 0, 1. "3.2" = "3.2.0", "9.9p1" > "9.9", "1.0rc1" < "1.0"."""
    x, y = reihe(a), reihe(b)
    for i in range(max(len(x), len(y))):
        if i < len(x) and i < len(y):
            if x[i] != y[i]:
                return -1 if x[i] < y[i] else 1
            continue
        rest, vorzeichen = (x[i:], 1) if i < len(x) else (y[i:], -1)
        if all(t == (1, 0) for t in rest):
            return 0
        return -vorzeichen if rest[0][1] in ("alpha", "beta", "rc", "pre") else vorzeichen
    return 0


def openwrt_version(version, mit_revision):
    revision = re.search(r"-r(\d+)$", version)
    stamm = re.sub(r"-r\d+$", "", version).split("~")[0]
    return f"{stamm}.{revision.group(1) if revision else 0}" if mit_revision else stamm


def openwrt_betroffen(version, bereich):
    """True/False fuer lesbare Bereiche wie ">= 24.10.0, < 25.12.6", sonst None."""
    ergebnis = True
    for klausel in bereich.split(","):
        m = re.fullmatch(r"\s*(<=|>=|<|>|=)\s*(\d+(?:\.\d+)*(?:~[0-9a-f]+)?(?:-r\d+)?)\s*", klausel)
        if not m:
            return None
        op, grenze = m.groups()
        mit = bool(re.search(r"-r\d+$", grenze))
        c = vergleiche(openwrt_version(version, mit), openwrt_version(grenze, mit))
        ergebnis &= {"<": c < 0, "<=": c <= 0, ">": c > 0, ">=": c >= 0, "=": c == 0}[op]
    return ergebnis


class Enisa:
    def __init__(self, netz):
        self.eintraege, seite = [], 0
        while True:
            antwort, _ = netz.json(EUVD.format(seite))
            if not antwort or "items" not in antwort:
                raise QuellenFehler("ENISA (EUVD): unerwartete Antwort")
            self.eintraege += antwort["items"]
            if not antwort["items"] or len(self.eintraege) >= antwort.get("total", 0):
                break
            seite += 1
        if not self.eintraege:
            raise QuellenFehler("ENISA (EUVD): leere Liste ausgenutzter Luecken")
        self.nach_kennung = {}
        for e in self.eintraege:
            for k in self.kennungen(e):
                self.nach_kennung[k] = e

    @staticmethod
    def kennungen(eintrag):
        return {eintrag["id"], *(eintrag.get("aliases") or "").split()}

    @staticmethod
    def hersteller(eintrag):
        namen = [v["vendor"]["name"] for v in eintrag.get("enisaIdVendor") or []]
        namen += [p["product"]["name"] for p in eintrag.get("enisaIdProduct") or []]
        return " ".join(namen).lower()

    def seit(self, kennungen):
        for k in kennungen:
            if k in self.nach_kennung:
                return self.nach_kennung[k].get("exploitedSince") or "unbekannt"
        return None


def treffer(bestandteil, kennungen, titel, link, quelle, sicher=True):
    return {"purl": bestandteil["purl"], "paket": bestandteil["name"], "version": bestandteil.get("version", "?"),
            "teil": bestandteil["properties"][0]["value"], "kennungen": sorted(kennungen),
            "titel": " ".join((titel or "").split())[:160], "link": link, "quelle": quelle, "sicher": sicher}


def osv_frage(k):
    """Die OSV-Anfrage zu einem Bestandteil, oder None, wenn OSV ihn nicht kennt."""
    purl, version = k["purl"], k.get("version", "")
    if not version:
        return None
    if purl.startswith("pkg:golang/"):
        if version.startswith("("):
            return None
        return {"package": {"ecosystem": "Go", "name": k["name"]}, "version": version.removeprefix("v")}
    if purl.startswith("pkg:npm/"):
        name = urllib.parse.unquote(purl[len("pkg:npm/"):].split("?")[0].rsplit("@", 1)[0])
        return {"package": {"ecosystem": "npm", "name": name}, "version": version}
    if purl.startswith("pkg:apk/alpine/"):
        angaben = urllib.parse.parse_qs(purl.partition("?")[2])
        m = re.match(r"alpine-(\d+\.\d+)", angaben.get("distro", [""])[0])
        if not m:
            raise QuellenFehler(f"{purl}: Alpine-Fassung fehlt in der Stueckliste")
        name = angaben.get("upstream", [k["name"]])[0].split()[0].split("@")[0]
        return {"package": {"ecosystem": f"Alpine:v{m.group(1)}", "name": name}, "version": version}
    return None


def quellpaket(k, frage):
    """Alpine-Unterpakete (openssh-keygen, git-init-template) sind eine Meldung je Quellpaket."""
    if k["purl"].startswith("pkg:apk/alpine/"):
        return {**k, "name": frage["package"]["name"]}
    return k


def aus_osv(bestandteile, netz):
    fragen = {}
    for k in bestandteile:
        frage = osv_frage(k)
        if frage:
            fragen.setdefault(json.dumps(frage, sort_keys=True), (frage, []))[1].append(quellpaket(k, frage))
    offen = [(f, teile, None) for f, teile in fragen.values()]
    gefunden = []
    while offen:
        stapel, offen = offen[:500], offen[500:]
        anfragen = [{**f, **({"page_token": s} if s else {})} for f, _, s in stapel]
        antwort, _ = netz.json(f"{OSV}/querybatch", {"queries": anfragen})
        if not antwort or len(antwort.get("results", [])) != len(anfragen):
            raise QuellenFehler("OSV: unerwartete Antwort")
        for (frage, teile, _), ergebnis in zip(stapel, antwort["results"]):
            gefunden += [(v["id"], t) for v in ergebnis.get("vulns", []) for t in teile]
            if ergebnis.get("next_page_token"):
                offen.append((frage, teile, ergebnis["next_page_token"]))
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        ids = sorted({i for i, _ in gefunden})
        saetze = dict(zip(ids, pool.map(lambda i: netz.json(f"{OSV}/vulns/{i}")[0], ids)))
    ergebnisse = []
    for i, t in gefunden:
        satz = saetze[i]
        if satz is None:
            raise QuellenFehler(f"OSV: {i} gemeldet, aber nicht abrufbar")
        if satz.get("withdrawn"):
            continue
        kennungen = {i, *satz.get("aliases", []), *satz.get("upstream", [])}
        kennungen |= set(re.findall(r"CVE-\d{4}-\d+", i))
        ergebnisse.append(treffer(t, kennungen, satz.get("summary") or satz.get("details"),
                                  f"https://osv.dev/vulnerability/{i}", "OSV"))
    return ergebnisse


def openwrt_hinweise(netz):
    token = os.environ.get("STUECKLISTE_GH_TOKEN")
    kopf = {"Authorization": f"Bearer {token}"} if token else {}
    hinweise = []
    for repo in OPENWRT_REPOS:
        url = GHSA.format(repo)
        while url:
            seite, antwort_kopf = netz.json(url, kopf=kopf)
            if not isinstance(seite, list):
                raise QuellenFehler(f"OpenWrt-Hinweise ({repo}): unerwartete Antwort")
            hinweise += seite
            weiter = re.search(r'<([^>]+)>; rel="next"', antwort_kopf.get("Link") or antwort_kopf.get("link") or "")
            url = weiter.group(1) if weiter else None
    if not hinweise:
        raise QuellenFehler("OpenWrt-Hinweise: keine gelesen")
    return hinweise


def aus_openwrt(bestandteile, hinweise):
    pakete, abbilder = {}, {}
    for k in bestandteile:
        if k["purl"].startswith("pkg:apk/openwrt/"):
            pakete.setdefault(re.sub(r"\d{8}$", "", k["name"]), []).append(k)
        elif k["purl"].startswith("pkg:generic/openwrt@"):
            abbilder[k["version"]] = k
    ergebnisse = []
    for h in hinweise:
        kennungen = {h["ghsa_id"], h.get("cve_id") or h["ghsa_id"]}
        for v in h.get("vulnerabilities") or []:
            name = (v.get("package") or {}).get("name") or ""
            name = re.sub(r"[\s\u200b]", "", name).lower()
            bereich = (v.get("vulnerable_version_range") or "").replace("\u200b", "")
            kandidaten = list(abbilder.values()) if name == "openwrt" else pakete.get(name, [])
            for k in kandidaten:
                betroffen = openwrt_betroffen(k["version"], bereich)
                if betroffen is None:
                    # Ohne lesbare Grenze zaehlt nur ein Hinweis, der juenger ist als das Paket.
                    stand = re.match(r"(20\d\d)\.(\d\d)\.(\d\d)", k["version"])
                    if not stand or h["published_at"][:10] <= "-".join(stand.groups()):
                        continue
                elif not betroffen:
                    continue
                ergebnisse.append(treffer(k, kennungen, h["summary"], h["html_url"], "OpenWrt",
                                          sicher=betroffen is True))
    return ergebnisse


def nvd_saetze(netz, praefix):
    saetze, ab = [], 0
    while True:
        antwort, _ = netz.json(f"{NVD}?" + urllib.parse.urlencode(
            {"virtualMatchString": praefix, "resultsPerPage": 2000, "startIndex": ab}))
        if not antwort or "vulnerabilities" not in antwort:
            raise QuellenFehler(f"NVD: unerwartete Antwort zu {praefix}")
        saetze += [v["cve"] for v in antwort["vulnerabilities"]]
        ab += antwort["resultsPerPage"]
        if ab >= antwort["totalResults"] or not antwort["resultsPerPage"]:
            return saetze


def nvd_betroffen(cve, cpe):
    """True: in einem genannten Bereich. None: die NVD nennt "alle Versionen" ohne Grenze. Sonst False."""
    gesucht = cpe.split(":")
    version = gesucht[5] + ("" if gesucht[6] == "*" else gesucht[6])
    ohne_grenze = False
    for block in cve.get("configurations", []):
        for knoten in block.get("nodes", []):
            for m in knoten.get("cpeMatch", []):
                teile = m["criteria"].split(":")
                if not m.get("vulnerable") or teile[2:5] != gesucht[2:5]:
                    continue
                grenzen = [(m.get(n), pruefe) for n, pruefe in (
                    ("versionStartIncluding", lambda c: c >= 0), ("versionStartExcluding", lambda c: c > 0),
                    ("versionEndIncluding", lambda c: c <= 0), ("versionEndExcluding", lambda c: c < 0)) if m.get(n)]
                if grenzen:
                    if all(pruefe(vergleiche(version, g)) for g, pruefe in grenzen):
                        return True
                elif teile[5] == "*":
                    ohne_grenze = True
                elif teile[5] != "-":
                    genannt = teile[5] + ("" if teile[6] in ("*", "-") else teile[6])
                    if vergleiche(version, genannt) == 0:
                        return True
    return None if ohne_grenze else False


def aus_nvd(bestandteile, netz):
    produkte = {}
    for k in bestandteile:
        if k.get("cpe"):
            produkte.setdefault(":".join(k["cpe"].split(":")[:5]), []).append(k)
    ergebnisse = []
    for praefix, teile in sorted(produkte.items()):
        for cve in nvd_saetze(netz, praefix):
            if cve.get("vulnStatus") == "Rejected":
                continue
            for k in teile:
                betroffen = nvd_betroffen(cve, k["cpe"])
                if betroffen is not False:
                    titel = next((d["value"] for d in cve.get("descriptions", []) if d["lang"] == "en"), "")
                    ergebnisse.append(treffer(k, {cve["id"]}, titel,
                                              f"https://nvd.nist.gov/vuln/detail/{cve['id']}", "NVD",
                                              sicher=betroffen is True))
    return ergebnisse


def kernel_bereiche(netz, cve):
    """Betroffen-Pruefungen je Kernel-Version: aus OSV, sonst aus der NVD, sonst None."""
    satz, _ = netz.json(f"{OSV}/vulns/{cve}")
    bereiche = [r["events"] for a in (satz or {}).get("affected", [])
                if (a.get("package") or {}).get("name") == "Kernel"
                for r in a.get("ranges", []) if r["type"] == "ECOSYSTEM"]
    if bereiche:
        return lambda version: any(
            vergleiche(version, b[0]["introduced"]) >= 0
            and all(vergleiche(version, e["fixed"]) < 0 for e in b[1:] if "fixed" in e)
            and all(vergleiche(version, e["last_affected"]) <= 0 for e in b[1:] if "last_affected" in e)
            for b in bereiche)
    antwort, _ = netz.json(f"{NVD}?cveId={cve}")
    if not antwort or "vulnerabilities" not in antwort:
        raise QuellenFehler(f"NVD: unerwartete Antwort zu {cve}")
    saetze = [v["cve"] for v in antwort["vulnerabilities"]]
    if not any(":linux:linux_kernel:" in m["criteria"] for c in saetze for b in c.get("configurations", [])
               for n in b.get("nodes", []) for m in n.get("cpeMatch", [])):
        return None
    return lambda version: any(
        nvd_betroffen(c, f"cpe:2.3:o:linux:linux_kernel:{version}:*:*:*:*:*:*:*") is not False for c in saetze)


def aus_kernel(bestandteile, netz, enisa):
    """Der Linux-Kernel nur gegen die ausgenutzten Luecken: nach Version allein haette er Tausende."""
    kerne = [k for k in bestandteile if k["name"] == "linux-kernel"]
    if not kerne:
        return []
    ergebnisse = []
    for eintrag in enisa.eintraege:
        if "linux" not in enisa.hersteller(eintrag):
            continue
        for cve in sorted(k for k in enisa.kennungen(eintrag) if k.startswith("CVE-")):
            betroffen = kernel_bereiche(netz, cve)
            for k in kerne:
                if betroffen and not betroffen(k["version"]):
                    continue
                # Nennt keine Quelle einen Bereich, zaehlt nur, was juenger ist als die LTS-Linien der Boxen.
                if not betroffen and int(cve.split("-")[1]) < 2024:
                    continue
                ergebnisse.append(treffer(k, {cve, eintrag["id"]}, eintrag.get("description"),
                                          f"https://euvd.enisa.europa.eu/vulnerability/{eintrag['id']}",
                                          "ENISA", sicher=betroffen is not None))
    return ergebnisse


def aus_herstellerliste(bestandteile, enisa):
    """Ausgenutzte Luecken von OpenWrt, WAGO, CODESYS und Node-RED, auch ohne passende Version."""
    ergebnisse = []
    for hersteller in EIGENE_HERSTELLER:
        eigene = [k for k in bestandteile
                  if hersteller in k["name"].lower() and k.get("version")]
        for eintrag in enisa.eintraege:
            if eigene and hersteller in enisa.hersteller(eintrag):
                k = eigene[0]
                ergebnisse.append(treffer(
                    k, enisa.kennungen(eintrag), eintrag.get("description"),
                    f"https://euvd.enisa.europa.eu/vulnerability/{eintrag['id']}", "ENISA", sicher=False))
    return ergebnisse


def pruefe(stuecklisten, netz=None):
    """Alle Treffer zu den Stuecklisten und die Liste der ausgefallenen Quellen."""
    netz = netz or Netz()
    bestandteile = {}
    for s in stuecklisten:
        linie = s["metadata"]["properties"][0]["value"]
        fassung = s["metadata"]["component"]["version"]
        for k in s["components"]:
            schluessel = (linie, k["properties"][0]["value"], k["purl"], k.get("cpe"))
            bestandteile.setdefault(schluessel, (k, set()))[1].add(fassung)

    ausfaelle, roh = [], []
    try:
        enisa = Enisa(netz)
    except QuellenFehler as f:
        enisa, ausfaelle = None, [str(f)]
    linien = sorted({s[0] for s in bestandteile})
    hinweise = None
    if any(s[2].startswith("pkg:apk/openwrt/") for s in bestandteile):
        try:
            hinweise = openwrt_hinweise(netz)
        except QuellenFehler as f:
            ausfaelle.append(str(f))
    for linie in linien:
        je_teil = {id(k): (k, fassungen, s[1]) for s, (k, fassungen) in bestandteile.items() if s[0] == linie}
        teile = [k for k, _, _ in je_teil.values()]
        quellen = [lambda: aus_osv(teile, netz), lambda: aus_nvd(teile, netz)]
        if hinweise:
            quellen.append(lambda: aus_openwrt(teile, hinweise))
        if enisa:
            quellen += [lambda: aus_kernel(teile, netz, enisa), lambda: aus_herstellerliste(teile, enisa)]
        fassungen = {}
        for k, f, bestandteil in je_teil.values():
            fassungen.setdefault((bestandteil, k["purl"]), set()).update(f)
        for quelle in quellen:
            try:
                for t in quelle():
                    t["linie"] = linie
                    t["fassungen"] = fassungen[(t["teil"], t["purl"])]
                    roh.append(t)
            except QuellenFehler as f:
                if str(f) not in ausfaelle:
                    ausfaelle.append(str(f))

    for t in roh:
        t["ausgenutzt"] = enisa.seit(t["kennungen"]) if enisa else None
    return zusammenfassen(roh), ausfaelle


def zusammenfassen(roh):
    """Dieselbe Luecke im selben Paket einer Linie ist ein Treffer, auch ueber Versionen und Quellen hinweg."""
    gruppen = []
    index = {}
    for t in roh:
        schluessel = [(t["linie"], t["paket"], k) for k in t["kennungen"]]
        g = next((index[s] for s in schluessel if s in index), None)
        if g is None:
            g = {**t, "kennungen": set(), "versionen": set(), "fassungen": set(), "teile": set()}
            gruppen.append(g)
        g["kennungen"].update(t["kennungen"])
        g["versionen"].add(t["version"])
        g["fassungen"].update(t["fassungen"])
        g["teile"].add(t["teil"])
        g["ausgenutzt"] = g["ausgenutzt"] or t["ausgenutzt"]
        g["sicher"] = g["sicher"] or t["sicher"]
        for s in schluessel:
            index[s] = g
    return sorted(gruppen, key=lambda g: (not g["ausgenutzt"], g["linie"], g["paket"], sorted(g["kennungen"])))
