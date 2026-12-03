"""
Supermemory Client for Multi-Agent Voice System

Handles storage and retrieval of:
- Conversation context across agent handoffs
- User preferences and habits
- Project knowledge and information
"""

import os
import json
import logging
import requests
from typing import Dict, List, Optional, Any, Sequence
from datetime import datetime
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

load_dotenv()

HOSTED_API_URL = "https://api.supermemory.ai"


def configured_base_url() -> Optional[str]:
    """SUPERMEMORY_BASE_URL (e.g. a self-hosted server) without trailing slash, or None for the hosted API."""
    value = (os.getenv("SUPERMEMORY_BASE_URL") or "").strip()
    return value.rstrip("/") or None


class SupermemoryClient:
    """Client for Supermemory AI memory API"""

    def __init__(self, api_key: Optional[str] = None):
        self.api_key = api_key or os.getenv("SUPERMEMORY_API_KEY")

        if not self.api_key:
            raise ValueError("SUPERMEMORY_API_KEY not found in environment")

        self.base_url = f"{configured_base_url() or HOSTED_API_URL}/v3"
        self.headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json"
        }

    def store_memory(
        self,
        content: str,
        metadata: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        Store a memory in Supermemory

        Args:
            content: The text content to store
            metadata: Optional metadata dict

        Returns:
            Response from Supermemory API
        """
        url = f"{self.base_url}/memories"

        payload = {
            "content": content,
            "metadata": metadata or {}
        }

        response = requests.post(url, headers=self.headers, json=payload, timeout=10)
        response.raise_for_status()

        return response.json()

    def store_conversation(
        self,
        session_id: str,
        agent_name: str,
        messages: List[Dict[str, str]],
        handoff_to: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Store conversation context for agent handoffs

        Args:
            session_id: Unique session identifier
            agent_name: Name of the agent (ConversationalMemory, ProjectManager, etc.)
            messages: List of message dicts with 'role' and 'content'
            handoff_to: Optional target agent for handoff

        Returns:
            Supermemory response
        """
        content = f"Conversation with {agent_name}\n\n"
        content += "\n".join([
            f"{msg.get('role', 'unknown')}: {msg.get('content', '')}"
            for msg in messages
        ])

        metadata = {
            "type": "conversation",
            "session_id": session_id,
            "agent": agent_name,
            "timestamp": datetime.utcnow().isoformat(),
            "message_count": len(messages),
            "handoff_to": handoff_to
        }

        return self.store_memory(content, metadata)

    def store_user_preference(
        self,
        session_id: str,
        preference_key: str,
        preference_value: Any
    ) -> Dict[str, Any]:
        """
        Store a user preference

        Args:
            session_id: User session ID
            preference_key: Preference identifier (e.g., "default_editor", "coding_style")
            preference_value: Preference value

        Returns:
            Supermemory response
        """
        content = f"User Preference: {preference_key} = {preference_value}"

        metadata = {
            "type": "user_preference",
            "session_id": session_id,
            "preference_key": preference_key,
            "timestamp": datetime.utcnow().isoformat()
        }

        return self.store_memory(content, metadata)

    def store_project_info(
        self,
        session_id: str,
        project_name: str,
        project_details: Dict[str, Any]
    ) -> Dict[str, Any]:
        """
        Store project information

        Args:
            session_id: User session ID
            project_name: Name of the project
            project_details: Project information dict

        Returns:
            Supermemory response
        """
        content = f"Project: {project_name}\n\n"
        content += json.dumps(project_details, indent=2)

        metadata = {
            "type": "project",
            "session_id": session_id,
            "project_name": project_name,
            "timestamp": datetime.utcnow().isoformat()
        }

        return self.store_memory(content, metadata)

    def retrieve_context(
        self,
        session_id: str,
        query: str,
        limit: int = 10
    ) -> List[Dict[str, Any]]:
        """
        Retrieve relevant context from memory

        Args:
            session_id: Session ID to filter by
            query: Search query
            limit: Maximum number of results

        Returns:
            List of memory items
        """
        # Note: Supermemory API search endpoint may vary by version
        # Try different payload formats as API may vary

        # Try different payload formats (API might expect different field names)
        payloads_to_try = [
            # Format 1: Standard with q
            {"q": query, "top_k": limit},
            # Format 2: With content
            {"content": query, "limit": limit},
            # Format 3: Just query
            {"query": query, "limit": limit},
            # Format 4: With filters
            {"query": query, "filters": {"session_id": session_id}, "limit": limit},
        ]

        url = f"{self.base_url}/search"

        for payload in payloads_to_try:
            try:
                response = requests.post(url, headers=self.headers, json=payload, timeout=10)
                if response.status_code == 400:
                    # Try next payload format
                    continue
                if response.status_code == 404:
                    break  # Endpoint doesn't exist
                response.raise_for_status()
                result = response.json()
                # Handle different response formats
                return result.get("results", result.get("memories", result.get("data", [])))
            except requests.exceptions.HTTPError as e:
                if "400" in str(e):
                    continue  # Try next payload format
                print(f"[Supermemory] Retrieval error: {e}")
                break
            except Exception as e:
                print(f"[Supermemory] Retrieval error: {e}")
                break

        # All formats failed - return empty (will fall back to local search)
        print(f"[Supermemory] Search failed - check API docs for correct format")
        return []

    def get_conversation_history(
        self,
        session_id: str
    ) -> List[Dict[str, Any]]:
        """
        Get all conversation history for a session

        Args:
            session_id: Session ID

        Returns:
            List of conversation memories, sorted by timestamp
        """
        return self.retrieve_context(
            session_id=session_id,
            query="conversation",
            limit=50
        )

    def get_user_preferences(
        self,
        session_id: str
    ) -> Dict[str, Any]:
        """
        Get user preferences for a session

        Args:
            session_id: Session ID

        Returns:
            Dict of preference_key: preference_value
        """
        logger.debug("get_user_preferences: session_id=%s", session_id)
        results = self.retrieve_context(
            session_id=session_id,
            query="user preference",
            limit=50
        )

        preferences = {}
        for result in results:
            metadata = result.get("metadata", {})
            if metadata.get("type") == "user_preference":
                key = metadata.get("preference_key")
                # Extract value from content
                content = result.get("content", "")
                if "=" in content:
                    value = content.split("=", 1)[1].strip()
                    preferences[key] = value

        return preferences

    def get_projects(
        self,
        session_id: str
    ) -> List[Dict[str, Any]]:
        """
        Get project information for a session

        Args:
            session_id: Session ID

        Returns:
            List of project dicts
        """
        logger.debug("get_projects: session_id=%s", session_id)
        results = self.retrieve_context(
            session_id=session_id,
            query="project",
            limit=20
        )

        projects = []
        for result in results:
            metadata = result.get("metadata", {})
            if metadata.get("type") == "project":
                content = result.get("content", "")
                # Try to parse JSON from content
                try:
                    if content.startswith("Project:"):
                        json_part = content.split("\n\n", 1)[1]
                        project_data = json.loads(json_part)
                        project_data["name"] = metadata.get("project_name")
                        projects.append(project_data)
                except:
                    pass

        return projects


# ---------------------------------------------------------------------------
# Async client for the services (SDK v5, hosted or self-hosted)
#
# The memory services were written against an older SDK surface
# (documents.add / search.execute / documents.bulk_delete / memories.add with
# container tags). SDK v5 replaced that with namespaces (client.add,
# client.search, client.list, client.documents.delete). The classes below keep
# the old call shape so the services stay unchanged in spirit; a container tag
# becomes a namespace.
#
# Configuration:
#   SUPERMEMORY_API_KEY   required
#   SUPERMEMORY_BASE_URL  optional, e.g. a self-hosted server; unset = hosted API
#   SUPERMEMORY_DREAMING  optional, "dynamic" (default) or "instant"
# ---------------------------------------------------------------------------


SESSION_TAG_PREFIX = "vibemind-session-"


class MemoryResult:
    """One search hit with the attributes the services read."""

    def __init__(self, id: str, content: str, metadata: Dict[str, Any], score: float):
        self.id = id
        self.content = content
        self.metadata = metadata
        self.score = score

    def to_dict(self) -> Dict[str, Any]:
        return {"id": self.id, "content": self.content, "metadata": self.metadata, "score": self.score}


class MemorySearchResponse:
    def __init__(self, results: List[MemoryResult]):
        self.results = results


class MemoryRef:
    def __init__(self, id: str, status: str):
        self.id = id
        self.status = status


def _clean_metadata(metadata: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """SDK v5 accepts str, number, bool or list of str; drop None, serialize the rest."""
    cleaned: Dict[str, Any] = {}
    for key, value in (metadata or {}).items():
        if value is None:
            continue
        if isinstance(value, (str, bool, int, float)):
            cleaned[key] = value
        elif isinstance(value, (list, tuple)) and all(isinstance(v, str) for v in value):
            cleaned[key] = list(value)
        else:
            cleaned[key] = json.dumps(value, default=str)
    return cleaned


def _value_of(obj: Any, name: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


class _Documents:
    def __init__(self, owner: "AsyncMemoryClient"):
        self._owner = owner

    async def add(
        self,
        content: str,
        container_tag: str,
        metadata: Optional[Dict[str, Any]] = None,
        custom_id: Optional[str] = None,
    ) -> MemoryRef:
        return await self._owner.add(container_tag, content, metadata, custom_id)

    async def bulk_delete(self, container_tags: List[str]) -> int:
        return await self._owner.delete_tagged(container_tags)


class _Memories:
    def __init__(self, owner: "AsyncMemoryClient"):
        self._owner = owner

    async def add(
        self,
        content: str,
        container_tag: str,
        metadata: Optional[Dict[str, Any]] = None,
        custom_id: Optional[str] = None,
    ) -> MemoryRef:
        return await self._owner.add(container_tag, content, metadata, custom_id)


class _Search:
    def __init__(self, owner: "AsyncMemoryClient"):
        self._owner = owner

    async def execute(self, q: str, container_tags: List[str], limit: int = 10) -> MemorySearchResponse:
        return await self._owner.search_namespaces(q, container_tags, limit)


class AsyncMemoryClient:
    """Old call shape on top of the v5 SDK. A container tag is a namespace."""

    def __init__(self, sdk_client: Any, dreaming: Optional[str] = None, namespaces: Sequence[str] = ()):
        self._sdk = sdk_client
        self._dreaming = dreaming
        # namespaces searched when deleting by session tag: the service's own plus any written to
        self._namespaces_written: set = set(namespaces)
        self.documents = _Documents(self)
        self.memories = _Memories(self)
        self.search = _Search(self)

    async def add(
        self,
        namespace: str,
        content: str,
        metadata: Optional[Dict[str, Any]] = None,
        custom_id: Optional[str] = None,
    ) -> MemoryRef:
        kwargs: Dict[str, Any] = {"content": content}
        cleaned = _clean_metadata(metadata)
        if cleaned:
            kwargs["metadata"] = cleaned
        if custom_id:
            kwargs["id"] = custom_id
        if self._dreaming:
            kwargs["dreaming"] = self._dreaming
        ref = await self._sdk.add(namespace, **kwargs)
        self._namespaces_written.add(namespace)
        return MemoryRef(str(_value_of(ref, "id", custom_id or "")), str(_value_of(ref, "status", "")))

    async def search_namespaces(self, query: str, namespaces: List[str], limit: int = 10) -> MemorySearchResponse:
        """Search the stored passages (with their metadata) of every namespace, best first."""
        hits: List[MemoryResult] = []
        for namespace in namespaces:
            response = await self._sdk.search(namespace, query=query, limit=limit, search_mode="chunks")
            for item in _value_of(response, "results", None) or []:
                text = _value_of(item, "chunk") or _value_of(item, "memory") or ""
                hits.append(MemoryResult(
                    id=str(_value_of(item, "id", "")),
                    content=text,
                    metadata=dict(_value_of(item, "metadata", None) or {}),
                    score=float(_value_of(item, "similarity", 0.0) or 0.0),
                ))
        hits.sort(key=lambda hit: hit.score, reverse=True)
        return MemorySearchResponse(hits[:limit])

    async def delete_tagged(self, tags: List[str]) -> int:
        """Delete every document in a namespace named like a tag, and every document in a
        known namespace whose session_tag equals the tag. A tag "vibemind-session-<id>" also
        matches documents whose session_id is <id> (task events store only the id)."""
        deleted = 0
        for tag in tags:
            deleted += await self._delete_matching(tag, None)
            filter_expr: Dict[str, Any] = {"field": "session_tag", "operator": "eq", "value": tag}
            if tag.startswith(SESSION_TAG_PREFIX):
                filter_expr = {"operator": "or", "operands": [
                    filter_expr,
                    {"field": "session_id", "operator": "eq", "value": tag[len(SESSION_TAG_PREFIX):]},
                ]}
            for namespace in sorted(self._namespaces_written - {tag}):
                deleted += await self._delete_matching(namespace, filter_expr)
        return deleted

    async def _delete_matching(self, namespace: str, filter_expr: Optional[Dict[str, Any]]) -> int:
        deleted = 0
        while True:
            kwargs: Dict[str, Any] = {"limit": 100}
            if filter_expr:
                kwargs["filter"] = filter_expr
            page = await self._sdk.list(namespace, "documents", **kwargs)
            ids = [str(_value_of(doc, "id")) for doc in (_value_of(page, "documents", None) or [])]
            if not ids:
                return deleted
            await self._sdk.documents.delete(namespace, ids=ids)
            deleted += len(ids)


def create_async_memory_client(log_prefix: str, namespaces: Sequence[str] = ()) -> Optional[AsyncMemoryClient]:
    """Build the async client from the environment, or None when it cannot be used."""
    api_key = os.getenv("SUPERMEMORY_API_KEY")
    if not api_key:
        logger.warning(f"{log_prefix} SUPERMEMORY_API_KEY not set")
        return None
    try:
        from supermemory import AsyncSupermemory
    except ImportError:
        logger.warning(f"{log_prefix} supermemory package not installed")
        return None
    base_url = configured_base_url()
    dreaming = os.getenv("SUPERMEMORY_DREAMING") or None
    sdk_kwargs: Dict[str, Any] = {"api_key": api_key}
    if base_url:
        sdk_kwargs["base_url"] = base_url
    try:
        client = AsyncMemoryClient(AsyncSupermemory(**sdk_kwargs), dreaming=dreaming, namespaces=namespaces)
    except Exception as e:
        logger.warning(f"{log_prefix} Initialization failed: {e}")
        return None
    logger.info(f"{log_prefix} Initialized with Supermemory SDK ({'self-hosted' if base_url else 'hosted'})")
    return client


# Test functionality
if __name__ == "__main__":
    import uuid

    print("=" * 60)
    print("Supermemory Client Test")
    print("=" * 60)
    print()

    try:
        client = SupermemoryClient()
        print(f"✓ Client initialized")
        print()

        # Test session
        session_id = str(uuid.uuid4())
        print(f"Test Session ID: {session_id}")
        print()

        # Test storing a conversation
        print("1. Storing conversation...")
        result = client.store_conversation(
            session_id=session_id,
            agent_name="ConversationalMemory",
            messages=[
                {"role": "user", "content": "Hello, I need help with my Python project"},
                {"role": "assistant", "content": "I'd be happy to help! Let me connect you with the Project Manager."}
            ],
            handoff_to="ProjectManager"
        )
        print(f"   ✓ Stored: {result}")
        print()

        # Test storing a preference
        print("2. Storing user preference...")
        result = client.store_user_preference(
            session_id=session_id,
            preference_key="default_editor",
            preference_value="VS Code"
        )
        print(f"   ✓ Stored: {result}")
        print()

        # Test storing project info
        print("3. Storing project info...")
        result = client.store_project_info(
            session_id=session_id,
            project_name="VibeMind",
            project_details={
                "description": "Voice-controlled desktop automation",
                "language": "Python",
                "status": "active"
            }
        )
        print(f"   ✓ Stored: {result}")
        print()

        print("=" * 60)
        print("All tests passed!")
        print("=" * 60)

    except Exception as e:
        print(f"✗ Error: {e}")
