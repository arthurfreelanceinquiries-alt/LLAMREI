# LLAMREI — Studio Consolidation Map (Track A: Genuine VS Code + Antigravity + `llamrei-workbench`)

> **Date:** 2026-12-14
> **Scope:** Maps LLAMREI Studio & Unified IDE capabilities onto **Track A** (`code 1.150.0` + `google.google-antigravity@1.14.0` + `extensions/llamrei-workbench/`), while keeping `IdeWorkbenchView` / `StudioView` fallback routes intact until live parity is verified.

---

## 1. Capability Mapping

| LLAMREI Capability | Legacy / Standalone Path | Track A (VS Code + `google.google-antigravity` + `llamrei-workbench`) | Authority & Fallback Rule |
|---|---|---|---|
| **Code Editing, Terminal, Git, LSP/Debug** | `IdeWorkbenchView.tsx` (CodeMirror 6 + `/api/ide/*` allowlist runner + Git panel) | Native **VS Code `1.150.0`** editor, integrated PTY terminal, Git Source Control, LSP, and debugger | Native VS Code handles local editing; `IdeWorkbenchView` remains available at `:4321/?tab=ide` |
| **Daily AI Coding & Inline Completions** | `AiAssistantPanel.tsx` / `StudioView.tsx` | Official **`google.google-antigravity@1.14.0`** extension inside VS Code (requires manual owner Google sign-in) | Subject to Antigravity Additional Terms; Core `antigravity-acp.ts` remains available for headless/Core turns |
| **LLAMREI Modules (Tasks, Calendar, Inbox, Finance, Academic, Trading HOLD, System)** | `App.tsx` 18-tab web UI | **`extensions/llamrei-workbench/`** (`llamrei.llamrei-workbench@0.1.0`): Activity Bar `LLAMREI Hub` (`llamreiHub.modules`) + WebviewPanel (`http://127.0.0.1:4321/?tab=<id>`, `portMapping` `4321->4321`) | LLAMREI Core (`127.0.0.1:4321`) remains single operational/SQLite authority; browser fallback via `llamreiWorkbench.openExternal` |
| **Multi-Agent Dispatch (`Dispatch Tim`), Roster, Domain & Engine Gates** | `StudioView.tsx` / `TeamRoster.tsx` / `agent-dispatch.service.ts` | Accessed via `LLAMREI Hub` -> `Missions` / `LLAMREI IDE` Webview (`http://127.0.0.1:4321/?tab=ide` or `?tab=studio`) | `DOMAIN_REGISTRY` (`allowedAgents`, Trading `HOLD`) and RAM concurrency gates (`400/600 MB`) stay enforced server-side in Core |
| **Approval Cards & Undo** | `RightLlamreiDrawer.tsx` / `AiAssistantPanel.tsx` / `agent_audit_logs` | Rendered in Core-served Webview (`?tab=ide` / `?tab=studio`); Core `SAVEPOINT` + one-time approval binding unchanged | Never bypassed by VS Code or MCP clients |
| **OfficeCode Visual Floor (`:8787`)** | `OfficePanel.tsx` (`mirrorOnly`, on-demand) | Rendered on-demand inside `LLAMREI Hub` Webview; **not** auto-started on VS Code boot | Optional visual projection only; `OfficeCode` checkout remains upstream-clean |
| **Core Lifecycle (`127.0.0.1:4321`)** | `start-llamrei.sh` / `server/index.ts` | `start-llamrei-ide.sh` + `llamrei-workbench` single-instance attach-before-spawn guard + Status Bar `/api/health` | Attaches if `:4321` is running; stops child on `deactivate` only if spawned by extension |

---

## 2. Continuity Invariant

Do **not** delete `src/components/ide/IdeWorkbenchView.tsx`, `src/components/studio/StudioView.tsx`, or `:4321` browser routes until Arthur verifies Track A live in `code` (Activity Bar, Webview rendering, SSE `/api/events`, and `google.google-antigravity` sign-in).
