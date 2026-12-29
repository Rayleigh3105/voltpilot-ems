"""Der Abgleich gegen aufgezeichnete Antworten der echten Quellen (daten/quellen-antworten.json).

Quelle der Absicht ist der Auftrag zur Stueckliste: neue Treffer, ausgenutzte
zuerst, nur einmal; ein Ausfall wird gesagt; und am Stand vor den Updates muss
der Abgleich die kritische uhttpd-Luecke, die Kernel-Luecke CVE-2026-53362 und
die Go-Luecken finden.
"""
import datetime as dt
import json
import os
import shutil
import sys
import tempfile
import unittest
import urllib.parse

HIER = os.path.dirname(os.path.abspath(__file__))
WERKZEUG = os.path.dirname(HIER)
sys.path.insert(0, WERKZEUG)

import abgleich  # noqa: E402
import quellen  # noqa: E402
import stueckliste  # noqa: E402

with open(os.path.join(HIER, "daten", "quellen-antworten.json"), encoding="utf-8") as f:
    ANTWORTEN = json.load(f)


class Aufzeichnung:
    """Steht fuer quellen.Netz: nur aufgezeichnete Adressen, alles andere ist ein Testfehler."""

    def __init__(self, ausgefallen=None):
        self.ausgefallen = ausgefallen

    def json(self, url, daten=None, kopf=None):
        if self.ausgefallen and self.ausgefallen in url:
            raise quellen.QuellenFehler(f"{url.split('?')[0]}: HTTP 503")
        if url == f"{quellen.OSV}/querybatch":
            eine = ANTWORTEN[url]["results"][0]
            return {"results": [eine if q["package"]["name"] == "golang.org/x/sys" else {} for q in daten["queries"]]}, {}
        if url.startswith(f"{quellen.OSV}/vulns/"):
            return ANTWORTEN.get(url), {}
        if url.startswith("https://api.github.com/repos/openwrt/"):
            return (ANTWORTEN["openwrt"] if "/openwrt/uhttpd/" in url else []), {}
        if "virtualMatchString" in url:
            praefix = urllib.parse.parse_qs(url.partition("?")[2])["virtualMatchString"][0]
            return ANTWORTEN[f"nvd:{praefix}"], {}
        return ANTWORTEN[url], {}


def bestand(linie, *namen):
    """Die genannten Bestandteile aus der Stueckliste des alten Standes."""
    with open(os.path.join(WERKZEUG, "bestand", f"{linie}.cdx.json"), encoding="utf-8") as f:
        liste = json.load(f)
    liste["components"] = [k for k in liste["components"] if k["name"] in namen]
    return liste


def alter_stand():
    return [bestand("edge-light", "uhttpd", "linux-kernel"),
            bestand("edge-industrie", "golang.org/x/sys", "linux-kernel", "codesys-runtime")]


def fund(treffer, linie, kennung):
    return [t for t in treffer if t["linie"] == linie and kennung in t["kennungen"]]


class Abgleich(unittest.TestCase):
    def test_alter_stand_findet_uhttpd_kernel_und_go_ausgenutzte_zuerst(self):
        treffer, ausfaelle = quellen.pruefe(alter_stand(), Aufzeichnung())
        self.assertEqual(ausfaelle, [])
        self.assertEqual(len(fund(treffer, "edge-light", "GHSA-788h-w5m4-j5xv")), 1)
        self.assertEqual(len(fund(treffer, "edge-industrie", "CVE-2026-39824")), 1)
        self.assertEqual(len(fund(treffer, "edge-industrie", "CVE-2025-41738")), 1)
        for linie in ("edge-light", "edge-industrie"):
            self.assertTrue(fund(treffer, linie, "CVE-2026-53362")[0]["ausgenutzt"])
        ausgenutzt = [bool(t["ausgenutzt"]) for t in treffer]
        self.assertEqual(ausgenutzt, sorted(ausgenutzt, reverse=True))

    def test_behobene_uhttpd_fassung_wird_nicht_gemeldet(self):
        neu = bestand("edge-light", "uhttpd")
        neu["components"][0]["version"] = "2026.11.05~93b05e0b-r1"
        treffer, _ = quellen.pruefe([neu], Aufzeichnung())
        self.assertEqual(fund(treffer, "edge-light", "GHSA-788h-w5m4-j5xv"), [])

    def test_kernel_luecke_ohne_bereich_bei_osv_wird_nach_der_nvd_entschieden(self):
        # CVE-2024-1086 ist seit 6.6.15 behoben; nur die NVD nennt das.
        treffer, _ = quellen.pruefe(alter_stand(), Aufzeichnung())
        self.assertEqual(fund(treffer, "edge-industrie", "CVE-2024-1086"), [])
        self.assertEqual(len(fund(treffer, "edge-industrie", "CVE-2024-50302")), 1)

    def test_ausgefallene_quelle_wird_genannt(self):
        for adresse in ("euvdservices", "api.osv.dev", "api.github.com", "services.nvd"):
            with self.subTest(adresse):
                _, ausfaelle = quellen.pruefe(alter_stand(), Aufzeichnung(ausgefallen=adresse))
                self.assertTrue(any(adresse in a for a in ausfaelle), ausfaelle)


class Forge:
    """Steht fuer abgleich.Forge: Issues und Releases im Speicher."""

    repo = "mamotec/voltpilot-ems"

    def __init__(self, releases=()):
        self._issues, self.kommentare, self._releases = [], [], list(releases)

    def issues(self):
        return [dict(i) for i in self._issues]

    def anlegen(self, titel, text):
        self._issues.append({"number": len(self._issues) + 1, "title": titel, "body": text, "state": "open"})

    def aendern(self, nummer, **felder):
        self._issues[nummer - 1].update(felder)

    def kommentieren(self, nummer, text):
        self.kommentare.append((nummer, text))

    def releases(self):
        return self._releases

    def titel(self):
        return [i["title"] for i in self._issues]


class Lauf(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.mkdtemp()
        os.mkdir(os.path.join(ordner, "bestand"))
        for liste in alter_stand():
            name = liste["metadata"]["properties"][0]["value"]
            with open(os.path.join(ordner, "bestand", f"{name}.cdx.json"), "w", encoding="utf-8") as f:
                json.dump(liste, f)
        self.addCleanup(shutil.rmtree, ordner)
        self.addCleanup(setattr, abgleich, "HIER", abgleich.HIER)
        abgleich.HIER = ordner

    def meldungen(self, forge):
        return [i for i in forge.issues() if i["title"].startswith("Lücken in Box-Versionen")]

    def test_zweiter_lauf_meldet_nichts_noch_einmal(self):
        forge = Forge()
        self.assertEqual(abgleich.lauf(forge, Aufzeichnung()), 0)
        self.assertEqual(len(self.meldungen(forge)), 1)
        self.assertTrue(self.meldungen(forge)[0]["body"].startswith("## Ausgenutzt laut ENISA"))
        forge.aendern(self.meldungen(forge)[0]["number"], state="closed")
        self.assertEqual(abgleich.lauf(forge, Aufzeichnung()), 0)
        self.assertEqual(len(self.meldungen(forge)), 1)

    def test_bekannte_luecke_wird_neu_gemeldet_sobald_sie_ausgenutzt_wird(self):
        euvd = quellen.EUVD.format(0)
        alle = ANTWORTEN[euvd]
        self.addCleanup(ANTWORTEN.__setitem__, euvd, alle)
        forge = Forge()
        abgleich.lauf(forge, Aufzeichnung())
        sys_luecke = {"id": "EUVD-TEST", "aliases": "CVE-2026-39824\n", "exploitedSince": "Dec 28, 2026, 12:00:00 AM"}
        ANTWORTEN[euvd] = {"items": alle["items"] + [sys_luecke], "total": alle["total"] + 1}
        abgleich.lauf(forge, Aufzeichnung())
        zweite = self.meldungen(forge)[1]
        self.assertIn("1 ausgenutzt, 0 weitere", zweite["title"])
        self.assertIn("CVE-2026-39824", zweite["body"])
        self.assertIn("ausgenutzt seit 28.12.2026", zweite["body"])

    def test_release_ohne_stueckliste_wird_einmal_genannt(self):
        forge = Forge([{"tag_name": "edge-light-2027.01.1", "created_at": "2027-01-04T10:00:00Z", "assets": []},
                       {"tag_name": "edge-2026.08.1", "created_at": "2026-08-01T10:00:00Z", "assets": []}])
        abgleich.lauf(forge, Aufzeichnung())
        abgleich.lauf(forge, Aufzeichnung())
        fehlend = [i for i in forge.issues() if i["title"].startswith("Box-Fassungen ohne Stückliste")]
        self.assertEqual(len(fehlend), 1)
        self.assertIn("Edge Light: edge-light-2027.01.1", fehlend[0]["body"])
        self.assertNotIn("edge-2026.08.1", fehlend[0]["body"])

    def test_ausfall_einer_quelle_schlaegt_fehl_und_nennt_den_grund(self):
        forge = Forge()
        with tempfile.NamedTemporaryFile("r", encoding="utf-8") as grund:
            os.environ["AUSFALL_GRUND"] = grund.name
            self.addCleanup(os.environ.pop, "AUSFALL_GRUND", None)
            self.assertEqual(abgleich.lauf(forge, Aufzeichnung(ausgefallen="api.github.com")), 1)
            self.assertIn("api.github.com", grund.read())
        self.assertNotIn(abgleich.HERZSCHLAG, forge.titel())

    def test_waechter_meldet_nach_36_stunden_einmal_und_der_naechste_lauf_schliesst(self):
        forge = Forge()
        self.assertEqual(abgleich.waechter(forge), 0)
        self.assertEqual(forge.titel(), [abgleich.HERZSCHLAG])
        alt = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=37)
        forge.aendern(1, body=abgleich.herzschlag_text(alt, "Stand"))
        self.assertEqual(abgleich.waechter(forge), 1)
        self.assertEqual(abgleich.waechter(forge), 1)
        self.assertEqual(forge.titel(), [abgleich.HERZSCHLAG, abgleich.AUSFALL])
        self.assertEqual(forge.kommentare, [])
        self.assertEqual(abgleich.lauf(forge, Aufzeichnung()), 0)
        alarm = forge.issues()[1]
        self.assertEqual((alarm["title"], alarm["state"]), (abgleich.AUSFALL, "closed"))


class Stueckliste(unittest.TestCase):
    def test_go_programm_nennt_go_fassung_und_module(self):
        with open(os.path.join(HIER, "daten", "go-version-vp-wartung.txt"), encoding="utf-8") as f:
            teile = stueckliste.go_teile(f.read(), "vp-wartung-linux-arm")
        gefunden = {k["name"]: k["version"] for k in teile}
        self.assertEqual(gefunden["stdlib"], "1.24.13")
        self.assertEqual(gefunden["golang.org/x/sys"], "v0.41.0")

    def test_unbekannte_wago_firmware_wird_als_unbekannt_vermerkt(self):
        teile = stueckliste.wago_teile("04.99.99(99)")
        self.assertEqual(len(teile), 1)
        self.assertTrue(any(p["value"].startswith("unbekannt") for p in teile[0]["properties"]))


if __name__ == "__main__":
    unittest.main()
