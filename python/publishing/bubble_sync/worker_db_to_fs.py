"""Worker A — DB to Filesystem sync for bubbles (public.ideas -> .md vault).

Drains public.ideas_sync_outbox (rows the trigger emitted on every ideas
change), and for each affected bubble re-publishes its .md folder via the
existing IdeasPublisher.publish_bubble (which already renders id-stamped
frontmatter + user fence — Phase 1). After writing, it records each file's
content-hash into the SHARED .bubble_sync_hashes.json so Worker B recognises
the write as an echo (no bounce-back).

Why reuse publish_bubble instead of a bespoke renderer: it is the single source
of truth for the .md layout (overview + per-idea files + pruning) and is already
deterministic/byte-stable (verified Phase 1). Worker A just makes it event-driven.

Loop/echo prevention: hash-store is shared with Worker B; Worker B skips a file
whose hash matches what Worker A just stored.

Kill-switch: VIBEMIND_BUBBLE_SYNC_ENABLED (default off).

Ziel (Stufe 1b-1, Rowboat-Abgleich): VIBEMIND_BUBBLE_SYNC_ZIEL
  - ``pc`` (Standard, auch ohne Variable): der alte Weg (publish_bubble in die PC-Kopie
    ``~/.rowboat/knowledge``), unveraendert. Nach Merge und Neustart aendert sich also von
    selbst nichts; der Kern wird nur bei ausdruecklichem ``ZIEL=kern`` ueberhaupt angesprochen.
  - ``kern`` (nur ausdruecklich): direkt in den Kern der eingebetteten Rowboat-App ueber
    ``rowboat_kern.RowboatKern`` (``POST /rpc/workspace:*``, Ziel und Schluessel aus der
    Fern-Datei). Darstellung mit ``darstellung.py``: Ordner ``VibeMind - {Titel} ~{kurz}``,
    ``_overview.md`` und je Karte ``{Titel} ~{kurz}.md``. Je betroffener Bubble wird ihr Ordner
    ganz abgeglichen (``_bubble_im_kern``): Zuordnung immer ueber die Kennung (Name bzw.
    ``idea_id``/``canvas_node_id`` im Frontmatter), nie ueber den Titel; neuer Titel ->
    umbenennen; vor dem Schreiben lesen, unveraenderter ``stand`` -> nicht schreiben; schreiben
    mit ``expectedEtag``, bei Konflikt die Datei ueberspringen (Konfliktregel erst in Stufe 2);
    Nutzertext unter der Grenzlinie bleibt; geloeschte Karte/Bubble -> Rowboat-Papierkorb.
    Die Hash-Datei wird auf diesem Weg nicht geschrieben (Echo-Erkennung ueber ``stand``).
Trockenlauf: VIBEMIND_BUBBLE_SYNC_DRY_RUN=1 - auf dem Kern-Weg nur lesen und protokollieren, was
geschrieben/umbenannt/in den Papierkorb gelegt wuerde; Outbox-Zeilen bleiben offen.

CLI:  python -m publishing.bubble_sync.worker_db_to_fs [--once]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import signal
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any, Callable

from . import _db
from . import darstellung as dar
from . import rowboat_kern as rk

VAULT_DIR = Path(os.environ.get(
    "BUBBLE_VAULT_DIR",
    str(Path.home() / ".rowboat" / "knowledge" / "Projects"),
))
HASH_STORE = Path(os.environ.get(
    "BUBBLE_HASH_STORE",
    str(Path.home() / ".rowboat" / "knowledge" / ".bubble_sync_hashes.json"),
))
POLL_FALLBACK_SEC = int(os.environ.get("BUBBLE_DB_POLL_SEC", "5"))
ENABLED = os.environ.get("VIBEMIND_BUBBLE_SYNC_ENABLED", "0") in ("1", "true", "True")
BATCH = 50

_shutdown = False


def _on_sigterm(signum, frame):
    global _shutdown
    _shutdown = True
    print("[worker_a] received signal, will exit", flush=True)


signal.signal(signal.SIGINT, _on_sigterm)
signal.signal(signal.SIGTERM, _on_sigterm)


def _load_hash_store() -> dict:
    if HASH_STORE.exists():
        try:
            return json.loads(HASH_STORE.read_text())
        except Exception:
            pass
    return {}


def _save_hash_store(store: dict) -> None:
    HASH_STORE.parent.mkdir(parents=True, exist_ok=True)
    tmp = HASH_STORE.with_suffix(".tmp")
    tmp.write_text(json.dumps(store, indent=2, sort_keys=True))
    tmp.replace(HASH_STORE)


def _content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _safe_filename(title: str) -> str:
    import re
    name = re.sub(r'[<>:"/\\|?*]', "", title or "").strip()
    return name or "Untitled"


def _record_folder_hashes(bubble_title: str, hash_store: dict) -> int:
    """After publish_bubble wrote the folder, store every .md's hash so Worker B
    sees them as echoes (= our own write, don't re-apply to DB)."""
    folder = VAULT_DIR / f"VibeMind - {_safe_filename(bubble_title)}"
    n = 0
    if folder.is_dir():
        for f in folder.glob("*.md"):
            try:
                hash_store[str(f)] = _content_hash(f.read_text(encoding="utf-8"))
                n += 1
            except Exception:
                pass
    return n


def _republish_bubbles(by_bubble: dict[str, list], container: str, hash_store: dict,
                       label: str) -> list:
    """Jede betroffene Bubble einmal abgleichen - je nach VIBEMIND_BUBBLE_SYNC_ZIEL auf dem alten
    Weg in die PC-Kopie (Standard) oder, nur bei ausdruecklichem ``kern``, in den Kern. Rueckgabe
    wie bisher: die Outbox-Zeilen, deren Bubble wirklich fertig wurde."""
    if _ziel() == "pc":
        return _republish_bubbles_pc(by_bubble, container, hash_store, label)
    return _bubbles_in_kern(by_bubble, container, label)


def _republish_bubbles_pc(by_bubble: dict[str, list], container: str, hash_store: dict,
                          label: str) -> list:
    """Alter Weg (Standard; VIBEMIND_BUBBLE_SYNC_ZIEL leer oder pc). Re-publish each unique bubble once (covers ALL its ideas AND canvas nodes —
    publish_bubble renders both into the one folder). Returns the flat list of
    outbox row-ids whose bubble ACTUALLY published successfully — the caller
    must mark ONLY these applied in their table. A bubble whose repo.get() or
    publish_bubble() raised is skipped (its ids are NOT added), so the caller
    leaves its outbox rows unapplied for the next drain to retry.
    Shared by the ideas- and canvas-outbox drains so a bubble touched by both in
    one cycle is published only once (de-dup happens in the merged by_bubble map)."""
    from data import IdeasRepository
    from publishing.ideas_publisher import IdeasPublisher
    repo = IdeasRepository()
    pub = IdeasPublisher()

    applied_ids: list = []
    for bubble_id, ids in by_bubble.items():
        try:
            bub = repo.get(bubble_id)
            if bub:
                pub.publish_bubble(bubble_id)
                cnt = _record_folder_hashes(bub.title or "", hash_store)
                print(f"[worker_a] re-published bubble={bubble_id} ({cnt} .md hashed) [{label}]",
                      flush=True)
            else:
                print(f"[worker_a] bubble {bubble_id} not in DB (deleted) — skipping render", flush=True)
            applied_ids.extend(ids)
        except Exception as e:
            print(f"[worker_a] publish bubble={bubble_id} ERROR: {_fehler_kurz(e)}", flush=True)
    return applied_ids


# ── Ziel: Kern der eingebetteten Rowboat-App (Stufe 1b-1) ────────────────────

ZIEL_ENV = "VIBEMIND_BUBBLE_SYNC_ZIEL"
DRY_RUN_ENV = "VIBEMIND_BUBBLE_SYNC_DRY_RUN"
PROJEKTE = rk.PROJEKTE
UEBERSICHT = "_overview.md"
PRAEFIX = "VibeMind - "
GESCHUETZT = "VibeMind - TODO "      # alte TODO-Ordner ohne Kennung im Namen: nie anfassen

_trocken_gesehen: set = set()        # Outbox-Zeilen, die ein Trockenlauf schon gezeigt hat


def _ziel() -> str:
    """``pc`` (Standard, auch ohne Variable) oder ``kern`` (nur ausdruecklich); zur Laufzeit gelesen.

    Am echten Kern darf ohne ausdrueckliches Ja nichts laufen - deshalb ist der Kern-Weg nie der
    Rueckfall. Unbekannter Wert -> Fehler, nicht raten."""
    wert = os.environ.get(ZIEL_ENV, "").strip().lower() or "pc"
    if wert not in ("kern", "pc"):
        raise ValueError(f"{ZIEL_ENV}={wert!r} unbekannt (erlaubt: kern, pc)")
    return wert


def _trockenlauf() -> bool:
    return os.environ.get(DRY_RUN_ENV, "0") in ("1", "true", "True")


def _log(text: str) -> None:
    print(f"[worker_a] {text}", flush=True)


# Regel fuers Protokoll: keine Titel - nur Kurzkennungen, Fehlertyp, HTTP-Status und feste Woerter.
# Ausnahmen aus rowboat_kern/darstellung koennen Pfade (mit Bubble- und Kartentiteln) oder die
# Meldung des Kerns tragen, deshalb kommt ihr Text nie ins Protokoll.

def _fehler_kurz(exc: BaseException) -> str:
    """Titelfreie Kurzform einer Ausnahme: der Klassenname, bei ``KernAntwortFehler`` dazu der
    HTTP-Status. ``EtagKonflikt``/``ZielBelegt`` und Netzfehler nur der Typ. Nie ``str(exc)``."""
    name = type(exc).__name__
    if isinstance(exc, (rk.EtagKonflikt, rk.ZielBelegt)):
        return name
    if isinstance(exc, rk.KernAntwortFehler) and isinstance(exc.status, int):
        return f"{name} {exc.status}"
    return name


# Form einer echten Kurzkennung: ``darstellung.kurzkennung`` einer UUID (Kleinbuchstaben, ohne
# Bindestriche) - genau KURZ_LAENGE Hex-Zeichen. Eine Marke anderer Form (``Notiz ~Tom``) kann ein
# Stueck eines frei gewaehlten Namens sein und kommt deshalb nicht ins Protokoll.
_KURZ_FORM = re.compile(r"[0-9a-f]{%d}" % dar.KURZ_LAENGE)


def _pfad_kurz(pfad: str) -> str:
    """Pfad unter ``knowledge/Projects`` ohne Titel: je Teil nur die Kurzkennung aus dem Namen
    (``Ordner ~abcd1234/Datei ~ef567890``), ``_overview.md`` bleibt, sonst ``ohne Kennung`` - auch
    bei einer Marke, die nicht die Form einer Kurzkennung hat."""
    rest = pfad[len(PROJEKTE) + 1:] if pfad.startswith(PROJEKTE + "/") else pfad
    teile = rest.split("/")
    aus: list[str] = []
    for i, teil in enumerate(teile):
        if teil == UEBERSICHT:
            aus.append(UEBERSICHT)
            continue
        art = "Datei" if i == len(teile) - 1 and teil.endswith(".md") else "Ordner"
        marke = dar.kennung_aus_name(teil)
        echt = marke is not None and _KURZ_FORM.fullmatch(marke)
        aus.append(f"{art} ~{marke}" if echt else f"{art} ohne Kennung")
    return "/".join(aus)


def _sicher(pfad: str) -> bool:
    """Besteht der Pfad die Pruefung des Clients? Fremde Namen (``..``, Punkt am Ende ...) werden
    uebergangen statt die ganze Bubble scheitern zu lassen."""
    try:
        rk.pfad_pruefen(pfad)
        return True
    except rk.PfadAbgewiesen:
        return False


def _ganzer_kern(exc: Exception) -> bool:
    """Haengt der Fehler am ganzen Kern (Netz, Schluessel) statt an einer Datei? Dann nicht als
    "Ordner ohne Kennung" weitermachen, sondern abbrechen - die Outbox-Zeilen bleiben offen."""
    return isinstance(exc, rk.KernNichtErreichbar) or (
        isinstance(exc, rk.KernAntwortFehler) and exc.status in (401, 403))


def _bubble_daten(bubble_id: str, container: str | None) -> tuple[dict, list, list] | None:
    """(bubble, karten, kanten) aus der DB (psql wie die Outbox), ``None``, wenn die Bubble fehlt.

    Kanten: alle ausgehenden der Karten dieser Bubble (Ziele ausserhalb zeigt die Darstellung als
    "nicht in dieser Bubble")."""
    p = {"b": str(bubble_id)}
    bubble = _db.query_one(
        "SELECT id, title, description, status, tags, metadata FROM public.ideas WHERE id = %(b)s",
        p, container=container)
    if not bubble:
        return None
    karten = _db.query_via_docker(
        "SELECT id, node_type, title, content, linked_idea_id, metadata, content_json "
        "FROM public.canvas_nodes WHERE linked_idea_id = %(b)s ORDER BY id", p, container=container)
    kanten = _db.query_via_docker(
        "SELECT e.id, e.from_node_id, e.to_node_id, e.edge_type FROM public.canvas_edges e "
        "JOIN public.canvas_nodes n ON n.id = e.from_node_id "
        "WHERE n.linked_idea_id = %(b)s ORDER BY e.id", p, container=container)
    return bubble, karten, kanten


# Fuer Tests austauschbar: baut den Client aus der Fern-Datei.
_kern_bauen: Callable[[], rk.RowboatKern] = rk.RowboatKern.aus_fern_datei


class _Ordnerkarte:
    """Welche Bubble-Ordner liegen unter knowledge/Projects im Kern? Je Durchlauf einmal gelesen.

    Ein Ordner gehoert zu einer Bubble, wenn ``idea_id`` in seiner ``_overview.md`` ihre Kennung
    ist. Gelesen werden nur Ordner mit passender Kurzkennung im Namen und alte Ordner ohne
    Kennung im Namen (die der Umzug noch nicht umbenannt hat) - alte ``VibeMind - TODO ``-Ordner
    nie."""

    def __init__(self, kern: rk.RowboatKern):
        self.kern = kern
        self._namen: list[str] | None = None
        self._idee: dict[str, str | None] = {}

    def namen(self) -> list[str]:
        if self._namen is None:
            self._namen = sorted(e["name"] for e in self.kern.liste(PROJEKTE) if e["kind"] == "dir")
        return self._namen

    def belegt(self, name: str) -> bool:
        return name in self.namen()

    def idea_id(self, name: str) -> str | None:
        """Kennung aus ``_overview.md``; ``None``, wenn keine lesbar ist. Ein Lesefehler gilt nur
        fuer diesen Ordner: er wird gemeldet (ohne Titel) und der Ordner zaehlt als ohne Kennung."""
        if name not in self._idee:
            pfad = f"{PROJEKTE}/{name}/{UEBERSICHT}"
            if not _sicher(pfad):                       # z. B. ".." im Namen: nie anfassen
                self._idee[name] = None
                return None
            try:
                gelesen = self.kern.lesen(pfad)
                fm = dar.frontmatter_lesen(gelesen[0]) if gelesen else None
            except (rk.KernFehler, ValueError) as exc:
                if _ganzer_kern(exc):
                    raise
                marke = dar.kennung_aus_name(name)
                wer = f"Ordner ~{marke}" if marke else "Ordner ohne lesbare Kennung"
                _log(f"{wer}: {UEBERSICHT} nicht lesbar ({type(exc).__name__}) - zaehlt als ohne Kennung")
                fm = None
            wert = fm.get("idea_id") if fm else None
            self._idee[name] = wert if isinstance(wert, str) and wert else None
        return self._idee[name]

    def ordner_fuer(self, bubble_id: str) -> list[str]:
        kurz = dar.kurzkennung(bubble_id)
        treffer = []
        for name in self.namen():
            if not name.startswith(PRAEFIX):
                continue
            marke = dar.kennung_aus_name(name)
            if marke is None and name.startswith(GESCHUETZT):
                continue
            if (marke == kurz or marke is None) and self.idea_id(name) == str(bubble_id):
                treffer.append(name)
        return treffer

    def umbenannt(self, von: str, nach: str) -> None:
        namen = self.namen()
        if von in namen:
            namen.remove(von)
        namen.append(nach)
        namen.sort()
        self._idee[nach] = self._idee.pop(von, None)

    def angelegt(self, name: str, bubble_id: str) -> None:
        if name not in self.namen():
            self.namen().append(name)
            self.namen().sort()
        self._idee[name] = bubble_id

    def entfernt(self, name: str) -> None:
        if name in self.namen():
            self.namen().remove(name)
        self._idee.pop(name, None)


def _tun(trocken: bool, zahlen: Counter, art: str, text: str, aktion: Callable[[], Any]) -> None:
    """Eine Aenderung im Kern ausfuehren oder im Trockenlauf nur ansagen. ``text`` geht ins
    Protokoll - also ohne Titel (Pfade nur ueber ``_pfad_kurz``)."""
    if trocken:
        _log(f"TROCKEN wuerde {art}: {text}")
    else:
        aktion()
        _log(f"{art}: {text}")
    zahlen[art] += 1


def _stand(md: str | None) -> str | None:
    fm = dar.frontmatter_lesen(md) if md else None
    wert = fm.get("stand") if fm else None
    return wert if isinstance(wert, str) else None


def _datei_abgleichen(kern: rk.RowboatKern, pfad: str, neu: str, alt: tuple[str, str] | None,
                      trocken: bool, zahlen: Counter) -> None:
    """Eine Datei schreiben, wenn sich der verwaltete Teil geaendert hat; Nutzertext bleibt."""
    if alt is None:
        _tun(trocken, zahlen, "neu", _pfad_kurz(pfad), lambda: kern.schreiben(pfad, neu))
        return
    alt_text, etag = alt
    if _stand(alt_text) is not None and _stand(alt_text) == _stand(neu):
        zahlen["unveraendert"] += 1
        return
    try:
        text = dar.zusammenfuehren(alt_text, neu)
    except ValueError as exc:
        _log(f"uebersprungen {_pfad_kurz(pfad)}: ohne Grenzlinie, Nutzertext nicht abgrenzbar "
             f"({_fehler_kurz(exc)})")
        zahlen["uebersprungen"] += 1
        return
    try:
        _tun(trocken, zahlen, "geschrieben", _pfad_kurz(pfad),
             lambda: kern.schreiben(pfad, text, erwartet_etag=etag))
    except rk.EtagKonflikt:
        zahlen["geschrieben"] -= 1
        zahlen["konflikt"] += 1
        _log(f"Konflikt {_pfad_kurz(pfad)}: seit dem Lesen geaendert - uebersprungen "
             f"(Konfliktregel kommt in Stufe 2)")


def _bubble_im_kern(kern: rk.RowboatKern, bubble_id: str, daten: tuple | None, karte: _Ordnerkarte,
                    trocken: bool = False, ordner: list[str] | None = None) -> Counter:
    """Den Ordner einer Bubble im Kern auf den Stand der DB bringen.

    ``daten`` = (bubble, karten, kanten) oder ``None`` (Bubble geloescht -> Ordner in den
    Papierkorb). ``ordner`` legt die vorhandenen Ordner der Bubble fest (Umzug), sonst sucht
    ``karte`` sie. Reihenfolge: erst Ordner und Karten-Dateien umbenennen (der Kern schreibt dabei
    Wiki-Links anderer Dateien um), danach alles frisch lesen und schreiben - so passen die etags."""
    zahlen: Counter = Counter()
    bubble_id = str(bubble_id)
    vorhanden = list(ordner) if ordner is not None else karte.ordner_fuer(bubble_id)
    if daten is None:
        for name in vorhanden:
            pfad = f"{PROJEKTE}/{name}"
            _tun(trocken, zahlen, "Papierkorb", f"{_pfad_kurz(pfad)} (Bubble geloescht)",
                 lambda p=pfad: kern.in_papierkorb(p))
            if not trocken:
                karte.entfernt(name)
        return zahlen

    bubble, karten, kanten = daten
    soll_name = dar.ordner_name(bubble)
    soll = f"{PROJEKTE}/{soll_name}"
    if not _sicher(f"{soll}/{UEBERSICHT}"):
        _log(f"uebersprungen Bubble ~{dar.kurzkennung(bubble_id)}: Ordnername nicht sicher")
        zahlen["uebersprungen"] += 1
        return zahlen
    if soll_name in vorhanden:
        ist_name: str | None = soll_name
    elif vorhanden:
        ist_name = vorhanden[0]
        if karte.belegt(soll_name):
            _log(f"uebersprungen Bubble ~{dar.kurzkennung(bubble_id)}: {_pfad_kurz(soll)} gibt es "
                 f"schon, gehoert aber nicht zu ihr - {_pfad_kurz(f'{PROJEKTE}/{ist_name}')} bleibt")
            zahlen["uebersprungen"] += 1
            return zahlen
        _tun(trocken, zahlen, "umbenannt", f"{_pfad_kurz(f'{PROJEKTE}/{ist_name}')} -> {_pfad_kurz(soll)}",
             lambda: kern.umbenennen(f"{PROJEKTE}/{ist_name}", soll))
        if not trocken:
            karte.umbenannt(ist_name, soll_name)
            ist_name = soll_name
    elif karte.belegt(soll_name):
        # Den Soll-Ordner gibt es, er ist ihr aber nicht ueber die Kennung zuzuordnen (kaputte oder
        # fehlende _overview.md, fremde Kennung): nichts hineinschreiben, sonst ginge Nutzertext
        # verloren (ohne etag wird ueberschrieben).
        _log(f"uebersprungen Bubble ~{dar.kurzkennung(bubble_id)}: ein Ordner mit ihrem Namen ist "
             f"schon da, aber ohne lesbare Kennung dieser Bubble - bleibt unberuehrt")
        zahlen["uebersprungen"] += 1
        return zahlen
    else:
        ist_name = None
    for name in vorhanden:
        if name not in (ist_name, soll_name):
            _log(f"Doppel unberuehrt: {_pfad_kurz(f'{PROJEKTE}/{name}')} gehoert auch zu Bubble "
                 f"~{dar.kurzkennung(bubble_id)}")
            zahlen["doppel"] += 1
    ist = f"{PROJEKTE}/{ist_name}" if ist_name else None

    nach_id = {str(dar._feld(k, "id")): k for k in karten}
    soll_datei = {kid: dar.karten_datei(k) for kid, k in nach_id.items()}
    soll_namen = set(soll_datei.values())

    def dateien() -> list[str]:
        if ist is None:
            return []
        namen = []
        for e in kern.liste(ist):
            n = e["name"]
            if e["kind"] != "file" or not n.endswith(".md") or n.startswith("_"):
                continue
            if not _sicher(f"{ist}/{n}"):
                _log(f"unberuehrt {_pfad_kurz(f'{ist}/{n}')}: Name nicht sicher ansprechbar")
                continue
            namen.append(n)
        return sorted(namen)

    # 1) Karten-Dateien mit altem Namen (Titel geaendert, alte Namen ohne Kennung) umbenennen.
    namen = dateien()
    umbenannt: dict[str, str] = {}
    for name in namen:
        if name in soll_namen:
            continue
        gelesen = kern.lesen(f"{ist}/{name}")
        fm = dar.frontmatter_lesen(gelesen[0]) if gelesen else None
        kid = fm.get("canvas_node_id") if fm else None
        if not isinstance(kid, str) or kid not in nach_id:
            continue
        ziel = soll_datei[kid]
        if ziel in namen or ziel in umbenannt.values():
            _log(f"Doppel unberuehrt: {_pfad_kurz(f'{ist}/{name}')} (Karte ~{dar.kurzkennung(kid)} "
                 f"hat schon {_pfad_kurz(f'{ist}/{ziel}')})")
            zahlen["doppel"] += 1
            continue
        try:
            _tun(trocken, zahlen, "umbenannt",
                 f"{_pfad_kurz(f'{ist}/{name}')} -> {_pfad_kurz(f'{ist}/{ziel}')}",
                 lambda von=f"{ist}/{name}", nach=f"{ist}/{ziel}": kern.umbenennen(von, nach))
        except rk.ZielBelegt:
            zahlen["umbenannt"] -= 1
            zahlen["uebersprungen"] += 1
            _log(f"uebersprungen {_pfad_kurz(f'{ist}/{name}')}: {_pfad_kurz(f'{ist}/{ziel}')} ist belegt")
            continue
        umbenannt[name] = ziel
    if umbenannt and not trocken:
        namen = dateien()
        umbenannt = {}

    # 2) Alles frisch lesen: welche Datei gehoert zu welcher Karte (canvas_node_id im Frontmatter)?
    alt_nach_id: dict[str, tuple[str, str]] = {}
    belegte_namen: set[str] = set()
    weg: list[str] = []
    for name in namen:
        belegte_namen.add(umbenannt.get(name, name))
        gelesen = kern.lesen(f"{ist}/{name}")
        if gelesen is None:
            continue
        fm = dar.frontmatter_lesen(gelesen[0]) or {}
        kid = fm.get("canvas_node_id")
        if not isinstance(kid, str) or not kid:
            continue                                    # keine Karte von uns: unberuehrt
        if kid not in nach_id:
            weg.append(name)
        elif kid not in alt_nach_id and umbenannt.get(name, name) == soll_datei[kid]:
            alt_nach_id[kid] = gelesen
        # sonst: Doppel derselben Karte (oben gemeldet) - unberuehrt

    # 3) Uebersicht zuerst - sie macht den Ordner der Bubble zuordenbar.
    alt_ov = kern.lesen(f"{ist}/{UEBERSICHT}") if ist else None
    _datei_abgleichen(kern, f"{soll}/{UEBERSICHT}", dar.bubble_zu_md(bubble, karten), alt_ov,
                      trocken, zahlen)
    if ist is None and not trocken:
        karte.angelegt(soll_name, bubble_id)

    # 4) Karten schreiben (gleiche Titel -> verschiedene Dateien dank Kurzkennung).
    for kid in sorted(nach_id):
        name = soll_datei[kid]
        pfad = f"{soll}/{name}"
        alt = alt_nach_id.get(kid)
        if alt is None and name in belegte_namen:
            _log(f"uebersprungen {_pfad_kurz(pfad)}: Name belegt von einer Datei ohne diese Karte")
            zahlen["uebersprungen"] += 1
            continue
        if not _sicher(pfad):
            _log(f"uebersprungen Karte ~{dar.kurzkennung(kid)}: Dateiname nicht sicher")
            zahlen["uebersprungen"] += 1
            continue
        _datei_abgleichen(kern, pfad, dar.karte_zu_md(nach_id[kid], kanten, nach_id), alt, trocken, zahlen)

    # 5) Karten, die es in der DB nicht mehr gibt -> Papierkorb.
    if weg and not karten:
        _log(f"Sicherung: die DB nennt fuer Bubble ~{dar.kurzkennung(bubble_id)} keine Karten, "
             f"{len(weg)} Karten-Datei(en) in {_pfad_kurz(ist or '')} bleiben liegen - bitte von "
             f"Hand pruefen")
        zahlen["uebersprungen"] += len(weg)
    else:
        for name in weg:
            pfad = f"{ist}/{name}"
            _tun(trocken, zahlen, "Papierkorb", f"{_pfad_kurz(pfad)} (Karte geloescht)",
                 lambda p=pfad: kern.in_papierkorb(p))
    return zahlen


def _bubbles_in_kern(by_bubble: dict[str, list], container: str, label: str,
                     kern: rk.RowboatKern | None = None) -> list:
    """Kern-Weg von ``_republish_bubbles``: jede Bubble einmal ganz abgleichen."""
    trocken = _trockenlauf()
    try:
        kern = kern or _kern_bauen()
    except rk.KernFehler as exc:
        _log(f"Kern nicht nutzbar - nichts geschrieben, Outbox bleibt offen: {_fehler_kurz(exc)}")
        return []
    karte = _Ordnerkarte(kern)
    applied_ids: list = []
    for bubble_id, ids in by_bubble.items():
        try:
            daten = _bubble_daten(bubble_id, container)
            zahlen = _bubble_im_kern(kern, bubble_id, daten, karte, trocken=trocken)
            kurz = ", ".join(f"{k} {v}" for k, v in sorted(zahlen.items()) if v) or "nichts zu tun"
            _log(f"{'TROCKEN ' if trocken else ''}Bubble ~{dar.kurzkennung(bubble_id)} im Kern "
                 f"{kern.anzeige}: {kurz} [{label}]")
            applied_ids.extend(ids)
        except Exception as e:  # noqa: BLE001 - eine Bubble darf die anderen nicht aufhalten
            _log(f"Bubble ~{dar.kurzkennung(bubble_id)} FEHLER: {_fehler_kurz(e)}")
    return applied_ids


def drain_outbox(container: str, hash_store: dict) -> int:
    """Drain BOTH the ideas- and canvas-sync outboxes in one pass, collapse to a
    SINGLE set of affected bubbles, and re-publish each bubble once. This is the
    de-dup that prevents a double render when a bubble has both an ideas change
    and a canvas change in the same cycle (Risk R6)."""
    idea_rows = _db.query_via_docker(
        "SELECT id, idea_id, bubble_id, operation FROM public.ideas_sync_outbox "
        f"WHERE applied_at IS NULL ORDER BY emitted_at LIMIT {BATCH}",
        container=container,
    )
    canvas_rows = _db.query_via_docker(
        "SELECT id, node_id, bubble_id, operation FROM public.canvas_sync_outbox "
        f"WHERE applied_at IS NULL ORDER BY emitted_at LIMIT {BATCH}",
        container=container,
    )
    if not idea_rows and not canvas_rows:
        return 0

    # Trockenlauf auf dem Kern-Weg: nur ansagen, nichts als erledigt markieren - und jede Zeile
    # nur einmal je Prozess zeigen (sie bleibt offen und kaeme sonst alle paar Sekunden wieder).
    trocken = _ziel() == "kern" and _trockenlauf()
    if trocken:
        idea_rows = [r for r in idea_rows if r["id"] not in _trocken_gesehen]
        canvas_rows = [r for r in canvas_rows if r["id"] not in _trocken_gesehen]
        _trocken_gesehen.update(r["id"] for r in idea_rows)
        _trocken_gesehen.update(r["id"] for r in canvas_rows)
        if not idea_rows and not canvas_rows:
            return 0

    # Merge BOTH outboxes onto the bubble key (de-dup), tracking which table each
    # row-id came from so we mark them applied in the right table afterwards.
    # by_bubble keeps the REAL row-ids per bubble (not a placeholder) so a
    # failed publish can be traced back to exactly the rows it covers — see the
    # applied/failed split below (fixed 2026-09-17, see CHANGELOG note).
    by_bubble: dict[str, list] = {}
    idea_ids: list[str] = []
    canvas_ids: list[str] = []
    for r in idea_rows:
        by_bubble.setdefault(r["bubble_id"], []).append(r["id"])
        idea_ids.append(r["id"])
    for r in canvas_rows:
        by_bubble.setdefault(r["bubble_id"], []).append(r["id"])
        canvas_ids.append(r["id"])

    # applied_ids is the flat list of outbox row-ids whose bubble ACTUALLY
    # published (see _republish_bubbles: a raised exception skips the
    # `applied_ids.extend(ids)` for that bubble). Only THOSE rows may be
    # marked applied — a row whose bubble failed must stay `applied_at IS
    # NULL` so the next drain retries it.
    #
    # Bug fixed 2026-09-17: this return value used to be discarded entirely,
    # and drain_outbox marked every row in idea_ids/canvas_ids applied
    # unconditionally — including rows whose publish_bubble() call had just
    # raised. That silently marked 53 rows "synced" (3 canvas + 50 ideas,
    # 2026-09-16T23:19:19Z) while zero files were written, because every
    # publish attempt in that run failed with a network timeout. See
    # docs/operations/2026-09-16-bubble-sync-dauerbetrieb.md for the incident
    # and the reversal of those 53 rows.
    applied_ids = _republish_bubbles(by_bubble, container, hash_store, label="ideas+canvas")
    if trocken:
        print(f"[worker_a] TROCKENLAUF: {len(idea_ids) + len(canvas_ids)} outbox row(s) "
              f"gezeigt, NICHT als erledigt markiert", flush=True)
        return 0
    if hash_store:
        _save_hash_store(hash_store)

    applied_set = set(applied_ids)
    applied_idea_ids = [i for i in idea_ids if i in applied_set]
    applied_canvas_ids = [i for i in canvas_ids if i in applied_set]
    skipped = (len(idea_ids) - len(applied_idea_ids)) + (len(canvas_ids) - len(applied_canvas_ids))
    if skipped:
        print(f"[worker_a] {skipped} outbox row(s) NOT marked applied "
              f"(publish failed) — will retry next drain", flush=True)

    if applied_idea_ids:
        id_array = ",".join(f"'{i}'::uuid" for i in applied_idea_ids)
        _db.execute_via_docker(
            f"SELECT public.mark_ideas_outbox_applied(ARRAY[{id_array}])",
            container=container,
        )
    if applied_canvas_ids:
        id_array = ",".join(f"'{i}'::uuid" for i in applied_canvas_ids)
        _db.execute_via_docker(
            f"SELECT public.mark_canvas_outbox_applied(ARRAY[{id_array}])",
            container=container,
        )
    return len(applied_idea_ids) + len(applied_canvas_ids)


def listen_forever(container: str) -> None:
    hash_store = _load_hash_store()
    print(f"[worker_a] initial drain…", flush=True)
    try:
        n = drain_outbox(container, hash_store)
        print(f"[worker_a] initial drain applied {n} events", flush=True)
    except Exception as e:
        print(f"[worker_a] initial drain error: {_fehler_kurz(e)}", flush=True)
    while not _shutdown:
        time.sleep(min(POLL_FALLBACK_SEC, 5))
        if _shutdown:
            break
        try:
            drain_outbox(container, hash_store)
        except Exception as e:
            print(f"[worker_a] drain error: {_fehler_kurz(e)}", flush=True)


def _main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    p = argparse.ArgumentParser(description="Bubble DB->FS sync worker")
    p.add_argument("--once", action="store_true", help="drain once and exit")
    args = p.parse_args()

    if not ENABLED:
        print("[worker_a] VIBEMIND_BUBBLE_SYNC_ENABLED not set — exiting (kill-switch).",
              flush=True)
        return 0
    container = _db.find_supabase_container()
    ziel = _ziel()
    wohin = f"vault={VAULT_DIR}" if ziel == "pc" else "Kern laut Fern-Datei"
    print(f"[worker_a] container={container[:12]} ziel={ziel} ({wohin}) "
          f"trocken={'ja' if ziel == 'kern' and _trockenlauf() else 'nein'}", flush=True)
    if args.once:
        hs = _load_hash_store()
        n = drain_outbox(container, hs)
        print(f"[worker_a] applied {n} events", flush=True)
        return 0
    listen_forever(container)
    return 0


if __name__ == "__main__":
    sys.exit(_main())
