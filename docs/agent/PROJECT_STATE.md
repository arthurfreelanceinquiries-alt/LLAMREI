# Project State — LLAMREI Command Hub & Antigravity Studio

Last verified: 2026-12-11
Branch: `feat/antigravity-studio` (branched from `main` at `a57f3d6`, `Merge pull request #7 ... ascension/phase-07`)
Obsidian Second Brain: `~/Documents/ArthurHQ/projects/llamrei-command-hub.md`

## Architecture & Live Services

- **LLAMREI Server & UI:** `/home/arthurreezan/Documents/Proyek-AI/LLAMREI`
  - API & built UI bound to loopback `127.0.0.1:4321` (`server/index.ts`, SQLite DB + encrypted secret vault).
  - Vite dev UI on `:5173` via `scripts/dev.mjs` / `start-llamrei.sh`.
- **OfficeCode Sidecar (Upstream-Clean Visual Floor):** `/home/arthurreezan/Documents/Proyek-AI/OfficeCode`
  - Separate clean upstream clone of `ReBioNC/OfficeCode` (`git status --short` empty).
  - Spawned by `startOfficeCodeProcess()` in `server/services/officecode-bridge.service.ts` on `127.0.0.1:8787` with `OFFICECODE_MIRROR_ONLY=1` (`mirrorOnly: true` renders 6-room Studio `1440×1140`: Library, Planning, Focus & Review, Code Workspace, Lobby / Reception, Lounge / Coffee).
  - Note: `hermes-gateway` runs its own separate OfficeCode child process on a dynamic port; never terminate Hermes's child when managing `:8787`.

## Implemented Components (Verified 2026-12-11)

1. **Antigravity Studio (F0–F6):**
   - Domain containment (`server/ai/domain-registry.ts`): maps `personal`, `skripsi`, `lk-feb`, `kuliah`, `platform`, `trading` (`HOLD` blocked unless explicit `confirmTradingHold: true`) and scopes `--add-dir` + `LLAMREI_ALLOWED_DIRS`. Matched by extended hook guard at `~/.gemini/config/plugins/arthur-hq/{hooks.json,scripts/safety_guard.py}`.
   - Team Roster (`server/services/agent-roster.service.ts`, `src/components/TeamRoster.tsx`): 4 canonical agents (`llamrei`, `researcher`, `skripsi-specialist`, `independent-auditor`) covering all 20 `agency-*` skills.
   - Team Dispatch (`server/services/agent-dispatch.service.ts`, `POST /api/agent/dispatch`, `src/components/studio/StudioView.tsx`): RAM safety gate (`<400 MB` halt, `<600 MB` sequential, `>=600 MB` max 2 parallel), 3-iteration `[AUDIT_VERDICT]` circuit breaker, redacted 4-turn `[RECENT STUDIO CONTEXT]`, dynamic `model_used` attribution (`antigravity_cli/llamrei`, `opencode_cli/llamrei`, `hybrid_cli/llamrei`, `local/ram-gate`), explicit `confirmTradingHold` opt-in, and `@llamrei` (`role: 'planner'`, `activity: 'delegating'`) coordinator session with worker `parentSessionId`.
2. **OfficeCode Embed & Lifecycle Hardening (`server/services/officecode-bridge.service.ts`):**
   - Same-origin proxy `/api/officecode/ui/?embed=llamrei` with theme sync (`tactical`, `hybrid`, `obsidian`, `bento`, `light`) and `Samping` / `Stage Lebar` layouts (`src/components/OfficePanel.tsx`).
   - Responsive `LLAMREI_EMBED_CSS` hides `.activity-divider` to avoid 6px grid collapse, stacks `Activity center` below the floor below `760px`, and wraps `.room-controls` cleanly so all 7 rooms stay visible.
   - `getConfiguredUrl()` isolates `NODE_TEST_CONTEXT` runs (unless explicit test override) so `npm test` does not pollute live `:8787`.
   - `handleLlamreiPrompt` passes `sessionId: mirrorSessionId` + `manageMirrorLifecycle: false` into CLI runners, emits `thinking` immediately, and guarantees cleanup via `finally`.
3. **Hybrid Dual-Engine `$0` (`antigravity_cli` + Verified-Free `opencode_cli`):**
   - Shared CLI helper: `server/ai/cli-shared.ts` (secret env stripping, prompt formatting, `<llamrei_tool_call>` parsing, safe streaming delta flusher, OfficeCode mirror emitters).
   - Antigravity CLI runner: `server/ai/antigravity-cli.ts` (`agy v1.5.29`, `--output-format stream-json`, `--print-timeout 150s`).
   - OpenCode CLI runner: `server/ai/opencode-cli.ts` (`opencode v2.5.1` using resident `opencode.exe serve --service` daemon), `normalizeOpenCodeModelId()` allows only bare/`opencode/*` IDs (blocks custom routers like `9router/*`), verifies `$0` price against `https://opencode.ai/zen/v1/models`, uses read-only `plan` agent + empty temp cwd for Chat/`independent-auditor`, and rejects `step_finish.cost > 0` (`unexpected_cost`).
   - Live LLAMREI SQLite settings set via `PATCH /api/settings`: `ai_provider: 'auto'`, `allow_antigravity_cli_fallback: true`, `allow_opencode_cli_fallback: true`, `opencode_model: 'big-pickle'`, `antigravity_agent: 'llamrei'`. `Dispatch Tim` UI exposes `Engine` selector (`auto`, `antigravity_cli`, `opencode_cli`).
4. **Safe Desktop Web Launch Tool (`open_web_url`):**
   - Declared in `server/ai/tool-registry.ts` (`mode: 'approval'`) and implemented in `server/services/llamrei-agent.service.ts` (`resolveSafeWebLaunchUrl`, strict `https://` + YouTube/Google query only, Approval Card -> detached `xdg-open` without shell).

## Latest Verification Evidence (2026-12-11)

- `npm run typecheck`: PASS (`0` errors).
- `npm test`: **107/107 PASS** (`0` fail, `0` skipped).
- `npm run build`: PASS (`vite build`).
- `node scripts/e2e-browser-check.mjs --url http://127.0.0.1:4321 --skip-sse-check`: PASS earlier on pre-fix build (`ok: true`, `consoleErrors: []`, `pageErrors: []`; live `:4321` server not running during final post-fix pass).
- Headless Brave CDP layout probe (`1366×768`): `mirrorOnly: true`, `1440×1140` expanded canvas, `ccRect.width = 618`, `rcScrollW === rcClientW === 618`, `loungeVisible: true`.
- `git -C /home/arthurreezan/Documents/Proyek-AI/OfficeCode status --short`: clean; `hermes-gateway`: `active`.

## Branch & Backup Notice

Scoped commits live on `feat/antigravity-studio` (branched from `main` at `a57f3d6`; `.agents/teamwork/` scratch and stray `LLAMREI` symlink removed). Pushing or merging into `main` awaits Arthur's explicit instruction. Backup files exist at `~/.hermes/config.yaml.bak.20261211T055614Z`, `~/.gemini/config/plugins/arthur-hq/hooks.json.bak.20261211T063053Z`, `~/.gemini/config/plugins/arthur-hq/scripts/safety_guard.py.bak.20261211T063053Z`.
