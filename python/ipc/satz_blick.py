"""The gaze of the person as context of a sentence (EyeTerm, stages E3a and E3b).

Once per sentence: where the person looked when the sentence left. The Brain reads it as
``context.blick`` (vibemind-os core/satz_ereignis.py, parts ``Blick`` and ``BlickElement``):

    {"programm": "editor", "monitor": 1, "in_vibemind": False, "alter_ms": 240,
     "element": {"art": "button", "x": 900, "y": 410, "breite": 96, "hoehe": 32, "abstand": 0}}

Rules:
- only while EyeTerm runs and its point is valid and fresh; otherwise there is no ``blick`` at all;
- of the window under the point only the program goes on, never its title, never the point;
- of the control under the point only kind and rectangle go on, never its name. It is read at
  the point with the Windows accessibility interface, in any window. The sentence waits at most
  ELEMENT_FRIST_S for it;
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

ELEMENT_FRIST_S = 0.3                    # the sentence waits at most this long for the control
ELEMENT_TOLERANZ_PX = 24                 # point and rectangle further apart than this do not belong together
# The kinds of the Windows accessibility interface (UIA control types), lower case.
ELEMENT_ARTEN = frozenset((
    "appbar", "button", "calendar", "checkbox", "combobox", "custom", "datagrid", "dataitem",
    "document", "edit", "group", "header", "headeritem", "hyperlink", "image", "list", "listitem",
    "menu", "menubar", "menuitem", "pane", "progressbar", "radiobutton", "scrollbar",
    "semanticzoom", "separator", "slider", "spinner", "splitbutton", "statusbar", "tab", "tabitem",
    "table", "text", "thumb", "titlebar", "toolbar", "tooltip", "tree", "treeitem", "window",
))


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


# ── The control under the gaze (stage E3b) ────────────────────────────────

def _element_lesen(x: int, y: int) -> Optional[dict]:
    """The control at a point of the screen, read with the Windows accessibility interface (UIA).
    Name, id and class are read only for the block list and never leave this module."""
    import uiautomation as uia
    with uia.UIAutomationInitializerInThread():
        control = uia.ControlFromPoint(int(x), int(y))
        if control is None:
            return None
        rand = control.BoundingRectangle
        try:
            kennwort = control.GetPropertyValue(uia.PropertyId.IsPasswordProperty) is not False
        except Exception:  # noqa: BLE001 - not readable counts as a password field
            kennwort = True
        return {"control_type": control.ControlTypeName, "is_password": kennwort,
                "name": control.Name, "automation_id": control.AutomationId, "class_name": control.ClassName,
                "bounds": {"left": rand.left, "top": rand.top, "width": rand.width(), "height": rand.height()}}


def _element(x: int, y: int) -> Optional[dict]:
    """The control at the point, or None when Windows does not answer within ELEMENT_FRIST_S.
    The sentence never waits longer than that."""
    import threading
    ergebnis: list = []

    def lesen() -> None:
        try:
            ergebnis.append(_element_lesen(x, y))
        except Exception:  # noqa: BLE001 - interface missing, slow or unreadable: no element
            pass

    faden = threading.Thread(target=lesen, name="satz-blick-element", daemon=True)
    faden.start()
    faden.join(ELEMENT_FRIST_S)
    return ergebnis[0] if ergebnis else None


def _fenster_gesperrt(programm: Any, titel: Any, elemente: list) -> bool:
    try:
        from spaces.desktop import blick as desktop_blick
        return bool(desktop_blick.gesperrt(programm, titel, elemente))
    except Exception:  # noqa: BLE001 - when in doubt nothing of the window goes on
        return True


def _rechteck(element: Any) -> Optional[tuple]:
    rand = element.get("bounds") if isinstance(element, dict) else None
    if not isinstance(rand, dict):
        return None
    werte = [_zahl(rand.get(k)) for k in ("left", "top", "width", "height")]
    if any(w is None for w in werte) or werte[2] <= 0 or werte[3] <= 0:
        return None
    return tuple(int(w) for w in werte)


def _abstand(x: float, y: float, rechteck: tuple) -> float:
    links, oben, breite, hoehe = rechteck
    dx = max(links - x, 0, x - (links + breite))
    dy = max(oben - y, 0, y - (oben + hoehe))
    return (dx * dx + dy * dy) ** 0.5


def element_unter(roh: Any, x: float, y: float, fenster: Any,
                  gesperrt: Callable[[Any, Any, list], bool] = _fenster_gesperrt) -> Optional[dict]:
    """Kind and rectangle of the control that was read at the point, never its name. None when
    the window or the control is blocked, or when it has no visible rectangle.

    ``abstand`` says how far the point is from the rectangle (0 inside). More than
    ELEMENT_TOLERANZ_PX means point and rectangle do not fit (other scale): no element."""
    try:
        if not isinstance(roh, dict) or not isinstance(fenster, dict):
            return None
        # the block list sees program and title of the window and this one control
        if gesperrt(fenster.get("programm"), fenster.get("titel"), [roh]):
            return None
        rechteck = _rechteck(roh)
        if rechteck is None:
            return None
        abstand = _abstand(x, y, rechteck)
        if abstand > ELEMENT_TOLERANZ_PX:
            return None
        links, oben, breite, hoehe = rechteck
        art = str(roh.get("control_type") or "").removesuffix("Control").strip().lower()
        return {"art": art if art in ELEMENT_ARTEN else "sonstiges",
                "x": links, "y": oben, "breite": breite, "hoehe": hoehe, "abstand": int(round(abstand))}
    except Exception:  # noqa: BLE001
        return None


def blick_kontext(*, instanz: Callable[[], Any] = _eyeterm,
                  fenster: Callable[[int, int], Optional[dict]] = _fenster,
                  gesperrt: Callable[[str], bool] = _gesperrt,
                  eigenes: Callable[[], str] = _eigenes_programm,
                  jetzt: Callable[[], float] = time.time,
                  element: Callable[[int, int], Optional[dict]] = _element,
                  fenster_gesperrt: Callable[[Any, Any, list], bool] = _fenster_gesperrt) -> Optional[dict]:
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
                # the control under the gaze: not on the app itself, not in a blocked window
                if out.get("in_vibemind") is not True:
                    try:
                        gefunden = element_unter(element(int(x), int(y)), x, y, unter, fenster_gesperrt)
                    except Exception:  # noqa: BLE001
                        gefunden = None
                    if gefunden:
                        out["element"] = gefunden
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
