"""
Canvas Manager — extracted from electron_backend.py

Manages all canvas/bubble operations: collision detection, position finding,
bubble CRUD, canvas node CRUD, shuttle queries, and bubble enter/exit.
"""

import json
import logging
import threading
from typing import Any, Dict, List, Optional

import electron_backend
from electron_backend import debug_log

logger = logging.getLogger(__name__)

# Seconds between reconnect probes while the database is unreachable (the last value repeats).
RECONNECT_DELAYS = [5, 10, 20, 30]

# PostgREST/gateway answers that mean "the database behind it does not answer".
_UNREACHABLE_MARKERS = ("PGRST000", "PGRST001", "upstream", "Connection refused", "timed out")


def is_connection_error(err: Exception) -> bool:
    """True when the database (or the gateway in front of it) is not reachable at all.

    urllib raises URLError / OSError / TimeoutError for a host that is down; PostgREST answers
    PGRST000/PGRST001 when it cannot reach Postgres, and the gateway mentions its upstream.
    """
    import urllib.error

    if isinstance(err, (urllib.error.URLError, TimeoutError, ConnectionError)):
        return True
    if isinstance(err, OSError):
        return True
    text = str(err)
    return any(m in text for m in _UNREACHABLE_MARKERS)


def _json_object(value: Any) -> Optional[dict]:
    """A stored object, also when it was stored as JSON text; None for anything else."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return None
    return value if isinstance(value, dict) else None


class CanvasManager:
    """Manages canvas/bubble state and operations for the Electron backend."""

    def __init__(self, backend):
        self.backend = backend
        self.send_message = backend.send_message
        # One load from the database at a time (start thread "bubble-loader" and the
        # renderer's get_bubbles ran over each other: every bubble met its own copy).
        self._load_lock = threading.Lock()
        self._positions_written = set()   # bubbles whose new position was written once
        # Database reachability: None = not tried yet, False = unreachable (a retry thread runs), True = answered.
        self.db_erreichbar: Optional[bool] = None
        self._last_load_ok = True
        self._retry_thread: Optional[threading.Thread] = None
        self._retry_stop = threading.Event()
        self.retry_delays = RECONNECT_DELAYS

    # ========================================================================
    # DATABASE REACHABILITY
    # ========================================================================

    def _db_unreachable(self, err: Exception) -> None:
        """Remember the outage, tell the renderer once, and start the retry thread."""
        was = self.db_erreichbar
        self.db_erreichbar = False
        if was is not False:
            logger.warning(f"Database unreachable, retrying in the background: {err}")
            self.send_message({"type": "database_status", "reachable": False})
        if self._retry_thread is None or not self._retry_thread.is_alive():
            self._retry_stop.clear()
            self._retry_thread = threading.Thread(target=self._retry_loop, name="db-reconnect", daemon=True)
            self._retry_thread.start()

    def _db_reachable(self) -> None:
        was = self.db_erreichbar
        self.db_erreichbar = True
        if was is False:
            logger.info("Database reachable again")
            self.send_message({"type": "database_status", "reachable": True})

    def _retry_loop(self) -> None:
        """Probe until the database answers, then let the renderer reload its list."""
        attempt = 0
        while not self._retry_stop.is_set():
            delay = self.retry_delays[min(attempt, len(self.retry_delays) - 1)]
            attempt += 1
            if self._retry_stop.wait(delay):
                return
            repo = self.backend.ideas_repo
            if repo is None:
                continue
            try:
                repo.list_top_level(limit=1, order_by="created_at DESC")
            except Exception as e:
                if is_connection_error(e):
                    continue
                logger.warning(f"Database answers again, but with an error: {e}")
            self._db_reachable()
            # The renderer re-requests the list (get_bubbles), which reloads from the database.
            self.send_message({"type": "force_resync_bubbles"})
            return

    def stop_reconnect(self) -> None:
        self._retry_stop.set()

    # ========================================================================
    # COLLISION / POSITION
    # ========================================================================

    def _check_collision(self, new_pos: Dict[str, float], min_distance: float = 1.2,
                         exclude_db_id: Optional[str] = None) -> bool:
        """Check if a position collides with existing bubbles.

        ``exclude_db_id``: the bubble the position is for. It never collides with itself.
        """
        for bubble in self.backend.bubbles.values():
            if exclude_db_id is not None and getattr(bubble, "db_id", None) == exclude_db_id:
                continue
            dx = new_pos["x"] - bubble.position["x"]
            dy = new_pos["y"] - bubble.position["y"]
            dz = new_pos["z"] - bubble.position["z"]
            distance = (dx*dx + dy*dy + dz*dz) ** 0.5

            # Check against bubble radius + minimum spacing
            bubble_radius = bubble.radius
            if distance < (bubble_radius + min_distance):
                return True
        return False

    def _find_free_position(self, angle: float, base_radius: float, max_attempts: int = 20,
                            exclude_db_id: Optional[str] = None) -> Dict[str, float]:
        """Find a collision-free position using spiral pattern with collision avoidance."""
        import math
        import random

        for attempt in range(max_attempts):
            # Increase radius slightly for each attempt
            radius_pos = base_radius + (attempt * 0.4)
            # Add some randomness to angle to avoid patterns
            adjusted_angle = angle + (attempt * 0.3) + (random.random() - 0.5) * 0.5

            x = math.cos(adjusted_angle) * radius_pos
            z = math.sin(adjusted_angle) * radius_pos
            y = (attempt % 4 - 1.5) * 0.6  # More varied heights

            new_pos = {"x": x, "y": y, "z": z}

            if not self._check_collision(new_pos, exclude_db_id=exclude_db_id):
                return new_pos

        # If no free position found, use a fallback with larger spacing
        fallback_angle = angle + random.random() * math.pi * 2
        fallback_radius = base_radius + max_attempts * 0.5
        return {
            "x": math.cos(fallback_angle) * fallback_radius,
            "y": (random.random() - 0.5) * 2.0,
            "z": math.sin(fallback_angle) * fallback_radius
        }

    # ========================================================================
    # BUBBLE LOADING / CRUD
    # ========================================================================

    def _load_bubbles_from_db(self, clear: bool = False):
        """Load bubbles from the database, one load at a time.

        A call while another load runs waits for it and keeps its result instead of
        loading again. ``clear`` empties the in-memory state first (get_all_bubbles).
        """
        if not self._load_lock.acquire(blocking=False):
            with self._load_lock:
                return self._last_load_ok   # the other load has just put the bubbles in place
        try:
            kept = None
            if clear:
                # Kept so a failed load does not leave the app with nothing (database unreachable).
                kept = (dict(self.backend.bubbles), dict(self.backend.bubble_id_map), self.backend.next_bubble_id)
                self._clear_bubbles()
            ok = self._load_bubbles_locked() is not False
            if not ok and kept is not None and not self.backend.bubbles:
                self.backend.bubbles.update(kept[0])
                self.backend.bubble_id_map.update(kept[1])
                self.backend.next_bubble_id = kept[2]
            self._last_load_ok = ok
            return ok
        finally:
            self._load_lock.release()

    def _clear_bubbles(self):
        """Empty the in-memory bubbles so deletions in the database are honoured."""
        self.backend.bubbles.clear()
        self.backend.bubble_id_map.clear()
        try:
            electron_backend._bubble_id_map.clear()
        except Exception:
            pass
        # Reset numbering so freshly-loaded bubbles get small IDs.
        self.backend.next_bubble_id = 1

    def _load_bubbles_locked(self):
        """Load bubbles from IdeasRepository into in-memory state.

        On Electron startup PostgREST's schema cache is frequently still
        cold (returns 503 PGRST002 "Could not query the database for the
        schema cache. Retrying."). The previous single-shot version
        silently dropped the load and left the 3D canvas empty until a
        manual `requestBubbles()` IPC. We now retry with exponential
        backoff (1s, 2s, 4s, 8s, 16s -- caps at ~30s total) before
        giving up. Outside the startup window normal calls hit the first
        try and skip the loop entirely.
        """
        from electron_backend import Bubble
        import time

        if not self.backend.ideas_repo:
            return

        # Retry schedule: 6 attempts at 0/1/2/4/8/16 seconds. Covers the
        # 30-60s PostgREST schema-cache warm-up without blocking too long.
        retry_delays = [0, 1, 2, 4, 8, 16]
        ideas = None
        last_err = None
        for attempt, delay in enumerate(retry_delays):
            if delay:
                time.sleep(delay)
            try:
                ideas = self.backend.ideas_repo.list_top_level(
                    limit=50, order_by="created_at DESC"
                )
                if attempt > 0:
                    logger.info(
                        f"Loaded bubbles on retry {attempt} "
                        f"(after {sum(retry_delays[:attempt+1])}s)"
                    )
                break
            except Exception as e:
                last_err = e
                err_str = str(e)
                # PGRST002 = schema cache warm-up. Other errors are
                # not worth retrying (network down, auth missing, ...).
                if "PGRST002" not in err_str and "schema cache" not in err_str:
                    if is_connection_error(e):
                        # Database down: no empty list, a notice and a reconnect in the background.
                        self._db_unreachable(e)
                        return False
                    logger.warning(
                        f"Failed to load bubbles from database "
                        f"(non-retryable): {e}"
                    )
                    return False
                # Last attempt: emit a warning and bail out
                if attempt == len(retry_delays) - 1:
                    logger.warning(
                        f"Failed to load bubbles after "
                        f"{len(retry_delays)} attempts: {e}"
                    )
                    self._db_unreachable(e)
                    return False

        if ideas is None:
            # All attempts exhausted; the loop already logged a warning.
            return False
        self._db_reachable()

        try:
            import math

            # Color palette for bubbles
            colors = [0x66aaff, 0xff66aa, 0x66ffaa, 0xffcc66, 0xcc66ff,
                      0xff9966, 0x66ffcc, 0x9966ff, 0xff6666, 0x66ff66]

            for i, idea in enumerate(ideas):
                # Already in memory (a reload without clearing): no second copy of it.
                if idea.id in self.backend.bubble_id_map:
                    continue

                # Check for stored position in metadata (persists across restarts)
                stored_pos = None
                if idea.metadata and isinstance(idea.metadata, dict):
                    stored_pos = idea.metadata.get("position")

                if stored_pos and all(k in stored_pos for k in ["x", "y", "z"]):
                    # A stored position is the bubble's place: loading never moves it and
                    # never writes it back (that made every bubble jump at some starts).
                    x, y, z = stored_pos["x"], stored_pos["y"], stored_pos["z"]
                else:
                    # No position yet: a free one, written once for this bubble.
                    base_angle = i * 0.8
                    base_radius = 1.5 + (i * 0.3)
                    new_pos = self._find_free_position(base_angle, base_radius, exclude_db_id=idea.id)
                    x, y, z = new_pos["x"], new_pos["y"], new_pos["z"]

                    if idea.id not in self._positions_written:
                        self._positions_written.add(idea.id)
                        new_metadata = idea.metadata.copy() if isinstance(idea.metadata, dict) else {}
                        new_metadata["position"] = {"x": x, "y": y, "z": z}
                        try:
                            idea.metadata = new_metadata
                            self.backend.ideas_repo.update(idea)
                            debug_log(f"Saved position for bubble {idea.id}")
                        except Exception as e:
                            debug_log(f"Failed to save position for bubble {idea.id}: {type(e).__name__}")

                bubble = Bubble(
                    id=self.backend.next_bubble_id,
                    title=idea.title,
                    position={"x": x, "y": y, "z": z},
                    color=colors[i % len(colors)],
                    radius=0.6 + (idea.score / 200),  # Bigger bubbles for higher scores
                    db_id=idea.id,  # Store the database UUID
                    score=float(idea.score or 0.0),  # Phase 11.U.L — drives 3D fill viz
                    status=idea.status or "",
                )

                # Store mappings (both instance and module-level)
                self.backend.bubbles[bubble.id] = bubble
                self.backend.bubble_id_map[idea.id] = bubble.id
                electron_backend._bubble_id_map[idea.id] = bubble.id  # Sync module-level
                self.backend.next_bubble_id += 1

                # Broadcast to Electron renderer so 3D bubble appears in Ideas Space
                try:
                    self.send_message({
                        "type": "node_added",
                        "node": {
                            "id": idea.id,
                            "title": idea.title,
                            "x": x, "y": y, "z": z,
                            "color": colors[i % len(colors)],
                            "radius": 0.6 + (idea.score / 200),
                            "node_type": "bubble",
                            "description": (idea.description or "")[:200],
                            # Phase 11.U.L — score drives 3D fluid-fill viz
                            "score": float(idea.score or 0.0),
                            "status": idea.status or "",
                        }
                    })
                except Exception as e:
                    debug_log(f"Failed to broadcast bubble '{idea.title}': {e}")

            logger.info(f"Loaded {len(ideas)} bubbles from database")

        except Exception as e:
            logger.warning(f"Failed to load bubbles from database: {e}")

    def _generate_vnc_url(self, project_id: str, vnc_port: int) -> str:
        """
        Generate VNC URL based on configuration.

        Modes:
        1. Proxy Mode (VNC_BASE_URL set): https://preview.domain.com/vnc/{project_id}
        2. Direct Mode (VNC_HOST set): http://{host}:{port}/vnc.html
        3. Default: http://localhost:{port}/vnc.html
        """
        if self.backend.vnc_use_proxy and self.backend.vnc_base_url:
            # Cloud Production: Use reverse proxy URL
            # URL format: {base_url}/{project_id}
            # Example: https://preview.vibemind.io/vnc/proj-abc123
            base = self.backend.vnc_base_url.rstrip('/')
            return f"{base}/{project_id}"
        else:
            # Direct connection mode
            return f"http://{self.backend.vnc_host}:{vnc_port}/vnc.html"

    def add_bubble(self, title: str, position: Dict = None,
                   color: int = 0x4488ff, radius: float = 0.7):
        """Add a new bubble."""
        from electron_backend import Bubble

        bubble = Bubble(
            id=self.backend.next_bubble_id,
            title=title,
            position=position or {"x": 0, "y": 0, "z": 0},
            color=color,
            radius=radius
        )
        self.backend.bubbles[bubble.id] = bubble
        self.backend.next_bubble_id += 1
        return bubble

    def remove_bubble(self, bubble_id: int) -> bool:
        """Remove a bubble by ID."""
        if bubble_id in self.backend.bubbles:
            del self.backend.bubbles[bubble_id]
            return True
        return False

    def get_all_bubbles(self, force_reload: bool = True) -> List[dict]:
        """Get all bubbles as dictionaries with numbered titles.

        Phase 11.P — by default, force-reload from DB so external wipes
        (Brain `bubble_delete_all`, direct Supabase delete) are reflected
        without an Electron-restart. Renderer's `requestBubbles()` IPC now
        always sees fresh state.

        Set ``force_reload=False`` for hot-path callers that have already
        kept the cache in sync (e.g., right after a single create/delete).
        """
        if force_reload and self.backend.ideas_repo:
            try:
                # Clear in-memory cache before re-loading so deletions in the DB are
                # honoured. While another load runs this waits for it and uses its result.
                self._load_bubbles_from_db(clear=True)
            except Exception as e:
                debug_log(f"get_all_bubbles force_reload failed: {e}")

        bubbles_list = []
        for i, bubble in enumerate(self.backend.bubbles.values(), 1):
            bubble_dict = bubble.to_dict()
            # Add numbered title for navigation (e.g., "1. Universe A")
            bubble_dict["numbered_title"] = f"{i}. {bubble.title}"
            bubbles_list.append(bubble_dict)
        return bubbles_list

    def get_all_bubbles_with_embeddings(self) -> List[dict]:
        """Get all bubbles with their embeddings for exploration.

        Returns list of dicts with id, title, description, embedding.
        """
        if not self.backend.ideas_repo:
            return []

        try:
            import json
            ideas = self.backend.ideas_repo.list(limit=100)
            bubbles = []

            for idea in ideas:
                # Only top-level ideas (bubbles) - no parent_id
                if idea.parent_id:
                    continue

                bubble = {
                    "id": idea.id,
                    "title": idea.title,
                    "description": idea.description or "",
                }

                # Parse embedding if available
                if idea.embedding_vector:
                    try:
                        bubble["embedding"] = json.loads(idea.embedding_vector)
                    except (json.JSONDecodeError, TypeError):
                        bubble["embedding"] = None
                else:
                    bubble["embedding"] = None

                bubbles.append(bubble)

            debug_log(f"get_all_bubbles_with_embeddings: Found {len(bubbles)} bubbles")
            return bubbles

        except Exception as e:
            debug_log(f"Failed to get bubbles with embeddings: {e}")
            logger.warning(f"Failed to get bubbles with embeddings: {e}")
            return []

    @property
    def current_bubble(self) -> Optional[dict]:
        """Get the current bubble as a dict (for exploration tools)."""
        if self.backend.current_bubble_id is None:
            return None

        bubble = self.backend.bubbles.get(self.backend.current_bubble_id)
        if not bubble:
            return None

        return {
            "id": bubble.db_id,
            "title": bubble.title,
            "local_id": self.backend.current_bubble_id,
        }

    def _get_bubble_position_by_db_id(self, bubble_db_id: str) -> Optional[dict]:
        """Get bubble position by database ID. Used by tools to store positions."""
        for bubble in self.backend.bubbles.values():
            if bubble.db_id == bubble_db_id:
                return bubble.position
        return None

    def get_active_shuttles(self) -> List[dict]:
        """Get active shuttles for visualization restoration."""
        if not self.backend.shuttles_repo:
            return []

        try:
            shuttles = self.backend.shuttles_repo.list_active(limit=50)
            result = []
            for s in shuttles:
                shuttle_dict = s.to_dict()
                # ALWAYS use bubble's CURRENT position (from self.bubbles)
                # This ensures shuttle and bubble positions are in sync
                bubble_pos = None
                for bubble in self.backend.bubbles.values():
                    if bubble.db_id == s.bubble_id:
                        bubble_pos = bubble.position
                        break
                shuttle_dict["start_position"] = bubble_pos
                result.append(shuttle_dict)
            return result
        except Exception as e:
            debug_log(f"Failed to get active shuttles: {e}")
            logger.warning(f"Failed to get active shuttles: {e}")
            return []

    # ========================================================================
    # BUBBLE NAVIGATION
    # ========================================================================

    def enter_bubble(self, bubble_id):
        """Enter a bubble to view its canvas.
        Phase 11.G — accept either local-int id OR DB UUID id (Brain-Bridge
        passes DB UUIDs from /api/events/stream)."""
        from electron_backend import HAS_BUBBLE_TOOLS, bubble_tools_module

        # If it's a string that's NOT a digit, treat as DB UUID and translate
        if isinstance(bubble_id, str) and not bubble_id.isdigit():
            db_uuid = bubble_id
            mapped = self.backend.bubble_id_map.get(db_uuid)
            if mapped is None:
                # Unknown DB id — reload then try again
                try:
                    logger.info(
                        f"Bubble db_uuid={db_uuid} unknown — reloading from DB"
                    )
                    self._load_bubbles_from_db()
                except Exception as e:
                    logger.warning(f"DB reload failed: {e}")
                mapped = self.backend.bubble_id_map.get(db_uuid)
            if mapped is None:
                logger.warning(
                    f"Bubble db_uuid={db_uuid} still not found "
                    f"(known db_ids={list(self.backend.bubble_id_map.keys())[:5]})"
                )
                return
            bubble_id = mapped
        else:
            # local-int path
            try:
                bubble_id = int(bubble_id)
            except (ValueError, TypeError):
                logger.warning(f"Invalid bubble_id: {bubble_id!r}")
                return

        if bubble_id not in self.backend.bubbles:
            try:
                logger.info(
                    f"Bubble {bubble_id} unknown — re-loading bubbles from DB"
                )
                self._load_bubbles_from_db()
            except Exception as e:
                logger.warning(f"DB reload failed: {e}")
            if bubble_id not in self.backend.bubbles:
                logger.warning(
                    f"Bubble {bubble_id} still not found after DB reload "
                    f"(known={list(self.backend.bubbles.keys())[:10]})"
                )
                return

        self.backend.current_bubble_id = bubble_id
        electron_backend._current_bubble_id = bubble_id  # Sync module-level state

        # Find the database UUID for this bubble
        db_bubble_id = None
        for db_id, local_id in self.backend.bubble_id_map.items():
            if local_id == bubble_id:
                db_bubble_id = db_id
                break

        logger.info(f"Entering bubble {bubble_id} (db_id: {db_bubble_id})")

        # CRITICAL: Sync _current_bubble_db_id in bubble_tools for list_ideas to work
        if HAS_BUBBLE_TOOLS and bubble_tools_module and db_bubble_id:
            bubble_tools_module._current_bubble_db_id = db_bubble_id
            logger.info(f"Synced _current_bubble_db_id to '{db_bubble_id}'")

        # Load nodes from database if available
        bubble_nodes = []
        if self.backend.canvas_repo and db_bubble_id:
            try:
                db_nodes = self.backend.canvas_repo.list_nodes(limit=1000)
                # Filter nodes by linked_idea_id (the DB UUID of the bubble)
                for db_node in db_nodes:
                    if db_node.linked_idea_id == db_bubble_id:
                        # Phase 11.U.H — DB-UUID durchgehend. Keep dict
                        # populated for legacy callers (drag/drop helpers)
                        # but always wire `id` = UUID to the renderer.
                        if db_node.id not in self.backend.db_id_map:
                            self.backend.db_id_map[db_node.id] = db_node.id
                            self.backend.node_id_map[db_node.id] = db_node.id

                        node = {
                            "id": db_node.id,        # DB UUID (canonical)
                            "db_id": db_node.id,     # back-compat alias
                            "type": db_node.node_type or "note",
                            "position": {"x": db_node.x or 100, "y": db_node.y or 100},
                            "content": {
                                "title": db_node.title or "",
                                "text": db_node.content or "",
                            },
                            "connections": []
                        }

                        # Include structured content if available
                        if db_node.content_json:
                            try:
                                import json
                                cj = db_node.content_json
                                if isinstance(cj, str):
                                    cj = json.loads(cj)
                                if isinstance(cj, dict):
                                    node["content_json"] = cj
                                    node["format_type"] = cj.get("type", db_node.node_type)
                            except Exception:
                                pass

                        # Kind, state and order of a result card stand only here (card-view.js verweisOf)
                        metadata = _json_object(db_node.metadata)
                        if metadata is not None:
                            node["metadata"] = metadata

                        bubble_nodes.append(node)

                logger.info(f"Loaded {len(bubble_nodes)} canvas nodes for bubble {db_bubble_id}")
            except Exception as e:
                logger.warning(f"Failed to load nodes from database: {e}")

        # Also load child ideas (ideas with parent_id == db_bubble_id)
        if self.backend.ideas_repo and db_bubble_id:
            try:
                import math
                all_ideas = self.backend.ideas_repo.list(limit=200)
                child_ideas = [i for i in all_ideas if i.parent_id == db_bubble_id]
                for ci, child in enumerate(child_ideas):
                    # Check if already loaded as canvas_node
                    already_loaded = any(
                        n.get("content", {}).get("title") == child.title
                        for n in bubble_nodes
                    )
                    if already_loaded:
                        continue

                    # Phase 11.U.H — DB-UUID durchgehend
                    if child.id not in self.backend.db_id_map:
                        self.backend.db_id_map[child.id] = child.id
                        self.backend.node_id_map[child.id] = child.id

                    # Arrange in a circle
                    angle = ci * (2 * math.pi / max(len(child_ideas), 1))
                    radius = 250
                    cx = 400 + math.cos(angle) * radius
                    cy = 300 + math.sin(angle) * radius

                    node = {
                        "id": child.id,        # DB UUID (canonical)
                        "db_id": child.id,     # back-compat alias
                        "type": "idea",
                        "position": {"x": cx, "y": cy},
                        "content": {
                            "title": child.title or "",
                            "text": child.description or "",
                        },
                        "connections": []
                    }
                    bubble_nodes.append(node)

                if child_ideas:
                    logger.info(f"Loaded {len(child_ideas)} child ideas for bubble {db_bubble_id}")
            except Exception as e:
                logger.warning(f"Failed to load child ideas: {e}")

        # Update in-memory content
        self.backend.bubbles[bubble_id].content = bubble_nodes

        # Also load edges if available
        # Phase 11.U.H — load edges directly from Supabase (canonical source).
        # canvas_repo's local sqlite is often empty in this setup, but Supabase
        # has the real canvas_edges rows. Filter to only those whose endpoints
        # are in the current bubble's node-set.
        edges = []
        try:
            import os as _os_e, requests as _r_e
            # Address and key only from the environment (no fallback in code); missing: refused here.
            from data.supabase_database import _config as _supa_config
            supa_url, supa_key = _supa_config()
            headers = {"apikey": supa_key}
            if supa_key.count(".") == 2:
                headers["Authorization"] = f"Bearer {supa_key}"
            # Build set of UUIDs for this bubble's nodes
            bubble_node_ids = {n["id"] for n in bubble_nodes if isinstance(n.get("id"), str)}
            if bubble_node_ids:
                resp = _r_e.get(
                    f"{supa_url}/rest/v1/canvas_edges",
                    headers=headers,
                    params={"select": "id,from_node_id,to_node_id,edge_type", "limit": "2000"},
                    timeout=8,
                )
                if resp.status_code == 200:
                    all_edges = resp.json()
                    for db_edge in all_edges:
                        fr = db_edge.get("from_node_id")
                        to = db_edge.get("to_node_id")
                        if fr in bubble_node_ids and to in bubble_node_ids:
                            edges.append({
                                "from_node_id": fr,   # DB UUID
                                "to_node_id": to,     # DB UUID
                                "edge_type": db_edge.get("edge_type", "related"),
                            })
                    logger.info(f"Loaded {len(edges)} edges for bubble {db_bubble_id} from Supabase")
                else:
                    logger.warning(f"Supabase canvas_edges fetch HTTP {resp.status_code}")
        except Exception as e:
            logger.warning(f"Failed to load edges from Supabase: {e}")
        # Fallback to canvas_repo if Supabase failed and sqlite has data
        if not edges and self.backend.canvas_repo:
            try:
                db_edges = self.backend.canvas_repo.list_edges(limit=1000)
                bubble_node_ids = {n["id"] for n in bubble_nodes}
                for db_edge in db_edges:
                    if db_edge.from_node_id in bubble_node_ids and db_edge.to_node_id in bubble_node_ids:
                        edges.append({
                            "from_node_id": db_edge.from_node_id,
                            "to_node_id": db_edge.to_node_id,
                            "edge_type": getattr(db_edge, "edge_type", "related"),
                        })
            except Exception as e:
                logger.debug(f"Sqlite edges fallback also failed: {e}")

        # ── Phase 11.U.G — Layout moved to Cytoscape in renderer ───
        # Skip the Python auto-layout: the renderer's universe_canvas.js
        # now runs Cytoscape+fCoSE in loadNodes(), which uses real DOM
        # box dimensions and produces overlap-free layouts. The Python
        # path remains as a fallback if PYTHON_AUTOLAYOUT_FALLBACK=1.
        try:
            import os as _os_cm
            if _os_cm.environ.get("PYTHON_AUTOLAYOUT_FALLBACK") != "1":
                raise ImportError("python auto-layout disabled (Cytoscape in renderer)")
            from ipc.auto_layout import relayout_if_needed
            # Build payload the layout fn expects: list of {id, x, y} +
            # list of (from_id, to_id) tuples
            nodes_for_layout = []
            local_to_db = {v: k for k, v in self.backend.db_id_map.items()}
            for n in bubble_nodes:
                local_id = n["id"]
                db_id = local_to_db.get(local_id, str(local_id))
                pos = n.get("position") or {}
                nodes_for_layout.append({
                    "id": db_id,
                    "local_id": local_id,
                    "x": pos.get("x"),
                    "y": pos.get("y"),
                })
            edge_pairs = []
            for e in edges:
                fr_local = e["from_node_id"]
                to_local = e["to_node_id"]
                fr_db = local_to_db.get(fr_local)
                to_db = local_to_db.get(to_local)
                if fr_db and to_db:
                    edge_pairs.append((fr_db, to_db))
            new_positions = relayout_if_needed(nodes_for_layout, edge_pairs)
            if new_positions:
                # Persist directly to Supabase REST (the canonical store
                # for canvas_nodes; canvas_repo's sqlite mirror is often
                # empty in this setup). Best-effort — if Supabase is down
                # we still update the in-memory node list so the UI sees
                # the layout this turn.
                import os as _os
                import requests as _requests
                # Address and key only from the environment (no fallback in code).
                from data.supabase_database import SupabaseConfigError, _config as _supa_config
                try:
                    supa_url, supa_key = _supa_config()
                except SupabaseConfigError as e:
                    logger.warning(f"canvas positions not saved: {e}")
                    supa_url, supa_key = "", ""
                headers = {"apikey": supa_key, "Content-Type": "application/json"}
                if supa_key and supa_key.count(".") == 2:
                    headers["Authorization"] = f"Bearer {supa_key}"
                patched = 0
                for db_id, (nx, ny) in (new_positions.items() if supa_url else ()):
                    try:
                        r = _requests.patch(
                            f"{supa_url}/rest/v1/canvas_nodes?id=eq.{db_id}",
                            headers=headers,
                            json={"x": nx, "y": ny},
                            timeout=5,
                        )
                        if r.status_code in (200, 204):
                            patched += 1
                    except Exception as e:
                        logger.debug(f"supabase patch {db_id}: {e}")
                # Also reflect in the in-memory node list so the current
                # entered_bubble message carries the new positions
                for n in bubble_nodes:
                    local_id = n["id"]
                    db_id = local_to_db.get(local_id, str(local_id))
                    if db_id in new_positions:
                        nx, ny = new_positions[db_id]
                        n["position"] = {"x": nx, "y": ny}
                logger.info(
                    f"[auto_layout] applied to {len(new_positions)} nodes "
                    f"in bubble {bubble_id} ({patched} persisted to supabase)"
                )
        except Exception as e:
            logger.warning(f"[auto_layout] skipped: {e}")

        self.send_message({
            "type": "entered_bubble",
            "bubble_id": bubble_id,
            # the database id as well: the renderer cannot resolve the local number alone
            "db_bubble_id": db_bubble_id,
            "bubble_title": self.backend.bubbles[bubble_id].title,
            "content": self.backend.bubbles[bubble_id].content,
            "edges": edges
        })

    def exit_bubble(self):
        """Exit current bubble back to multiverse view."""
        from electron_backend import HAS_BUBBLE_TOOLS, bubble_tools_module

        self.backend.current_bubble_id = None
        electron_backend._current_bubble_id = None  # Sync module-level state

        # CRITICAL: Clear _current_bubble_db_id in bubble_tools
        if HAS_BUBBLE_TOOLS and bubble_tools_module:
            bubble_tools_module._current_bubble_db_id = None
            logger.info("Cleared _current_bubble_db_id (exited bubble)")

        self.send_message({"type": "exited_bubble"})

    # ========================================================================
    # CANVAS OPERATIONS
    # ========================================================================

    def add_canvas_node(self, bubble_id: int, node_type: str,
                        position: Dict, content: Dict) -> Optional[int]:
        """Add a node to a bubble's canvas."""
        if bubble_id not in self.backend.bubbles:
            return None

        local_id = self.backend.next_node_id
        self.backend.next_node_id += 1

        node = {
            "id": local_id,
            "type": node_type,
            "position": position or {"x": 100, "y": 100},
            "content": content or {},
            "connections": []
        }
        self.backend.bubbles[bubble_id].content.append(node)

        # Save to database
        if self.backend.canvas_repo:
            try:
                # Store extra content fields in metadata
                content_extra = {k: v for k, v in (content or {}).items()
                               if k not in ("title", "text")}
                metadata = {
                    "bubble_id": bubble_id,
                    "content_extra": content_extra if content_extra else None
                }

                db_node = self.backend.canvas_repo.create_node(
                    node_type=node_type or "note",
                    title=(content or {}).get("title", ""),
                    content=(content or {}).get("text", ""),
                    x=(position or {}).get("x", 100),
                    y=(position or {}).get("y", 100),
                    metadata=metadata
                )

                # Store ID mapping
                self.backend.node_id_map[local_id] = db_node.id
                self.backend.db_id_map[db_node.id] = local_id
                logger.info(f"Saved node to DB: {db_node.id} -> local {local_id}")
            except Exception as e:
                logger.warning(f"Failed to save node to database: {e}")

        self.send_message({
            "type": "node_added",
            "bubble_id": bubble_id,
            "node": node
        })

        return local_id

    def update_canvas_node(self, bubble_id: int, node_id: int, updates: Dict):
        """Update a canvas node."""
        if bubble_id not in self.backend.bubbles:
            return

        for node in self.backend.bubbles[bubble_id].content:
            if node["id"] == node_id:
                node.update(updates)

                # Update in database
                if self.backend.canvas_repo and node_id in self.backend.node_id_map:
                    try:
                        db_id = self.backend.node_id_map[node_id]
                        db_node = self.backend.canvas_repo.get_node(db_id)
                        if db_node:
                            # Update position
                            if "position" in updates:
                                db_node.x = updates["position"].get("x", db_node.x)
                                db_node.y = updates["position"].get("y", db_node.y)
                            # Update content
                            if "content" in updates:
                                if "title" in updates["content"]:
                                    db_node.title = updates["content"]["title"]
                                if "text" in updates["content"]:
                                    db_node.content = updates["content"]["text"]
                                # Store extra content in metadata
                                content_extra = {k: v for k, v in updates["content"].items()
                                               if k not in ("title", "text")}
                                if content_extra:
                                    metadata = db_node.metadata or {}
                                    metadata["content_extra"] = content_extra
                                    db_node.metadata = metadata
                            self.backend.canvas_repo.update_node(db_node)
                            logger.info(f"Updated node in DB: {db_id}")
                    except Exception as e:
                        logger.warning(f"Failed to update node in database: {e}")

                self.send_message({
                    "type": "node_updated",
                    "bubble_id": bubble_id,
                    "node_id": node_id,
                    "updates": updates
                })
                break

    def delete_canvas_node(self, bubble_id: int, node_id: int):
        """Delete a canvas node."""
        if bubble_id not in self.backend.bubbles:
            return

        bubble = self.backend.bubbles[bubble_id]
        bubble.content = [n for n in bubble.content if n["id"] != node_id]

        # Delete from database
        if self.backend.canvas_repo and node_id in self.backend.node_id_map:
            try:
                db_id = self.backend.node_id_map[node_id]
                self.backend.canvas_repo.delete_node(db_id)
                # Clean up mappings
                del self.backend.node_id_map[node_id]
                del self.backend.db_id_map[db_id]
                logger.info(f"Deleted node from DB: {db_id}")
            except Exception as e:
                logger.warning(f"Failed to delete node from database: {e}")

        self.send_message({
            "type": "node_deleted",
            "bubble_id": bubble_id,
            "node_id": node_id
        })
