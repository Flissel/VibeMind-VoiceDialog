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
            element=None, fenster_gesperrt=lambda p, t, e: False):
    return dict(instanz=lambda: auge,
                fenster=lambda x, y: {"hwnd": 4711, "titel": titel, "programm": programm},
                gesperrt=lambda p: p in gesperrt, eigenes=lambda: eigenes, jetzt=lambda: JETZT,
                element=lambda x, y: element, fenster_gesperrt=fenster_gesperrt)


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

def knopf(left=780, top=425, width=96, height=32, art="ButtonControl", name="Angebot senden", **mehr):
    return {"name": name, "control_type": art, "automation_id": "btnSenden", "class_name": "Button",
            "is_password": False, "bounds": {"left": left, "top": top, "width": width, "height": height}, **mehr}


def gefunden(**q):
    return (blick_kontext(**quellen(Auge(), **q)) or {}).get("element")


OHNE_ELEMENT = {"programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}


def test_element_traegt_nur_art_und_rechteck():
    blick = blick_kontext(**quellen(Auge(), element=knopf()))
    assert blick == {**OHNE_ELEMENT,
                     "element": {"art": "button", "x": 780, "y": 425, "breite": 96, "hoehe": 32, "abstand": 0}}
    text = repr(blick)
    for wort in ("Angebot", "senden", "Firma", "btnSenden", "4711", "812", "440", "name", "titel", "class"):
        assert wort not in text, wort


def test_element_wird_am_blickpunkt_gelesen():
    punkte = []

    def lesen(x, y):
        punkte.append((x, y))
        return knopf(art="EditControl")

    q = quellen(Auge())
    assert blick_kontext(**{**q, "element": lesen})["element"]["art"] == "edit"
    assert punkte == [(812, 440)]                              # once, at the point of the gaze


def test_abstand_wird_genannt_und_zu_weit_zaehlt_nicht():
    assert gefunden(element=knopf(left=824))["abstand"] == 12  # 12 px beside the point
    assert gefunden(element=knopf(left=812 + satz_blick.ELEMENT_TOLERANZ_PX + 1)) is None
    assert gefunden(element=knopf(left=-1300, top=-200, width=2200, height=900)) == {
        "art": "button", "x": -1300, "y": -200, "breite": 2200, "hoehe": 900, "abstand": 0}


def test_unbekannte_art_wird_nicht_durchgereicht():
    assert gefunden(element=knopf(art="Angebot Firma A"))["art"] == "sonstiges"
    assert gefunden(element=knopf(art=None))["art"] == "sonstiges"
    assert gefunden(element=knopf(art="ListItemControl"))["art"] == "listitem"


@pytest.mark.parametrize("roh", [
    None, "x", 7, [], {}, knopf(width=0), knopf(height=-1),
    {"name": "x", "control_type": "ButtonControl"},
    {"control_type": "ButtonControl", "bounds": {"left": "a", "top": 1, "width": 5, "height": 5}},
    {"control_type": "ButtonControl", "bounds": [780, 425, 96, 32]},
])
def test_ohne_lesbares_element_bleibt_der_blick_wie_bisher(roh):
    assert blick_kontext(**quellen(Auge(), element=roh)) == OHNE_ELEMENT


def test_gesperrtes_fenster_oder_kennwortfeld_gibt_kein_element():
    gesehen = []

    def sperre(programm, titel, elemente):
        gesehen.append((programm, titel, [e.get("name") for e in elemente]))
        return any(e.get("is_password") for e in elemente)

    assert gefunden(element=knopf(art="EditControl", is_password=True), fenster_gesperrt=sperre) is None
    assert gefunden(element=knopf(), fenster_gesperrt=sperre)["art"] == "button"
    # the block list got program and title of the window and the one control
    assert gesehen[0] == ("editor", "Angebot Firma A - Editor", ["Angebot senden"])
    assert gefunden(element=knopf(), fenster_gesperrt=lambda p, t, e: True) is None

    def kaputt(*_):
        raise RuntimeError("x")
    assert gefunden(element=knopf(), fenster_gesperrt=kaputt) is None


def test_kein_element_auf_der_app_selbst_und_bei_gesperrtem_programm():
    aufrufe = []

    def lesen(x, y):
        aufrufe.append(1)
        return knopf()

    q = quellen(Auge(), programm="vibemind")
    assert "element" not in blick_kontext(**{**q, "element": lesen})
    q = quellen(Auge(), programm="tresor", gesperrt=("tresor",))
    assert "element" not in blick_kontext(**{**q, "element": lesen})
    q = quellen(Auge(), programm="Angebot Firma A")            # the window has no program name
    assert "element" not in blick_kontext(**{**q, "element": lesen})
    q = quellen(Auge(zeit=JETZT - 9))
    assert blick_kontext(**{**q, "element": lesen}) is None
    assert aufrufe == []                                       # Windows is not even asked


def test_kaputte_abfrage_haelt_den_satz_nicht_auf():
    def kaputt(x, y):
        raise RuntimeError("x")
    q = quellen(Auge())
    assert blick_kontext(**{**q, "element": kaputt}) == OHNE_ELEMENT


def test_die_frist_fuer_das_element_gilt(monkeypatch):
    import threading
    import time as zeit
    fertig = threading.Event()

    def langsam(x, y):
        fertig.wait(5)
        return knopf()

    monkeypatch.setattr(satz_blick, "_element_lesen", langsam)
    monkeypatch.setattr(satz_blick, "ELEMENT_FRIST_S", 0.05)
    start = zeit.monotonic()
    assert satz_blick._element(812, 440) is None
    assert zeit.monotonic() - start < 1
    fertig.set()
    monkeypatch.setattr(satz_blick, "_element_lesen", lambda x, y: {"control_type": "ButtonControl", "p": (x, y)})
    assert satz_blick._element(812, 440) == {"control_type": "ButtonControl", "p": (812, 440)}

    def wirft(x, y):
        raise OSError("x")
    monkeypatch.setattr(satz_blick, "_element_lesen", wirft)
    assert satz_blick._element(812, 440) is None


def test_ohne_die_sperrliste_des_desktop_space_gibt_es_kein_element(monkeypatch):
    import builtins
    echt = builtins.__import__

    def ohne_desktop(name, *a, **k):
        if name.startswith("spaces"):
            raise ImportError(name)
        return echt(name, *a, **k)

    monkeypatch.setattr(builtins, "__import__", ohne_desktop)
    assert satz_blick._fenster_gesperrt("editor", "x", []) is True
    assert satz_blick.element_unter(knopf(), 812, 440, {"hwnd": 4711, "titel": "x", "programm": "editor"}) is None
