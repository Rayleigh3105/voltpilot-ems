# Geräteprofile: Hybridwechselrichter und Speichersysteme

Quellen und offene Punkte zu den Profilen `sungrow_sh`, `goodwe_hybrid`, `victron_gx` und `sma_stp_se` unter `services/api/src/main/resources/componenttemplates/profile/`.
Das Format steht in [geraeteprofil.md](contracts/v2/geraeteprofil.md).

Alle vier Profile lesen nur.
Keines ist an einem echten Gerät geprüft, deshalb sind sie für Kunden gesperrt (kein `bench`-Eintrag, kein `customerSelectable`).
Die Register stehen hier in eigenen Worten; die Dokumente der Hersteller liegen nicht im Projekt.

## Sungrow SH

Quelle: Sungrow, Kommunikationsprotokoll für die Hybridwechselrichter der SH-Reihe, V1.1.17 vom 2026-09-30, auf info-support.sungrowpower.com.
Das Titelblatt untersagt die Weitergabe des Dokuments; eine Erlaubnis von Sungrow ist nicht eingeholt.

- Modbus TCP 502 über LAN am Wechselrichter oder über WiNet-S, Geräteadresse 1, nicht über den iHomeManager.
- Höchstens eine Anfrage je Sekunde, in der Gerätesuche ebenso.
- Gelesene Adresse = Registernummer des Dokuments minus 1, Laufzeitwerte mit Funktion 4, 32-Bit-Werte mit dem niederen Wort zuerst.
- Registernummern: 4990 Seriennummer, 5000 Gerätekennung, 5017 DC-Leistung gesamt, 5214 Batterieleistung, 13001 Betriebszustand (Bit 1 Laden, Bit 2 Entladen), 13008 Last, 13010 Einspeiseleistung, 13023 Ladestand in 0,1 %.
- Netz und Verbrauch liefert das Gerät nur mit angeschlossenem Smart Meter.
- Das Dokument nennt kein Vorzeichen für die Batterieleistung: die Richtung kommt aus dem Betriebszustand.

## GoodWe

Quelle: GoodWe, „Third-Party EMS Protocol MODBUS“ V0.1.13 vom 2026-11-30, auf tr.goodwe.com.

- Modbus TCP 502 über das LAN-Modul (in SEMS+ einschalten), Geräteadresse 247, Funktion 3.
- Registernummern: 35003 Seriennummer, 35011 Modellname, 35169 Ersatzstrom-Last, 35171 Last am Netz, 35182 Leistung Batterie 1, 35301 Solarleistung gesamt, 36025 Wirkleistung am Zähler, 37007 Ladestand.
- Die Vorzeichen stehen nicht im Dokument.
  Angenommen ist, wie es Werkzeuge aus der Gemeinschaft lesen: Batterie positiv beim Entladen, Zähler positiv beim Einspeisen.
- Nur eine Batterie: eine zweite (Register 35264) wird nicht gelesen.
- Erkannt wird ein Gerät, dessen Modellname bei 35011 mit „GW“ beginnt; das Dokument sagt dieses Register nur für ET und EH PLUS zu.
- UDP 8899 am WLAN-Stick spricht Modbus RTU über UDP; die Box liest nur Modbus TCP und kann diesen Weg nicht nutzen.

## Victron GX

Quelle: Victron Energy, `dbus_modbustcp` (github.com/victronenergy/dbus_modbustcp), Registerliste Stand 2026-10-13.

- Modbus TCP 502 am GX-Gerät (in den Einstellungen einschalten), Geräteadresse 100.
- Registernummern: 800 Seriennummer, 808 bis 816 AC-gekoppelte Solarleistung je Phase, 817 bis 819 Verbrauch, 820 bis 822 Netz (positiv Bezug), 842 Batterieleistung (positiv Laden), 843 Ladestand, 850 DC-Solarleistung.
- Die AC-gekoppelte Solarleistung zählt als Anlagensumme (`site_total`): ein zusätzlich einzeln gelesener Wechselrichter wird nicht doppelt gezählt.
  Register 850 steht deshalb zweimal im Profil, als eigene Erzeugung und als Teil der Summe.
- Fehlende Werte meldet das GX-Gerät als 0, nicht als Kennwert; deshalb gilt ein Ladestand von 0 % als „kein Wert“.
- Die Werte sind 16 Bit: eine Phase am Netz reicht bis etwa 32 kW.

## SMA mit Speicher (Sunny Tripower Smart Energy)

Quelle: SMA, Parameterliste STPxx-3SE-40, Firmware 3.01.09.R, auf files.sma.de.

- Modbus TCP 502, Geräteadresse 3, Holding-Register.
- Registernummern: 30053 Gerätetyp (19048 bis 19051), 30773 und 30961 DC-Leistung A und B, 30845 Ladestand, 30865 Netzbezug, 30867 Netzeinspeisung, 31393 Batterie-Laden, 31395 Batterie-Entladen.
- Einen Verbrauch liefert das Gerät nicht; die Box rechnet ihn aus Solar, Netz und Speicher.
- Offen: ob die DC-Leistung nachts „kein Wert“ meldet; dann ist die Solarleistung nachts unbekannt.
- Sunny Boy Storage ist nicht dabei: für die Reihe liegt keine Registerliste vor.
- Die Seriennummer liest die Gerätesuche über ihre vorhandene SMA-Erkennung.
- Passt das Profil, ersetzt sein Fund den SunSpec-Fund von SMA: nur das Profil liest den Speicher.
  Solange die Baureihe gesperrt ist, sucht die Box sie für Kunden nicht und der SunSpec-Fund bleibt.
