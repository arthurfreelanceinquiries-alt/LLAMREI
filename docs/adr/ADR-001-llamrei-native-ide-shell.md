# ADR-001: LLAMREI Native IDE as Primary Product Shell & Antigravity as Internal Runtime

- **Status:** Accepted (2026-12-14)
- **Deciders:** Arthur (Owner)
- **Supersedes:** `docs/PLAN-LLAMREI-IDE-UNIFICATION.md`, `PLAN-LLAMREI-IDE-UNIFICATION.md`

## Context

The earlier unification plan (`PLAN-LLAMREI-IDE-UNIFICATION.md`) proposed embedding LLAMREI inside the external Antigravity IDE via a VS Code Webview extension (`llamrei-ide`). That approach introduced Electron Webview sandbox friction, split UX between two shells, and coupled LLAMREI's daily workflow to an external host lifecycle.

Meanwhile, LLAMREI already owns its Core backend (`127.0.0.1:4321`), SQLite vault, multi-agent dispatch, `DOMAIN_REGISTRY` authority gates, approval cards, Obsidian Intelligence design system, and Tauri 2 desktop shell.

## Decision

1. **LLAMREI Native IDE is the primary product shell.** LLAMREI evolves into a standalone, local-first AI-native IDE (Tauri 2 desktop + browser fallback served by Core) rather than a Webview tab inside Antigravity IDE.
2. **Antigravity (`agy` CLI / ACP) is an internal governed agent runtime.** Antigravity CLI (`agy`) and ACP (alongside OpenCode CLI) act as pluggable execution runtimes orchestrated behind LLAMREI Core's authority, domain, approval, and `$0`/budget policies.
3. **Single Core, Single Source of Truth.** `node server/index.ts` on `127.0.0.1:4321` remains the sole operational authority; desktop/client shells attach to an already-healthy Core before spawning and never start a second orchestrator.
4. **Optionality & Privacy Preserved.** OfficeCode (`:8787`) remains strictly on-demand visual observability, and the Antigravity IDE Watcher remains opt-in (default off).

## Consequences

- `docs/PLAN-LLAMREI-IDE-UNIFICATION.md` and `PLAN-LLAMREI-IDE-UNIFICATION.md` are marked **SUPERSEDED** (preserving their valid Core lifecycle, local-first, OfficeCode optionality, and host RAM budget notes).
- `LLAMREI_UNIFIED_ENVIRONMENT_BLUEPRINT_v3.md` (Chapters 1 & 5) is updated to reflect LLAMREI Native IDE as the primary shell and Antigravity (`agy` / ACP) as an internal runtime.
- `agy` runtime usage continues to comply with Google Antigravity Additional Terms Section 6 (local unmodified CLI, no token extraction, no generic API proxying, no high-frequency background loops).
- Phase 01 proceeds with a Native IDE framework PoC & scorecard before full shell implementation.
