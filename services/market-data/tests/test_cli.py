"""CLI argument parsing (offline, no ENTSO-E calls)."""

from __future__ import annotations

from datetime import date, timedelta

from voltpilot_market_data.cli import _build_parser, _build_source
from voltpilot_market_data.energy_charts import EnergyChartsDayAheadPriceSource
from voltpilot_market_data.entsoe import EntsoeDayAheadPriceSource
from voltpilot_market_data.http import HttpResponse, RequestsHttpClient
from voltpilot_market_data.model import PricePoint, PriceSeries
from voltpilot_market_data.persistence import InMemoryPriceRepository
from voltpilot_market_data.service import delivery_day_window, fetch_and_store


def test_default_zone_from_market_data_zone_env(monkeypatch):
    monkeypatch.setenv("MARKET_DATA_ZONE", "AT")
    args = _build_parser().parse_args(["fetch"])
    assert args.zone == "AT"


def test_explicit_zone_overrides_env(monkeypatch):
    monkeypatch.setenv("MARKET_DATA_ZONE", "AT")
    args = _build_parser().parse_args(["fetch", "--zone", "CH"])
    assert args.zone == "CH"


def test_default_zone_falls_back_to_de_lu(monkeypatch):
    monkeypatch.delenv("MARKET_DATA_ZONE", raising=False)
    args = _build_parser().parse_args(["fetch"])
    assert args.zone == "DE-LU"


def test_default_source_falls_back_to_energy_charts(monkeypatch):
    monkeypatch.delenv("MARKET_DATA_SOURCE", raising=False)
    args = _build_parser().parse_args(["serve"])
    assert args.source == "energy-charts"


def test_source_from_market_data_source_env(monkeypatch):
    # The prod compose selects the source purely via MARKET_DATA_SOURCE (the
    # captain's ENTSO-E switch) - no --source flag on the container command.
    monkeypatch.setenv("MARKET_DATA_SOURCE", "entsoe")
    args = _build_parser().parse_args(["serve"])
    assert args.source == "entsoe"


def test_build_source_without_a_token_uses_the_named_source_alone():
    assert isinstance(
        _build_source({"ENTSOE_SECURITY_TOKEN": " "}, "energy-charts").delegate,
        EnergyChartsDayAheadPriceSource,
    )
    env = {"ENTSOE_SECURITY_TOKEN": "dummy-token"}
    assert isinstance(_build_source(env, "entsoe").delegate, EntsoeDayAheadPriceSource)


def test_energy_charts_outage_is_bridged_by_entsoe(
    monkeypatch, caplog, two_auctions_xml
):
    # Source: production outage since 2026-12-24 - energy-charts did not answer
    # and planning stopped although an ENTSO-E token was configured.
    requested: list[str] = []

    def get(_client, url, params, timeout):
        requested.append(url)
        if "energy-charts" in url:
            raise TimeoutError("read timed out")
        return HttpResponse(200, two_auctions_xml)

    monkeypatch.setattr(RequestsHttpClient, "get", get)
    day = date(2026, 10, 23)
    start, _end = delivery_day_window(day)
    repo = InMemoryPriceRepository()
    # An incomplete stored day must not stand in for the second provider.
    repo.upsert_series(
        PriceSeries(
            zone="DE-LU",
            resolution="PT15M",
            currency="EUR",
            points=(PricePoint(start, start + timedelta(minutes=15), 1.0),),
            source="energy-charts",
        )
    )
    source = _build_source({"ENTSOE_SECURITY_TOKEN": "dummy-token"}, "energy-charts")

    with caplog.at_level("WARNING", logger="voltpilot.market_data"):
        result = fetch_and_store(source, "DE-LU", day, repository=repo)

    assert result.rows_written == 96
    assert result.series.prices()[0] == 174.31
    assert repo.by_zone["DE-LU"].source == "entsoe"
    # One timeout, then ENTSO-E: the primary's retries do not come first.
    assert requested == [
        "https://api.energy-charts.info/price",
        "https://web-api.tp.entsoe.eu/api",
    ]
    switch = [r for r in caplog.records if r.getMessage() == "price_source.fallback_used"]
    assert [r.context["source"] for r in switch] == ["entsoe"]


def test_market_values_subcommand_parses():
    args = _build_parser().parse_args(["market-values", "--persist"])
    assert args.command == "market-values"
    assert args.persist is True
