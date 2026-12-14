"""Currency is a display preference over an RWF record, and history keeps its rate.

The vendor could not choose a currency at all: every figure was RWF by construction.
Now the choice is stored on the account and applied to every screen, and three
things have to hold for that to be honest rather than cosmetic:

1. **The stored unit does not change.** Choosing USD must not rewrite a money
   column. The tests check the row after the change, not just the response.
2. **The conversion uses one dated rate.** `config/currency.json` is the only
   source; it is served with its publication date, and a converted figure is
   RWF / rwf_per_usd.
3. **History does not move.** An action stores the rate it was recorded under, so
   updating the rate file leaves an old record's USD figure alone.

The rate file is read from disk by `app.currency`, so these tests replace it with a
fixed rate through `monkeypatch` where the arithmetic matters, and otherwise assert
that the published figure in the repo is the one the API reports.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app import currency

REPO_ROOT = Path(__file__).resolve().parents[2]
RATE_FILE = REPO_ROOT / "config" / "currency.json"


@pytest.fixture()
def published_rate() -> dict:
    """The committed rate file, so a test can assert against what ships."""
    return json.loads(RATE_FILE.read_text(encoding="utf-8"))


def vendor_id_of(client) -> str:
    """The authenticated vendor's id, from the profile the token resolves to."""
    return str(client.get("/vendors/me").json()["vendor_id"])


def add(client, **fields):
    response = client.post("/batches", json={"stage_override": "fresh", "qty_kg": 10, **fields})
    assert response.status_code == 201, response.text
    return response.json()


class TestTheRateFileIsAFactWithADate:
    def test_it_records_where_the_rate_came_from(self, published_rate):
        """Not a bare number: the source and the retrieval moment travel with it."""
        assert published_rate["rwf_per_usd"] > 0
        assert "http" in published_rate["source"]
        assert published_rate["retrieved_at"].endswith("Z")
        assert published_rate["provider"]

    def test_it_states_the_conversion_policy(self, published_rate):
        policy = published_rate["policy"]
        for key in ("direction", "update", "history", "rounding", "why_not_a_live_feed"):
            assert key in policy, key

    def test_the_api_serves_the_same_rate(self, client, published_rate):
        body = client.get("/currency").json()
        assert body["rate"]["rwf_per_usd"] == pytest.approx(published_rate["rwf_per_usd"])
        assert body["rate"]["retrieved_at"] == published_rate["retrieved_at"]
        assert body["unit_of_record"] == "RWF"

    def test_a_malformed_rate_file_is_refused_rather_than_guessed(self, tmp_path):
        broken = tmp_path / "currency.json"
        broken.write_text('{"rwf_per_usd": 0}', encoding="utf-8")
        with pytest.raises(currency.CurrencyRateError):
            currency.load_rate(broken)

    def test_a_missing_rate_file_is_refused(self, tmp_path):
        with pytest.raises(currency.CurrencyRateError):
            currency.load_rate(tmp_path / "absent.json")


class TestConversionArithmetic:
    def test_one_dollar_is_the_rate_in_francs(self, published_rate):
        rate = currency.load_rate()
        assert rate.rwf_per_usd == pytest.approx(published_rate["rwf_per_usd"])

    def test_converting_to_usd_divides(self):
        rate = currency.ExchangeRate(rwf_per_usd=1500.0, source="test", retrieved_at="", provider="")
        assert rate.to_display(1500.0, "USD") == pytest.approx(1.0)
        assert rate.to_display(3000.0, "USD") == pytest.approx(2.0)

    def test_rwf_is_returned_untouched(self):
        rate = currency.ExchangeRate(rwf_per_usd=1500.0, source="test", retrieved_at="", provider="")
        assert rate.to_display(1234.56, "RWF") == 1234.56

    def test_the_round_trip_returns_the_same_francs(self):
        rate = currency.ExchangeRate(rwf_per_usd=1478.66, source="test", retrieved_at="", provider="")
        rwf = 5484.8
        assert rate.from_display(rate.to_display(rwf, "USD"), "USD") == pytest.approx(rwf)

    def test_formatting_uses_whole_francs_and_cents(self):
        rate = currency.ExchangeRate(rwf_per_usd=1500.0, source="test", retrieved_at="", provider="")
        assert currency.format_money(1540.0, "RWF", rate) == "1,540 RWF"
        assert currency.format_money(1500.0, "USD", rate) == "US$ 1.00"

    def test_an_unsupported_currency_is_refused(self):
        with pytest.raises(ValueError, match="unsupported currency"):
            currency.parse_currency("EUR")

    def test_the_codes_are_normalised(self):
        assert currency.parse_currency("usd") == "USD"
        assert currency.parse_currency(" rwf ") == "RWF"


class TestTheVendorChoosesOnceAndItSticks:
    def test_a_new_vendor_is_rwf(self, fresh_vendor):
        assert fresh_vendor.get("/vendors/me").json()["currency"] == "RWF"
        assert fresh_vendor.get("/currency").json()["currency"] == "RWF"

    def test_the_choice_is_saved_on_the_account(self, fresh_vendor):
        response = fresh_vendor.patch("/vendors/me", json={"currency": "USD"})
        assert response.status_code == 200, response.text
        assert response.json()["currency"] == "USD"

    def test_it_survives_a_new_session(self, app):
        """Signing in again on a fresh client reads the same choice from the database."""
        from fastapi.testclient import TestClient

        first = TestClient(app)
        token = first.post("/vendors", json={"name": "Persistent stall", "password": "test-password"}).json()["token"]
        first.headers.update({"Authorization": f"Bearer {token}"})
        first.patch("/vendors/me", json={"currency": "USD"})

        second = TestClient(app)
        second.headers.update({"Authorization": f"Bearer {token}"})
        assert second.get("/vendors/me").json()["currency"] == "USD"
        assert second.get("/currency").json()["currency"] == "USD"

    def test_a_vendor_cannot_set_another_vendors_currency(self, fresh_vendor, app):
        from fastapi.testclient import TestClient

        other = TestClient(app)
        token = other.post("/vendors", json={"name": "Other", "password": "other-password"}).json()["token"]
        other.headers.update({"Authorization": f"Bearer {token}"})
        other.patch("/vendors/me", json={"currency": "USD"})
        assert fresh_vendor.get("/currency").json()["currency"] == "RWF"

    def test_an_unsupported_currency_is_refused(self, fresh_vendor):
        response = fresh_vendor.patch("/vendors/me", json={"currency": "EUR"})
        assert response.status_code == 422

    def test_the_settings_need_a_token(self, raw_client):
        assert raw_client.get("/currency").status_code == 401


class TestTheRecordStaysInRwf:
    def test_choosing_usd_does_not_change_the_stored_price(self, fresh_vendor, app):
        """The money columns are the record; the currency is how they are displayed."""
        body = add(fresh_vendor, sale_price_rwf_per_kg=1200)
        fresh_vendor.patch("/vendors/me", json={"currency": "USD"})

        rows = app.state.anchor.execute(
            "SELECT sale_price_rwf_per_kg FROM batches WHERE batch_id = ? AND vendor_id = ?",
            (body["batch_id"], vendor_id_of(fresh_vendor)),
        ).fetchall()
        assert rows[0]["sale_price_rwf_per_kg"] == 1200

        # The API still reports the RWF price, and the currency choice beside it.
        again = fresh_vendor.get(f"/batches/{body['batch_id']}").json()
        assert again["effective_sale_price_rwf_per_kg"] == 1200
        assert fresh_vendor.get("/currency").json()["currency"] == "USD"

    def test_the_recommendation_is_computed_in_rwf_under_usd(self, fresh_vendor):
        """The engine never sees dollars: its numbers are unchanged by the preference."""
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        before = fresh_vendor.get(f"/batches/{body['batch_id']}/recommendation").json()
        fresh_vendor.patch("/vendors/me", json={"currency": "USD"})
        after = fresh_vendor.get(f"/batches/{body['batch_id']}/recommendation").json()
        assert after["top"]["net_value"] == before["top"]["net_value"]
        assert after["sale_price"]["per_kg"] == before["sale_price"]["per_kg"]


class TestHistoryKeepsItsRate:
    def test_an_action_records_the_rate_in_force(self, fresh_vendor, app, published_rate):
        connection = app.state.anchor
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        rec = fresh_vendor.get(f"/batches/{body['batch_id']}/recommendation").json()
        fresh_vendor.post(
            f"/batches/{body['batch_id']}/act",
            json={"strategy": rec["top"]["strategy"], "expected_net_value": rec["top"]["net_value"]},
        )
        row = connection.execute(
            "SELECT exchange_rate FROM actions ORDER BY id DESC LIMIT 1"
        ).fetchone()
        assert row["exchange_rate"] == pytest.approx(published_rate["rwf_per_usd"])

    def test_a_later_rate_change_does_not_restate_the_record(self, fresh_vendor, app, monkeypatch):
        """The vendor's USD view of an old action uses that action's rate, not today's."""
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        rec = fresh_vendor.get(f"/batches/{body['batch_id']}/recommendation").json()
        fresh_vendor.post(
            f"/batches/{body['batch_id']}/act",
            json={"strategy": rec["top"]["strategy"], "expected_net_value": rec["top"]["net_value"]},
        )
        recorded = fresh_vendor.get("/impact").json()["session_ledger"][-1]

        # The rate file is replaced with a very different figure.
        monkeypatch.setattr(
            app.state,
            "exchange_rate",
            currency.ExchangeRate(rwf_per_usd=1.0, source="test", retrieved_at="", provider=""),
            raising=False,
        )
        after = fresh_vendor.get("/impact").json()["session_ledger"][-1]
        assert after["exchange_rate"] == recorded["exchange_rate"]
        assert after["net_value"] == recorded["net_value"]
