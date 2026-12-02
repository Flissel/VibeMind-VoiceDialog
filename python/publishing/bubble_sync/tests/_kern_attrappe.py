"""Attrappe des Rowboat-Kerns im Speicher - spricht dieselbe Leitung wie der echte (POST /rpc/<kanal>).

Nachgebaut nach Rowboat X (vibemind-os, spaces/rowboat/rowboat/apps/x/):
- apps/server/src/router.ts: nur application/json (415), Antwort = Ergebnis-Objekt ohne Huelle,
  Fehler ``{"error": {"code", "message"}}`` (500 ``internal`` fuer Ausnahmen des Kerns);
- apps/server/src/server.ts: Bearer-Schluessel (401);
- packages/core/src/workspace/workspace.ts: etag ``Groesse:mtime``, writeFile mit expectedEtag
  ("File was modified (ETag mismatch)"), rename ohne overwrite ("Destination already exists"),
  remove mit trash -> ``.trash/<zeit>-<name>``, ENOENT beim Lesen fehlender Dateien.

Kein Netz, keine Platte. Alle Beispieldaten in den Tests sind erfunden.
"""
from __future__ import annotations

import json


class KernAttrappe:
    def __init__(self, token: str = "test-schluessel-nur-attrappe"):
        self.token = token
        self.dateien: dict[str, tuple[str, int]] = {}     # pfad -> (text, mtime)
        self.ordner: set[str] = set()
        self.papierkorb: list[tuple[str, str]] = []        # (alter pfad, pfad im Papierkorb)
        self.aufrufe: list[tuple[str, dict]] = []
        self.uhr = 1000
        self.vor_schreiben = None                          # Haken: f(pfad) vor jedem writeFile
        self.vor_lesen = None                              # Haken: f(pfad) vor jedem readFile

    # ── Helfer fuer Tests ────────────────────────────────────────────────────
    def _tick(self) -> int:
        self.uhr += 1
        return self.uhr

    def _eltern(self, pfad: str) -> None:
        teile = pfad.split("/")
        for i in range(1, len(teile)):
            self.ordner.add("/".join(teile[:i]))

    def lege(self, pfad: str, text: str) -> None:
        self._eltern(pfad)
        self.dateien[pfad] = (text, self._tick())

    def etag(self, pfad: str) -> str:
        text, mtime = self.dateien[pfad]
        return f"{len(text.encode('utf-8'))}:{mtime}"

    def text(self, pfad: str) -> str:
        return self.dateien[pfad][0]

    def kanaele(self) -> list[str]:
        return [k for k, _ in self.aufrufe]

    def schreibende(self) -> list[tuple[str, dict]]:
        return [(k, b) for k, b in self.aufrufe
                if k in ("workspace:writeFile", "workspace:rename", "workspace:remove",
                         "workspace:mkdir", "workspace:copy")]

    def unter(self, ordner: str) -> list[str]:
        return sorted(p for p in self.dateien if p.startswith(ordner + "/"))

    # ── Leitung ──────────────────────────────────────────────────────────────
    def __call__(self, url: str, koerper: bytes, kopf: dict, zeitlimit: float) -> tuple[int, bytes]:
        assert zeitlimit and zeitlimit > 0
        if kopf.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
            return self._fehler(415, "unsupported_media_type", "POST /rpc/* needs Content-Type: application/json")
        if kopf.get("Authorization") != f"Bearer {self.token}":
            return self._fehler(401, "unauthorized", "missing or invalid bearer token")
        kanal = url.rsplit("/rpc/", 1)[1]
        body = json.loads(koerper.decode("utf-8"))
        self.aufrufe.append((kanal, body))
        methode = getattr(self, "_" + kanal.replace("workspace:", "ws_"), None)
        if methode is None:
            return self._fehler(404, "unknown_channel", f"unknown channel: {kanal}")
        try:
            return 200, json.dumps(methode(body)).encode("utf-8")
        except _Fehler as exc:
            return self._fehler(500, "internal", str(exc))

    @staticmethod
    def _fehler(status: int, code: str, meldung: str) -> tuple[int, bytes]:
        return status, json.dumps({"error": {"code": code, "message": meldung}}).encode("utf-8")

    # ── Kanaele ──────────────────────────────────────────────────────────────
    def _ws_exists(self, b: dict) -> dict:
        p = b["path"]
        return {"exists": p in self.dateien or p in self.ordner}

    def _ws_readdir(self, b: dict) -> list:
        wurzel = b["path"]
        if wurzel not in self.ordner:
            raise _Fehler(f"ENOENT: no such file or directory, scandir '/arbeit/{wurzel}'")
        rek = bool((b.get("opts") or {}).get("recursive"))
        out = []
        for p in sorted(self.ordner):
            if p.startswith(wurzel + "/") and (rek or "/" not in p[len(wurzel) + 1:]):
                out.append({"name": p.rsplit("/", 1)[1], "path": p, "kind": "dir"})
        for p in sorted(self.dateien):
            if p.startswith(wurzel + "/") and (rek or "/" not in p[len(wurzel) + 1:]):
                out.append({"name": p.rsplit("/", 1)[1], "path": p, "kind": "file"})
        return [e for e in out if not e["name"].startswith(".")]

    def _ws_readFile(self, b: dict) -> dict:
        p = b["path"]
        if self.vor_lesen:
            self.vor_lesen(p)
        if p not in self.dateien:
            raise _Fehler(f"ENOENT: no such file or directory, lstat '/arbeit/{p}'")
        text, mtime = self.dateien[p]
        return {"path": p, "encoding": "utf8", "data": text,
                "stat": {"kind": "file", "size": len(text.encode()), "mtimeMs": mtime, "ctimeMs": mtime},
                "etag": self.etag(p)}

    def _ws_writeFile(self, b: dict) -> dict:
        p, opts = b["path"], b.get("opts") or {}
        assert opts.get("atomic") is True and opts.get("mkdirp") is True
        if self.vor_schreiben:
            self.vor_schreiben(p)
        erwartet = opts.get("expectedEtag")
        if erwartet is not None:
            if p not in self.dateien:
                raise _Fehler("File no longer exists (ETag mismatch)")
            if self.etag(p) != erwartet:
                raise _Fehler("File was modified (ETag mismatch)")
        self.lege(p, b["data"])
        text, mtime = self.dateien[p]
        return {"path": p, "stat": {"kind": "file", "size": len(text.encode()), "mtimeMs": mtime,
                                    "ctimeMs": mtime}, "etag": self.etag(p)}

    def _ws_rename(self, b: dict) -> dict:
        von, nach = b["from"], b["to"]
        assert b.get("overwrite") is False
        if von not in self.dateien and von not in self.ordner:
            raise _Fehler(f"ENOENT: no such file or directory, access '/arbeit/{von}'")
        if nach in self.dateien or nach in self.ordner:
            raise _Fehler("Destination already exists")
        self._verschieben(von, nach)
        return {"ok": True}

    def _ws_remove(self, b: dict) -> dict:
        p, opts = b["path"], b.get("opts") or {}
        assert opts.get("trash") is True and not opts.get("recursive"), "nur Papierkorb erlaubt"
        if p not in self.dateien and p not in self.ordner:
            raise _Fehler(f"ENOENT: no such file or directory, lstat '/arbeit/{p}'")
        ziel = f".trash/{self._tick()}-{p.rsplit('/', 1)[1]}"
        self._verschieben(p, ziel)
        self.papierkorb.append((p, ziel))
        return {"ok": True}

    def _verschieben(self, von: str, nach: str) -> None:
        """Wie fs.rename: mtime bleibt, also auch der etag."""
        if von in self.dateien:
            self._eltern(nach)
            self.dateien[nach] = self.dateien.pop(von)
            return
        for p in [p for p in self.dateien if p.startswith(von + "/")]:
            self.dateien[nach + p[len(von):]] = self.dateien.pop(p)
        for o in [o for o in self.ordner if o == von or o.startswith(von + "/")]:
            self.ordner.discard(o)
            self.ordner.add(nach + o[len(von):])
        self._eltern(nach)


class _Fehler(Exception):
    pass


def lesefehler_bei(attrappe: KernAttrappe, ordner: str, netz: bool = False) -> None:
    """Lesefehler des Kerns (500 ``internal``, kein ENOENT) fuer jede Datei unter ``ordner``;
    mit ``netz`` statt dessen ein Abbruch der Leitung (der Client meldet: nicht erreichbar)."""
    def haken(pfad: str) -> None:
        if pfad.startswith(ordner + "/"):
            if netz:
                raise TimeoutError()
            raise _Fehler("EIO: i/o error, read")
    attrappe.vor_lesen = haken
