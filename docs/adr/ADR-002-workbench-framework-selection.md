# ADR-002: Workbench Framework Selection — Lightweight Native Workbench

- **Status:** Accepted (2026-12-14)
- **Deciders:** Arthur (Owner), Phase 01 Feasibility Spike
- **Builds on:** `docs/adr/ADR-001-llamrei-native-ide-shell.md`, `docs/PLAN-NATIVE-IDE-PHASE-01-POC.md`

## Context

Phase 01 evaluated three workbench candidates on the target Debian Linux host (`3.3Gi` total RAM, `735Mi`–`760Mi` available, `1.8Gi` swap in use, `1.6G` RAM-backed `/tmp` `tmpfs`, Node `v26.12.1`, missing `pkg-config`, `yarn`, and `cargo`):

1. **Candidate A — Eclipse Theia (`@theia/cli@1.78.0`):** Scored **2.85 / 5.00**. Depends on native addons (`node-pty@1.2.0-beta.12`, `keytar@7.9.0`, `drivelist@^12.0.2`, `@parcel/watcher@^2.6.0`), `xterm-addon-webgl` (heavy for Vega 3 GPU), lagging `@theia/git@1.60.2`, and missing `pkg-config`/`yarn`; bundling inside `1.6G` `tmpfs` with `760Mi` available RAM risks OOM/swap thrashing.
2. **Candidate B — Code-OSS:** Scored **2.85 / 5.00**. Requires missing `yarn` and native X11/xkbfile/libsecret build dependencies plus a multi-GB build and ~`1.1 GiB` Chromium/Electron runtime footprint (reference `antigravity-ide` measured at `1,106.1 MiB` RSS across 14 processes).
3. **Lightweight Native Workbench (React 19 + pure-JS CodeMirror 6 + LLAMREI Core `:4321` + `agy acp`):** Scored **4.30 / 5.00**. Builds directly on LLAMREI's existing Core (`~81.8 MiB` RSS), React 19/Vite 7 lazy-loaded shell (`<500 kB` main chunk), and verified `agy acp --stdio --sandbox` (`protocolVersion: 1`, `session/new` `default` mode, clean exit `0`).

## Decision

1. **Select Lightweight Native Workbench** (React 19 + pure-JS CodeMirror 6 + LLAMREI Core `:4321` `/api/ide/*` + `agy acp`) as the Phase 02+ workbench architecture.
2. **Disqualify Eclipse Theia and Code-OSS** for this `3.3 GiB` host unless hardware RAM and build toolchains change materially in a future ADR.
3. **Enforce Zero-Native-Addon Core IDE Services:** Implement workspace file explorer/editor (`realpathSync` path-jail, secret-file deny, optimistic mtime/sha256 write), Git status/diff/stage/commit (`execFile('git', ..., { shell: false })`), and bounded command runner (`shell: false`, allowlist/audit/timeout) in `server/` using Node built-ins only.
4. **Preserve Continuity & Safety:** Keep all 18 existing LLAMREI tabs, `StudioView`, `DOMAIN_REGISTRY` authority, and Trading `HOLD` intact; never pass `--dangerously-skip-permissions` to `agy acp`.

## Consequences

- Frontend adds only pure-JS `@codemirror/*` packages (lazy-loaded in a dedicated `IdeWorkbenchView` chunk) with zero native C++ addons.
- Full VS Code extension marketplace compatibility and interactive PTY/LSP/DAP are deferred to future phases if needed, keeping daily RAM overhead near the `~81.8 MiB` Core baseline.
- Phase 02–08 implementation can proceed immediately within the existing modular monolith (`server/` + `src/`).
