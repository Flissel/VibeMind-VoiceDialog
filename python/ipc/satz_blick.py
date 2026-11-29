"""The gaze of the person as context of a sentence (EyeTerm, stage E3a).

Once per sentence: where the person looked when the sentence left. The Brain reads it as
``context.blick`` (vibemind-os core/satz_ereignis.py, part ``Blick``):

    {"programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240}

Rules:
- only while EyeTerm runs and its point is valid and fresh; otherwise there is no ``blick`` at all;
- of the window under the point only the program goes on, never its title, never the point;
- a program of the block list of the Desktop space (password managers and the like) is not named;
- a ``blick`` the page put into the context is dropped: only this module measures one;
- nothing is stored here, there is no history. Never raises.
"""

import os
import re
import time
from typing import Any, Callable, Optional

MAX_ALTER_MS = 5000                      # as MAX_BLICK_ALTER_MS of the Brain
_PROGRAMM = re.compile(r"^[a-z0-9][a-z0-9_.\-]{0,79}$")


def _eyeterm():
    from ipc.eyeterm_handlers import eyeterm_instanz
    return eyeterm_instanz()


def _fenster(x: int, y: int) -> Optional[dict]:
    from spaces.desktop import blick as desktop_blick
    return desktop_blick.fenster_unter_punkt(x, y)


def _gesperrt(programm: str) -> bool:
    try:
        from spaces.desktop import blick as desktop_blick
        return bool(desktop_blick.programm_gesperrt(programm))
    except Exception:  # noqa: BLE001 - when in doubt the program is not named
        return True


def _eigenes_programm() -> str:
    """The program of the app itself: this process is a child of its main process."""
    try:
        from spaces.desktop import blick as desktop_blick
        return desktop_blick.programm_aus_pid(os.getppid()) or ""
    except Exception:  # noqa: BLE001
        return ""


def _zahl(wert: Any) -> Optional[float]:
    return float(wert) if isinstance(wert, (int, float)) and not isinstance(wert, bool) else None


def blick_kontext(*, instanz: Callable[[], Any] = _eyeterm,
                  fenster: Callable[[int, int], Optional[dict]] = _fenster,
                  gesperrt: Callable[[str], bool] = _gesperrt,
                  eigenes: Callable[[], str] = _eigenes_programm,
                  jetzt: Callable[[], float] = time.time) -> Optional[dict]:
    """The gaze for one sentence, or None (EyeTerm off, point not valid, too old, not readable)."""
    try:
        inst = instanz()
        if inst is None:
            return None
        b = inst.letzter_blick()
        if not isinstance(b, dict) or b.get("gueltig") is not True:
            return None
        x, y, zeit = _zahl(b.get("x")), _zahl(b.get("y")), _zahl(b.get("zeit"))
        if x is None or y is None or zeit is None:
            return None
        alter_ms = int(round((jetzt() - zeit) * 1000))
        if alter_ms < 0 or alter_ms > MAX_ALTER_MS:
            return None
        out: dict = {"alter_ms": alter_ms}
        monitor = b.get("monitor")
        if isinstance(monitor, int) and not isinstance(monitor, bool) and monitor >= 0:
            out["monitor"] = monitor
        try:
            unter = fenster(int(x), int(y))
        except Exception:  # noqa: BLE001
            unter = None
        programm = unter.get("programm") if isinstance(unter, dict) else None
        programm = programm.strip().lower() if isinstance(programm, str) else ""
        if programm and _PROGRAMM.match(programm):
            selbst = (eigenes() or "").strip().lower()
            if selbst:
                out["in_vibemind"] = programm == selbst
            if not gesperrt(programm):
                out["programm"] = programm
        return out
    except Exception:  # noqa: BLE001 - the sentence always goes on
        return None


def mit_blick(ui_context: Any, **quellen: Any) -> Any:
    """The context of a sentence with the measured gaze. A context that is none stays none: for
    the Brain a context is a signal of its own. A ``blick`` from elsewhere is always dropped."""
    if not isinstance(ui_context, dict) or not ui_context:
        return ui_context
    context = {k: v for k, v in ui_context.items() if k != "blick"}
    if not context:
        return None
    blick = blick_kontext(**quellen)
    if blick:
        context["blick"] = blick
    return context
