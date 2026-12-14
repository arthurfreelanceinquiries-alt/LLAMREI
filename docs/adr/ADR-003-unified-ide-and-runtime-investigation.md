# ADR-003: Unified LLAMREI IDE Workspace & AI Runtime Investigation

- **Status:** Accepted (2026-12-14)
- **Deciders:** Arthur (Owner), Stage 1 Architecture Investigation
- **Builds on:** `docs/adr/ADR-001-llamrei-native-ide-shell.md`, `docs/adr/ADR-002-workbench-framework-selection.md`

## Context

Two architectural gaps were identified after Phase 02–06 delivery:
1. **Split IDE UX:** `src/types/llamrei.ts`, `src/components/layout/LeftClickUpSidebar.tsx`, and `src/App.tsx` exposed **two separate entries** (`Antigravity Studio` `'studio'` and `Native IDE` `'ide'`), forcing users to leave the code editor to chat with AI or review diffs.
2. **Runtime & Workbench Evaluation:** We needed a transparent, evidence-based comparison of **Runtime A** (Official Antigravity IDE extension), **Runtime B** (`google-antigravity` Python SDK), and **Runtime C** (LLAMREI Core AI harness) alongside **Code-OSS vs Eclipse Theia vs Unified LLAMREI Workbench** on this `3.3 GiB` host.

---

## 1. AI Runtime Comparison (13 Criteria)

| Criterion | Runtime A: Official `google-antigravity` IDE Extension | Runtime B: `google-antigravity` Python SDK | Runtime C: LLAMREI Core AI Harness (+ optional internal `agy acp`) |
|---|---|---|---|
| **1. Auth** | Antigravity IDE internal Google auth | Bundled inside PyPI wheel binary (Google OAuth) | LLAMREI encrypted vault (Gemini API / OpenRouter keys, keyless local Ollama); optional `agy` local auth |
| **2. Binaries** | Bundled inside Antigravity IDE (`resources/app/extensions/agy/`) | Requires Python + `pip install google-antigravity` (platform wheel w/ compiled binary; `pip` absent on host) | **0 binaries** for HTTP/SSE providers (`openai-compatible.ts`); optional local `agy` (`1.5.30`) / `opencode` |
| **3. Internal AGY Launch / Download** | Proprietary Antigravity IDE host | Spawns bundled AGY binary per `Agent(config)` context | **0 AGY launch/download** on primary path; optional `agy acp --stdio --sandbox` subprocess |
| **4. Entitlements** | Antigravity IDE tier/quota | Google Antigravity tier/quota | Per-provider: `$0` local Ollama, OpenRouter `$0`/verified-pricing gate, or user Gemini API key |
| **5. Tools** | Proprietary extension + `antigravity-code-executor` | SDK-internal `CapabilitiesConfig()` (`run_command`, `edit_file`) bypassing Core `tool-registry.ts` | Central Core `tool-registry.ts` (schema validation, `DOMAIN_REGISTRY`, `ide-*` tools) |
| **6. Workspace Access** | Antigravity IDE host FS | Direct FS access by Python binary outside Core's `realpathSync` jail | Strictly jailed via `ide-workspace.service.ts` (`realpathSync` + secret-file deny) |
| **7. Edit / Diff** | Proprietary `antigravityInlineCompletions` / `antigravityTabToJump` | Executes `edit_file` inside SDK loop without CodeMirror Accept/Reject staging | Emits `before`/`after` diff proposals (`expectedSha256`) for explicit **Accept / Reject** before disk write |
| **8. Permissions** | IDE extension host policies | Coarse (`read-only` vs `CapabilitiesConfig()`) | Per-tool, per-argument atomic Approval Cards (`agent_audit_logs`) + trusted-turn allowlist |
| **9. Streaming** | Antigravity IDE internal RPC | Python async iterators (`response`, `.thoughts`, `.tool_calls`) needing Python->Node->SSE bridge | Native Node SSE (`openai-compatible.ts`, `/api/llamrei/prompt/stream`) |
| **10. Multi-Agent** | Antigravity IDE native agent panel | Single `Agent(config)` in Python | Implemented in `agent-dispatch.service.ts` (4 canonical agents, 400/600 MB RAM gates, 3-iter auditor breaker) |
| **11. Resources (3.3 GiB host)** | `~1,106.1 MiB` RSS across 14 `antigravity-ide` processes | Heavy (Python + bundled AGY binary + Node Core) | Minimal (runs in-process inside `~81.8 MiB` Core) |
| **12. License / Terms** | Proprietary (`v1.14.0`, `publisher: "google"`, `SEE LICENSE IN LICENSE.txt`); non-portable `enabledApiProposals` (`antigravityInlineCompletions`, `antigravityTabToJump`, `antigravityLanguageServer`, `antigravityUnifiedStateSync`) | PyPI SDK + bundled binary subject to Antigravity Additional Terms (Section 6) | MIT/Apache-2.0 Node/TS + standard provider API ToS (and Section 6 compliance when optional `agy acp` is enabled) |
| **13. LLAMREI Compatibility** | **Incompatible** with Code-OSS/Theia/LLAMREI (proprietary proposed APIs) | **Poor fit as primary** (Python bridge, duplicate authority, extra RAM) | **Native fit** — preserves Core authority, `$0` budget gates, and zero user-facing `agy` CLI requirement |

---

## 2. Workbench Framework Comparison

| Dimension | Code-OSS | Eclipse Theia (`1.78.0`) | Unified LLAMREI Workbench (React 19 + CodeMirror 6 + Core `:4321`) |
|---|---|---|---|
| **Runtime A Compatibility** | Incompatible (lacks 4 Antigravity proposed APIs) | Incompatible (lacks 4 Antigravity proposed APIs) | N/A (uses Runtime C + optional `agy acp`) |
| **Host `3.3 GiB` RAM / `1.6 GiB` `tmpfs` Feasibility** | Exceeds budget (multi-GB build + `~1.1 GiB` Chromium/Electron RSS; `yarn` & `pkg-config` missing) | Exceeds budget (native addons `node-pty`, `keytar`, `drivelist`, `@parcel/watcher`, `xterm-addon-webgl`; `@theia/git@1.60.2` skew; unsafe to bundle in `1.6G` `tmpfs`) | **Fits cleanly** (~`81.8 MiB` Core RSS, `368.79 kB` main chunk, pure-JS CodeMirror 6 lazy chunk, 0 native addons) |
| **Terminal / Git / Editor** | Full VS Code parity | Full Theia parity | Path-jailed Explorer (create/read/write/delete/mkdir/search), CodeMirror 6 tabs + AI diff Accept/Reject, Git status/diff/stage/commit, allowlisted command runner |

---

## 3. Decision

1. **One Unified LLAMREI IDE:** Merge `Antigravity Studio` and `Native IDE` into a single **LLAMREI IDE** workspace (`id: 'ide'`, 4-pane layout: Left Explorer/Git, Center CodeMirror 6 + AI Diff Accept/Reject, Right Integrated AI Workspace, Bottom Terminal/Git). Keep `'studio'` **only** as a hidden backward-compatible fallback alias in `src/App.tsx` (removed from primary sidebar and top-bar navigation).
2. **Runtime C Primary + Optional Internal `agy acp`:** Use **Runtime C** (LLAMREI Core AI harness via Gemini API / OpenRouter / Ollama) as the primary, zero-external-CLI-dependency runtime, with `agy acp --stdio --sandbox` available as an optional internal runtime under Core's approval/security boundary. Users never need to run `agy` CLI commands manually.
3. **14-Step Working Editor Acceptance Parity:** Extend `/api/ide/*` and `src/components/ide/*` with file create/mkdir/delete and AI `propose-edit` -> inline diff **Accept / Reject** -> `apply-edit` (`expectedSha256`-guarded) inside the same editor.
