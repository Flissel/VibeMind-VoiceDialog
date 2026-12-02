"""Prueft den Client fuer den Kern der eingebetteten Rowboat-App (rowboat_kern.py).

Nur gegen die Attrappe im Speicher (_kern_attrappe.py) - kein Netz, kein echter Kern.
Alle Beispieldaten sind erfunden (Stadtfest, Buehnenplan, Sponsoren, Zeltlager).
"""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from publishing.bubble_sync import rowboat_kern as rk  # noqa: E402
from _kern_attrappe import KernAttrappe  # noqa: E402

GEHEIM = "geheimer-testschluessel-0815"
P = "knowledge/Projects/VibeMind - Stadtfest ~ab12cd34"


@pytest.fixture
def attrappe():
    return KernAttrappe(token=GEHEIM)


@pytest.fixture
def kern(attrappe):
    return rk.RowboatKern("http://kern.test:48765/", GEHEIM, transport=attrappe)


# ── Fern-Datei ───────────────────────────────────────────────────────────────

def _fern(tmp_path, inhalt, monkeypatch, encoding="utf-8"):
    datei = tmp_path / "rowboat-fern.json"
    if inhalt is not None:
        datei.write_text(inhalt if isinstance(inhalt, str) else json.dumps(inhalt), encoding=encoding)
    monkeypatch.setenv(rk.FERN_ENV, str(datei))
    return datei


def test_fern_datei_ok(tmp_path, monkeypatch):
    _fern(tmp_path, {"url": " http://kern.test:48765 ", "token": f" {GEHEIM} "}, monkeypatch)
    assert rk.fern_ziel_laden() == ("http://kern.test:48765", GEHEIM)
    k = rk.RowboatKern.aus_fern_datei(transport=KernAttrappe(GEHEIM))
    assert GEHEIM not in repr(k) and GEHEIM not in str(k) and GEHEIM not in repr(vars(k))
    assert repr(k) == "RowboatKern(http://kern.test:48765)"


def test_fern_datei_fehlt_kein_rueckfall(tmp_path, monkeypatch):
    _fern(tmp_path, None, monkeypatch)
    with pytest.raises(rk.FernDateiFehler, match="Fern-Datei fehlt – Kern der eingebetteten App unbekannt"):
        rk.RowboatKern.aus_fern_datei()


@pytest.mark.parametrize("inhalt, muster", [
    ("kein json " + GEHEIM, "kein gueltiges JSON"),
    ({"url": "http://kern.test:48765"}, '"url" und "token"'),
    ({"url": "", "token": GEHEIM}, '"url" und "token"'),
    ({"url": "ftp://kern.test", "token": GEHEIM}, "http:// oder https://"),
    ({"url": "http://kern test", "token": GEHEIM}, "Leerzeichen"),
    ({"url": "http://kern.test:99999", "token": GEHEIM}, "ungueltig"),
    ({"url": "http://", "token": GEHEIM}, "Host"),
    ({"url": f"http://nutzer:{GEHEIM}@kern.test", "token": GEHEIM}, "Zugangsdaten"),
    ({"url": "http://kern.test/?t=1", "token": GEHEIM}, "ohne \\?"),
    ([GEHEIM], '"url" und "token"'),
])
def test_fern_datei_fehler_ohne_schluessel(tmp_path, monkeypatch, inhalt, muster):
    _fern(tmp_path, inhalt, monkeypatch)
    with pytest.raises(rk.FernDateiFehler, match=muster) as info:
        rk.fern_ziel_laden()
    assert GEHEIM not in str(info.value)


def test_fern_datei_utf16(tmp_path, monkeypatch):
    _fern(tmp_path, json.dumps({"url": "http://kern.test", "token": GEHEIM}), monkeypatch, encoding="utf-16")
    with pytest.raises(rk.FernDateiFehler, match="UTF-8") as info:
        rk.fern_ziel_laden()
    assert GEHEIM not in str(info.value)


# ── Pfade ────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("pfad", [
    f"{P}/Bühnenplan ~1234abcd.md", f"{P}/_overview.md", P, "knowledge/Projects/Sponsoren/x.md",
])
def test_pfad_erlaubt(pfad):
    assert rk.pfad_pruefen(pfad) == pfad


@pytest.mark.parametrize("pfad", [
    None, "", "knowledge/Projects", "knowledge/Agents/x.md", "config/security.json", "server-key",
    "/knowledge/Projects/x.md", "C:/x/knowledge/Projects/x.md", "C:knowledge/Projects/x.md",
    "knowledge\\Projects\\x.md", "knowledge/Projects/../server-key", "knowledge/Projects/a..b.md",
    "knowledge/Projects/./x.md", "knowledge/Projects//x.md", "knowledge/Projects/.trash/x.md",
    "knowledge/Projects/x.md:strom", "knowledge/Projects/x\x00.md", "knowledge/Projects/x\n.md",
    "knowledge/Projects/x\x85y.md", "knowledge/Projects/Zelt. /x.md", "knowledge/Projects/Zelt /x.md",
    "knowledge/Projects/x.md/", "knowledge/projects/x.md", "./knowledge/Projects/x.md",
])
def test_pfad_abgewiesen(pfad):
    with pytest.raises(rk.PfadAbgewiesen):
        rk.pfad_pruefen(pfad)


def test_wurzel_nur_zum_auflisten(kern, attrappe):
    attrappe.lege(f"{P}/_overview.md", "x")
    assert [e["name"] for e in kern.liste()] == ["VibeMind - Stadtfest ~ab12cd34"]
    with pytest.raises(rk.PfadAbgewiesen):
        kern.lesen("knowledge/Projects")


def test_abgewiesener_pfad_geht_nicht_an_den_kern(kern, attrappe):
    for f in (lambda: kern.lesen("config/security.json"), lambda: kern.schreiben("knowledge/x.md", "x"),
              lambda: kern.in_papierkorb("knowledge/Projects/../x"), lambda: kern.umbenennen(P, "knowledge/x")):
        with pytest.raises(rk.PfadAbgewiesen):
            f()
    assert attrappe.aufrufe == []


# ── Leitung ──────────────────────────────────────────────────────────────────

def test_anfrage_form(kern, attrappe):
    gesehen = []

    def transport(url, koerper, kopf, zeitlimit):
        gesehen.append((url, json.loads(koerper), dict(kopf), zeitlimit))
        return attrappe(url, koerper, kopf, zeitlimit)

    k = rk.RowboatKern("http://kern.test:48765/", GEHEIM, transport=transport, zeitlimit=7)
    k.schreiben(f"{P}/Zeltlager ~5e6f7a8b.md", "Text")
    url, body, kopf, zeit = gesehen[0]
    assert url == "http://kern.test:48765/rpc/workspace:writeFile"
    assert kopf["Content-Type"] == "application/json" and kopf["Authorization"] == f"Bearer {GEHEIM}"
    assert body == {"path": f"{P}/Zeltlager ~5e6f7a8b.md", "data": "Text",
                    "opts": {"encoding": "utf8", "atomic": True, "mkdirp": True}}
    assert zeit == 7


def test_lesen_schreiben_etag(kern, attrappe):
    pfad = f"{P}/Sponsoren ~1a2b3c4d.md"
    assert kern.lesen(pfad) is None
    assert not kern.existiert(pfad)
    etag = kern.schreiben(pfad, "eins")
    assert kern.existiert(pfad) and kern.existiert(P)
    text, etag2 = kern.lesen(pfad)
    assert text == "eins" and etag2 == etag
    neu = kern.schreiben(pfad, "zwei", erwartet_etag=etag)
    assert neu != etag and attrappe.text(pfad) == "zwei"
    with pytest.raises(rk.EtagKonflikt):
        kern.schreiben(pfad, "drei", erwartet_etag=etag)          # veralteter etag
    assert attrappe.text(pfad) == "zwei"
    with pytest.raises(rk.EtagKonflikt):
        kern.schreiben(f"{P}/weg ~00000000.md", "x", erwartet_etag="1:1")   # verschwunden
    assert issubclass(rk.EtagKonflikt, rk.KernFehler)


def test_umbenennen_und_papierkorb(kern, attrappe):
    attrappe.lege(f"{P}/Alt ~1a2b3c4d.md", "a")
    attrappe.lege(f"{P}/Belegt ~2b3c4d5e.md", "b")
    kern.umbenennen(f"{P}/Alt ~1a2b3c4d.md", f"{P}/Neu ~1a2b3c4d.md")
    assert attrappe.text(f"{P}/Neu ~1a2b3c4d.md") == "a"
    with pytest.raises(rk.ZielBelegt):
        kern.umbenennen(f"{P}/Neu ~1a2b3c4d.md", f"{P}/Belegt ~2b3c4d5e.md")
    kern.in_papierkorb(P)
    assert attrappe.papierkorb[0][0] == P and attrappe.papierkorb[0][1].startswith(".trash/")
    assert attrappe.unter(P) == []
    assert attrappe.aufrufe[-1] == ("workspace:remove", {"path": P, "opts": {"trash": True}})


def test_liste(kern, attrappe):
    assert kern.liste() == []                                       # Projects fehlt noch
    attrappe.lege(f"{P}/_overview.md", "x")
    attrappe.lege(f"{P}/Unter/Zelt ~1a2b3c4d.md", "y")
    assert {e["name"] for e in kern.liste(P)} == {"_overview.md", "Unter"}
    assert {e["name"] for e in kern.liste(P, rekursiv=True)} == {"_overview.md", "Unter", "Zelt ~1a2b3c4d.md"}


def test_schluessel_falsch_meldung_ohne_schluessel(attrappe):
    k = rk.RowboatKern("http://kern.test", "falscher-schluessel-4711", transport=attrappe)
    with pytest.raises(rk.KernAntwortFehler) as info:
        k.lesen(f"{P}/_overview.md")
    assert info.value.status == 401
    assert "falscher-schluessel-4711" not in str(info.value)


def test_kern_meldung_mit_schluessel_wird_geschwaerzt():
    def transport(url, koerper, kopf, zeitlimit):
        return 500, json.dumps({"error": {"code": "internal", "message": f"kaputt {GEHEIM} da"}}).encode()

    k = rk.RowboatKern("http://kern.test", GEHEIM, transport=transport)
    with pytest.raises(rk.KernAntwortFehler) as info:
        k.lesen(f"{P}/_overview.md")
    assert GEHEIM not in str(info.value) and "<Schluessel>" in str(info.value)


def test_netzfehler_einmal_ohne_wiederholen_ohne_schluessel():
    versuche = []

    def transport(url, koerper, kopf, zeitlimit):
        versuche.append(url)
        raise TimeoutError(f"timed out {kopf['Authorization']}")

    k = rk.RowboatKern("http://kern.test:48765", GEHEIM, transport=transport)
    with pytest.raises(rk.KernNichtErreichbar) as info:
        k.lesen(f"{P}/_overview.md")
    assert len(versuche) == 1
    assert GEHEIM not in str(info.value) and "TimeoutError" in str(info.value)
    assert info.value.__cause__ is None and info.value.__context__ is not None   # from None


def test_antwort_kein_json():
    k = rk.RowboatKern("http://kern.test", GEHEIM, transport=lambda *a: (200, b"<html>"))
    with pytest.raises(rk.KernFehler, match="kein JSON"):
        k.existiert(P)


def test_standard_transport_ohne_umleitung_und_proxy(monkeypatch):
    """Der eingebaute Transport folgt keiner Umleitung (Schluessel bliebe sonst im Kopf)."""
    import urllib.request
    gebaut = []
    echt = urllib.request.build_opener

    def bauen(*handler):
        gebaut.append(handler)
        return echt(*handler)

    monkeypatch.setattr(urllib.request, "build_opener", bauen)

    class Abbruch(Exception):
        pass

    def oeffnen(self, anfrage, timeout=None):
        assert timeout == 3
        raise Abbruch()

    monkeypatch.setattr(urllib.request.OpenerDirector, "open", oeffnen)
    with pytest.raises(Abbruch):
        rk._urllib_transport("http://kern.test/rpc/workspace:exists", b"{}", {}, 3)
    proxy, umleitung = gebaut[0]
    assert isinstance(proxy, urllib.request.ProxyHandler) and proxy.proxies == {}
    assert umleitung.redirect_request(None, None, 302, "", {}, "http://fremd.test/") is None
