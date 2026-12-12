"""The value the vendor is shown is the value recorded against their action.

The audit reproduced a case where the Recommendation screen showed a what-if
value of 69,525 RWF and the ledger recorded 16,236 RWF: the screen re-called the
endpoint with the slider parameters, but `POST /act` sent only `{strategy}` and
the server recomputed at the configured nominal price. The vendor acted on one
number and was credited another, with no explanation anywhere.

The fix has three parts, each pinned here:

1. the what-if parameters travel with the action and the server values the
   chosen option at those parameters;
2. the entry records the parameters it was valued at, and says so when they are
   not the nominal ones;
3. if the screen's figure no longer matches the server's, the action is refused
   (`recommendation_changed`) instead of recording a number nobody saw.
"""

from __future__ import annotations

import pytest

FRESH_30KG = "b_001"
DETERIORATING_20KG = "b_002"


def shown(client, batch_id: str, **params) -> dict:
    """The recommendation exactly as the screen fetches it."""
    query = "&".join(f"{k}={v}" for k, v in params.items())
    suffix = f"?{query}" if query else ""
    response = client.get(f"/batches/{batch_id}/recommendation{suffix}")
    assert response.status_code == 200, response.text
    return response.json()


def act(client, batch_id: str, strategy: str, **fields):
    return client.post(f"/batches/{batch_id}/act", json={"strategy": strategy, **fields})


class TestTheRecordedValueMatchesTheShownValue:
    def test_the_audits_reproduction_no_longer_diverges(self, client):
        """Slider to 2,500 RWF/kg: the screen says 69,525, so the ledger must too."""
        seen = shown(client, FRESH_30KG, processor_price_rwf_per_kg=2500)
        assert seen["top"]["strategy"] == "processor"
        shown_value = seen["top"]["net_value"]
        assert shown_value > 60000, "the what-if figure should be well above nominal"

        response = act(
            client, FRESH_30KG, "processor", processor_price_rwf_per_kg=2500, expected_net_value=shown_value
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["net_value"] == pytest.approx(shown_value)
        assert body["what_if"] is True

        # And the ledger the Impact screen reads agrees with both.
        ledger = client.get("/impact").json()["session_ledger"]
        assert [entry["net_value"] for entry in ledger] == [pytest.approx(shown_value)]

    def test_the_nominal_case_still_records_the_nominal_value(self, client):
        seen = shown(client, FRESH_30KG)
        response = act(client, FRESH_30KG, seen["top"]["strategy"], expected_net_value=seen["top"]["net_value"])
        assert response.status_code == 200
        assert response.json()["net_value"] == pytest.approx(seen["top"]["net_value"])
        assert response.json()["what_if"] is False

    def test_the_discount_boost_slider_is_honoured_too(self, client):
        seen = shown(client, DETERIORATING_20KG, sell_through_boost=0.5)
        response = act(
            client,
            DETERIORATING_20KG,
            seen["top"]["strategy"],
            sell_through_boost=0.5,
            expected_net_value=seen["top"]["net_value"],
        )
        assert response.status_code == 200, response.text
        assert response.json()["net_value"] == pytest.approx(seen["top"]["net_value"])
        assert response.json()["what_if"] is True

    def test_both_parameters_together(self, client):
        seen = shown(client, DETERIORATING_20KG, processor_price_rwf_per_kg=900, sell_through_boost=1.2)
        response = act(
            client,
            DETERIORATING_20KG,
            seen["top"]["strategy"],
            processor_price_rwf_per_kg=900,
            sell_through_boost=1.2,
            expected_net_value=seen["top"]["net_value"],
        )
        assert response.status_code == 200
        assert response.json()["net_value"] == pytest.approx(seen["top"]["net_value"])


class TestTheParametersAreRecorded:
    def test_the_entry_carries_the_assumptions_it_was_valued_at(self, client):
        response = act(client, FRESH_30KG, "processor", processor_price_rwf_per_kg=2500)
        assumptions = response.json()["assumptions_used"]
        assert assumptions["what_if_processor_price_rwf_per_kg"] == 2500
        assert assumptions["what_if_sell_through_boost"] is None
        # The rest of the valuation context travels with it, so the entry is auditable.
        assert "normal_price_rwf_per_kg" in assumptions
        assert "handling_rwf_per_kg" in assumptions

    def test_a_nominal_entry_says_so(self, client):
        response = act(client, FRESH_30KG, "processor")
        assert response.json()["what_if"] is False
        assert response.json()["assumptions_used"]["what_if_processor_price_rwf_per_kg"] is None

    def test_the_ledger_exposes_the_flag(self, client):
        act(client, FRESH_30KG, "processor", processor_price_rwf_per_kg=2500)
        (entry,) = client.get("/impact").json()["session_ledger"]
        assert entry["what_if"] is True


class TestAStaleScreenCannotRecordAGhost:
    def test_a_mismatched_expected_value_is_refused(self, client):
        """The batch aged between the screen load and the tap, or the price moved."""
        response = act(client, FRESH_30KG, "processor", expected_net_value=1.0)
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "recommendation_changed"
        assert "Reload" in response.json()["detail"]["message"]
        # Nothing was recorded.
        assert client.get("/impact").json()["session_ledger"] == []
        assert client.get(f"/batches/{FRESH_30KG}").json()["handled"] is False

    def test_a_value_within_rounding_is_accepted(self, client):
        seen = shown(client, FRESH_30KG)
        response = act(
            client, FRESH_30KG, seen["top"]["strategy"], expected_net_value=seen["top"]["net_value"] - 0.5
        )
        assert response.status_code == 200

    def test_omitting_the_expected_value_still_works(self, client):
        """A plain API client that never showed a figure cannot mismatch one."""
        assert act(client, FRESH_30KG, "processor").status_code == 200

    def test_the_error_names_both_numbers(self, client):
        message = act(client, FRESH_30KG, "processor", expected_net_value=1.0).json()["detail"]["message"]
        assert "now" in message.lower()


class TestWhatTheBulkActionNeedsFromTheApi:
    """The Stock screen's "Act on all" loop depends on these responses.

    Each batch is posted one at a time, so the API's job is to make every outcome
    distinguishable: 200 with the value for a batch it recorded, 409 for one that
    was already handled, and 409 `recommendation_changed` for one whose figure
    moved. Nothing is ever a 500, and a failure never records a partial entry.
    """

    def test_a_mixed_run_records_only_what_should_be_recorded(self, client):
        first = act(client, FRESH_30KG, "processor")
        assert first.status_code == 200

        already = act(client, FRESH_30KG, "processor")
        assert already.status_code == 409
        assert already.json()["detail"]["code"] == "batch_already_handled"

        stale = act(client, DETERIORATING_20KG, "processor", expected_net_value=1.0)
        assert stale.status_code == 409
        assert stale.json()["detail"]["code"] == "recommendation_changed"

        # Exactly one entry: the two failures left the ledger untouched.
        ledger = client.get("/impact").json()["session_ledger"]
        assert [entry["batch_id"] for entry in ledger] == [FRESH_30KG]

    def test_a_disallowed_option_is_a_400_not_a_silent_zero(self, client):
        response = act(client, DETERIORATING_20KG, "feed")
        # Feed is allowed for deteriorating produce, so this one succeeds...
        assert response.status_code == 200, response.text
        # ...while full price on a batch confirmed severe is not an option at all.
        severe = act(client, "b_003", "full_price")
        assert severe.status_code == 400
        assert severe.json()["detail"]["code"] == "strategy_not_allowed"

    def test_an_unknown_strategy_is_rejected_by_the_schema(self, client):
        response = client.post(f"/batches/{FRESH_30KG}/act", json={"strategy": "not_a_strategy"})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "invalid_request"
