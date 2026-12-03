"""Database unreachable at start: a notice instead of an empty list, and a reload once it answers.

Incident: the app was started while the database server was down; the bubble list stayed empty and
never came back by itself. Invented ids and titles only.
"""
import threading
import time
import urllib.error

from ipc.canvas_manager import CanvasManager, is_connection_error


class _Idea:
    def __init__(self, idea_id, title):
        self.id = idea_id
        self.title = title
        self.description = ""
        self.score = 0
        self.status = ""
        self.metadata = {"position": {"x": 1.0, "y": 0.0, "z": 0.0}}


class _Repo:
    """Raises `fail` while `down` is set, otherwise hands out the ideas."""

    def __init__(self, ideas, fail):
        self.ideas = ideas
        self.fail = fail
        self.down = threading.Event()
        self.calls = 0

    def list_top_level(self, limit=50, order_by=None):
        self.calls += 1
        if self.down.is_set():
            raise self.fail
        return list(self.ideas)[:limit]

    def update(self, idea):
        pass


class _Backend:
    def __init__(self, repo):
        self.ideas_repo = repo
        self.bubbles = {}
        self.bubble_id_map = {}
        self.next_bubble_id = 1
        self.sent = []

    def send_message(self, message):
        self.sent.append(message)


def _manager(fail=None):
    repo = _Repo([_Idea("idee-a", "Quittenbeet"), _Idea("idee-b", "Regentonne")],
                 fail or urllib.error.URLError(ConnectionRefusedError(10061, "refused")))
    backend = _Backend(repo)
    mgr = CanvasManager(backend)
    mgr.retry_delays = [0.05]
    return mgr, repo, backend


def _types(backend, kind):
    return [m for m in backend.sent if m.get("type") == kind]


def _wait(cond, timeout=3.0):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_connection_errors_are_recognised():
    assert is_connection_error(urllib.error.URLError("down"))
    assert is_connection_error(TimeoutError("timed out"))
    assert is_connection_error(ConnectionRefusedError())
    assert is_connection_error(RuntimeError('Supabase GET ideas: {"code":"PGRST001"}'))
    assert not is_connection_error(RuntimeError('Supabase GET ideas: {"code":"PGRST301"}'))
    assert not is_connection_error(ValueError("bad"))


def test_down_at_start_notice_then_reload_when_back():
    mgr, repo, backend = _manager()
    repo.down.set()
    mgr.retry_delays = [0.3]
    assert mgr.get_all_bubbles() == []
    assert mgr.db_erreichbar is False
    assert _types(backend, "database_status") == [{"type": "database_status", "reachable": False}]
    repo.down.clear()
    assert _wait(lambda: _types(backend, "force_resync_bubbles"))
    assert _types(backend, "database_status")[-1] == {"type": "database_status", "reachable": True}
    assert mgr.db_erreichbar is True
    # the renderer's get_bubbles after force_resync finds the list again
    assert sorted(b["title"] for b in mgr.get_all_bubbles()) == ["Quittenbeet", "Regentonne"]
    mgr.stop_reconnect()


def test_outage_later_keeps_the_known_bubbles():
    mgr, repo, backend = _manager()
    assert len(mgr.get_all_bubbles()) == 2
    repo.down.set()
    mgr.retry_delays = [5]
    assert len(mgr.get_all_bubbles()) == 2       # kept instead of an empty list
    assert mgr.db_erreichbar is False
    mgr.stop_reconnect()


def test_notice_only_once_while_down_and_one_retry_thread():
    mgr, repo, backend = _manager()
    repo.down.set()
    mgr.retry_delays = [5]
    mgr.get_all_bubbles()
    mgr.get_all_bubbles()
    assert len(_types(backend, "database_status")) == 1
    assert sum(1 for t in threading.enumerate() if t.name == "db-reconnect") == 1
    mgr.stop_reconnect()


def test_other_errors_do_not_start_a_reconnect():
    mgr, repo, backend = _manager(RuntimeError('Supabase GET ideas: {"code":"PGRST301"}'))
    repo.down.set()
    mgr.get_all_bubbles()
    assert mgr.db_erreichbar is None
    assert _types(backend, "database_status") == []
