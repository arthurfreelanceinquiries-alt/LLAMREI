# LLAMREI — MCP Integration Guide (`llamrei-core` Bridge)

> **Date:** 2026-12-14
> **Script:** `/home/arthurreezan/.gemini/config/plugins/arthur-hq/scripts/llamrei_mcp.py` (`SERVER_INFO = {"name": "llamrei-core", "version": "1.0.0"}`)
> **Status:** Verified via `py_compile` and stdio JSON-RPC smoke test; manual user opt-in required for VS Code / `google.google-antigravity` (`~/.config/Code/User/settings.json` is **not** modified automatically).

---

## 1. Exposed Tools

| Tool Name | Core Endpoint | Purpose |
|---|---|---|
| `llamrei_health` | `GET /api/health` | Check LLAMREI Core `:4321` liveness |
| `llamrei_list_tasks` | `GET /api/workspace` | List spaces/lists/tasks from Core SQLite |
| `llamrei_create_task` | `POST /api/workspace/tasks` | Create a task in a target list |
| `llamrei_list_alarms` | `GET /api/calendar-alarms` | List calendar events and alarms |
| `llamrei_create_alarm` | `POST /api/calendar-alarms/alarms` | Create a task alarm |
| `llamrei_finance_summary` | `GET /api/finance` | Read Personal Finance summary (isolated from trading capital) |

---

## 2. Security Boundaries

- **Loopback-Only Enforcement:** `llamrei_mcp.py` validates `LLAMREI_API_URL` (default `http://127.0.0.1:4321`) and fails closed on non-loopback hosts (only `127.0.0.1`, `localhost`, `::1` permitted).
- **HTTP Redirects Blocked & Bounded Timeout:** Rejects `3xx` redirects and enforces a 5-second request timeout.
- **Secret Redaction & Fail-Closed:** Redacts secret patterns in responses and returns explicit errors when Core is unreachable or arguments fail validation.
- **No Authority Bypass:** All writes still pass Core server-side validation (`server/index.ts`); Trading `HOLD`, Baileys outbound messaging, and device pairing remain outside MCP write scope.

---

## 3. Manual User Opt-In (VS Code / Antigravity)

Already registered for Antigravity IDE plugin `llamrei` (`~/.gemini/config/plugins/arthur-hq/mcp_config.json`). To opt in manually inside genuine VS Code (`~/.config/Code/User/mcp.json` or workspace `.vscode/mcp.json`), add:

```json
{
  "servers": {
    "llamrei-core": {
      "type": "stdio",
      "command": "python3",
      "args": [
        "/home/arthurreezan/.gemini/config/plugins/arthur-hq/scripts/llamrei_mcp.py"
      ],
      "env": {
        "LLAMREI_API_URL": "http://127.0.0.1:4321"
      }
    }
  }
}
```
