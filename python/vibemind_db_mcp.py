"""VibeMind DB MCP Server — Supabase-backed database access via MCP.

Connects to local Supabase (PostgreSQL + PostgREST) for all CRUD operations.
Reusable by OpenClaw, Claude Code, or any MCP client.

Tables: ideas, projects, persistent_tasks, scheduled_tasks, conversations,
flowzen_activity, canvas_nodes, video_projects.

Usage (stdio):
    python vibemind_db_mcp.py

Environment:
    SUPABASE_URL      (required, no default)
    SUPABASE_ANON_KEY (required, no default)
"""
import json
import os
import sys
import urllib.request
import urllib.error
from typing import Any

# No fallback address or key in the code (public repo): both must come from the environment.
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_ANON_KEY", "").strip()


def _require_config() -> None:
    missing = [n for n, v in (("SUPABASE_URL", SUPABASE_URL), ("SUPABASE_ANON_KEY", SUPABASE_KEY)) if not v]
    if missing:
        raise RuntimeError("Datenbank nicht eingerichtet: " + " und ".join(missing) + " fehlen in der Umgebung")


def _api(method: str, path: str, body: Any = None, params: str = "") -> dict:
    """Call the Supabase REST API (PostgREST)."""
    _require_config()
    url = f"{SUPABASE_URL}/rest/v1/{path}"
    if params:
        url += f"?{params}"
    headers = {
        "apikey": SUPABASE_KEY,
    # KEIN Authorization-Bearer. SUPABASE_KEY ist hier der ANON-Schluessel,
    # also ein API-Schluessel fuers Gateway und kein Nutzer-Token - er bringt
    # als Bearer keine zusaetzlichen Rechte, kostet aber die Anfrage:
    # die PostgREST der VM prueft gegen ein asymmetrisches EC-JWKS (GoTrue
    # 2.188, 3 Nutzer / 27 aktive Sitzungen), unser HS256-Schluessel ist dort
    # als Bearer nicht verifizierbar. Gemessen 2026-09-22: mit beiden Headern
    # HTTP 401 PGRST301 "None of the keys was able to decode the JWT", mit
    # apikey allein HTTP 200. Lokal funktionieren beide Varianten.
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }
    data = json.dumps(body, default=str, ensure_ascii=False).encode("utf-8") if body else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        resp = urllib.request.urlopen(req, timeout=10)
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw.strip() else {"ok": True}
    except urllib.error.HTTPError as e:
        err = e.read().decode("utf-8", errors="replace")[:300]
        return {"error": f"HTTP {e.code}: {err}"}
    except Exception as e:
        return {"error": str(e)}


# ── MCP Tools ───────────────────────────────────────────────────────

TOOLS = [
    # === Ideas / Bubbles ===
    {"name": "db_ideas_list", "description": "List ideas/bubbles. filter: text search, status: raw/scored/promoted/archived, limit, order.",
     "inputSchema": {"type": "object", "properties": {
         "filter": {"type": "string"}, "status": {"type": "string"},
         "limit": {"type": "integer", "default": 20}, "order": {"type": "string", "default": "created_at.desc"}}}},
    {"name": "db_ideas_get", "description": "Get idea by ID or title.",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}, "title": {"type": "string"}}}},
    {"name": "db_ideas_create", "description": "Create a new idea/bubble.",
     "inputSchema": {"type": "object", "properties": {
         "title": {"type": "string"}, "description": {"type": "string", "default": ""},
         "source": {"type": "string", "default": "mcp"}, "tags": {"type": "array", "items": {"type": "string"}}},
         "required": ["title"]}},
    {"name": "db_ideas_update", "description": "Update idea by ID.",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string"}, "title": {"type": "string"}, "description": {"type": "string"},
         "status": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}}},
         "required": ["id"]}},
    {"name": "db_ideas_delete", "description": "Delete idea by ID.",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},

    # === Projects ===
    {"name": "db_projects_list", "description": "List projects.",
     "inputSchema": {"type": "object", "properties": {"limit": {"type": "integer", "default": 20}}}},
    {"name": "db_projects_get", "description": "Get project by ID or name.",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}, "name": {"type": "string"}}}},

    # === Tasks ===
    {"name": "db_tasks_list", "description": "List persistent tasks. Optional status filter.",
     "inputSchema": {"type": "object", "properties": {
         "status": {"type": "string"}, "limit": {"type": "integer", "default": 20}}}},

    # === Schedule ===
    {"name": "db_schedule_list", "description": "List scheduled tasks.",
     "inputSchema": {"type": "object", "properties": {"limit": {"type": "integer", "default": 20}}}},

    # === Conversations ===
    {"name": "db_conversations_list", "description": "List recent conversation sessions.",
     "inputSchema": {"type": "object", "properties": {"limit": {"type": "integer", "default": 10}}}},
    {"name": "db_conversations_messages", "description": "Get messages for a session.",
     "inputSchema": {"type": "object", "properties": {
         "session_id": {"type": "string"}, "limit": {"type": "integer", "default": 50}},
         "required": ["session_id"]}},

    # === Flowzen ===
    {"name": "db_flowzen_activity", "description": "List Flowzen activity entries.",
     "inputSchema": {"type": "object", "properties": {"limit": {"type": "integer", "default": 20}}}},

    # === Canvas ===
    {"name": "db_canvas_nodes", "description": "List canvas nodes.",
     "inputSchema": {"type": "object", "properties": {"limit": {"type": "integer", "default": 50}}}},

    # === Projects Write ===
    {"name": "db_projects_create", "description": "Create a new project.",
     "inputSchema": {"type": "object", "properties": {
         "name": {"type": "string"}, "description": {"type": "string", "default": ""},
         "tech_stack": {"type": "string"}, "from_idea_id": {"type": "string"}},
         "required": ["name"]}},
    {"name": "db_projects_update", "description": "Update project by ID.",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string"}, "name": {"type": "string"}, "status": {"type": "string"},
         "generation_status": {"type": "string"}, "progress": {"type": "number"}},
         "required": ["id"]}},

    # === Canvas Write ===
    {"name": "db_canvas_create", "description": "Create a canvas node.",
     "inputSchema": {"type": "object", "properties": {
         "node_type": {"type": "string", "default": "note"}, "title": {"type": "string"},
         "content": {"type": "string", "default": ""}, "x": {"type": "number", "default": 0},
         "y": {"type": "number", "default": 0}, "linked_idea_id": {"type": "string"}},
         "required": ["title"]}},
    {"name": "db_canvas_edge_create", "description": "Create a canvas edge between two nodes.",
     "inputSchema": {"type": "object", "properties": {
         "from_node_id": {"type": "string"}, "to_node_id": {"type": "string"},
         "edge_type": {"type": "string", "default": "default"}},
         "required": ["from_node_id", "to_node_id"]}},

    # === Conversation Write ===
    {"name": "db_conversation_create", "description": "Create a new conversation session.",
     "inputSchema": {"type": "object", "properties": {"agent_id": {"type": "string", "default": "rachel"}}}},
    {"name": "db_conversation_add_message", "description": "Add a message to a conversation session.",
     "inputSchema": {"type": "object", "properties": {
         "session_id": {"type": "string"}, "speaker": {"type": "string"}, "text": {"type": "string"}},
         "required": ["session_id", "speaker", "text"]}},

    # === Schedule Write ===
    {"name": "db_schedule_create", "description": "Create a scheduled task.",
     "inputSchema": {"type": "object", "properties": {
         "title": {"type": "string"}, "action_text": {"type": "string"},
         "trigger_type": {"type": "string", "default": "cron"},
         "trigger_config": {"type": "object"}, "timezone": {"type": "string", "default": "Europe/Berlin"}},
         "required": ["title", "action_text"]}},

    # === Flowzen Write ===
    {"name": "db_flowzen_checkin", "description": "Create a Flowzen mood/energy checkin.",
     "inputSchema": {"type": "object", "properties": {
         "mood": {"type": "string"}, "energy": {"type": "integer", "default": 5},
         "notes": {"type": "string", "default": ""}},
         "required": ["mood"]}},
    {"name": "db_flowzen_diary_create", "description": "Create a Flowzen diary entry.",
     "inputSchema": {"type": "object", "properties": {
         "entry_text": {"type": "string"}, "mood": {"type": "string", "default": "calm"},
         "energy": {"type": "integer", "default": 5}, "category": {"type": "string", "default": ""}},
         "required": ["entry_text"]}},

    # === Shuttles Write ===
    {"name": "db_shuttle_create", "description": "Create a shuttle (requirement evaluation pipeline).",
     "inputSchema": {"type": "object", "properties": {
         "shuttle_id": {"type": "string"}, "bubble_id": {"type": "string"},
         "bubble_name": {"type": "string"}, "stage_type": {"type": "string", "default": "full"}},
         "required": ["shuttle_id", "bubble_id", "bubble_name"]}},
    {"name": "db_shuttle_update", "description": "Update shuttle status/progress.",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string"}, "status": {"type": "string"},
         "current_stage": {"type": "string"}, "passed_count": {"type": "integer"},
         "failed_count": {"type": "integer"}, "score": {"type": "number"}},
         "required": ["id"]}},

    # === Video Write ===
    {"name": "db_video_project_create", "description": "Create a video project.",
     "inputSchema": {"type": "object", "properties": {
         "name": {"type": "string"}, "description": {"type": "string", "default": ""}},
         "required": ["name"]}},

    # === Composite (full semantics per user decision 2026-08-07: composed
    # operations with rollback run through MCP, not split with the Brain) ===
    {"name": "db_bubble_promote",
     "description": "Promote a bubble/idea to a queryable project: resolve by id or name, create the project, link the bubble (status=promoted + promoted_to_project_id). Rolls the project back if linking fails. Returns ok=false on not-found (never a success-shaped error).",
     "inputSchema": {"type": "object", "properties": {
         "bubble_id": {"type": "string", "description": "idea id (preferred)"},
         "bubble_name": {"type": "string", "description": "idea title (ilike match) if no id"}},
         "required": []}},

    # === Generic Write (any table) ===
    {"name": "db_insert", "description": "Insert a row into any table. Provide table name and key-value pairs.",
     "inputSchema": {"type": "object", "properties": {
         "table": {"type": "string"}, "data": {"type": "object"}},
         "required": ["table", "data"]}},
    {"name": "db_update", "description": "Update rows in any table by filter.",
     "inputSchema": {"type": "object", "properties": {
         "table": {"type": "string"}, "data": {"type": "object"},
         "filter": {"type": "string", "description": "PostgREST filter, e.g. id=eq.abc123"}},
         "required": ["table", "data", "filter"]}},
    {"name": "db_delete", "description": "Delete rows from any table by filter.",
     "inputSchema": {"type": "object", "properties": {
         "table": {"type": "string"},
         "filter": {"type": "string", "description": "PostgREST filter, e.g. id=eq.abc123"}},
         "required": ["table", "filter"]}},

    # === Raw query (read-only via PostgREST) ===
    {"name": "db_query", "description": "Query any table with PostgREST filters. Example: table=ideas, select=id,title, filters=status=eq.raw",
     "inputSchema": {"type": "object", "properties": {
         "table": {"type": "string"}, "select": {"type": "string", "default": "*"},
         "filters": {"type": "string", "description": "PostgREST filter, e.g. status=eq.raw&score=gt.50"},
         "order": {"type": "string", "default": ""}, "limit": {"type": "integer", "default": 20}},
         "required": ["table"]}},

    # === Schema ===
    {"name": "db_schema", "description": "Show all tables in the VibeMind Supabase database.",
     "inputSchema": {"type": "object", "properties": {}}},
]


def handle_tool(name: str, args: dict) -> str:
    try:
        # === Ideas ===
        if name == "db_ideas_list":
            params = f"select=*&order={args.get('order', 'created_at.desc')}&limit={args.get('limit', 20)}"
            if args.get("filter"):
                params += f"&or=(title.ilike.%25{args['filter']}%25,description.ilike.%25{args['filter']}%25)"
            if args.get("status"):
                params += f"&status=eq.{args['status']}"
            data = _api("GET", "ideas", params=params)
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "ideas": data}, default=str, ensure_ascii=False)

        elif name == "db_ideas_get":
            if args.get("id"):
                data = _api("GET", "ideas", params=f"id=eq.{args['id']}")
            elif args.get("title"):
                data = _api("GET", "ideas", params=f"title=ilike.%25{args['title']}%25")
            else:
                return "Provide id or title"
            return json.dumps(data[0] if isinstance(data, list) and data else data, default=str, ensure_ascii=False)

        elif name == "db_ideas_create":
            body = {"title": args["title"], "description": args.get("description", ""),
                    "source": args.get("source", "mcp"), "tags": args.get("tags", [])}
            data = _api("POST", "ideas", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        elif name == "db_ideas_update":
            update = {k: v for k, v in args.items() if k != "id" and v is not None}
            data = _api("PATCH", "ideas", body=update, params=f"id=eq.{args['id']}")
            return json.dumps({"updated": data}, default=str, ensure_ascii=False)

        elif name == "db_ideas_delete":
            data = _api("DELETE", "ideas", params=f"id=eq.{args['id']}")
            return json.dumps({"deleted": args["id"]}, default=str, ensure_ascii=False)

        # === Projects ===
        elif name == "db_projects_list":
            data = _api("GET", "projects", params=f"select=*&limit={args.get('limit', 20)}&order=created_at.desc")
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "projects": data}, default=str, ensure_ascii=False)

        elif name == "db_projects_get":
            if args.get("id"):
                data = _api("GET", "projects", params=f"id=eq.{args['id']}")
            elif args.get("name"):
                data = _api("GET", "projects", params=f"name=ilike.%25{args['name']}%25")
            else:
                return "Provide id or name"
            return json.dumps(data[0] if isinstance(data, list) and data else data, default=str, ensure_ascii=False)

        # === Tasks ===
        elif name == "db_tasks_list":
            params = f"select=*&limit={args.get('limit', 20)}&order=created_at.desc"
            if args.get("status"):
                params += f"&status=eq.{args['status']}"
            data = _api("GET", "persistent_tasks", params=params)
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "tasks": data}, default=str, ensure_ascii=False)

        # === Schedule ===
        elif name == "db_schedule_list":
            data = _api("GET", "scheduled_tasks", params=f"select=*&limit={args.get('limit', 20)}")
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "scheduled": data}, default=str, ensure_ascii=False)

        # === Conversations ===
        elif name == "db_conversations_list":
            data = _api("GET", "conversation_sessions", params=f"select=*&limit={args.get('limit', 10)}&order=created_at.desc")
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "sessions": data}, default=str, ensure_ascii=False)

        elif name == "db_conversations_messages":
            data = _api("GET", "conversation_history",
                        params=f"session_id=eq.{args['session_id']}&select=*&limit={args.get('limit', 50)}&order=timestamp.asc")
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "messages": data}, default=str, ensure_ascii=False)

        # === Flowzen ===
        elif name == "db_flowzen_activity":
            data = _api("GET", "flowzen_activity", params=f"select=*&limit={args.get('limit', 20)}&order=timestamp.desc")
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "activity": data}, default=str, ensure_ascii=False)

        # === Canvas ===
        elif name == "db_canvas_nodes":
            data = _api("GET", "canvas_nodes", params=f"select=*&limit={args.get('limit', 50)}")
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "nodes": data}, default=str, ensure_ascii=False)

        # === Projects Write ===
        elif name == "db_projects_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "projects", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        elif name == "db_projects_update":
            update = {k: v for k, v in args.items() if k != "id" and v is not None}
            data = _api("PATCH", "projects", body=update, params=f"id=eq.{args['id']}")
            return json.dumps({"updated": data}, default=str, ensure_ascii=False)

        # === Canvas Write ===
        elif name == "db_canvas_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "canvas_nodes", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        elif name == "db_canvas_edge_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "canvas_edges", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        # === Conversation Write ===
        elif name == "db_conversation_create":
            body = {"agent_id": args.get("agent_id", "rachel")}
            data = _api("POST", "conversation_sessions", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        elif name == "db_conversation_add_message":
            body = {"session_id": args["session_id"], "speaker": args["speaker"], "text": args["text"]}
            data = _api("POST", "conversation_history", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        # === Schedule Write ===
        elif name == "db_schedule_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "scheduled_tasks", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        # === Flowzen Write ===
        elif name == "db_flowzen_checkin":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "flowzen_checkins", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        elif name == "db_flowzen_diary_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "flowzen_diary", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        # === Shuttles Write ===
        elif name == "db_shuttle_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "shuttles", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        elif name == "db_shuttle_update":
            update = {k: v for k, v in args.items() if k != "id" and v is not None}
            data = _api("PATCH", "shuttles", body=update, params=f"id=eq.{args['id']}")
            return json.dumps({"updated": data}, default=str, ensure_ascii=False)

        # === Video Write ===
        elif name == "db_video_project_create":
            body = {k: v for k, v in args.items() if v is not None}
            data = _api("POST", "video_projects", body=[body])
            return json.dumps({"created": data}, default=str, ensure_ascii=False)

        # === Composite: bubble promote (resolve -> create -> link -> rollback) ===
        elif name == "db_bubble_promote":
            import uuid as _uuid
            # 1. resolve (not-found is ok=false, never a success string)
            if args.get("bubble_id"):
                rows = _api("GET", "ideas", params=f"id=eq.{args['bubble_id']}")
            elif args.get("bubble_name"):
                rows = _api("GET", "ideas", params=f"title=ilike.%25{args['bubble_name']}%25&limit=2")
            else:
                return json.dumps({"ok": False, "error": "provide bubble_id or bubble_name"})
            if not (isinstance(rows, list) and rows):
                return json.dumps({"ok": False, "error": "bubble not found"})
            if len(rows) > 1 and not args.get("bubble_id"):
                return json.dumps({"ok": False, "error": "bubble_name is ambiguous",
                                   "candidates": [{"id": r["id"], "title": r["title"]} for r in rows]})
            row = rows[0]
            # 2. create project (the externally queryable execution result)
            project = {"id": _uuid.uuid4().hex[:8], "name": row["title"],
                       "description": row.get("description") or "", "status": "active",
                       "from_idea_id": row["id"],
                       "metadata": {"source_space": "bubbles", "source_bubble_id": row["id"],
                                    "source_score": row.get("score", 0)}}
            created = _api("POST", "projects", body=[project])
            if not created:
                return json.dumps({"ok": False, "error": "project creation failed"})
            pid = (created[0] if isinstance(created, list) else project)["id"]
            # 3. link bubble; 4. roll back the project if linking fails so callers
            # never receive a fabricated successful promotion
            linked = _api("PATCH", "ideas",
                          body={"status": "promoted", "promoted_to_project_id": pid},
                          params=f"id=eq.{row['id']}")
            if not linked:
                _api("DELETE", "projects", params=f"id=eq.{pid}")
                return json.dumps({"ok": False, "error": "bubble link failed - project rolled back"})
            return json.dumps({"ok": True, "result_id": pid, "project_id": pid,
                               "bubble_id": row["id"], "title": row["title"],
                               "text": f"Bubble '{row['title']}' promoted to project (id={pid})."},
                              default=str, ensure_ascii=False)

        # === Generic Write ===
        elif name == "db_insert":
            data = _api("POST", args["table"], body=[args["data"]])
            return json.dumps({"inserted": data}, default=str, ensure_ascii=False)

        elif name == "db_update":
            data = _api("PATCH", args["table"], body=args["data"], params=args["filter"])
            return json.dumps({"updated": data}, default=str, ensure_ascii=False)

        elif name == "db_delete":
            data = _api("DELETE", args["table"], params=args["filter"])
            return json.dumps({"deleted": True}, default=str, ensure_ascii=False)

        # === Raw query ===
        elif name == "db_query":
            params = f"select={args.get('select', '*')}&limit={args.get('limit', 20)}"
            if args.get("filters"):
                params += f"&{args['filters']}"
            if args.get("order"):
                params += f"&order={args['order']}"
            data = _api("GET", args["table"], params=params)
            return json.dumps({"count": len(data) if isinstance(data, list) else 0, "rows": data}, default=str, ensure_ascii=False)

        # === Schema ===
        elif name == "db_schema":
            tables = ["ideas", "projects", "canvas_nodes", "canvas_edges",
                       "conversation_sessions", "conversation_history", "shuttles",
                       "exploration_sessions", "exploration_nodes", "discovered_edges",
                       "mermaid_diagrams", "scheduled_tasks", "flowzen_checkins",
                       "flowzen_activity", "flowzen_diary", "videos", "video_projects",
                       "video_project_persons", "video_pipeline_steps",
                       "persistent_tasks", "user_preferences"]
            schema = {}
            for t in tables:
                data = _api("GET", t, params="select=*&limit=0")
                count_data = _api("GET", t, params="select=count")
                count = count_data[0].get("count", "?") if isinstance(count_data, list) and count_data else "?"
                schema[t] = {"row_count": count}
            return json.dumps(schema, default=str, ensure_ascii=False)

        return f"Unknown tool: {name}"
    except Exception as e:
        return f"Error: {e}"


# ── MCP stdio server ───────────────────────────────────────────────

def main():
    def send(obj):
        line = json.dumps(obj, ensure_ascii=False) + "\n"
        sys.stdout.buffer.write(line.encode("utf-8"))
        sys.stdout.buffer.flush()

    while True:
        try:
            raw = sys.stdin.buffer.readline()
            if not raw:
                break
            req = json.loads(raw.decode("utf-8").strip())
        except Exception:
            break

        method = req.get("method", "")
        req_id = req.get("id")
        params = req.get("params", {})

        if method == "initialize":
            send({"jsonrpc": "2.0", "id": req_id, "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "vibemind-db-supabase", "version": "2.0.0"}
            }})
        elif method == "tools/list":
            send({"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}})
        elif method == "tools/call":
            result_text = handle_tool(params.get("name", ""), params.get("arguments", {}))
            send({"jsonrpc": "2.0", "id": req_id, "result": {
                "content": [{"type": "text", "text": result_text}]
            }})
        elif method == "notifications/initialized":
            pass
        else:
            if req_id is not None:
                send({"jsonrpc": "2.0", "id": req_id, "error": {
                    "code": -32601, "message": f"Method not found: {method}"
                }})


if __name__ == "__main__":
    main()
