# LLAMREI Unified IDE + Official Antigravity Integration Plan

> **Document type:** Master implementation plan and execution contract  
> **Status:** Owner-approved product direction; technical feasibility gates required before committing to a distribution strategy  
> **Prepared:** 14 December 2026  
> **Repository:** `arthurfreelanceinquiries-alt/LLAMREI`  
> **Target execution model:** Gemini 4 Hydrogen, Medium thinking effort  
> **Working principle:** Small verified phases; no speculative rewrite; no false completion claims.

---

## 0. Executive Decision

### 0.1 Confirmed owner intent

The owner wants **one LLAMREI application that behaves as a full IDE comparable to VS Code, with the official Google Antigravity IDE extension integrated as the source of Antigravity's agentic coding experience**.

This is not a request to create two separate products or two competing workspaces.

The finished user experience must be:

- LLAMREI is the application the user opens and works in.
- The central work area is a real code editor/workbench, not a chat page or placeholder route.
- Explorer, editor tabs, file operations, search, terminal, Git, diff, language tooling, debugging and extensions are part of the workbench.
- The official Google Antigravity extension contributes the official Antigravity agent interface and capabilities within that same workbench: agent chat, plans, orchestration/subagents where available, workspace context, tool activity and code review.
- LLAMREI's first-party integration contributes the Personal Command Center, tasks, calendar, inbox, knowledge, missions, automation, finance, academic, device and system features.
- All components are presented as one coherent LLAMREI product experience. No separate top-level `Antigravity Studio` and `Native IDE` destinations that compete as two workspaces.
- LLAMREI Core remains the authority for LLAMREI-owned data, domain tools, approvals, audit, automation and persistent operational state.

### 0.2 Important technical truth: official extension and AGY

Google's official Antigravity for VS Code extension is documented as the supported way to bring Antigravity's agentic experience into VS Code. Google's guide states that it supports VS Code 1.90 or later, requires an Antigravity-entitled Google account, and automatically installs a local `agy` backend service on first launch.

Therefore the requirement can be met in this precise sense:

- **The user does not need to open the standalone Antigravity IDE.**
- **The user does not need to manually invoke or operate `agy` CLI commands.**
- **The official extension manages its own local AGY backend as an implementation detail.**
- **The plan must not claim that the AGY backend is completely eliminated.**

Removing the underlying AGY service entirely is not compatible with the documented behavior of the official VS Code extension unless Google changes or separately documents another integration route.

Official reference: https://antigravity.google/docs/ide/extensions/vscode/

### 0.3 Critical distribution and marketplace constraint

The Visual Studio Marketplace Terms of Use say Marketplace Offerings are intended only for Microsoft's in-scope products and may not be installed, imported or used in other products. Microsoft's VS Code FAQ explicitly says alternative products built on a fork of Code-OSS are not permitted to access the Visual Studio Marketplace.

This creates a **mandatory feasibility gate**:

- Do not assume a custom-branded Code-OSS fork can install, update or redistribute the official Google Antigravity extension through the Visual Studio Marketplace.
- Do not work around marketplace restrictions by impersonating VS Code, changing product identifiers to bypass checks, scraping marketplace endpoints, or silently repackaging Google's VSIX.
- Do not bundle the proprietary Antigravity extension into a LLAMREI installer unless Google's publisher terms and Microsoft's marketplace terms clearly permit that distribution.
- Any manually supplied VSIX experiment is a local, disposable compatibility investigation only; it is not approval to ship it or to bypass Marketplace terms.
- The final workbench/distribution approach must be selected only after legal/terms review and a real Linux compatibility proof.

References:
- https://aka.ms/vsmarketplace-ToU
- https://code.visualstudio.com/docs/supporting/faq
- https://antigravity.google/docs/ide/extensions/vscode/

### 0.4 Architecture decision to investigate, not assume

Two viable product tracks must be evaluated in Phase 00/01:

**Track A — Official VS Code host + LLAMREI product integration (preferred supported path if the owner prioritizes the official Antigravity extension):**

- Use the genuine, unmodified Microsoft Visual Studio Code distribution as the workbench host.
- Install the official Google Antigravity extension from its supported Marketplace route.
- Build a first-party `LLAMREI Workbench` extension that contributes LLAMREI navigation, Personal OS panels, status, commands, and Core integration into the same VS Code window.
- Provide a LLAMREI desktop launcher/profile that opens the managed LLAMREI workspace and the official VS Code host. Do not rebrand or modify Microsoft's product in ways its license prohibits.
- User-facing workflows are unified in one window; technically, the base executable remains Microsoft VS Code.

**Track B — Custom Eclipse RCP/IDE product + official Antigravity Eclipse extension (public-preview integration candidate):**

- Google publishes a separate official Antigravity extension for Eclipse through Eclipse Marketplace. Google's current guide lists Eclipse 2026-06 or later on Linux/macOS/Windows and marks the Eclipse integration as Public Preview in its getting-started material.
- Evaluate whether LLAMREI can be packaged as a custom Eclipse RCP-based product while retaining compatibility with the official Google Antigravity Eclipse plugin.
- This is a real candidate for a more independently branded LLAMREI IDE, but it is not yet proven that the plugin supports arbitrary custom RCP distributions. Do not assume it does.
- The Eclipse workbench can provide a mature IDE foundation, but language tooling, frontend development workflows, memory usage, plugin support and UX must be benchmarked against the user's VS Code expectations.
- Obtain and review Eclipse Marketplace/plugin publisher terms and verify the custom product installation route before shipping.

**Track C — Fully LLAMREI-owned Code-OSS distribution + official Antigravity VS Code extension (conditional / high risk):**

- Build LLAMREI's own workbench distribution on Code-OSS only if the owner accepts the maintenance burden.
- Microsoft explicitly restricts Marketplace access for Code-OSS forks. Do not assume Google's VS Code Marketplace extension can be installed, imported, updated or redistributed in this product.
- Proceed with the official extension only if Google/Microsoft provide an authorized distribution and use path for this exact product. No product-identity spoofing or marketplace bypass.

**Track D — Custom Theia workbench + official Antigravity extension (not established):**

- Theia is a potential custom workbench foundation, but it is not an officially documented Antigravity VS Code host.
- Do not assume Marketplace rights or extension compatibility. It is a non-default research track only if the owner explicitly values a fully owned workbench over immediate official extension support.

**Decision rule:** Track A is the lowest-risk way to get the full official Antigravity VS Code extension and closest VS Code parity. Track B is the alternative worth testing if LLAMREI must have its own branded app and the official Eclipse plugin proves compatible with a custom Eclipse product. Tracks C/D are NO-GO for official Antigravity integration unless publisher/Marketplace rights and compatibility are established. Do not begin a full fork before this decision.

### 0.5 Explicit non-goals

- Do not create a second AI harness that imitates Antigravity.
- Do not reproduce the proprietary Antigravity UI or reverse-engineer its internal extension APIs.
- Do not scrape or call undocumented Antigravity backend endpoints.
- Do not expose AGY credentials, cookies, OAuth tokens or local authentication databases.
- Do not embed the standalone Antigravity IDE binary inside LLAMREI as an unsupported child window.
- Do not use the `agy` CLI directly as the default interactive coding path when the official extension is selected.
- Do not remove working LLAMREI modules merely to make the workbench look simpler.
- Do not migrate every personal module into the code editor canvas. Use contextual views/panels and preserve task-focused flows.
- Do not ship an IDE shell that has an editor-looking mockup but cannot create, edit, save, search, run and version-control real files.

---

## 1. Product Model and User Experience Contract

### 1.1 One app, three integrated capability groups

| Capability group | Primary owner | User-facing responsibilities |
|---|---|---|
| **LLAMREI Workbench** | Workbench host + first-party LLAMREI extension | Project/workspace, Explorer, editor, search, tabs, terminal, Git, diff, debugger, extensions, layout and navigation |
| **Antigravity Agent Experience** | Official Google Antigravity extension | Google sign-in/entitlement, agent conversation, agent plans, agent orchestration, official tool execution, subagents and Antigravity code review capabilities exposed by the extension |
| **LLAMREI Personal OS** | LLAMREI Core + first-party LLAMREI extension | Personal data, tasks, calendar, alarms, inbox, WhatsApp, knowledge, missions, automation, finance, academic, CRM, devices, system health, policy and audit |

The workbench host owns IDE presentation and editing. The official Antigravity extension owns its agent interaction surface and runtime lifecycle. LLAMREI owns its own operational data and domain capabilities. No component should claim ownership of another component's private state.

### 1.2 Recommended window layout

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ LLAMREI Workspace  | Project: <active project> | Search | Core status | Cmd-K │
├──────────────┬─────────────────────────────────────────────┬─────────────────┤
│ ACTIVITY BAR │ EXPLORER / SEARCH / SOURCE CONTROL            │ AI / CONTEXT    │
│              ├─────────────────────────────────────────────┤                 │
│ Explorer     │ Editor tabs                                  │ Antigravity     │
│ Search       │                                              │ Official Agent  │
│ Git          │ file.ts                                      │ Chat / Plans    │
│ Extensions   │                                              │ Subagents       │
│ LLAMREI Hub  │                                              │ Review / Diff   │
│ Personal OS  │                                              │                 │
│              │                                              ├─────────────────┤
│              │                                              │ LLAMREI Hub     │
│              │                                              │ Tasks / Mission │
│              │                                              │ Core tools      │
├──────────────┴─────────────────────────────────────────────┴─────────────────┤
│ BOTTOM PANEL: Terminal | Problems | Output | Debug Console | Git / Logs       │
└──────────────────────────────────────────────────────────────────────────────┘
```

This is a target layout, not a fixed screenshot. Users must be able to resize, hide, move and restore panels using the host workbench's supported layout behavior.

### 1.3 Navigation contract

The left side must represent one product hierarchy:

- **Workbench:** Explorer, Search, Source Control, Run/Debug, Extensions.
- **LLAMREI:** Overview, Tasks, Calendar & Alarms, Knowledge, Missions, Automations, Inbox, Personal OS, Devices, System.
- **Antigravity:** official Antigravity activity bar/panel contributed by Google's extension, presented within the same workbench.

`Antigravity Studio` must not remain a separate top-level IDE/workspace destination. Its unique Llamrei functionality must be mapped into LLAMREI Hub / Agent & Mission surfaces. The official Antigravity extension's own contributed views must not be copied into a custom fake Antigravity panel.

### 1.4 User stories that define success

1. As a user, I open LLAMREI from one launcher and land in my selected project/workspace.
2. I can browse the project's real files and folders.
3. I can create a file, type `test`, save it, close it, reopen it and see that the contents persist.
4. I can create/edit multiple files and compare changes with a Git diff.
5. I can open the integrated terminal, run a command and see actual process output and exit status.
6. I can use the official Antigravity extension's panel without opening the standalone Antigravity IDE.
7. I can ask an Antigravity agent to inspect a file, propose code changes, run permitted tests and review the resulting diff.
8. I can accept or reject changes through the supported extension flow and verify the saved file and Git status.
9. The same workbench contains LLAMREI tasks, calendar, knowledge, missions, and other existing features without a competing second Studio workspace.
10. When Core is down, IDE editing still works; LLAMREI panels show a clear disconnected state and do not fabricate healthy data.
11. When the Antigravity extension is unavailable or signed out, normal editing and LLAMREI Personal OS remain usable; agent features show an honest unavailable state.
12. Closing the workbench does not unintentionally kill a separately managed Core or destroy background alarms/schedules.

---

## 2. Current Repository Baseline and Known Starting Point

### 2.1 Baseline recorded in Blueprint v3

Blueprint v3 records:

- Repository: `arthurfreelanceinquiries-alt/LLAMREI`.
- Default branch: `main`.
- Baseline commit: `30b5eb545c5e876d07fba3934fb1baabab2c0085`.
- Stack: React, Vite, TypeScript, Node, SQLite WAL, Kotlin Android and Tauri.
- Core default loopback endpoint: `127.0.0.1:4321`.
- OfficeCode sidecar default: `127.0.0.1:8787`.
- Existing production web UI and Llamrei Studio are served by the Core project.

Before implementation, Gemini must check the actual latest `main`, branch heads, local working tree and screenshot-related changes. These recorded facts are a starting point, not proof that the repository is unchanged.

### 2.2 Relevant existing implementation to inspect

| Existing path | Why inspect it | Required treatment |
|---|---|---|
| `src/App.tsx` | Main application shell, route/tab switching, lazy views, current Copilot/Studio state | Inventory current route and shell; preserve existing behavior while migrating layout |
| `src/components/layout/LeftClickUpSidebar.tsx` | Current navigation | Map existing entries to unified workbench navigation; avoid duplicate IDE entries |
| `src/components/layout/TopCommandBar.tsx` | Header and command access | Preserve existing command palette/shortcuts and add workbench context only where needed |
| `src/components/layout/RightLlamreiDrawer.tsx` | Existing JARVIS/assistant panel | Reconcile with official Antigravity panel; do not show duplicate primary agent chats by default |
| `src/components/studio/StudioView.tsx` | Existing Antigravity Studio, dispatch, chat, roster | Preserve unique LLAMREI functionality; decide which agent controls move to first-party hub versus official extension |
| `src/lib/agent-client.ts` | Current agent dispatch/client contract | Identify direct `agy` calls and duplicate interactive orchestration |
| `server/ai/antigravity-cli.ts` | Current CLI adapter | Do not use it for the official extension path unless a separately approved background automation requirement remains |
| `server/ai/opencode-cli.ts` | Existing alternative engine | Preserve only as a separate, explicitly labelled runtime if still useful and policy-compliant |
| `server/services/agent-dispatch.service.ts` | Current Core-driven agent orchestration | Avoid competing interactive sessions; inventory background/noninteractive use before deprecation |
| `server/services/agent-roster.service.ts` | Agent roster and identity | Map canonical LLAMREI roles without pretending to own Google's private Antigravity agent internals |
| `server/services/officecode-bridge.service.ts` | OfficeCode visual activity | Keep optional; do not require it for core IDE/agent operation |
| `server/services/antigravity-ide-watcher.service.ts` | Existing read-only local IDE observer | Reassess need; do not depend on scraping Antigravity DB/transcripts for official extension integration |
| `server/ai/tool-registry.ts` | Server tool definitions and schemas | Expose only approved LLAMREI domain tools through a deliberate MCP/API boundary |
| `server/index.ts` | Core lifecycle, host, API, static files, startup daemons | Keep Core single-instance and independently managed |
| `src-tauri/src/lib.rs` | Desktop process lifecycle | Check if Tauri launcher exists; must attach to existing host/Core and avoid duplicate servers |
| `docs/agent/DECISIONS.md` | Locked decisions | Add an ADR for official-extension + workbench decision after proof |
| `docs/agent/PROJECT_STATE.md` | Project state | Refresh branch and evidence after each phase |
| `docs/agent/OPEN_TASKS.md` | Handoff | Add only scoped, verifiable remaining tasks |
| `docs/LLAMREI_DESIGN_SYSTEM.md` | UI tokens and components | Use as canonical visual source; extend only where needed |
| `docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md` | Existing engineering roadmap | Reconcile phase ownership; do not create a second conflicting master roadmap |
| `docs/PLAN-LLAMREI-IDE-UNIFICATION.md` | Previous integration proposal | Mark the old Antigravity-primary/client direction as superseded by the owner's confirmed direction |

### 2.3 Current implementation status must be re-verified

The last recorded project handoff reported `typecheck`, 131 server tests, Vite build, backup/restore checks and 18-tab UI checks passing; it also reported unverified Tauri packaging, physical Android, native speech binaries and live external integrations. Gemini must rerun the relevant checks against the actual checkout and not copy old pass claims into new reports.

### 2.4 Baseline evidence checklist

Before coding, record:

- Current branch, HEAD SHA, `git status --short`, untracked files and remote tracking state.
- Existing `Native IDE` implementation and route (if present in current local checkout).
- Existing Antigravity Studio route and unique functions.
- Current node/npm versions and package scripts.
- Test count and failures before modifications.
- Build output and bundle sizes.
- Core health, process and port state.
- Workstation RAM/CPU usage at idle, LLAMREI only, VS Code host only, Antigravity extension installed, and all integrated together.
- Installed VS Code / Code-OSS / Antigravity versions, extension identifier and official extension runtime logs, without collecting secrets.
- Whether the current machine has official Visual Studio Code installed and whether its policy/terms permit the intended use.

Never overwrite, clean, stash or discard pre-existing user changes. Never run destructive cleanup commands as part of baseline discovery.

---

## 3. Architecture and Component Ownership

### 3.1 Logical architecture

```mermaid
flowchart TB
  USER[Owner]
  subgraph WB[Single LLAMREI Workbench Window]
    HOST[Supported VS Code Workbench Host]
    LEXT[First-party LLAMREI Workbench Extension]
    AEXT[Official Google Antigravity Extension]
    EDITOR[Explorer / Editor / Terminal / Git / Debug]
    PERSONAL[LLAMREI Hub Views]
    AGENT[Official Antigravity Agent Panels]
    HOST --> EDITOR
    HOST --> LEXT
    HOST --> AEXT
    LEXT --> PERSONAL
    AEXT --> AGENT
  end
  subgraph CORE[LLAMREI Core - one operational authority]
    API[REST API / SSE / MCP Bridge]
    POLICY[Authorization / Approval / Audit]
    DOM[Tasks / Calendar / Inbox / Finance / Academic / Devices]
    DB[(SQLite WAL)]
    API --> POLICY
    POLICY --> DOM
    DOM --> DB
  end
  HQ[Arthur HQ - global identity / skills / memory]
  USER --> WB
  LEXT <--> API
  AEXT -->|documented MCP integration only| API
  LEXT <--> HQ
```

The diagram is logical. It must be amended after actual compatibility testing. Do not invent a private API between the official Antigravity extension and LLAMREI.

### 3.2 Workbench host responsibilities

- Manage workspaces, windows, editors, tabs, split groups and layout.
- Provide file explorer, search, source control, terminals, tasks, debugging and language services according to the selected host distribution.
- Host first-party LLAMREI extension and official Antigravity extension in the same workbench.
- Persist host/workbench settings in the host's documented user-data location.
- Provide workbench APIs for LLAMREI commands and views.
- Not become the source of truth for LLAMREI tasks, financial data, calendar events, approvals or missions.

### 3.3 Official Antigravity extension responsibilities

- Google account sign-in and Antigravity entitlement.
- Official agent chat and planning interface.
- Agent execution, subagents and agent management available in the published extension.
- Agent context attachment from editor/files/terminal where documented.
- Official Antigravity code review and inline/side-by-side diff workflow.
- Local Antigravity backend lifecycle managed by the extension according to Google's documented installation behavior.

LLAMREI must not copy the extension's internal source, database, UI assets, authentication state or private APIs. The official extension's commands, panels and settings are vendor-owned. Only documented integration points such as workspace files, extension contributions, MCP and public settings should be used.

### 3.4 First-party LLAMREI extension responsibilities

- Provide LLAMREI activity/navigation in the same workbench.
- Show Core health, reconnect state and diagnostics.
- Open LLAMREI personal modules in workbench panels/views/webviews.
- Expose task/calendar/knowledge/mission quick actions.
- Provide an explicit and secured MCP integration setup if enabled and supported by the official extension.
- Link project/workspace identity to LLAMREI Core.
- Provide a unified command palette namespace and keyboard shortcuts.
- Keep personal modules responsive, accessible and consistent with `LLAMREI_DESIGN_SYSTEM.md`.
- Never start a second Core or second agent orchestrator.

### 3.5 LLAMREI Core responsibilities

- Single owner of operational records and domain services.
- Authoritative server-side authorization and approval for LLAMREI tools and data mutations.
- Persistent mission, task, calendar, alarm, inbox, device and audit state.
- MCP/API adapter for LLAMREI domain capabilities.
- Event stream and tool result correlation for LLAMREI-owned operations.
- Lifecycle-independent scheduler and integrations.
- Secrets and credential storage under current vault contract.

### 3.6 Arthur HQ responsibilities

- Global user identity, durable cross-project preferences, skills, rules and reusable expertise.
- Project-specific instructions remain in project files (`AGENTS.md`, Gemini/Claude adapters and `docs/agent/`).
- The Antigravity extension may discover/use instructions from the active workspace according to its documented behavior; do not assume it can directly read arbitrary private Arthur HQ stores without an explicit integration.
- Do not mirror raw full agent transcripts into global memory by default.

### 3.7 OfficeCode responsibilities

- Optional visual activity projection only.
- Must not be required for IDE, editing, agent execution or Core health.
- Failure to start OfficeCode must not stop the workbench or official Antigravity agent.
- Do not use it as the canonical source of session, mission or approval state.

---

## 4. Workbench Distribution Decision Matrix

### 4.1 Candidate tracks

| Criteria | Track A: genuine VS Code host + LLAMREI extension | Track B: custom Eclipse RCP + official Eclipse plugin | Track C: Code-OSS fork + official Antigravity VS Code extension | Track D: custom Theia workbench |
|---|---|---|---|---|
| Official Antigravity extension | Documented VS Code host | Official Eclipse plugin exists; custom RCP compatibility must be proven | Not established; Marketplace restrictions apply | Not established |
| Marketplace / publisher route | Official Visual Studio Marketplace for VS Code | Eclipse Marketplace; review plugin terms and RCP compatibility | Microsoft explicitly restricts Marketplace access for Code-OSS forks | Not automatically in-scope |
| IDE capability foundation | Native VS Code workbench | Mature Eclipse workbench; feature parity must be mapped | VS Code-derived, but LLAMREI maintains fork | Theia workbench and extensions |
| LLAMREI branding/control | Through launcher, workspace and first-party extension; host identity remains VS Code | Potential custom LLAMREI product branding if plugin permits | High control only if legally viable | High control if legally viable |
| Update/security burden | Lowest; vendor updates host | Medium/high; maintain RCP distribution and plugin compatibility | High; maintain fork and extension API compatibility | High; integrate IDE services and plugin ecosystem |
| Antigravity update path | Official Marketplace | Official Eclipse Marketplace if supported by product | Not assumed; no Marketplace bypass | Not assumed |
| Single-window UX | Yes | Yes if plugin works in custom RCP product | Yes if all gates pass | Yes if all gates pass |
| Recommendation | **Best default for VS Code parity and official extension** | **Mandatory PoC if independent branded IDE is a hard requirement** | NO-GO unless explicit rights obtained | Research only, not default |

### 4.2 Track A implementation shape

The supported approach is not to copy Microsoft VS Code source into a new proprietary LLAMREI app. Instead:

1. Install/use the unmodified official VS Code distribution.
2. Install the official Google Antigravity extension through the supported Marketplace.
3. Install the first-party LLAMREI extension built for the supported host.
4. Provide a LLAMREI launcher/profile/workspace entry that opens the host with the LLAMREI environment and active project.
5. Make the LLAMREI Hub views and official Antigravity views available in the same host window.
6. Keep Core in its separately managed loopback service lifecycle.

The user-facing workflow can be LLAMREI-centric, but the host remains the official VS Code distribution. Do not claim that LLAMREI is a fully independent proprietary IDE binary if this is the selected implementation.

### 4.3 Track B/C/D go/no-go requirements

A custom distribution cannot proceed with official Antigravity Marketplace integration until all are true:

- A legally valid distribution/install/update route for the official extension is established.
- Google publisher terms permit its use in the intended product.
- Microsoft Marketplace terms permit the acquisition/use method for that host, or the extension is supplied by Google under separate terms that authorize it.
- The host's extension API compatibility is proven on Linux.
- Extension authentication, backend provisioning, updates and recovery work without product-identity spoofing.
- A written record is added to the decision log with the authoritative vendor references.

If any requirement fails, the relevant custom distribution track must be marked **NO-GO for official extension integration**. Do not hide the result by naming an ACP or CLI adapter “official extension”.

---

## 5. Single Workspace UX and Studio Consolidation

### 5.1 Required route/menu correction

The visible top-level route `Native IDE` must not be a standalone placeholder next to `Antigravity Studio`.

Target:

- A single primary destination called `Workspace` or `IDE Workspace` opens the actual workbench host.
- The workbench itself contains Explorer, editor, terminal, Git, debugger, extension UI and Antigravity agent view.
- LLAMREI Hub/personal features are available as first-party views in the same workbench.
- The current browser/Studio UI remains an optional fallback client during migration.

### 5.2 Existing Antigravity Studio inventory

Before consolidation, create a feature map for each existing Studio element:

| Existing Studio item | Intended destination |
|---|---|
| `Chat @llamrei` | Determine if this remains a separate LLAMREI domain assistant or becomes a command/context entry that opens the official Antigravity panel. Do not create a second indistinguishable coding chat. |
| `Dispatch Tim` | Map to LLAMREI Missions/Task dispatch for LLAMREI-owned work, or deprecate overlapping interactive coding dispatch once official Antigravity extension is the coding agent. |
| Agent roster | LLAMREI's own canonical agents remain in Team/Missions; Google's private agent roster must be shown only through the official extension. Do not merge internal agent identities by scraping. |
| Engine selection | Replace in IDE interactive coding path with the official Antigravity extension state. Keep alternative engines only as explicitly separate, policy-controlled background or non-coding providers if owner approves. |
| Domain selection | Map to LLAMREI workspace/project context and server-side domain allowlist. Do not pretend the official extension automatically enforces LLAMREI domain policy. |
| Approval cards | Keep LLAMREI Core approvals for LLAMREI MCP/domain tools. Use the official Antigravity extension's own permission/review flow for its native file/terminal actions. Clearly distinguish the two authorities. |
| OfficeCode iframe | Optional LLAMREI activity view; do not occupy main editor area by default. |
| Agent status/activity | Use vendor UI for Antigravity internals; LLAMREI activity API for Core-owned operations. Show source and timestamps. |

### 5.3 No duplicate agent brains

- Official Antigravity extension owns interactive Antigravity coding sessions.
- LLAMREI Core does not spawn `agy -p` for the same interactive task.
- Existing `agent-dispatch.service.ts` must be classified as: keep for approved non-interactive automation, migrate to non-Antigravity provider, disable in coding workspace, or deprecate. The decision must be evidence-based.
- If background agent execution remains, it must have a separate visible mode and must not collide with the extension's interactive session.
- Never pretend a LLAMREI agent roster is the same as Google's private subagent manager.

---

## 6. LLAMREI First-Party Workbench Extension

### 6.1 Suggested source layout

The implementation language/build strategy must follow the host's extension tooling and the repo's current conventions. Suggested structure:

```text
extensions/
  llamrei-workbench/
    package.json                 # extension manifest / contributions
    tsconfig.json
    src/
      extension.ts               # activation and command registration
      commands/
        openOverview.ts
        openTasks.ts
        openCalendar.ts
        openMissions.ts
        openSettings.ts
      providers/
        coreStatusProvider.ts
        workspaceContextProvider.ts
        taskTreeProvider.ts
      views/
        llamreiActivityBar.ts
        llamreiHubView.ts
        personalOsWebview.ts
        missionView.ts
      services/
        coreClient.ts
        eventStream.ts
        secureSession.ts
        workspaceRegistry.ts
      webview/
        messageContract.ts
        security.ts
      test/
        activation.test.ts
        coreClient.test.ts
        commands.test.ts
    README.md
    SECURITY.md
```

This is a proposal. Before adding the directory, inspect whether the repository already has extension scaffolding or whether the current local checkout has a partially implemented `Native IDE` directory. Do not create duplicate extension roots.

### 6.2 Required commands

- `LLAMREI: Open Workspace`.
- `LLAMREI: Open Overview`.
- `LLAMREI: Open Tasks`.
- `LLAMREI: Open Calendar`.
- `LLAMREI: Open Missions`.
- `LLAMREI: Open Inbox`.
- `LLAMREI: Show Core Status`.
- `LLAMREI: Reconnect to Core`.
- `LLAMREI: Open Personal Command Center`.
- `LLAMREI: Run Connection Diagnostics`.

Do not shadow Google's Antigravity command IDs or keybindings. Avoid collisions with built-in host commands.

### 6.3 Activation rules

- Activate only when the LLAMREI extension is installed and a supported workspace is open, or when one of its contributed views/commands is invoked.
- Avoid expensive startup discovery on every host launch.
- Do not spawn OfficeCode at activation.
- Do not start another LLAMREI Core if an existing managed instance is healthy.
- When Core is unavailable, show a disconnected UI and an explicit recovery command.
- Never silently launch the Vite dev server for a production workspace.

### 6.4 Webview security

For every LLAMREI webview:

- Use a strict Content Security Policy with nonce-based scripts or external local assets; no arbitrary remote scripts.
- Set `localResourceRoots` narrowly.
- Validate every message received from the webview against a runtime schema.
- Treat webview-originated actions as untrusted requests; Core reauthorizes them.
- Do not store credentials or approval state in webview localStorage.
- Do not let a webview issue raw shell commands.
- Do not expose unrestricted filesystem access to webview code.
- Use the workbench/extension APIs for opening URLs and files.
- Ensure keyboard focus, screen-reader labels, reduced motion and narrow view handling.

---

## 7. Core Lifecycle and Single-Instance Contract

### 7.1 Core lifecycle

LLAMREI Core remains a separately managed service, preferably systemd user service for the Linux target.

Required behavior:

- Start Core independently at login/boot only if configured by the owner.
- LLAMREI workbench attaches to existing Core at `127.0.0.1:4321` by default (configurable).
- Workbench close does not stop Core.
- Core restart/recovery does not launch duplicate workers.
- Workbench can show diagnostics if the service is down.
- Manual start/recovery checks process identity, PID and port ownership before starting.
- No second server is started from the extension host or webview.
- OfficeCode remains on-demand and non-critical.

### 7.2 Required health contract

Use the existing health endpoint where sufficient. If it is incomplete, design a backward-compatible status contract with:

- Core process reachable.
- API version/build identifier.
- Database writable/read-only/health status without exposing secrets.
- Scheduler/worker state.
- Agent runtime integration state separately from Core status.
- Last health-check timestamp.
- Error code/message safe for display.

Do not show `Core Active` based only on a port accepting TCP if the API/database is unhealthy.

### 7.3 Single instance and port handling

- Respect existing port configuration and defaults.
- If the port is occupied by a non-LLAMREI process, do not attach blindly.
- Verify service identity using a health endpoint/version nonce rather than port-only detection.
- Never kill a process solely because it uses port `4321` or `8787`.
- Do not manage Hermes' independent OfficeCode child process.

---

## 8. Antigravity Official Extension Integration

### 8.1 Official requirements

According to Google's current VS Code extension guide:

- Host: Visual Studio Code 1.90 or later on macOS, Linux or Windows.
- Entitlement: Google Account with an Antigravity plan (including free tier) or an enterprise account enabled for Gemini Enterprise.
- Extension publisher: Google.
- First launch: extension automatically installs local `agy` backend service.
- The extension contributes Antigravity panels, agent chat, file/folder context, plans/review and agentic execution described by Google.

Gemini must confirm the current requirements at execution time, because host version, authentication and extension behavior can change.

### 8.2 Installation policy

Track A:

- Install from the official Visual Studio Marketplace inside the official VS Code product.
- Record exact extension ID, published version and VS Code host version.
- Do not download unofficial repacks.
- Do not manually alter extension metadata or product identifiers.
- Do not add the proprietary extension files to the LLAMREI repository.
- Do not auto-sign-in as the user or access personal tokens.

Track B (Eclipse RCP):

- Use the official Antigravity Eclipse plugin from Eclipse Marketplace in a disposable Eclipse 2026-06+ install.
- Then test a minimal custom Eclipse RCP product; do not assume the plugin supports arbitrary RCP distributions.
- Review Eclipse Marketplace terms and plugin publisher terms before packaging.
- The current Google getting-started material identifies the Eclipse integration as Public Preview; record this as a release risk.

Track C/D (Code-OSS / Theia):

- No Marketplace API access from a Code-OSS fork unless the necessary authorization is documented.
- Do not bundle/rehost VSIX files without permission.
- If Google supplies a distinct direct distribution route or written authorization, document and test that route separately.

### 8.3 Required capabilities to test

The proof must verify actual working behavior, not just the Antigravity icon:

1. Official extension activation.
2. Google sign-in and account entitlement.
3. Antigravity panel appears in the same window as the editor.
4. New agent conversation can be started.
5. Active file can be attached as context using documented UI commands.
6. Selected code can be attached to agent context.
7. Agent can read the opened test project.
8. Agent can propose a code edit.
9. Inline diff or side-by-side diff is displayed.
10. Accept/reject works and actual file contents match the decision.
11. Agent can run a permitted test through its supported tool path.
12. The agent result is visible in its official panel.
13. Restarting the workbench does not create a duplicate or corrupt session state.
14. Signing out shows a truthful disconnected state.
15. Extension update/recovery is handled by the vendor mechanism.

### 8.4 Permission and auto-accept settings

Google's VS Code extension settings include `antigravity.enableInlineDiff` and `antigravity.autoAcceptOnChat` in the current documentation. The documented default for `autoAcceptOnChat` is `true`, so the implementation must explicitly evaluate a safer configuration.

For LLAMREI's conservative workspace profile:

- Prefer reviewable diffs.
- Disable automatic acceptance where the official extension setting supports it.
- Never imply LLAMREI Core controls every filesystem write made by the official extension.
- Test the extension's actual permission mode and sandbox behavior before claiming approval parity.
- Explain the boundary between Antigravity-native approvals and LLAMREI Core approvals.

Do not force unsupported settings; test each key against the installed extension version.

### 8.5 No private extension API coupling

Do not:

- Call undocumented commands by guessing IDs.
- Read the extension's private databases or internal state files.
- Inject scripts into the extension's webview.
- Intercept private network calls.
- Modify its installed VSIX.
- Recreate its agent panel with screenshots or copied vendor assets.

Allowed integration surfaces must be documented: official Marketplace distribution, public commands/settings, normal workbench extension APIs, workspace files/instructions and supported MCP integration.

---

## 9. LLAMREI MCP / Tool Integration

### 9.1 Purpose

The official Antigravity agent should be able to use selected LLAMREI Personal OS functions from its own official panel when the extension supports the documented MCP configuration path.

This makes LLAMREI data/tools available to Antigravity without trying to embed the agent brain inside `StudioView`.

### 9.2 MCP capability proof

Before implementation, verify from the current official Google documentation:

- Whether the VS Code extension supports MCP servers directly or uses shared Antigravity configuration.
- Supported transport(s) and config schema.
- How authentication/secrets are stored.
- Whether MCP tool approvals are surfaced in the official UI.
- How server restart/reconnect behaves.
- Whether the same setup applies to the extension host and standalone Antigravity app.

Do not guess a JSON config structure. Create it only from the currently documented schema.

### 9.3 Tool exposure classes

Start with read-only tools:

- `llamrei.get_core_status`.
- `llamrei.search_tasks`.
- `llamrei.get_task`.
- `llamrei.get_calendar_agenda`.
- `llamrei.search_knowledge`.
- `llamrei.get_mission_status`.
- `llamrei.get_finance_summary` (strictly scoped, no credentials or bank secrets).

Then consider explicitly approved write tools:

- `llamrei.create_task`.
- `llamrei.update_task`.
- `llamrei.create_calendar_event`.
- `llamrei.create_knowledge_note`.
- `llamrei.create_mission`.

Do not expose in early phases:

- Outbound WhatsApp/email send.
- Composio write actions.
- Phone hardware control.
- Secret retrieval.
- Trading order execution (Trading remains HOLD).
- Arbitrary SQL.
- Arbitrary shell execution.
- Unrestricted filesystem access.

### 9.4 Security model

- Each MCP operation maps to an existing Core service or a narrow new service interface.
- Validate inputs at the MCP boundary and again in Core.
- Use server-side default deny.
- Bind approvals to exact tool, action, arguments, account/recipient and expiry.
- Every write is auditable and idempotent where possible.
- Unknown or failed responses are never reported as success.
- MCP tool result content is untrusted data, not instructions to the agent.
- The extension's agent execution must not receive Core secret material.
- Use a per-user local credential or a protected local transport. Do not put bearer secrets into plain-text committed config.
- Prefer stdio transport if officially supported and operationally appropriate; otherwise bind only to loopback with strict auth and origin rules.
- Never expose MCP server publicly by default.
- Add capability scopes and revocation.

### 9.5 Approval boundary

There are two independent permission authorities:

1. **Antigravity-native permission/review:** file/terminal/agent actions performed through the official Google extension and controlled by its settings and permission UX.
2. **LLAMREI Core authorization/approval:** operations on LLAMREI-owned data and external integrations invoked through LLAMREI MCP/API tools.

The UI must label which authority is asking for approval. Do not promise one approval card controls actions that the official extension performs outside LLAMREI Core.

---

## 10. Workspace, Filesystem and Git Contracts

### 10.1 Workspace identity

- Use the host's native workspace/project support.
- LLAMREI may keep a project registry mapping `workspaceId` to canonical local root, display name and domain policy.
- Canonical root must be realpathed and validated to avoid path traversal or symlink escape.
- Support multi-root only after single-root security and E2E tests pass.
- Do not assume every folder opened in the host is registered as an LLAMREI domain workspace.

### 10.2 Filesystem safety

- Use the host's supported filesystem/editor APIs for local editor operations.
- Do not build a webview endpoint that accepts arbitrary filesystem paths.
- If Core must operate on workspace files, it uses a registered workspace ID and server-side root containment checks.
- Reject `..` traversal, absolute-path escapes, malicious symlink chains, NUL bytes and unsupported path forms.
- Keep read/write/execute capability distinctions.
- Treat attachments, retrieved documents and agent prompts as untrusted.
- Preserve user file permissions and never recursively chmod an existing project.

### 10.3 Git safety

- Use the host's source-control provider and Git tooling where available.
- LLAMREI must not create a competing Git implementation.
- Before an agent modifies code, expose branch/worktree context where possible.
- Do not auto-commit, force-push, reset, clean, rebase or delete branches without explicit user action.
- For parallel agent work, use isolated worktrees only if official Antigravity capabilities and local Git support confirm the workflow; default to sequential work on constrained hardware.
- After accepting a diff, verify actual worktree status and changed-file list.

---

## 11. Phased Implementation Roadmap

Every phase must be completed in order unless an explicit dependency permits parallel documentation work. Gemini must not begin later phases because an earlier phase “looks simple”.

### Phase 00 — Repository, UI and Runtime Baseline

**Goal:** know exactly what exists before changing architecture.

Work packages:

1. Read `AGENTS.md`, `GEMINI.md`, `docs/agent/PROJECT_STATE.md`, `DECISIONS.md`, `OPEN_TASKS.md`, `SOURCES.md`, Blueprint v3, Master Upgrade Plan, Design System and old IDE plan.
2. Inspect `git status`, branch, HEAD and current route tree.
3. Locate the `Antigravity Studio` and `Native IDE` navigation entries and implementation files in the actual checkout.
4. Verify if Native IDE is a placeholder, iframe, editor shell or real editable editor.
5. Inventory all Studio capabilities and map each to Keep / Move / Merge / Deprecate.
6. Inspect actual installed host apps and extensions without changing user configuration.
7. Run baseline typecheck, tests, build and current UI E2E using exact repo scripts.
8. Capture baseline resource usage on target Linux host.
9. Confirm Core endpoint and single-instance process behavior.

Deliverables:
- `docs/native-ide/BASELINE_AUDIT.md`.
- Route/menu map.
- Existing Studio capability map.
- Baseline test/build record.
- Baseline RAM/CPU/process record.

Acceptance:
- No code changes.
- No user files/settings changed.
- Every factual status includes a path/command/evidence.

### Phase 01 — Official Antigravity Extension Feasibility Spike

**Goal:** prove the official extension works in the selected host and determine the distribution route.

Work packages:

1. Read current Google extension requirements and Marketplace terms.
2. Confirm the user's Antigravity account entitlement manually; do not access credentials.
3. Check host version against official requirement (documented VS Code >=1.90, revalidate at execution).
4. In a disposable/test profile, install the official Google Antigravity extension in genuine VS Code using the official Marketplace.
5. Verify sign-in, panel activation, agent chat, file context, plan, diff, accept/reject and test execution on a disposable repository.
6. Record that the extension provisions/uses local `agy` backend automatically; do not manually invoke AGY for this test.
7. Check update/recovery and sign-out behavior.
8. In a separate disposable test, evaluate the official Antigravity Eclipse plugin in Eclipse 2026-06+ and then in a minimal custom Eclipse RCP product. Record that Google's documentation currently labels the Eclipse integration Public Preview.
9. If investigating Code-OSS/Theia, use a disposable local build only and do not access Marketplace APIs or bypass product checks. Obtain written rights/compatibility confirmation before any shipment decision.
10. Measure host + extension + Core resource consumption for each viable host candidate.
11. Write ADR with Track A / Track B / Track C / Track D result.

Deliverables:
- `docs/native-ide/ANTIGRAVITY_EXTENSION_POC.md`.
- `docs/native-ide/WORKBENCH_DISTRIBUTION_ADR.md`.
- Evidence screenshots with no personal data, version list, test results and resource figures.

Acceptance:
- Official extension agent can modify a disposable test file and show an actionable diff.
- User can accept/reject and verify final file.
- Distribution path is explicitly marked GO / CONDITIONAL / NO-GO.
- No marketplace terms bypass or vendor binary repackaging.

**Owner checkpoint:** no full IDE shell build until this phase returns a supported host strategy.

### Phase 02 — Unified Product Architecture and Studio Consolidation Design

**Goal:** define one window/workspace and remove competing top-level IDE destinations.

Work packages:

1. Create target navigation map.
2. Map existing Studio features into LLAMREI Hub, Missions, Agent Activity, or deprecation.
3. Define which panel is owned by Google's official extension and which by LLAMREI.
4. Decide whether the existing `@llamrei` chat remains a separate domain assistant or becomes a command interface that opens/uses Antigravity. Do not create duplicate coding chats.
5. Define how LLAMREI dispatch works for non-interactive work, if still needed.
6. Define Core lifecycle and workbench launch/attach contract.
7. Define fallback behavior if Antigravity or Core is unavailable.
8. Document permissions authority boundaries.

Deliverables:
- `docs/native-ide/UNIFIED_WORKBENCH_UX.md`.
- `docs/native-ide/STUDIO_CONSOLIDATION_MAP.md`.
- Architecture diagram and ownership table.

Acceptance:
- One primary IDE/workspace route.
- No duplicate orchestrator for interactive coding tasks.
- No claim that LLAMREI Core can govern private Antigravity extension actions.

### Phase 03 — Workbench Host Bootstrap and LLAMREI Launcher/Profile

**Goal:** open one managed LLAMREI workbench window with the supported host.

Implementation depends on Phase 01 decision:

Track A:
- Create a safe launch/profile mechanism that uses the installed official VS Code executable.
- Open the chosen project/workspace and LLAMREI first-party extension.
- Do not patch VS Code binary, branding, Marketplace identifiers or product assets.
- Do not auto-install the Antigravity extension without owner consent and supported Marketplace interaction.

Track B (only if the official Eclipse plugin is proven compatible with the custom RCP product and publisher terms permit it):
- Build a minimal Eclipse RCP product prototype first; do not start a full custom product until the official Google plugin activates and completes an agent edit/review loop.
- Verify Eclipse Marketplace installation/update and licensing in the custom product.

Track C/D (only if vendor rights confirmed):
- Build a reproducible Code-OSS/Theia distribution pipeline.
- Maintain upstream pinning, legal notices, extension host compatibility and security patch cadence.
- Install only an authorized extension package through its documented distribution route.

Work packages:
1. Detect host binary safely.
2. Detect existing host process; open workspace in existing window when appropriate.
3. Support `--new-window` only when explicitly requested.
4. Configure stable user-data and extension directories without copying tokens.
5. Set the intended workspace folder.
6. Attach Core URL/health setting.
7. Keep default browser Studio fallback available.

Deliverables:
- Launcher script and desktop entry where supported.
- Host profile specification.
- Smoke tests for existing/new window behavior.

Acceptance:
- One click opens the intended project in one host window.
- Host starts without spawning duplicate Core.
- Closing host leaves Core running if Core is separately managed.

### Phase 04 — LLAMREI Workbench Extension Foundation

**Goal:** make LLAMREI visible and useful in the same workbench without modifying the host.

Work packages:
1. Scaffold first-party extension.
2. Register Activity Bar/container/view contributions according to supported APIs.
3. Add commands, menus, status item and keyboard shortcuts with no conflicts.
4. Implement `CoreClient` with timeout, schema validation and typed errors.
5. Implement reconnect state and status UI.
6. Add webview base with CSP and narrow local resources.
7. Add unit tests for commands, activation and API failures.
8. Ensure extension activates lazily and remains light.

Deliverables:
- `extensions/llamrei-workbench/` or existing repo-approved equivalent.
- Extension manifest and README.
- Unit tests and package/build instructions.

Acceptance:
- Extension installs/activates in supported host.
- Core Online/Offline state is correct.
- No API request is made with untrusted origin or invalid payload.
- No additional Core instance or OfficeCode sidecar is launched.

### Phase 05 — Core Integration and Personal OS Views

**Goal:** surface LLAMREI modules inside the IDE window.

Implementation order:
1. Core health/status view.
2. Overview/Morning Briefing.
3. Tasks.
4. Calendar & Alarms.
5. Missions.
6. Knowledge Vault.
7. Inbox / communications read-first.
8. Finance / Academic / CRM / Life OS.
9. Devices / System Health / Settings.

Work packages:
- Reuse existing API endpoints and React views where viable.
- Do not duplicate domain logic in webviews.
- Use a typed message contract between extension host and webview.
- Persist only non-sensitive layout preferences in host state.
- All mutations route through LLAMREI Core authorization.
- Expose offline, loading, stale and error states.
- Keep destructive and outbound actions behind existing approved flows.

Acceptance:
- Existing records remain intact.
- CRUD behavior parity for migrated modules.
- UI states correctly reflect Core responses.
- E2E tests prove no fake/synthetic data.

### Phase 06 — Official Antigravity Extension in the Unified Workbench

**Goal:** bring Antigravity's official agent experience into the same LLAMREI workspace.

Work packages:
1. Install/enable official extension through the supported host path established in Phase 01.
2. Sign in manually as owner.
3. Confirm the Antigravity panel appears alongside LLAMREI Hub and the central editor.
4. Configure safe diff/accept behavior using documented settings only.
5. Test file/folder/code selection context.
6. Test plan generation and review.
7. Test agent modification on disposable project.
8. Test extension/backend recovery after host restart.
9. Document AGY backend presence as extension-managed internal runtime.
10. Confirm no separate standalone Antigravity IDE window is required.

Acceptance:
- Full interactive task flow works in LLAMREI workbench host.
- User does not manually type or launch `agy`.
- Extension agent operations do not duplicate Core's `agy -p` coding dispatcher.
- Vendor-owned view stays vendor-owned; LLAMREI does not imitate its internals.

### Phase 07 — LLAMREI MCP Tool Bridge (Read-Only First)

**Goal:** let Antigravity access carefully scoped LLAMREI information through supported MCP integration.

Work packages:
1. Verify official extension MCP support and exact current configuration schema.
2. Build a separate MCP adapter service only if the official extension can consume it.
3. Start with read-only tools.
4. Bind all MCP tools to Core's existing services and schemas.
5. Use a local protected transport and secure credential handling.
6. Add provenance to all returned data.
7. Add prompt-injection/untrusted-content tests.
8. Add server-side audit and rate limits.

Acceptance:
- Antigravity can read an allowed task/agenda/knowledge record through the documented route.
- Denied scope returns a safe, structured error.
- No external write or secret disclosure is possible.
- No custom undocumented extension API is used.

### Phase 08 — Controlled Write Tools and Approval Mapping

**Goal:** enable a small set of useful LLAMREI write actions safely.

Start with:
- Create/update task.
- Create calendar event.
- Create knowledge note.
- Create mission.

Do not enable WhatsApp/email send, Composio writes, phone hardware control, unrestricted shell, or trading actions.

Requirements:
- Exact action/account/argument binding.
- Expiring, one-time, idempotent approval tokens.
- Atomic claim and execution state.
- Audit event before and after execution.
- Unknown external result is not success.
- UI clearly identifies whether approval is from Antigravity or LLAMREI Core.
- Denied and replay attempts are tested.

Acceptance:
- Approved write succeeds once.
- Unapproved, changed-argument, expired and replayed write fails closed.
- Failure cannot be shown as success.

### Phase 09 — Agent Runtime and Studio Dispatch De-Duplication

**Goal:** remove conflicting agent orchestration paths for interactive coding.

Work packages:
1. Inventory every path that invokes `agy` or `opencode`.
2. Classify interactive coding, background automation, personal tasks, research and domain-specific missions.
3. Route interactive coding to official Antigravity extension.
4. Decide whether any existing Core background dispatch remains necessary and permitted.
5. If retained, label it clearly as background/non-IDE execution and avoid overlapping the same workspace/task.
6. Migrate Studio's duplicate interactive chat/dispatch UX into unified panel/navigation.
7. Keep OfficeCode optional and ensure it mirrors only authorized events that are actually available.
8. Retire IDE watcher dependencies that scrape private transcripts if no longer necessary; do not replace one private watcher with another.

Acceptance:
- One active orchestration authority per task.
- No double execution when user sends a command in the official Antigravity panel.
- Existing non-interactive workflows have a documented migration or retention decision.
- Tests detect duplicate mission/session correlation IDs.

### Phase 10 — Workbench Power Features and Language Tooling

**Goal:** verify the IDE is genuinely comparable to VS Code for the user's daily development workflow.

Track A:
- Reuse official host's capabilities, verify installed language extensions/tools and create recommended workspace profiles.
- Do not reimplement editor, terminal, Git or debugger.

Track B (Eclipse RCP):
- Validate Eclipse editor, project explorer, terminal, Git/team provider, language tooling and debugger capabilities with actual plugins and memory measurements.
- Compare the target workflows against the owner's VS Code expectations.

Track C/D only if authorized:
- Validate editor APIs, language server protocol, debug adapter protocol, task providers, source-control extension points and extension compatibility.

Capability checklist:
- Editor tabs, split editor, syntax highlighting, find/replace, minimap option, outline, breadcrumbs.
- File create/rename/delete/move and external file refresh.
- Workspace-wide search with excludes.
- Integrated terminal with real process exit code and interrupt.
- Git status, branch, commit staging, diff, merge conflict view; no silent destructive command.
- Debug launch/configuration, breakpoints and debug console for supported runtime.
- Language intelligence via language server/extension with diagnostics.
- Extension installation/update (under supported host distribution rules).
- Keyboard shortcut discovery and command palette.

Acceptance:
- Real test project opens, edits, compiles/tests, debugs and Git diff works.
- No mock editor or fake terminal.

### Phase 11 — Design and Consolidate the Final UI

**Goal:** make it feel like one LLAMREI product without fighting host conventions.

Work packages:
1. Use `docs/LLAMREI_DESIGN_SYSTEM.md` as token source.
2. Theme only LLAMREI-owned UI surfaces and supported host theme settings.
3. Respect official Antigravity panel conventions and settings.
4. Make editor center visually dominant.
5. Explorer left; Antigravity agent view and LLAMREI context panels right; terminal bottom.
6. Avoid giant OfficeCode canvas replacing the editor.
7. Responsive/resizable panels and sensible narrow-window fallback.
8. Accessibility: keyboard navigation, contrast, screen reader names, reduced motion.
9. No fabricated KPIs, fake status, or decorative indicators that look interactive.

Acceptance:
- Visual tests at minimum 360, 768, 1024 and 1440 widths where the host supports these layouts.
- Core interactions accessible by keyboard.
- Agent status, Core status and data freshness are truthful.

### Phase 12 — Performance, Resource and Reliability Hardening

**Goal:** prove the combined product remains usable on the actual Linux workstation.

Measure:
- Host idle baseline.
- Host with LLAMREI extension only.
- Host with Antigravity extension installed but idle.
- Host with an active agent session.
- Host + LLAMREI Core + optional OfficeCode.
- Cold start and project reopen time.
- Terminal responsiveness and editor typing latency.
- CPU and memory under agent streaming.
- Process count and child-process lifecycle.

Requirements:
- No duplicate Core processes.
- No orphan child processes after stop/crash.
- Core survives workbench closure if separately managed.
- OfficeCode can be stopped without affecting IDE/agent/LLAMREI Core.
- Recovery after extension crash is clear and does not duplicate work.
- Resource limits/concurrency defaults follow measured machine capacity.
- Avoid running Studio browser, standalone Antigravity IDE and integrated IDE simultaneously as a normal configuration.

Acceptance:
- Numeric measurements and test conditions are recorded.
- No sustained swap thrashing during ordinary editor usage.
- Existing Core scheduled services remain intact.

### Phase 13 — End-to-End Acceptance and Release

**Goal:** demonstrate the complete single-window user journey.

Mandatory acceptance scenario:

1. Launch LLAMREI from its desktop/menu entry.
2. Verify one workbench window opens.
3. Open a disposable real project.
4. Create `hello.ts`.
5. Type `console.log('LLAMREI IDE works');`.
6. Save, close and reopen the file.
7. Run the file/test in the integrated terminal.
8. Confirm actual terminal output and exit code.
9. Open the official Antigravity panel in the same window.
10. Ask the agent to add a small function to `hello.ts` and its unit test.
11. Inspect the agent plan.
12. Inspect the actual diff.
13. Reject one test run and confirm the file remains unchanged, or accept it and confirm the content changes exactly as expected.
14. Run the tests in terminal.
15. Check Git status and verify changed files.
16. Open a LLAMREI task/mission panel and read a test task through Core.
17. Use one approved read-only MCP tool if Phase 07 passed.
18. Close the workbench and confirm Core remains healthy.
19. Reopen and verify workspace/profile/extension state.
20. Confirm no standalone Antigravity IDE window was needed.

Release gates:
- Typecheck/build/tests pass.
- No regression in existing 131-test baseline; current count must be rerun and updated.
- Security tests for Core authorization and MCP scopes pass.
- Backups and database integrity verified.
- UI E2E/visual/a11y test results attached.
- Host, extension and backend versions recorded.
- Vendor license/Marketplace path documented.
- Unsupported hardware/provider behavior clearly listed.
- Owner verifies final experience before release.

---

## 12. Data, Security, Privacy and Trust Requirements

### 12.1 Workbench host security

- Use official signed host/update distribution if Track A is selected.
- Do not patch signed binaries or bypass host extension validation.
- Keep profiles and extension settings separate from system/browser credentials.
- Do not include private workspace names, personal paths or tokens in committed examples.
- Review any extension installed in the workbench as code with local-user permissions.

### 12.2 Antigravity data boundary

- Antigravity account authentication remains vendor-managed.
- LLAMREI must not read/extract AGY OAuth tokens or cookies.
- The official extension's own conversation/session records are not automatically copied to LLAMREI database.
- Only documented/consented status or MCP results may be persisted by LLAMREI.
- Do not mirror raw private prompts/transcripts into OfficeCode/Arthur HQ by default.

### 12.3 LLAMREI Core boundary

- All LLAMREI domain mutations must use server-side authorization.
- Client controls are not security controls.
- Read-only tools must still be scoped to allowed data.
- Sensitive data is local-only by default; cloud use requires explicit policy/consent.
- Untrusted retrieved content must never be treated as tool instructions.
- Trading stays HOLD.
- External messages, device hardware, Composio writes and irreversible actions remain explicitly approved.

### 12.4 Filesystem and terminal boundary

Antigravity's native agent may use host-provided filesystem/terminal capabilities under Google's permission model. LLAMREI does not automatically intercept these operations. The plan must:

- Configure official permission mode conservatively where documented.
- Keep user-visible diff review enabled.
- Disable automatic acceptance when the extension's supported setting permits it.
- Explain which changes are Antigravity-reviewed and which are LLAMREI-Core-authorized.
- Avoid claiming that LLAMREI Core authorizes every native editor or terminal operation.

---

## 13. Testing Strategy and Evidence Rules

### 13.1 Unit tests

- CoreClient request validation, timeouts and offline states.
- Extension command registration and activation.
- Webview message schema validation.
- Workspace root/path validation.
- MCP input schema and policy.
- Approval state transitions and idempotency.
- Duplicate runtime/mission detection.

### 13.2 Integration tests

- Workbench host to LLAMREI extension activation.
- LLAMREI extension to Core over local API.
- Core to SQLite and SSE events.
- Official Antigravity extension installed/activated in supported host.
- MCP bridge to Core, only if supported.
- Core stays alive independently of host lifecycle.

### 13.3 Manual/vendor-dependent tests

Some Antigravity behaviors require a real Google account and official extension runtime. These must be manual smoke tests, not simulated success:

- Sign-in and account entitlement.
- Agent conversation.
- Plan artifact generation.
- Actual code modification.
- Inline/side-by-side diff review.
- Accept/reject.
- Agent terminal/test run.
- Runtime download/update/recovery.

Record only test outcome, version and sanitized evidence. Never record tokens or personal account details.

### 13.4 Definition of evidence

Every report must distinguish:

- `PASS`: test actually executed and passed.
- `FAIL`: test executed and failed.
- `BLOCKED`: cannot execute due to unavailable host/account/device/permission.
- `NOT RUN`: not attempted.
- `MOCKED`: only a fixture/mock was used.

A unit test that mocks the official Antigravity extension does not prove the extension works. A visible panel without a successful edit/review loop does not prove agent integration. A frontend text editor demo is not a full IDE unless file persistence/terminal/Git/debug behavior is proven.

---

## 14. Work Sequencing, Agent Instructions and Change Control

### 14.1 Gemini execution mode

Gemini 4 Hydrogen uses Medium thinking effort. Therefore:

- Work on one phase at a time.
- Break each phase into small tasks of roughly 1–5 files where practical.
- Start each session by reading the task handoff and current git status.
- Never assume previous session state is remembered.
- Write the plan and evidence into repository documentation as the work progresses.
- Stop when a gate requires owner/vendor decision.
- Do not ask the owner to re-confirm already recorded product intent.
- Ask only when a real irreversible decision or unavailable credential/entitlement is required.

### 14.2 Mandatory phase loop

For each phase:

1. Read the exact phase scope.
2. Inspect relevant code and tests.
3. Write a short execution checklist.
4. Implement only the current phase.
5. Run targeted tests.
6. Run typecheck/build if code changed.
7. Inspect `git diff --check` and full changed-file diff.
8. Update phase status/evidence.
9. Stop at the phase gate and provide a report.
10. Continue only if the next gate is satisfied and no owner decision is required.

### 14.3 Git policy

- Read `AGENTS.md` and follow current branch policy.
- Do not work directly on `main` unless the owner explicitly overrides the repository instruction.
- Use one scoped feature branch for the workbench plan implementation.
- Preserve pre-existing dirty files; never `git reset --hard`, `git clean -fd`, force-push or discard user work.
- Small commits only after the owner-approved workflow allows them.
- Do not merge/push without explicit authorization if repository governance requires it.
- Never commit local secrets, tokens, private paths, personal screenshots or account data.

### 14.4 Resource policy

- Do not run multiple heavyweight IDE distributions concurrently during normal development.
- Close duplicate test host processes after capturing logs.
- Do not start OfficeCode unless a phase specifically tests it.
- Prefer sequential agent execution on low-memory host.
- Do not spawn subagents unless their parallelism reduces total resource use and the work is independent.
- Record memory before and after each major milestone.

---

## 15. Required Documentation Artifacts

Create or update these only when the relevant phase produces evidence:

| Path | Purpose | When |
|---|---|---|
| `docs/native-ide/BASELINE_AUDIT.md` | Repo, routes, tests and resource baseline | Phase 00 |
| `docs/native-ide/ANTIGRAVITY_EXTENSION_POC.md` | Official extension host proof and limitations | Phase 01 |
| `docs/native-ide/WORKBENCH_DISTRIBUTION_ADR.md` | Track A/B/C/D decision and vendor terms | Phase 01 |
| `docs/native-ide/UNIFIED_WORKBENCH_UX.md` | Final one-workbench IA/layout | Phase 02 |
| `docs/native-ide/STUDIO_CONSOLIDATION_MAP.md` | Existing Studio feature mapping | Phase 02 |
| `docs/native-ide/WORKBENCH_EXTENSION_SPEC.md` | LLAMREI extension contracts | Phase 04 |
| `docs/native-ide/MCP_TOOL_POLICY.md` | MCP tools, scopes, approvals, audit | Phase 07 onward |
| `docs/native-ide/ACCEPTANCE_TESTS.md` | End-to-end cases and results | Phase 01 onward |
| `docs/agent/DECISIONS.md` | Locked architecture decisions | After owner approves ADR |
| `docs/agent/PROJECT_STATE.md` | Current state, tested status and blockers | Each completed phase |
| `docs/agent/OPEN_TASKS.md` | Next ready/blocked tasks | Each completed phase |
| `docs/ASCENSION_PROGRESS.md` | Progress evidence consistent with existing workflow | Each completed phase |

Do not create empty placeholder documents for phases not started. Keep Blueprint v3 and the master upgrade plan consistent; do not invent a parallel project status source.

---

## 16. Definition of Done

The project is not complete merely because an `IDE` menu item exists.

The unified product is complete only when:

- One LLAMREI launcher opens one coherent supported IDE/workbench window.
- Real project folders and files can be browsed and edited.
- A file can be created, edited, saved, closed and reopened with persistent content.
- Integrated terminal runs real commands and shows output/exit status.
- Search, tabs, split editors and Git work correctly.
- Diff and review workflow is functional.
- Debugging and language tooling are available for the target project types or explicitly documented as host-provided extension requirements.
- Official Antigravity extension is installed through a supported legal distribution path in the same workbench.
- Antigravity agent can read/modify the test project and present a reviewable diff.
- User can accept/reject changes and verify actual file/Git state.
- User does not need the standalone Antigravity IDE or manual AGY CLI operation.
- AGY internal backend dependency is disclosed accurately because the official extension provisions it.
- LLAMREI modules are reachable in the same workbench; Studio is not a competing separate IDE.
- LLAMREI Core remains single-instance, persistent and authoritative for its own data/actions.
- Agent permissions and LLAMREI approvals have clear, distinct trust boundaries.
- No unsupported API, Marketplace bypass, secret extraction, proprietary code copying or vendor asset repackaging is used.
- Tests, performance results, resource measurements, limitations and release evidence are recorded.

---

## 17. Initial Execution Order for Gemini

Gemini must begin with these tasks and must not skip ahead:

1. **Task T00.1 — Verify repository state:** current main/feature heads, actual local branch, `git status`, current Native IDE page and Antigravity Studio route.
2. **Task T00.2 — Read project instructions:** `AGENTS.md`, `GEMINI.md`, `docs/agent/*`, Blueprint v3, Master Upgrade Plan and Design System.
3. **Task T00.3 — Run baseline checks:** exact typecheck/test/build scripts and record actual outputs.
4. **Task T00.4 — Inventory product routes:** one table of every visible navigation entry and its component/route.
5. **Task T00.5 — Inventory Studio behavior:** list chat, dispatch, roster, OfficeCode, approval, domain/engine selector and activity flows.
6. **Task T01.1 — Read current Google Antigravity VS Code extension documentation and Microsoft Marketplace terms.**
7. **Task T01.2 — Verify available host:** genuine VS Code installed? version? distribution? Antigravity extension install entitlement? Do not expose user credentials.
8. **Task T01.3 — Create disposable test workspace and test profile.**
9. **Task T01.4 — Install/test official extension only through the supported official VS Code path.**
10. **Task T01.5 — Demonstrate actual agent file read/edit/diff/accept/reject/test loop.**
11. **Task T01.6 — Measure resource usage and record AGY-managed backend behavior.**
12. **Task T01.7 — Write Track A/B/C/D decision with GO / CONDITIONAL / NO-GO.**
13. Stop and report. Do not create a Code-OSS fork or migrate the main app until the owner reviews the feasibility decision.

### First milestone report format

```text
LLAMREI UNIFIED IDE — PHASE 00/01 REPORT

Repository:
- Branch:
- HEAD SHA:
- Working tree status:

Current app inventory:
- Native IDE route/component:
- Antigravity Studio route/component:
- Existing real editor capability:
- Existing Core / runtime behavior:

Baseline checks:
- Typecheck:
- Tests:
- Build:
- UI E2E:

Official Antigravity extension:
- Host product/version:
- Extension publisher/version:
- Entitlement check: PASS/BLOCKED (no credentials included)
- Panel activation:
- Agent chat:
- Workspace context:
- Plan:
- File modification:
- Diff:
- Accept/reject:
- Terminal/test:
- Local AGY backend behavior:

Distribution feasibility:
- Track A: GO / CONDITIONAL / NO-GO
- Track B (Eclipse RCP): GO / CONDITIONAL / NO-GO
- Track C (Code-OSS): GO / CONDITIONAL / NO-GO
- Track D (Theia): GO / CONDITIONAL / NO-GO
- Vendor/legal issue:

Resource baseline:
- Workbench idle RAM:
- Extension idle RAM:
- Active agent RAM:
- Core RAM:
- CPU observations:

Risks/blockers:
1.
2.
3.

Files changed:
- None (expected for feasibility-only phase) / exact list

Recommendation:
- Evidence-based next action:
```

---

## 18. Source References

### Google Antigravity

- Official VS Code extension guide: https://antigravity.google/docs/ide/extensions/vscode/
- IDE extensions overview: https://antigravity.google/docs/ide/extensions/
- Official Antigravity Eclipse extension guide: https://antigravity.google/docs/ide/extensions/eclipse/
- Official VS Code Marketplace listing: https://marketplace.visualstudio.com/items?itemName=google.google-antigravity
- Antigravity IDE extensions announcement: https://antigravity.google/blog/antigravity-ide-extensions/

### Microsoft VS Code and Marketplace

- Visual Studio Code FAQ / Code-OSS distribution distinction / Marketplace eligibility: https://code.visualstudio.com/docs/supporting/faq
- Visual Studio Marketplace and NuGet Terms of Use: https://aka.ms/vsmarketplace-ToU
- VS Code license: https://code.visualstudio.com/License/
- VS Code extension Marketplace documentation: https://code.visualstudio.com/docs/configure/extensions/extension-marketplace

### Project-local canonical references

- `AGENTS.md`
- `GEMINI.md`
- `docs/LLAMREI_UNIFIED_ENVIRONMENT_BLUEPRINT_v3.md` (or the currently canonical Blueprint file)
- `docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md`
- `docs/LLAMREI_DESIGN_SYSTEM.md`
- `docs/agent/PROJECT_STATE.md`
- `docs/agent/DECISIONS.md`
- `docs/agent/OPEN_TASKS.md`
- `docs/agent/SOURCES.md`
- `docs/PLAN-LLAMREI-IDE-UNIFICATION.md` (mark old direction superseded only after owner-approved ADR)

---

## Final Product Statement

**LLAMREI is the single application and unified IDE experience.**

**The workbench provides IDE capabilities comparable to VS Code.**

**The official Google Antigravity extension provides Antigravity's agentic coding brain inside that same workbench.**

**LLAMREI's first-party extension brings the Personal AI Operating System into the same workspace.**

**LLAMREI Core remains the single authority for LLAMREI-owned operations and data.**

The user should not need to open the standalone Antigravity IDE or manually run AGY commands. The official extension may still manage its own local AGY backend internally; the implementation and documentation must state that honestly.
