#!/usr/bin/env python3
"""Wochensuche: passende Projekte fuer die VoltPilot Box aus den offenen Daten des
Datenservice Oeffentlicher Einkauf. Nur lesend, ohne Anmeldung, nur Python-Standardbibliothek.
Aufruf: python3 -I wochensuche.py VON BIS   (JJJJ-MM-TT, BIS hoechstens gestern)
   oder python3 -I wochensuche.py --zip HEUTE DATEI [DATEI ...]   (bereits geladene eForms-ZIPs)"""
import sys, re, io, json, zipfile, datetime as dt, urllib.request, multiprocessing as mp
import xml.etree.ElementTree as ET
API = 'https://oeffentlichevergabe.de/api/notice-exports?pubDay=%s&format=eforms.zip'
I = re.I
REGLER = re.compile(r'EZA[\s-]*(?:Regl|Regel|Steuer)|Erzeugungsanlagen-?regler|Park-?regler|Park-?controller|(?<!DDC-)Anlagenregler\b|Einspeiseregler|Direktvermarktungsschnittstelle|Fernsteuerbarkeit', I)
FERNWIRK = re.compile(r'Fernwirk|Einspeisemanagement|Netzsicherheitsmanagement|Redispatch|Direktvermarkt', I)
ERZEUGER = re.compile(r'Photovolta|\bPV\b|PV-|Solaranlage|Solarpark|Solarstrom|BHKW|Blockheizkraft|Biogas|Klärgasverstrom|Batterie-?(?:gro(?:ß|ss))?speicher|Gro(?:ß|ss)speicher|\bBESS\b|Windpark|Windenergieanlage|Windkraftanlage|Wasserkraftanlage', I)
MITTELSP = re.compile(r'Mittelspannung|Trafostation|Transformatorenstation|Übergabestation|\bMS-|\b[12]0[\s-]?kV\b', I)
LEISTUNG = re.compile(r'(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,(\d+))?\s*(kWp|kW\s?peak|MWp|MW|kVA|MVA|kWel|kW)\b(?!h)', I)
IEC104, IEC101 = re.compile(r'60870-5-104|IEC[\s-]*104', I), re.compile(r'60870-5-101|IEC[\s-]*101\b', I)
PLEXLOG = re.compile(r'PLEXLOG', I)
MODULE = re.compile(r'(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(?:St(?:ü|ue)?c?k?\.?|Stk\.?|x)?\s*(?:PV-?|Photovoltaik-?|Solar-?)?\s?Module?\b', I)
WARTUNG = re.compile(r'Wartung|Instandhaltung|Inspektion|Instandsetzung|Reinigung|Netzersatz|Notstrom|Anhänger|Pacht|Stromliefer|Lieferung von Strom|Prüfung|Charakterisierung|Fertigungslinie', I)
BAU = re.compile(r'Bau\b|Neubau|Errichtung|Erneuerung|Montage|Inbetriebnahme|Erweiterung|Modernisierung|Beschaffung', I)
ANDERES = re.compile(r'Rohbau|Stahlbau|Tiefbau|Gerüst|Dachdeck|Dachabdicht|Bautechnik|Baumeister|Bauhaupt|Gründung|Fenster|Trockenbau|Maler|Estrich|Heizung|Sanitär|Lüftung|Raumluft|Kamin|Wasserinstall|Zimmer|Holzbau|Beschicht|egrünung|Betonbeh|Unterkonstruktion|Gasaufbereitung|Klärgasreinigung|SCR-', I)
CPV_ERZ = ('45261215', '09331', '09332')
CPV_FREMD = ('4533', '45232', '4524', '45262', '4526141', '4526142', '45111', '4542', '4543', '4544', '50', '34', '35', '65', '0931')
CPV_NIE = ('38', '429', '438')
SUED = ('DE1', 'DE2')                       # Baden-Wuerttemberg, Bayern: alle Stufen
NACHBARN = ('DE7', 'DEB', 'DED', 'DEG')     # Hessen, Rheinland-Pfalz, Sachsen, Thueringen: nur Stufe A
HOCHSPANNUNG = re.compile(r'\b(?:110|220|380)(?:\s?/\s?\d+)*\s?-?kV\b', I)
KRAFTWERK = re.compile(r'BHKW|Blockheizkraft|Biogas|Klärgasverstrom', I)
MIN_KW, MIN_EUR, KLEIN_EUR, KWP_JE_MODUL = 75, 100000, 50000, 0.42   # 75 kWp kosten in den Zuschlaegen etwa 50.000 bis 65.000 EUR

def L(t): return t.rsplit('}', 1)[-1]
def kids(e, *path):
    cur = [e]
    for p in path: cur = [c for x in cur for c in x if L(c.tag) == p]
    return cur
def desc(e, name): return [x for x in e.iter() if L(x.tag) == name]
def tx(e, *path):
    for x in kids(e, *path):
        if x.text and x.text.strip(): return re.sub(r'\s+', ' ', x.text.strip())
    return ''
def num(s):
    try: return float(s)
    except (TypeError, ValueError): return 0.0
def zahl(s): return float(re.sub(r'[.\s]', '', s))
def kw(text, nur_kwp):
    best = max([zahl(m.group(1)) * KWP_JE_MODUL for m in MODULE.finditer(text)] or [0])
    for m in LEISTUNG.finditer(text):
        if nur_kwp and not re.search(r'p', m.group(3), I): continue
        v = zahl(m.group(1)) + float('0.' + (m.group(2) or '0'))
        if m.group(3).upper().startswith('M'): v *= 1000
        if v <= 200000: best = max(best, v)
    return best

def lies(xml):
    r = ET.fromstring(xml)
    art = tx(r, 'NoticeTypeCode')
    n = dict(id=next((x.text for x in kids(r, 'ID') if x.get('schemeName') == 'notice-id'), tx(r, 'ID')), verfahren=tx(r, 'ContractFolderID'), art=art,
             geaendert=bool(desc(r, 'Changes')))
    org = {}
    for o in desc(r, 'Company'):
        a = kids(o, 'PostalAddress')
        org[tx(o, 'PartyIdentification', 'ID')] = dict(name=tx(o, 'PartyName', 'Name'), plz=tx(a[0], 'PostalZone') if a else '', ort=tx(a[0], 'CityName') if a else '', nuts=tx(a[0], 'CountrySubentityCode') if a else '')
    n['auftraggeber'] = org.get(tx(r, 'ContractingParty', 'Party', 'PartyIdentification', 'ID')) or dict(name=tx(r, 'ContractingParty', 'Party', 'PartyName', 'Name'), ort='', nuts='')
    def projekt(e):
        p = kids(e, 'ProcurementProject')
        if not p: return dict(titel='', text='', cpv=[], nuts=[], ort='', wert=0)
        p = p[0]
        orte = [a for loc in kids(p, 'RealizedLocation') for a in kids(loc, 'Address')]
        return dict(titel=tx(p, 'Name'), text=tx(p, 'Description'), cpv=[x.text for x in desc(p, 'ItemClassificationCode') if x.text],
                    nuts=[tx(a, 'CountrySubentityCode') for a in orte if tx(a, 'CountrySubentityCode')], ort=next((tx(a, 'CityName') for a in orte if tx(a, 'CityName')), ''),
                    wert=max([num(x.text) for x in desc(p, 'EstimatedOverallContractAmount')] or [0]))
    kopf = projekt(r)
    lose = []
    for l in kids(r, 'ProcurementProjectLot'):
        d = projekt(l); d['id'] = tx(l, 'ID')
        f = [x for x in desc(l, 'TenderSubmissionDeadlinePeriod')] or [x for x in desc(l, 'ParticipationRequestReceptionPeriod')]
        d['frist'] = tx(f[0], 'EndDate')[:10] if f else ''
        d['url'] = next((x.text for c in desc(l, 'CallForTendersDocumentReference') for x in desc(c, 'URI') if x.text), '')
        d['voll'] = ' '.join(t.strip() for t in l.itertext() if t.strip())
        d['gewinner'], d['ergebnis'] = [], []; lose.append(d)
    for nr in desc(r, 'NoticeResult'):
        partei = {tx(p, 'ID'): [tx(t, 'ID') for t in kids(p, 'Tenderer')] for p in kids(nr, 'TenderingParty')}
        gebot = {tx(t, 'ID'): (partei.get(tx(t, 'TenderingParty', 'ID'), []), num(tx(t, 'LegalMonetaryTotal', 'PayableAmount'))) for t in kids(nr, 'LotTender')}
        vertrag = {tx(c, 'ID'): [tx(t, 'ID') for t in kids(c, 'LotTender')] for c in kids(nr, 'SettledContract')}
        for lr in kids(nr, 'LotResult'):
            los = [x.text for t in kids(lr, 'TenderLot') for x in kids(t, 'ID')]
            for d in lose:
                if d['id'] in los: d['ergebnis'].append(tx(lr, 'TenderResultCode'))
            if tx(lr, 'TenderResultCode') != 'selec-w': continue
            sieger = {t for c in kids(lr, 'SettledContract') for t in vertrag.get(tx(c, 'ID'), [])} or {tx(t, 'ID') for t in kids(lr, 'LotTender')}
            for d in lose:
                if d['id'] in los:
                    for s in sieger:
                        for o in gebot.get(s, ([], 0))[0]:
                            if org.get(o) and org[o] not in d['gewinner']: d['gewinner'].append(org[o])
                        d['wert'] = max(d['wert'], gebot.get(s, ([], 0))[1])
    return n, kopf, lose

def pruefe(n, kopf, lose, einzel, heute):
    """Je Los eine Zeile. A = Regler genannt, B = Fernwirktechnik an der Anlage, C = Anlage wie Erlangen, ? = Anlagen-Los ohne Groessenangabe, am Portal nachsehen."""
    if not n['art'].startswith(('cn', 'can', 'veat')) or n['art'] == 'can-modif': return []
    out = []
    for d in lose:
        titel = d['titel'] + ' ' + (kopf['titel'] if einzel else '')
        text = ' '.join([titel, d['text'], kopf['text'] if einzel else ''])
        voll = ' '.join([text, d['voll'], kopf['titel'], kopf['text']])
        cpv = [c[:8] for c in d['cpv'] + (kopf['cpv'] if einzel else [])]
        kopf_erz = not einzel and ERZEUGER.search(kopf['titel']) and not re.search(r'\bmit (?:PV|Photovolt|Solar)', kopf['titel'], I)
        kern = bool(ERZEUGER.search(titel) or kopf_erz or any(c.startswith(CPV_ERZ) for c in cpv))
        erz = kern or bool(ERZEUGER.search(text))
        regler, fern = REGLER.search(voll) if ERZEUGER.search(voll) or REGLER.search(titel) else None, FERNWIRK.search(text) if erz else None
        if not erz and not regler: continue
        gross, ms = kw(text, not kern), bool(MITTELSP.search(text))
        if kern and not gross: gross = kw(kopf['text'], True)
        if regler: stufe = 'A'
        elif fern: stufe = 'B'
        elif gross >= MIN_KW or (ms and KRAFTWERK.search(text)): stufe = 'C'
        elif kern and not gross and (ms or d['wert'] >= MIN_EUR): stufe = 'C'
        elif kern and not gross and (not d['wert'] or d['wert'] >= KLEIN_EUR): stufe = '?'
        else: continue
        nuts = d['nuts'] or kopf['nuts'] or [n['auftraggeber'].get('nuts', '')]
        sued = any(x.startswith(SUED) for x in nuts) or any(g['nuts'].startswith(SUED) for g in d['gewinner'])
        planung = bool(cpv and cpv[0].startswith('71') and not cpv[0].startswith('71000'))or bool(re.search(r'Planungsleist|Fachplan|Objektplan|Generalplan|Projektsteuer', titel, I))
        raus = []
        if not sued and not (stufe == 'A' and any(x.startswith(NACHBARN) for x in nuts)): raus.append('Region')
        if HOCHSPANNUNG.search(text): raus.append('Hochspannung')
        if PLEXLOG.search(voll): raus.append('PLEXLOG')
        if IEC104.search(voll) and not IEC101.search(voll): raus.append('nur IEC 104')
        if WARTUNG.search(titel) and not BAU.search(titel): raus.append('Wartung/Netzersatz')
        if stufe != 'A' and (ANDERES.search(d['titel']) or (cpv and cpv[0].startswith(CPV_NIE)) or (cpv and cpv[0].startswith(CPV_FREMD) and not ERZEUGER.search(d['titel']))): raus.append('anderes Gewerk')
        if planung and not (gross >= MIN_KW or ms): raus.append('Planung ohne konkrete Anlage')
        vergeben = not n['art'].startswith('cn') or 'Vergebener Auftrag' in titel
        if not vergeben and d['frist'] and d['frist'] < heute: raus.append('Frist vorbei')
        if not vergeben and n['geaendert']: raus.append('nur Aenderung')
        if vergeben and any(d['ergebnis']) and 'selec-w' not in d['ergebnis']: raus.append('kein Zuschlag erteilt')
        m = regler or fern or MITTELSP.search(text) or ERZEUGER.search(text)
        s = voll if regler else text
        out.append(dict(stufe=stufe, vergeben=vergeben, planung=planung, raus=raus, id=n['id'], verfahren=n['verfahren'], art=n['art'],
            titel=(d['titel'] if d['titel'] == kopf['titel'] or not kopf['titel'] else kopf['titel'] + ' / ' + d['titel'])[:170], los=d['id'],
            auftraggeber=n['auftraggeber'].get('name', ''), ort=d['ort'] or kopf['ort'] or n['auftraggeber'].get('ort', ''), nuts=nuts[0], kw=round(gross), ms=ms, wert=d['wert'],
            frist=d['frist'], gewinner=['%s, %s %s' % (g['name'], g['plz'], g['ort']) for g in d['gewinner']], cpv=sorted(set(cpv)), url=d['url'],
            zertifikat=bool(re.search(r'Komponentenzertifikat|Anlagenzertifikat', voll, I)), stelle=re.sub(r'\s+', ' ', s[max(0, m.start() - 80):m.end() + 120]) if m else ''))
    return out

def teil(a):
    daten, k, von, heute = a
    z = zipfile.ZipFile(io.BytesIO(daten) if isinstance(daten, bytes) else daten); out, zahl, fehler = [], 0, 0
    for i, name in enumerate(z.namelist()):
        if i % von != k: continue
        zahl += 1
        try: n, kopf, lose = lies(z.read(name))
        except ET.ParseError: fehler += 1; continue
        out += pruefe(n, kopf, lose, len(lose) == 1, heute)
    return out, zahl, fehler

def main(a):
    alles = '--alles' in a; a = [x for x in a if x != '--alles']; heute = dt.date.today().isoformat()
    if a[0] == '--zip': pakete, heute = a[2:], a[1]
    else:
        v, b = map(dt.date.fromisoformat, a[:2]); pakete = []
        while v <= b:
            with urllib.request.urlopen(API % v, timeout=120) as f: pakete.append(f.read())
            v += dt.timedelta(1)
    with mp.Pool(4) as p: r = p.map(teil, [(d, k, 4, heute) for d in pakete for k in range(4)])
    lose, gesehen, weg = [], {}, {}
    for t in (t for x in r for t in x[0]):
        for g in t['raus']: weg[g] = weg.get(g, 0) + 1
        if t['raus'] and not alles: continue
        k = (t['vergeben'], t['auftraggeber'], t['titel'].split(' / ')[0], bool(t['raus']))
        if k not in gesehen: gesehen[k] = t; lose.append(t); continue
        a = gesehen[k]                      # weitere Lose oder Wiederholung derselben Vergabe: eine Zeile
        if t['id'] == a['id'] and t['los'] not in a['los']:
            a['los'] += ', ' + t['los']; a['wert'] += t['wert']
            if t['titel'] not in a['titel']: a['titel'] = (a['titel'] + ' + ' + t['titel'].split(' / ')[-1])[:300]
        a['kw'] = max(a['kw'], t['kw']); a['gewinner'] += [g for g in t['gewinner'] if g not in a['gewinner']]
    print(json.dumps(dict(bekanntmachungen=sum(x[1] for x in r), nicht_lesbar=sum(x[2] for x in r), treffer=sum(not t['raus'] for t in lose), aussortiert=weg), ensure_ascii=False))
    for t in sorted(lose, key=lambda t: (not t['vergeben'], t['stufe'] == '?', t['stufe'])): print(json.dumps(t, ensure_ascii=False))
if __name__ == '__main__': main(sys.argv[1:])
