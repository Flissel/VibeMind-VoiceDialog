"""The gaze as context of a sentence (EyeTerm, stage E3a). All names and titles are invented."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ipc import satz_blick  # noqa: E402
from ipc.satz_blick import blick_kontext, mit_blick  # noqa: E402

JETZT = 1_000_000.0


class Auge:
    def __init__(self, **blick):
        self.blick = {"x": 812, "y": 440, "gueltig": True, "monitor": 1, "zeit": JETZT - 0.24, **blick}
        self.aufrufe = 0

    def letzter_blick(self):
        self.aufrufe += 1
        return self.blick


def quellen(auge, programm="editor", titel="Angebot Firma A - Editor", eigenes="vibemind", gesperrt=()):
    return dict(instanz=lambda: auge,
                fenster=lambda x, y: {"hwnd": 4711, "titel": titel, "programm": programm},
                gesperrt=lambda p: p in gesperrt, eigenes=lambda: eigenes, jetzt=lambda: JETZT)


def test_blick_traegt_nur_programm_monitor_ort_und_alter():
    auge = Auge()
    blick = blick_kontext(**quellen(auge))
    assert blick == {"programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}
    assert auge.aufrufe == 1                      # once per sentence


def test_titel_punkt_und_fenster_gehen_nie_mit():
    text = repr(blick_kontext(**quellen(Auge())))
    for wort in ("Angebot", "Firma", "4711", "812", "440", "titel", "hwnd"):
        assert wort not in text, wort


def test_blick_auf_die_app_selbst():
    assert blick_kontext(**quellen(Auge(), programm="vibemind"))["in_vibemind"] is True
    # unknown own program: nothing is claimed either way
    assert "in_vibemind" not in blick_kontext(**quellen(Auge(), eigenes=""))


def test_gesperrtes_programm_wird_nicht_genannt():
    blick = blick_kontext(**quellen(Auge(), programm="tresor", gesperrt=("tresor",)))
    assert blick == {"monitor": 1, "in_vibemind": False, "alter_ms": 240}


@pytest.mark.parametrize("programm", ["Angebot Firma A", "", None, 7, "a" * 200])
def test_was_kein_programmname_ist_geht_nicht_mit(programm):
    assert blick_kontext(**quellen(Auge(), programm=programm)) == {"monitor": 1, "alter_ms": 240}


@pytest.mark.parametrize("blick", [
    {"gueltig": False}, {"gueltig": "ja"}, {"x": None}, {"y": None}, {"zeit": None},
    {"zeit": JETZT - 5.5},                         # too old
    {"zeit": JETZT + 3},                           # from the future
])
def test_ohne_gueltigen_frischen_punkt_gibt_es_keinen_blick(blick):
    assert blick_kontext(**quellen(Auge(**blick))) is None


def test_eyeterm_aus_oder_kaputt_gibt_keinen_blick():
    q = quellen(Auge())
    assert blick_kontext(**{**q, "instanz": lambda: None}) is None

    def kaputt():
        raise RuntimeError("x")
    assert blick_kontext(**{**q, "instanz": kaputt}) is None
    # the window is not readable: the gaze stays, without a program
    assert blick_kontext(**{**q, "fenster": lambda x, y: None}) == {"monitor": 1, "alter_ms": 240}
    assert blick_kontext(**{**q, "fenster": lambda x, y: kaputt()}) == {"monitor": 1, "alter_ms": 240}


def test_kontext_bekommt_den_gemessenen_blick_und_nie_einen_fremden():
    q = quellen(Auge())
    von_der_seite = {"space": "ideas", "blick": {"programm": "erfunden", "alter_ms": 1}}
    assert mit_blick(von_der_seite, **q) == {
        "space": "ideas", "blick": {"programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}}
    assert von_der_seite["blick"]["programm"] == "erfunden"       # the given context is not changed
    # EyeTerm off: the foreign one is dropped, none is added
    assert mit_blick(von_der_seite, **{**q, "instanz": lambda: None}) == {"space": "ideas"}


@pytest.mark.parametrize("kein_kontext", [None, {}, "ideas", 7])
def test_kein_kontext_bleibt_kein_kontext(kein_kontext):
    assert mit_blick(kein_kontext, **quellen(Auge())) == kein_kontext
    assert mit_blick({"blick": {"programm": "erfunden"}}, **quellen(Auge())) is None


def test_ohne_laufendes_eyeterm_aendert_sich_an_beiden_wegen_nichts(monkeypatch):
    from ipc import eyeterm_handlers
    from ipc.clawport_handlers import ui_context_with_gaze
    from ipc.voice_manager import voice_context

    monkeypatch.setattr(eyeterm_handlers, "_INSTANZ", None)
    assert ui_context_with_gaze({"context": {"space": "desktop"}}) == {"space": "desktop"}
    assert ui_context_with_gaze({"text": "x"}) is None
    ui = voice_context(ort={"space": "ideas", "blick": {"programm": "erfunden"}}).metadata["ui_context"]
    assert "blick" not in ui and ui["space"] == "ideas"
    assert set(voice_context().metadata["ui_context"]) == {"trace_id"}


def test_mit_laufendem_eyeterm_tragen_beide_wege_den_blick(monkeypatch):
    from ipc.clawport_handlers import ui_context_with_gaze
    from ipc.voice_manager import voice_context

    gemessen = {"programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}
    monkeypatch.setattr(satz_blick, "blick_kontext", lambda **_: dict(gemessen))
    assert ui_context_with_gaze({"context": {"space": "desktop"}})["blick"] == gemessen
    ui = voice_context(ort={"space": "ideas"}).metadata["ui_context"]
    assert ui["blick"] == gemessen and ui["eingabe_art"] == "gesprochen"
    assert "blick" not in voice_context().metadata["ui_context"]       # no place, no gaze
