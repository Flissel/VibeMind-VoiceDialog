"""Prueft die Markdown-Darstellung fuer den Rowboat-Abgleich (darstellung.py, unverdrahtet).

Alle Beispiele sind erfunden (Bubble "Lesenacht"); Kennungen werden zur Laufzeit gebaut.
"""
import copy
import json
import sys
import uuid
from pathlib import Path

import pytest

# voice/python - Elternordner von publishing/ - damit `from publishing...` immer aufloest.
sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from publishing.bubble_sync import darstellung as d  # noqa: E402
from publishing.bubble_sync.render_md import USER_FENCE  # noqa: E402


def _kennung(n: int) -> str:
    """UUID-foermige Kennung, deren erste 8 Zeichen sich unterscheiden."""
    return str(uuid.UUID(int=n << 96 | n))


BUBBLE_ID = _kennung(1)
K_BUEHNE, K_SPONSOREN, K_ZELT, K_PAPIER = _kennung(2), _kennung(3), _kennung(4), _kennung(5)

SONDER = "a|b \\ c\nzweite Zeile <br> 🎪 # nicht Ueberschrift"


# ── Formate: hin und zurueck ────────────────────────────────────────────────

VERLUSTFREIE_BEISPIELE = {
    "note": {"type": "note", "title": "Bühnenplan", "text": "# Ablauf\n\n- Aufbau 8 Uhr\n- Probe | Ton\n",
             "tags": ["fest", "a,b", " rand "],
             "metadata": {"formatted_by": "NoteAgent", "created_at": "2026-01-02T03:04:05"}},
    "note_ohne_text": {"type": "note", "title": "Nur Titel"},
    "note_leer": {"type": "note", "text": ""},
    "table": {"type": "table", "title": "Kosten",
              "headers": ["Posten", "Betrag | Euro", ""],
              "rows": [["Bühne", "900", ""], ["Druck\nund Versand", "-120", "🎪"], ["| Rand", " x ", "\\"],
                       ["kurz"]]},
    "action_list": {"type": "action_list", "title": "Aufbau", "description": "Vor dem Fest\nerledigen",
                    "items": [
                        {"task": "Zelt bestellen", "status": "completed", "priority": "high"},
                        {"task": "[x] kein Haken", "status": "pending"},
                        {"task": "Strom klären", "status": "in_progress", "notes": "mit | Rand\nzwei",
                         "due_date": "2026-06-01", "assignee": "Rachel", "space": "IDEAS",
                         "action_type": "idea.create"},
                        {"task": "Ohne Status"},
                        {"task": "Blockiert", "status": "blocked", "priority": "critical"},
                        {"task": "", "status": "eigener Wert"},
                    ], "metadata": {"version": 2}},
    "pros_cons": {"type": "pros_cons", "title": "Festplatz", "topic": "Neuer Platz?",
                  "pros": [{"point": "Lageplan immer dabei", "weight": 4, "evidence": "Umfrage"},
                           {"point": "- beginnt mit Strich", "evidence": ""}],
                  "cons": [{"point": "Aushänge nötig", "weight": 2, "mitigation": "Plakate | Flyer"}],
                  "summary": {"overall_rating": 7, "recommendation": "Machen",
                              "key_decision_factors": ["Kosten", "Lage"]}},
    "pros_cons_table": {"type": "pros_cons_table", "pros": [], "cons": [{"point": "1. Punkt"}]},
    "swot": {"type": "swot", "title": "Sponsoren", "subject": "Paket",
             "strengths": [{"point": "Viele Helfer", "impact": "high", "evidence": "Liste"}],
             "weaknesses": [{"point": "Wenig Zeit", "impact": "medium", "mitigation": "früher planen"}],
             "opportunities": [{"point": "Neue Partner", "likelihood": "low", "action": "anrufen"}],
             "threats": [{"point": "Regen\nund Wind", "likelihood": "high", "contingency": "Zeltlager"}],
             "summary": {"strategic_position": "gut", "key_actions": ["Zelt", "## kein Kopf"]},
             "metadata": {"formatted_by": "SwotAgent"}},
    "technical_specs": {"type": "technical_specs", "title": "Bühne", "component": "Technik",
                        "specifications": [
                            {"category": "Strom", "requirement": "16 A pro Bühne", "priority": "must_have",
                             "acceptance_criteria": "Messung", "estimated_effort": "unknown",
                             "dependencies": ["Generator", "Kabel | lang"]},
                            {"category": "", "requirement": "Licht"}],
                        "architecture_decisions": [{"decision": "Mobiler Strom", "alternatives": [],
                                                    "rationale": "flexibel", "consequences": "Lärm"}],
                        "implementation_notes": "## Hinweis\n\n### Anforderungen\nbleibt Text\n"},
    "user_story": {"type": "user_story", "title": "Besuch", "epic": "Orientierung",
                   "stories": [
                       {"id": "US-001", "role": "Besucher", "want": "den **Plan** sehen",
                        "benefit": "ich die Bühne finde", "acceptance_criteria": ["Karte lädt", "offline"],
                        "priority": "could_have", "story_points": 3},
                       {"role": "Helfer*in", "want": "Schichten tauschen", "benefit": ""},
                       {"want": "nur Wunsch"}],
                   "personas": [{"name": "Familie", "role": "Gast", "goals": ["Spaß"]}]},
    "hierarchy": {"type": "hierarchy", "title": "Gliederung", "root_concept": "Lesenacht",
                  "levels": [
                      {"level": 1, "name": "Bereiche", "description": "oben",
                       "items": [{"name": "Bühne", "children": ["Ton", "Licht"]},
                                 {"name": "Zeltlager", "description": "Nacht", "parent": "Lesenacht"}]},
                      {"level": 2, "items": [{"name": "Ton → laut", "children": []}]},
                      {"level": 3, "name": "", "description": "", "items": []}],
                  "relationships": [{"from": "Bühne", "to": "Ton", "type": "parent_child", "strength": 5},
                                    {"from": "a → b", "to": "c"}]},
}


@pytest.mark.parametrize("name", sorted(VERLUSTFREIE_BEISPIELE))
def test_verlustfreie_formate_hin_und_zurueck(name):
    cj = VERLUSTFREIE_BEISPIELE[name]
    md = d.format_zu_md(cj)
    zurueck = d.md_zu_format(md, cj["type"])
    assert zurueck == cj, md
    assert json.dumps(zurueck, sort_keys=True) == json.dumps(cj, sort_keys=True)
    assert d.verlustfrei(cj)


def test_sonderzeichen_in_jedem_textfeld():
    """Ein Text mit |, Rueckstrich, Umbruch, <br>, Emoji, fuehrendem # bleibt ueberall gleich."""
    for cj in [
        {"type": "note", "title": SONDER, "text": SONDER, "tags": [SONDER]},
        {"type": "table", "title": SONDER, "headers": [SONDER], "rows": [[SONDER]]},
        {"type": "action_list", "description": SONDER, "items": [{"task": SONDER, "notes": SONDER}]},
        {"type": "pros_cons", "topic": SONDER, "pros": [{"point": SONDER}], "cons": []},
        {"type": "swot", "strengths": [{"point": SONDER, "evidence": SONDER}], "weaknesses": [],
         "opportunities": [], "threats": []},
        {"type": "technical_specs", "specifications": [{"category": SONDER, "requirement": SONDER,
                                                        "dependencies": [SONDER]}]},
        {"type": "user_story", "stories": [{"role": SONDER, "want": SONDER + "**", "benefit": "*" + SONDER}]},
        {"type": "hierarchy", "levels": [{"level": 1, "name": SONDER, "items": [{"name": SONDER,
                                                                             "children": [SONDER]}]}]},
    ]:
        assert d.md_zu_format(d.format_zu_md(cj), cj["type"]) == cj, cj["type"]


def test_tabelle_ist_markdown_tabelle_und_escaped():
    md = d.format_zu_md(VERLUSTFREIE_BEISPIELE["table"])
    zeilen = [z for z in md.split("\n") if z.startswith("|")]
    assert zeilen[0] == "| Posten | Betrag \\| Euro |  |"
    assert zeilen[1] == "| --- | --- | --- |"
    assert "Druck<br>und Versand" in zeilen[3]
    assert "\\-120" in zeilen[3]


def test_aufgabenliste_ist_checkliste():
    md = d.format_zu_md(VERLUSTFREIE_BEISPIELE["action_list"])
    assert "- [x] Zelt bestellen" in md
    assert "- [ ] \\[x] kein Haken" in md
    assert "  - Status: in Arbeit" in md
    assert "  - Status: ohne Angabe" in md


def test_aufgabenliste_haken_vom_nutzer_wird_erledigt():
    md = d.format_zu_md({"type": "action_list", "items": [{"task": "Zelt", "status": "pending"}]})
    geaendert = md.replace("- [ ] Zelt", "- [x] Zelt")
    assert d.md_zu_format(geaendert, "action_list")["items"] == [{"task": "Zelt", "status": "completed"}]


def test_swot_ueberschriften_und_lesbarkeit():
    md = d.format_zu_md(VERLUSTFREIE_BEISPIELE["swot"])
    for kopf in ("### Stärken", "### Schwächen", "### Chancen", "### Risiken", "### Fazit"):
        assert kopf in md
    assert "**Format:** SWOT-Analyse" in md
    assert "  - Wirkung: hoch" in md
    assert "<!-- weitere-felder:" in md      # metadata steht unsichtbar dabei


def test_hierarchie_als_verschachtelte_liste():
    md = d.format_zu_md(VERLUSTFREIE_BEISPIELE["hierarchy"])
    assert "### Ebene 1: Bereiche" in md
    assert "- Bühne\n  - Unterpunkte:\n    - Ton\n    - Licht" in md


def test_nutzer_kann_punkt_ergaenzen():
    md = d.format_zu_md({"type": "pros_cons", "pros": [{"point": "Lage"}], "cons": []})
    neu = md.replace("- Lage", "- Lage\n- Preis\n  - Gewicht: 2")
    assert d.md_zu_format(neu, "pros_cons")["pros"] == [{"point": "Lage"}, {"point": "Preis", "weight": 2}]


def test_unpassendes_markdown_gibt_none():
    md = d.format_zu_md(VERLUSTFREIE_BEISPIELE["swot"])
    assert d.md_zu_format(md.replace("### Stärken", "### Irgendwas"), "swot") is None
    assert d.md_zu_format(md.replace("  - Wirkung: hoch", "  - Gefuehl: hoch"), "swot") is None
    assert d.md_zu_format("Freier Text ohne Grammatik\n- und Liste", "pros_cons") is None
    assert d.md_zu_format(md.replace("  - Wirkung: hoch", "  - Wirkung: hoch\n  - Wirkung: gering"),
                          "swot") is None


@pytest.mark.parametrize("cj", [
    {"type": "kanban", "title": "Aufbau", "columns": [
        {"name": "Offen", "cards": [{"title": "Logo", "description": "für Banner", "priority": "high",
                                     "labels": ["Druck"]}]},
        {"name": "Fertig", "cards": []}]},
    {"type": "mindmap", "title": "Messe", "center": {"label": "Lesenacht", "description": "Mitte"},
     "branches": [{"label": "Licht", "children": [{"label": "Lampen", "children": [{"label": "LED"}]}]}]},
    {"type": "flowchart", "title": "Antrag", "description": "Weg zum Platz",
     "nodes": [{"id": "s", "type": "start", "label": "Start"},
               {"id": "p", "type": "decision", "label": "Antrag prüfen", "condition": "vollständig?"},
               {"id": "e", "type": "end", "label": "Ende"}],
     "edges": [{"from": "s", "to": "p"}, {"from": "p", "to": "e", "label": "Ja"}]},
])
def test_nur_hin_formate(cj):
    md = d.format_zu_md(cj)
    assert md.startswith("**Format:** ")
    assert "{" not in md                     # kein JSON
    assert d.md_zu_format(md, cj["type"]) is None
    assert not d.verlustfrei(cj)


def test_nur_hin_lesbar():
    assert "### Offen\n- Logo — für Banner\n  - Priorität: hoch" in d.format_zu_md(
        {"type": "kanban", "columns": [{"name": "Offen", "cards": [
            {"title": "Logo", "description": "für Banner", "priority": "high"}]}]})
    ablauf = d.format_zu_md({"type": "flowchart", "nodes": [{"id": "a", "type": "start", "label": "Los"},
                                                            {"id": "b", "type": "end", "label": "Ziel"}],
                             "edges": [{"from": "a", "to": "b", "label": "weiter"}]})
    assert "1. Start: Los" in ablauf and "- Los → Ziel (weiter)" in ablauf


def test_unbekannt_und_kaputt_lesbar_und_begrenzt():
    riesig = {"type": "comparison_table", "title": "Vergleich",
              "options": [{"name": f"Option {i}", "notes": "x" * 200} for i in range(100)]}
    md = d.format_zu_md(riesig)
    assert md.startswith("**Format:** comparison_table")
    assert len(md) < d.FALLBACK_MAX + 300
    assert "(gekürzt)" in md
    assert d.md_zu_format(md, "comparison_table") is None
    assert not d.verlustfrei(riesig)

    kaputt = '{"type": "swot", "strengths": [' + "x" * 5000
    md = d.format_zu_md(kaputt)
    assert "kein lesbares Format" in md and len(md) < d.FALLBACK_MAX + 300
    assert not d.verlustfrei(kaputt)
    for seltsam in (None, 5, [], {"type": 5}, {"type": "swot", "strengths": "x"}):
        assert isinstance(d.format_zu_md(seltsam), str)


def test_unbekannte_felder_machen_die_karte_nur_hin():
    """Felder ohne Grammatik gehen nicht still verloren: verlustfrei() sagt nein."""
    assert not d.verlustfrei({"type": "pros_cons", "pros": [{"point": "a", "farbe": "rot"}], "cons": []})
    md = d.format_zu_md({"type": "pros_cons", "pros": [{"point": "a", "farbe": "rot"}], "cons": []})
    assert "farbe: rot" in md                # sichtbar, nur eben nicht zurueck lesbar
    assert not d.verlustfrei({"type": "pros_cons", "pros": [{"point": "a", "weight": "3"}], "cons": []})
    assert not d.verlustfrei({"type": "pros_cons", "pros": [{"point": "a", "weight": True}], "cons": []})
    assert not d.verlustfrei({"type": "table", "headers": ["a"], "rows": [[1]]})
    assert not d.verlustfrei({"type": "table", "headers": ["a"], "rows": [[]]})
    assert not d.verlustfrei({"type": "swot", "strengths": [{"point": "a", "impact": "hoch"}],
                              "weaknesses": [], "opportunities": [], "threats": []})
    # unbekannte Felder auf oberster Ebene (z. B. metadata) gehen mit
    assert d.verlustfrei({"type": "note", "text": "x", "farbe": {"a": [1, "--> b"]}})


# ── Namen ────────────────────────────────────────────────────────────────────

def test_namen_tragen_die_kennung():
    bubble = {"id": BUBBLE_ID, "title": "Lesenacht"}
    assert d.ordner_name(bubble) == f"VibeMind - Lesenacht ~{BUBBLE_ID.replace('-', '')[:8]}"
    karte = {"id": K_BUEHNE, "title": "Bühnenplan"}
    name = d.karten_datei(karte)
    assert name == f"Bühnenplan ~{K_BUEHNE[:8]}.md"
    assert d.kennung_aus_name(name) == K_BUEHNE[:8]
    assert d.kennung_aus_name("Projects/" + d.ordner_name(bubble) + "/") == BUBBLE_ID[:8]
    assert d.kennung_aus_name("_overview.md") is None
    assert d.karten_datei({"id": "karte-1", "title": "Zeltlager"}) == "Zeltlager ~karte1.md"


def test_gleiche_titel_verschiedene_namen():
    a = d.karten_datei({"id": K_SPONSOREN, "title": "Sponsoren"})
    b = d.karten_datei({"id": K_ZELT, "title": "Sponsoren"})
    assert a != b


@pytest.mark.parametrize("titel", ["CON", "con.txt", "a/b", "..", "x" * 500, "<>:\"/\\|?*", "   ",
                                   "Plan: 1/2 [Entwurf] #3?", "Ende. ", "Zeile\nzwei\tTab\x00",
                                   "🎪" * 60, None, "é" * 50, "COM1"])
def test_boese_titel(titel):
    name = d.karten_datei({"id": K_BUEHNE, "title": titel})
    stamm = name[:-len(f" ~{K_BUEHNE[:8]}.md")]
    assert stamm and stamm == stamm.strip() and not stamm.endswith(".") and ".." not in name
    assert not any(c in stamm for c in '<>:"/\\|?*#^[]') and all(ord(c) >= 32 for c in stamm)
    assert stamm.split(".")[0].upper() not in {"CON", "PRN", "AUX", "NUL", "COM1", "LPT1"}
    assert len(stamm.encode("utf-8")) <= d.TITEL_MAX_BYTES + 1
    assert d.kennung_aus_name(name) == K_BUEHNE[:8]
    name.encode("utf-8")                      # kein halbes Zeichen


def test_boese_titel_ergebnisse():
    assert d.titel_saeubern("CON") == "_CON"
    assert d.titel_saeubern("..") == "Ohne Titel"
    assert d.titel_saeubern("a/b") == "a b"
    assert d.titel_saeubern("<>:") == "Ohne Titel"
    assert d.titel_saeubern("Bühne..Plan") == "Bühne.Plan"          # ".." lehnt der Kern ab
    assert ".." not in d.ordner_name({"id": BUBBLE_ID, "title": "Fest ... Zelt...."})


# ── Frontmatter ──────────────────────────────────────────────────────────────

def _karten():
    return {
        K_BUEHNE: {"id": K_BUEHNE, "title": "Bühnenplan", "linked_idea_id": BUBBLE_ID, "node_type": "note",
                   "content": "Bühnenplan", "content_json": VERLUSTFREIE_BEISPIELE["swot"]},
        K_SPONSOREN: {"id": K_SPONSOREN, "title": "Sponsoren", "linked_idea_id": BUBBLE_ID,
                      "node_type": "note", "content": "Liste der Sponsoren\n\n## Verbindungen\nnur Text",
                      "content_json": None},
        K_ZELT: {"id": K_ZELT, "title": "Sponsoren", "linked_idea_id": BUBBLE_ID, "node_type": "note",
                 "content": "", "content_json": json.dumps({"type": "mindmap", "center": {"label": "Zelt"},
                                                            "branches": []})},
        K_PAPIER: {"id": K_PAPIER, "title": "White Paper 2 von 3: Lesenacht", "linked_idea_id": BUBBLE_ID,
                   "node_type": "dokument", "content": "# Einleitung\n\nText.\n\n## Quellen\neigene Liste\n",
                   "content_json": {},
                   "metadata": {"art": "white_paper", "quellen": [K_BUEHNE, K_SPONSOREN, "fehlt-1"]}},
    }


KANTEN = [
    {"from_node_id": K_BUEHNE, "to_node_id": K_SPONSOREN, "edge_type": "related"},
    {"from_node_id": K_BUEHNE, "to_node_id": K_ZELT, "edge_type": "parent_child"},
    {"from_node_id": K_BUEHNE, "to_node_id": K_SPONSOREN, "edge_type": "expanded_from"},
    {"from_node_id": K_ZELT, "to_node_id": K_BUEHNE, "edge_type": "related"},   # eingehend
    {"from_node_id": K_BUEHNE, "to_node_id": "weg-1", "edge_type": "related"},  # Ziel ausserhalb
]


def test_frontmatter_flach_und_zuruecklesbar():
    karten = _karten()
    md = d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten)
    fm = d.frontmatter_lesen(md)
    assert fm["canvas_node_id"] == K_BUEHNE
    assert fm["idea_id"] == BUBBLE_ID
    assert fm["typ"] == "karte" and fm["format"] == "swot" and fm["title"] == "Bühnenplan"
    assert fm["nur_lesen"] == "nein"
    for wert in fm.values():
        assert isinstance(wert, str) or (isinstance(wert, list) and all(isinstance(x, str) for x in wert))
    block = md.split("\n---\n", 1)[0]
    assert "{" not in block and "[{" not in block
    assert all(z.startswith(("---", "  - ")) or ":" in z for z in block.split("\n"))


@pytest.mark.parametrize("titel", ['Ja: "nein" # kein Kommentar', "true", "123", "1e5", "2026-12-02",
                                   "- Strich", "a\\b\nc\td", "🎪 Fest", "", "null", "'x'", "[a, b]"])
def test_frontmatter_quoting(titel):
    md = d.karte_zu_md({"id": K_BUEHNE, "title": titel, "content": "x"}, [], {})
    assert d.frontmatter_lesen(md)["title"] == titel


def test_frontmatter_lesen_versteht_fremde_schreibweisen():
    fm = d.frontmatter_lesen("---\r\na: 'it''s'\r\nb: [x, \"y, z\"]\r\nc:\r\n- eins\r\n---\r\nText")
    assert fm == {"a": "it's", "b": ["x", "y, z"], "c": ["eins"]}
    assert d.frontmatter_lesen("kein Frontmatter") is None


# Ungueltige Escape-Folgen in doppelt gequoteten Texten (fremde oder kaputte Datei im Kern): wie
# ``_lesen`` - der Rueckstrich faellt weg, der Rest bleibt woertlich stehen, kein Fehler.
@pytest.mark.parametrize("roh, erwartet", [
    ("\\UFFFFFFFF", "UFFFFFFFF"),          # weit ueber 0x10FFFF (chr() wirft hier OverflowError)
    ("\\U00110000", "U00110000"),          # knapp ueber 0x10FFFF
    ("\\uD800", "uD800"),                  # Surrogat
    ("\\udfff", "udfff"),                  # Surrogat, Kleinbuchstaben
    ("\\x4", "x4"),                        # nur eine Ziffer, dann Textende
    ("\\u12", "u12"),                      # zu kurz
    ("\\U0001F60", "U0001F60"),            # zu kurz
    ("\\xg1", "xg1"),                      # keine Hex-Ziffer
    ("\\u12zz", "u12zz"),                  # Hex-Ziffern nicht vollstaendig
])
def test_yaml_ungueltige_escapes_bleiben_woertlich(roh, erwartet):
    for text in (f'"{roh}"', f'"{roh}', f'"vor {roh} nach"'):
        wert, _ = d._yaml_doppelt(text, 0)
        assert wert.replace("vor ", "").replace(" nach", "") == erwartet
    fm = d.frontmatter_lesen(f'---\ntitle: "Lesenacht {roh}"\nliste: ["{roh}", "b"]\n---\nText')
    assert fm == {"title": f"Lesenacht {erwartet}", "liste": [erwartet, "b"]}


@pytest.mark.parametrize("roh, erwartet", [
    ("\\u00e4", "ä"), ("\\u00C4", "Ä"), ("\\U0001F600", "\U0001F600"), ("\\x41", "A"),
    ("\\U0010FFFF", "\U0010FFFF"), ("\\uFFFD", "�"), ("\\n\\t", "\n\t"),
])
def test_yaml_gueltige_escapes_werden_dekodiert(roh, erwartet):
    assert d._yaml_doppelt(f'"{roh}"', 0) == (erwartet, len(roh) + 2)
    assert d.frontmatter_lesen(f'---\ntitle: "{roh}"\n---\n')["title"] == erwartet


def test_frontmatter_lesen_kaputte_datei_gibt_none(monkeypatch):
    kaputt = '---\nidea_id: "\\UFFFFFFFF"\ntitle: Lesenacht\n---\nText'
    assert d.frontmatter_lesen(kaputt) == {"idea_id": "UFFFFFFFF", "title": "Lesenacht"}

    # Was beim Parsen sonst noch werfen koennte, endet ebenfalls in None statt im Abbruch.
    def wirft(*a, **k):
        raise ValueError("kaputt")

    monkeypatch.setattr(d, "_yaml_skalar", wirft)
    assert d.frontmatter_lesen('---\ntitle: "Lesenacht"\n---\nText') is None


# ── Verbindungen und White Paper ─────────────────────────────────────────────

def test_verbindungen_in_frontmatter_und_als_links():
    karten = _karten()
    md = d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten)
    fm = d.frontmatter_lesen(md)
    assert fm["verwandt"] == sorted([K_SPONSOREN, "weg-1"])
    assert fm["unterpunkte"] == [K_ZELT]
    assert fm["weiterentwicklungen"] == [K_SPONSOREN]       # Ausgangskarte -> Weiterentwicklung
    assert "erweitert_aus" not in fm
    verbindungen = md.split("## Verbindungen\n", 1)[1].split(USER_FENCE)[0]
    ziel_sponsoren = d.karten_datei(karten[K_SPONSOREN])[:-3]
    ziel_zelt = d.karten_datei(karten[K_ZELT])[:-3]
    assert ziel_sponsoren != ziel_zelt                     # gleicher Titel, eindeutige Links
    assert f"### Verwandt\n- [[{ziel_sponsoren}]]" in verbindungen
    assert f"### Unterpunkte\n- [[{ziel_zelt}]]" in verbindungen
    assert f"### Weiterentwicklungen\n- [[{ziel_sponsoren}]]" in verbindungen
    assert "nicht in dieser Bubble" in verbindungen
    # eingehende Kante steht nur bei ihrer Ausgangskarte
    fm_zelt = d.frontmatter_lesen(d.karte_zu_md(karten[K_ZELT], KANTEN, karten))
    assert fm_zelt["verwandt"] == [K_BUEHNE] and fm_zelt["unterpunkte"] == []


def test_white_paper():
    karten = _karten()
    md = d.karte_zu_md(karten[K_PAPIER], KANTEN, karten)
    fm = d.frontmatter_lesen(md)
    assert fm["typ"] == "white_paper" and fm["nur_lesen"] == "ja" and fm["format"] == "white_paper"
    assert fm["title"] == "White Paper 2 von 3: Lesenacht"
    assert fm["quellen"] == [K_BUEHNE, K_SPONSOREN, "fehlt-1"]
    assert "# White Paper 2 von 3: Lesenacht\n" in md
    quellen = md.rsplit("\n## Quellen\n", 1)[1].split("\n## Verbindungen")[0]
    assert f"- [[{d.karten_datei(karten[K_BUEHNE])[:-3]}]]" in quellen
    assert f"- [[{d.karten_datei(karten[K_SPONSOREN])[:-3]}]]" in quellen
    gelesen = d.karte_lesen(md)
    assert gelesen["text"] == karten[K_PAPIER]["content"]    # eigener "## Quellen"-Abschnitt bleibt Text
    assert gelesen["content_json"] is None


def test_karte_ganz_hin_und_zurueck():
    karten = _karten()
    gelesen = d.karte_lesen(d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten))
    assert gelesen["content_json"] == VERLUSTFREIE_BEISPIELE["swot"]
    assert gelesen["stand_unveraendert"]
    text = d.karte_lesen(d.karte_zu_md(karten[K_SPONSOREN], KANTEN, karten))
    assert text["frontmatter"]["format"] == "text"
    assert text["text"] == karten[K_SPONSOREN]["content"]
    nur_hin = d.karte_lesen(d.karte_zu_md(karten[K_ZELT], KANTEN, karten))
    assert nur_hin["frontmatter"]["format"] == "mindmap" and nur_hin["content_json"] is None
    for name in VERLUSTFREIE_BEISPIELE:
        karte = {"id": K_BUEHNE, "title": "Bühnenplan", "content_json": VERLUSTFREIE_BEISPIELE[name]}
        assert d.karte_lesen(d.karte_zu_md(karte, [], {}))["content_json"] == VERLUSTFREIE_BEISPIELE[name]


def test_bubble_uebersicht():
    karten = _karten()
    bubble = {"id": BUBBLE_ID, "title": "Lesenacht", "status": "active", "tags": ["fest", "sommer"],
              "description": "Ein Fest in der Stadt.", "metadata": {"wurzeln": [K_BUEHNE, K_BUEHNE]}}
    md = d.bubble_zu_md(bubble, list(karten.values()))
    fm = d.frontmatter_lesen(md)
    assert fm["idea_id"] == BUBBLE_ID and fm["typ"] == "bubble" and fm["quelle"] == "vibemind"
    assert fm["title"] == "Lesenacht" and fm["status"] == "active"
    assert fm["tags"] == ["fest", "sommer"] and fm["wurzeln"] == [K_BUEHNE]
    assert "stand" in fm
    for k in (K_BUEHNE, K_SPONSOREN, K_ZELT):
        assert f"[[{d.karten_datei(karten[k])[:-3]}]]" in md
    assert "## White Paper\n- [[" in md
    alt = d.bubble_zu_md({"id": BUBBLE_ID, "title": "Lesenacht", "metadata": {"wurzel": K_ZELT}}, [])
    assert d.frontmatter_lesen(alt)["wurzeln"] == [K_ZELT]
    assert "_Noch keine Karten._" in alt


# ── stand und Grenzlinie ─────────────────────────────────────────────────────

def test_stand_stabil_und_unabhaengig_von_schluesselreihenfolge():
    karten = _karten()
    eins = d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten)
    umgedreht = copy.deepcopy(karten[K_BUEHNE])
    umgedreht["content_json"] = dict(reversed(list(umgedreht["content_json"].items())))
    umgedreht["content_json"]["metadata"] = dict(reversed(list(umgedreht["content_json"]["metadata"].items())))
    zwei = d.karte_zu_md(umgedreht, list(reversed(KANTEN)), karten)
    assert eins == zwei
    assert d.frontmatter_lesen(eins)["stand"] == d.stand_aus_md(eins)


def test_stand_aendert_sich_mit_dem_inhalt():
    karten = _karten()
    vorher = d.frontmatter_lesen(d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten))["stand"]
    geaendert = copy.deepcopy(karten[K_BUEHNE])
    geaendert["content_json"]["strengths"][0]["point"] = "Mehr Helfer"
    nachher = d.frontmatter_lesen(d.karte_zu_md(geaendert, KANTEN, karten))["stand"]
    assert vorher != nachher
    ohne_kante = d.frontmatter_lesen(d.karte_zu_md(karten[K_BUEHNE], KANTEN[1:], karten))["stand"]
    assert ohne_kante != vorher


def test_nutzertext_aendert_stand_nicht_und_bleibt_erhalten():
    karten = _karten()
    alt = d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten)
    mit_notiz = alt + "\nMeine Notiz zum Zeltlager\n- noch prüfen\n"
    assert d.stand_aus_md(mit_notiz) == d.stand_aus_md(alt)
    assert d.karte_lesen(mit_notiz)["stand_unveraendert"]
    assert "Meine Notiz" in d.karte_lesen(mit_notiz)["nutzertext"]

    geaendert = copy.deepcopy(karten[K_BUEHNE])
    geaendert["title"] = "Bühnenplan neu"
    neu = d.karte_zu_md(geaendert, KANTEN, karten)
    zusammen = d.zusammenfuehren(mit_notiz, neu)
    assert "# Bühnenplan neu" in zusammen
    assert zusammen.endswith("\nMeine Notiz zum Zeltlager\n- noch prüfen\n")
    assert zusammen.count(USER_FENCE) == 1
    assert d.zusammenfuehren(zusammen, neu) == zusammen          # wiederholbar
    assert d.zusammenfuehren(None, neu) == neu
    assert d.zusammenfuehren(alt, neu) == neu                    # ohne Nutzertext nichts dazu
    with pytest.raises(ValueError):
        d.zusammenfuehren("---\ntitle: x\n---\n\nohne Linie", neu)


def test_bearbeitung_im_verwalteten_teil_wird_erkannt():
    karten = _karten()
    md = d.karte_zu_md(karten[K_BUEHNE], KANTEN, karten)
    bearbeitet = md.replace("- Viele Helfer", "- Viele Helfer\n- Gute Lage")
    gelesen = d.karte_lesen(bearbeitet)
    assert not gelesen["stand_unveraendert"]
    assert [s["point"] for s in gelesen["content_json"]["strengths"]] == ["Viele Helfer", "Gute Lage"]


def test_modul_ohne_io():
    """Reine Funktionen: nur diese Importe, kein open()."""
    import ast
    baum = ast.parse(Path(d.__file__).read_text(encoding="utf-8"))
    module = set()
    for knoten in ast.walk(baum):
        if isinstance(knoten, ast.Import):
            module |= {a.name for a in knoten.names}
        elif isinstance(knoten, ast.ImportFrom):
            module.add(("." * knoten.level) + (knoten.module or ""))
        elif isinstance(knoten, ast.Call) and isinstance(knoten.func, ast.Name):
            assert knoten.func.id not in ("open", "exec", "eval", "__import__")
    assert module <= {"__future__", "hashlib", "json", "re", "unicodedata", "typing", ".render_md"}
