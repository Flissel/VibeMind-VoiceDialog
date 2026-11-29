"""Ein gesprochener Satz traegt, was ein getippter am selben Ort traegt (Gehirn-Plan Schritt 2b).

Die Sprachschicht fragt die Seite, was auf dem Schirm liegt (``ort_frage``), und nimmt die Antwort
(``ort_stand``) gesaeubert mit: dazu die Abschrift, die Sitzung und die Marke "gesprochen". Die
Marke der Person (``eingabe``) traegt ein gesprochener Satz nie. Alle Saetze und Titel sind erfunden.
"""
import time

import pytest

from ipc import voice_manager
from ipc.voice_manager import VoiceManager, ort_saeubern, voice_context
from swarm.routing.brain_multihop_bridge import trace_of

ORT = {"space": "ideas", "ansicht": "bubble", "vorheriger_reiter": "sales",
       "bubble": {"id": "0a1b2c3d", "title": "Thema A"},
       "cards": [{"id": "k1", "title": "Karte 1"}], "cards_total": 1, "selection": ["k1"]}


def _manager():
    manager = VoiceManager.__new__(VoiceManager)
    manager.sent = []
    manager.send_message = manager.sent.append
    return manager


# ── Saeubern ──────────────────────────────────────────────────────────────

def test_the_place_of_the_page_passes_without_any_mark_of_the_person():
    claimed = dict(ORT, eingabe="getippt", eingabe_beleg="geraten", eingabe_art="getippt",
                   bestaetigt_nativ={"ja": True}, fernsteuerung_offen=True, trace_id="fremd",
                   sitzung="fremd", abschrift="untergeschoben")
    assert ort_saeubern(claimed) == ORT
    assert "eingabe" in claimed, "the message of the page is not changed in place"


@pytest.mark.parametrize("context", [None, "ideas", [], {}, {"space": 7}, {"space": "Nicht Ok"},
                                     {"bubble": {"id": "0a1b2c3d"}}])
def test_without_a_plain_space_there_is_no_place(context):
    assert ort_saeubern(context) is None


def test_a_place_too_large_goes_as_its_space_only():
    huge = dict(ORT, cards=[{"id": f"k{i}", "title": "x" * 500} for i in range(1000)])
    assert ort_saeubern(huge) == {"space": "ideas"}
    assert ort_saeubern({"space": "ideas", "odd": {1, 2}}) == {"space": "ideas"}


# ── Der Kontext des gesprochenen Satzes ───────────────────────────────────

def test_a_spoken_sentence_carries_place_transcript_and_session():
    ui = voice_context(ort=ORT, abschrift="  leg mal eine Notiz an  ", sitzung="0123456789abcdef").metadata["ui_context"]
    trace, rest = trace_of(ui)
    assert trace.startswith("sprache-")
    assert rest == dict(ORT, eingabe_art="gesprochen", abschrift="leg mal eine Notiz an", sitzung="0123456789abcdef")
    assert "eingabe" not in ui, "a spoken sentence is never a typed one"


def test_without_a_place_the_sentence_goes_as_before_with_its_trace_only():
    """A context is a signal of its own for the Brain; none is made up from transcript or session."""
    for ort in (None, {}, {"space": "Nicht Ok"}, "ideas"):
        ui = voice_context(ort=ort, abschrift="mach weiter", sitzung="0123456789abcdef").metadata["ui_context"]
        assert set(ui) == {"trace_id"}, ort
        assert trace_of(ui)[1] is None


@pytest.mark.parametrize("sitzung", [None, "", "kurz", "mit leer zeichen", 7, "x" * 65])
def test_only_a_plain_session_goes_along(sitzung):
    assert "sitzung" not in voice_context(ort=ORT, sitzung=sitzung).metadata["ui_context"]


def test_a_long_transcript_is_cut_and_an_empty_one_dropped():
    ui = voice_context(ort=ORT, abschrift="w" * 5000).metadata["ui_context"]
    assert len(ui["abschrift"]) == voice_manager.ABSCHRIFT_MAX_CHARS
    assert "abschrift" not in voice_context(ort=ORT, abschrift="   ").metadata["ui_context"]


# ── Frage und Antwort ─────────────────────────────────────────────────────

def test_the_voice_part_asks_the_page_and_takes_only_the_answer_to_its_question():
    manager = _manager()
    frage = manager._ort_fragen()
    assert manager.sent == [{"type": "ort_frage", "id": frage}]
    assert manager._ort_holen(frage) is None, "no answer yet"

    manager.ort_stand({"type": "ort_stand", "id": "andere-frage", "context": ORT})
    assert manager._ort_holen(frage) is None, "an answer to another question does not count"

    manager.ort_stand({"type": "ort_stand", "id": frage, "context": dict(ORT, eingabe="getippt")})
    assert manager._ort_holen(frage) == ORT

    zweite = manager._ort_fragen()
    assert manager._ort_holen(zweite) is None, "a new question starts empty"
    assert manager._ort_holen(frage) is None, "the old answer is gone with the new question"


def test_odd_answers_and_a_broken_channel_never_raise():
    manager = _manager()
    frage = manager._ort_fragen()
    for odd in (None, "x", {}, {"id": frage}, {"id": frage, "context": "kaputt"}):
        manager.ort_stand(odd)
    assert manager._ort_holen(frage) is None
    assert manager._ort_holen(None) is None

    def broken(_message):
        raise RuntimeError("channel closed")

    manager.send_message = broken
    assert manager._ort_fragen() is None


def test_the_transcript_counts_only_while_it_is_fresh(monkeypatch):
    manager = _manager()
    assert manager._abschrift_holen() is None
    manager._abschrift = ("leg mal eine Notiz an", time.monotonic())
    assert manager._abschrift_holen() == "leg mal eine Notiz an"
    manager._abschrift = ("von vorhin", time.monotonic() - voice_manager.ABSCHRIFT_MAX_AGE_S - 1)
    assert manager._abschrift_holen() is None


def test_the_dispatch_hands_place_transcript_and_session_to_the_orchestrator(monkeypatch):
    seen = {}

    class _Orchestrator:
        async def process_intent(self, text, context=None):
            seen["text"] = text
            seen["ui_context"] = (context.metadata or {}).get("ui_context")
            return "ok"

    import swarm.orchestrator as orchestrator_module
    monkeypatch.setattr(orchestrator_module, "get_orchestrator", lambda: _Orchestrator())
    monkeypatch.setenv(voice_manager.SESSION_ENV, "0123456789abcdef")
    manager = _manager()

    assert manager._run_orchestrator_blocking("Lege eine Notiz an", ort=ORT, abschrift="leg mal eine Notiz an") == "ok"
    ui = seen["ui_context"]
    assert seen["text"] == "Lege eine Notiz an", "the sentence stays the wording of the voice model"
    assert ui["space"] == "ideas" and ui["bubble"] == ORT["bubble"] and ui["cards"] == ORT["cards"]
    assert (ui["eingabe_art"], ui["abschrift"], ui["sitzung"]) == ("gesprochen", "leg mal eine Notiz an", "0123456789abcdef")
    assert "eingabe" not in ui


def test_a_spoken_sentence_is_exactly_the_contract_example():
    """The examples are the contract with the Brain (electron-app/vertrag/kontext_beispiele.v1.json)."""
    import json
    import pathlib

    datei = pathlib.Path(voice_manager.__file__).resolve().parents[2] / "electron-app" / "vertrag" / "kontext_beispiele.v1.json"
    beispiel = next(b for b in json.loads(datei.read_text(encoding="utf-8"))["beispiele"]
                    if b["name"] == "gesprochen in der Ideen-Uebersicht")["context"]
    von_der_seite = {k: v for k, v in beispiel.items() if k not in ("eingabe_art", "abschrift", "sitzung")}
    ui = voice_context(ort=von_der_seite, abschrift=beispiel["abschrift"], sitzung=beispiel["sitzung"]).metadata["ui_context"]
    assert trace_of(ui)[1] == beispiel


def test_the_backend_hands_the_answer_of_the_page_to_the_voice_part():
    import pathlib

    quelle = (pathlib.Path(voice_manager.__file__).resolve().parents[1] / "electron_backend.py").read_text(encoding="utf-8")
    assert 'elif msg_type == "ort_stand":' in quelle and "self._voice_mgr.ort_stand(message)" in quelle
