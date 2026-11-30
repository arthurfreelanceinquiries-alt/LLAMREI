# Project Ascension — AI handoff

Snapshot written on 30 November 2026 WIB. This file is a starting point for the next AI, not a substitute for checking the current branch, tests, and acceptance criteria. Update it when a batch changes the handoff state.

## Read first

1. [AGENTS.md](../AGENTS.md) defines the workflow and safety requirements.
2. [Master upgrade plan](LLAMREI_4_MASTER_UPGRADE_PLAN.md) defines Phase 00–11 deliverables and acceptance gates. [Design system](LLAMREI_DESIGN_SYSTEM.md) defines UI requirements.
3. [Ascension progress](ASCENSION_PROGRESS.md) records each implementation batch and its actual evidence. [Baseline inventory](ASCENSION_BASELINE.md) records FR-01–81 and the original gaps.
4. Inspect the repository and remote refs before acting. A checked box or an implementation commit does not establish that every phase gate has passed.

## Repository state at this snapshot

- Repository is `arthurfreelanceinquiries-alt/LLAMREI`.
- The working and published branch is `ascension/release-regression`. Its latest implementation commit before this handoff was `e3c78bd`. It descends from `develop/llamrei-4` and contains the Phase 00–11 work described in the progress log. Documentation commits can advance its HEAD.
- At this snapshot, remote `develop/llamrei-4` is `01c1263` and remote `main` is `a57f3d6`. Check their current values before comparing or opening a pull request.
- The `ascension/release-regression` working tree was clean before this documentation batch. The branch has not been merged into `main` by this AI.
- A draft pull request to `develop/llamrei-4` was attempted. This cloud's GitHub API returned `Forbidden`; no draft PR was confirmed. Git transport successfully published the branch. [Compare the branches](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/compare/develop%2Fllamrei-4...ascension%2Frelease-regression?expand=1).

## Implemented and verified so far

- Phase 00 inventoried the existing features and verified a baseline build, tests, UI, and disposable SQLite backup.
- Phase 01 added central Composio policy and bound approvals, private AI routing, a protected fallback secrets vault, authenticated proxy access, scheduler claims, and honest device outcomes. Local security fixtures passed. Live account and device gates remain open.
- Phase 02–03 added Obsidian design tokens, responsive navigation, command palette, and workspace, calendar, alarm, search, and settings flows. Synthetic browser checks covered mobile, tablet, and desktop views.
- Phase 04–08 added model routing, streaming, latency records, local memory and retrieval, a unified inbox, persistent missions and visual rules, and consent-gated voice, vision, and workspace navigation. The progress log identifies the mocked or local evidence for each batch.
- Phase 09 added recorded trading metrics, DOI metadata preview and links, local cash flow, and browser document extraction. Real broker, bank, and external source workflows remain unverified.
- Phase 10 added exact receipts for the mobile offline outbox. A debug Android APK and unsigned release AAB were built and validated in a disposable toolchain. Physical-device behavior is unverified.
- Phase 11 added SQLite WAL backup and restore rehearsal, web and Android CI, production and browser smoke checks, and a document dialog contrast fix. On `e3c78bd`, 88 server tests, typecheck, build, production checks, and Chromium checks passed locally. Chromium covered 360, 768, and 1440 px in Obsidian and 1440 px in Light. GitHub web CI passed on `e3c78bd`, and Android CI passed on its parent `a895c4b`. [Web CI](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/actions/runs/46398117056) · [Android CI](https://github.com/arthurfreelanceinquiries-alt/LLAMREI/actions/runs/46397696611).

These checks used synthetic fixtures. The current test entry point isolates SQLite, and production checks create disposable databases. Earlier test imports applied additive migrations 010–015 to the default cloud workspace database before isolation was fixed. A read-only integrity check passed, and later runs left its checksum unchanged. Preserve any existing local `data/` directory and use disposable copies for migration or restore work.

## Work still open

1. **Desktop packaging.** The Tauri package has no verified Linux build. Source review found a relative `node server/index.ts` launch path, suppressed launch errors, no bundled backend resources or compatible Node 24 runtime, a bundled frontend that calls `/api` on its own origin, and no Linux bundle icon. Fix startup and resource staging in small batches, then build and launch an actual package before claiming success. This cloud lacked Rust, Cargo, and GTK/WebKit development libraries at the last check. See [Tauri startup](../src-tauri/src/lib.rs) and [bundle configuration](../src-tauri/tauri.conf.json).
2. **Android and private host.** Test a physical device for offline outbox recovery, alarm delivery, reboot, permission revocation, pairing and revocation, Tailscale access, and remote acknowledgements. The APK build and browser simulator do not verify these outcomes. Release signing belongs to the owner.
3. **Live integrations and AI.** With explicit owner authorization and appropriate accounts, verify model adapters and time to first streamed text per provider and model, pricing and budget behavior, Composio and inbox connection health, Crossref lookup, and any real data import. Retain local-only routing for sensitive context by default. Do not send messages or perform financial transactions during verification.
4. **Remaining acceptance and release review.** Compare each Phase 00–11 gate in the master plan with the evidence in the progress log. In particular, Phase 01/02 and Phase 09–11 remain unchecked in that log. Check target-hardware performance and accessibility, native packaging, and owner release approval before marking Project Ascension complete.

## How the next AI should continue

- Start from the published Ascension branch and verify current `HEAD`, remote refs, and working tree. Create a scoped branch for the next implementation batch. The `develop/llamrei-4` ref in this snapshot is older than the Ascension work.
- Read the relevant source and tests before editing. Preserve persisted IDs, the SQLite database and vault, existing API behavior, and the web and Android entry points. Do not use real user data in fixtures or commit credentials.
- Run the checks that apply to the change. Web commands are `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run verify:production`, and `npm run verify:browser`. Browser checks require Playwright Chromium or `LLAMREI_TEST_CHROMIUM` pointing to an installed Chromium. Android packaging is in `.github/workflows/ascension-android.yml`. Report native or live checks only when actually run.
- After each batch, record the exact change, commit, commands and results, remaining gate, and any blocker in [Ascension progress](ASCENSION_PROGRESS.md). Update this handoff snapshot when the branch, verified state, or next work changes. Make a meaningful commit and publish only the scoped review branch. Do not merge into `main` automatically.
