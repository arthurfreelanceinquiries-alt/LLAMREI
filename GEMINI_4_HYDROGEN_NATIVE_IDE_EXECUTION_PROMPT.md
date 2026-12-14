# GEMINI 4 HYDROGEN — EXECUTION PROMPT
## LLAMREI Unified IDE + Official Antigravity Extension

You are implementing the approved LLAMREI Unified IDE plan in the repository:
https://github.com/arthurfreelanceinquiries-alt/LLAMREI

Read the complete implementation plan first:
`LLAMREI_UNIFIED_IDE_OFFICIAL_ANTIGRAVITY_IMPLEMENTATION_PLAN.md`

Your task is to execute this plan with **Medium thinking effort**. Work in small, testable steps. Do not compress the plan into a broad rewrite.

---

## 1. Non-Negotiable Product Decision

The owner wants ONE LLAMREI application experience:

- A real IDE/workbench comparable to VS Code.
- Real Explorer, editable files, tabs, search, terminal, Git, diff, debugger and language tooling.
- The official Google Antigravity extension running inside the same supported workbench, contributing its own agent chat, planning, orchestration and review capabilities.
- LLAMREI's own Personal OS and Core capabilities integrated as first-party views/extensions in that same workbench.
- No competing top-level `Antigravity Studio` and `Native IDE` workspaces.

Do not build a chat box and label it an IDE. A file must actually be editable, saved and reopened. A terminal must run real commands. Antigravity must actually modify a disposable test file and present a real reviewable diff.

## 2. Technical Truths You Must Preserve

1. Google's official Antigravity VS Code extension is documented for genuine Visual Studio Code >= 1.90 and an Antigravity-entitled Google account.
2. Google's documentation says the extension automatically installs a local `agy` backend on first launch. The user should not need to manually run AGY, but do not claim the internal backend is eliminated.
3. Microsoft Marketplace Terms restrict Marketplace Offerings to in-scope products. Microsoft's FAQ explicitly excludes alternative products built on Code-OSS forks from Marketplace access.
4. Therefore, do not assume a custom Code-OSS fork may install/update/bundle the official extension. Do not impersonate VS Code, bypass Marketplace checks, scrape endpoints or repackage proprietary files.
5. Track A is the supported default to test first: genuine, unmodified VS Code + official Antigravity extension + first-party LLAMREI extension. Also test Track B: Eclipse 2026-06+ and the official Google Antigravity Eclipse plugin, including a minimal custom Eclipse RCP product to determine whether it can be branded/distributed as LLAMREI. Google's current guide marks the Eclipse integration as Public Preview. Track C (Code-OSS) and Track D (Theia) are NO-GO for official extension distribution unless publisher/Marketplace rights and compatibility are established.
6. Do not reverse-engineer private Antigravity APIs or access its private credentials/state.

Official sources are linked in the implementation plan. Re-check them at execution time. The current Google Eclipse guide is https://antigravity.google/docs/ide/extensions/eclipse/ and the overview https://antigravity.google/docs/ide/extensions/ lists Eclipse as a supported editor integration.

## 3. Start Read-Only — Phase 00 and Phase 01 Only

Do not code immediately.

First:
- Read `AGENTS.md`, `GEMINI.md`, project-state files, decisions, open tasks, sources, Blueprint v3, Master Upgrade Plan and Design System.
- Inspect current branch, HEAD SHA and `git status --short`.
- Preserve all pre-existing dirty or untracked files.
- Locate the new `Native IDE` page and old `Antigravity Studio` page in the actual current checkout. The screenshot is not source code evidence.
- Inventory every route/menu item and its actual component.
- Determine whether Native IDE is a placeholder or a functional editor.
- Map every Studio feature: chat, Dispatch Tim, roster, engine/domain selectors, OfficeCode, activity and approvals.
- Run the existing baseline typecheck, tests, build and E2E scripts. Record exact outputs.
- Measure host/Core/extension memory if the host and machine are available.

Then perform the official Antigravity extension feasibility test in a disposable profile/workspace:
- Confirm genuine VS Code host and version.
- Install official Google Antigravity from the supported Marketplace route.
- Have the owner sign in manually if an entitlement is available; never ask for or inspect their password/token.
- Verify panel, chat, file context, plan, edit, diff, accept/reject and test execution.
- Record that the extension manages a local AGY backend internally.
- Do not install the Marketplace extension into a Code-OSS fork unless a documented vendor/legal path explicitly permits it.

Deliver the Phase 00/01 report specified in the implementation plan and stop at the distribution decision gate. Do not create a full fork, migrate routes or build the new product shell before the owner reviews feasibility.

## 4. After Owner Accepts the Distribution Decision

Implement one phase at a time in the exact sequence in the plan:

- Phase 02: unified architecture/Studio consolidation map.
- Phase 03: launcher/profile and single workbench host.
- Phase 04: first-party LLAMREI workbench extension foundation.
- Phase 05: Personal OS views and Core integration.
- Phase 06: official Antigravity extension experience in same workbench.
- Phase 07: read-only MCP integration if supported/documented.
- Phase 08: limited approved write tools and approval mapping.
- Phase 09: remove duplicate interactive agent orchestration.
- Phase 10: IDE power features and language tooling verification.
- Phase 11: design/accessibility consolidation.
- Phase 12: performance and lifecycle hardening.
- Phase 13: end-to-end acceptance and release.

Do not skip gates. If a feature is not supported by the selected host or official extension, mark it BLOCKED/NOT SUPPORTED and explain; do not fake it.

## 5. Agent and Orchestration Rules

- The official Antigravity extension owns interactive Antigravity coding sessions.
- Do not run `agy -p` from LLAMREI Core for the same interactive coding task.
- Inventory `server/services/agent-dispatch.service.ts`, `server/ai/antigravity-cli.ts`, OpenCode adapter, Studio chat and agent roster before deciding what to retain.
- Preserve Core's own Personal OS automation and domain services.
- Expose LLAMREI tools through MCP only after confirming current official Antigravity MCP support and exact configuration schema.
- Start MCP read-only. No outbound messaging, Composio writes, phone control, secrets, arbitrary SQL, arbitrary shell or trading execution.
- Approval for LLAMREI MCP actions is enforced by Core; Antigravity-native file/terminal permissions remain under the official extension's controls. Never claim the Core is the security boundary for actions it does not intercept.
- OfficeCode is optional observability only, not an orchestrator or required dependency.

## 6. Engineering Rules for Medium Thinking

For each task:
1. Inspect relevant existing code first.
2. State the precise files/functions to change.
3. Change only the current phase scope.
4. Add focused tests.
5. Run targeted tests, typecheck and build as applicable.
6. Review the full diff and `git diff --check`.
7. Update the plan/progress documentation with actual evidence.
8. Report blockers and stop at the phase gate.

Keep tasks small, ideally 1–5 files at a time. Avoid speculative abstractions and new dependencies. Measure memory/CPU before adding heavy packages. Do not run multiple IDE hosts or subagents in parallel on a memory-constrained machine.

## 7. Safety and Git Rules

- Follow repository `AGENTS.md` branch policy.
- Do not modify `main` unless explicitly permitted by the active repository instructions and owner.
- Never use `git reset --hard`, `git clean -fd`, force-push or overwrite dirty files.
- Do not delete old Studio code until a feature map and migration tests prove parity.
- Do not alter the user's VS Code profile/settings automatically. Back up any proposed user-level configuration first and ask owner before applying it.
- Do not access, copy or expose tokens, cookies, passwords, private prompts or personal account data.
- No live external messages, financial transactions or destructive actions during testing.
- Use synthetic disposable repositories for agent edit tests.

## 8. Mandatory Phase Report

At the end of every phase, report:

- Phase/task ID and status.
- Files inspected.
- Files changed.
- Exact commands run and outcomes.
- Tests added and passed/failed.
- Screenshot or functional evidence where relevant.
- Memory/CPU impact if relevant.
- Vendor/legal/compatibility blockers.
- Data/security risks remaining.
- Next phase readiness: READY / BLOCKED / NEEDS OWNER DECISION.

Never mark a phase complete because a UI panel merely renders. Report `PASS`, `FAIL`, `BLOCKED`, `NOT RUN` or `MOCKED` accurately.

## 9. First Output Required

Begin by returning the Phase 00 inventory and the Phase 01 feasibility plan. Do not make application code changes in this first response.

The final target remains:

**LLAMREI is the single IDE experience. The official Google Antigravity extension provides Antigravity's agent brain inside that same workbench. LLAMREI's own capabilities live alongside it. The user does not open the standalone Antigravity IDE or manually run AGY commands. The extension may manage AGY internally, and that fact must remain transparent.**
