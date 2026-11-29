"""EyeTerm-IPC (E1/E2): Start nur eingeschaltet, eine Instanz, Blick nur als Zahl.

Ohne Kamera und ohne vibemind-os: EyeTermHeadless ist eine Attrappe.
"""

import asyncio
import os
import sys
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from ipc import eyeterm_handlers as eh  # noqa: E402

FELDER = {"x", "y", "gueltig", "monitor", "zeit"}


class Attrappe:
    instanzen = []

    def __init__(self, broadcast=None):
        self.broadcast = broadcast
        self.laeuft = False
        self.punkt = False
        self.kalibriert = 0
        Attrappe.instanzen.append(self)

    def start(self):
        self.laeuft = True
        return {"ok": True, "stream": "http://127.0.0.1:1/k/stream", "blick": "http://127.0.0.1:1/k/blick"}

    def stop(self):
        self.laeuft = False
        return {"ok": True}

    def status(self):
        return {"laeuft": self.laeuft, "kamera_offen": True, "gesicht": True, "kalibriert": False,
                "kalibrierung_aktiv": False, "anweisung": "", "punkt": self.punkt, "fehler": None,
                "stream": "http://127.0.0.1:1/k/stream", "blick": "http://127.0.0.1:1/k/blick"}

    def letzter_blick(self):
        return {"x": 10, "y": 20, "gueltig": True, "monitor": 0, "zeit": 1.5}

    def toggle_punkt(self, an=None):
        self.punkt = (not self.punkt) if an is None else an
        return {"ok": True, "punkt": self.punkt}

    def calibrate(self):
        self.kalibriert += 1
        return {"ok": True, "punkte": 9}


class Backend:
    def __init__(self):
        self.gesendet = []
        self._eyeterm_headless = None

    def send_message(self, m):
        self.gesendet.append(m)


def bauen(an=True):
    Attrappe.instanzen = []
    eh._setze_instanz(None)
    b = Backend()
    return b, eh.EyeTermHandlers(b, fabrik=Attrappe, eingeschaltet=lambda: an)


def lauf(coro):
    with mock.patch.object(eh, "debug_log", lambda m: None):
        return asyncio.run(coro)


def test_aus_startet_nichts():
    b, h = bauen(an=False)
    lauf(h.handle_eyeterm_start({}))
    assert b.gesendet[-1]["status"] == "disabled"
    assert Attrappe.instanzen == []
    assert eh.eyeterm_instanz() is None


def test_start_legt_genau_eine_instanz_ab():
    b, h = bauen()
    lauf(h.handle_eyeterm_start({}))
    assert b.gesendet[-1]["status"] == "started"
    assert b.gesendet[-1]["stream"].endswith("/stream")
    inst = eh.eyeterm_instanz()
    assert inst is Attrappe.instanzen[0]
    assert b._eyeterm_headless is inst  # Aufraeumen beim Beenden findet sie
    lauf(h.handle_eyeterm_start({}))
    assert b.gesendet[-1]["status"] == "already_running"
    assert len(Attrappe.instanzen) == 1
    lauf(h.handle_eyeterm_stop())
    assert eh.eyeterm_instanz() is None
    assert b._eyeterm_headless is None
    assert not inst.laeuft


def test_instanz_none_wenn_sie_nicht_mehr_laeuft():
    b, h = bauen()
    lauf(h.handle_eyeterm_start({}))
    Attrappe.instanzen[0].laeuft = False  # z. B. Kamera nicht geoeffnet
    assert eh.eyeterm_instanz() is None


def test_blick_genau_fuenf_felder():
    b, h = bauen()
    lauf(h.handle_eyeterm_blick())
    leer = b.gesendet[-1]
    assert leer["type"] == "eyeterm_blick" and set(leer) - {"type"} == FELDER
    assert leer["gueltig"] is False
    lauf(h.handle_eyeterm_start({}))
    lauf(h.handle_eyeterm_blick())
    m = b.gesendet[-1]
    assert set(m) - {"type"} == FELDER
    assert (m["x"], m["y"], m["gueltig"]) == (10, 20, True)


def test_punkt_kalibrieren_und_alter_cursor_name():
    b, h = bauen()
    lauf(h.handle_eyeterm_toggle_punkt({}))
    assert b.gesendet[-1] == {"type": "eyeterm_punkt_status", "success": False, "message": "EyeTerm laeuft nicht"}
    lauf(h.handle_eyeterm_start({}))
    lauf(h.handle_eyeterm_toggle_punkt({"an": True}))
    assert b.gesendet[-1]["punkt"] is True
    lauf(h.handle_eyeterm_toggle_cursor())
    assert b.gesendet[-1] == {"type": "eyeterm_punkt_status", "success": True, "punkt": False}
    lauf(h.handle_eyeterm_calibrate())
    assert b.gesendet[-1]["success"] is True
    assert Attrappe.instanzen[0].kalibriert == 1


def test_status_meldet_adresse_und_zustand():
    b, h = bauen()
    lauf(h.handle_eyeterm_status())
    assert b.gesendet[-1]["status"] == "not_running"
    lauf(h.handle_eyeterm_start({}))
    lauf(h.handle_eyeterm_status())
    s = b.gesendet[-1]
    assert s["status"] == "running" and s["stream"].endswith("/stream") and s["blick_url"].endswith("/blick")


def test_kein_autostart_im_backend():
    pfad = os.path.join(os.path.dirname(__file__), "..", "electron_backend.py")
    with open(pfad, encoding="utf-8") as f:
        text = f.read()
    assert "_autostart_eyeterm" not in text
    assert "eyeterm.headless" not in text
    assert '"eyeterm_blick"' in text


def test_tastenkuerzel_zeigt_nur_die_karte():
    pfad = os.path.join(os.path.dirname(__file__), "..", "..", "electron-app", "main.js")
    with open(pfad, encoding="utf-8") as f:
        text = f.read()
    start = text.index("globalShortcut.register('CommandOrControl+Shift+E'")
    block = text[start:text.index("});", start)]
    assert "eyetermManager.toggle()" in block
    assert "eyeterm_start" not in block  # keine Kamera ueber das Kuerzel


class MitAbbruch(Attrappe):
    def __init__(self, broadcast=None):
        super().__init__(broadcast)
        self.kalibrierung_laeuft = False

    def calibrate(self):
        self.kalibrierung_laeuft = True
        return super().calibrate()

    def kalibrierung_abbrechen(self):
        lief, self.kalibrierung_laeuft = self.kalibrierung_laeuft, False
        return {"ok": True, "abgebrochen": lief}


def test_abbruch_beendet_laufende_kalibrierung():
    Attrappe.instanzen = []
    eh._setze_instanz(None)
    b = Backend()
    h = eh.EyeTermHandlers(b, fabrik=MitAbbruch, eingeschaltet=lambda: True)
    lauf(h.handle_eyeterm_start({}))
    lauf(h.handle_eyeterm_calibrate())
    vorher = len(b.gesendet)
    lauf(h.handle_eyeterm_calibrate_cancel())
    neu = b.gesendet[vorher:]
    # EyeTerm meldet calibration_done selbst; hier nur das Ergebnis
    assert neu == [{"type": "eyeterm_calibrate_cancel_result", "success": True, "abgebrochen": True}]
    assert Attrappe.instanzen[0].kalibrierung_laeuft is False


def test_abbruch_ohne_kalibrierung_raeumt_alte_ansicht_weg():
    b, h = bauen()
    lauf(h.handle_eyeterm_calibrate_cancel())  # keine Instanz, z. B. nach Stopp
    assert b.gesendet == [{"type": "calibration_done", "abgebrochen": True},
                          {"type": "eyeterm_calibrate_cancel_result", "success": True,
                           "abgebrochen": False}]
    lauf(h.handle_eyeterm_start({}))  # Attrappe ohne kalibrierung_abbrechen: kein Absturz
    lauf(h.handle_eyeterm_calibrate_cancel())
    assert b.gesendet[-2]["type"] == "calibration_done"


def test_abbruch_im_backend_verdrahtet():
    pfad = os.path.join(os.path.dirname(__file__), "..", "electron_backend.py")
    with open(pfad, encoding="utf-8") as f:
        text = f.read()
    assert '"eyeterm_calibrate_cancel"' in text
    assert "handle_eyeterm_calibrate_cancel()" in text
