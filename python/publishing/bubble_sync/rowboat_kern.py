"""Kleiner Client fuer den Kern der in VibeMind eingebetteten Rowboat-App (Arbeitsordner ``~/.rowboat``).

Bei ausdruecklichem ``VIBEMIND_BUBBLE_SYNC_ZIEL=kern`` schreibt Worker A die Ideen-Bubbles nicht in
die PC-Kopie ``~/.rowboat/knowledge`` (das bleibt der Standard), sondern direkt in den Kern, ueber
dessen HTTP-Schnittstelle ``POST /rpc/<channel>`` (Kanaele ``workspace:*``).
Ziel und Schluessel stehen in der Fern-Datei (``%LOCALAPPDATA%\\VibeMind\\rowboat-fern.json``,
Sonderpfad ``ROWBOAT_FERN_DATEI``) - derselbe Lader wie ``spaces/rowboat/scripts/start_desktop.py``
(``fern_datei_pfad``/``fern_ziel_laden``), nur dass eine FEHLENDE Datei hier ein Fehler ist: ohne
Fern-Datei ist der Kern unbekannt, und auf die PC-Kopie wird bewusst NICHT ausgewichen.

Form der Schnittstelle (Rowboat X, vibemind-os origin/master, ``spaces/rowboat/rowboat/apps/x/``):

- Anfrage: ``POST {url}/rpc/{channel}`` mit ``Content-Type: application/json`` (sonst 415,
  ``apps/server/src/router.ts`` isJsonContentType) und ``Authorization: Bearer <token>``
  (``apps/server/src/server.ts``, extractBearer/tokenMatches). Der Koerper ist das Anfrage-Objekt des
  Kanals aus ``packages/shared/src/ipc.ts`` (ca. Z. 195-303), z. B. ``workspace:writeFile``
  ``{"path", "data", "opts": {"encoding", "atomic", "mkdirp", "expectedEtag"}}``
  (``packages/shared/src/workspace.ts`` WriteFileOptions).
- Antwort bei Erfolg: HTTP 200, der Koerper ist DIREKT das Antwort-Objekt des Kanals (keine Huelle),
  ``router.ts``: ``c.json(ipc.validateResponse(channel, result))`` - z. B. readFile
  ``{"path", "encoding", "data", "stat", "etag"}``, writeFile ``{"path", "stat", "etag"}``,
  rename/remove/mkdir ``{"ok": true}``, exists ``{"exists": bool}``, readdir eine Liste von
  ``{"name", "path", "kind": "file"|"dir", "stat"?}``.
- Antwort bei Fehler: ``{"error": {"code", "message"}}`` mit 400 (``invalid_request``, auch
  ``issues``), 401 (``unauthorized``), 403 (``forbidden``: fremder Host oder Schluessel ohne
  Recht auf den Kanal), 404 (``unknown_channel``), 415 (``unsupported_media_type``) oder 500
  (``internal``: jede Ausnahme des Kerns, nur ihre ``message`` geht ueber die Leitung).
- etag ist ``"<Groesse>:<mtimeMs>"`` (``packages/core/src/filesystem/etag.ts`` computeEtag;
  ``packages/core/src/workspace/workspace.ts`` readFile ca. Z. 208). Ein Schreiben mit
  ``expectedEtag`` auf eine inzwischen geaenderte oder verschwundene Datei wirft
  ``EtagMismatchError`` -> 500 mit ``message`` "File was modified (ETag mismatch)" bzw.
  "File no longer exists (ETag mismatch)"; der Kern sagt selbst, die Marke "ETag mismatch" bleibe
  ueber IPC stabil (etag.ts). Daraus wird hier ``EtagKonflikt``.
- Eine fehlende Datei beim Lesen ist eine rohe Node-Ausnahme (``ENOENT: no such file ...``) -> 500.
- ``workspace:remove`` legt mit ``trash`` (Standard ``true``) in ``<Arbeitsordner>/.trash/
  <Zeitstempel>-<Name>`` ab (workspace.ts ca. Z. 387-413); endgueltig loescht nur ``trash: false``.
  Dieser Client schickt immer ausdruecklich ``trash: true`` und nie ``recursive``.
- ``workspace:rename`` mit ``overwrite: false`` wirft "Destination already exists" bei belegtem
  Ziel; nach dem Umbenennen einer ``knowledge/*.md`` schreibt der Kern Wiki-Links anderer Dateien
  auf den neuen Namen um (workspace.ts rename, rewriteWikiLinksForRenamedKnowledgeFile).
- Mit dem Besitzer-Schluessel (Inhalt von ``~/.rowboat/server-key`` am Kern) gilt ein Aufruf als
  menschlicher Schreibweg (``apps/server/src/core-deps.ts`` workspaceWrite); ein eingeschraenkter
  Schluessel (``scoped-keys.json``) darf nur die bei ihm eingetragenen Kanaele und keine
  geschuetzten Eintraege (config/, Schluessel, ...) - Pfade unter ``knowledge/`` gehoeren nicht dazu.

Pfade: nur unter ``knowledge/Projects/`` (siehe ``pfad_pruefen``). Der Kern prueft selbst nur
absolute Pfade und ``..`` (workspace.ts assertSafeRelPath); sein Arbeitsordner enthaelt aber
Schluessel und Zugangsdaten, deshalb hier eng (Vorbild: scripts/mcp_server_rowboat_ui.py _note_path).

Der Schluessel steht nie in Ausnahmen, Protokollen oder ``repr``.
"""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote, urlsplit

FERN_ENV = "ROWBOAT_FERN_DATEI"          # Test-/Sonderpfad fuer die Fern-Datei (wie start_desktop.py)
PROJEKTE = "knowledge/Projects"          # einziger Bereich, den dieser Client anfasst
ZEITLIMIT_SEK = 20.0                     # je Anfrage; kein Wiederholen in Schleife
MELDUNG_MAX = 300                        # so viel einer Kern-Meldung kommt in eine Ausnahme

# transport(url, koerper, kopfzeilen, zeitlimit) -> (HTTP-Status, Antwort-Koerper)
Transport = Callable[[str, bytes, dict, float], "tuple[int, bytes]"]


# ── Ausnahmen ────────────────────────────────────────────────────────────────

class KernFehler(RuntimeError):
    """Etwas mit dem Kern ging schief. Die Meldung enthaelt nie den Schluessel."""


class FernDateiFehler(KernFehler):
    """Fern-Datei fehlt oder ist unbrauchbar."""


class KernNichtErreichbar(KernFehler):
    """Netz- oder Zeitfehler; nichts wurde (sicher) ausgefuehrt."""


class KernAntwortFehler(KernFehler):
    """Der Kern hat mit einem Fehler geantwortet (``{"error": {"code", "message"}}``)."""

    def __init__(self, status: int, code: str, meldung: str):
        self.status, self.code, self.meldung = status, code, meldung
        super().__init__(f"Kern antwortet {status} {code}: {meldung}")


class EtagKonflikt(KernAntwortFehler):
    """Die Datei wurde seit dem Lesen geaendert oder entfernt - nicht geschrieben."""


class ZielBelegt(KernAntwortFehler):
    """Umbenennen abgelehnt: das Ziel existiert schon."""


class PfadAbgewiesen(ValueError):
    """Pfad liegt nicht sicher unter ``knowledge/Projects/``."""


# ── Fern-Datei ───────────────────────────────────────────────────────────────

def fern_datei_pfad() -> Path:
    override = os.environ.get(FERN_ENV)
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return Path(base) / "VibeMind" / "rowboat-fern.json"


def fern_ziel_laden(datei: Path | None = None) -> tuple[str, str]:
    """(url, token) des Kerns aus der Fern-Datei - Pruefungen wie start_desktop.fern_ziel_laden.

    Anders als dort ist eine fehlende Datei ein Fehler (kein Rueckfall auf die PC-Kopie)."""
    datei = fern_datei_pfad() if datei is None else Path(datei)
    try:
        text = datei.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        raise FernDateiFehler(f"Fern-Datei fehlt – Kern der eingebetteten App unbekannt ({datei})") from None
    except UnicodeDecodeError:
        raise FernDateiFehler(f"Die Fern-Datei {datei} ist nicht als UTF-8 lesbar "
                              "(z.B. UTF-16 von PowerShell 5 Out-File; als UTF-8 speichern)") from None
    except OSError as exc:
        raise FernDateiFehler(f"Fern-Datei {datei} nicht lesbar ({type(exc).__name__})") from None
    try:
        data = json.loads(text)
    except ValueError:
        raise FernDateiFehler(f"Fern-Datei {datei} ist kein gueltiges JSON") from None
    url = data.get("url") if isinstance(data, dict) else None
    token = data.get("token") if isinstance(data, dict) else None
    if not isinstance(url, str) or not isinstance(token, str) or not url.strip() or not token.strip():
        raise FernDateiFehler(f'Fern-Datei {datei} braucht die Schluessel "url" und "token" (Text)')
    url = url.strip()
    if not url.startswith(("http://", "https://")):
        raise FernDateiFehler(f"Fern-Datei {datei}: url muss mit http:// oder https:// beginnen")
    if any(c.isspace() for c in url):
        raise FernDateiFehler(f"Fern-Datei {datei}: url darf keine Leerzeichen enthalten")
    try:
        parts = urlsplit(url)
        host, _ = parts.hostname, parts.port   # .port wirft bei ungueltigem Port
    except ValueError:
        raise FernDateiFehler(f"Fern-Datei {datei}: url ist ungueltig") from None
    if not host:
        raise FernDateiFehler(f"Fern-Datei {datei}: url braucht einen Host")
    if parts.username is not None or parts.password is not None:
        raise FernDateiFehler(f"Fern-Datei {datei}: url darf keine Zugangsdaten enthalten (Token gehoert in token)")
    if parts.query or parts.fragment:
        raise FernDateiFehler(f"Fern-Datei {datei}: url ohne ? und # angeben")
    return url, token.strip()


def fern_anzeige(url: str) -> str:
    """Nur scheme://host[:port] fuer Logs."""
    p = urlsplit(url)
    return f"{p.scheme}://{p.netloc}"


# ── Pfade ────────────────────────────────────────────────────────────────────

_LAUFWERK = re.compile(r"[A-Za-z]:")
_STEUER = re.compile(r"[\x00-\x1f\x7f-\x9f  ﻿]")


def pfad_pruefen(pfad: Any, *, wurzel_erlaubt: bool = False) -> str:
    """Workspace-relativer POSIX-Pfad unter ``knowledge/Projects/`` - sonst ``PfadAbgewiesen``.

    Abgewiesen: kein Text, leer, Steuerzeichen, ``\\``, absolute Pfade, Laufwerke und ``:``
    (auch NTFS-Datenstroeme), leere Segmente, ``.``/``..``, jedes ``..`` im Pfad (der Kern weist
    es ohnehin ab), Segmente mit Punkt am Anfang (``.trash``, versteckt) und Segmente mit Punkt oder
    Leerzeichen am Ende (Windows schneidet die ab - zwei Namen, eine Datei). ``wurzel_erlaubt``
    laesst ``knowledge/Projects`` selbst zu (nur zum Auflisten)."""
    if not isinstance(pfad, str) or not pfad:
        raise PfadAbgewiesen("Pfad fehlt")
    anzeige = _STEUER.sub("?", pfad)[:200]
    if _STEUER.search(pfad):
        raise PfadAbgewiesen(f"Steuerzeichen im Pfad: {anzeige!r}")
    if "\\" in pfad or pfad.startswith("/") or _LAUFWERK.match(pfad) or ":" in pfad:
        raise PfadAbgewiesen(f"nur relative POSIX-Pfade ohne Laufwerk: {anzeige!r}")
    if ".." in pfad:
        raise PfadAbgewiesen(f"'..' im Pfad: {anzeige!r}")
    segmente = pfad.split("/")
    if any(s in ("", ".") or s.startswith(".") or s != s.rstrip(". ") for s in segmente):
        raise PfadAbgewiesen(f"unzulaessiges Segment: {anzeige!r}")
    wurzel = PROJEKTE.split("/")
    if segmente[:len(wurzel)] != wurzel or (len(segmente) == len(wurzel) and not wurzel_erlaubt):
        raise PfadAbgewiesen(f"nur unter {PROJEKTE}/: {anzeige!r}")
    return pfad


# ── Transport ────────────────────────────────────────────────────────────────

class _OhneUmleitung(urllib.request.HTTPRedirectHandler):
    """Keine Umleitung folgen - sonst ginge der Schluessel womoeglich an einen fremden Host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        return None


def _urllib_transport(url: str, koerper: bytes, kopf: dict, zeitlimit: float) -> tuple[int, bytes]:
    """Standardbibliothek, ohne Proxy aus der Umgebung und ohne Umleitungen."""
    oeffner = urllib.request.build_opener(urllib.request.ProxyHandler({}), _OhneUmleitung())
    anfrage = urllib.request.Request(url, data=koerper, headers=kopf, method="POST")
    try:
        with oeffner.open(anfrage, timeout=zeitlimit) as antwort:
            return antwort.status, antwort.read()
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, exc.read()
        finally:
            exc.close()


class _Geheim:
    """Haelt den Schluessel; zeigt ihn in keiner Darstellung."""

    __slots__ = ("_wert",)

    def __init__(self, wert: str):
        self._wert = wert

    def __repr__(self) -> str:
        return "<Schluessel verborgen>"

    __str__ = __repr__


# ── Client ───────────────────────────────────────────────────────────────────

class RowboatKern:
    """Datei-Zugriff auf ``knowledge/Projects/`` im Kern ueber ``POST /rpc/workspace:*``."""

    def __init__(self, url: str, token: str, *, transport: Transport | None = None,
                 zeitlimit: float = ZEITLIMIT_SEK):
        self._url = url.rstrip("/")
        self._token = _Geheim(token)
        self._transport = transport or _urllib_transport
        self._zeitlimit = zeitlimit

    @classmethod
    def aus_fern_datei(cls, datei: Path | None = None, *, transport: Transport | None = None,
                       zeitlimit: float = ZEITLIMIT_SEK) -> "RowboatKern":
        url, token = fern_ziel_laden(datei)
        return cls(url, token, transport=transport, zeitlimit=zeitlimit)

    def __repr__(self) -> str:
        return f"RowboatKern({fern_anzeige(self._url)})"

    @property
    def anzeige(self) -> str:
        return fern_anzeige(self._url)

    # ── ein Aufruf ───────────────────────────────────────────────────────────

    def _ohne_schluessel(self, text: str) -> str:
        geheim = self._token._wert
        return text.replace(geheim, "<Schluessel>") if geheim else text

    def _rpc(self, kanal: str, koerper: dict) -> Any:
        url = f"{self._url}/rpc/{quote(kanal, safe=':')}"
        kopf = {"Content-Type": "application/json", "Accept": "application/json",
                "Authorization": f"Bearer {self._token._wert}"}
        daten = json.dumps(koerper, ensure_ascii=False).encode("utf-8")
        try:
            status, roh = self._transport(url, daten, kopf, self._zeitlimit)
        except KernFehler:
            raise
        except Exception as exc:  # noqa: BLE001 - Netz/Zeit: nur der Typ, nie Kopfzeilen
            raise KernNichtErreichbar(f"Kern {self.anzeige} nicht erreichbar bei {kanal} "
                                      f"({type(exc).__name__})") from None
        try:
            antwort = json.loads(roh.decode("utf-8")) if roh else None
        except (UnicodeDecodeError, ValueError):
            antwort = None
            if status == 200:
                raise KernFehler(f"Kern {self.anzeige}: Antwort auf {kanal} ist kein JSON") from None
        if status == 200:
            return antwort
        fehler = antwort.get("error") if isinstance(antwort, dict) else None
        code = str(fehler.get("code", "")) if isinstance(fehler, dict) else ""
        meldung = str(fehler.get("message", "")) if isinstance(fehler, dict) else ""
        meldung = self._ohne_schluessel(_STEUER.sub(" ", meldung))[:MELDUNG_MAX]
        if "etag mismatch" in meldung.lower():
            raise EtagKonflikt(status, code or "internal", meldung)
        if "destination already exists" in meldung.lower():
            raise ZielBelegt(status, code or "internal", meldung)
        if status == 401:
            meldung = "Schluessel abgelehnt (Fern-Datei pruefen)"
        raise KernAntwortFehler(status, code or "?", meldung or f"{kanal} fehlgeschlagen")

    @staticmethod
    def _fehlt(exc: KernAntwortFehler) -> bool:
        return exc.status == 500 and "ENOENT" in exc.meldung

    # ── Methoden ─────────────────────────────────────────────────────────────

    def liste(self, ordner: str = PROJEKTE, rekursiv: bool = False) -> list[dict]:
        """Eintraege ``{"name", "path", "kind"}`` (versteckte ausgelassen); fehlt der Ordner: ``[]``."""
        ordner = pfad_pruefen(ordner, wurzel_erlaubt=True)
        try:
            eintraege = self._rpc("workspace:readdir", {
                "path": ordner, "opts": {"recursive": bool(rekursiv), "includeHidden": False}})
        except KernAntwortFehler as exc:
            if self._fehlt(exc):
                return []
            raise
        if not isinstance(eintraege, list):
            raise KernFehler(f"Kern {self.anzeige}: readdir lieferte keine Liste")
        return [e for e in eintraege if isinstance(e, dict) and isinstance(e.get("name"), str)
                and isinstance(e.get("path"), str) and e.get("kind") in ("file", "dir")]

    def lesen(self, pfad: str) -> tuple[str, str] | None:
        """``(text, etag)`` oder ``None``, wenn die Datei fehlt."""
        pfad = pfad_pruefen(pfad)
        try:
            antwort = self._rpc("workspace:readFile", {"path": pfad, "encoding": "utf8"})
        except KernAntwortFehler as exc:
            if self._fehlt(exc):
                return None
            raise
        if not isinstance(antwort, dict) or not isinstance(antwort.get("data"), str) \
                or not isinstance(antwort.get("etag"), str):
            raise KernFehler(f"Kern {self.anzeige}: readFile ohne data/etag")
        return antwort["data"], antwort["etag"]

    def schreiben(self, pfad: str, text: str, erwartet_etag: str | None = None) -> str:
        """Atomar schreiben (Ordner werden angelegt); gibt den neuen etag zurueck.

        Mit ``erwartet_etag`` nur, wenn die Datei seither unveraendert ist - sonst ``EtagKonflikt``."""
        pfad = pfad_pruefen(pfad)
        if not isinstance(text, str):
            raise TypeError("text muss str sein")
        opts: dict[str, Any] = {"encoding": "utf8", "atomic": True, "mkdirp": True}
        if erwartet_etag is not None:
            opts["expectedEtag"] = str(erwartet_etag)
        antwort = self._rpc("workspace:writeFile", {"path": pfad, "data": text, "opts": opts})
        if not isinstance(antwort, dict) or not isinstance(antwort.get("etag"), str):
            raise KernFehler(f"Kern {self.anzeige}: writeFile ohne etag")
        return antwort["etag"]

    def umbenennen(self, von: str, nach: str) -> None:
        """Datei oder Ordner umbenennen; belegtes Ziel -> ``ZielBelegt`` (nie ueberschreiben)."""
        von, nach = pfad_pruefen(von), pfad_pruefen(nach)
        self._ok(self._rpc("workspace:rename", {"from": von, "to": nach, "overwrite": False}), "rename")

    def in_papierkorb(self, pfad: str) -> None:
        """In den Rowboat-Papierkorb (``.trash``) - nie endgueltig loeschen."""
        pfad = pfad_pruefen(pfad)
        self._ok(self._rpc("workspace:remove", {"path": pfad, "opts": {"trash": True}}), "remove")

    def existiert(self, pfad: str) -> bool:
        pfad = pfad_pruefen(pfad, wurzel_erlaubt=True)
        antwort = self._rpc("workspace:exists", {"path": pfad})
        if not isinstance(antwort, dict) or not isinstance(antwort.get("exists"), bool):
            raise KernFehler(f"Kern {self.anzeige}: exists ohne Wahrheitswert")
        return antwort["exists"]

    def _ok(self, antwort: Any, was: str) -> None:
        if not (isinstance(antwort, dict) and antwort.get("ok") is True):
            raise KernFehler(f"Kern {self.anzeige}: {was} ohne ok")
