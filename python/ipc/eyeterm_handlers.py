"""EyeTerm IPC handlers (E1/E2): Blickpunkt, Kalibrierung, Referenzpunkt.

Gehoert zu ``spaces/desktop/eyeterm`` (vibemind-os, ``EyeTermHeadless``). Regeln:
- standardmaessig aus; ohne ``EYETERM_ENABLED=1`` lehnt ``eyeterm_start`` ab;
- kein Autostart: die Kamera oeffnet nur ueber den Knopf in der Karte;
- keine Sprachbefehle, kein Diktat, kein Klick, keine Mausbewegung;
- der Blickpunkt ist nur eine Zahl ``{x, y, gueltig, monitor, zeit}``.

Andere Teile der App holen die eine laufende Instanz ueber ``eyeterm_instanz()``.
"""

import logging
import threading
from typing import Any, Optional

logger = logging.getLogger(__name__)

_INSTANZ: Optional[Any] = None
_LOCK = threading.Lock()


def eyeterm_instanz() -> Optional[Any]:
    """Die eine laufende EyeTerm-Instanz der App, sonst ``None``.

    Fuer andere Teile der App (zum Beispiel den Satz-Kontext): ``letzter_blick()`` liefert
    ``{x, y, gueltig, monitor, zeit}``.
    """
    inst = _INSTANZ
    if inst is None:
        return None
    try:
        return inst if inst.status().get("laeuft") else None
    except Exception:  # noqa: BLE001
        return None


def _setze_instanz(inst: Optional[Any]) -> None:
    global _INSTANZ
    _INSTANZ = inst


def debug_log(msg):
    from electron_backend import debug_log as _debug_log
    _debug_log(msg)


class EyeTermHandlers:
    """Handles EyeTerm IPC messages."""

    def __init__(self, backend, *, fabrik=None, eingeschaltet=None):
        self.backend = backend
        self.send_message = backend.send_message
        self._fabrik = fabrik
        self._eingeschaltet = eingeschaltet

    def _module(self):
        if self._fabrik is not None and self._eingeschaltet is not None:
            return self._fabrik, self._eingeschaltet
        from spaces.desktop.eyeterm import EyeTermHeadless, eingeschaltet
        return (self._fabrik or EyeTermHeadless), (self._eingeschaltet or eingeschaltet)

    async def handle_eyeterm_start(self, message: Optional[dict] = None):
        with _LOCK:
            laufend = eyeterm_instanz()
            if laufend is not None:
                self.send_message({"type": "eyeterm_status", "status": "already_running",
                                   **_adressen(laufend.status())})
                return
            try:
                fabrik, eingeschaltet = self._module()
            except Exception as e:  # noqa: BLE001
                debug_log(f"eyeTerm import failed: {type(e).__name__}")
                self.send_message({"type": "eyeterm_status", "status": "error",
                                   "message": "EyeTerm nicht verfuegbar"})
                return
            if not eingeschaltet():
                self.send_message({"type": "eyeterm_status", "status": "disabled",
                                   "message": "EyeTerm ist aus (EYETERM_ENABLED nicht gesetzt)"})
                return
            inst = fabrik(broadcast=self.send_message)
            antwort = inst.start()
            if not antwort.get("ok"):
                self.send_message({"type": "eyeterm_status", "status": "error",
                                   "message": antwort.get("grund", "Start abgelehnt")})
                return
            _setze_instanz(inst)
            self.backend._eyeterm_headless = inst  # fuer das Aufraeumen beim Beenden
        self.send_message({"type": "eyeterm_status", "status": "started", **_adressen(antwort)})
        debug_log("eyeTerm started")

    async def handle_eyeterm_stop(self):
        inst = _INSTANZ
        _setze_instanz(None)
        self.backend._eyeterm_headless = None
        if inst is None:
            self.send_message({"type": "eyeterm_status", "status": "not_running"})
            return
        try:
            inst.stop()
        except Exception as e:  # noqa: BLE001
            debug_log(f"eyeTerm stop error: {type(e).__name__}")
        self.send_message({"type": "eyeterm_status", "status": "stopped"})

    async def handle_eyeterm_status(self):
        inst = _INSTANZ
        if inst is None:
            self.send_message({"type": "eyeterm_status", "status": "not_running"})
            return
        s = inst.status()
        self.send_message({
            "type": "eyeterm_status",
            "status": "running" if s.get("laeuft") else ("error" if s.get("fehler") else "stopped"),
            "message": s.get("fehler"),
            "kamera_offen": s.get("kamera_offen"),
            "gesicht": s.get("gesicht"),
            "kalibriert": s.get("kalibriert"),
            "kalibrierung_aktiv": s.get("kalibrierung_aktiv"),
            "anweisung": s.get("anweisung"),
            "hinweis": s.get("hinweis"),
            "punkt": s.get("punkt"),
            **_adressen(s),
        })

    async def handle_eyeterm_toggle_punkt(self, message: Optional[dict] = None):
        """Referenzpunkt ein/aus (klickt nicht, faengt keine Klicks ab)."""
        inst = eyeterm_instanz()
        if inst is None:
            self.send_message({"type": "eyeterm_punkt_status", "success": False,
                               "message": "EyeTerm laeuft nicht"})
            return
        an = (message or {}).get("an")
        antwort = inst.toggle_punkt(None if an is None else bool(an))
        self.send_message({"type": "eyeterm_punkt_status", "success": True, "punkt": antwort["punkt"]})

    async def handle_eyeterm_toggle_cursor(self):
        """Alter Name: schaltet jetzt den Referenzpunkt (keine Mausbewegung mehr)."""
        await self.handle_eyeterm_toggle_punkt()

    async def handle_eyeterm_calibrate(self):
        inst = eyeterm_instanz()
        if inst is None:
            self.send_message({"type": "eyeterm_calibrate_result", "success": False,
                               "message": "EyeTerm laeuft nicht"})
            return
        antwort = inst.calibrate()
        self.send_message({"type": "eyeterm_calibrate_result", "success": bool(antwort.get("ok")),
                           "message": "Kalibrierung gestartet" if antwort.get("ok")
                           else antwort.get("grund", "EyeTerm nicht bereit")})

    async def handle_eyeterm_calibrate_cancel(self):
        """Beendet eine laufende Kalibrierung (Escape, Karte zu, Knopf "Abbrechen").

        Die Ansicht in der App nimmt ``calibration_done`` weg. Das schickt EyeTerm selbst, wenn
        eine Kalibrierung lief; sonst schicken wir es hier, damit keine alte Ansicht stehen bleibt.
        """
        inst = _INSTANZ
        lief = False
        abbrechen = getattr(inst, "kalibrierung_abbrechen", None) if inst is not None else None
        if callable(abbrechen):
            try:
                lief = bool(abbrechen().get("abgebrochen"))
            except Exception as e:  # noqa: BLE001
                debug_log(f"eyeTerm calibrate cancel error: {type(e).__name__}")
        if not lief:
            self.send_message({"type": "calibration_done", "abgebrochen": True})
        self.send_message({"type": "eyeterm_calibrate_cancel_result", "success": True,
                           "abgebrochen": lief})

    async def handle_eyeterm_blick(self):
        """Der letzte Blickpunkt als Zahl: genau ``{x, y, gueltig, monitor, zeit}``."""
        inst = eyeterm_instanz()
        blick = inst.letzter_blick() if inst is not None else {
            "x": None, "y": None, "gueltig": False, "monitor": None, "zeit": None}
        self.send_message({"type": "eyeterm_blick", **blick})


def _adressen(quelle: dict) -> dict:
    """Bild- und Blick-Adresse (mit Zufalls-Schluessel) fuer die Karte."""
    return {"stream": quelle.get("stream"), "blick_url": quelle.get("blick")}
