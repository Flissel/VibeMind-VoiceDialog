"""The first load of a bubble carries the metadata of its cards.

The app opens a bubble with the cards Python sends (entered_bubble); the renderer reads them from the
database itself only 5 s later. Without metadata every result card was called "White Paper" until then,
without state and button. The same card in the renderer: electron-app/card-view.test.js.
Invented ids and titles only.
"""
import json

import pytest

import electron_backend
from data import supabase_database
from data.models import CanvasNode
from ipc.canvas_manager import CanvasManager

IDEE = "0000000a"
PROTOTYP = {"art": "prototyp", "auftrag": "stadtfest0000001", "stand": "fertig", "fassung": 2}


class _Bubble:
    title = "Stadtfest"
    content: list = []


class _Karten:
    def __init__(self, nodes):
        self.nodes = nodes

    def list_nodes(self, limit=100):
        return self.nodes

    def list_edges(self, limit=100):
        return []


class _Backend:
    def __init__(self, nodes):
        self.canvas_repo = _Karten(nodes)
        self.ideas_repo = None
        self.bubbles = {1: _Bubble()}
        self.bubble_id_map = {IDEE: 1}
        self.db_id_map = {}
        self.node_id_map = {}
        self.current_bubble_id = None
        self.sent = []

    def send_message(self, message):
        self.sent.append(json.loads(json.dumps(message)))   # as it goes over stdout


@pytest.fixture(autouse=True)
def _no_database(monkeypatch):
    def refuse():
        raise supabase_database.SupabaseConfigError("no database in this test")

    monkeypatch.setattr(supabase_database, "_config", refuse)
    monkeypatch.setattr(electron_backend, "HAS_BUBBLE_TOOLS", False)
    monkeypatch.setattr(electron_backend, "_current_bubble_id", None)


def _entered(*nodes):
    backend = _Backend(list(nodes))
    CanvasManager(backend).enter_bubble(1)
    assert [m["type"] for m in backend.sent] == ["entered_bubble"]
    return backend.sent[0]["content"]


def _node(metadata):
    node = CanvasNode(id="v1", node_type="dokument", title="Buchungsseite Stadtfest", content="Prototyp zu dieser Idee.",
                      x=360.0, y=-300.0, linked_idea_id=IDEE)
    node.metadata = metadata
    return node


@pytest.mark.parametrize("stored", [PROTOTYP, json.dumps(PROTOTYP)])
def test_a_card_from_the_database_arrives_with_its_metadata(stored):
    row = {"id": "v1", "node_type": "dokument", "title": "Buchungsseite Stadtfest", "content": "Prototyp zu dieser Idee.",
           "x": 360.0, "y": -300.0, "linked_idea_id": IDEE, "metadata": stored}
    assert _entered(CanvasNode.from_dict(row)) == [{
        "id": "v1", "db_id": "v1", "type": "dokument", "position": {"x": 360.0, "y": -300.0},
        "content": {"title": "Buchungsseite Stadtfest", "text": "Prototyp zu dieser Idee."},
        "connections": [], "metadata": PROTOTYP}]


def test_metadata_as_text_is_read_like_content_json():
    assert _entered(_node(json.dumps(PROTOTYP)))[0]["metadata"] == PROTOTYP


@pytest.mark.parametrize("broken", [None, "{kaputt", "7", "[1]", 7, ["prototyp"]])
def test_only_an_object_is_sent_and_the_other_cards_stay(broken):
    cards = _entered(_node(broken), _node(PROTOTYP))
    assert "metadata" not in cards[0]
    assert cards[1]["metadata"] == PROTOTYP
