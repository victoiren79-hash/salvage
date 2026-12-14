"""Vendor names must be storable and displayable without surprises.

The audit registered accounts called `"a\\x00b\\x1bc"` and `"stall\\nGET /health
200"` -- both accepted. React escapes on render, so neither was an injection, and
the length cap held. But a control character in a stored name corrupts logs,
exports and CSV, and an embedded newline is exactly how a forged log line is made.

The rule this pins: ordinary Unicode is welcome (a Kigali stall may be named in
Kinyarwanda; emoji and punctuation are fine), and text that cannot be shown or
logged faithfully is refused with a message a vendor can act on.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.auth import MAX_NAME_LENGTH, clean_name
from app.main import create_app


class TestCleanName:
    @pytest.mark.parametrize(
        "name",
        [
            "Mukamana stall",
            "Épicerie du marché",
            "Isoko rya Mukamana",
            "🍅 Tomato corner",
            "A&B General Goods (Ltd.)",
            "stall #7 — Nyamirambo",
            "O'Brien's",
            "東京のトマト",
            "مرحبا",
        ],
    )
    def test_ordinary_unicode_and_punctuation_are_kept(self, name):
        assert clean_name(name) == name

    def test_surrounding_and_repeated_whitespace_is_collapsed(self):
        assert clean_name("  Mukamana    stall  ") == "Mukamana stall"
        assert clean_name("\t\n Mukamana \r\n") == "Mukamana"

    def test_an_ordinary_space_inside_is_preserved(self):
        assert clean_name("Mukamana  Foods") == "Mukamana Foods"

    @pytest.mark.parametrize(
        "name",
        [
            "",
            "   ",
            "\t\n",
        ],
    )
    def test_an_empty_name_is_refused(self, name):
        with pytest.raises(ValueError, match="needs a name"):
            clean_name(name)

    @pytest.mark.parametrize(
        "name",
        [
            "a\x00b",  # NUL
            "a\x1bb",  # escape
            "a\x7fb",  # delete
            "a\u202eb",  # right-to-left override
            "a\u202db",  # left-to-right override
            "a\u2066b",  # isolate
            "a\ufeffb",  # byte-order mark
        ],
    )
    def test_characters_that_cannot_be_shown_are_refused(self, name):
        with pytest.raises(ValueError, match="cannot be displayed"):
            clean_name(name)

    @pytest.mark.parametrize("name", ["stall\nGET /health 200", "stall\rsecond", "a\tb", "a\x0bb", "a\x0cb"])
    def test_line_breaks_are_normalised_to_spaces_rather_than_refused(self, name):
        """Whitespace is whitespace: `str.split` treats all of it alike.

        A name pasted from a spreadsheet arrives with newlines, tabs or form feeds.
        Collapsing them is enough: the stored value carries no line break, so it
        cannot forge a log line, and the vendor's name still means what they typed.
        """
        cleaned = clean_name(name)
        assert not any(char in cleaned for char in "\n\r\t\x0b\x0c")
        assert " " in cleaned

    def test_the_length_limit_counts_the_cleaned_name(self):
        assert len(clean_name("x" * MAX_NAME_LENGTH)) == MAX_NAME_LENGTH
        with pytest.raises(ValueError, match="too long"):
            clean_name("x" * (MAX_NAME_LENGTH + 1))

    def test_surrounding_whitespace_does_not_count_against_the_limit(self):
        """5 000 spaces around `x` is a one-character name, not an over-long one."""
        assert clean_name(" " * 5000 + "x" + " " * 5000) == "x"

    def test_newlines_around_a_name_become_a_single_space(self):
        assert clean_name("Mukamana\nstall") == "Mukamana stall"


class TestThroughTheAPI:
    @pytest.fixture()
    def client(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
        from app import ratelimit

        ratelimit.limiter.reset()
        return TestClient(create_app())

    def test_a_clean_name_round_trips(self, client):
        response = client.post("/vendors", json={"name": "  Mukamana   stall  ", "password": "test-password"})
        assert response.status_code == 201
        assert response.json()["name"] == "Mukamana stall"

    def test_a_unicode_name_round_trips(self, client):
        response = client.post("/vendors", json={"name": "Épicerie 🍅 Mukamana", "password": "test-password"})
        assert response.status_code == 201
        assert response.json()["name"] == "Épicerie 🍅 Mukamana"

    def test_a_control_character_is_422_not_a_crash(self, client):
        response = client.post("/vendors", json={"name": "a\u0000b", "password": "test-password"})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "invalid_request"
        assert "cannot be displayed" in response.json()["detail"]["message"]

    def test_a_forged_log_line_cannot_survive_as_a_newline(self, client):
        """A newline is whitespace, so it becomes a space: no second log line."""
        response = client.post("/vendors", json={"name": "stall\nGET /health 200", "password": "test-password"})
        assert response.status_code == 201
        stored = response.json()["name"]
        assert "\n" not in stored and "\r" not in stored
        assert stored == "stall GET /health 200"

    def test_the_too_long_message_names_the_limit(self, client):
        response = client.post("/vendors", json={"name": "x" * (MAX_NAME_LENGTH + 1)})
        assert response.status_code in {422}
        message = response.json()["detail"]["message"]
        assert str(MAX_NAME_LENGTH) in message
