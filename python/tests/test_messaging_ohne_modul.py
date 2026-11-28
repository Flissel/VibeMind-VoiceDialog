"""spaces.desktop.messaging fehlt in vibemind-os: das ist ein bekannter Stand, keine Warnung."""
import logging

from swarm.orchestrator.tool_registry import ToolRegistry


def _registry():
    reg = ToolRegistry.__new__(ToolRegistry)
    reg._executors = {}
    reg._logger = logging.getLogger("test.tool_registry")
    return reg


def test_fehlendes_messaging_paket_ist_keine_warnung(monkeypatch, caplog):
    import importlib.util
    monkeypatch.setenv("MINIBOOK_ENABLED", "true")
    monkeypatch.setattr(importlib.util, "find_spec", lambda name: None)
    reg = _registry()
    with caplog.at_level(logging.INFO, logger="test.tool_registry"):
        reg._load_messaging_tools()
    assert "messaging.send" not in reg._executors
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]
    assert any("not available" in r.getMessage() for r in caplog.records)


def test_ohne_minibook_wird_nichts_versucht(monkeypatch, caplog):
    monkeypatch.delenv("MINIBOOK_ENABLED", raising=False)
    reg = _registry()
    with caplog.at_level(logging.INFO, logger="test.tool_registry"):
        reg._load_messaging_tools()
    assert reg._executors == {} and not caplog.records
