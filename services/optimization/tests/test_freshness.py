"""Telemetry freshness windows (F4 freshness half, proposal P4).

One stale ``grid_limit_kw`` reading used to become a PERMANENT symmetric cap on
every future plan (a single historical 4.2 kW section-14a event forced 67% PV
curtailment at positive prices in the critique's reproduction), and a battery
that stopped reporting kept planning from yesterday's SoC. These tests drive
the REAL ``gather_inputs`` SQL against a fake in-memory psycopg (the
test_active_model pattern) and prove: a stale reading is ignored (no cap / no
Ladestand) and flagged, a fresh one is used, and the windows are
env-configurable. Also covers the per-asset wear override resolution in
``load_battery_sites``.

⚠ Seit P7 (Scout ``vp-deye-diybms-luecke-l5`` §3.3, Captain-Entscheid E4=b)
faellt die SoC-Haelfte NICHT mehr auf ``DEFAULT_SOC_PCT`` zurueck: eine
verworfene Messung heisst „kein Ladestand", und der Optimierer plant den
Speicher dann gar nicht. Die Freschefenster-Regel selbst - die dieses Modul
prueft - ist unveraendert; nur ihre FOLGE ist eine andere. Die Folge selbst
wohnt in ``test_soc_source.py``.
"""

from __future__ import annotations

import sys
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from voltpilot_optimization.domain import BatteryParams, horizon_slot_starts
from voltpilot_optimization.domain import SOC_SOURCE_UNBEKANNT
from voltpilot_optimization.inputs import (
    BatterySite,
    gather_inputs,
    load_battery_sites,
    load_pv_einheiten,
)
from voltpilot_optimization.pricing import PvEinheit

NOW = datetime(2026, 7, 1, 12, 0, tzinfo=timezone.utc)
SITE = UUID("00000000-0000-0000-0000-000000000002")
TENANT = UUID("00000000-0000-0000-0000-000000000001")
SLOTS = 16  # == MIN_HORIZON_SLOTS, the smallest plannable horizon


class _FakeCursor:
    """Answers gather_inputs' actual queries from in-memory tables."""

    def __init__(self, readings: dict[str, tuple[datetime, float]]) -> None:
        self._readings = readings
        self._rows: list = []
        self.slot_starts = horizon_slot_starts(NOW, SLOTS)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=()):
        sql = " ".join(sql.split())
        if "FROM day_ahead_prices" in sql:
            self._rows = [(ts, "PT15M", 100.0) for ts in self.slot_starts]
        elif "FROM forecast" in sql:
            self._rows = [(ts, 1.0) for ts in self.slot_starts]
        elif "FROM telemetry" in sql and "LIMIT 1" in sql:
            # The _fresh_measurement latest-reading query: newest row that
            # carries the column, WITHOUT a time bound (windowing is in code).
            column = sql.split("SELECT time, ")[1].split(" FROM")[0]
            reading = self._readings.get(column)
            self._rows = [reading] if reading is not None else []
        elif "FROM telemetry" in sql:
            self._rows = []  # no fallback history
        elif "site_hochlast_" in sql:
            self._rows = []  # „Hochlastzeiten meiden“ ist aus
        else:  # pragma: no cover - unexpected query means the SQL changed
            raise AssertionError(f"unhandled query: {sql}")

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return self._rows


@pytest.fixture()
def readings(monkeypatch) -> dict[str, tuple[datetime, float]]:
    table: dict[str, tuple[datetime, float]] = {}

    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def cursor(self):
            return _FakeCursor(table)

    module = SimpleNamespace(connect=lambda dsn: _Conn())
    monkeypatch.setitem(sys.modules, "psycopg", module)
    monkeypatch.delenv("VOLTPILOT_ACTIVE_LOAD_MODEL", raising=False)
    monkeypatch.delenv("VOLTPILOT_ACTIVE_PV_MODEL", raising=False)
    monkeypatch.delenv("OPTIMIZER_GRID_LIMIT_MAX_AGE_MINUTES", raising=False)
    monkeypatch.delenv("OPTIMIZER_SOC_MAX_AGE_MINUTES", raising=False)
    monkeypatch.delenv("OPTIMIZER_TERMINAL_VALUE_CT_PER_KWH", raising=False)
    return table


def _site() -> BatterySite:
    return BatterySite(
        tenant_id=TENANT,
        site_id=SITE,
        device_id=None,
        bidding_zone="DE-LU",
        battery=BatteryParams(
            capacity_kwh=10.0,
            max_charge_kw=5.0,
            max_discharge_kw=5.0,
            roundtrip_efficiency=0.92,
        ),
        netzladen_erlaubt=True,
    )


def test_fresh_grid_limit_is_applied(readings):
    readings["grid_limit_kw"] = (NOW - timedelta(minutes=5), 4.2)
    inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.grid_limit_kw == 4.2


def test_stale_grid_limit_means_no_active_limit(readings, caplog):
    # The F4 poison: a 2-hour-old section-14a reading (default window 60 min)
    # must NOT cap the plan - and the discard is flagged, not silent.
    readings["grid_limit_kw"] = (NOW - timedelta(hours=2), 4.2)
    with caplog.at_level("WARNING"):
        inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.grid_limit_kw is None
    assert any("stale_reading_ignored" in r.message for r in caplog.records)


def test_grid_limit_window_is_env_configurable(readings, monkeypatch):
    readings["grid_limit_kw"] = (NOW - timedelta(hours=2), 4.2)
    monkeypatch.setenv("OPTIMIZER_GRID_LIMIT_MAX_AGE_MINUTES", "240")
    inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.grid_limit_kw == 4.2


def test_fresh_soc_is_used(readings):
    readings["soc_pct"] = (NOW - timedelta(minutes=30), 80.0)
    inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.initial_soc_kwh == pytest.approx(8.0)  # 80% of 10 kWh


def test_stale_soc_means_no_ladestand_at_all(readings, caplog):
    # 3 hours old vs. the 120-min default window. Never yesterday's value -
    # and since P7 never the neutral 50% either: a discarded reading leaves
    # the run WITHOUT a Ladestand, so the battery is not planned at all.
    readings["soc_pct"] = (NOW - timedelta(hours=3), 80.0)
    with caplog.at_level("WARNING"):
        inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.soc_source == SOC_SOURCE_UNBEKANNT
    assert inp.initial_soc_kwh != pytest.approx(5.0)  # the old 50%-of-10-kWh
    assert any("stale_reading_ignored" in r.message for r in caplog.records)


def test_soc_window_is_env_configurable(readings, monkeypatch):
    readings["soc_pct"] = (NOW - timedelta(hours=3), 80.0)
    monkeypatch.setenv("OPTIMIZER_SOC_MAX_AGE_MINUTES", "360")
    inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.initial_soc_kwh == pytest.approx(8.0)


def test_no_reading_at_all_means_no_limit_and_no_ladestand(readings):
    inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.grid_limit_kw is None
    # The two halves differ ON PURPOSE. An absent §14a reading means "no limit
    # is active" - a statement the plant's physics backs up. An absent SoC
    # means "we do not know", which is NOT a number (P7).
    assert inp.soc_source == SOC_SOURCE_UNBEKANNT


def test_site_max_feed_in_flows_into_the_optimization_input(readings):
    # FK1: the static connection-point feed-in cap is master data, not
    # telemetry - it flows through gather_inputs unconditionally (no
    # freshness window) and stays None when unconfigured.
    import dataclasses

    inp = gather_inputs("postgresql://fake", _site(), NOW, SLOTS)
    assert inp.max_feed_in_kw is None

    capped = dataclasses.replace(_site(), max_feed_in_kw=75.0)
    inp = gather_inputs("postgresql://fake", capped, NOW, SLOTS)
    assert inp.max_feed_in_kw == 75.0


# ---- per-asset wear override resolution (load_battery_sites) -----------------


class _SitesCursor:
    def __init__(
        self, wear_ct, backup_reserve=None, soc_min=None, soc_max=None,
        max_feed_in=None, leistungspreis=None, abrechnung="jahr",
        peak_reserve=None, supply_row=None, grenz_rows=(),
        einspeiseverguetung=None, ab_solarspitzengesetz=None,
        wechselrichter_pct=None,
    ) -> None:
        # Die am Wechselrichter gelesene Entladegrenze
        # (load_wechselrichter_untergrenzen); None = keine Zeile.
        self._wechselrichter_pct = wechselrichter_pct
        # The UEMS AP-15 IP-3 Grenzblatt read (load_grenzblaetter): rows of
        # (site_id, gueltig_ab, einspeisegrenze_kw, bezugsgrenze_kw, keine); none by
        # default = no site is bound, the site value stays.
        self._grenz_rows = list(grenz_rows)
        self._wear_ct = wear_ct
        self._backup_reserve = backup_reserve
        self._soc_min = soc_min
        self._soc_max = soc_max
        self._max_feed_in = max_feed_in
        self._leistungspreis = leistungspreis
        self._abrechnung = abrechnung
        self._peak_reserve = peak_reserve
        # None = no site_supply_price row (the LEFT JOIN yields NULLs);
        # else a 7-tuple (netzentgelt, stromsteuer, konzession, umlagen,
        # vertrieb, ust, komponenten_stand).
        self._supply_row = supply_row
        # The customer-stated Einspeisevergütung (site column, NULL = none).
        self._einspeiseverguetung = einspeiseverguetung
        self._ab_solarspitzengesetz = ab_solarspitzengesetz
        self._rows: list = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=()):
        sql = " ".join(sql.split())
        if "LEFT JOIN anlage_netzanschluss b" in sql:
            assert "LEFT JOIN netzanschluss_grenze g" in sql
            from datetime import date

            self._rows = [
                (
                    sid,
                    "Europe/Berlin",
                    UUID(int=98),
                    date(2000, 1, 1),
                    None,
                    ab,
                    einspeisung,
                    bezug,
                    keine,
                )
                for sid, ab, einspeisung, bezug, keine in self._grenz_rows
            ]
            return
        if "FROM steuerungsverbund v" in sql:
            # UEMS AP-15 IP-14 (load_verbund): keine Anlage in `anteile_aktiv`.
            assert "v.stufe = 'anteile_aktiv'" in sql
            self._rows = []
            return
        if "FROM wechselrichter_untergrenze" in sql:
            self._rows = (
                [] if self._wechselrichter_pct is None
                else [(SITE, self._wechselrichter_pct)]
            )
            return
        if "SELECT s.id, s.lead_device_id FROM site s" in sql:
            # AP-15 Folgepunkt (load_fuehrende_boxen): keine Mehr-Box-Anlage.
            self._rows = []
            return
        if "FROM anlage_preiszeitraum" in sql or "FROM anlage_preisfassung" in sql:
            # load_modul3: keine Anlage mit Netzentgelt nach Uhrzeit.
            self._rows = []
            return
        if "FROM register_einheit" in sql:
            # S4 (load_pv_einheiten): keine bestaetigten Einheiten - jede
            # Anlage bleibt bei den Legacy-Feldern (byte-identisch).
            self._rows = []
            return
        assert "FROM asset" in sql
        assert "a.wear_cost_ct_per_kwh" in sql
        assert "s.tarif_art" in sql  # the P1 pricing master data is read too
        assert "s.backup_reserve_soc_pct" in sql  # the P11 reserve is read too
        assert "a.soc_min_pct" in sql  # the admin-tunable SoC band is read too
        assert "s.max_feed_in_kw" in sql  # the FK1 feed-in cap is read too
        assert "s.leistungspreis_eur_kw" in sql  # the PS-1 module is read too
        assert "s.peak_reserve_soc_pct" in sql  # the PS-2 reserve is read too
        assert "s.einspeiseverguetung_ct_kwh" in sql  # the stated rate too
        assert "s.inbetriebnahme_ab_solarspitzengesetz" in sql  # its §51a answer
        # The structured Bezugspreis sheet is read too (site_supply_price):
        assert "LEFT JOIN site_supply_price ssp" in sql
        assert "ssp.netzentgelt_arbeitspreis_ct" in sql
        supply = (
            (SITE,) + self._supply_row
            if self._supply_row is not None
            else (None,) * 8
        )
        self._rows = [
            (
                TENANT, SITE, uuid4(), "DE-LU",
                10.0, 5.0, 5.0, 92.0, True, None, None, self._wear_ct,
                "eigenverbrauch", "ohne", None, None,
                self._einspeiseverguetung, self._ab_solarspitzengesetz, None, None,
                self._backup_reserve,
                self._soc_min, self._soc_max,
                self._max_feed_in,
                self._leistungspreis, self._abrechnung, self._peak_reserve,
            )
            + supply
        ]

    def fetchall(self):
        return self._rows


def _wire_sites(
    monkeypatch, wear_ct, backup_reserve=None, soc_min=None, soc_max=None,
    max_feed_in=None, leistungspreis=None, abrechnung="jahr", peak_reserve=None,
    supply_row=None, grenz_rows=(), einspeiseverguetung=None,
    ab_solarspitzengesetz=None, wechselrichter_pct=None,
):
    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def cursor(self):
            return _SitesCursor(
                wear_ct, backup_reserve, soc_min, soc_max, max_feed_in,
                leistungspreis, abrechnung, peak_reserve, supply_row,
                grenz_rows, einspeiseverguetung, ab_solarspitzengesetz,
                wechselrichter_pct,
            )

    monkeypatch.setitem(
        sys.modules, "psycopg", SimpleNamespace(connect=lambda dsn: _Conn())
    )


def test_null_asset_wear_falls_back_to_the_platform_default(monkeypatch):
    _wire_sites(monkeypatch, None)
    monkeypatch.delenv("OPTIMIZER_WEAR_COST_CT_PER_KWH", raising=False)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.wear_cost_ct_per_kwh == 4.0

    monkeypatch.setenv("OPTIMIZER_WEAR_COST_CT_PER_KWH", "2.5")
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.wear_cost_ct_per_kwh == 2.5


def test_stated_einspeiseverguetung_resolves_to_the_site_tariff(monkeypatch):
    # NULL column = no statement: the EEG derivation applies (byte-identical).
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.tariff.einspeiseverguetung_ct_kwh is None
    # A stated rate (NUMERIC -> Decimal from psycopg) lands as float ct/kWh.
    _wire_sites(monkeypatch, None, einspeiseverguetung=Decimal("12.500"))
    [site] = load_battery_sites("postgresql://fake")
    assert site.tariff.einspeiseverguetung_ct_kwh == 12.5
    assert isinstance(site.tariff.einspeiseverguetung_ct_kwh, float)
    assert site.tariff.inbetriebnahme_ab_solarspitzengesetz is None
    # Its §51a answer (only asked without a commissioning date) rides along.
    _wire_sites(
        monkeypatch, None, einspeiseverguetung=Decimal("6"), ab_solarspitzengesetz=True
    )
    [site] = load_battery_sites("postgresql://fake")
    assert site.tariff.inbetriebnahme_ab_solarspitzengesetz is True


def test_asset_wear_override_beats_the_platform_default(monkeypatch):
    _wire_sites(monkeypatch, 7.75)
    monkeypatch.setenv("OPTIMIZER_WEAR_COST_CT_PER_KWH", "2.5")
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.wear_cost_ct_per_kwh == 7.75


def test_max_feed_in_column_resolves_to_the_battery_site(monkeypatch):
    # NULL column -> no connection-point feed-in cap (FK1).
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.max_feed_in_kw is None

    # A configured site.max_feed_in_kw lands on the BatterySite.
    _wire_sites(monkeypatch, None, max_feed_in=75.0)
    [site] = load_battery_sites("postgresql://fake")
    assert site.max_feed_in_kw == 75.0


def _ohne_box(site):
    # The fake row draws a fresh device_id per load; everything else must match.
    import dataclasses

    return repr(dataclasses.replace(site, device_id=None))


def test_grenzblatt_ohne_eintrag_laesst_den_optimierer_eingang_byte_gleich(monkeypatch):
    # UEMS AP-15 IP-3 Paarbeweis: je Anlagen-Wert (keiner / 75 kW) ist der
    # geladene BatterySite Zeichen fuer Zeichen derselbe, ob die Anlage an
    # keinem Netzanschluss haengt (Stand vor IP-3), gebunden ist ohne
    # Fassung, oder nur eine Fassung ab MORGEN hat.
    from datetime import date

    morgen = date.today() + timedelta(days=2)
    for max_feed_in in (None, 75.0):
        _wire_sites(monkeypatch, None, max_feed_in=max_feed_in)
        [vorher] = load_battery_sites("postgresql://fake")
        for grenz_rows in (
            [(SITE, None, None, None, False)],
            [(SITE, morgen, 10.0, 20.0, False)],
            [(UUID(int=99), date(2020, 1, 1), 10.0, 20.0, False)],
        ):
            _wire_sites(
                monkeypatch, None, max_feed_in=max_feed_in, grenz_rows=grenz_rows
            )
            [nachher] = load_battery_sites("postgresql://fake")
            assert _ohne_box(nachher) == _ohne_box(vorher), grenz_rows
            assert nachher.max_feed_in_kw is None or max_feed_in is not None


def test_grenzblatt_am_gebundenen_netzanschluss_verengt_die_einspeisegrenze(monkeypatch):
    # R1: Einspeisegrenze 100 kW am Netzanschluss; es gilt der ENGERE Wert.
    from datetime import date

    fassung = [(SITE, date(2020, 1, 1), 100.0, 550.0, False)]
    _wire_sites(monkeypatch, None, max_feed_in=None, grenz_rows=fassung)
    [site] = load_battery_sites("postgresql://fake")
    assert site.max_feed_in_kw == 100.0  # nur Netzanschluss
    _wire_sites(monkeypatch, None, max_feed_in=120.0, grenz_rows=fassung)
    [site] = load_battery_sites("postgresql://fake")
    assert site.max_feed_in_kw == 100.0  # Netzanschluss enger
    _wire_sites(monkeypatch, None, max_feed_in=75.0, grenz_rows=fassung)
    [site] = load_battery_sites("postgresql://fake")
    assert site.max_feed_in_kw == 75.0  # Anlage enger


def test_grenzblatt_ausdruecklich_keine_bleibt_ohne_kuenstliche_kappe(monkeypatch):
    from datetime import date
    from voltpilot_optimization.inputs import load_grenzblaetter

    fassung = [(SITE, date(2020, 1, 1), None, 550.0, True)]
    for anlage in (None, 75.0):
        _wire_sites(monkeypatch, None, max_feed_in=anlage, grenz_rows=fassung)
        [site] = load_battery_sites("postgresql://fake")
        assert site.max_feed_in_kw == anlage
        stand = load_grenzblaetter("postgresql://fake", datetime.now(timezone.utc))[SITE]
        assert stand.fassungen[0].einspeisegrenze_keine


def test_grenzblatt_tag_ist_der_tag_des_standorts_mit_berlin_nur_als_rueckfall():
    from datetime import date
    from voltpilot_optimization.inputs import _grenz_tag

    jetzt = datetime(2026, 9, 21, 22, 30, tzinfo=timezone.utc)
    assert _grenz_tag(jetzt, "Europe/Lisbon") == date(2026, 9, 21)
    assert _grenz_tag(jetzt, None) == date(2026, 9, 22)


def test_grenzblatt_tabelle_fehlt_vor_der_migration_heisst_kein_grenzblatt(monkeypatch):
    # Rollout: der Optimierer kann vor der api-Migration laufen; dann gibt es
    # keine Fassung, und der Wert der Anlage bleibt - kein Abbruch des Laufs.
    class _Undefined(Exception):
        pass

    class _Cur:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, sql, params=()):
            raise _Undefined("relation netzanschluss_grenze does not exist")

    class _Conn(_Cur):
        def cursor(self):
            return _Cur()

    monkeypatch.setitem(
        sys.modules,
        "psycopg",
        SimpleNamespace(
            connect=lambda dsn: _Conn(),
            errors=SimpleNamespace(UndefinedTable=_Undefined, UndefinedColumn=_Undefined),
        ),
    )
    from voltpilot_optimization.inputs import load_grenzblaetter

    assert load_grenzblaetter("postgresql://fake", datetime.now(timezone.utc)) == {}


def test_peak_shaving_columns_resolve_to_site_and_battery_params(monkeypatch):
    # NULL leistungspreis -> module off, defaults everywhere (PS-1/PS-2).
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.leistungspreis_eur_kw is None
    assert site.abrechnung_leistung == "jahr"
    assert site.battery.peak_reserve_pct is None

    # Configured module: LP + billing period on the site, the PS-2 reserve
    # on the BatteryParams (the SoC-floor machinery).
    _wire_sites(
        monkeypatch, None,
        leistungspreis=120.0, abrechnung="monat", peak_reserve=40.0,
    )
    [site] = load_battery_sites("postgresql://fake")
    assert site.leistungspreis_eur_kw == 120.0
    assert site.abrechnung_leistung == "monat"
    assert site.battery.peak_reserve_pct == 40.0


def test_supply_price_row_resolves_to_the_site_tariff(monkeypatch):
    from datetime import date as _date

    # No site_supply_price row (LEFT JOIN NULLs) -> supply_price is None =
    # the legacy import model, byte-identically (rollout rule).
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.tariff.supply_price is None

    # A maintained row lands on the SiteTariff with every component + USt.
    stand = _date(2026, 1, 1)
    _wire_sites(
        monkeypatch, None,
        supply_row=(7.6, 2.05, 1.59, 2.946, 1.5, 19.0, stand),
    )
    [site] = load_battery_sites("postgresql://fake")
    supply = site.tariff.supply_price
    assert supply is not None
    assert supply.netzentgelt_arbeitspreis_ct == 7.6
    assert supply.stromsteuer_ct == 2.05
    assert supply.konzessionsabgabe_ct == 1.59
    assert supply.umlagen_ct == 2.946
    assert supply.vertriebsaufschlag_ct == 1.5
    assert supply.ust_pct == 19.0
    assert supply.komponenten_stand == stand
    assert supply.components_ct_kwh() == pytest.approx(15.686)

    # A row with partial NULL components maps them as None (contribute 0).
    _wire_sites(
        monkeypatch, None,
        supply_row=(7.6, None, None, 2.946, None, 0.0, None),
    )
    [site] = load_battery_sites("postgresql://fake")
    supply = site.tariff.supply_price
    assert supply.stromsteuer_ct is None
    assert supply.ust_pct == 0.0
    assert supply.components_ct_kwh() == pytest.approx(10.546)


def test_backup_reserve_column_resolves_to_the_battery_params(monkeypatch):
    # NULL column -> no reserve (the 5% technical floor applies unchanged).
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.backup_reserve_pct is None

    # A configured site.backup_reserve_soc_pct lands on the battery params.
    _wire_sites(monkeypatch, None, backup_reserve=40.0)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.backup_reserve_pct == 40.0


# ---- per-asset SoC band resolution (load_battery_sites) ----------------------


def test_null_soc_band_keeps_the_platform_defaults(monkeypatch):
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == 0.05
    assert site.battery.soc_max_fraction == 0.95


def test_configured_soc_band_lands_on_the_battery_params(monkeypatch):
    _wire_sites(monkeypatch, None, soc_min=10.0, soc_max=90.0)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == pytest.approx(0.10)
    assert site.battery.soc_max_fraction == pytest.approx(0.90)

    # One-sided overrides compose with the other side's default.
    _wire_sites(monkeypatch, None, soc_min=20.0)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == pytest.approx(0.20)
    assert site.battery.soc_max_fraction == 0.95


def test_inconsistent_soc_band_falls_back_to_defaults_with_a_warning(
    monkeypatch, caplog
):
    # min above the default max (only min set) must not crash the site's run:
    # the platform band applies and the misconfiguration is logged loudly.
    import logging as _logging

    _wire_sites(monkeypatch, None, soc_min=96.0)
    with caplog.at_level(_logging.WARNING):
        [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == 0.05
    assert site.battery.soc_max_fraction == 0.95
    assert any("invalid_soc_band" in r.message for r in caplog.records)


# ---- die am Wechselrichter gelesene Entladegrenze (wechselrichter_untergrenze) --


def test_without_inverter_reading_the_band_is_exactly_as_before(monkeypatch):
    # Keine Zeile: Vorgabe 5 % bzw. der VoltPilot-Wert, Bit fuer Bit wie bisher.
    _wire_sites(monkeypatch, None)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == 0.05
    _wire_sites(monkeypatch, None, soc_min=10.0, soc_max=90.0)
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == pytest.approx(0.10)
    assert site.battery.soc_max_fraction == pytest.approx(0.90)


def test_inverter_reading_raises_the_floor_above_the_platform_default(monkeypatch):
    # Pilotanlage: am Deye 15 %, in VoltPilot nichts eingestellt (Vorgabe 5 %).
    _wire_sites(monkeypatch, None, wechselrichter_pct=Decimal("15.00"))
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == pytest.approx(0.15)
    assert site.battery.soc_max_fraction == 0.95


def test_a_higher_voltpilot_value_stays_as_reserve(monkeypatch):
    # Das Groessere gilt: VoltPilot 20 % ueber dem Wechselrichter (15 %).
    _wire_sites(monkeypatch, None, soc_min=20.0, wechselrichter_pct=Decimal("15"))
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == pytest.approx(0.20)
    # ... und umgekehrt hebt der Wechselrichter einen tieferen Wert an.
    _wire_sites(monkeypatch, None, soc_min=10.0, wechselrichter_pct=Decimal("25"))
    [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == pytest.approx(0.25)


def test_inverter_reading_at_or_above_the_upper_limit_is_ignored(
    monkeypatch, caplog
):
    import logging as _logging

    _wire_sites(monkeypatch, None, soc_max=90.0, wechselrichter_pct=Decimal("90"))
    with caplog.at_level(_logging.WARNING):
        [site] = load_battery_sites("postgresql://fake")
    assert site.battery.soc_min_fraction == 0.05
    assert site.battery.soc_max_fraction == pytest.approx(0.90)
    assert any(
        "wechselrichter_untergrenze_ignored" in r.message for r in caplog.records
    )


def test_soc_band_max_rule_directly():
    from voltpilot_optimization.inputs import _soc_band

    assert _soc_band(SITE, None, None) == (0.05, 0.95)
    assert _soc_band(SITE, None, None, None) == (0.05, 0.95)
    assert _soc_band(SITE, None, None, 15) == pytest.approx((0.15, 0.95))
    assert _soc_band(SITE, 30, None, 15) == pytest.approx((0.30, 0.95))
    assert _soc_band(SITE, None, None, -1) == (0.05, 0.95)
    assert _soc_band(SITE, None, None, 120) == (0.05, 0.95)
    # Ein inkonsistentes Band faellt auf die Vorgabe; die Lesung hebt sie an.
    assert _soc_band(SITE, 96, None, 15) == pytest.approx((0.15, 0.95))


def test_sql_column_guards_raise_instead_of_asserting():
    # S15: the f-string column interpolation is guarded by a hard raise, not
    # an assert (which python -O strips) - and it fires before any DB connect.
    from voltpilot_optimization.inputs import _fresh_measurement, _load_history

    with pytest.raises(ValueError, match="DROP TABLE"):
        _load_history("dsn://unused", SITE, "load_kw; DROP TABLE t", NOW)
    with pytest.raises(ValueError, match="load_kw"):
        _fresh_measurement(
            "dsn://unused", SITE, "load_kw", NOW, timedelta(hours=1)
        )


# ---- S4 (firstmate 2026-11-12): load_pv_einheiten Lücken-/Legacy-Formen ----


class _PvEinheitenCursor:
    def __init__(self, rows):
        self._rows = rows
        self._result: list = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=()):
        sql = " ".join(sql.split())
        assert "FROM register_einheit" in sql
        assert "bestaetigt_am IS NOT NULL" in sql
        self._result = self._rows

    def fetchall(self):
        return self._result


def _pv_einheiten_conn(rows, monkeypatch):
    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def cursor(self):
            return _PvEinheitenCursor(rows)

    module = SimpleNamespace(
        connect=lambda dsn: _Conn(),
        errors=SimpleNamespace(UndefinedTable=RuntimeError, UndefinedColumn=RuntimeError),
    )
    monkeypatch.setitem(sys.modules, "psycopg", module)


def test_load_pv_einheiten_form_a_eine_vollstaendige_einheit(monkeypatch):
    site = uuid4()
    _pv_einheiten_conn([(site, date(2023, 6, 15), Decimal("8.0"))], monkeypatch)
    result = load_pv_einheiten("dsn://unused")
    assert result == {site: [PvEinheit(capacity_kwp=8.0, commissioned_on=date(2023, 6, 15))]}


def test_load_pv_einheiten_form_b_kwp_null_verwirft_die_ganze_anlage(monkeypatch):
    # (b) a confirmed unit whose leistung_kwp is NULL - because a component
    # with its own kWp hangs off the site (the S1 backfill leaves it empty) -
    # must drop the WHOLE site, never a guessed share, exactly like the
    # forecast's load_pv_flaechen and the api's findConfirmedPvForPricing.
    site = uuid4()
    _pv_einheiten_conn([(site, date(2019, 4, 1), None)], monkeypatch)
    assert load_pv_einheiten("dsn://unused") == {}


def test_load_pv_einheiten_form_c_ohne_inbetriebnahme(monkeypatch):
    site = uuid4()
    _pv_einheiten_conn([(site, None, Decimal("8.0"))], monkeypatch)
    assert load_pv_einheiten("dsn://unused") == {site: [PvEinheit(capacity_kwp=8.0, commissioned_on=None)]}


def test_load_pv_einheiten_form_d_keine_zeilen_ist_eine_leere_zuordnung(monkeypatch):
    _pv_einheiten_conn([], monkeypatch)
    assert load_pv_einheiten("dsn://unused") == {}


def test_load_pv_einheiten_mixed_site_one_good_one_incomplete_drops_entirely(monkeypatch):
    # A sibling WITH leistung_kwp must not save the site either - the whole
    # site stays on the legacy aggregate until every confirmed unit is known.
    site = uuid4()
    rows = [
        (site, date(2014, 6, 1), Decimal("8.4")),
        (site, date(2024, 6, 1), None),
    ]
    _pv_einheiten_conn(rows, monkeypatch)
    assert load_pv_einheiten("dsn://unused") == {}


def test_load_pv_einheiten_missing_table_degrades_to_empty(monkeypatch):
    class _RaisingCursor(_PvEinheitenCursor):
        def execute(self, sql, params=()):
            raise RuntimeError("relation \"register_einheit\" does not exist")

    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def cursor(self):
            return _RaisingCursor([])

    module = SimpleNamespace(
        connect=lambda dsn: _Conn(),
        errors=SimpleNamespace(UndefinedTable=RuntimeError, UndefinedColumn=RuntimeError),
    )
    monkeypatch.setitem(sys.modules, "psycopg", module)
    assert load_pv_einheiten("dsn://unused") == {}
