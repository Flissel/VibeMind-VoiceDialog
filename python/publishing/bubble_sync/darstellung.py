"""Markdown-Darstellung der Ideen-Bubbles fuer den Rowboat-Abgleich (noch NICHT verdrahtet).

Reine Funktionen, kein Netz, kein Dateisystem, keine Datenbank. Das Modul legt fest, wie eine
Bubble, ihre Karten, deren Formate, Verbindungen und White Paper als Markdown unter
``knowledge/`` aussehen, und liest die Formate mit fester Grammatik verlustfrei zurueck.

Grundsaetze:

- **Die Kennung steckt im Namen.** Ordner ``VibeMind - {Titel} ~{kurz}``, Karte
  ``{Titel} ~{kurz}.md``; ``kurz`` sind die ersten 8 Zeichen der Kennung ohne Bindestriche.
  Gleiche Titel ergeben so verschiedene Namen, und eine Umbenennung des Titels laesst sich
  ueber ``kennung_aus_name`` wieder der Zeile zuordnen.
- **Frontmatter ist flach** (Rowboat kennt nur Schluessel -> Text oder Liste von Texten). Texte
  werden vorsichtig gequotet; ``frontmatter_lesen`` liest es zurueck.
- **Grenzlinie wie im Bestand** (``render_md.USER_FENCE``): oben der verwaltete Teil, darunter
  frei fuer Nutzertext, der beim erneuten Schreiben erhalten bleibt (``zusammenfuehren``).
  ``stand`` ist der Hash nur des verwalteten Teils.
- **Formate.** ``format_zu_md`` schreibt jedes Format lesbar. ``md_zu_format`` liest die Formate
  mit fester Grammatik zurueck (note, table, action_list, pros_cons, swot, technical_specs,
  user_story, hierarchy); kanban, mindmap und flowchart gehen nur hin (den Rueckweg macht
  spaeter ein Modell). ``verlustfrei`` sagt fuer einen konkreten Inhalt, ob hin und zurueck
  genau dasselbe ergibt - Felder, die die Grammatik nicht kennt, machen eine Karte "nur hin".

Aufbau eines Formatteils (Beispiel SWOT)::

    **Format:** SWOT-Analyse
    **Titel:** Lesenacht
    <!-- weitere-felder: {"metadata": {...}} -->

    ### Stärken
    - Viele Helfer
      - Wirkung: hoch

Der Kopf (Zeilen ``**Etikett:** Wert``) endet an der ersten Leerzeile. Felder ohne eigene
Grammatik auf oberster Ebene (z. B. ``metadata`` der Formatier-Agenten) stehen unsichtbar als
JSON im Kommentar ``weitere-felder``. Einzeilige Werte sind maskiert: ``\\`` vor Sonderzeichen
(``\\|``, ``\\#`` am Zeilenanfang ...), ``<br>`` fuer Zeilenumbrueche, ``\\u{xxxx}`` fuer
Steuerzeichen und Leerzeichen am Rand.
"""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from typing import Any, Callable

from .render_md import USER_FENCE, user_content_below_fence

# ── Formate ──────────────────────────────────────────────────────────────────

ETIKETTEN: dict[str, str] = {
    "note": "Notiz", "table": "Tabelle", "action_list": "Aufgabenliste",
    "pros_cons": "Pro und Contra", "hierarchy": "Gliederung", "technical_specs": "Anforderungen",
    "kanban": "Kanban", "mindmap": "Mindmap", "swot": "SWOT-Analyse",
    "user_story": "Nutzergeschichten", "flowchart": "Ablauf",
}
# Alte Namen derselben Formate (format_schemas.FORMAT_SCHEMAS); der Typ bleibt beim Rueckweg erhalten.
ALIASE: dict[str, str] = {
    "pros_cons_table": "pros_cons", "specs": "technical_specs", "simple_table": "table",
    "mind_map": "mindmap", "user_stories": "user_story",
}
VERLUSTFREI = frozenset({"note", "table", "action_list", "pros_cons", "swot",
                         "technical_specs", "user_story", "hierarchy"})
NUR_HIN = frozenset({"kanban", "mindmap", "flowchart"})
DOKUMENT_ARTEN = frozenset({"white_paper", "zusammenfassung"})

FALLBACK_MAX = 3000          # so lang darf ein lesbarer Ersatz (unbekanntes Format) hoechstens werden
KURZ_LAENGE = 8              # Zeichen der Kennung im Namen
TITEL_MAX_BYTES = 80         # Titelanteil im Namen (UTF-8), damit Pfade unter Windows kurz bleiben

# Kanten-Art -> Frontmatter-Schluessel (ausgehende Kanten from_node_id -> to_node_id).
# expanded_from zeigt von der Ausgangskarte zur Weiterentwicklung, die Ziele der ausgehenden
# Kante sind also Weiterentwicklungen dieser Karte - daher "weiterentwicklungen" (frueher
# "erweitert_aus", das die Richtung verdrehte).
KANTEN_SCHLUESSEL: dict[str, str] = {
    "related": "verwandt", "parent_child": "unterpunkte", "expanded_from": "weiterentwicklungen",
}
# Ueberschrift im Abschnitt "## Verbindungen". expanded_from fuehrt von der Ausgangskarte zur
# Weiterentwicklung (spaces/ideas/mcp_server.py), die Ziele der ausgehenden Kante sind also
# Weiterentwicklungen dieser Karte.
KANTEN_UEBERSCHRIFT: dict[str, str] = {
    "related": "Verwandt", "parent_child": "Unterpunkte", "expanded_from": "Weiterentwicklungen",
}


def basis_format(typ: Any) -> str | None:
    """Grundname eines Formats (Aliase aufgeloest); ``None`` fuer Nicht-Text."""
    if not isinstance(typ, str):
        return None
    return ALIASE.get(typ, typ)


# ── Maskierung einzeiliger Werte ─────────────────────────────────────────────

_ANFANG_SONDER = set("#-+*>[`=~!<")
_STEUER_EXTRA = set("  ﻿\x85")


def _zeile(text: str, extra: str = "") -> str:
    """Einen Text als eine Markdown-Zeile schreiben, verlustfrei umkehrbar mit ``_lesen``.

    ``\\`` und ``|`` (und ``extra``) bekommen einen Rueckstrich, Zeilenumbrueche werden ``<br>``,
    ein woertliches ``<br>`` wird ``\\<br>``. Steuerzeichen sowie Leerzeichen am Anfang und Ende
    werden ``\\u{xxxx}`` - so darf der Leser die Zeile trimmen. Ein Zeichen, das Markdown am
    Zeilenanfang als Struktur liest (``#``, ``-``, ``1.`` ...), bekommt einen Rueckstrich."""
    n = len(text)
    vorne = n - len(text.lstrip(" "))
    hinten = n - len(text.rstrip(" "))
    out: list[str] = []
    for i, ch in enumerate(text):
        o = ord(ch)
        if ch == "\\" or ch == "|" or ch in extra:
            out.append("\\" + ch)
        elif ch == "\n":
            out.append("<br>")
        elif ch == "<" and text.startswith("br>", i + 1):
            out.append("\\<")
        elif ch == " " and (i < vorne or i >= n - hinten):
            out.append("\\u{0020}")
        elif o < 0x20 or o == 0x7F or 0x80 <= o <= 0x9F or ch in _STEUER_EXTRA or 0xD800 <= o <= 0xDFFF:
            out.append("\\u{%04x}" % o)
        else:
            out.append(ch)
    s = "".join(out)
    if s and s[0] in _ANFANG_SONDER:
        s = "\\" + s
    else:
        m = re.match(r"\d+[.)]", s)
        if m:
            s = s[:m.end() - 1] + "\\" + s[m.end() - 1:]
    return s


def _lesen(s: str) -> str:
    """Umkehrung von ``_zeile``."""
    out: list[str] = []
    i, n = 0, len(s)
    while i < n:
        ch = s[i]
        if ch == "\\" and i + 1 < n:
            if s.startswith("u{", i + 1):
                j = s.find("}", i + 3)
                hexa = s[i + 3:j] if j > 0 else ""
                if re.fullmatch(r"[0-9a-fA-F]{1,6}", hexa) and int(hexa, 16) <= 0x10FFFF:
                    out.append(chr(int(hexa, 16)))
                    i = j + 1
                    continue
            out.append(s[i + 1])
            i += 2
            continue
        if s.startswith("<br>", i):
            out.append("\n")
            i += 4
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _teilen(s: str, trenner: str) -> list[str]:
    """An ``trenner`` teilen, aber nicht an maskierten Stellen (``\\x`` bleibt zusammen)."""
    teile: list[str] = []
    akt: list[str] = []
    i, n = 0, len(s)
    while i < n:
        if s[i] == "\\" and i + 1 < n:
            akt.append(s[i:i + 2])
            i += 2
            continue
        if s.startswith(trenner, i):
            teile.append("".join(akt))
            akt = []
            i += len(trenner)
            continue
        akt.append(s[i])
        i += 1
    teile.append("".join(akt))
    return teile


def _text(wert: Any) -> str:
    """Anzeige-Text eines Werts; Nicht-Texte als kompaktes JSON (der Rueckweg erkennt das)."""
    if isinstance(wert, str):
        return wert
    try:
        return json.dumps(wert, ensure_ascii=False, sort_keys=True)
    except (TypeError, ValueError):
        return str(wert)


def _liste(wert: Any) -> list:
    return wert if isinstance(wert, list) else []


def _abbildung(wert: Any) -> dict:
    return wert if isinstance(wert, dict) else {}


def _kanonisch(wert: Any) -> str:
    return json.dumps(wert, ensure_ascii=False, sort_keys=True)


# ── Bausteine der Grammatik ──────────────────────────────────────────────────

_FEHLER = object()
_OHNE_ANGABE = "ohne Angabe"     # Status-Zeile einer Aufgabe ohne gespeicherten Status
_OHNE_SCHLUESSEL = "\0ohne"


def _enum(abbildung: dict[str, str]) -> tuple[str, dict[str, str]]:
    return ("enum", abbildung)


_WIRKUNG = _enum({"low": "gering", "medium": "mittel", "high": "hoch"})
_PRIO_SPEC = _enum({"must_have": "muss", "should_have": "sollte", "nice_to_have": "kann"})
_AUFWAND = _enum({"low": "gering", "medium": "mittel", "high": "hoch", "unknown": "unklar"})
_PRIO_STORY = _enum({"must_have": "muss", "should_have": "sollte", "could_have": "könnte",
                     "wont_have": "nicht jetzt"})
_PRIO_AUFGABE = _enum({"low": "niedrig", "medium": "mittel", "high": "hoch", "critical": "kritisch"})
_BEZIEHUNG = _enum({"parent_child": "Ober- und Unterpunkt", "related": "verwandt",
                    "depends_on": "hängt ab von", "conflicts_with": "widerspricht"})
_STATUS = _enum({"pending": "offen", "in_progress": "in Arbeit", "blocked": "blockiert",
                 "completed": "erledigt"})

# Ein Attribut: (Etikett, Schluessel, Art) mit Art "text" | "zahl" | "liste" | ("enum", {...}).
Attr = tuple[str, str, Any]


def _attr_zeilen(etikett: str, wert: Any, art: Any, einzug: str) -> list[str]:
    if art == "liste" and isinstance(wert, list):
        return [f"{einzug}- {etikett}:"] + [f"{einzug}  - {_zeile(_text(x))}" for x in wert]
    if art == "zahl" and isinstance(wert, int) and not isinstance(wert, bool):
        roh = str(wert)
    elif isinstance(art, tuple) and isinstance(wert, str) and wert in art[1]:
        roh = _zeile(art[1][wert])
    else:
        roh = _zeile(_text(wert))
    return [f"{einzug}- {etikett}: {roh}" if roh else f"{einzug}- {etikett}:"]


def _wert_lesen(roh: str, art: Any) -> Any:
    if art == "zahl":
        return int(roh) if re.fullmatch(r"-?\d+", roh) else _FEHLER
    wert = _lesen(roh)
    if isinstance(art, tuple):
        zurueck = {v: k for k, v in art[1].items()}
        return zurueck.get(wert, wert)
    return wert


def _unbekannte_zeilen(eintrag: dict, bekannt: set[str], einzug: str) -> list[str]:
    """Felder ohne Grammatik sichtbar machen. Der Rueckweg scheitert an ihnen bewusst."""
    return [f"{einzug}- {_zeile(str(k))}: {_zeile(_text(v))}"
            for k, v in eintrag.items() if k not in bekannt]


def _einzug(zeile: str) -> int:
    return len(zeile.expandtabs(4)) - len(zeile.expandtabs(4).lstrip(" "))


_PUNKT = re.compile(r"[-*+](?: (.*))?\Z")
_ATTR = re.compile(r"([^:]+):(?: (.*))?\Z")


def _attrs_lesen(zeilen: list[str], attrs: list[Attr], ziel: dict | None,
                 neuer_eintrag: Callable[[str], dict | None] | None) -> list[dict] | dict | None:
    """Gemeinsamer Leser fuer Listen-Abschnitte (``neuer_eintrag`` gesetzt: Einzug 0 = Eintrag,
    tiefer = Attribut) und Objekt-Abschnitte (Einzug 0 = Attribut von ``ziel``)."""
    nach_etikett = {e: (k, a) for e, k, a in attrs}
    eintraege: list[dict] = []
    akt: dict | None = ziel
    offen: tuple[str, int] | None = None          # (Schluessel, Einzug) einer offenen Teilliste
    for roh in zeilen:
        if not roh.strip():
            continue
        tiefe = _einzug(roh)
        m = _PUNKT.match(roh.strip())
        if not m:
            return None
        inhalt = m.group(1) or ""
        if neuer_eintrag is not None and tiefe == 0:
            akt = neuer_eintrag(inhalt)
            if akt is None:
                return None
            eintraege.append(akt)
            offen = None
            continue
        if akt is None:
            return None
        if offen is not None and tiefe > offen[1]:
            akt[offen[0]].append(_lesen(inhalt.strip()))
            continue
        am = _ATTR.match(inhalt)
        if not am or am.group(1) not in nach_etikett:
            return None
        schluessel, art = nach_etikett[am.group(1)]
        if schluessel in akt:
            return None
        wert_roh = (am.group(2) or "").strip()
        if art == "liste":
            if wert_roh:
                return None
            akt[schluessel] = []
            offen = (schluessel, tiefe)
            continue
        offen = None
        wert = _wert_lesen(wert_roh, art)
        if wert is _FEHLER:
            return None
        akt[schluessel] = wert
    return eintraege if neuer_eintrag is not None else akt


class _Liste:
    """Abschnitt ``### Ueberschrift`` mit einer Liste von Eintraegen."""

    def __init__(self, ueberschrift: str, schluessel: str, haupt: str, attrs: list[Attr], *,
                 haupt_schreiben: Callable[[Any], str] | None = None,
                 haupt_lesen: Callable[[str], dict | None] | None = None,
                 haupt_felder: set[str] | None = None,
                 vorher: Callable[[dict], list[str]] | None = None,
                 nachher: Callable[[dict], dict | None] | None = None):
        self.ueberschrift, self.schluessel, self.haupt, self.attrs = ueberschrift, schluessel, haupt, attrs
        self.haupt_schreiben = haupt_schreiben or (lambda e: _zeile(_text(e.get(haupt, ""))))
        self.haupt_lesen = haupt_lesen or (lambda t: {haupt: _lesen(t.strip())})
        self.haupt_felder = haupt_felder or {haupt}
        self.vorher = vorher            # zusaetzliche Attributzeilen (Aufgaben-Status)
        self.nachher = nachher          # Nacharbeit je gelesenem Eintrag

    def schreiben(self, wert: Any) -> str:
        zeilen = [f"### {self.ueberschrift}"]
        for eintrag in _liste(wert):
            if not isinstance(eintrag, dict):
                zeilen.append(f"- {_zeile(_text(eintrag))}")
                continue
            zeilen.append(f"- {self.haupt_schreiben(eintrag)}")
            if self.vorher:
                zeilen.extend(self.vorher(eintrag))
            bekannt = set(self.haupt_felder)
            for etikett, schluessel, art in self.attrs:
                bekannt.add(schluessel)
                if schluessel in eintrag and schluessel not in self.haupt_felder:
                    zeilen.extend(_attr_zeilen(etikett, eintrag[schluessel], art, "  "))
            zeilen.extend(_unbekannte_zeilen(eintrag, bekannt, "  "))
        return "\n".join(zeilen)

    def lesen(self, zeilen: list[str]) -> list[dict] | None:
        eintraege = _attrs_lesen(zeilen, self.attrs, None, self.haupt_lesen)
        if eintraege is None or not self.nachher:
            return eintraege
        fertig = [self.nachher(e) for e in eintraege]
        return None if any(e is None for e in fertig) else fertig


class _Objekt:
    """Abschnitt ``### Ueberschrift`` mit benannten Werten eines Unterobjekts (z. B. Fazit)."""

    def __init__(self, ueberschrift: str, schluessel: str, attrs: list[Attr]):
        self.ueberschrift, self.schluessel, self.attrs = ueberschrift, schluessel, attrs

    def schreiben(self, wert: Any) -> str:
        zeilen = [f"### {self.ueberschrift}"]
        if not isinstance(wert, dict):
            zeilen.append(f"- {_zeile(_text(wert))}")
            return "\n".join(zeilen)
        for etikett, schluessel, art in self.attrs:
            if schluessel in wert:
                zeilen.extend(_attr_zeilen(etikett, wert[schluessel], art, ""))
        zeilen.extend(_unbekannte_zeilen(wert, {k for _, k, _ in self.attrs}, ""))
        return "\n".join(zeilen)

    def lesen(self, zeilen: list[str]) -> dict | None:
        return _attrs_lesen(zeilen, self.attrs, {}, None)


# ── Kopf ─────────────────────────────────────────────────────────────────────

_KOPF: dict[str, list[tuple[str, str, str]]] = {
    "note": [("Titel", "title", "text"), ("Schlagworte", "tags", "komma")],
    "table": [("Titel", "title", "text")],
    "action_list": [("Titel", "title", "text"), ("Beschreibung", "description", "text")],
    "pros_cons": [("Titel", "title", "text"), ("Thema", "topic", "text")],
    "swot": [("Titel", "title", "text"), ("Gegenstand", "subject", "text")],
    "technical_specs": [("Titel", "title", "text"), ("Komponente", "component", "text")],
    "user_story": [("Titel", "title", "text"), ("Epic", "epic", "text")],
    "hierarchy": [("Titel", "title", "text"), ("Wurzel", "root_concept", "text")],
    "kanban": [("Titel", "title", "text")],
    "mindmap": [("Titel", "title", "text")],
    "flowchart": [("Titel", "title", "text"), ("Beschreibung", "description", "text")],
}
_KOPF_ZEILE = re.compile(r"\*\*([^*]+):\*\*(?: (.*))?\Z")
_WEITERE = re.compile(r"<!-- weitere-felder: (.*) -->\Z")


def _weitere_json(felder: dict) -> str | None:
    """Felder ohne Grammatik als einzeiliges JSON fuer einen HTML-Kommentar (``--`` maskiert)."""
    try:
        roh = json.dumps(felder, ensure_ascii=False, sort_keys=True)
    except (TypeError, ValueError):
        return None
    while "--" in roh:                      # "--" steht in JSON nur innerhalb von Texten
        roh = roh.replace("--", "-\\u002d")
    return roh if len(roh) <= FALLBACK_MAX else None


def _kopf_schreiben(cj: dict, basis: str, bekannt: set[str] | None) -> str:
    zeilen = [f"**Format:** {_zeile(ETIKETTEN.get(basis, basis))}"]
    for etikett, schluessel, art in _KOPF.get(basis, []):
        if schluessel not in cj:
            continue
        wert = cj[schluessel]
        if art == "komma" and isinstance(wert, list):
            roh = ", ".join(_zeile(_text(x), ",") for x in wert)
        else:
            roh = _zeile(_text(wert))
        zeilen.append(f"**{etikett}:** {roh}" if roh else f"**{etikett}:**")
    if bekannt is not None:
        weitere = {k: v for k, v in cj.items() if k not in bekannt}
        roh = _weitere_json(weitere) if weitere else None
        if roh is not None:
            zeilen.append(f"<!-- weitere-felder: {roh} -->")
    return "\n".join(zeilen)


def _kopf_lesen(teil: str, basis: str) -> tuple[dict, str | None] | None:
    """Kopf lesen -> (Werte, Rest nach der Leerzeile oder None, wenn keine folgt)."""
    i = teil.find("\n\n")
    kopf, rest = (teil[:i], teil[i + 2:]) if i >= 0 else (teil.rstrip("\n"), None)
    nach_etikett = {e: (k, a) for e, k, a in _KOPF.get(basis, [])}
    werte: dict = {}
    weitere: dict = {}
    for roh in kopf.split("\n"):
        zeile = roh.strip()
        if not zeile:
            continue
        m = _WEITERE.match(zeile)
        if m:
            try:
                gelesen = json.loads(m.group(1))
            except ValueError:
                return None
            if not isinstance(gelesen, dict) or weitere:
                return None
            weitere = gelesen
            continue
        m = _KOPF_ZEILE.match(zeile)
        if not m:
            return None
        etikett, wert_roh = m.group(1), (m.group(2) or "").strip()
        if etikett == "Format":
            continue
        if etikett not in nach_etikett:
            return None
        schluessel, art = nach_etikett[etikett]
        if schluessel in werte:
            return None
        if art == "komma":
            werte[schluessel] = [_lesen(t.strip()) for t in _teilen(wert_roh, ",")] if wert_roh else []
        else:
            werte[schluessel] = _lesen(wert_roh)
    if set(weitere) & (set(werte) | {"type"} | _BEKANNT.get(basis, set())):
        return None
    werte.update(weitere)
    return werte, rest


def _abschnitte(text: str | None) -> list[tuple[str, list[str]]] | None:
    """``### ``-Abschnitte in Reihenfolge; Text vor dem ersten Abschnitt ist ein Fehler."""
    erg: list[tuple[str, list[str]]] = []
    vorab: list[str] = []
    for zeile in (text or "").split("\n"):
        if zeile.startswith("### "):
            erg.append((zeile[4:].strip(), []))
            continue
        (erg[-1][1] if erg else vorab).append(zeile)
    if any(z.strip() for z in vorab):
        return None
    return erg


# ── Formate mit fester Grammatik ─────────────────────────────────────────────

def _story_schreiben(e: dict) -> str:
    teile = []
    if "role" in e:
        teile.append(f"Als **{_zeile(_text(e['role']), '*')}**")
    if "want" in e:
        teile.append(f"möchte ich **{_zeile(_text(e['want']), '*')}**")
    satz = " ".join(teile)
    if "benefit" in e:
        satz = (satz + ", " if satz else "") + f"damit **{_zeile(_text(e['benefit']), '*')}**"
    return satz or "(ohne Angaben)"


_W = r"((?:\\.|[^\\*])*)"
_STORY = re.compile(rf"(?:Als \*\*{_W}\*\*)?(?:(?:(?<=\*\*) |^)möchte ich \*\*{_W}\*\*)?"
                    rf"(?:(?:(?<=\*\*), |^)damit \*\*{_W}\*\*)?\Z")


def _story_lesen(text: str) -> dict | None:
    m = _STORY.match(text.strip())
    if not m or all(g is None for g in m.groups()):
        return None
    return {k: _lesen(g) for k, g in zip(("role", "want", "benefit"), m.groups()) if g is not None}


def _aufgabe_schreiben(e: dict) -> str:
    haken = "[x]" if e.get("status") == "completed" else "[ ]"
    return f"{haken} {_zeile(_text(e.get('task', '')))}"


def _aufgabe_lesen(text: str) -> dict | None:
    m = re.match(r"\[([ xX])\](?: (.*))?\Z", text.strip())
    if not m:
        return None
    return {"task": _lesen((m.group(2) or "").strip()), "\0haken": m.group(1) != " "}


def _aufgabe_status(e: dict) -> list[str]:
    if "status" not in e:
        return [f"  - Status: {_OHNE_ANGABE}"]
    if e["status"] in ("completed", "pending"):
        return []
    return _attr_zeilen("Status", e["status"], _STATUS, "  ")


def _aufgabe_nachher(e: dict) -> dict | None:
    haken = e.pop("\0haken")
    if haken:
        e["status"] = "completed"
    elif "status" not in e:
        e["status"] = "pending"
    elif e["status"] == _OHNE_SCHLUESSEL:
        del e["status"]
    return e


def _beziehung_schreiben(e: dict) -> str:
    von = _zeile(_text(e.get("from", "")), "→")
    zu = _zeile(_text(e.get("to", "")), "→")
    return f"{von} → {zu}"


def _beziehung_lesen(text: str) -> dict | None:
    teile = _teilen(text.strip(), " → ")
    if len(teile) != 2:
        return None
    return {"from": _lesen(teile[0].strip()), "to": _lesen(teile[1].strip())}


_PRO_CONTRA_ATTRS: list[Attr] = [("Gewicht", "weight", "zahl"), ("Beleg", "evidence", "text"),
                                 ("Abhilfe", "mitigation", "text")]
_SWOT_ATTRS: list[Attr] = [("Wirkung", "impact", _WIRKUNG), ("Wahrscheinlichkeit", "likelihood", _WIRKUNG),
                           ("Beleg", "evidence", "text"), ("Abhilfe", "mitigation", "text"),
                           ("Maßnahme", "action", "text"), ("Notfallplan", "contingency", "text")]
_STATUS_ATTR: list[Attr] = [("Status", "status", ("enum", {**_STATUS[1], _OHNE_SCHLUESSEL: _OHNE_ANGABE}))]

_ABSCHNITTE: dict[str, list[_Liste | _Objekt]] = {
    "pros_cons": [
        _Liste("Pro", "pros", "point", _PRO_CONTRA_ATTRS),
        _Liste("Contra", "cons", "point", _PRO_CONTRA_ATTRS),
        _Objekt("Fazit", "summary", [("Gesamtnote", "overall_rating", "zahl"),
                                     ("Empfehlung", "recommendation", "text"),
                                     ("Entscheidende Punkte", "key_decision_factors", "liste")]),
    ],
    "swot": [
        _Liste("Stärken", "strengths", "point", _SWOT_ATTRS),
        _Liste("Schwächen", "weaknesses", "point", _SWOT_ATTRS),
        _Liste("Chancen", "opportunities", "point", _SWOT_ATTRS),
        _Liste("Risiken", "threats", "point", _SWOT_ATTRS),
        _Objekt("Fazit", "summary", [("Strategische Lage", "strategic_position", "text"),
                                     ("Nächste Schritte", "key_actions", "liste")]),
    ],
    "technical_specs": [
        _Liste("Anforderungen", "specifications", "requirement", [
            ("Bereich", "category", "text"), ("Priorität", "priority", _PRIO_SPEC),
            ("Abnahme", "acceptance_criteria", "text"), ("Aufwand", "estimated_effort", _AUFWAND),
            ("Abhängigkeiten", "dependencies", "liste")]),
        _Liste("Architekturentscheidungen", "architecture_decisions", "decision", [
            ("Alternativen", "alternatives", "liste"), ("Begründung", "rationale", "text"),
            ("Folgen", "consequences", "text")]),
    ],
    "user_story": [
        _Liste("Geschichten", "stories", "role", [
            ("Kennung", "id", "text"), ("Priorität", "priority", _PRIO_STORY),
            ("Punkte", "story_points", "zahl"), ("Abnahme", "acceptance_criteria", "liste")],
            haupt_schreiben=_story_schreiben, haupt_lesen=_story_lesen,
            haupt_felder={"role", "want", "benefit"}),
        _Liste("Personas", "personas", "name", [("Rolle", "role", "text"), ("Ziele", "goals", "liste")]),
    ],
    "action_list": [
        _Liste("Aufgaben", "items", "task", _STATUS_ATTR + [
            ("Priorität", "priority", _PRIO_AUFGABE), ("Zuständig", "assignee", "text"),
            ("Bereich", "space", "text"), ("Aktion", "action_type", "text"),
            ("Fällig", "due_date", "text"), ("Notiz", "notes", "text")],
            haupt_schreiben=_aufgabe_schreiben, haupt_lesen=_aufgabe_lesen,
            haupt_felder={"task", "status"}, vorher=_aufgabe_status, nachher=_aufgabe_nachher),
    ],
}
# Freitext (mehrzeiliges Markdown) steht als letzter Abschnitt woertlich bis zum Ende.
_FREITEXT: dict[str, tuple[str, str]] = {"technical_specs": ("Umsetzungshinweise", "implementation_notes")}

_HIERARCHIE_PUNKT = _Liste("", "items", "name", [("Beschreibung", "description", "text"),
                                                 ("Oberpunkt", "parent", "text"),
                                                 ("Unterpunkte", "children", "liste")])
_HIERARCHIE_BEZIEHUNG = _Liste("Beziehungen", "relationships", "from", [
    ("Art", "type", _BEZIEHUNG), ("Stärke", "strength", "zahl")],
    haupt_schreiben=_beziehung_schreiben, haupt_lesen=_beziehung_lesen, haupt_felder={"from", "to"})

_BEKANNT: dict[str, set[str]] = {
    "note": {"type", "title", "tags", "text"},
    "table": {"type", "title", "headers", "rows"},
    "hierarchy": {"type", "title", "root_concept", "levels", "relationships"},
}
for _b, _liste_abschnitte in _ABSCHNITTE.items():
    _BEKANNT[_b] = ({"type"} | {k for _, k, _ in _KOPF[_b]} | {a.schluessel for a in _liste_abschnitte}
                    | ({_FREITEXT[_b][1]} if _b in _FREITEXT else set()))


def _struktur_schreiben(cj: dict, basis: str) -> str:
    teile = [_kopf_schreiben(cj, basis, _BEKANNT[basis])]
    for abschnitt in _ABSCHNITTE[basis]:
        if abschnitt.schluessel in cj:
            teile.append(abschnitt.schreiben(cj[abschnitt.schluessel]))
    if basis in _FREITEXT:
        ueberschrift, schluessel = _FREITEXT[basis]
        if schluessel in cj:
            teile.append(f"### {ueberschrift}\n{_text(cj[schluessel])}")
    return "\n\n".join(teile)


def _struktur_lesen(teil: str, basis: str) -> dict | None:
    kopf = _kopf_lesen(teil, basis)
    if kopf is None:
        return None
    erg, rest = kopf
    rest = rest or ""
    if basis in _FREITEXT:
        ueberschrift, schluessel = _FREITEXT[basis]
        m = re.search(rf"(?m)^### {re.escape(ueberschrift)}[ \t]*(?:\n|\Z)", rest)
        if m:
            text = rest[m.end():]
            rest = rest[:m.start()]
            erg[schluessel] = text
    abschnitte = _abschnitte(rest)
    if abschnitte is None:
        return None
    nach_name = {a.ueberschrift: a for a in _ABSCHNITTE[basis]}
    for ueberschrift, zeilen in abschnitte:
        abschnitt = nach_name.get(ueberschrift)
        if abschnitt is None or abschnitt.schluessel in erg:
            return None
        wert = abschnitt.lesen(zeilen)
        if wert is None:
            return None
        erg[abschnitt.schluessel] = wert
    return erg


def _notiz_schreiben(cj: dict) -> str:
    kopf = _kopf_schreiben(cj, "note", _BEKANNT["note"])
    return kopf + ("\n\n" + _text(cj["text"]) if "text" in cj else "")


def _notiz_lesen(teil: str) -> dict | None:
    kopf = _kopf_lesen(teil, "note")
    if kopf is None:
        return None
    erg, rest = kopf
    if rest is not None:
        erg["text"] = rest
    return erg


def _zelle(wert: Any) -> str:
    return _zeile(_text(wert))


def _tabelle_schreiben(cj: dict) -> str:
    kopf = _kopf_schreiben(cj, "table", _BEKANNT["table"])
    koepfe = cj.get("headers")
    if not isinstance(koepfe, list) or not koepfe:
        return kopf + "\n\n" + "\n".join(_allgemein({k: cj[k] for k in ("headers", "rows") if k in cj}))
    zeilen = ["| " + " | ".join(_zelle(h) for h in koepfe) + " |",
              "| " + " | ".join("---" for _ in koepfe) + " |"]
    for reihe in _liste(cj.get("rows")):
        zellen = reihe if isinstance(reihe, list) else [reihe]
        zeilen.append("| " + " | ".join(_zelle(z) for z in zellen) + " |")
    return kopf + "\n\n" + "\n".join(zeilen)


_TRENNZEILE = re.compile(r"\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\Z")


def _tabellen_zeile(zeile: str) -> list[str] | None:
    s = zeile.strip()
    if not s.startswith("|"):
        return None
    teile = _teilen(s, "|")[1:]
    if len(teile) > 1 and teile[-1] == "":
        teile = teile[:-1]
    return [_lesen(t.strip()) for t in teile]


def _tabelle_lesen(teil: str) -> dict | None:
    kopf = _kopf_lesen(teil, "table")
    if kopf is None:
        return None
    erg, rest = kopf
    zeilen = [z for z in (rest or "").split("\n") if z.strip()]
    if len(zeilen) < 2 or not _TRENNZEILE.match(zeilen[1].strip()):
        return None
    koepfe = _tabellen_zeile(zeilen[0])
    reihen = [_tabellen_zeile(z) for z in zeilen[2:]]
    if koepfe is None or any(r is None for r in reihen):
        return None
    erg["headers"] = koepfe
    erg["rows"] = reihen
    return erg


_EBENE = re.compile(r"Ebene (-?\d+)(:(?: (.*))?)?\Z")


def _hierarchie_schreiben(cj: dict) -> str:
    teile = [_kopf_schreiben(cj, "hierarchy", _BEKANNT["hierarchy"])]
    for ebene in _liste(cj.get("levels")):
        if not isinstance(ebene, dict):
            teile.append(f"### Ebene ?\n- {_zeile(_text(ebene))}")
            continue
        stufe = ebene.get("level")
        kopf = f"### Ebene {stufe if isinstance(stufe, int) and not isinstance(stufe, bool) else '?'}"
        if "name" in ebene:
            name = _zeile(_text(ebene["name"]))
            kopf += f": {name}" if name else ":"
        zeilen = [kopf]
        if "description" in ebene:
            beschreibung = _zeile(_text(ebene["description"]))
            zeilen.append(f"> {beschreibung}" if beschreibung else ">")
        for k, v in ebene.items():
            if k not in ("level", "name", "description", "items"):
                zeilen.append(f"> {_zeile(str(k))}: {_zeile(_text(v))}")
        punkte = _HIERARCHIE_PUNKT.schreiben(ebene.get("items")).split("\n")[1:]
        teile.append("\n".join(zeilen + punkte))
    if "relationships" in cj:
        teile.append(_HIERARCHIE_BEZIEHUNG.schreiben(cj["relationships"]))
    return "\n\n".join(teile)


def _hierarchie_lesen(teil: str) -> dict | None:
    kopf = _kopf_lesen(teil, "hierarchy")
    if kopf is None:
        return None
    erg, rest = kopf
    abschnitte = _abschnitte(rest)
    if abschnitte is None:
        return None
    ebenen = []
    for ueberschrift, zeilen in abschnitte:
        if ueberschrift == "Beziehungen":
            if "relationships" in erg:
                return None
            wert = _HIERARCHIE_BEZIEHUNG.lesen(zeilen)
            if wert is None:
                return None
            erg["relationships"] = wert
            continue
        m = _EBENE.match(ueberschrift)
        if not m:
            return None
        ebene: dict = {"level": int(m.group(1))}
        if m.group(2) is not None:
            ebene["name"] = _lesen((m.group(3) or "").strip())
        inhalt = [z for z in zeilen if z.strip()]
        if inhalt and inhalt[0].strip().startswith(">"):
            bm = re.match(r">(?: (.*))?\Z", inhalt[0].strip())
            ebene["description"] = _lesen((bm.group(1) or "").strip())
            inhalt = inhalt[1:]
        punkte = _HIERARCHIE_PUNKT.lesen(inhalt)
        if punkte is None:
            return None
        ebene["items"] = punkte
        ebenen.append(ebene)
    erg["levels"] = ebenen
    return erg


_SCHREIBER: dict[str, Callable[[dict], str]] = {
    "note": _notiz_schreiben, "table": _tabelle_schreiben, "hierarchy": _hierarchie_schreiben,
    **{b: (lambda cj, b=b: _struktur_schreiben(cj, b)) for b in _ABSCHNITTE},
}
_LESER: dict[str, Callable[[str], dict | None]] = {
    "note": _notiz_lesen, "table": _tabelle_lesen, "hierarchy": _hierarchie_lesen,
    **{b: (lambda t, b=b: _struktur_lesen(t, b)) for b in _ABSCHNITTE},
}


# ── Formate nur hin ──────────────────────────────────────────────────────────

def _mit_text(label: Any, beschreibung: Any) -> str:
    s = _zeile(_text(label)) if label is not None else "(ohne Bezeichnung)"
    if isinstance(beschreibung, str) and beschreibung.strip():
        s += f" — {_zeile(beschreibung)}"
    return s


def _kanban_schreiben(cj: dict) -> str:
    teile = [_kopf_schreiben(cj, "kanban", None)]
    for spalte in _liste(cj.get("columns")):
        spalte = _abbildung(spalte)
        zeilen = [f"### {_zeile(_text(spalte.get('name', '(ohne Namen)')))}"]
        for karte in _liste(spalte.get("cards")):
            karte = karte if isinstance(karte, dict) else {"title": karte}
            zeilen.append(f"- {_mit_text(karte.get('title'), karte.get('description'))}")
            if karte.get("priority"):
                zeilen.append(f"  - Priorität: {_zeile(_PRIO_AUFGABE[1].get(karte['priority'], _text(karte['priority'])))}")
            if _liste(karte.get("labels")):
                zeilen.append(f"  - Etiketten: {', '.join(_zeile(_text(x)) for x in karte['labels'])}")
        teile.append("\n".join(zeilen))
    return "\n\n".join(teile + _weitere_angaben(cj, {"type", "title", "columns", "metadata"}))


def _mindmap_kinder(kinder: Any, einzug: str, tiefe: int = 0) -> list[str]:
    zeilen: list[str] = []
    for kind in _liste(kinder):
        kind = kind if isinstance(kind, dict) else {"label": kind}
        zeilen.append(f"{einzug}- {_mit_text(kind.get('label'), kind.get('description'))}")
        if tiefe < 8:
            zeilen.extend(_mindmap_kinder(kind.get("children"), einzug + "  ", tiefe + 1))
    return zeilen


def _mindmap_schreiben(cj: dict) -> str:
    kopf = _kopf_schreiben(cj, "mindmap", None)
    mitte = cj.get("center")
    if isinstance(mitte, dict):
        kopf += f"\n**Mitte:** {_mit_text(mitte.get('label'), mitte.get('description'))}"
    elif mitte is not None:
        kopf += f"\n**Mitte:** {_zeile(_text(mitte))}"
    teile = [kopf]
    for zweig in _liste(cj.get("branches")):
        zweig = zweig if isinstance(zweig, dict) else {"label": zweig}
        zeilen = [f"### {_zeile(_text(zweig.get('label', '(ohne Bezeichnung)')))}"]
        zeilen.extend(_mindmap_kinder(zweig.get("children"), ""))
        teile.append("\n".join(zeilen))
    return "\n\n".join(teile + _weitere_angaben(cj, {"type", "title", "center", "branches", "metadata"}))


_SCHRITT_ART = {"start": "Start", "end": "Ende", "process": "Schritt", "decision": "Entscheidung",
                "subprocess": "Teilablauf"}


def _ablauf_schreiben(cj: dict) -> str:
    teile = [_kopf_schreiben(cj, "flowchart", None)]
    namen: dict[str, str] = {}
    schritte = ["### Schritte"]
    for nr, knoten in enumerate(_liste(cj.get("nodes")), 1):
        knoten = knoten if isinstance(knoten, dict) else {"label": knoten}
        art = _SCHRITT_ART.get(knoten.get("type"), "Schritt")
        zeile = f"{nr}. {art}: {_mit_text(knoten.get('label'), knoten.get('description'))}"
        if isinstance(knoten.get("condition"), str) and knoten["condition"].strip():
            zeile += f" (Bedingung: {_zeile(knoten['condition'])})"
        schritte.append(zeile)
        if knoten.get("id") is not None:
            namen[str(knoten["id"])] = _zeile(_text(knoten.get("label", knoten["id"])))
    teile.append("\n".join(schritte))
    kanten = _liste(cj.get("edges"))
    if kanten:
        zeilen = ["### Übergänge"]
        for kante in kanten:
            kante = _abbildung(kante)
            von = namen.get(str(kante.get("from")), _zeile(_text(kante.get("from"))))
            zu = namen.get(str(kante.get("to")), _zeile(_text(kante.get("to"))))
            zusatz = f" ({_zeile(kante['label'])})" if isinstance(kante.get("label"), str) and kante["label"] else ""
            zeilen.append(f"- {von} → {zu}{zusatz}")
        teile.append("\n".join(zeilen))
    return "\n\n".join(teile + _weitere_angaben(
        cj, {"type", "title", "description", "nodes", "edges", "metadata"}))


_NUR_HIN_SCHREIBER: dict[str, Callable[[dict], str]] = {
    "kanban": _kanban_schreiben, "mindmap": _mindmap_schreiben, "flowchart": _ablauf_schreiben,
}


# ── Lesbarer Ersatz ──────────────────────────────────────────────────────────

def _allgemein(wert: Any, einzug: str = "", tiefe: int = 0) -> list[str]:
    """Beliebiges JSON als verschachtelte Liste; Schluessel sortiert (stabil)."""
    zeilen: list[str] = []
    if tiefe > 12:
        return [f"{einzug}- …"]
    if isinstance(wert, dict):
        for k in sorted(wert, key=str):
            v = wert[k]
            if isinstance(v, (dict, list)) and v:
                zeilen.append(f"{einzug}- {_zeile(str(k))}:")
                zeilen.extend(_allgemein(v, einzug + "  ", tiefe + 1))
            else:
                zeilen.append(f"{einzug}- {_zeile(str(k))}: {_zeile(_text(v))}")
    elif isinstance(wert, list):
        for v in wert:
            if isinstance(v, (dict, list)) and v:
                zeilen.append(f"{einzug}-")
                zeilen.extend(_allgemein(v, einzug + "  ", tiefe + 1))
            else:
                zeilen.append(f"{einzug}- {_zeile(_text(v))}")
    else:
        zeilen.append(f"{einzug}- {_zeile(_text(wert))}")
    return zeilen


def _gekuerzt(zeilen: list[str], grenze: int = FALLBACK_MAX) -> list[str]:
    erg: list[str] = []
    laenge = 0
    for z in zeilen:
        if laenge + len(z) + 1 > grenze:
            erg.append("- … (gekürzt)")
            break
        erg.append(z)
        laenge += len(z) + 1
    return erg


def _weitere_angaben(cj: dict, bekannt: set[str]) -> list[str]:
    rest = {k: v for k, v in cj.items() if k not in bekannt}
    if not rest:
        return []
    return ["### Weitere Angaben\n" + "\n".join(_gekuerzt(_allgemein(rest)))]


def _unbekannt_schreiben(cj: dict) -> str:
    typ = cj.get("type")
    zeilen = [f"**Format:** {_zeile(typ) if isinstance(typ, str) and typ else 'unbekannt'}"]
    if isinstance(cj.get("title"), str):
        zeilen.append(f"**Titel:** {_zeile(cj['title'])}")
    rest = {k: v for k, v in cj.items() if k not in ("type", "title")}
    text = "\n".join(zeilen)
    if rest:
        text += "\n\n" + "\n".join(_gekuerzt(_allgemein(rest)))
    return text


def _kaputt_schreiben(roh: Any) -> str:
    text = roh if isinstance(roh, str) else _text(roh)
    if len(text) > FALLBACK_MAX:
        text = text[:FALLBACK_MAX] + " …"
    zaun = "```"
    while zaun in text:
        zaun += "`"
    return ("**Format:** unbekannt\n\n_Der gespeicherte Inhalt ist kein lesbares Format._\n\n"
            f"{zaun}text\n{text}\n{zaun}")


# ── Oeffentliche Format-Schnittstelle ────────────────────────────────────────

def _als_dict(content_json: Any) -> dict | None:
    if isinstance(content_json, dict):
        return content_json
    if isinstance(content_json, str):
        try:
            wert = json.loads(content_json)
        except ValueError:
            return None
        return wert if isinstance(wert, dict) else None
    return None


def format_zu_md(content_json: Any) -> str:
    """Den Inhalt einer Karte (``content_json``, auch als JSON-Text) als Markdown schreiben.

    Nie eine Ausnahme: kaputtes JSON und unbekannte Formate ergeben einen lesbaren Ersatz von
    hoechstens etwa ``FALLBACK_MAX`` Zeichen."""
    cj = _als_dict(content_json)
    if cj is None:
        return _kaputt_schreiben(content_json)
    basis = basis_format(cj.get("type"))
    try:
        if basis in _SCHREIBER:
            return _SCHREIBER[basis](cj)
        if basis in _NUR_HIN_SCHREIBER:
            return _NUR_HIN_SCHREIBER[basis](cj)
    except Exception:  # noqa: BLE001 - lieber ein lesbarer Ersatz als ein Abbruch
        pass
    return _unbekannt_schreiben(cj)


def md_zu_format(md: str, typ: str) -> dict | None:
    """Rueckweg Markdown -> ``content_json`` fuer die Formate mit fester Grammatik.

    ``typ`` ist das Format aus dem Frontmatter (``format``); es steht unveraendert als ``type``
    im Ergebnis (auch ein Alias). ``None`` heisst: kein verlaesslicher Rueckweg - entweder ein
    Format, das nur hin geht (kanban, mindmap, flowchart, unbekannt), oder das Markdown passt
    nicht zur Grammatik (dann soll spaeter ein Modell lesen, nicht geraten werden)."""
    basis = basis_format(typ)
    if basis not in VERLUSTFREI or not isinstance(md, str):
        return None
    try:
        erg = _LESER[basis](md.replace("\r\n", "\n"))
    except Exception:  # noqa: BLE001 - kaputte Eingabe heisst: kein Rueckweg
        return None
    if erg is None:
        return None
    return {"type": typ, **erg}


def verlustfrei(content_json: Any) -> bool:
    """Ergibt dieser Inhalt hin und zurueck genau dasselbe (Werte und Typen)?

    False fuer Formate, die nur hin gehen, fuer kaputtes JSON und fuer Inhalte mit Feldern
    oder Werten, die die Grammatik nicht abbildet - solche Karten behandelt der Abgleich als
    "nur hin"; ihre Felder gehen so nicht still verloren."""
    cj = _als_dict(content_json)
    if cj is None or basis_format(cj.get("type")) not in VERLUSTFREI:
        return False
    zurueck = md_zu_format(format_zu_md(cj), cj["type"])
    if zurueck is None:
        return False
    try:
        return _kanonisch(zurueck) == _kanonisch(cj)
    except (TypeError, ValueError):
        return False


# ── Namen ────────────────────────────────────────────────────────────────────

_VERBOTEN = re.compile(r'[<>:"/\\|?*#^\[\]\x00-\x1f\x7f-\x9f]')
_RESERVIERT = ({"CON", "PRN", "AUX", "NUL"} | {f"COM{i}" for i in range(10)}
               | {f"LPT{i}" for i in range(10)} | {"COM¹", "COM²", "COM³", "LPT¹", "LPT²", "LPT³"})
_KENNUNG_IM_NAMEN = re.compile(r" ~([0-9A-Za-z]{1,%d})(?:\.md)?\Z" % KURZ_LAENGE)


def _feld(obj: Any, name: str, vorgabe: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(name, vorgabe)
    return getattr(obj, name, vorgabe)


def kurzkennung(kennung: Any) -> str:
    """Die ersten 8 Zeichen der Kennung ohne Bindestriche (und andere Nicht-Alphanumerik)."""
    return re.sub(r"[^0-9A-Za-z]", "", "" if kennung is None else str(kennung))[:KURZ_LAENGE] or "0"


def titel_saeubern(titel: Any, max_bytes: int = TITEL_MAX_BYTES) -> str:
    """Titel fuer Datei- und Ordnernamen unter Windows und Linux (und fuer ``[[Links]]``)."""
    t = unicodedata.normalize("NFC", titel if isinstance(titel, str) else "")
    t = re.sub(r"[\t\n\r\x0b\x0c\x85  ]", " ", t)
    t = _VERBOTEN.sub(" ", t)
    t = re.sub(r"\.{2,}", ".", t)       # ".." in einem Pfad weist der Rowboat-Kern ab (assertSafeRelPath)
    t = re.sub(r"\s+", " ", t).strip().strip(". ")
    if len(t.encode("utf-8")) > max_bytes:
        roh = t.encode("utf-8")[:max_bytes].decode("utf-8", "ignore")
        # kein halbes Zeichen am Ende: Kombinationszeichen, Verbinder, Varianten-Waehler weg
        while roh and (unicodedata.category(roh[-1]) in ("Mn", "Me", "Cf") or "︀" <= roh[-1] <= "️"):
            roh = roh[:-1]
        t = roh.strip().strip(". ")
    if t.split(".")[0].strip().upper() in _RESERVIERT:
        t = "_" + t
    return t or "Ohne Titel"


def ordner_name(bubble: Any) -> str:
    """``VibeMind - {Titel} ~{kurz}``."""
    return f"VibeMind - {titel_saeubern(_feld(bubble, 'title'))} ~{kurzkennung(_feld(bubble, 'id'))}"


def karten_datei(karte: Any) -> str:
    """``{Titel} ~{kurz}.md``."""
    return f"{titel_saeubern(_feld(karte, 'title'))} ~{kurzkennung(_feld(karte, 'id'))}.md"


def _link_ziel(karte: Any) -> str:
    return karten_datei(karte)[:-3]


def kennung_aus_name(name: str) -> str | None:
    """Kurzkennung aus einem Datei- oder Ordnernamen (auch mit Pfad); ``None`` ohne Marke."""
    if not isinstance(name, str):
        return None
    basis = re.split(r"[\\/]", name.rstrip("/\\"))[-1]
    m = _KENNUNG_IM_NAMEN.search(basis)
    return m.group(1) if m else None


# ── Frontmatter (flach) ──────────────────────────────────────────────────────

_BLANK = re.compile(r"[a-z][a-z0-9_-]*\Z")
_YAML_WOERTER = {"true", "false", "yes", "no", "on", "off", "null", "y", "n"}


def _fm_wert(wert: Any) -> str:
    """Ein Text als YAML-Skalar: blank nur fuer harmlose Woerter, sonst doppelt gequotet."""
    v = "" if wert is None else (wert if isinstance(wert, str) else str(wert))
    if _BLANK.match(v) and v not in _YAML_WOERTER:
        return v
    out = ['"']
    for ch in v:
        o = ord(ch)
        if ch == "\\":
            out.append("\\\\")
        elif ch == '"':
            out.append('\\"')
        elif ch == "\n":
            out.append("\\n")
        elif ch == "\t":
            out.append("\\t")
        elif (o < 0x20 or o == 0x7F or 0x80 <= o <= 0x9F or 0xD800 <= o <= 0xDFFF
              or ch in "  ﻿￾￿"):
            out.append("\\u%04x" % o)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def _fm_zeilen(paare: list[tuple[str, Any]]) -> list[str]:
    zeilen: list[str] = []
    for schluessel, wert in paare:
        if isinstance(wert, (list, tuple)):
            if not wert:
                zeilen.append(f"{schluessel}: []")
            else:
                zeilen.append(f"{schluessel}:")
                zeilen.extend(f"  - {_fm_wert(x)}" for x in wert)
        else:
            zeilen.append(f"{schluessel}: {_fm_wert(wert)}")
    return zeilen


_YAML_ESC = {"n": "\n", "t": "\t", "r": "\r", "\\": "\\", '"': '"', "/": "/", "0": "\0",
             "b": "\b", "f": "\f", "e": "\x1b", " ": " ", "N": "\x85", "_": "\xa0",
             "L": " ", "P": " ", "a": "\x07", "v": "\x0b"}


def _yaml_doppelt(s: str, i: int) -> tuple[str, int]:
    """Doppelt gequoteten Skalar ab ``s[i] == '"'`` lesen -> (Text, Index nach dem Ende).

    ``\\x``/``\\u``/``\\U`` nur mit genau 2/4/8 Hex-Ziffern und einem Wert bis 0x10FFFF, der kein
    Surrogat ist; sonst wie bei ``_lesen``: der Rueckstrich faellt weg, der Rest bleibt woertlich."""
    out: list[str] = []
    i += 1
    while i < len(s):
        ch = s[i]
        if ch == '"':
            return "".join(out), i + 1
        if ch == "\\" and i + 1 < len(s):
            c = s[i + 1]
            laenge = {"x": 2, "u": 4, "U": 8}.get(c)
            hexa = s[i + 2:i + 2 + laenge] if laenge else ""
            if laenge and re.fullmatch(r"[0-9a-fA-F]{%d}" % laenge, hexa):
                wert = int(hexa, 16)
                if wert <= 0x10FFFF and not 0xD800 <= wert <= 0xDFFF:
                    out.append(chr(wert))
                    i += 2 + laenge
                    continue
            out.append(_YAML_ESC.get(c, c))
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out), i


def _yaml_einfach(s: str, i: int) -> tuple[str, int]:
    out: list[str] = []
    i += 1
    while i < len(s):
        if s[i] == "'":
            if s.startswith("''", i):
                out.append("'")
                i += 2
                continue
            return "".join(out), i + 1
        out.append(s[i])
        i += 1
    return "".join(out), i


def _yaml_skalar(roh: str) -> str:
    roh = roh.strip()
    if roh.startswith('"'):
        return _yaml_doppelt(roh, 0)[0]
    if roh.startswith("'"):
        return _yaml_einfach(roh, 0)[0]
    return re.sub(r"\s+#.*\Z", "", roh)


def _yaml_flussliste(roh: str) -> list[str]:
    innen = roh.strip()[1:-1]
    werte: list[str] = []
    i = 0
    while i < len(innen):
        while i < len(innen) and innen[i] in " ,":
            i += 1
        if i >= len(innen):
            break
        if innen[i] == '"':
            wert, i = _yaml_doppelt(innen, i)
        elif innen[i] == "'":
            wert, i = _yaml_einfach(innen, i)
        else:
            j = innen.find(",", i)
            j = len(innen) if j < 0 else j
            wert, i = innen[i:j].strip(), j
        werte.append(wert)
    return werte


def frontmatter_lesen(md: str) -> dict[str, str | list[str]] | None:
    """Flaches Frontmatter lesen: Schluessel -> Text oder Liste von Texten. ``None`` ohne Block
    und bei einem Block, der sich nicht lesen laesst - eine kaputte Datei im Kern darf keinen
    ganzen Lauf abbrechen."""
    if not isinstance(md, str):
        return None
    md = md.replace("\r\n", "\n").lstrip("﻿")
    if not md.startswith("---\n"):
        return None
    ende = md.find("\n---", 3)
    if ende < 0:
        return None
    try:
        return _frontmatter_block(md[4:ende])
    except (ValueError, OverflowError):        # z. B. chr() ausserhalb des Unicode-Bereichs
        return None


def _frontmatter_block(block: str) -> dict[str, str | list[str]]:
    out: dict[str, str | list[str]] = {}
    liste: str | None = None
    for zeile in block.split("\n"):
        if not zeile.strip() or zeile.lstrip().startswith("#"):
            continue
        if liste is not None and re.match(r"\s*- |\s*-\Z", zeile):
            eintrag = zeile.strip()[1:]
            wert = out[liste]
            if isinstance(wert, list):
                wert.append(_yaml_skalar(eintrag))
            continue
        m = re.match(r"([A-Za-z0-9_.-]+):(?:\s+(.*))?\Z", zeile)
        if not m:
            liste = None
            continue
        schluessel, roh = m.group(1), (m.group(2) or "").strip()
        if not roh:
            out[schluessel] = []
            liste = schluessel
        elif roh.startswith("[") and roh.endswith("]"):
            out[schluessel] = _yaml_flussliste(roh)
            liste = None
        else:
            out[schluessel] = _yaml_skalar(roh)
            liste = None
    return out


# ── Ganze Dateien ────────────────────────────────────────────────────────────

def _stand(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _datei(paare: list[tuple[str, Any]], koerper: str) -> str:
    """Frontmatter + Koerper + Grenzlinie. ``stand`` = Hash des verwalteten Teils ohne die
    stand-Zeile; die stand-Zeile steht als letzte im Frontmatter."""
    fm = "\n".join(_fm_zeilen(paare))
    rest = "\n---\n\n" + koerper.rstrip("\n") + "\n\n"
    stand = _stand("---\n" + fm + rest)
    return "---\n" + fm + "\nstand: " + _fm_wert(stand) + rest + USER_FENCE + "\n"


def _verwaltet(md: str) -> str:
    i = md.find(USER_FENCE)
    return md[:i] if i >= 0 else md


def stand_aus_md(md: str) -> str | None:
    """``stand`` aus dem verwalteten Teil neu berechnen (ohne die stand-Zeile, ohne Nutzertext)."""
    md = md.replace("\r\n", "\n")
    verwaltet = _verwaltet(md)
    if not verwaltet.startswith("---\n"):
        return None
    ende = verwaltet.find("\n---\n", 3)
    if ende < 0:
        return None
    zeilen = verwaltet[:ende].split("\n")
    zeilen = [z for z in zeilen if not z.startswith("stand:")]
    return _stand("\n".join(zeilen) + verwaltet[ende:])


def zusammenfuehren(alt_md: str | None, neu_md: str) -> str:
    """Neuen verwalteten Teil schreiben, Nutzertext unter der Grenzlinie aus ``alt_md`` behalten.

    Fehlt in ``alt_md`` die Grenzlinie, laesst sich Nutzertext nicht vom alten verwalteten Teil
    trennen - dann ``ValueError`` statt still etwas zu verwerfen."""
    if not alt_md:
        return neu_md
    alt_md = alt_md.replace("\r\n", "\n")
    if USER_FENCE not in alt_md:
        raise ValueError("alte Datei ohne Grenzlinie - Nutzertext nicht abgrenzbar")
    nutzer = user_content_below_fence(alt_md)
    return _verwaltet(neu_md) + USER_FENCE + (nutzer.rstrip("\n") + "\n" if nutzer else "\n")


def _h1(titel: Any) -> str:
    t = re.sub(r"\s+", " ", titel if isinstance(titel, str) else "").strip()
    return t or "Ohne Titel"


def _metadaten(obj: Any) -> dict:
    meta = _feld(obj, "metadata")
    if isinstance(meta, str):
        meta = _als_dict(meta)
    return meta if isinstance(meta, dict) else {}


def _kennungen(werte: Any) -> list[str]:
    """Liste von Kennungen als Texte, ohne Leere und Doppelte, Reihenfolge bleibt."""
    if isinstance(werte, (str, int)):
        werte = [werte]
    erg: list[str] = []
    for w in _liste(werte):
        if w is None or w == "":
            continue
        s = str(w)
        if s not in erg:
            erg.append(s)
    return erg


def _link_zeile(kennung: str, karten_nach_id: dict[str, Any], zusatz: str = "") -> str:
    ziel = karten_nach_id.get(kennung)
    if ziel is None:
        return f"- Karte ~{kurzkennung(kennung)} (nicht in dieser Bubble){zusatz}"
    return f"- [[{_link_ziel(ziel)}]]{zusatz}"


def ist_white_paper(karte: Any) -> bool:
    return (_feld(karte, "node_type") == "dokument"
            and _metadaten(karte).get("art") in DOKUMENT_ARTEN)


def _karten_format(karte: Any) -> str:
    if ist_white_paper(karte):
        return str(_metadaten(karte)["art"])
    roh = _feld(karte, "content_json")
    if roh in (None, "", {}):
        return "text"
    cj = _als_dict(roh)
    if cj is None:
        return "unbekannt"
    if not cj:
        return "text"
    typ = cj.get("type")
    return typ if isinstance(typ, str) and typ else "unbekannt"


def _ausgehend(kennung: str, kanten: Any) -> tuple[dict[str, list[str]], list[tuple[str, str]]]:
    nach_art: dict[str, set[str]] = {art: set() for art in KANTEN_SCHLUESSEL}
    sonstige: set[tuple[str, str]] = set()
    for kante in list(kanten) if kanten is not None else []:
        if str(_feld(kante, "from_node_id")) != kennung:
            continue
        ziel = _feld(kante, "to_node_id")
        if ziel is None:
            continue
        art = _feld(kante, "edge_type")
        if art in nach_art:
            nach_art[art].add(str(ziel))
        else:
            sonstige.add((str(art), str(ziel)))
    return {a: sorted(z) for a, z in nach_art.items()}, sorted(sonstige)


def karte_zu_md(karte: Any, kanten: Any, karten_nach_id: dict) -> str:
    """Eine Karte als ganze Datei: Frontmatter, ``# Titel``, Inhalt, ``## Quellen`` (nur White
    Paper), ``## Verbindungen``, Grenzlinie.

    ``kanten``: Zeilen aus canvas_edges (die ausgehenden dieser Karte werden genommen),
    ``karten_nach_id``: Kennung -> Karte (fuer die eindeutigen Dateinamen der Linkziele)."""
    kennung = str(_feld(karte, "id"))
    nach_id = {str(k): v for k, v in (karten_nach_id or {}).items()}
    white_paper = ist_white_paper(karte)
    fmt = _karten_format(karte)
    if white_paper or fmt == "text":
        inhalt = _feld(karte, "content")
        teil = inhalt if isinstance(inhalt, str) else ""
    else:
        teil = format_zu_md(_feld(karte, "content_json"))

    ausgehend, sonstige = _ausgehend(kennung, kanten)
    paare: list[tuple[str, Any]] = [
        ("canvas_node_id", kennung),
        ("idea_id", _feld(karte, "linked_idea_id") or ""),
        ("typ", "white_paper" if white_paper else "karte"),
        ("format", fmt),
        ("title", _feld(karte, "title") or ""),
    ]
    paare += [(KANTEN_SCHLUESSEL[art], ausgehend[art]) for art in KANTEN_SCHLUESSEL]
    quellen = _kennungen(_metadaten(karte).get("quellen")) if white_paper else []
    if white_paper:
        paare.append(("quellen", quellen))
    paare.append(("nur_lesen", "ja" if white_paper else "nein"))

    koerper = f"# {_h1(_feld(karte, 'title'))}\n\n{teil}"
    if white_paper:
        zeilen = [_link_zeile(q, nach_id) for q in quellen] or ["_Keine Quellen angegeben._"]
        koerper += "\n\n## Quellen\n" + "\n".join(zeilen)
    verbindungen: list[str] = []
    for art, ueberschrift in KANTEN_UEBERSCHRIFT.items():
        if ausgehend[art]:
            verbindungen.append(f"### {ueberschrift}\n"
                                + "\n".join(_link_zeile(z, nach_id) for z in ausgehend[art]))
    if sonstige:
        verbindungen.append("### Weitere Verbindungen\n" + "\n".join(
            _link_zeile(z, nach_id, f" ({_zeile(a)})") for a, z in sonstige))
    koerper += "\n\n## Verbindungen\n" + ("\n\n".join(verbindungen) if verbindungen
                                          else "_Keine Verbindungen._")
    return _datei(paare, koerper)


def karte_lesen(md: str) -> dict | None:
    """Eine Kartendatei zuruecklesen.

    Ergebnis: ``frontmatter`` (dict), ``inhalt`` (der Formatteil, woertlich), ``content_json``
    (nur fuer Formate mit fester Grammatik, sonst ``None``), ``text`` (fuer Text-Karten und
    White Paper), ``nutzertext`` (unter der Grenzlinie) und ``stand_unveraendert`` (ob der
    verwaltete Teil noch zum gespeicherten ``stand`` passt). Die Verbindungen gelten aus dem
    Frontmatter, nicht aus den Links im Text."""
    if not isinstance(md, str):
        return None
    md = md.replace("\r\n", "\n")
    fm = frontmatter_lesen(md)
    if fm is None:
        return None
    verwaltet = _verwaltet(md)
    ende = verwaltet.find("\n---\n", 3)
    koerper = verwaltet[ende + 5:] if ende >= 0 else ""
    if koerper.startswith("\n"):
        koerper = koerper[1:]
    if koerper.startswith("# "):
        nl = koerper.find("\n")
        koerper = koerper[nl + 1:] if nl >= 0 else ""
        if koerper.startswith("\n"):
            koerper = koerper[1:]
    j = koerper.rfind("\n\n## Verbindungen\n")
    inhalt = koerper[:j] if j >= 0 else koerper.rstrip("\n")
    typ, fmt = fm.get("typ"), fm.get("format")
    if typ == "white_paper":
        k = inhalt.rfind("\n\n## Quellen\n")
        inhalt = inhalt[:k] if k >= 0 else inhalt
    content_json = md_zu_format(inhalt, fmt) if typ == "karte" and isinstance(fmt, str) else None
    return {
        "frontmatter": fm,
        "inhalt": inhalt,
        "content_json": content_json,
        "text": inhalt if typ == "white_paper" or fmt == "text" else None,
        "nutzertext": user_content_below_fence(md),
        "stand_unveraendert": stand_aus_md(md) == fm.get("stand"),
    }


def _natuerlich(titel: Any) -> list:
    """Sortierschluessel, bei dem "2 von 12" vor "10 von 12" steht."""
    t = titel if isinstance(titel, str) else ""
    return [(0, int(s), "") if s.isdigit() else (1, 0, s.casefold()) for s in re.split(r"(\d+)", t) if s]


def _wurzeln(bubble: Any) -> list[str]:
    meta = _metadaten(bubble)
    if "wurzeln" in meta:
        return _kennungen(meta.get("wurzeln"))
    return _kennungen(meta.get("wurzel"))


def bubble_zu_md(bubble: Any, karten: Any) -> str:
    """``_overview.md`` einer Bubble: Frontmatter, ``# Titel``, Beschreibung, Wurzeln, Karten
    und White Paper als ``[[Links]]`` (die Kanten im Rowboat-Graphen), Grenzlinie."""
    karten = list(karten or [])
    nach_id = {str(_feld(k, "id")): k for k in karten}
    tags = _feld(bubble, "tags")
    if isinstance(tags, str):
        try:
            tags = json.loads(tags)
        except ValueError:
            tags = [tags]
    wurzeln = _wurzeln(bubble)
    paare: list[tuple[str, Any]] = [
        ("idea_id", str(_feld(bubble, "id"))),
        ("typ", "bubble"),
        ("title", _feld(bubble, "title") or ""),
        ("status", _feld(bubble, "status") or ""),
        ("tags", [_text(t) for t in _liste(tags)]),
        ("wurzeln", wurzeln),
        ("quelle", "vibemind"),
    ]
    teile = [f"# {_h1(_feld(bubble, 'title'))}"]
    beschreibung = _feld(bubble, "description")
    if isinstance(beschreibung, str) and beschreibung.strip():
        teile.append(beschreibung.strip("\n"))
    if wurzeln:
        teile.append("## Wurzeln\n" + "\n".join(_link_zeile(w, nach_id) for w in wurzeln))
    sortiert = sorted(karten, key=lambda k: (_natuerlich(_feld(k, "title")), str(_feld(k, "id"))))
    gewoehnlich = [k for k in sortiert if not ist_white_paper(k)]
    papiere = [k for k in sortiert if ist_white_paper(k)]

    def etikett(k: Any) -> str:
        fmt = _karten_format(k)
        return {"text": "Text", "unbekannt": "unbekanntes Format"}.get(
            fmt, ETIKETTEN.get(basis_format(fmt) or "", fmt))

    teile.append("## Karten\n" + ("\n".join(f"- [[{_link_ziel(k)}]] · {_zeile(etikett(k))}" for k in gewoehnlich)
                                   or "_Noch keine Karten._"))
    if papiere:
        teile.append("## White Paper\n" + "\n".join(f"- [[{_link_ziel(k)}]]" for k in papiere))
    return _datei(paare, "\n\n".join(teile))
