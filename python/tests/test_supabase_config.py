"""The database address and key come only from the environment; without them requests are refused.

Before, the module fell back to a fixed private address and a key written into the code (public repo).
Invented hosts and keys only.
"""
import importlib
import pathlib
import re

import pytest

import data.supabase_database as sdb

QUELLE = pathlib.Path(sdb.__file__).read_text(encoding="utf-8")


class _Antwort:
    headers = {}

    def read(self):
        return b"[]"


@pytest.fixture
def ohne_netz(monkeypatch):
    calls = []

    def urlopen(req, timeout=None):
        calls.append(req)
        return _Antwort()

    monkeypatch.setattr(sdb.urllib.request, "urlopen", urlopen)
    return calls


def test_without_env_refused_before_any_request(monkeypatch, ohne_netz):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)
    monkeypatch.setattr(sdb, "SUPABASE_URL", "")
    monkeypatch.setattr(sdb, "SUPABASE_KEY", "")
    with pytest.raises(sdb.SupabaseConfigError, match="SUPABASE_URL und SUPABASE_ANON_KEY"):
        sdb._api("GET", "ideas")
    assert ohne_netz == []


def test_missing_key_alone_is_named(monkeypatch, ohne_netz):
    monkeypatch.setenv("SUPABASE_URL", "http://datenbank.example:54321")
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)
    monkeypatch.setattr(sdb, "SUPABASE_KEY", "")
    with pytest.raises(sdb.SupabaseConfigError) as e:
        sdb._api("GET", "ideas")
    assert "SUPABASE_ANON_KEY" in str(e.value) and "SUPABASE_URL " not in str(e.value)
    assert ohne_netz == []


def test_with_env_the_request_uses_exactly_those_values(monkeypatch, ohne_netz):
    monkeypatch.setenv("SUPABASE_URL", "http://datenbank.example:54321/")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "erfundener-schluessel")
    assert sdb._api("GET", "ideas", params="limit=1") == []
    req = ohne_netz[0]
    assert req.full_url == "http://datenbank.example:54321/rest/v1/ideas?limit=1"
    assert req.get_header("Apikey") == "erfundener-schluessel"


def test_import_without_env_does_not_fail(monkeypatch):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_ANON_KEY", raising=False)
    mod = importlib.reload(sdb)
    try:
        assert mod.SUPABASE_URL == "" and mod.SUPABASE_KEY == ""
    finally:
        importlib.reload(sdb)


def test_config_error_does_not_start_a_reconnect():
    from ipc.canvas_manager import is_connection_error

    assert not is_connection_error(sdb.SupabaseConfigError("SUPABASE_URL fehlt"))


def test_source_has_no_fixed_address_or_key():
    assert not re.search(r"\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b", QUELLE)
    assert not re.search(r"eyJ[A-Za-z0-9_-]{10,}", QUELLE)
    assert "sb_publishable_" not in QUELLE and "sb_secret_" not in QUELLE


def test_db_mcp_refuses_without_env(monkeypatch, ohne_netz):
    import vibemind_db_mcp as mcp

    monkeypatch.setattr(mcp, "SUPABASE_URL", "")
    monkeypatch.setattr(mcp, "SUPABASE_KEY", "")
    monkeypatch.setattr(mcp.urllib.request, "urlopen", lambda *a, **k: ohne_netz.append(a))
    with pytest.raises(RuntimeError, match="SUPABASE_URL und SUPABASE_ANON_KEY"):
        mcp._api("GET", "ideas")
    assert ohne_netz == []


@pytest.mark.parametrize("rel", ["ipc/canvas_manager.py", "vibemind_db_mcp.py"])
def test_other_supabase_users_have_no_fixed_address_or_key(rel):
    quelle = (pathlib.Path(sdb.__file__).parents[1] / rel).read_text(encoding="utf-8")
    assert not re.search(r"https?://\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}", quelle)
    assert not re.search(r"eyJ[A-Za-z0-9_-]{10,}", quelle)
    assert "sb_publishable_" not in quelle
