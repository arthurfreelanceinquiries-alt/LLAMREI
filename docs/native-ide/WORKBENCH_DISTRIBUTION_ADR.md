# Workbench Distribution Decision Gate (Phase 01)

- **Date:** 2026-12-14
- **Status:** Owner Selected **Option 1 (Track A — Genuine Microsoft VS Code >= 1.90)**; awaiting `code` installation & manual Google sign-in for live Phase 01 PoC
- **Inputs:** [`BASELINE_AUDIT.md`](./BASELINE_AUDIT.md), [`ANTIGRAVITY_EXTENSION_POC.md`](./ANTIGRAVITY_EXTENSION_POC.md), [`docs/adr/ADR-003-unified-ide-and-runtime-investigation.md`](../adr/ADR-003-unified-ide-and-runtime-investigation.md)

## Context

On this `3.3 GiB` RAM Linux host (`532–734 MiB` available, `3.0–3.1 GiB` swap used), neither genuine Microsoft VS Code (`code`) nor Eclipse (`eclipse`) is installed, while **Unified LLAMREI IDE** (`IdeWorkbenchView` + pure-JS CodeMirror 6 + LLAMREI Core `:4321` at `~27.4 MiB` RSS + `140/140` passing server tests + `367.39 kB` main bundle) is already built and verified.

Code-OSS and Eclipse Theia are **NO-GO** due to Marketplace Terms of Use, Antigravity proposed-API incompatibility, and the `3.3 GiB` RAM envelope.

## Decision Options for Arthur (Owner)

### Option 1 — Install Genuine Microsoft VS Code (`code >= 1.90`) & Run Track A Live PoC
- **What it entails:** Owner installs genuine Microsoft VS Code (`code`) and completes manual Google sign-in in the official Antigravity extension; then LLAMREI builds/verifies `extensions/llamrei-workbench/` talking to Core `:4321`.
- **Pros:** Native VS Code LSP/DAP/terminal/extension ecosystem + official Antigravity extension.
- **Cons:** Additional Electron/VS Code memory footprint on `3.3 GiB` RAM; requires external IDE install and manual sign-in.

### Option 2 — Install Eclipse (`2026-06+`) & Run Track B PoC
- **What it entails:** Owner installs Eclipse `2026-06+` and tests the Antigravity Public Preview plugin alongside a LLAMREI Core bridge.
- **Pros:** Official Eclipse Public Preview support.
- **Cons:** Heavy JVM + SWT memory footprint on `3.3 GiB` RAM; requires external Eclipse installation.

### Option 3 — Keep the Already-Verified Unified LLAMREI IDE (`IdeWorkbenchView` + `agy acp` / Runtime C)
- **What it entails:** Zero external VS Code or Eclipse installation. Standardize on LLAMREI's standalone 4-pane React 19 + CodeMirror 6 workbench (`LLAMREI IDE`, `~27.4 MiB` Core RSS) with Runtime C (`gemini`/`openrouter`/`ollama`) + optional internal `agy acp --stdio --sandbox`.
- **Pros:** Already implemented and verified (`typecheck` PASS, `140/140` tests PASS, `npm run build` `367.39 kB` main chunk, 14-step Working Editor Acceptance Test PASS); lowest RAM footprint on `3.3 GiB` host; zero Marketplace/ToU friction.
- **Cons:** LSP/DAP debugger (Phase 07) and interactive PTY terminal remain future incremental additions if needed.

## Gate

**Selected:** **Option 1 (Track A)** by owner on 2026-12-14.
- **Next step:** Install genuine Microsoft VS Code (`code >= 1.90`), run the Phase 01 live compatibility PoC (official Google Antigravity extension from Visual Studio Marketplace + manual owner Google sign-in + RAM measurement), and then build `extensions/llamrei-workbench/` (Phase 02–05).
