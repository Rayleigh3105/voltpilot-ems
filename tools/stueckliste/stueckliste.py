#!/usr/bin/env python3
"""Stueckliste (SBOM, CycloneDX 1.6 JSON) je Box-Fassung. Nur Standardbibliothek.

  stueckliste.py edge-light     --fassung TAG --ausgabe DATEI --programm PFAD...
  stueckliste.py edge-industrie --fassung TAG --ausgabe DATEI --programm PFAD...
  stueckliste.py docker         --fassung TAG --ausgabe DATEI --syft TEIL=DATEI...

Die Versionen der Grundlagen (OpenWrt-Abbild, WAGO-Firmware) kommen aus --repo,
also aus demselben Stand, den die Werkstatt aufspielt.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request

HIER = os.path.dirname(os.path.abspath(__file__))
WERKSTATT = "services/api/src/main/java/com/voltpilot/api/werkstatt"
OPENWRT = "https://downloads.openwrt.org/releases/{f}/targets/ramips/mt76x8/"


def holen(url):
    anfrage = urllib.request.Request(url, headers={"User-Agent": "stueckliste"})
    with urllib.request.urlopen(anfrage, timeout=120) as antwort:
        return antwort.read()


def lies(pfad):
    with open(pfad, encoding="utf-8") as f:
        return f.read()


def komponenten():
    return json.loads(lies(os.path.join(HIER, "komponenten.json")))


def teil(name, version, purl, bestandteil, cpe=None, typ="library"):
    k = {"type": typ, "name": name, "purl": purl,
         "properties": [{"name": "vp:teil", "value": bestandteil}]}
    if version:
        k["version"] = version
    if cpe:
        k["cpe"] = cpe
    return k


def cpe_mit_version(praefix, version):
    """CPE 2.3 aus "cpe:2.3:<a|o>:hersteller:produkt" und der Version ("9.9p1" -> 9.9, update p1)."""
    m = re.fullmatch(r"(\d[\d.]*)(p\d+)?", version or "")
    v, u = (m.group(1), m.group(2) or "*") if m else (version or "*", "*")
    return f"{praefix}:{v}:{u}:*:*:*:*:*:*"


def go_teile(info, bestandteil):
    """Aus der Ausgabe von `go version -m`: die Go-Fassung (stdlib) und die eingebauten Module."""
    kopf = re.match(r"\S.*: go(\d[\w.]*)", info)
    if not kopf:
        raise SystemExit(f"{bestandteil}: keine Go-Fassung in der Ausgabe von `go version -m`")
    teile = [teil("stdlib", kopf.group(1), f"pkg:golang/stdlib@{kopf.group(1)}", bestandteil)]
    for zeile in info.splitlines():
        felder = zeile.split("\t")[1:]
        if len(felder) >= 3 and felder[0] in ("dep", "=>"):
            if felder[0] == "=>":
                teile.pop()
            teile.append(teil(felder[1], felder[2], f"pkg:golang/{felder[1]}@{felder[2]}", bestandteil))
    return teile


def go_info(pfad):
    return subprocess.run(["go", "version", "-m", pfad], check=True, capture_output=True, text=True).stdout


def openwrt_fassung(repo):
    text = lies(os.path.join(repo, WERKSTATT, "WerkstattOpenWrt.java"))
    m = re.search(r'"(\d+\.\d+\.\d+)",\s*"openwrt-\1-', text)
    if not m:
        raise SystemExit("WerkstattOpenWrt.java: keine OpenWrt-Fassung gefunden")
    return m.group(1)


def openwrt_teil(name, version, fassung, bestandteil, cpes):
    purl = f"pkg:apk/openwrt/{name}@{version}?distro=openwrt-{fassung}"
    stamm = re.sub(r"\d{8}$", "", name)
    cpe = cpes.get(stamm)
    return teil(name, version, purl, bestandteil,
                cpe_mit_version(cpe, re.split(r"[~-]", version)[0]) if cpe else None)


def openwrt_abbild(fassung, abruf, cpes):
    """Die Pakete des Werksabbilds aus dem amtlichen Manifest, gegen die sha256sums des Verzeichnisses geprueft."""
    basis = OPENWRT.format(f=fassung)
    name = f"openwrt-{fassung}-ramips-mt76x8.manifest"
    manifest = abruf(basis + name)
    summen = abruf(basis + "sha256sums").decode()
    soll = next((z.split()[0] for z in summen.splitlines() if z.endswith(name)), None)
    if soll and soll != hashlib.sha256(manifest).hexdigest():
        raise SystemExit(f"{name}: Pruefsumme passt nicht zu {basis}sha256sums")
    teile = [teil("openwrt", fassung, f"pkg:generic/openwrt@{fassung}", "openwrt-abbild", typ="operating-system")]
    for zeile in manifest.decode().splitlines():
        if " - " not in zeile:
            continue
        paket, version = zeile.split(" - ", 1)
        if paket == "kernel":
            kern = re.split(r"[~-]", version)[0]
            teile.append(teil("linux-kernel", kern, f"pkg:generic/linux-kernel@{kern}", "openwrt-abbild"))
        else:
            teile.append(openwrt_teil(paket, version, fassung, "openwrt-abbild", cpes))
    if len(teile) < 2:
        raise SystemExit(f"{name}: keine Pakete gelesen")
    return teile


def openwrt_anhang(repo, cpes):
    pins = json.loads(lies(os.path.join(repo, "edge-light/openwrt/pakete.json")))
    teile = []
    for p in pins["pakete"]:
        m = re.fullmatch(r"(.+?)-(\d[^-]*(?:-r\d+)?)\.apk", p["datei"])
        if not m:
            raise SystemExit(f"pakete.json: Dateiname ohne Version: {p['datei']}")
        teile.append(openwrt_teil(m.group(1), m.group(2), pins["openwrt"], "openwrt-paket-anhang", cpes))
    return teile


def wago_firmware(repo):
    text = lies(os.path.join(repo, WERKSTATT, "WerkstattPfc200Firmware.java"))
    m = re.search(r'"(\d\d\.\d\d\.\d\d\(\d+\))"', text)
    if not m:
        raise SystemExit("WerkstattPfc200Firmware.java: keine Firmware-Fassung gefunden")
    return m.group(1)


def wago_teile(firmware):
    """Die Firmware und, soweit in komponenten.json belegt, was WAGO darin ausliefert (samt CODESYS-Laufzeit)."""
    index = firmware.split("(")[1].rstrip(")")
    wissen = komponenten()["wago_firmware"].get(firmware)
    fw = teil("wago-pfc200-firmware", firmware, f"pkg:generic/wago/pfc200-firmware@{urllib.parse.quote(firmware)}",
              "wago-firmware", f"cpe:2.3:o:wago:pfc200_firmware:{index}:*:*:*:*:*:*:*", typ="firmware")
    teile = [fw]
    if not wissen:
        fw["properties"].append({"name": "vp:bestandteile",
                                 "value": "unbekannt - in tools/stueckliste/komponenten.json nachtragen"})
        return teile
    fw["externalReferences"] = [{"type": "release-notes", "url": wissen["quelle"]}]
    for name, version, praefix in wissen["teile"]:
        teile.append(teil(name, version, f"pkg:generic/{name}@{version}", "wago-firmware",
                          cpe_mit_version(praefix, version) if praefix else None))
    return teile


def syft_teile(dokument, bestandteil):
    """Pakete eines Abbilds aus der CycloneDX-Ausgabe von syft (ohne Dateieintraege)."""
    cpes = komponenten()["cpe_abbild"]
    teile = []
    for k in dokument.get("components", []):
        purl = k.get("purl", "")
        if k["type"] == "operating-system":
            teile.append(teil(k["name"], k.get("version"), f"pkg:generic/{k['name']}@{k.get('version')}",
                              bestandteil, typ="operating-system"))
        elif purl.startswith(("pkg:apk/", "pkg:npm/", "pkg:golang/", "pkg:generic/")):
            version = k.get("version", "")
            if k["name"] == "stdlib":
                version = version.removeprefix("go")
            cpe = cpes.get(k["name"]) if purl.startswith("pkg:generic/") else None
            teile.append(teil(k["name"], version, purl, bestandteil,
                              cpe_mit_version(cpe, version) if cpe else None))
    if not teile:
        raise SystemExit(f"{bestandteil}: syft hat keine Pakete gefunden")
    return teile


def stueckliste(linie, fassung, teile):
    gesehen, eindeutig = set(), []
    for k in teile:
        schluessel = (k["purl"].split("?")[0], k["properties"][0]["value"])
        if schluessel not in gesehen:
            gesehen.add(schluessel)
            eindeutig.append(k)
    return {
        "bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
        "metadata": {
            "component": {"type": "firmware", "name": f"voltpilot-{linie}", "version": fassung},
            "properties": [{"name": "vp:linie", "value": linie}],
        },
        "components": sorted(eindeutig, key=lambda k: (k["properties"][0]["value"], k["name"], k["purl"])),
    }


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("linie", choices=("edge-light", "edge-industrie", "docker"))
    p.add_argument("--fassung", required=True)
    p.add_argument("--ausgabe", required=True)
    p.add_argument("--repo", default=os.path.join(HIER, "..", ".."))
    p.add_argument("--programm", action="append", default=[], help="Go-Programm, wie es ausgeliefert wird")
    p.add_argument("--syft", action="append", default=[], help="TEIL=CycloneDX-Datei von syft")
    a = p.parse_args(argv)

    teile = []
    if a.linie == "docker":
        if not a.syft:
            p.error("docker braucht --syft TEIL=DATEI")
        for eintrag in a.syft:
            name, datei = eintrag.split("=", 1)
            teile += syft_teile(json.loads(lies(datei)), name)
    else:
        if not a.programm:
            p.error(f"{a.linie} braucht --programm PFAD")
        for pfad in a.programm:
            teile += go_teile(go_info(pfad), os.path.basename(pfad))
        if a.linie == "edge-light":
            cpes = komponenten()["cpe_openwrt"]
            teile += openwrt_abbild(openwrt_fassung(a.repo), holen, cpes) + openwrt_anhang(a.repo, cpes)
        else:
            teile += wago_teile(wago_firmware(a.repo))
    dokument = stueckliste(a.linie, a.fassung, teile)
    with open(a.ausgabe, "w", encoding="utf-8") as f:
        json.dump(dokument, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print(f"{a.ausgabe}: {len(dokument['components'])} Bestandteile")


if __name__ == "__main__":
    sys.exit(main())
