# Current Task

Status: done
Issue: none
Branch: feat/antigravity-studio
Title: LLAMREI Native IDE — Phase 00–06 & 08 Workbench Delivery

## Objective

Delivered Phase 00 (`ADR-001`, Blueprint/Plan/handoff reconciliation), Phase 01 (`docs/PLAN-NATIVE-IDE-PHASE-01-POC.md`, `ADR-002` Lightweight Native Workbench), Core IDE backend + `agy acp` adapter (`/api/ide/*`, `server/ai/antigravity-acp.ts`), and lazy-loaded `IdeWorkbenchView.tsx` with pure-JS CodeMirror 6, verified with `typecheck` PASS, `139/139` tests PASS, `npm run build` PASS (`368.79 kB` main chunk), and `verify-backup-restore.mjs` PASS (`16` migrations).

## Scope

- See `docs/agent/PROJECT_STATE.md` and `docs/agent/OPEN_TASKS.md` before starting the next `[READY]` task or review/commit pass.

## Constraints

- Preserve all dirty working tree changes (`git status --short`); do not commit, push, reset, or clean unless Arthur explicitly approves.
- Keep `/home/arthurreezan/Documents/Proyek-AI/OfficeCode` 100% upstream-clean (`git status --short` empty).
- Never stop `hermes-gateway`'s separate OfficeCode child process when restarting `:8787`.

## Done When

- Phase 00–06 & 08 Native IDE Workbench deliverables verified and ready for owner review / scoped commits on `feat/antigravity-studio`.
- Applicable `npm run typecheck`, `npm test`, `npm run build`, and `verify-backup-restore.mjs` pass after final edit.
