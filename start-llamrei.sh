#!/usr/bin/env bash
set -e

# ==============================================================================
# LLAMREI AI - Arthur Reezan Personal Command Desk Launcher
# Opens as standalone native desktop app window via Brave or default browser
# ==============================================================================

APP_DIR="/home/arthurreezan/Documents/Proyek-AI/LLAMREI"
LOG_FILE="$HOME/.llamrei-server.log"
PORT_BACKEND="4321"
CORE_URL="http://127.0.0.1:${PORT_BACKEND}"

export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

# 1. Check if LLAMREI Core (:4321) is already running (singleton attach)
is_server_ready() {
  curl -sf "${CORE_URL}/api/health" >/dev/null 2>&1
}

if ! is_server_ready; then
  cd "$APP_DIR"
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [launcher] Starting LLAMREI Core (production)..." >> "$LOG_FILE"
  NODE_ENV=production LLAMREI_HOST=127.0.0.1 LLAMREI_PORT="${PORT_BACKEND}" nohup node server/index.ts >> "$LOG_FILE" 2>&1 &

  # Wait up to 12 seconds for Core (:4321) to accept requests
  for _ in $(seq 1 24); do
    if is_server_ready; then
      break
    fi
    sleep 0.5
  done
fi

# 2. Open LLAMREI as dedicated App Window wrapping Antigravity
APP_URL="${CORE_URL}/"

if command -v brave-browser >/dev/null 2>&1; then
  # Standalone app mode: sleek native frame, no address/tab bars
  exec brave-browser --app="${APP_URL}" --name="Llamrei" --class="Llamrei" "$@"
elif command -v google-chrome >/dev/null 2>&1; then
  exec google-chrome --app="${APP_URL}" --name="Llamrei" --class="Llamrei" "$@"
elif command -v chromium >/dev/null 2>&1; then
  exec chromium --app="${APP_URL}" --name="Llamrei" --class="Llamrei" "$@"
else
  exec xdg-open "${APP_URL}"
fi
