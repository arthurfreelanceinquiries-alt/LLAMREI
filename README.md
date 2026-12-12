# Llamrei — Personal Command, Phone Hub & Life OS

> **Pusat Komando Personal Local-First & Antigravity Studio:** Manajemen kerja mendalam ala ClickUp, sistem alarm tugas 2-tingkat, asisten cerdas JARVIS/LLAMREI dengan 4-agen orchestration, kontrol suara/visi opt-in & sandbox web, modul Akademik/Trading Pro/Keuangan/CRM, kendali smartphone NectarLink + suite widget native Android (Kotlin), serta diagnostik & backup SQLite terverifikasi.

[![Node.js](https://img.shields.io/badge/Node.js-24%2B-green.svg)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19.0-blue.svg)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4.0-38bdf8.svg)](https://tailwindcss.com/)
[![SQLite](https://img.shields.io/badge/Database-SQLite-003B57.svg)](https://www.sqlite.org/)
[![Android SDK](https://img.shields.io/badge/Android-SDK%2035-3DDC84.svg)](https://developer.android.com/)
[![Tailscale](https://img.shields.io/badge/Network-Tailscale%20Mesh-gray.svg)](https://tailscale.com/)
[![Tests](https://img.shields.io/badge/Tests-124%2F124%20Passing-brightgreen.svg)]()

---

## 📖 Dokumen Induk & Spesifikasi

- **[DOKUMEN INDUK & BLUEPRINT SISTEM (v3.0)](DOKUMEN_INDUK_LLAMREI.md)**
- **[LLAMREI 4 MASTER UPGRADE PLAN](docs/LLAMREI_4_MASTER_UPGRADE_PLAN.md)** & **[DESIGN SYSTEM](docs/LLAMREI_DESIGN_SYSTEM.md)**
- **[ASCENSION PROGRESS & VERIFICATION LOG](docs/ASCENSION_PROGRESS.md)**
- **[ALWAYS-ON PRIVATE HOST & ANDROID GUIDE](docs/deploy/ALWAYS_ON_HOST.md)**

---

## ⚡ Fitur Utama Sistem

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    LLAMREI COMMAND HUB & ANTIGRAVITY STUDIO                 │
├──────────────────┬───────────────────┬───────────────────┬──────────────────┤
│ 1. ClickUp & OS  │ 2. Studio & Agent │ 3. Comms & CRM    │ 4. Domains Pro   │
│ • Hierarki Penuh │ • Antigravity CLI │ • Pusat WhatsApp  │ • Trading Pro    │
│ • List/Board/Cal │ • $0 OpenCode CLI │ • Inbox Terpadu   │ • Akademik & APA │
│ • Hard Alarm 2Lv │ • Voice/Vision*   │ • Scheduled Queue │ • Keuangan Pribadi│
│ • Sentinel Rules │ • Sandboxed Web   │ • CRM Follow-ups  │ • Riset & DOCX   │
├──────────────────┴───────────────────┴───────────────────┴──────────────────┤
│ 5. Phone Hub & Suite Widget Android Native (Kotlin + Offline Outbox)        │
│ • All-in-One (4×3), Task (3×2), Alarm (2×2), Reminder (3×2)                 │
│ • Token perangkat SHA-256 + Ack & Boot Re-arm + Exact Alarm Diagnostics     │
├──────────────────────────────────────┬──────────────────────────────────────┤
│ 6. Knowledge Vault & Privacy         │ 7. Host, Backup & Jaringan Mesh      │
│ • SQLite FTS5 + Opt-In Ollama Hybrid │ • Loopback 127.0.0.1 + Tailscale     │
│ • Scrub PII Konteks AI (Default-Off) │ • Online VACUUM INTO + Integrity Chk │
│ • Approval Card & Binding Idempoten  │ • Unit systemd: docs/deploy/         │
└──────────────────────────────────────┴──────────────────────────────────────┘
```
*\*Kapabilitas mikrofon, layar, kamera, dan browser terisolasi bersifat default-deny (opt-in eksplisit per kapabilitas).*

---

## 🚀 Panduan Memulai Cepat (Quick Start)

### Prasyarat
- **Node.js:** Versi 24 atau lebih baru (`node -v`, diuji lokal pada Node v26.12.1)
- **Browser:** Brave / Chromium (untuk desktop app mode & pengujian headless CDP)
- *(Opsional)* **OpenJDK 21 + Android SDK 35:** Untuk kompilasi APK/AAB Android lokal
- *(Opsional)* **Rust / Cargo:** Diperlukan jika ingin membundel aplikasi desktop Tauri 2

### 1. Instalasi Dependensi & Build
```bash
npm ci
npm run build
```

### 2. Menjalankan Dashboard
```bash
# Mode pengembangan (Vite :5173 + API :4321):
npm run dev

# Mode produksi (UI statis tersaji dari :4321):
npm start
```

### 3. Pengujian & Verifikasi Lokal
```bash
# Typecheck frontend + server:
npm run typecheck

# 124 automated unit/integration tests pada SQLite in-memory sekali pakai:
LLAMREI_DB_PATH=:memory: LLAMREI_DISABLE_LIBSECRET=1 npm test

# Verifikasi migrasi (001-015), online VACUUM INTO backup, & restore terisolasi:
node scripts/verify-backup-restore.mjs

# Pengujian UI browser headless Brave CDP (membutuhkan server berjalan):
node scripts/e2e-browser-check.mjs --url http://127.0.0.1:4321
node scripts/verify-ui-e2e.mjs --url http://127.0.0.1:4321
```

---

## 📱 Suite Widget Android & Always-On Host

- Panduan host systemd + Tailscale Serve + pairing perangkat tepercaya (`ltok_`): lihat **[docs/deploy/ALWAYS_ON_HOST.md](docs/deploy/ALWAYS_ON_HOST.md)** dan **[docs/deploy/llamrei-core.service.example](docs/deploy/llamrei-core.service.example)**.
- Kompilasi debug APK offline di host yang memiliki Java 21 + Android SDK 35:
  ```bash
  cd android-widgets && ./gradlew assembleDebug --offline --no-daemon
  ```
- Script rilis APK/AAB: `./scripts/build-apk.sh` dan `./scripts/build-android-bundle.sh`.

---

## 🔒 Privasi & Keamanan (Local-First Sovereign Architecture)

- **Default-Deny Permissions:** Kapabilitas media, aksi browser sandbox, penagihan berbayar, dan konteks cloud AI nonaktif secara bawaan.
- **Tanpa Port Publik & CSRF Guards:** Server terikat ke `127.0.0.1`; sesi jarak jauh membutuhkan `LLAMREI_REMOTE_ORIGIN` HTTPS (misalnya Tailscale Serve), cookie `HttpOnly; Secure`, pemeriksaan `Origin`, serta token per-perangkat SHA-256 (`ltok_`) untuk klien Android.
- **SSRF & CSV Protection:** Pratinjau web terisolasi memblokir skema non-HTTPS, kredensial URL, redirect lintas hop, dan alamat loopback/privat/CGNAT/link-local. Impor CSV Trading Pro menetralkan formula (`=`, `+`, `-`, `@`).

---

## 📄 Lisensi
Hak Cipta © 2026 Arthur Reezan. Seluruh hak cipta dilindungi undang-undang.
