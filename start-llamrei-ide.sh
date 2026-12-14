#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="/home/arthurreezan/Documents/Proyek-AI/LLAMREI"
CORE_HOST="127.0.0.1"
CORE_PORT="4321"
CORE_URL="http://${CORE_HOST}:${CORE_PORT}"

resolve_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  local candidate
  for candidate in "$HOME"/.hermes/tools/node-*/bin/node; do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

is_core_healthy() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 1 "${CORE_URL}/api/health" >/dev/null 2>&1
    return $?
  fi
  local node_bin
  node_bin="$(resolve_node)" || return 1
  "$node_bin" -e "fetch('${CORE_URL}/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
}

if ! is_core_healthy; then
  NODE_BIN="$(resolve_node)" || {
    echo "Error: node binary not found in PATH or ~/.hermes/tools/node-*/bin/node" >&2
    exit 1
  }
  echo "[llamrei-ide] Starting LLAMREI Core (${CORE_URL})..."
  (
    cd "$REPO_DIR"
    nohup env NODE_ENV=production LLAMREI_HOST="$CORE_HOST" LLAMREI_PORT="$CORE_PORT" \
      "$NODE_BIN" server/index.ts >/tmp/llamrei-core.log 2>&1 &
  )
  for _ in $(seq 1 30); do
    if is_core_healthy; then
      break
    fi
    sleep 0.25
  done
  if ! is_core_healthy; then
    echo "Error: LLAMREI Core failed to become healthy at ${CORE_URL}" >&2
    exit 1
  fi
else
  echo "[llamrei-ide] LLAMREI Core already healthy at ${CORE_URL}"
fi

exec code "$REPO_DIR" "$@"
