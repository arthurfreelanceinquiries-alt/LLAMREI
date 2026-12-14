# LLAMREI Native IDE — Phase 00 Baseline Audit

> **Captured:** 2026-12-14 (WIB)
> **Scope:** Read-only repository, host IDE, runtime, and build/test baseline.

---

## 1. Installed IDE Hosts on Linux Machine

- **`command -v code codium eclipse`:** Empty (none of `code`, `codium`, or `eclipse` are on `PATH`; `code --version` -> `code: command not found`).
- **`/usr/share/applications/*code*`:** No matching `.desktop` entries.
- **`/opt/`:** Only `brave.com`.
- **`~/Downloads/AI/`:**
  - `Antigravity-IDE` (`/home/arthurreezan/Downloads/AI/Antigravity-IDE/bin/antigravity-ide` -> version **`1.107.0`**, commit `e712547946e22d9e25f4b8d2c262da5f6862ac8b`, `x64`).
  - `Antigravity-x64`
  - `hermes` -> `/home/arthurreezan/Downloads/AI/hermes-agent`
  - `hermes-agent`

---

## 2. Git State & Route / Capability Map

- **Branch:** `feat/antigravity-studio`
- **`HEAD`:** `682940eedd4d2006bbe628f69a18047f28291413`
- **`git status --short`:** 31 modified tracked files (`M`) and 14 untracked entries (`??`), including `docs/adr/`, `docs/PLAN-NATIVE-IDE-PHASE-01-POC.md`, `server/routes/`, `server/services/ide-*.ts`, `server/ai/antigravity-acp.ts`, `server/db/migrations/016_mission_correlation.sql`, `src/components/ide/`, and `src/components/ui/{CoreHealthIndicator,EmptyState,ErrorState,OfflineState}.tsx`.

### Route & Capability Map (`LeftClickUpSidebar.tsx`, `App.tsx`, `IdeWorkbenchView.tsx`, `StudioView.tsx`)

- **Sidebar Primary Navigation (`src/components/layout/LeftClickUpSidebar.tsx` lines 129–161):** 18 primary destinations across 4 groups:
  - *Ruang kerja:* `morning` (`Ringkasan Pagi`), **`ide` (`LLAMREI IDE`)**, `clickup` (`Manajemen Tugas`), `calendar` (`Kalender & Alarm`), `knowledge` (`Knowledge Vault`), `research` (`Riset & Dokumen`), `automation` (`Misi & Otomasi`).
  - *Komunikasi & CRM:* `inbox` (`Inbox`), `watags` (`Pusat WhatsApp`), `scheduler` (`Pesan Terjadwal`), `crm` (`Kontak & CRM`).
  - *Personal OS:* `journal` (`Jurnal Trading` — HOLD), `academic` (`Akademik & Skripsi`), `finance` (`Keuangan Pribadi`), `goals` (`Goals & Life OS`).
  - *Sistem:* `phonehub` (`Phone Hub`), `integrations` (`Integrasi`), `system` (`Sistem & Backup`).
- **Unified IDE + `studio` Fallback Alias (`src/App.tsx`):**
  - Top-bar shortcut (`lines 582–583`) navigates to `'ide'` (`LLAMREI IDE`).
  - `'studio'` is removed from primary sidebar navigation and retained **only** as a backward-compatible fallback alias at `src/App.tsx:1029` (`(activeTab === 'ide' || activeTab === 'studio')`) rendering the lazy-loaded `IdeWorkbenchView`.
  - `StudioView.tsx` remains in the repository as legacy/reference code (no longer mounted as a separate competing workspace in `App.tsx`).
- **4-Pane `IdeWorkbenchView.tsx` Capabilities (`src/components/ide/`):**
  - **Left:** `FileExplorer.tsx` (workspace tree, search, New File, New Folder, Delete) & `GitPanel.tsx` (status, diff, stage, unstage, commit).
  - **Center:** `CodeEditorTabs.tsx` (CodeMirror 6 multi-tab editor, `Ctrl+S` save, `409` optimistic conflict resolution, inline AI Diff Review with Accept & Apply / Reject).
  - **Right:** `AiAssistantPanel.tsx` (agent/domain selector, "Modify active file with AI" via `POST /api/ide/ai/propose-edit` -> `apply-edit`, pending Approval Cards, agent roster, tool activity, prompt chat).
  - **Bottom:** `TerminalPanel.tsx` (allowlisted `shell: false` command runner via `POST /api/ide/run`).

---

## 3. Verification Outputs, Host RAM & Core `:4321` Health

- **`npm run typecheck` (`tsc -p tsconfig.app.json && tsc -p tsconfig.server.json`):** **PASS** (exit `0`, `0` errors).
- **`LLAMREI_DB_PATH=:memory: LLAMREI_DISABLE_LIBSECRET=1 npm test`:** **PASS** (`140` tests, `140` pass, `0` fail, `0` cancelled, `0` skipped, `17430.06 ms`).
- **`npm run build` (`vite build`):** **PASS** (exit `0`, `1833` modules transformed, `6.93s`):
  - `dist/index.html`: `0.63 kB` (`0.38 kB` gzip)
  - `dist/assets/index-BHjaU0x0.css`: `51.28 kB` (`10.28 kB` gzip)
  - Main chunk `dist/assets/index-_TxxYo3r.js`: **`367.39 kB` (`111.34 kB` gzip)** (`< 500 kB` budget)
  - Lazy IDE chunk `dist/assets/IdeWorkbenchView-C4rvEQV7.js`: `562.15 kB` (`193.59 kB` gzip; Vite emits `>500 kB` chunk-size note for this lazy CodeMirror chunk)
- **Host RAM (`free -h`):**
  - `Mem`: `3.3Gi` total, `2.8Gi` used, `163Mi` free, `4.4Mi` shared, `601Mi` buff/cache, **`532Mi` available**
  - `Swap`: `3.4Gi` total, `3.0Gi` used, `468Mi` free
- **LLAMREI Core (`127.0.0.1:4321`):**
  - Listener: `0.0.0.0:4321` (`PID 110262`, `node server/index.ts`, RSS **`28,068 KB` (~27.4 MiB)**; parent watcher `PID 7707` `--watch server/index.ts`, RSS `9,756 KB`).
  - Health (`GET http://127.0.0.1:4321/api/health`): `{"ok":true,"service":"llamrei-core","time":"2026-12-14T02:24:30.763Z"}`.
