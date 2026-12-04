"""Umzugsbefehl (umzug.py) - nur gegen die Kern-Attrappe und eine DB im Speicher.

Kein Netz, kein echter Kern, keine Datenbank. Beispieldaten erfunden.
"""
import sys
import types
import uuid
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from publishing.bubble_sync import darstellung as d  # noqa: E402
from publishing.bubble_sync import rowboat_kern as rk  # noqa: E402
from publishing.bubble_sync import umzug  # noqa: E402
from publishing.bubble_sync import worker_db_to_fs as wa  # noqa: E402
from publishing.bubble_sync.render_md import render_canvas_note, render_overview  # noqa: E402
from _kern_attrappe import KernAttrappe, _Fehler, lesefehler_bei  # noqa: E402

PROJ = "knowledge/Projects"


def _kennung(n: int) -> str:
    return str(uuid.UUID(int=n << 96 | n))


B_FEST, B_WAISE, B_TODO = _kennung(0x41), _kennung(0x42), _kennung(0x43)
K_BUEHNE = _kennung(0x51)


def _alt_ordner(attrappe, name, bubble_id, karten=()):
    attrappe.lege(f"{PROJ}/{name}/_overview.md", render_overview(bubble_id=bubble_id, overview_body="# alt\n"))
    for kid, titel in karten:
        note = {"id": kid, "title": titel, "content": "alt", "tags": [], "node_type": "note",
                "is_canvas": True, "has_content_json": False, "reformat_pending": False}
        attrappe.lege(f"{PROJ}/{name}/{titel}.md",
                      render_canvas_note(note, bubble_id=bubble_id, folder_name=name) + "\nNotiz\n")


@pytest.fixture
def welt(monkeypatch):
    attrappe = KernAttrappe()
    kern = rk.RowboatKern("http://kern.test:48765", attrappe.token, transport=attrappe)
    bubbles = {B_FEST: {"id": B_FEST, "title": "Lesenacht", "status": "active", "tags": [],
                        "description": "", "metadata": {}},
               B_TODO: {"id": B_TODO, "title": "TODO Bühnenplan", "status": "", "tags": [],
                        "description": "", "metadata": {}}}
    karten = [{"id": K_BUEHNE, "title": "Bühnenplan", "linked_idea_id": B_FEST, "node_type": "note",
               "content": "Aufbau um acht.", "content_json": None}]

    def daten(bubble_id, container=None):
        b = bubbles.get(bubble_id)
        if b is None:
            return None
        return dict(b), [dict(k) for k in karten if k["linked_idea_id"] == bubble_id], []

    monkeypatch.setattr(wa, "_bubble_daten", daten)
    monkeypatch.delenv(umzug.BESTAETIGUNG_ENV, raising=False)
    _alt_ordner(attrappe, "VibeMind - Lesenacht", B_FEST, [(K_BUEHNE, "Bühnenplan")])
    _alt_ordner(attrappe, "VibeMind - Zeltlager", B_WAISE, [(_kennung(0x52), "Sponsoren")])
    _alt_ordner(attrappe, "VibeMind - TODO Bühnenplan", B_TODO)
    attrappe.lege(f"{PROJ}/VibeMind - Ohne Kennung/_overview.md", "---\ntitle: frei\n---\nText")
    attrappe.lege(f"{PROJ}/VibeMind - Ohne Uebersicht/notiz.md", "Text")
    attrappe.lege(f"{PROJ}/Sponsoren/liste.md", "fremd")
    ausgabe: list[str] = []
    lebende = {k: {"id": k, "title": v["title"]} for k, v in bubbles.items()}
    return types.SimpleNamespace(attrappe=attrappe, kern=kern, ausgabe=ausgabe, lebende=lebende,
                                 lauf=lambda *argv: umzug.main(list(argv), kern=kern, lebende=lebende,
                                                               container="behaelter",
                                                               ausgabe=ausgabe.append))


def _zeile(welt, ordner):
    return next(z for z in welt.ausgabe if f" {ordner}" in z and not z.startswith(("erledigt", "Kern")))


def test_trockenlauf_ist_standard_und_aendert_nichts(welt):
    vorher = dict(welt.attrappe.dateien)
    assert welt.lauf() == 0
    assert welt.attrappe.dateien == vorher and welt.attrappe.schreibende() == []
    soll = d.ordner_name({"id": B_FEST, "title": "Lesenacht"})
    assert _zeile(welt, "VibeMind - Lesenacht").startswith("umbenennen")
    assert soll in _zeile(welt, "VibeMind - Lesenacht")
    assert _zeile(welt, "VibeMind - Zeltlager").startswith("Papierkorb")
    assert "Waise" in _zeile(welt, "VibeMind - Zeltlager")
    for name, grund in (("VibeMind - TODO Bühnenplan", "TODO"), ("VibeMind - Ohne Kennung", "ohne idea_id"),
                        ("VibeMind - Ohne Uebersicht", "ohne _overview.md"), ("Sponsoren", "kein VibeMind")):
        assert _zeile(welt, name).startswith("unberuehrt") and grund in _zeile(welt, name)
    assert ("Zusammen: 6 Ordner - 1 umbenennen, 0 neu darstellen, 1 Papierkorb, 4 unberuehrt"
            in welt.ausgabe)
    assert any(z.startswith("Trockenlauf") for z in welt.ausgabe)


def test_ausfuehren_ohne_bestaetigung_tut_nichts(welt):
    vorher = dict(welt.attrappe.dateien)
    assert welt.lauf("--ausfuehren") == 4
    assert welt.attrappe.dateien == vorher and welt.attrappe.schreibende() == []
    assert any(umzug.BESTAETIGUNG_ENV in z and "nichts geaendert" in z for z in welt.ausgabe)


def test_ausfuehren_mit_bestaetigung(welt, monkeypatch):
    monkeypatch.setenv(umzug.BESTAETIGUNG_ENV, "1")
    assert welt.lauf("--ausfuehren") == 0
    soll = f"{PROJ}/{d.ordner_name({'id': B_FEST, 'title': 'Lesenacht'})}"
    karte = f"{soll}/{d.karten_datei({'id': K_BUEHNE, 'title': 'Bühnenplan'})}"
    assert welt.attrappe.unter(f"{PROJ}/VibeMind - Lesenacht") == []
    assert welt.attrappe.unter(soll) == sorted([f"{soll}/_overview.md", karte])
    assert "Aufbau um acht." in welt.attrappe.text(karte)
    assert welt.attrappe.text(karte).endswith("\nNotiz\n")                 # Nutzertext bleibt
    assert d.frontmatter_lesen(welt.attrappe.text(f"{soll}/_overview.md"))["stand"]
    # Waise ganz in den Papierkorb, sonst nichts
    assert [a for a, _ in welt.attrappe.papierkorb] == [f"{PROJ}/VibeMind - Zeltlager"]
    for unberuehrt in ("VibeMind - TODO Bühnenplan/_overview.md", "VibeMind - Ohne Kennung/_overview.md",
                       "VibeMind - Ohne Uebersicht/notiz.md", "Sponsoren/liste.md"):
        assert f"{PROJ}/{unberuehrt}" in welt.attrappe.dateien
    pfade = [b.get("path") or b.get("from") for _, b in welt.attrappe.schreibende()]
    assert not any("TODO" in p or "Ohne" in p or p.startswith(f"{PROJ}/Sponsoren") for p in pfade)
    # zweiter Lauf: Name passt, nichts mehr zu schreiben
    welt.attrappe.aufrufe.clear()
    welt.ausgabe.clear()
    assert welt.lauf("--ausfuehren") == 0
    assert _zeile(welt, d.ordner_name({"id": B_FEST, "title": "Lesenacht"})).startswith("neu darstellen")
    assert welt.attrappe.schreibende() == []


def test_hoechstgrenze_bricht_ab(welt, monkeypatch):
    for i in range(umzug.GRENZE_PAPIERKORB):
        _alt_ordner(welt.attrappe, f"VibeMind - Zeltlager {i}", _kennung(0x100 + i))
    monkeypatch.setenv(umzug.BESTAETIGUNG_ENV, "1")
    vorher = dict(welt.attrappe.dateien)
    assert welt.lauf("--ausfuehren") == 3
    assert welt.attrappe.dateien == vorher and welt.attrappe.schreibende() == []
    assert any(z.startswith("Abbruch") and "31" in z for z in welt.ausgabe)


def test_doppel_und_belegtes_ziel_bleiben_unberuehrt(welt, monkeypatch):
    soll = d.ordner_name({"id": B_FEST, "title": "Lesenacht"})
    _alt_ordner(welt.attrappe, soll, B_FEST)              # neuer Ordner gibt es schon
    plan = {s.ordner: s for s in umzug.planen(welt.kern, welt.lebende)}
    assert plan[soll].aktion == umzug.NEU
    assert plan["VibeMind - Lesenacht"].aktion == umzug.UNBERUEHRT
    assert "Doppel" in plan["VibeMind - Lesenacht"].grund


@pytest.mark.parametrize("art", ["escape", "escape_kurz", "lesefehler"])
def test_kaputter_ordner_wird_nie_angefasst(welt, monkeypatch, art):
    """Ein Ordner, dessen Kennung nicht lesbar ist: kein Abbruch des Umzugs, kein Papierkorb, kein
    Umbenennen - die anderen Ordner ziehen trotzdem um."""
    kaputt = "VibeMind - Lesenacht Herbst"
    idee = {"escape": "\\UFFFFFFFF", "escape_kurz": "\\x4"}.get(art, "\\U00110000")
    welt.attrappe.lege(f"{PROJ}/{kaputt}/_overview.md", f'---\nidea_id: "{idee}"\n---\n# Herbst\n')
    welt.attrappe.lege(f"{PROJ}/{kaputt}/Notiz.md", "meine Notiz\n")
    if art == "lesefehler":
        lesefehler_bei(welt.attrappe, f"{PROJ}/{kaputt}")
    vorher = {p: welt.attrappe.dateien[p] for p in welt.attrappe.unter(f"{PROJ}/{kaputt}")}
    monkeypatch.setenv(umzug.BESTAETIGUNG_ENV, "1")

    assert welt.lauf("--ausfuehren") == 0
    assert _zeile(welt, kaputt).startswith("unberuehrt")
    assert "Kennung nicht lesbar" in _zeile(welt, kaputt)
    assert {p: welt.attrappe.dateien[p] for p in welt.attrappe.unter(f"{PROJ}/{kaputt}")} == vorher
    pfade = [b.get("path") or b.get("from") for _, b in welt.attrappe.schreibende()]
    ziele = [b.get("to") for _, b in welt.attrappe.schreibende() if b.get("to")]
    assert not any(kaputt in p for p in pfade + ziele)
    # die anderen laufen: Lesenacht umgezogen, Waise im Papierkorb
    assert [a for a, _ in welt.attrappe.papierkorb] == [f"{PROJ}/VibeMind - Zeltlager"]
    soll = f"{PROJ}/{d.ordner_name({'id': B_FEST, 'title': 'Lesenacht'})}"
    assert f"{soll}/_overview.md" in welt.attrappe.dateien


def test_netzfehler_beim_planen_bricht_ganz_ab(welt, monkeypatch):
    lesefehler_bei(welt.attrappe, f"{PROJ}/VibeMind - Zeltlager", netz=True)
    monkeypatch.setenv(umzug.BESTAETIGUNG_ENV, "1")
    with pytest.raises(rk.KernNichtErreichbar):
        welt.lauf("--ausfuehren")
    assert welt.attrappe.schreibende() == []


def test_keine_lebenden_bubbles_bricht_ab(welt):
    assert umzug.main([], kern=welt.kern, lebende={}, ausgabe=welt.ausgabe.append) == 2
    assert welt.attrappe.aufrufe == []


def test_ohne_fern_datei_bricht_ab(welt, monkeypatch, tmp_path):
    monkeypatch.setenv(rk.FERN_ENV, str(tmp_path / "fehlt.json"))
    assert umzug.main([], lebende=welt.lebende, ausgabe=welt.ausgabe.append) == 2
    assert "Abbruch: Kern nicht nutzbar (FernDateiFehler)" in welt.ausgabe
    assert not any("fehlt.json" in z for z in welt.ausgabe)          # kein Pfad, kein Ausnahme-Text


def test_fehler_beim_ausfuehren_ohne_ausnahme_text(welt, monkeypatch):
    """Scheitert ein Ordner, steht in der FEHLER-Zeile nur der Fehlertyp mit HTTP-Status, nicht die
    Meldung des Kerns (sie kann Pfade mit Titeln tragen)."""
    def kaputt(pfad):
        raise _Fehler(f"EIO: write '/arbeit/{pfad}' (Lesenacht Sondertitel)")

    welt.attrappe.vor_schreiben = kaputt
    monkeypatch.setenv(umzug.BESTAETIGUNG_ENV, "1")
    assert welt.lauf("--ausfuehren") == 1
    fehler = [z for z in welt.ausgabe if z.startswith("FEHLER")]
    assert fehler == ["FEHLER    VibeMind - Lesenacht: KernAntwortFehler 500"]
    assert not any("EIO" in z or "Sondertitel" in z for z in welt.ausgabe)
