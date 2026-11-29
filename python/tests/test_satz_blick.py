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


def quellen(auge, programm="editor", titel="Angebot Firma A - Editor", eigenes="vibemind", gesperrt=(),
            elemente=None, fenster_gesperrt=lambda p, t, e: False):
    return dict(instanz=lambda: auge,
                fenster=lambda x, y: {"hwnd": 4711, "titel": titel, "programm": programm},
                gesperrt=lambda p: p in gesperrt, eigenes=lambda: eigenes, jetzt=lambda: JETZT,
                elemente=lambda: elemente, fenster_gesperrt=fenster_gesperrt)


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


# ── The control under the gaze (stage E3b). The gaze of ``Auge`` is at 812/440. ──────────────

def knopf(left, top, width, height, art="ButtonControl", name="Angebot senden", **mehr):
    return {"name": name, "control_type": art, "automation_id": "btnSenden",
            "bounds": {"left": left, "top": top, "width": width, "height": height}, **mehr}


def antwort(*elemente, hwnd=4711, success=True, title="Angebot Firma A - Editor"):
    return {"success": success, "window": {"hwnd": hwnd, "title": title, "pid": 99}, "elements": list(elemente)}


def element(**q):
    return (blick_kontext(**quellen(Auge(), **q)) or {}).get("element")


def test_element_traegt_nur_art_und_rechteck():
    liste = antwort(knopf(0, 0, 1900, 1000, art="PaneControl"), knopf(780, 425, 96, 32),
                    knopf(100, 100, 50, 20, art="EditControl"))
    blick = blick_kontext(**quellen(Auge(), elemente=liste))
    assert blick["element"] == {"art": "button", "x": 780, "y": 425, "breite": 96, "hoehe": 32, "abstand": 0}
    assert blick["programm"] == "editor"
    text = repr(blick)
    for wort in ("Angebot", "senden", "Firma", "btnSenden", "4711", "812", "440", "name", "titel"):
        assert wort not in text, wort


def test_das_kleinste_element_um_den_punkt_gewinnt_sonst_das_naechste():
    gross, klein = knopf(700, 400, 300, 100, art="GroupControl"), knopf(800, 430, 40, 20, art="CheckBoxControl")
    assert element(elemente=antwort(gross, klein))["art"] == "checkbox"
    assert element(elemente=antwort(klein, gross))["art"] == "checkbox"
    # 12 px left of the control: still counts, and the distance is told
    daneben = element(elemente=antwort(knopf(824, 430, 60, 20)))
    assert (daneben["art"], daneben["abstand"]) == ("button", 12)
    # a control that contains the point beats a nearer-looking small one beside it
    assert element(elemente=antwort(knopf(824, 430, 60, 20), gross))["art"] == "group"
    # too far away: no element
    assert element(elemente=antwort(knopf(812 + satz_blick.ELEMENT_TOLERANZ_PX + 1, 430, 60, 20))) is None


def test_unbekannte_art_wird_nicht_durchgereicht():
    assert element(elemente=antwort(knopf(780, 425, 96, 32, art="Angebot Firma A")))["art"] == "sonstiges"
    assert element(elemente=antwort(knopf(780, 425, 96, 32, art=None)))["art"] == "sonstiges"


@pytest.mark.parametrize("liste", [
    None, "x", {}, antwort(), antwort(knopf(780, 425, 96, 32), success=False),
    antwort(knopf(780, 425, 96, 32), hwnd=1),                 # the list is of another window
    antwort(knopf(780, 425, 0, 32)), antwort(knopf(780, 425, 96, -1)),
    antwort({"name": "x", "control_type": "ButtonControl"}), antwort("x", 7, None),
    antwort({"control_type": "ButtonControl", "bounds": {"left": "a", "top": 1, "width": 5, "height": 5}}),
])
def test_ohne_lesbares_element_bleibt_der_blick_wie_bisher(liste):
    assert blick_kontext(**quellen(Auge(), elemente=liste)) == {
        "programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}


def test_gesperrtes_fenster_gibt_kein_element():
    liste = antwort(knopf(780, 425, 96, 32), knopf(10, 10, 80, 20, art="EditControl", is_password=True))
    gesehen = []

    def sperre(programm, titel, elemente):
        gesehen.append((programm, titel, len(elemente)))
        return any(e.get("is_password") for e in elemente)

    assert element(elemente=liste, fenster_gesperrt=sperre) is None
    # the block list got the program, both titles and every control
    assert gesehen == [("editor", "Angebot Firma A - Editor Angebot Firma A - Editor", 2)]

    def kaputt(*_):
        raise RuntimeError("x")
    assert element(elemente=antwort(knopf(780, 425, 96, 32)), fenster_gesperrt=kaputt) is None


def test_kein_element_auf_der_app_selbst_und_bei_gesperrtem_programm():
    liste, aufrufe = antwort(knopf(780, 425, 96, 32)), []

    def lesen():
        aufrufe.append(1)
        return liste

    q = quellen(Auge(), programm="vibemind")
    assert "element" not in blick_kontext(**{**q, "elemente": lesen})
    q = quellen(Auge(), programm="tresor", gesperrt=("tresor",))
    assert "element" not in blick_kontext(**{**q, "elemente": lesen})
    q = quellen(Auge(zeit=JETZT - 9))
    assert blick_kontext(**{**q, "elemente": lesen}) is None
    assert aufrufe == []                                       # the Desktop service is not even asked


def test_kaputter_dienst_haelt_den_satz_nicht_auf():
    def kaputt():
        raise RuntimeError("x")
    q = quellen(Auge())
    assert blick_kontext(**{**q, "elemente": kaputt}) == {
        "programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}


def test_die_frist_fuer_die_elemente_gilt(monkeypatch):
    import threading
    import time as zeit
    fertig = threading.Event()

    def langsam():
        fertig.wait(5)
        return antwort(knopf(780, 425, 96, 32))

    monkeypatch.setattr(satz_blick, "_elemente_lesen", langsam)
    monkeypatch.setattr(satz_blick, "ELEMENT_FRIST_S", 0.05)
    start = zeit.monotonic()
    assert satz_blick._elemente() is None
    assert zeit.monotonic() - start < 1
    fertig.set()
    monkeypatch.setattr(satz_blick, "_elemente_lesen", lambda: {"success": True})
    assert satz_blick._elemente() == {"success": True}

    def wirft():
        raise OSError("x")
    monkeypatch.setattr(satz_blick, "_elemente_lesen", wirft)
    assert satz_blick._elemente() is None


@pytest.mark.parametrize("url, erlaubt", [
    ("", True), ("http://127.0.0.1:8007/", True), ("http://localhost:9000", True),
    ("http://rechner-a.example:8007", False), ("https://127.0.0.1:8007", False), ("unsinn", False),
])
def test_elemente_nur_vom_eigenen_rechner(monkeypatch, url, erlaubt):
    monkeypatch.setenv("DESKTOP_AUTOMATION_URL", url)
    assert (satz_blick._desktop_url() is not None) is erlaubt
    if not erlaubt:
        assert satz_blick._elemente_lesen() is None
