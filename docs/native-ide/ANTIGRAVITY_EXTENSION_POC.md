# Phase 01: Antigravity Extension & IDE Host Feasibility PoC

- **Date:** 2026-12-14
- **Status:** Track A = **GO** (Genuine Microsoft VS Code `1.150.0` + `google.google-antigravity@1.14.0` verified installed)
- **Baseline Reference:** [`docs/native-ide/BASELINE_AUDIT.md`](./BASELINE_AUDIT.md)

## 1. Observed Host Environment

Commands executed on the target Linux host:

```bash
code --version
# 1.150.0
# c1c08d4bc39acf595a956a93846b9cd257d466af
# x64

code --list-extensions --show-versions
# google.google-antigravity@1.14.0
# llamrei.llamrei-workbench@0.1.0

free -h
#                total        used        free      shared  buff/cache   available
# Mem:           3.3Gi       2.6Gi       105Mi       3.8Mi       860Mi       734Mi
# Swap:          3.4Gi       3.1Gi       363Mi
```

Additional baseline observations:
- `~/Downloads/AI/` contains `Antigravity-IDE` (`1.107.0`), `Antigravity-x64`, `hermes`, and `hermes-agent`.
- LLAMREI Core (`127.0.0.1:4321`) runs at `~27.4 MiB` RSS (`GET /api/health` -> `{"ok":true,"service":"llamrei-core"}`).
- `google.google-antigravity@1.14.0` (`license: "SEE LICENSE IN LICENSE.txt"`) is installed in genuine Microsoft VS Code `1.150.0`, alongside `llamrei.llamrei-workbench@0.1.0` (`extensions/llamrei-workbench/`).

## 2. Track Evaluation

| Track | Host / Target | Status | Reason & Observed Evidence |
| --- | --- | --- | --- |
| **Track A** | Genuine Microsoft VS Code (`1.150.0` >= `1.90`) + `google.google-antigravity@1.14.0` + `llamrei.llamrei-workbench@0.1.0` | **GO** | Genuine VS Code `1.150.0` and `google.google-antigravity@1.14.0` are installed and verified via `code --list-extensions --show-versions`; `extensions/llamrei-workbench/` is symlinked at `~/.vscode/extensions/llamrei.llamrei-workbench-0.1.0` with attach-before-spawn Core `:4321` guard and `start-llamrei-ide.sh` launcher. |
| **Track B** | Eclipse (`2026-06+`) Public Preview plugin | **BLOCKED** | `eclipse` is not installed on this machine (`command -v eclipse` returned nothing). |
| **Track C / D** | Code-OSS / Eclipse Theia | **NO-GO** | (1) Microsoft Marketplace Terms of Use restrict official Marketplace extensions to genuine VS Code, and `google-antigravity` uses 4 Antigravity-only proposed APIs unavailable in Code-OSS/Theia; (2) `3.3 GiB` RAM host (`532–734 MiB` available, `3.0–3.1 GiB` swap used) and `1.6 GiB` `/tmp` `tmpfs` cannot safely sustain Code-OSS/Theia builds or runtimes alongside Core. |

## 3. Conclusion

**Track A is GO**: Genuine VS Code `1.150.0` hosts both `google.google-antigravity@1.14.0` and `llamrei.llamrei-workbench@0.1.0` (`LLAMREI Hub`), backed by the single LLAMREI Core (`127.0.0.1:4321`) via `start-llamrei-ide.sh`.
