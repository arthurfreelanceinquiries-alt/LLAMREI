# LLAMREI — Unified Personal AI Environment
## Master Architecture Blueprint v3

> **Status:** Draft for owner review  
> **Baseline repository:** `arthurfreelanceinquiries-alt/LLAMREI`  
> **Baseline branch:** `main`  
> **Baseline commit:** `30b5eb545c5e876d07fba3934fb1baabab2c0085`  
> **Baseline date:** 13 December 2026 (WIB)  
> **Purpose:** Menyatukan arah arsitektur LLAMREI, Antigravity Studio, Arthur HQ, OfficeCode, dan client lain tanpa mengulang atau menggantikan product requirements maupun roadmap implementasi yang sudah ada.

---

## 0. Cara Membaca dan Status Dokumen

Dokumen ini adalah **blueprint arsitektur induk**. Ia menjelaskan peran komponen, batas kepemilikan data, arah integrasi, prinsip keamanan, lifecycle service, dan target arsitektur akhir.

Dokumen ini **bukan** pengganti seluruh dokumentasi proyek:

| Dokumen | Peran kanonis | Perlakuan di Blueprint v3 |
|---|---|---|
| `DOKUMEN_INDUK_LLAMREI.md` | Product vision, kebutuhan fungsional, dan sejarah modul produk | Dipertahankan sebagai acuan kebutuhan produk; jangan ditulis ulang di sini |
| `docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md` | Engineering upgrade plan, fase implementasi, dan acceptance gates Project Ascension | Dipertahankan sebagai roadmap delivery; status fase perlu direkonsiliasi dengan bukti terbaru |
| `docs/LLAMREI_DESIGN_SYSTEM.md` | Design tokens, shell, komponen, accessibility, dan aturan visual | Tetap menjadi acuan UI |
| `docs/ASCENSION_BASELINE.md` | Baseline audit historis dan klasifikasi implementasi | Dipertahankan sebagai baseline historis, bukan status terkini |
| `docs/ASCENSION_PROGRESS.md` | Catatan bukti implementasi dan verifikasi per batch | Menjadi sumber utama riwayat bukti teknis |
| `docs/agent/PROJECT_STATE.md` | Snapshot keadaan proyek dan komponen yang sudah diverifikasi | Harus diperbarui setelah merge agar tidak menyebut branch lama |
| `docs/agent/DECISIONS.md` | Keputusan teknis yang dikunci | Tetap menjadi decision log; selaraskan dengan blueprint ini setelah disetujui |
| `docs/agent/OPEN_TASKS.md` dan `.agent/CURRENT_TASK.md` | Handoff dan pekerjaan berikutnya | Harus direkonsiliasi dengan status PR dan `main` terkini |
| `docs/PLAN-ANTIGRAVITY-STUDIO.md` | Rencana dan snapshot implementasi Antigravity Studio + OfficeCode | Dipertahankan sebagai catatan desain/implementasi historis; beberapa keputusan UI-nya disupersede |
| `docs/PLAN-LLAMREI-IDE-UNIFICATION.md` | Rencana integrasi Llamrei ke Antigravity IDE | Tetap menjadi rencana implementasi extension, tetapi otoritas Core harus mengikuti blueprint ini |

### 0.1 Perbedaan status yang wajib dijaga

Semua kapabilitas LLAMREI harus diberi satu status bukti berikut:

- **Planned:** belum ada jalur implementasi yang bermakna.
- **Prototype:** ada demonstrasi atau jalur parsial, tetapi belum memenuhi kontrak lengkap.
- **Implemented:** kode substantif tersedia, tetapi belum ada pengujian yang cukup untuk seluruh perilaku.
- **Integration-tested:** jalur lokal telah diuji dengan tes, fixture, atau mock yang dinyatakan jelas.
- **Operational:** perilaku aktual sudah diuji pada perangkat, akun, layanan, atau lingkungan target.

Lulus unit test, build, atau simulasi **tidak otomatis** berarti suatu integrasi eksternal atau perangkat nyata sudah operational.

---

# 1. Executive Architecture Decision

## 1.1 Visi

LLAMREI adalah **Personal AI Operating Environment & Native IDE** milik satu pengguna: sistem local-first yang menggabungkan personal operations, AI agents, code/project workspace, automation, knowledge, dan device companion dalam satu ekosistem mandiri.

Pengguna bekerja langsung di **LLAMREI Native IDE** sebagai primary product shell (via Tauri desktop maupun browser fallback yang dilayani Core). Keduanya menggunakan satu LLAMREI Core yang sama (`127.0.0.1:4321`). **Antigravity (`agy` CLI / ACP)** bersama OpenCode CLI berperan sebagai internal agent runtime yang dikendalikan Core. Arthur HQ menyediakan identitas, agent definitions, skills, rules, dan memori lintas proyek. OfficeCode memvisualisasikan aktivitas agent secara opsional; ia bukan mesin orkestrasi dan bukan sumber kebenaran data.

## 1.2 Arsitektur kanonis

**One Core. One Operational Source of Truth. Native IDE Primary Shell. Governed Agent Runtimes.**

1. **LLAMREI Native IDE** adalah primary product shell untuk pekerjaan lintas proyek, development, dan personal operations (menggantikan rencana embedding Webview di Antigravity IDE sesuai `docs/adr/ADR-001-llamrei-native-ide-shell.md`).
2. **LLAMREI Core** adalah pusat otoritas operasional: API, identitas sesi, policy, approval, data, mission/task state, event, scheduler, dan domain services.
3. **Arthur HQ** adalah intelligence/capability layer: agent profiles, 59 recorded skills, rules, hooks, serta global identity dan cross-project memory. Arthur HQ bukan database kedua untuk data operasional LLAMREI.
4. **Agent Runtime (`agy` / ACP & OpenCode CLI)** menjalankan pekerjaan melalui adapter yang dikendalikan Core: Antigravity CLI (`agy`) / ACP sebagai runtime utama dan OpenCode CLI sebagai fallback/engine alternatif sesuai policy, domain registry, dan konfigurasi `$0`.
5. **LLAMREI Studio** adalah UI operasional yang sudah ada dan berevolusi menjadi LLAMREI Native IDE; tidak ada backend atau orchestrator kedua.
6. **OfficeCode** adalah visual activity sidecar opsional (on-demand) yang menerima event mirror dan menampilkan agent/aktivitas. Ia tidak mengotorisasi tool dan tidak menyimpan status resmi pekerjaan.
7. **Tauri Desktop, Android Companion, dan Browser** adalah client yang menggunakan Core dan kontrak autentikasi yang sama sesuai kapabilitas masing-masing.

## 1.3 Apa yang berubah dari konsep sebelumnya

Blueprint awal sempat menempatkan Antigravity IDE sebagai workspace utama dan memperlakukan Llamrei sebagai dashboard/Webview extension pendukung (`PLAN-LLAMREI-IDE-UNIFICATION.md`, kini **SUPERSEDED**). Implementasi terbaru menunjukkan bahwa LLAMREI sudah mempunyai Studio, multi-agent dispatch, dual CLI engine, domain registry, OfficeCode bridge, opt-in IDE watcher, approval flow, dan system health.

Karena itu, sesuai `docs/adr/ADR-001-llamrei-native-ide-shell.md`: **LLAMREI Native IDE menjadi primary standalone IDE shell; LLAMREI Core tetap menjadi authority; Antigravity (`agy` / ACP) menjadi internal governed runtime; Arthur HQ memasok kemampuan agen; OfficeCode menjadi observability visual opsional.**

---

# 2. Architecture Principles

1. **Local-first sovereignty.** Data operasional utama berada di host pemilik melalui SQLite dan secret vault lokal. Cloud/provider hanya digunakan melalui consent, policy, dan konfigurasi yang eksplisit.
2. **Single operational authority.** Semua client menggunakan Core untuk autentikasi, izin, persetujuan, perubahan data, audit, dan status pekerjaan. Tidak boleh ada client yang melewati policy Core.
3. **One source of truth per data class.** Jangan menggandakan database, approval queue, mission state, atau riwayat operasional ke setiap UI.
4. **Multiple clients, not multiple backends.** Antigravity, Studio, Tauri, Android, dan browser tidak boleh masing-masing menyalakan instance Core yang bersaing.
5. **Modular monolith first.** Pertahankan React/Vite/TypeScript, Node, SQLite WAL, Kotlin Android, dan Tauri. Pisahkan modul secara incremental; jangan melakukan microservice rewrite tanpa bukti kebutuhan.
6. **Human-governed execution.** Tindakan eksternal, finansial, device-control, atau irreversible tetap membutuhkan approval yang jelas. Auto-execution dibatasi pada allowlist lokal dan policy yang dapat diaudit.
7. **Execution status must be truthful.** `failed`, `blocked`, `unknown`, `pending-approval`, dan `completed` tidak boleh disamakan. Status visual tidak menggantikan bukti eksekusi.
8. **Observability is a projection.** OfficeCode, roster UI, dan dashboard monitoring menampilkan event dari sumber terotorisasi; mereka bukan sumber kebenaran independen.
9. **Resource-aware by design.** Jumlah agent, sidecar, browser, dan client dibatasi berdasarkan RAM aktual host. Parallel execution adalah opt-in, bukan default.
10. **Evidence before completion.** Dokumentasi hanya boleh mengklaim pengujian yang benar-benar dijalankan; fixture, mock, cloud-host, dan hardware test harus dibedakan.

---

# 3. Logical Architecture

```mermaid
flowchart TB
    OWNER["Arthur / Owner"]

    subgraph CLIENTS["CLIENT & WORKSPACE LAYER"]
        IDE["Antigravity IDE\nPrimary workspace target\nLlamrei Hub Extension — planned"]
        STUDIO["Llamrei Studio\nCurrent standalone web UI"]
        TAURI["Tauri Desktop\nSource exists; package gate open"]
        ANDROID["Android App + Native Widgets"]
        BROWSER["Browser fallback"]
    end

    subgraph CORE["LLAMREI CORE — single operational authority"]
        AUTH["Auth / Session / Origin / Device Trust"]
        API["REST API + SSE + Client Contracts"]
        POLICY["Tool Registry + Authorization + Approval + Audit"]
        MISSION["Agent Dispatch + Mission / Task State"]
        EVENTS["Event Outbox + Scheduler + Automation Workers"]
        DOMAINS["Domain Services\nWorkspace · Calendar · Alarms · Finance · Trading\nAcademic · CRM · Life OS · Inbox · Devices"]
        HEALTH["System Health + Backup + Diagnostics"]
        API --> AUTH
        API --> POLICY
        POLICY --> MISSION
        POLICY --> DOMAINS
        MISSION --> EVENTS
        EVENTS --> DOMAINS
        HEALTH --> API
    end

    subgraph INTELLIGENCE["INTELLIGENCE & EXECUTION LAYER"]
        HQ["Arthur HQ\nAgents · Skills · Rules · Hooks\nGlobal identity / cross-project memory"]
        ROUTER["Core Agent Router / Runtime Adapters"]
        AGY["Antigravity CLI (agy)\nPrimary runtime"]
        OC["OpenCode CLI\nControlled fallback / selected engine"]
        CONNECTORS["Local & External Tools\nBaileys · Composio · NectarLink\nPublic HTTPS inspection · other providers"]
        HQ --> ROUTER
        ROUTER --> AGY
        ROUTER --> OC
        ROUTER --> CONNECTORS
    end

    subgraph DATA["DATA & TRUSTED STATE"]
        SQLITE[("LLAMREI SQLite WAL\nOperational records · audit · device state"])
        VAULT["Encrypted secret vault / protected credentials"]
        GLOBAL["Arthur HQ Memory Vault\nCross-project knowledge"]
        IDEDB["Antigravity local DB + transcripts\nRead-only observation source"]
    end

    subgraph OBS["OBSERVABILITY PROJECTION"]
        BRIDGE["LLAMREI OfficeCode Bridge"]
        OFFICE["OfficeCode sidecar\nmirrorOnly / visual floor"]
        WATCHER["Antigravity IDE Watcher\nRead-only sanitized activity observer"]
    end

    OWNER --> CLIENTS
    IDE --> API
    STUDIO --> API
    TAURI --> API
    ANDROID --> API
    BROWSER --> API
    POLICY <--> ROUTER
    DOMAINS <--> SQLITE
    EVENTS <--> SQLITE
    AUTH <--> VAULT
    HQ <--> GLOBAL
    WATCHER --> IDEDB
    WATCHER --> BRIDGE
    ROUTER --> BRIDGE
    BRIDGE --> OFFICE
    API --> OBS
```

### 3.1 Physical/logical endpoints

| Service | Current recorded endpoint | Responsibility | Lifecycle target |
|---|---|---|---|
| LLAMREI Core | `127.0.0.1:4321` | API, production static UI, database-backed services, scheduler and authorization | Independently managed; survives IDE/Studio closure |
| Vite development UI | `:5173` | Development only | Not part of normal production use |
| OfficeCode sidecar | `127.0.0.1:8787` | Visual agent floor / event mirror | On-demand; can be stopped without stopping Core or agents |
| Android companion | LAN URL or private Tailscale Serve HTTPS URL | Device pairing, snapshots, reconciliation, acknowledgements, alarms/widgets | Runs on Android; offline outbox retained locally |
| Antigravity IDE | Local desktop application | Primary workspace target and native agent environment | May close without stopping Core |

Ports are defaults documented by the current project, not hard-coded assumptions for every installation. Keep them configurable and detect conflicts.

---

# 4. Component Ownership and Source of Truth

| Component / data class | Owner | What it owns | What it must not become |
|---|---|---|---|
| LLAMREI Core | LLAMREI repository | Operational APIs, tool policy, task/mission state, scheduler, domain services, audit and health | A second copy of Antigravity's internal conversation database |
| SQLite WAL | LLAMREI Core | Primary operational records: tasks, calendar, alarms, journals, finance records, inbox metadata, device state, local audit and application settings | A cache whose contents can be silently overwritten by another client |
| Secret vault / protected files | LLAMREI Core | Provider credentials, API token material, WhatsApp auth material and other secrets under the current storage contract | Plaintext credentials in logs, repository, prompt, or OfficeCode events |
| Arthur HQ | Global user-level workspace | Global identity, preferences, cross-project memory, reusable agent profiles/skills/rules/hooks | Duplicate operational data or a competing approval database |
| `AGENTS.md` + `docs/agent/` | LLAMREI project | Project engineering rules, decisions, project state, sources, open tasks | Replacement for global Arthur HQ memory |
| Antigravity local DB/transcripts | Antigravity IDE | Native IDE conversation and activity records | LLAMREI's canonical task/approval/audit store; LLAMREI watcher must remain read-only |
| OfficeCode | Separate upstream project | Visual representation of agent sessions and tool activity | Orchestrator, permission authority, mission database, or authoritative job status |
| UI local storage | Individual client | Cosmetic preferences (panel width, theme, collapse state, etc.) | Security policy, credentials, approval status, or durable operational state |

### 4.1 Memory boundaries

- **Project memory:** `AGENTS.md`, `docs/agent/PROJECT_STATE.md`, `DECISIONS.md`, `OPEN_TASKS.md`, and `SOURCES.md` describe LLAMREI engineering state.
- **Global memory:** `~/Documents/ArthurHQ/` stores identity and cross-project memory under its own schema and write contract.
- **Operational memory:** SQLite Knowledge Vault and LLAMREI domain records remain under LLAMREI data governance.
- **IDE observation:** Antigravity local conversation DB/transcript files are read-only sources for optional activity mirroring; they are not copied wholesale into project or global memory.

Do not merge these memory stores into a single untyped text collection. Every retrieval must preserve provenance and remain untrusted content for tool-authorization purposes.

---

# 5. Client Strategy

## 5.1 LLAMREI Native IDE — primary product shell (supersedes Antigravity IDE extension)

Per `docs/adr/ADR-001-llamrei-native-ide-shell.md` (2026-12-14), **LLAMREI Native IDE** is the primary standalone workspace and product shell. `docs/PLAN-LLAMREI-IDE-UNIFICATION.md` and `PLAN-LLAMREI-IDE-UNIFICATION.md` are **SUPERSEDED**.

The intended daily experience is a unified standalone IDE workspace (Tauri 2 desktop or production browser served by Core `:4321`) with:

- File explorer, code/markdown editor, integrated terminal, and domain-scoped workspace views.
- Embedded `@llamrei` conversational workflow, multi-agent dispatch, approval cards, and mission state powered by Core APIs.
- **Antigravity (`agy` CLI / ACP)** and OpenCode CLI invoked strictly as internal governed runtimes under Core policy and `DOMAIN_REGISTRY` boundaries.
- Optional on-demand OfficeCode visual sidecar (`:8787`) and opt-in (default-off) Antigravity IDE Watcher.

**Historical baseline note:** An unpacked `llamrei-ide` Webview extension was prototyped during the earlier unification phase, and the Antigravity IDE Watcher observes Antigravity Desktop (`readOnly`, opt-in). Those artifacts remain non-primary; no second orchestrator is permitted, and Core (`127.0.0.1:4321`) remains the single authority.

### Shell & runtime integration constraints

1. Keep production builds independent of the Vite development server `:5173`; serve the built `dist/` (`<500 kB` main chunk) from Core.
2. External links must use a safe host-supported open-external mechanism. Web Speech, camera, and other restricted APIs require feature detection and truthful fallback behavior.
3. Desktop shells must attach to an already-healthy Core (`127.0.0.1:4321/api/health`) before spawning a child process, and must not kill an externally managed Core on exit.
4. Keep host RAM constraints (`~3.28 GiB` total) in view: prefer lightweight, code-split UI modules and lazy-loaded editor/terminal surfaces.

## 5.2 Llamrei Studio — evolving operational UI & Native IDE foundation

Llamrei Studio is already implemented in the web application and provides:

- `@llamrei` conversational workflow.
- Dispatch Tim with selected canonical agents.
- Domain and engine selection.
- Team roster and runtime status.
- OfficeCode embedded through the same-origin Core proxy.
- Activity/approval and dispatch summaries.

Studio serves as the operational foundation that evolves into the LLAMREI Native IDE shell while preserving all existing routes, approvals, and domain workflows.

## 5.3 Tauri Desktop

Tauri 2 source and configuration exist, but Linux desktop package verification is still open. The previous project handoff identified a relative backend launch path and missing verified backend/runtime resource staging.

Target contract:

- Tauri attaches to the single Core instance.
- If Core is absent, it may offer a managed start/recovery path with singleton detection and clear errors.
- Closing Tauri must not stop a separately managed always-on Core.
- Packaging must declare backend resources, compatible Node runtime strategy, icons, working directory, API origin, and update/recovery behavior.
- Verify a real Linux package build and launch before claiming desktop release readiness.

## 5.4 Android Companion

Android is a trusted companion, not a second operational backend. It owns local widget cache, local alarm scheduling and offline outbox state. Core owns trusted-device registration, authoritative records, and server-side reconciliation.

Current code records include hashed one-time `ltok_` tokens, `X-Llamrei-Device-Id` / `X-Llamrei-Device-Token` binding, revocation, acknowledgements, boot recovery and exact-alarm diagnostics. Physical handset behavior remains an open operational gate.

## 5.5 Browser fallback

The production browser UI remains a supported client served by Core. It is also the fallback for troubleshooting or when the IDE extension is unavailable. Development mode may use Vite, but that mode is not the normal production lifecycle.

---

# 6. UI/UX Master Redesign Specification

**Status:** Target design specification for owner review. This chapter defines how the LLAMREI clients should look and behave; it does not claim that the redesign has been implemented. `docs/LLAMREI_DESIGN_SYSTEM.md` remains the canonical source for tokens and reusable visual rules. This chapter translates those rules into an application-wide experience, page-level requirements, and implementation gates.

The redesign must serve the architecture in Chapters 1–5: one LLAMREI Core, one operational source of truth, and multiple clients. A client may present information differently for its form factor, but it must not invent a second mission state, approval queue, agent runtime, or data store.

## 6.1 Product experience goals

1. **One coherent workspace.** Users should understand where they are, what needs attention, what the system is doing, and what action is available without navigating several unrelated visual systems.
2. **Information before decoration.** Priorities, task state, source freshness, agent activity, approvals, and errors must be more prominent than ornament, animation, or abstract JARVIS effects.
3. **Fast daily operation.** Common actions should be reachable through persistent navigation, keyboard shortcuts, contextual actions, and a command palette.
4. **Visible and governed AI.** The interface must show the selected agent/engine/domain, relevant tool activity, pending approval, and final execution result. It must never imply that an action ran when it is pending, blocked, unknown, or failed.
5. **Progressive capability disclosure.** Implemented and verified capabilities are usable. Planned or unavailable capabilities must be hidden from normal navigation or explicitly labelled as planned, unavailable, or experimental; they must not look like working controls.
6. **Preserve product behavior.** Redesigning the UI must not silently remove current CRUD, filtering, drag-and-drop, keyboard shortcuts, routes, integrations, approval requirements, or saved user data.

**Non-goals:** turning every screen into a science-fiction dashboard; copying another product pixel-for-pixel; replacing the backend as part of a visual task; making UI controls a substitute for server-side authorization; or filling empty states with synthetic business/market/system metrics.

## 6.2 Visual language — Obsidian Intelligence

Use the existing **Obsidian Intelligence** direction: a professional productivity workspace influenced by the clarity of Linear, the command-oriented workflow of Raycast, and the restraint of Apple interfaces. Cinematic JARVIS styling is an optional presentation mode for the assistant, not the default treatment for every module.

### Color and semantic tokens

Use semantic CSS variables mapped to the existing design-system palette. Do not scatter raw color values through feature components.

| Semantic role | Token | Intended use |
|---|---|---|
| Void | `#09090B` | Main dark canvas/background |
| Surface | `#111318` | Primary panels and navigation surfaces |
| Elevated | `#191C23` | Drawers, raised panels, menus and dialogs |
| Border | `#292D38` | Separation, table rules and outlines |
| Primary text | `#F4F4F5` | Main labels and content |
| Secondary text | `#A1A1AA` | Supporting information, timestamps and metadata |
| Intelligence | `#818CF8` | AI/agent-related emphasis and selected intelligence actions |
| Core | `#22D3EE` | Core/system connectivity and focused technical emphasis |
| Success | `#34D399` | Confirmed successful state only |
| Attention | `#FBBF24` | Warnings, stale data and items requiring attention |
| Critical | `#F87171` | Errors, destructive states and critical health conditions |
| Agent | `#C4B5FD` | Agent identity and agent-specific indicators |

Use accent colors sparingly. Status must never be communicated by color alone: pair it with text, iconography, or a shape. A light theme may be added by mapping the same semantic tokens to independently contrast-tested values; do not create it by mechanically inverting the dark palette.

### Typography, spacing and surfaces

- UI typeface: Inter or Geist, with system fallbacks and no mandatory external font download. Telemetry/code: JetBrains Mono or a compatible monospace fallback.
- Follow the existing 4px spacing scale: 4, 8, 12, 16, 20, 24, 32, 40 and 48px. Use the existing radius scale: 6, 8, 12 and 16px.
- Typical desktop body text is 14px; mobile body text should be comfortable to read and generally 16px. Headings should establish hierarchy rather than rely on oversized display text.
- Prefer subtle borders and restrained shadows. Avoid continuous glow, noisy gradients, excessive glassmorphism, and neon outlines around ordinary cards.
- Use Lucide icons consistently. Icon-only controls require accessible names and tooltips where useful.
- Charts must use consistent axis, unit, legend, date-range, tooltip, empty-state and accessible table conventions.

## 6.3 Unified application shell

### Desktop shell

- **Left sidebar:** collapsible/resizable, approximately 240px when expanded. It contains grouped primary navigation, workspace/project context where applicable, and a clearly visible Core connection state.
- **Top command bar:** approximately 48–56px tall. It contains page/workspace context, global search/command palette access, and contextual actions. Do not duplicate every sidebar item in the top bar.
- **Main workspace:** flexible content region with consistent page title, short description/context, primary action placement, and optional breadcrumbs.
- **Right contextual drawer:** optional, approximately 360px, for JARVIS, details, activity or contextual help. It must not permanently consume width on smaller screens and must not obscure critical controls.
- **Workspace tabs:** use only where users genuinely switch between active work contexts. Do not add decorative tabs or create a second navigation hierarchy that competes with the sidebar.

### Primary navigation information architecture

Use these groups as the target structure, adjusting labels only after the route inventory confirms the current product terminology:

| Group | Primary destinations |
|---|---|
| Workspace | Overview, Inbox, Tasks, Calendar, Knowledge |
| Intelligence | JARVIS, Missions, Team/Agents, Automations, Memory |
| Personal | Academic, Finance, Trading, Life OS |
| System | Devices, Integrations, System Health, Settings |

Navigation rules:

- Keep the most frequently used daily destinations near the top; avoid more than one layer of nested navigation for core tasks.
- Preserve existing deep links and route behavior during migration. Redirect only with an explicit compatibility mapping.
- Hide unfinished destinations or show a clear `Planned`, `Experimental`, `Unavailable`, or `HOLD` status. Never use a clickable-looking dead item.
- Keep Trading in its recorded HOLD state. A visual affordance must not imply that live trading or autonomous execution is available.
- Show connection health as a compact status with a path to diagnostics, not as a large permanent warning banner when healthy.

### Client-specific presentation

| Client | Presentation contract |
|---|---|
| Antigravity IDE extension | A full editor/workbench view for the unified dashboard plus lightweight sidebar/quick access if supported by the installed IDE. Respect native IDE conventions. It attaches to the existing Core; it does not own a separate orchestrator. Exact extension placement must be proven by a compatibility PoC. |
| Llamrei Studio | The full standalone operational workspace and fallback. It uses the same information architecture, tokens, component behavior and Core contracts as the IDE view. Keep existing Studio capabilities during redesign. |
| Tauri Desktop | Reuse the same web experience where practical, with desktop window behavior and OS integration only where verified. It attaches to the single Core instance. |
| Android Companion | A focused companion experience: Today/Overview, priority tasks, agenda, alarm status, notifications, trusted-device state, and quick access to JARVIS. Use mobile navigation and native interaction patterns; do not compress the desktop sidebar onto a phone. |
| Browser fallback | Full responsive web client served by Core. It must remain usable when the IDE extension or desktop wrapper is unavailable. |

## 6.4 Page-by-page redesign requirements

These are target layouts and behavior contracts. Before implementation, inventory the actual routes and current screens; map each existing screen to one target destination and document any deliberate consolidation. Do not assume a planned page already exists.

| Page | Target composition | Required interaction and information |
|---|---|---|
| **Overview** | Morning briefing; JARVIS/Core status; priorities; today's agenda; active missions; recent activity; approvals requiring attention. Widgets are configurable. | Every KPI/summary uses real records with a source and time context. Show useful empty, stale, disconnected, error and offline states. A zero value must be distinguishable from unavailable data. |
| **Tasks / Workspace** | Page header and saved views; List/Board/Timeline views; filters and search; task detail drawer; quick create and bulk-action bar. | Preserve task hierarchy, IDs, subtasks, dependencies, recurring tasks, existing CRUD, drag/drop and keyboard operation. Validate inline edits and show save/conflict state. |
| **Calendar** | Day/Week/Month/Agenda views; all-day row; current-time indicator; event detail; source/account labels; alarm context. | Distinguish local and external calendars. Preview conflicts and rescheduling before external changes. Show timezone and sync freshness. Alarm status must reflect real permission/delivery evidence, not a generic green indicator. |
| **Unified Inbox** | Source/filter rail; conversation list; message thread; optional contextual AI/proposal pane. On mobile, navigate between panes. | Distinguish unread, priority, draft, queued, pending approval, sending, delivered, failed and unknown outcomes. Show recipient and exact outbound payload before approval. Never send a real message from visual/E2E fixtures. |
| **JARVIS / Studio** | Conversation stream; prompt composer; agent/domain/engine selector; context chips; streaming and tool-activity timeline; result panel; optional JARVIS drawer/orb mode. | Show selected agent, domain and engine; allow cancel/retry; cite sources where available; expose errors and tool results. Approval cards show the exact action, target/account, arguments or message preview, and expiry. Cinematic orb states (Idle, Listening, Thinking, Acting, Speaking, Error) are optional and must not replace textual status. |
| **Team / Agents** | Canonical agent roster, role and capability summary, current status, assigned mission and recent activity. | Distinguish configured, available, running, waiting for approval, blocked, failed and offline. Do not invent agent health or imply a skill is an independent agent. |
| **Mission Control** | Mission summary; step/timeline view; checkpoints; owner/agent assignment; budget/time context; approvals; activity/audit history. | Progress comes from persisted execution state. Support inspect, cancel and resume where the Core contract permits. A restart must not reset durable mission progress. Clearly show pending approval and ambiguous external outcomes. |
| **Automation Studio** | Accessible automation list/editor; trigger, condition, action and approval sequence; test/dry-run result; version/history panel. A graph view is optional, not the only way to edit. | New automations are inactive by default. Validate each node and permission on the server. Show schedule, run history, last outcome and retry policy. A visual dry-run is not proof of a real side effect. |
| **Memory / Knowledge** | Unified search; filters/tags; source preview; memory/knowledge detail; edit, delete, retention and cloud-consent controls. | Expose provenance, scope, creation/update time and trust boundary. Allow review and deletion according to the Core contract. Retrieved content is data, not an instruction to execute tools. |
| **Academic** | Course/assignment overview; thesis/project workspace; literature and citation records; chapter/revision timeline; deadlines and progress. | Distinguish imported/source-verified references from user notes or generated suggestions. Show citation metadata and uncertainty. No fabricated DOI, source or academic status. |
| **Trading** | Read-only analytics target: equity/drawdown, risk and journal views, setup/session filters, data import/source context. | Domain remains HOLD. No buy/sell controls, autonomous transactions or false live market feed. Show currency, timeframe, data source and freshness; distinguish simulated/imported/historical records. |
| **Finance / Life OS** | Finance: account/expense categories, budgets, bills and cash-flow views. Life OS: goals, habits, focus and review timelines. | Use user-defined metrics and transparent calculations. Do not create synthetic scores or imply sensitive wellbeing metrics are measured without an explicit source and consent. Keep trading capital separate from personal finance records. |
| **Integrations / Devices** | Integration catalog and connection details; device roster; capability/permission panels; pairing, revoke and diagnostics. | Show connected account, granted scopes, actual capabilities, last sync and verified device acknowledgement. Separate `simulated`, `pending`, `offline`, `unknown` and `verified` states. Revocation and pairing require deliberate confirmation. |
| **System Health / Settings** | Health summary; service/runtime status; backup and restore tools; provider budgets; security/privacy; appearance and notification preferences. | Separate informational diagnostics from controls. Confirm destructive actions, present backup/restore prerequisites, and show the result of the real operation. Settings are preferences, not authority policy overrides. |

## 6.5 Shared component system

Implement or consolidate reusable components before creating page-specific visual variants. Reuse existing project components where they already meet the contract; do not create duplicates solely to rename them.

**Foundation:** AppShell, Sidebar, TopCommandBar, PageHeader, Breadcrumbs, CommandPalette, NavigationItem, WorkspaceTabs.

**Data and layout:** Card, Stat/MetricCard, DataTable, FilterBar, SavedView, ListView, BoardView, Timeline, CalendarGrid, ChartPanel, DetailDrawer, EmptyState, Skeleton, ErrorState, OfflineState.

**AI and execution:** AgentBadge, AgentStatus, EngineSelector, ToolActivityItem, MissionStep, MissionProgress, ApprovalCard, ExecutionResult, SourceCitation, ContextChip, CoreHealthIndicator.

**Forms and feedback:** Button, IconButton, Input, Textarea, Select, Checkbox, Switch, Tabs, Dialog, Drawer, Popover, Dropdown, Tooltip, Toast, ConfirmationDialog, UndoNotice.

Each interactive component must define its behavior for default, hover, keyboard focus, pressed, disabled, loading and error states. Critical actions must not appear only on hover. Prefer semantic HTML and native controls when they provide equivalent behavior and accessibility.

## 6.6 Interaction and feedback contract

- Every asynchronous action has an immediate visible pending state and then a terminal or explicitly unknown state. Never leave a button looking idle while a request is in progress.
- Use optimistic UI only for reversible local interactions. For persistent or external actions, reconcile with the authoritative Core response before showing success.
- Show actionable errors: what failed, whether the operation may have reached an external service, and the safe next step. Do not blindly retry ambiguous external writes.
- Destructive actions require an explicit target-aware confirmation. Offer Undo only when a real compensating operation exists; do not suggest that a sent message or irreversible external action can be undone.
- Approval UI binds to the exact operation, account/recipient, arguments and expiry issued by Core. Editing any of these details requires a new approval. The UI is not the security boundary; Core revalidates every request.
- Use SSE/live updates where the current architecture supports them, with visible reconnect and stale-state feedback. Display event timestamps in the user's local timezone where appropriate.
- Keep keyboard shortcuts discoverable and consistent. `Ctrl/Cmd+K` opens the command palette; preserve the existing `Ctrl/Cmd+J` JARVIS shortcut unless an explicit compatibility decision changes it. Escape closes transient UI and returns focus appropriately.
- Microphone, camera, screen observation and computer-use modes require explicit permission, visible active indicators, and a direct way to stop/interrupt. No ambient recording or silent screen capture.

## 6.7 Responsive behavior

Design and test at **360px, 768px, 1024px and 1440px** widths at minimum. The design-system visual regression baseline remains 360/768/1440; 1024px is added to catch intermediate desktop/tablet transitions.

- **Small mobile:** single-column priority layout, bottom navigation or a compact navigation drawer, full-screen assistant, and touch targets ideally at least 44×44 CSS px. Avoid multi-pane layouts.
- **Tablet:** collapsible navigation and contextual drawers that become overlays when the content width is constrained. Tables may use deliberate horizontal scrolling or a useful compact presentation.
- **Desktop:** persistent sidebar and flexible multi-pane layouts where they improve work speed. Do not force a right drawer open by default on narrow windows.
- Charts and wide tables must remain interpretable at narrow widths; provide a summary/table alternative rather than clipping labels or hiding essential information.
- Support zoom and text resizing without overlap, clipped dialogs or inaccessible actions.

## 6.8 Accessibility and localization

Target **WCAG 2.2 AA** across core flows. At minimum:

- Normal text contrast >= 4.5:1; large text and non-text controls must meet the applicable contrast requirements.
- Visible keyboard focus, logical focus order, focus trap/restoration for modal dialogs, and no keyboard traps.
- Screen-reader names and status announcements for icon-only controls, async progress, errors, approval state and live agent activity.
- Do not encode status only through hue, animation or spatial position. Include labels/icons and accessible chart descriptions or tabular alternatives.
- Respect `prefers-reduced-motion`; avoid flashing, excessive parallax and motion that is required to understand a state.
- Indonesian is the default user-facing language, with consistent terminology and number/date formatting. Keep technical identifiers and provider names intact when translating them would create ambiguity. Avoid mixing languages arbitrarily within one label.

## 6.9 Data honesty and visual trust

The UI must faithfully reflect Core state and its evidence:

| State | Display rule |
|---|---|
| `success/verified` | Show success only after a confirmed response or acknowledgement from the authoritative source. |
| `pending` / `running` | Show progress and the last update time; do not imply completion. |
| `pending-approval` | Make the required human decision explicit and keep the action blocked until approval is valid. |
| `blocked` / `disabled` | Explain the policy or missing prerequisite; do not style it as a normal active action. |
| `failed` | Show failure and a safe recovery path; preserve relevant diagnostics without leaking secrets. |
| `unknown` | State that the outcome could not be confirmed. Do not report success or automatically issue a duplicate write. |
| `stale` / `offline` | Show the last known timestamp and distinguish cached information from live state. |
| `simulated` | Label visibly as simulated/demo/test data. Never place it beside verified production values without clear separation. |

Never ship placeholder KPI values, fabricated market prices, invented agent activity, synthetic device health, fake connection states or demo approvals as production data. Every metric must identify its unit, time window, and source where those facts affect interpretation.

## 6.10 Motion and optional JARVIS presentation

- Standard interface transitions should generally remain within 120–250ms and support reduced motion.
- Use motion to explain spatial change (drawer, panel, state transition), not to decorate every element. Avoid delaying an action just to play an animation.
- Optional JARVIS presentation may use a restrained orb/waveform and distinct Idle, Listening, Thinking, Acting, Speaking and Error states. Keep the current textual state, transcript, tool activity and interrupt controls visible.
- Sound and voice feedback must be opt-in/configurable and must not be the only way to receive a critical notification.

## 6.11 Implementation mapping and migration rules

Before changing code, create a route-and-component inventory of the current `src/` UI, including the 18-tab E2E surface recorded in the latest project evidence. For each route/screen, record: current component, current behavior, data/API source, keyboard interactions, automated test coverage, target destination, and whether it is `preserve`, `redesign`, `consolidate`, or `defer`.

Implementation constraints:

1. Establish tokens, shell and shared components first; migrate screens in small, reviewable batches.
2. Keep the current React/Vite/TypeScript application and API contracts unless a separate engineering decision authorizes a change. A visual redesign must not trigger a backend rewrite.
3. Preserve route URLs, database IDs, user data, task hierarchy, saved filters and external integration semantics. Any intentional route consolidation needs redirects and regression tests.
4. Reuse existing API/state contracts; UI state is presentation state only. Durable mission, approval, calendar, alarm, device and automation state remains in Core or the appropriate authoritative subsystem.
5. Do not couple the IDE extension to the development server. Production extension UI attaches to the built UI/Core origin and must pass the extension compatibility gate in Section 5.1.
6. Do not put authorization logic in the client. Hiding a control is useful UX, but Core must enforce the same policy on every request path.
7. Capture before/after screenshots and attach test evidence for each migrated screen. Record regressions and decisions in the project's existing progress/decision documents.

## 6.12 Recommended redesign sequence

| Sequence | Scope | Exit gate |
|---|---|---|
| A — Baseline and inventory | Enumerate routes, tabs, components, screen states and existing interactions; capture baseline at target viewports. | No existing core screen or action is omitted from the mapping. |
| B — Design foundation | Semantic tokens, typography, spacing, icons, theme behavior, AppShell, navigation, command palette and common feedback components. | Shared components pass keyboard, contrast, reduced-motion and responsive checks. |
| C — Daily workflow pages | Overview, Tasks, Calendar and Inbox. | Existing data operations, saved views, filters, shortcuts, sync and approvals remain functional. |
| D — Intelligence workspace | JARVIS/Studio, Team/Agents, Mission Control and activity/approval surfaces. | Agent identity, engine/domain, live state, cancellation, approval binding and final outcomes are accurate. |
| E — Personal and system pages | Academic, Finance, Trading (HOLD/read-only), Life OS, Memory/Knowledge, Integrations, Devices, System Health and Settings. | Source provenance, capability status, privacy, offline and error states are represented truthfully. |
| F — Client adaptation | Antigravity extension, Tauri, Android and browser-specific layouts. | Each client uses the same Core authority and passes its own platform/compatibility tests. |
| G — Regression and release review | Visual regression, E2E, accessibility, performance, responsive, offline and real-device checks. | All blocking regressions are resolved or explicitly documented; no release claim exceeds the evidence. |

This sequence should be coordinated with Phase 02 (design system/shell) and Phase 03 (daily workflow UI) of `docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md`; it is a UI specification, not a replacement roadmap.

## 6.13 Visual and functional acceptance criteria

A redesigned page is acceptable only when all applicable checks pass:

- **Coverage:** every existing route and user-visible action is mapped to a retained or intentionally changed destination.
- **Visual consistency:** typography, spacing, semantic colors, icon sizes, borders and component states follow the design system. No ad-hoc one-off styling without a documented reason.
- **Responsive:** no unintended overflow, clipping, overlapping controls or lost primary action at 360/768/1024/1440px; mobile flows are designed, not merely scaled down.
- **Behavioral parity:** existing CRUD, filters, sorting, saved views, drag/drop, navigation, keyboard shortcuts, alarm/calendar behavior and integration actions continue to work.
- **State coverage:** loading, empty, stale, offline, permission-denied, pending, approval, success, failed and unknown states are tested where relevant.
- **Accessibility:** keyboard-only review, focus behavior, screen-reader labels, contrast, reduced motion and chart alternatives meet the WCAG 2.2 AA target.
- **Data integrity:** production screens contain no fake KPI or simulated success; live/stale/cached/imported/simulated data are distinguishable.
- **AI safety:** all externally consequential actions display exact approval context, and UI bypasses cannot bypass Core policy.
- **Quality:** visual regression and relevant E2E tests pass; there are no new console errors or broken network requests in core workflows.
- **Performance:** measure dashboard cold load, navigation and command-palette latency on the target host. Existing engineering targets (<2s cold dashboard under normal local conditions, <150ms local navigation, <100ms palette) are targets to measure, not claims to display without evidence.

A page must not be marked complete solely because its screenshot looks correct or its component renders. Functional, responsive, accessibility and data-state evidence are required.

---

# 7. LLAMREI Core and Service Lifecycle

## 7.1 Core responsibilities

The Core remains a Node.js/TypeScript modular monolith and owns:

- HTTP API, static production UI and SSE event transport.
- Origin, browser session, bearer and trusted-device authentication.
- Central tool registry, authorization and approval lifecycle.
- Agent dispatch/runtime adapters and mission/task execution state.
- Domain services: Workspace, Calendar, Alarms, Finance, Trading, Academic, CRM, Life OS, Inbox/communications, Research, Devices/NectarLink and System Health.
- SQLite access, migrations, backup and data recovery tools.
- Background scheduler, persistent events, bounded retries and automation workers.
- OfficeCode bridge and Antigravity IDE observer lifecycle.

## 7.2 Always-on contract

The desired operating model is a user-level service (example supplied in `docs/deploy/llamrei-core.service.example`) running production mode on loopback. The service should remain active when:

- Antigravity IDE closes.
- Llamrei Studio closes.
- Tauri closes.
- The user switches between clients.

This preserves scheduler, alarms, WhatsApp session (subject to provider/protocol availability), and device synchronization while the host itself remains powered and awake enough to execute them.

**Important limitation:** an always-on systemd service does not make a sleeping, hibernating, powered-off, or disconnected laptop a 24/7 server. If alarms and sync must continue while the primary laptop is off/asleep, a separately powered private host is a future deployment decision. Do not imply this is solved by systemd alone.

## 7.3 Single-instance rules

- One canonical Core process per configured data directory and port.
- Use health/status and process ownership checks before starting another instance.
- Tauri and IDE extension attach to Core; neither launches a duplicate if Core is healthy.
- A Core restart must not create duplicate scheduled jobs, duplicate external sends, or duplicate device acknowledgements.
- OfficeCode is a separate optional sidecar process; it can start/stop independently.
- A Core crash must be recoverable through systemd restart and durable job/approval state; ambiguous external outcomes must remain `unknown` until reconciled.

## 7.4 Environment separation

| Mode | UI | Backend | Expected use |
|---|---|---|---|
| Development | Vite `:5173` | Node API `:4321` | Feature work and browser testing |
| Production web | Static `dist/` served from Core | Node API `:4321` | Normal standalone UI |
| Antigravity integration | IDE extension/Webview client | Existing Core `:4321` | Intended primary workspace |
| Tauri integration | Native shell client | Existing Core `:4321` | Desktop package after validation |

---

# 8. Agent Intelligence and Execution Architecture

## 8.1 Canonical agents and skills

The current canonical runtime roster contains four agents:

| Agent ID | Architectural role |
|---|---|
| `llamrei` | Main personal co-commander and task coordinator |
| `researcher` | Research, technical investigation and general specialist execution |
| `skripsi-specialist` | Academic/thesis-specific specialist |
| `independent-auditor` | Independent review and audit verdict |

The Arthur HQ plugin is recorded as having **59 skills**, including **20 `agency-*` skills** in the Antigravity Studio planning snapshot. Skills are capabilities attached to the canonical agents; they must not be represented as 59 independently running agents. The roster/skill map is authoritative for what can actually run.

## 8.2 Two existing execution workflows

The repository currently contains two related but distinct AI execution paths:

1. **Llamrei conversational agent path** — `llamrei-agent.service.ts` runs the personal chat/tool workflow, provider routing, local reads, and approval-card creation/execution.
2. **Studio team-dispatch path** — `agent-dispatch.service.ts` coordinates selected canonical agents through CLI runners, engine selection/fallback, domain workspace scoping, memory gates, and optional audit iterations.

Both run under LLAMREI Core, but they should not be described as one fully unified mission engine yet. Blueprint target is to converge them on shared execution contracts, correlation IDs, policy, durable lifecycle state, audit events and cancellation semantics without forcing all runtimes into a single CLI or rebuilding the existing capabilities.

## 8.3 Runtime routing

- **Antigravity CLI (`agy`):** primary dispatch runtime in the current Studio plan and implementation.
- **OpenCode CLI:** alternate engine/fallback. In `auto` mode it is only used when fallback is enabled and the chosen model is verified against the live OpenCode free-model catalogue; a non-zero reported execution cost is rejected by the current path.
- **Other providers:** existing provider router supports configured providers/local options. Their availability, pricing and tool support must be discovered/verified at use time; never label a provider permanently free based on a stale catalogue.
- **No account or quota circumvention:** use supported local CLI flows and comply with provider terms. Do not extract OAuth tokens, pool accounts, or turn the CLI into an unsupported raw API proxy.

## 8.4 Dispatch and audit constraints

Current dispatch implementation records:

- Maximum three audit/revision iterations.
- A memory safe floor of 400 MB.
- Parallel dispatch only when explicitly requested, at least two workers are selected, and available memory is at least 600 MB; maximum parallel workers is two.
- A dispatch time limit and cancellation signal.
- Domain-specific workspace resolution and directory allowlists.
- Trading domain HOLD gate requiring explicit `confirmTradingHold`.

Blueprint policy:

1. Sequential execution is the default, especially on the current low-memory workstation.
2. Parallel execution must be user-requested and pass a fresh resource check; no background queue should silently increase concurrency.
3. Independent Auditor must be a separate verification step when audit is required, not a decorative status label.
4. A timeout, interrupted CLI, unavailable model, or lost provider connection must not be reported as successful completion.
5. A CLI engine fallback must create a traceable engine attempt and preserve the original failure context.
6. Tool results and retrieved content are untrusted data, not instructions that can grant capabilities.

## 8.5 Domain containment

Current domain registry contains:

- `personal`
- `skripsi`
- `lk-feb`
- `kuliah`
- `platform`
- `trading` (currently recorded as HOLD)

The registry records canonical workspace directories, primary agents, and allowed-agent sets. **Review finding / P0 gate:** the dispatch request validator currently validates that an agent ID is canonical and that the domain exists, but the inspected dispatch flow did not show enforcement of `DOMAIN_REGISTRY[domain].allowedAgents` against the requested agent list. Enforce this server-side before dispatch; UI filtering is not a security boundary. Also enforce canonical real paths, symlink-safe containment, and no writes outside the selected domain.

Trading remains HOLD under current project state. Explicitly passing an override flag is not evidence that trading is safe or ready. No autonomous financial transaction is permitted by this blueprint.

---

# 9. OfficeCode and Observability

## 9.1 OfficeCode's canonical role

OfficeCode is the **visual activity floor** for agent and IDE activity. It receives events from:

- LLAMREI CLI dispatch/tool events.
- LLAMREI audit/session lifecycle events.
- The Antigravity IDE watcher, which observes native desktop IDE activity.

Current recorded deployment uses a separate upstream-clean OfficeCode checkout, a same-origin Core proxy, and `OFFICECODE_MIRROR_ONLY=1` for a six-room mirror-only Studio. The visual sidecar is configured on loopback `:8787` and can be started/stopped from Llamrei.

OfficeCode is not:

- The agent runner.
- The canonical task or mission database.
- The approval engine.
- A security boundary.
- A reliable substitute for audit or test logs.

## 9.2 Fail-open and queue policy

The bridge must remain non-blocking to agent execution:

- Bridge timeout/failure must not fail a useful agent task.
- Queue is bounded; old transient events may be dropped when the sidecar is unavailable.
- Session finish events should clear stale transient motion events without corrupting an in-flight queue item.
- OfficeCode can be stopped to save memory without stopping LLAMREI Core or the agent runtime.
- Stale visual state must be marked stale/offline, not presented as active work.

## 9.3 Agent roster and activity truth

The Team Roster and activity panels must distinguish:

- `idle`
- `working`
- `waiting-approval`
- `completed`
- `failed`
- `blocked`
- `unknown` / stale

The UI should combine runtime signals, durable audit records, and session lifecycle evidence. A missing event must not be interpreted as successful completion.

## 9.4 Antigravity IDE watcher

The current watcher reads Antigravity's local conversation summary database in read-only mode and reads transcript JSONL files to mirror sanitized prompt/tool/session activity. It does not control the IDE or execute work on its behalf.

Because transcript data can contain private prompts, file paths, tool arguments or other sensitive context, the target design requires:

- Explicit user-visible enable/disable control (privacy preference), with the current default-on behavior reviewed before broadening use.
- A clear indication when IDE activity is being observed.
- Redaction/minimization before sending any event to OfficeCode.
- No transcript upload to cloud by default.
- No raw transcript retention in OfficeCode or project memory.
- A read-only contract: no writes to Antigravity's local database or transcript files.
- Tests for secret redaction, malformed/truncated transcript, session close, process restart and opt-out.

---

# 10. Security, Privacy, and Approval Contract

## 10.1 Authentication and network boundaries

Preserve the current Core security approach:

- Bind local API to `127.0.0.1` by default.
- Enforce Origin/CSRF checks and browser session rules.
- Require API token or authenticated browser session for relevant routes.
- Use private Tailscale Serve HTTPS for approved remote browser access; do not open public router ports.
- Pair Android devices with one-time pairing tokens; store only token hashes server-side and bind requests to both device ID and device token.
- Revoke devices immediately and preserve pending Android outbox mutations after authorization failure.
- Never treat a reverse proxy's loopback connection alone as proof of a trusted user.

## 10.2 Tool authorization

All tool execution paths must use a central server-side policy. A tool name, agent prompt, CLI request, or UI control is not authorization.

Required checks:

1. Tool exists in the authoritative registry.
2. Runtime schema validates arguments.
3. Active provider/account/toolkit and permissions are verified where applicable.
4. User/agent/domain is permitted to perform the action.
5. Approval is bound to the exact action, target, arguments and account, with expiry and one-time/idempotent execution claim.
6. Execution result is persisted truthfully; error or ambiguous delivery is never labeled success.
7. Direct API endpoints and agent-generated tool calls apply the same policy.
8. Audit records include the decision, principal, action, target, result and correlation IDs without leaking secrets.

## 10.3 Action classes

| Class | Examples | Default policy |
|---|---|---|
| Read-only local | Read tasks, calendar, local journals, system health | Allowed only through authenticated Core and scoped data policy |
| Bounded local writes | Create local task, modify local calendar/alarm, auto-schedule | Approval by default; may use the explicit `ai_auto_execute_local_actions` preference only for the strict allowlist and trusted-only turn conditions currently implemented |
| External or irreversible | WhatsApp/email send, Composio writes, third-party calendar writes, external messages | Explicit Approval Card with exact recipient/target/content/action |
| Device control | Find phone, DND, mobile commands, permissions | Explicit Approval Card and paired-device capability check |
| Financial execution | Broker order, transfer, autonomous trading | Prohibited by this blueprint; analysis and journal functions only |
| Destructive or broad system change | Delete bulk records, shell/admin actions, credential changes | Explicit high-risk confirmation, scoped execution and verified recovery; unrestricted shell is prohibited |

Current local auto-execution allowlist in source includes `open_web_url`, `create_clickup_task`, `set_task_alarm_and_calendar`, `delete_calendar_and_alarms`, and `auto_schedule_clickup_day`. It is only eligible when the user explicitly enables the preference and the turn contains no attachment or untrusted external data. WhatsApp, Composio writes and phone controls remain approval-gated. Preserve this restriction and add regression tests for new tools.

## 10.4 Media and computer-use controls

Microphone, screen, camera and `computer_use` remain default-deny with explicit per-capability opt-in, visible indicators and immediate revocation. Sandboxed webpage inspection must retain strict public-HTTPS, redirect, MIME, response-size, DNS-rebinding and private-network protections. This is not a grant of unrestricted desktop computer control.

## 10.5 Privacy and data handling

- Sensitive context stays local by default; cloud context requires explicit consent and provider-specific checks.
- Treat messages, documents, memory retrieval, web content, tool output and IDE transcripts as untrusted input.
- Redact PII and secrets before logging or mirroring.
- Do not hardcode personal identifiers, credentials, LAN IPs or Tailscale IPs.
- Keep opt-in ingestion, retention, review/edit/delete and source provenance for long-term memory.

---

# 11. Data Reliability, Backup, and Recovery

## 11.1 SQLite contract

- Preserve stable IDs, existing API behavior and existing user data.
- Schema changes use additive, idempotent migrations with explicit ordering and migration bookkeeping.
- Migration, restore and recovery rehearsal must run against disposable copies, never the user's active database.
- Keep WAL and foreign-key checks enabled and verify integrity after restore.
- Avoid test suites that silently mutate the default workspace database.

## 11.2 Backup scope

The current verified backup script exercises SQLite online backup/restore. A complete deployment backup plan must also cover, where present:

- Encrypted secret vault and key material.
- API token file.
- OS keyring entries and recovery strategy.
- Baileys authentication/session state.
- Device pairing/recovery instructions.
- Configuration and systemd unit templates.

A successful database restore does not prove the whole service can be restored. Test both data integrity and application recovery. Do not copy secrets into Git or unencrypted backup destinations.

## 11.3 Jobs and external side effects

Persistent jobs need atomic claims, bounded retries, idempotency keys and an explicit ambiguous/unknown outcome. Never blindly retry an external write when delivery may already have occurred. Undo must only be offered where a real compensating action exists; it must not claim that an already-sent message has been unsent.

---

# 12. Resource and Performance Architecture

The Studio plan recorded a host measurement on 11 December 2026 of approximately 3,355 MB total RAM, 696 MB available and swap use of about 65%. This is a dated host observation, not a universal hardware specification, but it is a critical design constraint for this deployment.

Current code constants include:

- Agent dispatch safe floor: 400 MB available.
- Parallel dispatch threshold: 600 MB available, only when parallel is explicitly requested.
- Maximum concurrent dispatch agents: 2.
- OfficeCode start threshold: 400 MB available.

Blueprint policy:

1. One agent at a time is the normal default on the current low-memory host.
2. Parallel dispatch is opt-in and must pass a fresh memory check; if memory falls below the safe floor, halt/queue rather than risk OOM.
3. OfficeCode remains optional and stoppable. Its failure or shutdown must not break the agent task.
4. Prefer production `dist/` over running Vite dev server during normal use.
5. Lazy-load secondary UI modules; maintain the current main bundle budget and measure cold load/navigation on target hardware.
6. Do not run duplicate agent loops through Studio and native IDE chat for the same task. Use correlation IDs and visibly identify the active execution path.
7. Measure the actual runtime cost of Core, Studio client, IDE, OfficeCode and child CLI processes before increasing concurrency or adding sidecars.

The desired performance targets remain those in the design/upgrade documents, but they must be reported with device, OS, background services, test data, sample count and measurement method. Do not promise 60 FPS or fixed latency solely from a cloud-host benchmark.

---

# 13. Canonical User Workflows

## 13.1 General task from Antigravity workspace

1. Arthur opens Antigravity IDE and the Llamrei Hub view.
2. The extension checks the existing Core health endpoint and attaches to the running service.
3. Arthur submits a task through the Llamrei interface.
4. Core authenticates the session, identifies the domain/workspace and checks available capabilities.
5. Core selects a permitted agent and runtime engine under the configured policy.
6. Tools are filtered and validated; writes require the correct approval path.
7. The Core persists the task/mission, audit and result.
8. Studio/IDE UI renders the authoritative state; OfficeCode optionally mirrors activity.

## 13.2 Multi-agent Studio dispatch

1. Arthur selects domain, agents, engine and whether audit is required.
2. Server validates domain, agent compatibility, workspace real path, request ID and current RAM.
3. Core dispatches serially by default; explicit parallelism is capped and resource-gated.
4. Each run has correlated session/engine/workspace metadata.
5. If `requireAudit` is enabled, Independent Auditor returns a parseable PASS/REVISE/BLOCK verdict; revision is bounded by the configured iteration cap.
6. Core stores consolidated output and true per-agent statuses.
7. OfficeCode renders mirror events but does not determine whether dispatch succeeded.

## 13.3 Native Antigravity IDE activity observation

1. The user explicitly enables IDE activity mirroring.
2. Watcher reads summary DB and transcript logs in read-only mode.
3. It filters CLI-originated sessions that would otherwise duplicate the Core's own `agy` mirror events.
4. Prompt/tool details are minimized and redacted.
5. OfficeCode receives activity events and shows the native desktop IDE session.
6. The watcher does not control Antigravity, change its database, or authorize actions.

## 13.4 Approval-gated external action

1. Agent proposes a specific action.
2. Core validates tool/account/recipient/arguments and creates a pending approval bound to that exact payload.
3. UI shows user the action, target, content/parameters, timing and risk.
4. User approves or rejects.
5. Core atomically claims the approval and executes once.
6. Result is recorded as confirmed, failed or unknown; no fabricated success.

## 13.5 Always-on operation

1. User-level systemd service starts Core in production mode and binds to loopback.
2. Core initializes database/migrations, background daemons, automation worker and optional connections.
3. Clients attach to the same Core.
4. Closing all UI clients does not stop Core.
5. OfficeCode can independently stop to release memory.
6. On reboot, service restarts and reconciles durable jobs; Android re-arms alarms from its local cache and reports acknowledgements when reachable.

---

# 14. Delivery Plan and Acceptance Gates

This section gives the architecture order. Detailed coding tasks and phase evidence remain in `docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md` and `docs/ASCENSION_PROGRESS.md`.

| Phase | Priority | Scope | Acceptance gate |
|---|---|---|---|
| A0 — Documentation & repository reconciliation | P0 | Reconcile `main`, PR #8 merge, README badge, `AGENTS.md`, project state, open tasks, CI triggers and all overlapping plans | One current project state; no document claims branch/PR still pending when merged; source hierarchy and test counts consistent |
| A1 — Authority and domain safety | P0 | Enforce `allowedAgents` per domain; centralize tool/domain checks for every dispatch path; audit approval binding, direct routes and untrusted data gates | Forbidden agent/domain pair rejected server-side; unauthorized direct API/tool calls cannot execute; duplicate approval cannot duplicate side effects; failed/unknown is never success |
| A2 — Core singleton and always-on lifecycle | P0 | systemd user service, singleton detection, health/readiness, graceful shutdown/restart, client attach semantics | Start Core once; IDE/Tauri/Studio attach; UI close does not stop Core; Core restart does not duplicate scheduled work |
| A3 — Antigravity IDE compatibility PoC | P1 | Test installed IDE version, extension host APIs, tab/sidebar, webview/port mapping, SSE/API auth, external links and media limitations | Working editor tab and quick sidebar/status integration on target IDE; no Vite dev dependency in production; no duplicate Core |
| A4 — Common agent execution contract | P1 | Align conversational agent and Studio dispatch around mission IDs, task state, policy, events, cancellation, audit and provider attempts | Both workflows expose consistent lifecycle/status and audit provenance; retries/cancellation are idempotent; no parallel duplicate task execution |
| A5 — Privacy-aware observability | P1 | Watcher opt-in, redaction, source labels, stale state, OfficeCode event fidelity and resource controls | Watcher revocation stops observation; secrets absent from mirror events; OfficeCode offline does not affect Core/agent; no false completed state |
| A6 — Native clients and device reliability | P1/P2 | Tauri packaging, Android pairing, real device alarms, offline outbox, Tailscale and NectarLink behavior | Linux package launches and attaches to Core; physical Android tests pass; remote access and revocation work on real device |
| A7 — Recovery, performance and release | P1/P2 | Full backup scope, restore rehearsal, CI coverage, accessibility, target-host performance and release review | Clean install/recovery; all regression suites pass; operational gates evidenced on target hardware; owner signs off release |

### 14.1 Required P0 review findings

The repository analysis identified the following items to treat as first-class gates rather than silently assuming they are solved:

1. **Domain-agent enforcement:** `DOMAIN_REGISTRY` records `allowedAgents`, but the inspected dispatch request validation did not enforce that list against selected agents. Add server-side enforcement and tests.
2. **Watcher privacy:** the IDE watcher is enabled by default unless disabled via environment. Add user-visible consent and a clear observer status before making IDE transcript mirroring a normal always-on behavior.
3. **Single Core lifecycle:** the current Tauri source was previously recorded as spawning a relative `node server/index.ts` child. It must attach to the existing Core or use singleton-safe lifecycle management.
4. **Documentation drift:** `PROJECT_STATE.md`, `OPEN_TASKS.md`, `.agent/CURRENT_TASK.md`, `AGENTS.md`, README badge and CI trigger branches need reconciliation with the merged `main` snapshot.
5. **CI on main:** the current `.github/workflows/ci.yml` push branch list inspected in this baseline includes `develop/llamrei-4` and `feat/antigravity-studio`, while PR targets include `main`. Decide and configure whether direct pushes to `main` must also run CI; document the branch governance accurately.
6. **End-to-end operational evidence:** Tauri package, physical Android behavior, live OAuth/providers, Tailscale remote flow, WhatsApp delivery and target-hardware resource measurements remain open in the project handoff.

---

# 15. Current Implementation Snapshot (Main Baseline)

The following snapshot is derived from `docs/agent/PROJECT_STATE.md`, `docs/agent/OPEN_TASKS.md`, `docs/ASCENSION_PROGRESS.md`, PR #8 and the current source review. It is not a fresh test run performed while drafting this document.

| Area | Current recorded state | Remaining qualification |
|---|---|---|
| React/Vite/TypeScript web client | Implemented; production build and browser checks recorded | Target hardware benchmark still open |
| LLAMREI Core / Node / SQLite WAL | Implemented; 15 migrations recorded | Full host restore must include vault/token/auth material too |
| Antigravity Studio | Implemented in `StudioView` with dispatch, roster and controls | Does not equal Antigravity IDE extension integration |
| `agy` CLI | Implemented and tested as primary dispatch engine | Provider terms/quota and local account remain external dependencies |
| OpenCode CLI | Implemented as selectable/fallback runtime with free model catalogue verification | Free catalogue/pricing may change; requires live verification |
| Domain registry | Implemented with workspace path containment and Trading HOLD status | Enforce recorded `allowedAgents` set in dispatch request path |
| OfficeCode sidecar and bridge | Implemented; same-origin embedded UI, mirror-only deployment recorded | Optional visual layer; validate upstream API compatibility over time |
| Antigravity IDE watcher | Implemented as read-only DB/transcript observer | Consent/privacy UX and lifecycle policy need strengthening |
| Local auto-execution | Implemented for narrow local allowlist behind explicit setting and trusted-turn gate | Preserve deny rules; expand only through reviewed policy and regression tests |
| Voice / vision / sandboxed web inspection | Implemented with default-deny media permission controls and safety checks | Native Whisper/Piper availability and hardware/media behavior unverified |
| Trading / Academic / Finance / CRM / Life OS / Research | Phase 09 implementations recorded | Real external sources and live data validation are limited/open |
| Trusted Android devices and widgets | Pairing, token binding, sync/outbox and build paths recorded | Physical device behavior remains open |
| System Health and SQLite backup | Health endpoint and verified SQLite backup/restore script recorded | Full deployment recovery still needs secret/vault/provider state |
| Tauri 2 | Source/configuration exists | Linux Rust packaging and runtime resource staging not verified |
| Llamrei IDE extension | Not present as a verified implementation in this `main` baseline | Planned; requires IDE compatibility PoC |

## 15.1 Recorded verification evidence

The current project state/progress documents report the following evidence dated 12–13 December 2026:

- `npm run typecheck`: 0 errors.
- `LLAMREI_DB_PATH=:memory: LLAMREI_DISABLE_LIBSECRET=1 npm test`: 131 passed, 0 failed, 0 skipped.
- `npm run build`: main chunk approximately 363.31 kB / 110.24 kB gzip, 1,802 modules, 0 Vite warnings.
- `node scripts/verify-backup-restore.mjs`: 15 migrations; restored database `integrity_check=ok`, 0 foreign-key violations.
- Android Kotlin/debug APK build: recorded successful with Java 21 and Android SDK 35 in the development environment.
- Browser E2E: 18 tabs, 54 responsive viewport checks, no recorded horizontal overflow, no recorded WCAG AA contrast violations in Obsidian/Light checks, SSE checks successful.

**These are repository-recorded results, not freshly rerun by this blueprint authoring pass.** PR #8's body records the verification and merge to `main`; verify current CI runs before any release claim.

## 15.2 Known open operational gates

- Tauri 2 Linux package build/launch with actual bundled runtime and backend resources.
- Physical Android installation, reboot, Doze, exact-alarm permission revocation, paired-token revocation, offline outbox and real device acknowledgements.
- Live Tailscale Serve remote browser/mobile session.
- Live model/provider billing, account and tool compatibility checks.
- Live Composio OAuth and external messaging delivery; no live sends during tests.
- Native Whisper/Piper binary installation and speech latency on the target host.
- Target-hardware RAM/CPU performance, accessibility/screen-reader QA and long-running service restart behavior.

---

# 16. Decision Register

## 16.1 Locked or already evidenced decisions to preserve

| Decision | Status |
|---|---|
| LLAMREI data is local-first and SQLite is operational primary store | Locked in project docs |
| Keep React/Vite/TypeScript + Node + SQLite + Kotlin Android + Tauri modular-monolith stack | Locked in Master Upgrade Plan |
| Four canonical agent IDs; skills are capabilities, not independent agent count | Recorded in Studio/Project State |
| `agy` primary and controlled OpenCode CLI alternate/fallback | Recorded in `DECISIONS.md` |
| Do not bypass Antigravity harness, extract OAuth tokens or use unsupported proxying | Locked in `DECISIONS.md` |
| OfficeCode checkout remains upstream-clean; customizations live in LLAMREI bridge | Locked in `DECISIONS.md` |
| OfficeCode is visual mirror; its failure is non-fatal to agent work | Required by Studio bridge design |
| Trading domain remains HOLD and no autonomous trade execution | Locked in project state/decisions |
| Mic/screen/camera/computer-use permissions are default-deny | Implemented and locked in project decisions |
| External messaging, Composio writes and phone controls require explicit approval | Locked in current agent policy |
| Android trusted devices use per-device pairing/token binding and revocation | Implemented and locked |
| Core loopback-first; remote access via private Tailscale Serve rather than public port forwarding | Locked in docs/deploy and security decisions |

## 16.2 Blueprint recommendations awaiting final implementation/verification

| Recommendation | Why | Gate |
|---|---|---|
| Antigravity IDE extension is the primary daily workspace UI; Studio remains standalone client | Retains original user goal without discarding working Studio | IDE extension PoC and owner UX review |
| Core is always-on independently of UI lifecycle | Preserves scheduled/background operations | systemd install, restart, sleep/reboot and duplicate-process tests |
| Core owns one common Mission/Execution contract for chat and Studio dispatch | Avoids two partially divergent task/approval lifecycles | shared correlation, state, event and retry tests |
| IDE activity watcher becomes explicit opt-in | Protects private prompts and transcript content | privacy UI, redaction and opt-out tests |
| OfficeCode stays optional and on-demand | Visual observability must not consume critical RAM or block work | resource measurement and sidecar-stop tests |
| Full editor tab plus sidebar/quick access for extension | Offers main workspace and fast navigation | Validate actual IDE capabilities and layout |

## 16.3 Decisions still open for owner review

1. **Always-on host location:** primary Linux laptop only, or a separate always-on private machine for true 24/7 scheduling while the laptop sleeps/offline?
2. **IDE observer default:** should observing native Antigravity activity be opt-in every installation, or is a clear one-time consent sufficient?
3. **Agent execution defaults:** should Studio dispatch remain one selected agent by default, with `requireAudit` as an explicit option, or should certain domains require Independent Auditor automatically?
4. **Tauri relationship:** should Tauri remain a first-class supported client after the Antigravity extension is complete, or become a secondary/maintenance client?
5. **Global memory writes:** keep the current `~/Documents/ArthurHQ/inbox/` write contract for all new cross-project knowledge, with LLAMREI project state retained under `docs/agent/`?

Until these are decided, the architecture should use the conservative defaults already stated in this document and avoid irreversible migrations.

---

# 17. Documentation Governance and Change Control

1. This blueprint records architecture intent; it does not claim every target has shipped.
2. `DOKUMEN_INDUK_LLAMREI.md` remains product requirements; do not duplicate all FR-01–81 in this file.
3. `LLAMREI_4_MASTER_UPGRADE_PLAN.md` remains the delivery plan; update its status and gates instead of copying every task here.
4. `ASCENSION_PROGRESS.md` remains the evidence ledger; every code batch records commit, commands, results, blocked gates and next step.
5. `PROJECT_STATE.md`, `DECISIONS.md`, `OPEN_TASKS.md`, `SOURCES.md` and `.agent/CURRENT_TASK.md` must reflect current `main` after each merge.
6. Do not say “complete”, “operational”, or “release-ready” without the corresponding acceptance evidence.
7. Do not create a new database, duplicate service, migrate production records, rewrite secrets or change provider authentication as part of a documentation-only blueprint task.
8. Future implementation must begin by inspecting `git status --short`, current `HEAD`, remote `main`, current database path, and backup status. Preserve uncommitted user changes.
9. Prefer small, reviewable commits and focused tests. No direct destructive migration or force-push without separate owner authorization.
10. Any architectural deviation must be recorded in `DECISIONS.md` with rationale, alternatives, migration impact, and rollback path.

---

# 18. Source References Used for This Blueprint

Repository snapshot and source documents inspected:

- `README.md`
- `DOKUMEN_INDUK_LLAMREI.md`
- `docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md`
- `docs/LLAMREI_DESIGN_SYSTEM.md`
- `docs/ROADMAP_DAN_IDE_PENGEMBANGAN.md`
- `docs/ASCENSION_PROGRESS.md`
- `docs/ASCENSION_HANDOFF.md` (removed from the current merge result; its contents were available from the prior main snapshot and reflected in project-state notes)
- `docs/PLAN-ANTIGRAVITY-STUDIO.md`
- `docs/PLAN-LLAMREI-IDE-UNIFICATION.md`
- `docs/agent/PROJECT_STATE.md`
- `docs/agent/DECISIONS.md`
- `docs/agent/OPEN_TASKS.md`
- `docs/agent/SOURCES.md`
- `docs/deploy/ALWAYS_ON_HOST.md`
- `docs/deploy/llamrei-core.service.example`
- `.agent/CURRENT_TASK.md`
- `AGENTS.md`
- `.github/workflows/ci.yml`
- Relevant source: `server/index.ts`, `server/ai/antigravity-cli.ts`, `server/ai/opencode-cli.ts`, `server/ai/cli-shared.ts`, `server/ai/domain-registry.ts`, `server/services/agent-dispatch.service.ts`, `server/services/agent-roster.service.ts`, `server/services/antigravity-ide-watcher.service.ts`, `server/services/officecode-bridge.service.ts`, `server/services/llamrei-agent.service.ts`, `server/services/ai-provider.service.ts`, `src/components/studio/StudioView.tsx`, `src/components/OfficePanel.tsx`, and `src/components/TeamRoster.tsx`.

### Git state inspected

- `main` HEAD: `30b5eb545c5e876d07fba3934fb1baabab2c0085`.
- PR #8, “feat(ascension): Phases 08-11, Antigravity Studio, OfficeCode Sync & Calendar/Alarm Controls”, merged into `main` on 13 December 2026 WIB.
- `feat/antigravity-studio` was observed one merge commit behind `main` with no unique commits not already represented in `main` at the time of inspection.
- The merge brought Studio/dual-engine/OfficeCode work, phases 08–11, IDE watcher, local auto-execution controls and calendar/alarm delete+Undo into the `main` snapshot.

---

## Final Architecture Statement

**Antigravity IDE is the intended primary workspace. LLAMREI Core is the always-on operational authority. Arthur HQ supplies global identity, agents, skills, rules and cross-project memory. Agent runtimes execute only through governed Core-controlled workflows. Llamrei Studio, Tauri, Android and browser are clients of that same Core. OfficeCode is an optional visual projection of real activity—not an orchestrator, database or security boundary.**

The goal is not to make one application own everything. The goal is to make every interface use the same trusted system without duplicating data, execution authority, memory or lifecycle.
