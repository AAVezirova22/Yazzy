import asyncio

import pytest
from fastapi.testclient import TestClient

from yazzy.api import obd_finder
from yazzy.api.main import app
from yazzy.modules.obd_finder import page as page_module
from yazzy.modules.obd_finder import service
from yazzy.modules.obd_finder.page import Page, UnsafeUrl, parse_number, read

PRODUCT = """<html><head><title>Shop</title>
<meta property="og:title" content="Super OBD2 Scanner Bluetooth 4.0 BLE for iPhone">
<script type="application/ld+json">{"@type":"Product","offers":{"price":"49,90","priceCurrency":"EUR"}}</script>
</head><body><h1>Super OBD2</h1><p>Auto sleep mode protects your battery.</p></body></html>"""


@pytest.fixture(autouse=True)
def fresh_limits(monkeypatch):
    monkeypatch.setattr(obd_finder, "_visitors", {})
    monkeypatch.setattr(obd_finder, "_day", obd_finder.deque())


def no_model(monkeypatch):
    async def fail(*_args):
        raise RuntimeError("offline")

    monkeypatch.setattr(service, "ask_model", fail)


def test_reads_title_price_and_text():
    page = Page(url="https://shop.example/p/super-obd")
    read(page, PRODUCT)
    assert page.title.startswith("Super OBD2 Scanner")
    assert (page.price, page.currency, page.price_eur) == (49.9, "EUR", 49.9)
    assert "Auto sleep mode" in page.text


@pytest.mark.parametrize(
    "text,value", [("24,99 €", 24.99), ("$1,299.00", 1299.0), ("1.299,00", 1299.0), ("45 лв", 45.0)]
)
def test_prices_in_any_format(text, value):
    assert parse_number(text) == value


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://169.254.169.254/latest/meta-data",
        "http://10.0.0.5/",
        "http://[::1]/",
        "file:///etc/passwd",
        "https://user:pw@example.com/",
        "http://example.com:8080/",
    ],
)
def test_refuses_private_or_odd_addresses(url):
    with pytest.raises(UnsafeUrl):
        asyncio.run(page_module.fetch(url))


def test_unknown_adapter_that_sleeps_and_is_ble_is_fair_when_much_dearer(monkeypatch):
    no_model(monkeypatch)
    page = Page(url="https://shop.example/p/super-obd")
    read(page, PRODUCT)
    result = asyncio.run(service.evaluate(page, "en", page.price_eur))
    assert result["verdict"] == "fair"
    assert result["facts"] == {"ble": True, "autoSleep": True, "appLocked": False}
    prices = [r["priceEur"] for r in result["recommendations"]]
    assert prices == sorted(prices) and prices[0] <= 49.9
    assert all(r["autoSleep"] and r["ble"] for r in result["recommendations"])
    assert result["provider"] == "RULES"


def test_cheap_clone_without_sleep_is_bad_and_gets_sleeping_picks(monkeypatch):
    no_model(monkeypatch)
    page = Page(url="https://shop.example/elm327-v1-5-mini-bluetooth-obd2")
    result = asyncio.run(service.evaluate(page, "bg", 6.0))
    assert result["verdict"] == "bad"
    assert "NO_SLEEP" in result["reasons"]
    assert result["recommendations"][0]["id"] == "vgate-icar-pro-ble"
    assert "Yazzy" in result["summary"]


def test_known_premium_adapter_without_price_is_compared_at_its_typical_price(monkeypatch):
    no_model(monkeypatch)
    page = Page(url="https://www.obdlink.com/products/obdlink-cx/")
    result = asyncio.run(service.evaluate(page, "en", None))
    assert result["known"]["id"] == "obdlink-cx"
    assert result["price"]["estimated"] is True
    assert result["verdict"] == "fair"
    assert all(r["priceEur"] < 80 for r in result["recommendations"])


def test_model_fills_unknown_facts_but_cannot_invent_adapters(monkeypatch):
    async def model(*_args):
        return {
            "product": "Mystery reader",
            "ble": True,
            "autoSleep": False,
            "catalogId": "made-up",
            "summary": "It stays awake.",
        }

    monkeypatch.setattr(service, "ask_model", model)
    page = Page(url="https://shop.example/p/mystery")
    result = asyncio.run(service.evaluate(page, "en", 15.0))
    assert result["verdict"] == "bad" and result["provider"] == "AI"
    assert result["product"] == "Mystery reader" and result["known"] is None
    assert {r["id"] for r in result["recommendations"]} <= {
        a.id for a in service.ADAPTERS if a.fits_yazzy
    }


def test_endpoint_answers_and_limits_each_visitor(monkeypatch):
    no_model(monkeypatch)

    async def fake_fetch(url):
        page = Page(url=url)
        read(page, PRODUCT)
        page.fetched = True
        return page

    monkeypatch.setattr(obd_finder, "fetch", fake_fetch)
    with TestClient(app) as client:
        body = {"url": "https://shop.example/p/super-obd", "price": "30 лв", "language": "en"}
        first = client.post("/api/v1/obd-finder/evaluate", json=body)
        assert first.status_code == 200, first.text
        assert first.json()["price"]["currency"] == "BGN"
        assert first.json()["verdict"] == "good"
        for _ in range(obd_finder.PER_VISITOR - 1):
            client.post("/api/v1/obd-finder/evaluate", json=body)
        busy = client.post("/api/v1/obd-finder/evaluate", json=body)
        assert busy.status_code == 429
        assert client.get("/api/v1/obd-finder/adapters").json()[0]["id"] == "vgate-icar-pro-ble"


def test_endpoint_refuses_internal_addresses():
    with TestClient(app) as client:
        r = client.post("/api/v1/obd-finder/evaluate", json={"url": "http://localhost/health"})
        assert r.status_code == 422
        assert r.json()["detail"]["code"] == "HOST_NOT_ALLOWED"
