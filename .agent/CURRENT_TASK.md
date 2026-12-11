# Current Task

Status: done
Issue: none
Branch: feat/antigravity-studio
Title: Antigravity Studio, OfficeCode 6-Room Mirror & Hybrid OpenCode Dual-Engine

## Objective

Antigravity Studio (F0–F6), embedded 6-room OfficeCode (`OFFICECODE_MIRROR_ONLY=1`), coordinator `@llamrei` planning choreography, `[RECENT STUDIO CONTEXT]`, Hybrid Dual-Engine `$0` failover (`antigravity_cli` -> `opencode_cli`), safe desktop `open_web_url` Approval Card, `trading` HOLD explicit opt-in guard, responsive Activity center CSS, and scoped commits on `feat/antigravity-studio` are complete and verified (`107/107` tests + `typecheck` + `build`).

## Scope

- See `docs/agent/PROJECT_STATE.md` and `docs/agent/OPEN_TASKS.md` before starting the next `[READY]` task or review/commit pass.

## Constraints

- Preserve all dirty working tree changes (`git status --short`); do not commit, push, reset, or clean unless Arthur explicitly approves.
- Keep `/home/arthurreezan/Documents/Proyek-AI/OfficeCode` 100% upstream-clean (`git status --short` empty).
- Never stop `hermes-gateway`'s separate OfficeCode child process when restarting `:8787`.

## Done When

- Next `[READY]` item selected from `docs/agent/OPEN_TASKS.md` or new objective confirmed by Arthur.
- Applicable `npm run typecheck`, `npm test`, `npm run build`, and Brave CDP checks pass after final edit.
