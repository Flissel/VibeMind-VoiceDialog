"""Tests for the async Supermemory client (old call shape on SDK v5), with a fake SDK."""

import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from memory.supermemory_client import AsyncMemoryClient, _clean_metadata, create_async_memory_client


class _FakeDocs:
    def __init__(self, sdk):
        self._sdk = sdk

    async def delete(self, namespace, *, ids):
        self._sdk.store[namespace] = [d for d in self._sdk.store.get(namespace, []) if d["id"] not in ids]
        self._sdk.deleted.extend(ids)


class _FakeSdk:
    def __init__(self):
        self.store = {}
        self.calls = []
        self.deleted = []
        self.documents = _FakeDocs(self)

    async def add(self, namespace, **kwargs):
        self.calls.append(("add", namespace, kwargs))
        doc_id = kwargs.get("id") or f"d{sum(len(v) for v in self.store.values()) + 1}"
        self.store.setdefault(namespace, []).append(
            {"id": doc_id, "content": kwargs["content"], "metadata": kwargs.get("metadata", {})}
        )
        return {"id": doc_id, "status": "queued"}

    async def search(self, namespace, *, query, limit, search_mode):
        self.calls.append(("search", namespace, {"query": query, "limit": limit, "search_mode": search_mode}))
        results = []
        for i, doc in enumerate(self.store.get(namespace, [])):
            results.append({"id": doc["id"], "chunk": doc["content"], "metadata": doc["metadata"],
                            "similarity": 0.9 - i * 0.1})
        return {"results": results[:limit]}

    async def list(self, namespace, kind, *, limit, filter=None):
        docs = self.store.get(namespace, [])
        if filter:
            docs = [d for d in docs if _matches(filter, d["metadata"])]
        return {"documents": [{"id": d["id"]} for d in docs[:limit]]}


def _matches(expr, metadata):
    if expr["operator"] == "or":
        return any(_matches(e, metadata) for e in expr["operands"])
    return metadata.get(expr["field"]) == expr["value"]


def _run(coro):
    return asyncio.run(coro)


def test_clean_metadata_drops_none_and_serializes_objects():
    cleaned = _clean_metadata({"a": None, "b": "x", "c": 3, "d": True, "e": {"k": 1}, "f": ["p", "q"]})
    assert cleaned == {"b": "x", "c": 3, "d": True, "e": '{"k": 1}', "f": ["p", "q"]}


def test_documents_add_maps_container_tag_to_namespace():
    sdk = _FakeSdk()
    client = AsyncMemoryClient(sdk)
    ref = _run(client.documents.add(content="hallo", container_tag="ns-a",
                                    metadata={"type": "x", "summary": None}, custom_id="c1"))
    assert ref.id == "c1" and ref.status == "queued"
    assert sdk.calls[0] == ("add", "ns-a", {"content": "hallo", "metadata": {"type": "x"}, "id": "c1"})


def test_dreaming_is_passed_when_configured():
    sdk = _FakeSdk()
    client = AsyncMemoryClient(sdk, dreaming="instant")
    _run(client.memories.add(content="hallo", container_tag="ns-a"))
    assert sdk.calls[0][2]["dreaming"] == "instant"


def test_search_execute_returns_old_shape_sorted_across_namespaces():
    sdk = _FakeSdk()
    client = AsyncMemoryClient(sdk)
    _run(client.documents.add(content="eins", container_tag="ns-a", metadata={"k": "1"}))
    _run(client.documents.add(content="zwei", container_tag="ns-a", metadata={"k": "2"}))
    _run(client.documents.add(content="drei", container_tag="ns-b", metadata={"k": "3"}))
    response = _run(client.search.execute(q="frage", container_tags=["ns-a", "ns-b"], limit=2))
    assert [r.content for r in response.results] == ["eins", "drei"]
    assert response.results[0].metadata == {"k": "1"}
    assert response.results[0].to_dict()["content"] == "eins"
    assert all(call[2]["search_mode"] == "chunks" for call in sdk.calls if call[0] == "search")


def test_bulk_delete_removes_namespace_and_session_tagged_docs():
    sdk = _FakeSdk()
    client = AsyncMemoryClient(sdk)
    _run(client.documents.add(content="a", container_tag="ns-a", metadata={"session_tag": "s-1"}))
    _run(client.documents.add(content="b", container_tag="ns-a", metadata={"session_tag": "s-2"}))
    _run(client.documents.add(content="c", container_tag="s-1"))
    deleted = _run(client.documents.bulk_delete(container_tags=["s-1"]))
    assert deleted == 2
    assert [d["content"] for d in sdk.store["ns-a"]] == ["b"]
    assert sdk.store["s-1"] == []


def test_bulk_delete_session_tag_matches_session_id_in_known_namespace():
    sdk = _FakeSdk()
    sdk.store["ns-tasks"] = [
        {"id": "t1", "content": "x", "metadata": {"session_id": "abc"}},
        {"id": "t2", "content": "y", "metadata": {"session_id": "other"}},
    ]
    client = AsyncMemoryClient(sdk, namespaces=["ns-tasks"])
    deleted = _run(client.documents.bulk_delete(container_tags=["vibemind-session-abc"]))
    assert deleted == 1
    assert [d["id"] for d in sdk.store["ns-tasks"]] == ["t2"]


def test_create_client_without_key_returns_none(monkeypatch):
    monkeypatch.delenv("SUPERMEMORY_API_KEY", raising=False)
    assert create_async_memory_client("[Test]") is None


def test_create_client_uses_base_url(monkeypatch):
    monkeypatch.setenv("SUPERMEMORY_API_KEY", "test-key")
    monkeypatch.setenv("SUPERMEMORY_BASE_URL", "http://127.0.0.1:9")
    client = create_async_memory_client("[Test]")
    assert client is not None


# --- legacy SupermemoryClient and tools/memory_tools.py honour SUPERMEMORY_BASE_URL ---

class _FakeResponse:
    status_code = 200

    def raise_for_status(self):
        return None

    def json(self):
        return {"results": []}


def _record_posts():
    import memory.supermemory_client as smc
    calls = []
    original = smc.requests.post

    def fake_post(url, *args, **kwargs):
        calls.append(url)
        return _FakeResponse()

    smc.requests.post = fake_post
    return calls, lambda: setattr(smc.requests, "post", original)


def test_legacy_client_uses_base_url_and_never_calls_hosted_api(monkeypatch):
    from memory.supermemory_client import SupermemoryClient
    monkeypatch.setenv("SUPERMEMORY_BASE_URL", "http://127.0.0.1:9/")
    calls, restore = _record_posts()
    try:
        client = SupermemoryClient(api_key="test-key")
        assert client.base_url == "http://127.0.0.1:9/v3"
        client.store_memory("hallo", {"type": "probe"})
        client.retrieve_context("s-1", "frage")
    finally:
        restore()
    assert calls, "expected the client to post somewhere"
    assert all(url.startswith("http://127.0.0.1:9/v3/") for url in calls)
    assert not any("api.supermemory.ai" in url for url in calls)


def test_legacy_client_without_base_url_keeps_hosted_api(monkeypatch):
    from memory.supermemory_client import SupermemoryClient
    monkeypatch.delenv("SUPERMEMORY_BASE_URL", raising=False)
    assert SupermemoryClient(api_key="test-key").base_url == "https://api.supermemory.ai/v3"


def test_memory_tools_with_base_url_send_nothing_to_hosted_api(monkeypatch):
    import tools.memory_tools as memory_tools
    monkeypatch.setenv("SUPERMEMORY_API_KEY", "test-key")
    monkeypatch.setenv("SUPERMEMORY_BASE_URL", "http://127.0.0.1:9")
    calls, restore = _record_posts()
    try:
        _run(memory_tools.store_command_history("probe befehl", app_context="editor"))
        _run(memory_tools.get_frequent_commands(app_context="editor"))
    finally:
        restore()
    assert not any("api.supermemory.ai" in url for url in calls)
