"""Worker A auf dem Kern-Weg (nur bei ausdruecklichem VIBEMIND_BUBBLE_SYNC_ZIEL=kern; Standard
ist der alte Weg in die PC-Kopie) - nur gegen Attrappen.

Kern: _kern_attrappe.KernAttrappe (im Speicher, dieselbe Leitung wie POST /rpc/workspace:*).
DB: ein Woerterbuch statt public.ideas/canvas_nodes/canvas_edges; die Outbox-Abfragen werden
ersetzt. Kein Netz, kein echter Kern, keine Datenbank. Beispieldaten erfunden.
"""
import copy
import sys
import types
import uuid
from pathlib import Path
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from publishing.bubble_sync import darstellung as d  # noqa: E402
from publishing.bubble_sync import rowboat_kern as rk  # noqa: E402
from publishing.bubble_sync import worker_db_to_fs as wa  # noqa: E402
from publishing.bubble_sync.render_md import USER_FENCE, render_canvas_note, render_overview  # noqa: E402
from _kern_attrappe import KernAttrappe, _Fehler, lesefehler_bei  # noqa: E402

PROJ = "knowledge/Projects"


def _kennung(n: int) -> str:
    return str(uuid.UUID(int=n << 96 | n))


B_FEST, B_ZELT = _kennung(0x1A), _kennung(0x2B)
K_BUEHNE, K_SPONS_A, K_SPONS_B, K_ZELT = _kennung(0x31), _kennung(0x32), _kennung(0x33), _kennung(0x34)


class DB:
    def __init__(self):
        self.bubbles: dict[str, dict] = {}
        self.karten: dict[str, dict] = {}
        self.kanten: list[dict] = []

    def daten(self, bubble_id, container=None):
        b = self.bubbles.get(bubble_id)
        if b is None:
            return None
        karten = [copy.deepcopy(k) for k in self.karten.values() if k["linked_idea_id"] == bubble_id]
        ids = {k["id"] for k in karten}
        return copy.deepcopy(b), karten, [dict(e) for e in self.kanten if e["from_node_id"] in ids]


@pytest.fixture
def welt(monkeypatch):
    attrappe = KernAttrappe()
    kern = rk.RowboatKern("http://kern.test:48765", attrappe.token, transport=attrappe)
    db = DB()
    db.bubbles[B_FEST] = {"id": B_FEST, "title": "Lesenacht", "status": "active", "tags": ["fest"],
                          "description": "Ein Fest in der Stadt.", "metadata": {}}
    db.karten[K_BUEHNE] = {"id": K_BUEHNE, "title": "Bühnenplan", "linked_idea_id": B_FEST,
                           "node_type": "note", "content": "Aufbau um acht.", "content_json": None}
    db.karten[K_SPONS_A] = {"id": K_SPONS_A, "title": "Sponsoren", "linked_idea_id": B_FEST,
                            "node_type": "note", "content": "Liste A", "content_json": None}
    db.karten[K_SPONS_B] = {"id": K_SPONS_B, "title": "Sponsoren", "linked_idea_id": B_FEST,
                            "node_type": "note", "content": "Liste B", "content_json": None}
    db.kanten.append({"id": "e1", "from_node_id": K_BUEHNE, "to_node_id": K_SPONS_A,
                      "edge_type": "expanded_from"})
    monkeypatch.setattr(wa, "_bubble_daten", db.daten)
    monkeypatch.setattr(wa, "_kern_bauen", lambda: kern)
    monkeypatch.setenv(wa.ZIEL_ENV, "kern")          # der Kern-Weg greift nur ausdruecklich
    monkeypatch.delenv(wa.DRY_RUN_ENV, raising=False)
    wa._trocken_gesehen.clear()
    return types.SimpleNamespace(attrappe=attrappe, kern=kern, db=db)


def lauf(welt, *bubbles):
    return wa._bubbles_in_kern({b: [f"zeile-{b[:4]}"] for b in bubbles}, "behaelter", "test")


def ordner(welt, bubble_id):
    return f"{PROJ}/{d.ordner_name(welt.db.bubbles[bubble_id])}"


def datei(welt, karten_id):
    k = welt.db.karten[karten_id]
    return f"{ordner(welt, k['linked_idea_id'])}/{d.karten_datei(k)}"


# ── Grundfaelle ──────────────────────────────────────────────────────────────

def test_neue_bubble_landet_im_kern(welt):
    assert lauf(welt, B_FEST) == [f"zeile-{B_FEST[:4]}"]
    o = ordner(welt, B_FEST)
    assert o == f"{PROJ}/VibeMind - Lesenacht ~{B_FEST.replace('-', '')[:8]}"
    assert welt.attrappe.unter(o) == sorted([f"{o}/_overview.md", datei(welt, K_BUEHNE),
                                             datei(welt, K_SPONS_A), datei(welt, K_SPONS_B)])
    # gleiche Titel -> zwei Dateien
    assert datei(welt, K_SPONS_A) != datei(welt, K_SPONS_B)
    fm = d.frontmatter_lesen(welt.attrappe.text(datei(welt, K_BUEHNE)))
    assert fm["canvas_node_id"] == K_BUEHNE and fm["weiterentwicklungen"] == [K_SPONS_A]
    assert d.frontmatter_lesen(welt.attrappe.text(f"{o}/_overview.md"))["idea_id"] == B_FEST
    # Uebersicht zuerst, dann Karten; alles atomar mit mkdirp (prueft die Attrappe)
    schreib = [b["path"] for k, b in welt.attrappe.schreibende()]
    assert schreib[0] == f"{o}/_overview.md"


def test_unveraenderter_stand_schreibt_nicht(welt):
    lauf(welt, B_FEST)
    vorher = len(welt.attrappe.schreibende())
    welt.attrappe.aufrufe.clear()
    assert lauf(welt, B_FEST)
    assert welt.attrappe.schreibende() == []
    assert "workspace:readFile" in welt.attrappe.kanaele()            # gelesen wurde
    assert vorher == 4


def test_aenderung_schreibt_mit_etag_und_nutzertext_bleibt(welt):
    lauf(welt, B_FEST)
    pfad = datei(welt, K_BUEHNE)
    welt.attrappe.lege(pfad, welt.attrappe.text(pfad) + "\nMeine Notiz zum Zeltlager\n")
    etag = welt.attrappe.etag(pfad)
    welt.db.karten[K_BUEHNE]["content"] = "Aufbau um neun."
    welt.attrappe.aufrufe.clear()
    lauf(welt, B_FEST)
    text = welt.attrappe.text(pfad)
    assert "Aufbau um neun." in text and text.endswith("\nMeine Notiz zum Zeltlager\n")
    assert text.count(USER_FENCE) == 1
    geschrieben = [b for k, b in welt.attrappe.schreibende() if k == "workspace:writeFile"]
    assert [b["path"] for b in geschrieben] == [pfad]                # nur diese Karte
    assert geschrieben[0]["opts"]["expectedEtag"] == etag


def test_etag_konflikt_ueberspringt_nur_diese_karte(welt, capsys):
    lauf(welt, B_FEST)
    pfad = datei(welt, K_BUEHNE)
    welt.db.karten[K_BUEHNE]["content"] = "Aufbau um neun."
    welt.db.karten[K_SPONS_A]["content"] = "Liste A, ergaenzt"

    def dazwischen(p):
        if p == pfad:                                    # jemand speichert gerade in Rowboat
            welt.attrappe.vor_schreiben = None
            welt.attrappe.lege(pfad, welt.attrappe.text(pfad) + "\nfrisch von Hand\n")

    welt.attrappe.vor_schreiben = dazwischen
    assert lauf(welt, B_FEST)                            # Bubble gilt trotzdem als erledigt
    assert welt.attrappe.text(pfad).endswith("frisch von Hand\n")
    assert "Aufbau um neun." not in welt.attrappe.text(pfad)
    assert "Liste A, ergaenzt" in welt.attrappe.text(datei(welt, K_SPONS_A))
    assert "Konflikt" in capsys.readouterr().out


def test_karte_geloescht_in_den_papierkorb(welt):
    lauf(welt, B_FEST)
    pfad = datei(welt, K_SPONS_B)
    del welt.db.karten[K_SPONS_B]
    lauf(welt, B_FEST)
    assert [a for a, _ in welt.attrappe.papierkorb] == [pfad]
    assert pfad not in welt.attrappe.dateien
    assert d.karten_datei({"id": K_SPONS_B, "title": "Sponsoren"})[:-3] not in \
        welt.attrappe.text(f"{ordner(welt, B_FEST)}/_overview.md")


def test_bubble_geloescht_ordner_in_den_papierkorb(welt):
    lauf(welt, B_FEST)
    o = ordner(welt, B_FEST)
    del welt.db.bubbles[B_FEST]
    assert lauf(welt, B_FEST)
    assert [a for a, _ in welt.attrappe.papierkorb] == [o]
    assert welt.attrappe.unter(o) == []
    assert not any(k == "workspace:remove" and b.get("opts", {}).get("trash") is not True
                   for k, b in welt.attrappe.aufrufe)


def test_titel_geaendert_umbenennen_statt_neu(welt):
    lauf(welt, B_FEST)
    alt_ordner = ordner(welt, B_FEST)
    alt_karte = datei(welt, K_BUEHNE)
    welt.attrappe.lege(alt_karte, welt.attrappe.text(alt_karte) + "\nNotiz bleibt\n")
    welt.db.bubbles[B_FEST]["title"] = "Lesenacht Sommer"
    welt.db.karten[K_BUEHNE]["title"] = "Bühnenplan neu"
    welt.attrappe.aufrufe.clear()
    lauf(welt, B_FEST)
    neu_ordner = ordner(welt, B_FEST)
    assert neu_ordner != alt_ordner and welt.attrappe.unter(alt_ordner) == []
    umbenannt = [(b["from"], b["to"]) for k, b in welt.attrappe.aufrufe if k == "workspace:rename"]
    assert umbenannt[0] == (alt_ordner, neu_ordner)
    neu_karte = datei(welt, K_BUEHNE)
    assert (f"{neu_ordner}/{alt_karte.rsplit('/', 1)[1]}", neu_karte) in umbenannt
    assert welt.attrappe.text(neu_karte).endswith("\nNotiz bleibt\n")
    assert "# Bühnenplan neu" in welt.attrappe.text(neu_karte)
    assert len(welt.attrappe.unter(neu_ordner)) == 4
    assert welt.attrappe.papierkorb == []


def test_zuordnung_ueber_kennung_nicht_titel(welt):
    welt.db.bubbles[B_ZELT] = {"id": B_ZELT, "title": "Lesenacht", "status": "", "tags": [],
                               "description": "", "metadata": {}}
    welt.db.karten[K_ZELT] = {"id": K_ZELT, "title": "Bühnenplan", "linked_idea_id": B_ZELT,
                              "node_type": "note", "content": "Zeltlager", "content_json": None}
    lauf(welt, B_FEST, B_ZELT)
    assert ordner(welt, B_FEST) != ordner(welt, B_ZELT)
    assert "Zeltlager" in welt.attrappe.text(datei(welt, K_ZELT))
    assert "Zeltlager" not in welt.attrappe.text(datei(welt, K_BUEHNE))
    del welt.db.bubbles[B_ZELT]
    lauf(welt, B_ZELT)
    assert [a for a, _ in welt.attrappe.papierkorb] == [ordner(welt, B_FEST).replace(
        d.kurzkennung(B_FEST), d.kurzkennung(B_ZELT))]
    assert len(welt.attrappe.unter(ordner(welt, B_FEST))) == 4


def test_fremde_dateien_bleiben(welt):
    lauf(welt, B_FEST)
    o = ordner(welt, B_FEST)
    welt.attrappe.lege(f"{o}/Meine Notiz.md", "---\ntitle: frei\n---\nText")
    welt.attrappe.lege(f"{o}/_requirements.md", "Anforderungen")
    welt.attrappe.lege(f"{o}/Unterpunkt.md", "---\nidea_id: kind-1\n---\nalte Kind-Idee")
    del welt.db.karten[K_SPONS_A]
    lauf(welt, B_FEST)
    assert {a for a, _ in welt.attrappe.papierkorb} == {f"{o}/{d.karten_datei({'id': K_SPONS_A, 'title': 'Sponsoren'})}"}
    for name in ("Meine Notiz.md", "_requirements.md", "Unterpunkt.md"):
        assert f"{o}/{name}" in welt.attrappe.dateien


def test_sicherung_keine_karten_nichts_in_den_papierkorb(welt, capsys):
    lauf(welt, B_FEST)
    for k in (K_BUEHNE, K_SPONS_A, K_SPONS_B):
        del welt.db.karten[k]
    lauf(welt, B_FEST)
    assert welt.attrappe.papierkorb == []
    assert "Sicherung" in capsys.readouterr().out


def test_alter_ordner_ohne_kennung_wird_gefunden_und_umbenannt(welt):
    alt = f"{PROJ}/VibeMind - Lesenacht"
    welt.attrappe.lege(f"{alt}/_overview.md", render_overview(bubble_id=B_FEST, overview_body="# alt\n"))
    note = {"id": K_BUEHNE, "title": "Bühnenplan", "content": "alt", "tags": [], "node_type": "note",
            "is_canvas": True, "has_content_json": False, "reformat_pending": False}
    welt.attrappe.lege(f"{alt}/Bühnenplan.md",
                       render_canvas_note(note, bubble_id=B_FEST, folder_name="VibeMind - Lesenacht")
                       + "\nalte Nutzernotiz\n")
    welt.attrappe.lege(f"{PROJ}/VibeMind - TODO Lesenacht/_overview.md",
                       render_overview(bubble_id=B_FEST, overview_body="# geschuetzt\n"))
    lauf(welt, B_FEST)
    o = ordner(welt, B_FEST)
    assert welt.attrappe.unter(alt) == []
    assert welt.attrappe.text(datei(welt, K_BUEHNE)).endswith("alte Nutzernotiz\n")
    assert "Aufbau um acht." in welt.attrappe.text(datei(welt, K_BUEHNE))
    assert len(welt.attrappe.unter(o)) == 4
    assert f"{PROJ}/VibeMind - TODO Lesenacht/_overview.md" in welt.attrappe.dateien   # nie angefasst


KAPUTT_UEBERSICHT = '---\nidea_id: "\\UFFFFFFFF"\ntitle: "Lesenacht \\uD800"\n---\n# Herbst\n'
KAPUTT_NOTIZ = '---\ncanvas_node_id: "\\U00110000"\n---\nmeine Notiz\n'


def _kaputter_ordner(welt, name: str, art: str) -> dict:
    """Ein Ordner, dessen Kennung nicht lesbar ist: ungueltige Escape-Folgen oder Lesefehler des
    Kerns. Gibt den Stand seiner Dateien zurueck (zum Vergleich: unberuehrt?)."""
    welt.attrappe.lege(f"{name}/_overview.md", KAPUTT_UEBERSICHT)
    welt.attrappe.lege(f"{name}/Notiz.md", KAPUTT_NOTIZ)
    if art == "lesefehler":
        lesefehler_bei(welt.attrappe, name)
    return {p: welt.attrappe.dateien[p] for p in welt.attrappe.unter(name)}


def _zweite_bubble(welt):
    welt.db.bubbles[B_ZELT] = {"id": B_ZELT, "title": "Lesenacht Winter", "status": "", "tags": [],
                               "description": "", "metadata": {}}
    welt.db.karten[K_ZELT] = {"id": K_ZELT, "title": "Zeltplan", "linked_idea_id": B_ZELT,
                              "node_type": "note", "content": "Zeltlager", "content_json": None}


def _beruehrt(welt, ordner_pfad: str) -> list:
    return [b for _, b in welt.attrappe.schreibende()
            if any(str(b.get(f, "")).startswith(ordner_pfad + "/") or b.get(f) == ordner_pfad
                   for f in ("path", "from", "to"))]


@pytest.mark.parametrize("art", ["escape", "lesefehler"])
def test_kaputter_ordner_haelt_die_anderen_nicht_auf(welt, capsys, art):
    """Drei Ordner, einer kaputt (alter Name ohne Kennung - wird fuer jede Bubble gelesen): die
    beiden guten werden abgeglichen, der kaputte bleibt unberuehrt und zaehlt als ohne Kennung."""
    _zweite_bubble(welt)
    lauf(welt, B_FEST, B_ZELT)
    kaputt = f"{PROJ}/VibeMind - Lesenacht Herbst"
    vorher = _kaputter_ordner(welt, kaputt, art)
    welt.db.karten[K_BUEHNE]["content"] = "Aufbau um neun."
    welt.db.karten[K_ZELT]["content"] = "Zeltlager, ergaenzt"
    welt.attrappe.aufrufe.clear()
    capsys.readouterr()

    erledigt = wa._bubbles_in_kern({B_FEST: ["zeile-fest"], B_ZELT: ["zeile-zelt"]}, "behaelter", "test")

    assert erledigt == ["zeile-fest", "zeile-zelt"]
    assert "Aufbau um neun." in welt.attrappe.text(datei(welt, K_BUEHNE))
    assert "Zeltlager, ergaenzt" in welt.attrappe.text(datei(welt, K_ZELT))
    assert {p: welt.attrappe.dateien[p] for p in welt.attrappe.unter(kaputt)} == vorher
    assert _beruehrt(welt, kaputt) == [] and welt.attrappe.papierkorb == []
    out = capsys.readouterr().out
    assert "FEHLER" not in out
    if art == "lesefehler":
        assert "Ordner ohne lesbare Kennung" in out
        assert out.count("Ordner ohne lesbare Kennung") == 1          # je Durchlauf einmal gelesen
        assert "Herbst" not in out                                    # kein Titel im Protokoll


@pytest.mark.parametrize("art", ["escape", "lesefehler"])
def test_kaputter_ordner_mit_kurzkennung_wird_nicht_ueberschrieben(welt, capsys, art):
    """Der kaputte Ordner traegt genau den Soll-Namen der Bubble: er zaehlt als ohne Kennung, wird
    aber weder ueberschrieben noch umbenannt noch in den Papierkorb gelegt."""
    kaputt = ordner(welt, B_FEST)
    vorher = _kaputter_ordner(welt, kaputt, art)
    capsys.readouterr()
    assert lauf(welt, B_FEST)
    assert {p: welt.attrappe.dateien[p] for p in welt.attrappe.unter(kaputt)} == vorher
    assert _beruehrt(welt, kaputt) == [] and welt.attrappe.papierkorb == []
    out = capsys.readouterr().out
    assert f"~{d.kurzkennung(B_FEST)}" in out and "Lesenacht" not in out
    if art == "lesefehler":
        assert f"Ordner ~{d.kurzkennung(B_FEST)}: _overview.md nicht lesbar" in out


def test_netzfehler_beim_ordner_lesen_laesst_zeile_offen(welt):
    """Haengt der Fehler am ganzen Kern (Leitung weg), zaehlt der Ordner NICHT als ohne Kennung -
    sonst wuerde ein zweiter Ordner angelegt; die Bubble bleibt offen fuer den naechsten Lauf."""
    lauf(welt, B_FEST)
    welt.db.bubbles[B_FEST]["title"] = "Lesenacht Sommer"          # alter Ordner muesste umbenannt werden
    alt = ordner(welt, B_FEST).replace("Lesenacht Sommer", "Lesenacht")
    lesefehler_bei(welt.attrappe, alt, netz=True)
    welt.attrappe.aufrufe.clear()
    assert lauf(welt, B_FEST) == []
    assert welt.attrappe.schreibende() == []


# ── Protokoll ohne Titel ─────────────────────────────────────────────────────

TITEL = ("Lesenacht", "Bühnenplan", "Sponsoren")


def test_fehler_beim_schreiben_protokolliert_keinen_titel(welt, capsys):
    """Der Kern scheitert mit einer Meldung, die den Pfad (also Bubble- und Kartentitel) enthaelt:
    ins Protokoll kommen nur Kurzkennung, Fehlertyp und HTTP-Status."""
    karte = datei(welt, K_BUEHNE)

    def kaputt(pfad):
        if pfad == karte:
            raise _Fehler(f"EIO: i/o error, write '/arbeit/{pfad}' (Lesenacht Sondertitel)")

    welt.attrappe.vor_schreiben = kaputt
    assert lauf(welt, B_FEST) == []                                  # Zeile bleibt offen
    out = capsys.readouterr().out
    zeile = next(z for z in out.splitlines() if "FEHLER" in z)
    assert zeile.endswith(f"Bubble ~{d.kurzkennung(B_FEST)} FEHLER: KernAntwortFehler 500")
    assert "EIO" not in out and "Sondertitel" not in out
    for titel in TITEL:
        assert titel not in out


def test_ganzer_lauf_protokolliert_keine_titel(welt, capsys, monkeypatch):
    """Neu anlegen, Titel aendern (umbenennen), Karte loeschen (Papierkorb), Trockenlauf: im
    Protokoll stehen Kurzkennungen und feste Woerter, nie Titel."""
    lauf(welt, B_FEST)
    welt.db.bubbles[B_FEST]["title"] = "Lesenacht Sommer"
    welt.db.karten[K_BUEHNE]["title"] = "Bühnenplan neu"
    welt.db.karten[K_SPONS_A]["content"] = "Liste A, ergaenzt"
    del welt.db.karten[K_SPONS_B]
    monkeypatch.setenv(wa.DRY_RUN_ENV, "1")
    lauf(welt, B_FEST)
    monkeypatch.delenv(wa.DRY_RUN_ENV)
    lauf(welt, B_FEST)
    out = capsys.readouterr().out
    for titel in TITEL:
        assert titel not in out
    assert f"umbenannt: Ordner ~{d.kurzkennung(B_FEST)} -> Ordner ~{d.kurzkennung(B_FEST)}" in out
    assert f"Papierkorb: Ordner ~{d.kurzkennung(B_FEST)}/Datei ~{d.kurzkennung(K_SPONS_B)}" in out
    assert f"geschrieben: Ordner ~{d.kurzkennung(B_FEST)}/_overview.md" in out


@pytest.mark.parametrize("exc, erwartet", [
    (rk.KernAntwortFehler(500, "internal", "ENOENT '/arbeit/knowledge/Projects/VibeMind - Lesenacht'"),
     "KernAntwortFehler 500"),
    (rk.KernAntwortFehler(403, "forbidden", "Lesenacht"), "KernAntwortFehler 403"),
    (rk.EtagKonflikt(500, "internal", "File was modified (ETag mismatch) Lesenacht"), "EtagKonflikt"),
    (rk.ZielBelegt(500, "internal", "Destination already exists: Lesenacht"), "ZielBelegt"),
    (rk.KernNichtErreichbar("Kern nicht erreichbar Lesenacht"), "KernNichtErreichbar"),
    (rk.PfadAbgewiesen("unzulaessiges Segment: 'knowledge/Projects/Lesenacht.'"), "PfadAbgewiesen"),
    (rk.FernDateiFehler("Fern-Datei fehlt (Lesenacht)"), "FernDateiFehler"),
    (TimeoutError("Lesenacht"), "TimeoutError"),
    (ValueError("alte Datei ohne Grenzlinie Lesenacht"), "ValueError"),
])
def test_fehler_kurz_ohne_text_der_ausnahme(exc, erwartet):
    assert wa._fehler_kurz(exc) == erwartet


def test_pfad_kurz_ohne_titel():
    kb, kk = d.kurzkennung(B_FEST), d.kurzkennung(K_BUEHNE)
    o = d.ordner_name({"id": B_FEST, "title": "Lesenacht"})
    k = d.karten_datei({"id": K_BUEHNE, "title": "Bühnenplan"})
    assert wa._pfad_kurz(f"{PROJ}/{o}") == f"Ordner ~{kb}"
    assert wa._pfad_kurz(f"{PROJ}/{o}/{k}") == f"Ordner ~{kb}/Datei ~{kk}"
    assert wa._pfad_kurz(f"{PROJ}/{o}/_overview.md") == f"Ordner ~{kb}/_overview.md"
    assert wa._pfad_kurz(f"{PROJ}/VibeMind - Lesenacht/Bühnenplan.md") == \
        "Ordner ohne Kennung/Datei ohne Kennung"


def test_pfad_kurz_zeigt_nur_marken_in_kennungsform():
    """``kennung_aus_name`` findet auch ``~Tom`` - das kann ein Stueck eines frei gewaehlten Namens
    sein. Ins Protokoll kommt eine Marke nur in der Form einer echten Kurzkennung."""
    echt = d.kurzkennung(str(uuid.uuid4()))
    assert d.kennung_aus_name("Notiz ~Tom.md") == "Tom"              # Zuordnung bleibt wie sie ist
    assert wa._pfad_kurz(f"{PROJ}/VibeMind - Lesenacht ~{echt}/Notiz ~Tom.md") == \
        f"Ordner ~{echt}/Datei ohne Kennung"
    assert wa._pfad_kurz(f"{PROJ}/VibeMind - Lesenacht ~zzzzqqqq/Liste ~{echt}.md") == \
        f"Ordner ohne Kennung/Datei ~{echt}"
    assert wa._pfad_kurz(f"{PROJ}/VibeMind - Lesenacht ~{echt[:5]}") == "Ordner ohne Kennung"


def test_boeser_titel_bleibt_unter_projects(welt):
    welt.db.karten[K_BUEHNE]["title"] = "../../config/security.json"
    welt.db.bubbles[B_FEST]["title"] = "..\\..\\server-key"
    lauf(welt, B_FEST)
    for k, b in welt.attrappe.schreibende():
        assert b["path"].startswith(PROJ + "/") and ".." not in b["path"]


# ── Trockenlauf, Outbox, Schalter ────────────────────────────────────────────

def _outbox(monkeypatch, idea_rows, canvas_rows):
    antworten = iter([idea_rows, canvas_rows] * 10)
    monkeypatch.setattr(wa._db, "query_via_docker", MagicMock(side_effect=lambda *a, **k: next(antworten)))
    ausgefuehrt = []
    monkeypatch.setattr(wa._db, "execute_via_docker",
                        MagicMock(side_effect=lambda sql, **k: ausgefuehrt.append(sql) or "OK"))
    monkeypatch.setattr(wa, "_save_hash_store", lambda *a, **k: None)
    return ausgefuehrt


IDEA_ROWS = [{"id": "zeile-ideen-1", "idea_id": "x", "bubble_id": B_FEST, "operation": "UPDATE"}]
CANVAS_ROWS = [{"id": "zeile-canvas-1", "node_id": "y", "bubble_id": B_FEST, "operation": "INSERT"}]


def test_drain_kern_markiert_erledigt(welt, monkeypatch):
    ausgefuehrt = _outbox(monkeypatch, IDEA_ROWS, CANVAS_ROWS)
    assert wa.drain_outbox("behaelter", {}) == 2
    assert any("mark_ideas_outbox_applied" in s for s in ausgefuehrt)
    assert any("mark_canvas_outbox_applied" in s for s in ausgefuehrt)
    assert len(welt.attrappe.unter(ordner(welt, B_FEST))) == 4


def test_trockenlauf_schreibt_nichts_und_markiert_nichts(welt, monkeypatch, capsys):
    lauf(welt, B_FEST)
    welt.db.bubbles[B_FEST]["title"] = "Lesenacht Sommer"
    welt.db.karten[K_BUEHNE]["content"] = "anders"
    del welt.db.karten[K_SPONS_B]
    welt.attrappe.aufrufe.clear()
    vorher = dict(welt.attrappe.dateien)
    monkeypatch.setenv(wa.DRY_RUN_ENV, "1")
    ausgefuehrt = _outbox(monkeypatch, IDEA_ROWS, CANVAS_ROWS)
    assert wa.drain_outbox("behaelter", {}) == 0
    assert welt.attrappe.schreibende() == [] and welt.attrappe.dateien == vorher
    assert ausgefuehrt == []
    out = capsys.readouterr().out
    assert "TROCKEN wuerde umbenannt" in out and "TROCKEN wuerde Papierkorb" in out
    assert "TROCKEN wuerde geschrieben" in out
    assert wa.drain_outbox("behaelter", {}) == 0                  # gleiche Zeilen: nicht noch einmal
    assert "TROCKEN" not in capsys.readouterr().out


def test_ohne_fern_datei_nichts_erledigt(welt, monkeypatch, tmp_path, capsys):
    monkeypatch.setenv(rk.FERN_ENV, str(tmp_path / "fehlt.json"))
    monkeypatch.setattr(wa, "_kern_bauen", rk.RowboatKern.aus_fern_datei)
    ausgefuehrt = _outbox(monkeypatch, IDEA_ROWS, CANVAS_ROWS)
    assert wa.drain_outbox("behaelter", {}) == 0
    assert ausgefuehrt == []
    out = capsys.readouterr().out
    assert "Outbox bleibt offen: FernDateiFehler" in out and "fehlt.json" not in out


def test_kern_fehler_laesst_zeile_offen(welt, monkeypatch):
    def kaputt(*a):
        raise TimeoutError()

    kern = rk.RowboatKern("http://kern.test", "x", transport=kaputt)
    monkeypatch.setattr(wa, "_kern_bauen", lambda: kern)
    assert lauf(welt, B_FEST) == []


def test_schalter_pc_nimmt_den_alten_weg(welt, monkeypatch):
    monkeypatch.setenv(wa.ZIEL_ENV, "pc")
    gerufen = []
    monkeypatch.setattr(wa, "_republish_bubbles_pc", lambda *a, **k: gerufen.append(a) or ["z"])
    assert wa._republish_bubbles({B_FEST: ["z"]}, "behaelter", {}, "test") == ["z"]
    assert gerufen and welt.attrappe.aufrufe == []
    monkeypatch.setenv(wa.ZIEL_ENV, "irgendwas")
    with pytest.raises(ValueError):
        wa._republish_bubbles({B_FEST: ["z"]}, "behaelter", {}, "test")
    for leer in ("", "  "):
        monkeypatch.setenv(wa.ZIEL_ENV, leer)
        assert wa._ziel() == "pc"
    monkeypatch.setenv(wa.ZIEL_ENV, " KERN ")
    assert wa._ziel() == "kern"
    monkeypatch.delenv(wa.ZIEL_ENV)
    assert wa._ziel() == "pc"


@pytest.mark.parametrize("trocken", [None, "1"])
def test_ohne_variable_alter_weg_und_kein_kern(monkeypatch, trocken):
    """Nach Merge und Neustart ohne VIBEMIND_BUBBLE_SYNC_ZIEL: alter Weg, RowboatKern wird nie
    gebaut und keine Fern-Datei gelesen - auch nicht mit gesetztem Trockenlauf."""
    monkeypatch.delenv(wa.ZIEL_ENV, raising=False)
    if trocken:
        monkeypatch.setenv(wa.DRY_RUN_ENV, trocken)
    else:
        monkeypatch.delenv(wa.DRY_RUN_ENV, raising=False)
    wa._trocken_gesehen.clear()

    def verboten(*a, **k):
        raise AssertionError("RowboatKern darf ohne ZIEL=kern nicht gebaut werden")

    monkeypatch.setattr(rk.RowboatKern, "__init__", verboten)
    monkeypatch.setattr(rk, "fern_ziel_laden", verboten)
    monkeypatch.setattr(wa, "_kern_bauen", verboten)
    monkeypatch.setattr(wa, "_bubbles_in_kern", verboten)
    monkeypatch.setattr(wa, "_record_folder_hashes", lambda *a, **k: 0)
    ausgefuehrt = _outbox(monkeypatch, IDEA_ROWS, CANVAS_ROWS)

    veroeffentlicht = []

    class FakeRepo:
        def get(self, bubble_id):
            return types.SimpleNamespace(title="Lesenacht")

    class FakePublisher:
        def publish_bubble(self, bubble_id):
            veroeffentlicht.append(bubble_id)

    fake_data = types.ModuleType("data")
    fake_data.IdeasRepository = FakeRepo
    fake_pub = types.ModuleType("publishing.ideas_publisher")
    fake_pub.IdeasPublisher = FakePublisher
    monkeypatch.setitem(sys.modules, "data", fake_data)
    monkeypatch.setitem(sys.modules, "publishing.ideas_publisher", fake_pub)

    assert wa.drain_outbox("behaelter", {}) == 2               # wie bisher: beide Zeilen erledigt
    assert veroeffentlicht == [B_FEST]
    assert any("mark_ideas_outbox_applied" in s for s in ausgefuehrt)
    assert any("mark_canvas_outbox_applied" in s for s in ausgefuehrt)


def test_bubble_daten_sql_nur_lesend(monkeypatch):
    gesehen = []
    monkeypatch.setattr(wa._db, "query_one", lambda sql, p, container=None: gesehen.append(sql) or {"id": B_FEST})
    monkeypatch.setattr(wa._db, "query_via_docker", lambda sql, p, container=None: gesehen.append(sql) or [])
    bubble, karten, kanten = wa._bubble_daten(B_FEST, "behaelter")
    assert bubble["id"] == B_FEST and karten == [] and kanten == []
    assert all(s.lstrip().upper().startswith("SELECT") for s in gesehen)
    monkeypatch.setattr(wa._db, "query_one", lambda *a, **k: None)
    assert wa._bubble_daten(B_FEST, "behaelter") is None
