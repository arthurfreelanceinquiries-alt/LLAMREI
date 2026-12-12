# Project State — LLAMREI Command Hub & Antigravity Studio

Last verified: 2026-12-13
Branch: `feat/antigravity-studio` (branched from `main` at `a57f3d6`, `Merge pull request #7 ... ascension/phase-07`)
Obsidian Second Brain: `~/Documents/ArthurHQ/projects/llamrei-command-hub.md`

## Architecture & Live Services

- **LLAMREI Server & UI:** `/home/arthurreezan/Documents/Proyek-AI/LLAMREI`
  - API & built UI bound to loopback `127.0.0.1:4321` (`server/index.ts`, SQLite DB with migrations `001`–`015` + encrypted secret vault).
  - Vite dev UI on `:5173` via `scripts/dev.mjs` / `start-llamrei.sh`, production build split via `React.lazy` into `363.31 kB` (`110.24 kB` gzip) main chunk + per-view chunks (`1802` modules, `0` warnings).
- **OfficeCode Sidecar (Upstream-Clean Visual Floor):** `/home/arthurreezan/Documents/Proyek-AI/OfficeCode`
  - Separate clean upstream clone of `ReBioNC/OfficeCode` (`git status --short` empty).
  - Spawned by `startOfficeCodeProcess()` in `server/services/officecode-bridge.service.ts` on `127.0.0.1:8787` with `OFFICECODE_MIRROR_ONLY=1` (`mirrorOnly: true` renders 6-room Studio `1440×1140`).
  - Note: `hermes-gateway` runs its own separate OfficeCode child process on a dynamic port; never terminate Hermes's child when managing `:8787`.

## Implemented Components (Verified 2026-12-12)

1. **Antigravity Studio & Hybrid `$0` Engines (F0–F6):**
   - Domain containment (`server/ai/domain-registry.ts`): `personal`, `skripsi`, `lk-feb`, `kuliah`, `platform`, `trading` (`HOLD` blocked unless explicit `confirmTradingHold: true`).
   - 4 canonical agents (`llamrei`, `researcher`, `skripsi-specialist`, `independent-auditor`) with RAM concurrency safety gates, 3-iteration circuit breaker, `antigravity_cli` (`agy v1.5.29`), `$0`-verified `opencode_cli` (`opencode v2.5.1`), same-origin `/api/officecode/ui/?embed=llamrei` bridge, and Approval-Card-gated `open_web_url`.
2. **Phase 08 — Voice, Vision & Sandboxed Computer Use (`013_phase8_voice_vision.sql`):**
   - Default-deny `media_permissions` (`microphone`, `screen`, `camera`, `computer_use`) via `/api/media/*`; `MediaControlsDialog` directly syncs permission updates to `RightLlamreiDrawer` (`micOptedIn`), blocks `SpeechRecognition` when unpermitted, stops TTS on typing/submit/draft/dictation, auto-stops on revocation without stealing dialog focus, wraps `speechSynthesis.speak` in `try/catch`, and clears `TopCommandBar` active indicators on unmount.
   - Web Speech STT/TTS interruption telemetry (`p50`/`p95`) + local `whisper`/`piper` capability probe (`voice.ts`).
   - Bounded `<=512 KB` PNG/JPEG/WebP snapshot capture (`vision.ts`) with optional Knowledge Vault saving + reduced-motion `JarvisOrb` and visible top-bar indicators.
   - Strict public HTTPS-only SSRF-hardened preview (`computer-use.ts`, blocking loopback, RFC1918, CGNAT `100.64/10`, link-local + zone IDs, IPv6 ULA, NAT64 `64:ff9b::/96`, Teredo `2001::/32`, 6to4 `2002::/16`, DNS-rebinding lookups, embedded credentials, HTTP redirects, non-text MIME, streaming >256 KB, and O(N) HTML/PII redaction avoiding ReDoS) + `inspect_sandboxed_webpage` agent tool (hidden unless `computer_use` opted-in).
3. **Phase 09 — Life & Academic Verticals (`014_phase9_domains.sql`):**
   - **Trading Pro:** Deterministic `calculatePositionRisk`, positive entry/exit/SL/TP validation, equity curve SVG + table toggle, max drawdown, expectancy, `profitFactor` (`null` on zero loss), session breakdown, leading-whitespace-safe CSV formula neutralization on import/export, and `GET /api/journal/export/csv` download endpoint + UI trigger.
   - **Academic OS:** Chapters, deterministic APA 7th formatting, opt-in Crossref DOI lookup, unfabricated weighted GPA (`null` without graded rows), explicit integer/bounds checks on source `year`, course `credits` (`0..12`), and assignment `score`/`dueAt`.
   - **Personal Finance:** Strict separation between `livingLiquidBalance` and `is_trading_capital = 1`, strict non-empty `accountId` + calendar/timestamp validation (`occurredAt` -> 400 on invalid dates), monthly budgets, upcoming/paid/overdue bills.
   - **CRM, Life OS & Research/Document Intelligence:** Follow-ups linked to contacts with strict `followUpAt` validation, weekly/monthly `YYYY-MM-DD` calendar-verified reviews & metric logs (`HttpBadRequestError` 400/404), verifiable local/Crossref/arXiv queries, and hardened pure-Node ZIP XML `.docx` (corrupt/Zip64/`<=5 MB` bounded) + `.md`/`.csv`/`.txt`/`.json` + basic PDF text stream analysis (`/api/academic/*`, `/api/finance/*`, `/api/crm/*`, `/api/research/*`).
4. **Phase 10 — Always-On Host, Android Hardening & Privacy Diagnostics (`015_phase10_devices_host.sql`):**
   - Trusted device pairing with SHA-256 hashed one-time `ltok_` tokens, strict `X-Llamrei-Device-Id` + `X-Llamrei-Device-Token` enforcement across `/api/mobile-widget/snapshot`, `/api/mobile-widget/reconcile` (rejecting Bearer simulator/unregistered-device spoofing & arbitrary unregistered HTTP deviceIds while keeping `SAVEPOINT` batch rollback and local browser simulator isolation), `/api/mobile-widget/ack`, and immediate HTTP 403 revocation.
   - Android widgets (`LlamreiWidgetSync.kt`, `ExactAlarmReceiver.kt`, `MainActivity.kt`) scrubbed of hardcoded personal LAN/Tailscale IPs, requiring paired `deviceId`/`deviceToken` with synchronized outbox reads (`@Synchronized`), sending `X-Llamrei-Device-Id` + `X-Llamrei-Device-Token`, guarding unpaired remote acks, preserving outbox on 401/403 revocation, adding `goAsync()` boot recovery sync and `canScheduleExactAlarms()` diagnostics.
   - System Health (`GET /api/system/health`), collision-free `VACUUM INTO` SQLite backup (`POST /api/system/backup`), bounded (`<=100k` chars) PII redaction previewer (`POST /api/system/privacy/redact-preview`), `SystemHealthView`, `docs/deploy/llamrei-core.service.example`, and `docs/deploy/ALWAYS_ON_HOST.md`.
5. **Phase 11 — Legacy UI Cleanup, Error Handling, Code Splitting & CI:**
   - Migrated `IntegrationsHubView`, `ScheduledChatCenter`, `PhoneHubView`, `FocusedChatModal`, and `WaTagInboxView` to Obsidian semantic CSS tokens, `<Control>`/`<DialogPanel>`, and neutral defaults; added `try/catch` UI error handling across Phase 08–11 views and isolated TradingView embeds in a sandboxed `srcDoc` `<iframe>` to prevent main-window unmount exceptions.
   - Added `scripts/verify-backup-restore.mjs`, expanded `scripts/verify-ui-e2e.mjs` to 54 responsive overflow checks + interactive Phase 08 voice/revocation/focus/TTS/fault checks + 18-tab (workspace/topbar/sidebar/drawer) + `media_dialog` (`dialog[open]`) Light/Obsidian WCAG AA checks with canvas sRGB parsing, and `.github/workflows/ci.yml`.
6. **OfficeCode Motion Accuracy & Antigravity Desktop IDE Sync:**
   - Accelerated OfficeCode route speed and direct workstation entry via `rewriteOfficeCodeJs` without modifying upstream `OfficeCode`, purged stale transient queue hops on `finish`, eliminated `sess_main` approval ghost sessions in `llamrei-agent.service.ts`, and added read-only `server/services/antigravity-ide-watcher.service.ts` + `OfficePanel` IDE status badge to mirror Antigravity Desktop IDE + child subagents live.
7. **Opted-In Local Auto-Execution, `yt` Launch, Searchable Calendar Read & Atomic Delete + Undo:**
   - Added `ai_auto_execute_local_actions` toggle (`SettingsModal` + `ai-provider.service.ts`) auto-running safe local actions (`open_web_url`, `create_clickup_task`, `set_task_alarm_and_calendar`, `delete_calendar_and_alarms`, `auto_schedule_clickup_day`) when no untrusted external data (`sawUntrustedExternalData` / `contextAttachment`) entered the turn; expanded `open_web_url` shortcut triggers for `yt`/`youtube`.
   - Upgraded `list_calendar_and_alarms` with `search`/`includeDisabled`/`limit` and `< 2800`-char JSON payload budgeting so `alarms` never truncate mid-response; added atomic `SAVEPOINT`-backed `deleteCalendarAndAlarms` + `restoreDeletedCalendarAndAlarms`, `delete_calendar_and_alarms` agent tool + Approval/Undo card support (`StudioView`, `RightLlamreiDrawer`), `DELETE /api/calendar-alarms/{events,alarms}/:id`, and inline-confirm delete buttons in `InteractiveVisualCalendar` and `AlarmCenter`.
8. **Planning Drafts:**
   - Recorded `docs/PLAN-LLAMREI-IDE-UNIFICATION.md` (`DRAFT PLAN` — not yet executed) exploring embedding `:4321` inside a Graphite-themed Antigravity IDE extension without Brave/Vite overhead.

## Latest Verification Evidence (2026-12-13, Node dev host)

- `npm run typecheck`: PASS (`0` errors).
- `LLAMREI_DB_PATH=:memory: LLAMREI_DISABLE_LIBSECRET=1 npm test`: **131/131 PASS** (`0` fail, `0` skipped, ~33.6 s).
- `npm run build`: PASS (`dist/assets/index-*.js` = `363.31 kB` / `110.24 kB` gzip; `1802` modules; `0` bundle warnings).
- `node scripts/verify-backup-restore.mjs`: PASS (`15` migrations, `757,760` byte backup, restored `integrity_check=ok`, `foreignKeyViolations=0`).
- Android Kotlin & APK build (`./gradlew compileDebugKotlin assembleDebug --offline --no-daemon` with Java 21 + Android SDK 35): PASS (`BUILD SUCCESSFUL`).
- Headless Brave CDP against live loopback server (`scripts/verify-ui-e2e.mjs` & `scripts/e2e-browser-check.mjs`): PASS (`ok: true`, `18` tabs visited, `responsiveOverflowCount=0` across `54` checks, `0` WCAG AA contrast violations across all `18` tabs + `media_dialog` in Obsidian `>=5.34:1` and Light `>=4.76:1`, `phase08Interactive` 9/9 checks true, `studioDom` + `themeSync` + `sseLifecycle` verified, `consoleErrors=[]`, `pageErrors=[]`, `externalWidgetWarnings=[]`).
- `git -C /home/arthurreezan/Documents/Proyek-AI/OfficeCode status --short`: clean (`0` files).
- **Blocked / Unverified External & Hardware Items:** Tauri 2 Rust binary compilation (`cargo`/`rustc` absent), native `whisper`/`piper` speech binaries (`absent`), target-hardware performance & screen-reader QA, physical Android handset testing (boot, Doze, OS exact-alarm revocation, NectarLink/Tailscale end-to-end), and live paid/OAuth provider calls.
