# Always-On Private Host & Android Companion Guide

## 1. Host Setup (Loopback + Private Tailscale Serve)

1. Build production assets:
   ```bash
   npm ci
   npm run build
   ```
2. Configure private HTTPS origin for browser authentication if accessing remotely via Tailscale Serve:
   - Run `tailscale serve --bg 4321` (see `scripts/setup-tailscale.sh`)
   - Note the exact HTTPS origin (`https://<node>.<tailnet>.ts.net`) and set `LLAMREI_REMOTE_ORIGIN`.
3. Install user service (optional):
   - Copy `docs/deploy/llamrei-core.service.example` to `~/.config/systemd/user/llamrei-core.service`, update `WorkingDirectory` and `LLAMREI_REMOTE_ORIGIN`, then:
     ```bash
     systemctl --user daemon-reload
     systemctl --user enable --now llamrei-core.service
     ```
4. Verify local host health:
   - Open **Sistem & Privasi** in LLAMREI or query `GET http://127.0.0.1:4321/api/system/health`.
   - Use **Backup & Verifikasi SQLite** (`POST /api/system/backup`) to create an online verified copy alongside backing up `data/.api.token` and vault key files.

## 2. Android Companion & Native Widgets

1. In LLAMREI **Sistem & Privasi -> Perangkat Tepercaya**, pair the Android device to receive a one-time `Device ID` and `Device Pairing Token` (`ltok_...`).
2. In the Android app **Server Config**:
   - Enter LAN URL (`http://<lan-ip>:4321`) and/or Tailscale Serve HTTPS URL (`https://<node>.<tailnet>.ts.net`).
   - Enter your `.api.token`, `Device ID`, and `Device Pairing Token`.
   - Grant **Exact Alarm** permission (`SCHEDULE_EXACT_ALARM`) and notification permission on Android 13+.
3. Hardware validation checklist (must be executed on a physical Android device):
   - Reboot test (`BOOT_COMPLETED` re-arms cached exact alarms and posts `boot_rearm` ack)
   - Offline widget mutation outbox -> reconnect reconciliation
   - Permission revocation (`SCHEDULE_EXACT_ALARM` / notifications disabled in OS Settings)
   - Device token revocation (`POST /api/devices/:id/revoke` produces HTTP 403 revocation state on Android without losing pending outbox)
