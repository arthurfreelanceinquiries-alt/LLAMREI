# Ascension progress

Baseline source: `7797785`. Work starts from `develop/llamrei-4` at `01c1263` on `ascension/phase-00-01`.

- [x] Phase 00 baseline audit and build/test evidence.
- [ ] Phase 01 centralized authority, privacy and execution reliability.
- [ ] Phase 02 design tokens and accessible UI primitives.
- [x] Phase 03 workspace redesign and local acceptance checks.
- [x] Phase 04 Cognitive Core and local acceptance checks.
- [x] Phase 05 Knowledge Vault and personal memory local acceptance.
- [x] Phase 06 Unified Inbox and Composio local acceptance.
- [x] Phase 07 Sentinel, Mission Control and Automation Studio local acceptance.
- [x] Phase 08 voice, vision and allowlisted workspace navigation local acceptance.
- [ ] Phase 09 Trading Pro, Academic OS, Finance, Life OS, CRM, research and document intelligence.
- [ ] Phase 10 Android companion, trusted devices and private host.
- [ ] Phase 11 packaging, performance, accessibility, CI and release review.

## Phase 00

The commit titled `docs(ascension): record Phase 00 baseline validation` records the [FR-01–81 and Phase 5 inventory](ASCENSION_BASELINE.md), test coverage, and open integration questions. Node 24.22.3 completed frozen installation, type checking, the production build and 21 tests. Local UI and API started against a disposable SQLite database. An online backup restored task rows and passed SQLite integrity and foreign-key checks. Chromium verified the rendered Overview and Tasks using anonymous fixtures at 360, 768 and 1440 px. Fix mobile layout and palette Escape after the Phase 01 gate.

Real accounts, devices, Tailscale infrastructure, Tauri packaging and Android exact alarms were outside baseline validation. Phase 01 starts with server authority, exact approval binding and honest execution outcomes.

## Phase 01 batch 1 — fallback vault

The commit titled `fix(security): protect the fallback secrets vault` adds a random owner-only key, authenticated encryption, atomic rotation of legacy ciphertext on access, and serialization across processes. Three isolated vault tests passed. They cover legacy decryption and migration, restoration using the ciphertext and key on a disposable copy, and concurrent writers. Missing or corrupt keys leave the existing ciphertext intact. Back up both the key and ciphertext. The original host and user are needed to unlock a legacy vault before its first upgrade. Live libsecret and Windows ACLs remain unverified.

## Phase 01 batch 2 — proxy and browser authentication

The commit titled `fix(auth): require credentials for forwarded API requests` retains localhost and Vite access, plus bearer-authenticated API clients. Private Tailscale Serve can use the opt-in browser session described in the README. The session requires a configured HTTPS origin, uses a Secure HttpOnly cookie, checks origin for writes, expires after one hour, and revokes active SSE streams on sign-out. Seven focused auth and Phase 2 tests passed. A synthetic trusted TLS proxy verified sign-in, API access, and revocation, and Chromium rendered the sign-in flow through a test relay that retained upstream TLS verification. Live Tailscale and Android sessions remain unverified.

## Phase 01 batch 3 — scheduler and device outcomes

The commit titled `fix(runtime): persist message claims and report device outcomes` prevents overlapping scheduler ticks and claims rows conditionally in SQLite before dispatch. Interrupted or ambiguous attempts are recorded for reconciliation without automatic resend. Gateway success requires a delivery response. A WhatsApp webhook must return HTTP 2xx with `{"delivered":true}` to mark a message sent. The scheduler and device suites verified database concurrency, recovery, gateway outcomes, and transport acknowledgement through four focused tests. The Phone Hub keeps local preferences available and shows pending, offline and failed device outcomes without inventing attachments or device state. Chromium verified offline and pending feedback and both DND command directions using mock responses. Real delivery and device acknowledgement remain unverified.

## Phase 01 batch 4 — approvals, privacy, and cost controls

The commit titled `fix(agent): bind tool approvals and enforce private routing` applies one server-side Composio policy to the direct API and agent. Reads require an explicit read policy, discovery, an enabled toolkit, one active account, and valid arguments. Other discovered actions require a one-time 15-minute approval bound to the displayed account and arguments. Changed arguments or accounts, expired approvals, unknown tools, repeated approval, unconfirmed execution, and provider failures were covered using fixtures. Local agent actions apply the stored proposal, require approval for device commands, and provide compensation where the previous local state can be restored. External execution and legacy actions without a reliable record do not offer Undo.

Private conversation context uses loopback Ollama or local rules by default. Cloud processing requires separate consent from the billing preference. WhatsApp imports classify locally. Free-only AI fails closed on unverified prices. Reported cost is recorded separately from older estimates. Transactional migration 007 applied once on a disposable copy restored from the baseline. Historic ledger and task records survived two restarts and passed integrity and foreign-key checks.

Verification for the combined Phase 01 tree: frozen installation of 190 packages, `npm run typecheck`, `npm run build`, and `LLAMREI_DB_PATH=:memory: npm test` with 38 passed, zero failed or skipped. `npm audit --omit=dev` reported zero vulnerabilities. Chromium exercised pending, rejected, unknown, and confirmed approval states through the current API on disposable SQLite with simulated Composio responses. It also verified a task filter and the absence of Undo on external actions.

### Phase 01 gate remains open

The live OpenCode and OpenRouter pricing catalogs returned HTTP 403 in this cloud. Cloud pricing validation used fixtures. Paid execution remains gated until verified pricing and pre-dispatch reservation can be validated. Composio, Tailscale and NectarLink integration tests used fixtures. Live accounts, actual delivery, and hardware acknowledgement are outstanding. Review remaining identity defaults in legacy demo seeds, WhatsApp alias defaults, and repository history separately.

## Phase 02 — Obsidian foundation and responsive workspace

The commit titled `feat(ui): ship the Obsidian workspace foundation` adds semantic dark and light themes, focus and motion tokens, reusable controls and modal panels, a collapsible desktop sidebar, compact navigation, and a full-screen JARVIS panel. Previously saved themes remain selectable. The command palette supports grouped results, keyboard selection, Escape and focus restoration. The overview prioritizes task and agenda data and shows an unavailable state for a missing TradingView chart. Task views retain the list, Kanban, calendar and timeline, surface custom statuses, keep titles readable at mobile widths, and expose keyboard view and status controls. These UI changes build on the Phase 01 feature branch while its live integration checks remain open.

Node 24 completed a fresh lockfile installation (191 packages), typecheck, a production build and 38 tests with no failures or skips. The production dependency audit reported zero vulnerabilities. Lucide React 0.577.0 is ISC-licensed and declares React 19 support. The full UI JavaScript build measured 128.07 kB gzipped, up from 120.64 kB for Phase 01.

Chromium exercised anonymous fixtures at 360, 768 and 1440 px. Verified navigation and collapse, 44 px primary navigation targets, keyboard palette selection into task detail, Escape and focus restoration, JARVIS shortcut, task title filtering and keyboard tabs, and reload from a simulated bootstrap failure. The title area at 360 px measured 302 px. The screenshots showed no horizontal document overflow. Scoped axe checks returned zero automated violations for the palette and inspected desktop screens. The tested text token pairs measured 6.51:1 or higher in both themes. Full manual contrast review, migration of legacy UI primitives, and performance checks on target hardware are outstanding.

The Phase 03 batches below record the wider redesign and functional acceptance on disposable local data. Live Phase 01 delivery, device acknowledgement and paid AI reservations remain open.

## Phase 03 batch 1 — schedule and alarm integrity

Commit `6831243` (`fix(calendar): preserve durations and linked alarm state`) keeps durations during a calendar move, updates linked alarms and task projections together, and preserves a task deadline when moving its independent focus block. Metadata edits preserve snoozed or dismissed alarms. Due alarms compare instants across timezone offsets and are claimed before delivery work. Schedule previews account for events crossing midnight in WIB. Interactive schedule application can reject a preview that changed before confirmation. Unscheduled tasks stay outside the timeline.

The full server suite passed 43 tests, including five calendar regression cases on disposable SQLite. No schema migration was needed. Browser acceptance for the redesigned screens is tracked in the next batch.

## Phase 03 batch 2 — Obsidian workspace workflows

The commit titled `feat(workspace): deliver Phase 03 Obsidian workflows` links the overview to actual tasks, upcoming agendas, alarms and approval states. The task workspace shares status and priority filters across list, Kanban, calendar and timeline, and saves view and density preferences locally. Task details use explicit saves for content and dates and report failures without clearing the form. Calendar day, week, month and agenda modes use WIB, show source and conflicts, and preview moves before writing. The alarm center supports browser ringing, one-shot tone samples, snooze, dismissal and explicit phone participation. Search opens exact workspace results. Copilot contextual actions open a draft for explicit submission, and settings group model, budget, cloud consent and connection options.

Node 24.22.3 completed `npm ci` from the lockfile, `npm run typecheck`, `npm run build` and `LLAMREI_DB_PATH=:memory: npm test` with 43 passed and zero failures or skips. The production build measured 134.37 kB gzipped JavaScript. This phase adds no dependencies or schema migrations.

Chromium with a loopback API and synthetic in-memory SQLite verified task, subtask and document CRUD, failed-create retry, saved filters, keyboard status change, Kanban drag/drop, timer, Markdown import and CSV export. It verified agenda creation, calendar drag/drop preview, conflicts, duration and linked alarm preservation, all four calendar modes, alarm creation and browser ringing, snooze, dismissal and toggle. Auto-schedule returned HTTP 409 for a stale preview without writing blocks, then applied the refreshed times. Settings theme persistence, keyboard focus and Copilot draft, failed-send retry, local approval and Undo also passed. The fixture blocked outbound requests.

Screenshots were captured in Obsidian at 360, 768 and 1440 px and in the light theme at 1440 px. The inspected layouts had no horizontal document overflow or browser errors. Scoped axe checks found zero automated violations in the calendar and command palette. Calendar contrast follow-up remains for nodes axe flagged for manual review. On this cloud host using Vite and synthetic data, cold overview loads took 423–597 ms, opening and filling the palette took 57–70 ms, and calendar navigation took 81–84 ms on desktop and 173–174 ms through the compact drawer. Performance on target hardware remains unverified.

The Phase 03 local acceptance gate passes. Real Android exact alarms, NectarLink delivery, live Notion sync and real cloud account execution remain unverified. Phase 04 covers provider routing, streaming, cost and context validation before live opt-in smoke checks.

## Phase 04 batch 1 — model routing and measurements

The commit titled `feat(ai): route verified models with streaming and latency metrics` separates OpenAI-compatible transport from eligibility, routing and measurement. OpenCode and OpenRouter require a current exact zero-price listing and skip routes reporting a charge. OpenRouter keeps zero routing ceilings. Ollama connects only to loopback and uses the native `/api/tags` list to verify the installed selection and exclude hosted aliases. Known tool and context limits influence fallback. A transient rate limit opens the circuit, two failures within a minute trigger a cooldown, and one probe can attempt recovery. Transport errors use fixed descriptions.

The adapter reads SSE deltas and assembles complete tool arguments. Incomplete responses and invalid argument objects are rejected. Authenticated `GET /api/ai/metrics` groups up to 2,048 local attempt samples over seven days and reports p50 and p95 time to first streamed text by provider and model with sample counts. Cancelled, failed, buffered JSON and tool-only responses do not contribute to text latency percentiles. The metric records provider dispatch to the first non-whitespace text delta. Dispatch samples contain timing and route metadata. Audio measurements belong in Phase 08.

Node 24.22.3 completed a clean lockfile install, typecheck and 49 server tests. Mock coverage includes UTF-8 split frames, fragmented calls, truncation, cancellation, capability fallback, circuit cooldown and reopening, hosted alias denial and zero-cost billing checks. A synthetic Phase 03 backup migrated to 008 once and preserved task rows and a legacy usage entry. Restart and restore retained timing samples and passed SQLite integrity and foreign-key checks. Live model compatibility and priced billing remain open. Streaming through the conversation and browser is tracked in the next batch.

## Phase 04 batch 2 — conversation and tool boundaries

The commit titled `feat(agent): stream bounded turns with validated tool sources` adds authenticated NDJSON at `POST /api/agent/prompt/stream`. The JSON prompt endpoint remains available. A disconnect cancels the upstream response. The user message, final answer, and any pending proposal are saved together after completion. Provider text stays provisional until completion and tool calls must match the per-turn registry and argument schema. External agent tools require cloud consent and recheck their bound account before dispatch. Writes still require approval. Unknown messaging recipients need a registered contact.

Prompt context uses the recent thread, selected attachment fields and bounded, redacted tool observations. User data remain outside the system instruction. Source labels derive from selected attachments and successful reads, with references stored alongside the final answer. Migration 009 preserved earlier thread rows and its source references survived restart and restoration of a synthetic backup.

Typecheck and 53 server tests passed. The HTTP fixture confirmed deltas arrive before persistence, a cancelled turn leaves the draft uncommitted, invalid calls create no approval, the JSON route still works, and forwarded requests share the existing auth and origin checks. Composio fixtures exercised validation both before proposal and at execution. Browser streaming, retry controls and the latency panel remain in the next batch.

## Phase 04 batch 3 — JARVIS streaming and retry

The commit titled `feat(copilot): show live answers, safe retry, and model latency` displays provisional text, tool activity, final sources, and model selection in the JARVIS drawer. Users can stop a reply and retry with their draft. The server reuses a saved answer when the same request and payload return after a connection loss. A retry with a saved approval does not create another proposal. Task and alarm proposals show a summary and the exact parameters. Settings shows text latency by model and supports refreshing measurements.

The Phase 04 branch started at `develop/llamrei-4` and fast-forwarded locally to the merged Phase 03 tree `a24cc9b`. Node 24.22.3 completed `npm ci`, typecheck, the production build and 54 server tests with zero failures or skips. Production JavaScript measured 136.39 kB gzipped. Both migrations were verified with disposable SQLite backups. A focused test replayed concurrent requests and found one stored reply and one approval.

Chromium served the production build from the actual API with synthetic SQLite data and a synthetic loopback model. It verified visible partial text, source references, keyboard cancellation, HTTP failure with draft retention, retry after a lost completion receipt, and approval and Undo for a local task. Obsidian screenshots at 360, 768 and 1440 px and light mode at 1440 px were inspected with no horizontal overflow or browser errors. Scoped axe checks found zero automated violations in the JARVIS drawer and latency panel. The fixture measured p50 at 173 ms and p95 at 184 ms from four streamed text samples. The delays came from the synthetic model server.

The Phase 04 local acceptance gate passes. Real opt-in provider smoke tests remain open. Cloud inference is limited to verified zero-cost routes, and paid dispatch remains gated. Ollama requires an installed model on a loopback daemon exposing `/api/tags`. Real model latency and audio latency have not been measured.

## Phase 05 batch 1 — Knowledge Vault storage and retrieval

The commit titled `feat(memory): persist opt-in notes and local hybrid search` adds structured notes, explicit document snapshots with provenance, revision checks and expiration. SQLite FTS5 updates with each mutation. Removing a source document or expiring a note removes it from search and clears its vector. Local embeddings are opt-in and require an installed model on the loopback Ollama daemon. If the daemon or selected model is unavailable, search uses FTS5. The hybrid search merges lexical rank with cosine-similarity rank over up to 240 active indexed notes.

The Phase 05 branch starts from the tested Phase 04 tree `524c42f`. Node 24.22.3 completed a frozen install, typecheck and 58 server tests. A disposable Phase 04 backup migrated through 010 once and preserved existing chat and task rows. SQLite integrity and foreign-key checks passed, and restart and restored backup both returned the saved note from FTS5. Synthetic Ollama responses covered hybrid recall, hosted alias denial, index opt-out and late-vector rejection after an edit. Real embedding accuracy and latency still need validation on a host with a local model.

## Phase 05 batch 2 — vault workspace and JARVIS recall

The commit titled `feat(memory): review and recall sourced notes in JARVIS` adds a Knowledge Vault workspace, previews and document provenance, tag and type filters, explicit recall consent, retention dates in WIB, and command-palette results. Selecting local memory in JARVIS keeps that turn on the local route and links cited notes to their vault entries. Recalled notes and eligible prior turns carry revision references. An edited, deleted, expired or withdrawn note is excluded from later model context. Existing replies stay visible in the user's conversation history.

Typecheck, the production build and 61 tests passed. The vault loads on demand in a 4.72 kB gzipped JavaScript chunk. The main JavaScript chunk measured 137.92 kB gzipped. Server tests verified recall across sessions after restart, source provenance, exclusion from cloud requests, updated content, and revocation during a reply. Chromium exercised creation, edit, deletion confirmation, document import and source navigation, keyboard search, local recall, expiration and hybrid search using a synthetic loopback embedding endpoint. Inspected screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode had no horizontal overflow. Scoped axe checks had zero automated violations. Real model compatibility and semantic accuracy remain unverified.

## Phase 06 batch 1 — inbox sources and account-bound reads

The commit titled `feat(inbox): unify persisted conversations and bound mail sync` reads WhatsApp threads, imported mentions and message notifications from existing stores. Phone authentication codes stay outside the inbox projection. A Gmail sync explicitly requests a bounded, reviewed read through one enabled account and deduplicates cached rows by account and message ID. Missing or ambiguous accounts cannot execute tools. Agent tool lookup ranks discovered schemas against the request and still uses the existing approval and account policy.

Follow-up records link existing contacts, use revision checks, and bind a local read marker to the message the owner actually saw. Drafts reuse the pending approval queue. Retried drafts resolve to the same record and receipt labels distinguish a provider confirmation, owner confirmation, handoff and unknown outcome.

Typecheck and 65 server tests passed, including synthetic Gmail and Composio coverage for account isolation, deduplication and revocation. A disposable Phase 05 backup migrated through 011 and passed restart, integrity, foreign-key and recovery checks. WhatsApp and Telegram notifications and Gmail provider shape remain untested with real accounts.

## Phase 06 batch 2 — inbox workspace and approval handoff

The commit titled `feat(inbox): surface conversations and approval drafts` adds the responsive Inbox workspace, local search and source, unread and follow-up filters. It previews conversation history, tracks follow-ups in WIB, and shows the saved recipient, channel and time when composing a draft. Review opens the existing scheduled messages queue. Integration health timestamps show the most recent recorded update.

Typecheck, the production build and 65 server tests passed. The lazy Inbox chunk measured 4.31 kB gzipped. Chromium exercised synthetic Gmail sync twice, account-scoped deduplication, source filters, local read state, contact linkage, follow-up scheduling and draft save retry after a fixture HTTP 503. The draft remained pending approval and appeared in the scheduled queue. No messages were sent. Inspected Inbox screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode had no horizontal overflow. Scoped axe checks reported zero automated violations and marked the draft dialog's contrast for manual review.

The source gallery and Gmail endpoint were tested with fixture archives and synthetic Composio responses. The configured Telegram source is the recorded phone notification archive. Gmail provider compatibility and live connector delivery confirmation still need real-account testing. Phase 07 begins with durable local events and mission checkpoints.

## Phase 07 batch 1 — durable Sentinel events and mission checkpoints

The commit titled `feat(automation): persist local events and mission checkpoints` adds a SQLite outbox for tasks that transition to Done in a selected list. Rules are off until enabled. The worker claims bounded batches and ignores queued events for outdated rule revisions. Missions launched manually have a replay key. Each mission keeps its exact plan, deadline and checkpoints. The local task step requires one expiring approval for that step and destination. Its task record and checkpoint commit together. The other supported step records a note in the mission. All operations have a fixed USD 0 budget. Quiet hours use WIB, including windows that cross midnight.

Typecheck and 70 server tests passed. New tests covered preview without writes, restart before and after approval, approval binding and expiration, source transaction rollback, stale rule events, cancellation, quiet hours and bounded retries with task rollback. A disposable Phase 06 backup migrated once through 012, preserved an existing task and restored a queued mission that completed after restart. SQLite integrity and foreign-key checks passed. Visual rule editing and mission review are next.

## Phase 07 batch 2 — Mission Control and visual rules

The commit titled `feat(automation): add visual rules and mission review` adds a visual editor for the trigger, list condition, ordered steps and quiet hours. Dry run shows the exact steps, approval requirement, earliest start, deadline and fixed local budget. Mission Control shows live progress and checkpoints, the exact task and destination at approval, cancellation, and links to workspace tasks. Sentinel lists recent event outcomes and matched missions. Request keys also cover retries while saving new rules.

Typecheck, the production build and all 70 server tests passed. The lazy workspace chunk measured 4.97 kB gzipped. Chromium with outbound access disabled exercised step reordering, dry run without writes, a lost save response followed by a deduplicated retry, exact step approval, Sentinel's task event, and cancellation with zero scheduled messages. Sidebar navigation and detail focus were exercised with the keyboard. Inspected Obsidian screenshots at 360, 768 and 1440 px and light screenshots at 1440 px had no horizontal overflow. Scoped axe checks reported zero automated violations and marked the rule dialog's contrast for manual review.

The worker executes a closed set of local actions. External automation and live connector messaging were outside development validation. Phase 08 starts with explicit local media controls.

## Phase 08 batch 1 — explicit voice permissions

The commit titled `feat(voice): require explicit audio routes and add stop controls` adds a JARVIS microphone dialog. Local dictation requests the browser's on-device Indonesian recognizer. If the language pack or API is absent, the microphone dialog explains the state and offers the existing browser service with separate consent. Dictation ends after one utterance or a bounded timeout. It appends text to the composer for review. Local playback selects a voice marked local by the browser. Browser-hosted playback requires explicit session consent, and memory-based answers require a local voice. The drawer shows active media and supports immediate stop. Hiding the tab or closing JARVIS releases active audio.

Typecheck, production build and 70 server tests passed. Chromium with synthetic Web Speech objects and outbound traffic blocked verified opt-in before recognition, voice selection, transcription into a draft without send, cancellation and late-result rejection, missing packs, opt-in browser dictation and release on a hidden tab. Inspected screenshots at 360, 768 and 1440 px included Obsidian and light mode. The scoped permission dialog reported zero automated axe violations and flagged manual contrast review. Real microphone, browser speech service and local language packs remain unverified. Next is previewed visual input to loopback Ollama.

## Phase 08 batch 2 — previewed images and loopback vision

The commit titled `feat(vision): analyze reviewed frames through local Ollama` adds an on-demand JARVIS panel for image files, display sharing and camera. An explicit action starts each video source and shows its active state. Capturing one frame, leaving the panel, hiding the tab or reaching the preview timeout releases the tracks. Files and frames become bounded JPEG previews. A separate analysis action sends the preview and question to the configured loopback Ollama daemon. The server requires an installed model that reports vision capability, refuses hosted aliases and displays only complete replies. Image and answer state live in the panel.

Typecheck, the production build and 73 server tests passed. Tests covered input and model denial, no cloud fallback, single-image requests, cancellation, and no writes to chat history. Chromium verified visual previews, equality of preview and submitted frame, text-model denial, the offline state and track release with synthetic canvas streams, including permission arriving after panel dismissal. Inspected screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode fit the viewport. Scoped axe scans reported zero automated violations. The lazy vision chunk measured 3.38 kB gzipped. Real camera and screen permissions and live Ollama vision performance still need validation.

## Phase 08 batch 3 — reviewed workspace navigation

The commit titled `feat(copilot): confirm allowlisted workspace navigation` recognizes exact navigation commands from the JARVIS composer. It previews the destination and waits for a click before changing views. The action set covers six LLAMREI views and runs in the client. It accepts no URLs, arguments or chained actions. Escape from the confirmation returns to the existing draft, including inside the compact JARVIS drawer. The main bundle loads JARVIS on demand.

Typecheck, production build and 74 server tests passed. The main JavaScript chunk measured 134.51 kB gzipped and JARVIS measured 7.34 kB. Chromium verified cancellation, focus, confirmed navigation to the calendar and inbox, and zero API writes. Rechecked voice and vision fixtures after splitting the bundle. Inspected confirmation screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode. Scoped axe scans reported zero automated violations and flagged the light dialog's contrast for manual review.

The local media and workspace navigation workflows passed with fixtures. Wake-word listening, general browser interaction and real device validation remain open. GitHub GraphQL returned Forbidden when creating a draft PR. Published scoped branches are available for review. Phase 09 begins by separating recorded trading results from journal examples.

## Phase 09 batch 1 — trading provenance and realized metrics

The commit titled `feat(trading): calculate performance from recorded journal results` preserves the two built-in examples and tags their source in the API. It excludes them from journal statistics and JARVIS analysis. The realized report uses closed entries with known PnL to calculate net PnL, mean PnL per trade, profit factor, drawdown in journal order, and results by session and setup. It records whether new entries include PnL and displays unavailable ratios as missing. Emotion summaries describe observations in the journal. Request identities deduplicate creation retries.

Typecheck and 77 server tests passed. The new cases covered seed exclusion, report arithmetic, omitted versus explicit zero, incomplete legacy entries, stable retry identity and numeric validation. A disposable Phase 08 backup migrated through 013 once, preserved its recorded trade and examples, and restored a newly recorded zero with the same provenance. SQLite integrity and foreign-key checks passed. The responsive journal is the next batch.

## Phase 09 batch 2 — trading journal workspace

The commit titled `feat(trading): show recorded performance and example provenance` presents realized metrics, missing PnL, sample sizes and recorded breakdowns. The form starts with blank prices and results, supports stop loss and take profit records, and retains input on a failed response. Built-in examples remain viewable in a dedicated section. Deletion requires confirmation. The JARVIS action prepares a review prompt using the reported sample size.

Typecheck, the production build and 77 server tests passed. The journal loads on demand at 3.55 kB gzipped. Chromium with synthetic entries verified empty metrics, visible examples, an exact save retry after a simulated lost response, missing PnL, computed results, deletion confirmation and the JARVIS draft. Inspected Obsidian screenshots at 360, 768 and 1440 px and light screenshots at 1440 px fit the viewport. Scoped axe checks reported zero automated violations. Broker statement imports and live financial account validation remain open. Next is DOI-based research provenance.

## Phase 09 batch 3 — DOI provenance and local document links

The commit titled `feat(research): save verified DOI metadata and document links` resolves an explicit DOI through Crossref. It checks that the response covers the exact DOI, previews the metadata and binds saving to the preview. Saved items include the DOI and Crossref links, verification time, available authors and publication year, and a plain-text journal citation when the source provides journal metadata. A reference can link to existing workspace documents. Lookup sends the DOI alone. Saved references and their document links remain readable offline.

Typecheck, production build and 79 server tests passed. Browser fixtures covered successful lookup, missing DOI, preview without writes, saving, linked document navigation, search and copying the exact citation. The lazy research chunk measured 2.70 kB gzipped. Inspected screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode fit the viewport. Scoped axe checks reported zero automated violations. A disposable backup migrated through 014 once, preserved its workspace document and restored a saved citation with its link. SQLite integrity and foreign keys passed. The cloud proxy denied the public Crossref smoke request with 403. Live Crossref compatibility and document-format extraction remain open.

## Phase 09 batch 4 — personal cash flow and trading capital

The commit titled `feat(finance): track local cash flow, budgets and bills` adds a monthly local ledger with separate personal and trading books and separate IDR and USD totals. Integer minor units preserve exact arithmetic. Planned bills are shown separately until the owner records an expense date. Budgets compare actual recorded expenses by category and entries can link to existing receipt documents. Request identity protects against duplicate entries after a lost response.

Typecheck, production build and 82 server tests passed. Chromium exercised exact cents, lost-response retry, proof navigation, pending and recorded bills, budget updates and separation across books and currencies. The lazy Finance view measured about 3.43 kB gzipped. Inspected screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode fit the viewport. Scoped axe checks reported zero automated violations. A disposable backup migrated once through 015 and restored the exact budget and expense along with the linked document. The integrations for real bank accounts and statements remain open. Next is reviewed local document extraction.

## Phase 09 batch 5 — browser document extraction

The commit titled `feat(docs): preview extracted local files before saving` adds browser extraction of textual PDF, DOCX, XLSX, UTF-8 text, Markdown and CSV. The review shows the filename and extracted text before the explicit workspace save. It reads cached spreadsheet results and reports formulas with missing results. Office archive expansion, row count, PDF pages, output length and request duration are bounded. Extracted text is stored with its source filename.

A clean `npm ci`, typecheck, production build and 82 server tests passed. The npm production audit reported zero advisories for the resolved dependencies. PDF.js 6.5.438 is Apache-2.0 and fflate 0.8.3 is MIT. Both load on demand. The main bundle measured 133.31 kB gzipped. PDF extraction adds a 135.99 kB gzipped parser chunk and a 1.27 MB uncompressed worker only when requested. The Office chunk measured 5.51 kB gzipped.

Chromium parsed generated binary files through the production app and confirmed the local PDF worker, DOCX table text, XLSX cached and missing results, CSV preview, rejection of malformed files and a PDF without a text layer, and explicit workspace save. Outbound requests were blocked during extraction. Inspected screenshots at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode had no horizontal overflow. Scoped axe found zero automated violations and flagged dialog contrast for manual review. OCR and advanced document layout are outside this extraction batch. The broader academic workflow, account imports and live provider validation remain open. Phase 10 can independently improve durable offline acknowledgements.

## Phase 10 batch 1 — durable mobile outbox receipts

The commit titled `fix(mobile): commit offline actions with exact acknowledgements` validates outbox actions and returns a receipt for each item. A task or alarm change and its ledger row share a transaction. Replays bind to the original device label, target and normalized payload. A later action on the same target waits when an earlier one needs attention. Legacy clients receive all-or-nothing results so mixed batches cannot clear the entire queue. The web simulator removes confirmed IDs only. Android source changes request per-item receipts, preserve unacknowledged entries and refuse HTTP redirects.

Typecheck, production build and 85 server tests passed. Tests covered mixed batches, rollback after a failed ledger insert, restart deduplication, rejection of changed replays, and authentication. Chromium with synthetic tasks exercised a lost response, partial receipt, successful deduplicated retry and retention after reload. Inspected Android queue controls at 360, 768 and 1440 px in Obsidian and at 1440 px in light mode. Scoped axe checks reported zero automated violations.

The Android wrapper failed with `UnknownHostException` while fetching Gradle 8.9. Android SDK tooling was unavailable on this host. The Kotlin changes have source review only. An APK build, real alarm delivery, permission transitions, reboot, device revocation and Tailscale smoke tests remain open. Phase 11 can independently add a repeatable web release gate.

## Phase 11 batch 1 — production checks and navigation latency

The commit titled `test(release): verify production assets and tune inbox navigation` adds `npm run verify:production`. It starts the production server on loopback with a disposable SQLite database, checks browser bundle and worker media types, verifies forwarded request authentication and CSRF rejection, and checks database integrity. Office extraction uses a bundled same-origin worker. Chromium exercised the PDF and Office workers under a policy with `worker-src 'self'`, including a large DOCX preview capped at 80,000 characters.

Typecheck, production build, production verification and all 85 server tests passed. Chromium reran the inbox and document workflows at 360, 768 and 1440 px. Scoped axe scans found zero automated violations and flagged dialog contrast for manual review. Rendering and measurements used Chromium 156, production assets, loopback fixtures and reduced motion. Twelve fresh browser contexts measured each interaction at 1440 × 900. Cold Overview reached its heading at p50 213.6 ms and p95 380 ms. Opening the command palette reached p50 15.9 ms and p95 17.2 ms. Inbox click to heading improved from p50 305.2 ms and p95 306.2 ms to p50 4.2 ms and p95 9.9 ms when Inbox moved into the entry bundle. The main bundle increased from 133.53 kB to 136.85 kB gzipped.

Native app builds and full-device accessibility validation remain open. The current environment has no Android SDK or Rust packaging toolchain. Live connector and model checks documented above still require their supported hosts and accounts.

## Phase 11 batch 2 — protect the workspace database during tests

The commit titled `fix(test): isolate database imports and the regression suite` removes import-time database access from Baileys and makes the test entry point use an in-memory default. Baileys still loads persisted threads when the archive is requested. The regression tests verify that importing the server creates no database and that the archive follows the active connection.

Earlier test imports opened the cloud workspace's default database before their fixtures ran. Additive migrations through 015 had already been applied. A read-only check reported SQLite integrity `ok` and zero foreign-key violations. The corrected suite passed all 87 tests with the default database checksum unchanged. Typecheck, focused direct execution of the regression tests and whitespace checks passed.

## Phase 11 batch 3 — continuous integration and release evidence

The commit titled `ci: add Ascension web verification workflow` adds a read-only GitHub Actions job for pull requests and changes to the review branches. It installs the locked dependencies, checks types, runs the server suite, builds Vite assets and verifies the production server. The workflow pins both actions by commit. YAML structure, permissions and step order were validated locally.

A clean archive of `ebd0769` installed 195 packages from the verified npm cache and ran the complete sequence on Node 24.22.3. All 87 tests passed, and Vite and the production smoke passed with a 136.85 kB gzipped main bundle. The clean tree never created a default workspace database. The latest browser inbox regression passed after lazy archive loading was introduced.

The web checks pass locally. A hosted Actions run, native packages and device checks, live provider and account verification, and owner release approval remain open.

## Phase 11 batch 4 — repeatable SQLite recovery

The commit titled `test(release): verify WAL backup and migration recovery` adds a recovery rehearsal to the server suite. It creates a disposable database at migration 009 and records synthetic changes in an uncheckpointed WAL. An online SQLite backup captures those changes. The test upgrades a copy through migration 015, then checks a reopen and a second restore. It verifies the migration ledger, integrity, foreign keys, linked task and document data, pending drafts, memory search, and finance amounts. The pre-upgrade backup stays byte-identical.

Typecheck and all 88 server tests passed. The workspace's default database checksum was unchanged during the run.

## Phase 11 batch 5 — browser regression in CI

The commit titled `test(release): run browser regressions on Ascension branches` adds a Playwright check to the web workflow and includes `ascension/**` pushes. The production and browser checks share a loopback server with a temporary database, vault, and token. The browser uses synthetic data, blocks requests to external origins and prevents API writes.

A clean archive on Node 24.22.3 passed `npm ci`, typecheck, all 88 server tests, the production build, and both production checks. It created no default workspace database. Chromium exercised Obsidian at 360, 768, and 1440 px, and light mode at 1440 px. It verified layout width, reduced motion, the command palette keyboard and focus flow, Inbox detail and search, and DOCX preview through the bundled Office worker. Synthetic captures of these views were inspected at all three widths. The main bundle remained 136.85 kB gzipped.

Playwright 1.65.1 is an Apache-2.0 development dependency. The managed cloud returned 403 for its browser download, so the browser checks ran on system Chromium 156.0.8078.79. The hosted workflow installs Chromium Headless Shell through Playwright. Its triggers, permissions, and step order were checked locally. Hosted execution still needs confirmation.

## Phase 11 batch 6 — Android package verification

The commit titled `ci(android): verify APK and release bundle packaging` pins the Gradle 8.9 distribution checksum and adds a read-only Android workflow for changes to the Android project. The workflow builds a debug APK and an unsigned release AAB, verifies the APK signature, and checks the AAB archive and unsigned status.

An isolated archive compiled the current Kotlin sources with Gradle 8.9, JDK 17, Android API 35, and Build Tools 34. The pinned wrapper accepted the official Gradle ZIP and rejected a mismatched ZIP. `./gradlew --offline --no-daemon --max-workers=2 :app:assembleDebug :app:bundleRelease` passed all 76 tasks. The APK had a valid debug v2 signature, minimum SDK 26, and target SDK 35. The unsigned AAB passed archive validation. `actionlint` passed for both workflows. Android Gradle Plugin 8.5.2 warns that it was tested through API 34. Physical-device behavior, owner signing, and hosted CI remain open.

Tauri package verification still needs a Linux Rust and GTK/WebKit toolchain. Source inspection found that the packaged frontend uses relative API routes while the Tauri process launches a relative backend script. A packaged app needs a declared backend resource, a compatible Node runtime, and startup that reaches that backend from the bundled window. The configuration also needs a Linux bundle icon. Live provider and account checks and owner release approval remain open.

## Phase 11 batch 7 — document dialog contrast

The commit titled `fix(ui): strengthen document preview field contrast` applies the theme's accent border to the title and preview fields in the document capture dialog. The Playwright check measures each field boundary against its fill and the dialog panel. The existing Obsidian build failed the new assertion at 1.35:1. The corrected build measured a minimum of 4.00:1 in Obsidian and 4.07:1 in light mode. Light command palette and document dialog text passed the scoped contrast review. Both updated preview screenshots were inspected.

Typecheck, all 88 server tests, production build, production checks, and Chromium passed. The workspace database checksum was unchanged. GitHub Actions completed both checks successfully at `a895c4b` before this CSS change. [Web run](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/actions/runs/46397696612) · [Android run](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/actions/runs/46397696611)

## Phase 11 batch 8 — AI handoff

The commit titled `docs(ascension): add AI handoff snapshot` adds [the AI handoff](ASCENSION_HANDOFF.md) and links it from `AGENTS.md`. It records the published branch, verified batches, data preservation context, open acceptance gates, and next working steps for another AI. The web CI for `e3c78bd` completed successfully after the prior progress entry. This documentation batch changed no runtime code. The Markdown links, repository refs, and whitespace were checked.

## Phase 11 batch 9 — consolidate Ascension on main

The owner authorized direct work on `main` on 30 November 2026. Merge commit `09c1140` brings the complete `ascension/release-regression` history into `main` while preserving the existing `main` commits. The merge had no file conflicts. `AGENTS.md`, the master plan, and the AI handoff now direct subsequent batches to `main`. The web and Android workflows run on `main` pushes and pull requests.

The merged tree passed a clean `npm ci` with 197 packages, typecheck, all 88 server tests, production build, production asset checks, and Chromium checks at 360, 768, and 1440 px in Obsidian and 1440 px in Light. The test tree created no default workspace database. These checks establish merge compatibility, while the remaining phase acceptance gates in the handoff stay open.

Remote `main` accepted `a0ddc6c`. All prior remote branches were confirmed as ancestors of that commit and then removed. The local checkout now tracks `origin/main` and has no other local branches. Web and Android workflows passed for the merged `main` commit. [Web run](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/actions/runs/46402962520) · [Android run](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/actions/runs/46402962471)
