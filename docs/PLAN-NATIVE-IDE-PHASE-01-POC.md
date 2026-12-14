# LLAMREI Native IDE — Phase 01 PoC Checklist & Framework Scorecard

> **Status:** `COMPLETED — PHASE 01 DECISION LOCKED` (2026-12-14, see `docs/adr/ADR-002-workbench-framework-selection.md`)
> **Source of truth:** `LLAMREI_NATIVE_IDE_IMPLEMENTATION_PLAN_GEMINI.md` (§3 & Phase 01)
> **Rule:** Time-boxed disposable spike only. Do **not** merge disqualified framework skeletons into the root `package.json`.

---

## 1. Measured Host & Spike Environment (2026-12-14)

- **Host RAM (`free -h`):** `3.3Gi` total, `2.6Gi` used, `107Mi`–`131Mi` free, `868Mi`–`869Mi` buff/cache, **`735Mi`–`760Mi` available**; Swap `3.4Gi` total (`1.8Gi` used, `1.6Gi` free).
- **Disk (`df -h /home /tmp`):** `/` `230G` total / `162G` avail; `/tmp` is **RAM-backed `tmpfs`** (`1.7G` total / **`1.6G` avail**).
- **Toolchain:** `node` `v26.12.1`, `npm` `11.20.0`, `gcc`, `g++`, `make`, `python3` present; **`pkg-config`, `yarn`, `cargo` absent**.
- **Measured Baseline RSS:**
  - LLAMREI Core (`127.0.0.1:4321`, `PID 88851` `node-MainThread`): **`83,712 KB` (~81.8 MiB)**.
  - External `antigravity-ide` (14 processes): **`1,132,688 KB` (~1,106.1 MiB)** total RSS.
- **Antigravity ACP (`agy acp`):**
  - `agy` (`1.5.30`) at `/home/arthurreezan/.gemini/bin/agy`.
  - Disposable stdio PoC (`/tmp/llamrei-poc-acp/acp_poc.mjs`) spawned `agy acp --stdio --sandbox` (no `--dangerously-skip-permissions`, no live paid turn): `initialize` returned `protocolVersion: 1` (`Antigravity ACP Server 1.5.30`), `session/new` returned `sessionId` with `currentModeId: "default"`, and `stdin.end()` exited cleanly (`code: 0`).

---

## 2. Candidate Shortlist & Decision Rules

| Candidate | Role in Spike | Measured Feasibility Verdict |
|---|---|---|
| **Candidate A — Eclipse Theia (`@theia/cli@1.78.0`)** | Primary candidate | **Disqualified on host RAM/toolchain envelope:** Native addons (`node-pty@1.2.0-beta.12`, `keytar@7.9.0`, `drivelist@^12.0.2`, `@parcel/watcher@^2.6.0`), `xterm-addon-webgl` (heavy for Vega 3), `@theia/git@1.60.2` version lag, missing `pkg-config`/`yarn`, Node v26 ABI friction, and unsafe to bundle in `1.6G` `/tmp` `tmpfs` with `760Mi` avail RAM. |
| **Candidate B — Code-OSS-based LLAMREI Workbench** | Fallback candidate | **Disqualified on host RAM/toolchain envelope:** Requires missing `yarn`, `pkg-config`, X11/xkbfile/libsecret headers, and multi-GB build/Chromium runtime (reference `antigravity-ide` consumes ~`1,106.1 MiB` RSS). |
| **Selected — Lightweight Native Workbench (React 19 + pure-JS CodeMirror 6 + LLAMREI Core `:4321` + `agy acp`)** | Evolved from Candidate C surface audit | **Selected (4.30 / 5.00):** Zero native addons, builds on existing ~81.8 MiB Core + Vite lazy chunks (`<500 kB` main chunk), native Obsidian Intelligence shell, and direct `agy acp` integration. |

---

## 3. Weighted Framework Evaluation Scorecard

Scores (1–5) recorded from measured Phase 01 evidence:

| Criterion | Weight | Measured Evidence | Candidate A (Theia) | Candidate B (Code-OSS) | Selected (Lightweight Native Workbench) |
|---|---:|---|---:|---:|---:|
| Full IDE capability (explorer, editor, tabs, search, git, command runner) | 20% | Path-jailed FS/Git/Command Core APIs + CodeMirror 6 tabs (LSP/DAP deferred) | 4 | 5 | 3 |
| Ability to build a coherent LLAMREI-branded product | 15% | Native Obsidian Intelligence workbench tab; zero nested iframe | 4 | 3 | 5 |
| Antigravity ACP integration feasibility | 15% | `agy acp --stdio --sandbox` `protocolVersion: 1` + `session/new` verified | 3 | 3 | 5 |
| Memory/CPU overhead on target host | 15% | Core ~81.8 MiB RSS vs ~1,106 MiB Electron IDE on 3.3 GiB host (`760Mi` avail) | 1 | 1 | 5 |
| Linux compatibility and maintainability | 10% | Pure-JS on Node v26.12.1 + Vite 7; Theia/Code-OSS missing `pkg-config`/`yarn` | 2 | 1 | 5 |
| Extension/language tooling compatibility | 10% | CodeMirror 6 language modes vs VS Code/Theia extension hosts | 3 | 4 | 2 |
| Licensing/distribution clarity | 5% | MIT React/CodeMirror vs EPL-2.0 vs Code-OSS/MS boundary | 4 | 3 | 5 |
| Integration with existing LLAMREI Core & React modules | 5% | Direct `/api/ide/*`, SSE, `StudioView`, `DOMAIN_REGISTRY` | 2 | 2 | 5 |
| Build and release complexity | 5% | `npm run build` in ~6s vs unsafe multi-GB Electron/webpack build in `1.6G` tmpfs | 1 | 1 | 5 |
| **Weighted Total** | **100%** | **Measured winner: Lightweight Native Workbench** | **2.85** | **2.85** | **4.30** |

---

## 4. Phase 01 Execution Checklist

### Tasks A — Candidate Setup (Isolated Spike)
- [x] Evaluated candidates without modifying production root `package.json` during spike.
- [x] Assessed Theia (`@theia/cli@1.78.0`), Code-OSS, and existing LLAMREI workspace surface (`package.json`, `src-tauri/Cargo.toml`, `workspace.service.ts`).
- [x] Recorded exact versions, native-addon risks, and toolchain gaps (`pkg-config`, `yarn`, `cargo` absent).

### Tasks B — IDE Functionality PoC
- [x] Audited existing LLAMREI workspace/notes/Studio/launcher primitives and identified exact gaps for native workbench (`ide-workspace`, `ide-git`, `ide-terminal`, CodeMirror 6).
- [x] Verified heavy Electron/Theia builds are unsafe on `1.6G` `/tmp` `tmpfs` + `760Mi` available RAM, triggering pivot to Lightweight Native Workbench.

### Tasks C — Antigravity ACP (`agy acp`) PoC
- [x] Verified `command -v agy` (`/home/arthurreezan/.gemini/bin/agy`), `agy --version` (`1.5.30`), and `agy acp --help`.
- [x] Ran disposable `/tmp/llamrei-poc-acp/acp_poc.mjs` spawning `agy acp --stdio --sandbox` (zero `--dangerously-skip-permissions`, zero live paid turns).
- [x] Completed `initialize` (`protocolVersion: 1`) and `session/new` (`currentModeId: "default"`), exiting cleanly (`code: 0`).

### Tasks D — Target-Host Resource Benchmark
- [x] Measured host RAM (`3.3Gi` total, `735Mi`–`760Mi` available, `1.8Gi` swap used) and `/tmp` `tmpfs` (`1.6G` avail).
- [x] Measured LLAMREI Core `:4321` (`~81.8 MiB` RSS) vs `antigravity-ide` (`~1,106.1 MiB` RSS across 14 processes).

### Tasks E — Decision Report & Phase 01 Exit Gate
- [x] Filled weighted evaluation scorecard (§3) with measured evidence.
- [x] Documented disqualified candidates and host constraints (§2).
- [x] Created `docs/adr/ADR-002-workbench-framework-selection.md` locking Lightweight Native Workbench.
