# RENCANA: Penyatuan Llamrei + Antigravity IDE (Single Unified IDE App)

> **Status: SUPERSEDED by LLAMREI Native IDE (2026-12-14) — see [`docs/adr/ADR-001-llamrei-native-ide-shell.md`](./docs/adr/ADR-001-llamrei-native-ide-shell.md)**
>
> Dokumen ini **tidak lagi menjadi target utama** (arah produk beralih ke **LLAMREI Native IDE** sebagai shell utama dengan Antigravity `agy` / ACP sebagai runtime internal). Catatan valid mengenai lifecycle Core `:4321`, local-first, OfficeCode opsional/on-demand, dan anggaran RAM host tetap dipertahankan sebagai referensi historis. Kode, tes, dan status implementasi aktual mengacu pada [`docs/agent/PROJECT_STATE.md`](./docs/agent/PROJECT_STATE.md) dan [`docs/agent/DECISIONS.md`](./docs/agent/DECISIONS.md).

---

## 0. Konteks & Evolusi dari `PLAN-ANTIGRAVITY-STUDIO.md`

Pada [`docs/PLAN-ANTIGRAVITY-STUDIO.md`](./PLAN-ANTIGRAVITY-STUDIO.md) (`2026-12-11`), alur kerja dipusatkan di jendela web Brave (`start-llamrei.sh` -> Vite `:5173` + `brave-browser --app`) dan tidak membuka Antigravity IDE karena tampilannya masih polos.

Rencana baru ini membalik titik berat antarmukanya menjadi **satu aplikasi IDE terpadu**:
1. **Tidak membuka Brave untuk Llamrei** dan tidak menjalankan Vite dev (`:5173`) di pemakaian harian.
2. **Antigravity IDE (`v1.107.0`) di-ricing** agar selaras dengan estetika *Graphite Mac* pada desktop Debian 13 XFCE (`~/Documents/ArthurHQ/projects/debian-desktop-ricing.md`).
3. **Llamrei UI ditanam langsung di dalam Antigravity IDE** melalui ekstensi VS Code lokal ringan (atau sidecar bila didukung penuh oleh IDE), sementara backend `LLAMREI` (`server/index.ts` di `127.0.0.1:4321`) diringankan menjadi **core service headless**.
4. **Otak utama agen tetap terpusat di Antigravity IDE** melalui plugin global `~/.gemini/config/plugins/arthur-hq/` (`llamrei`, `researcher`, `skripsi-specialist`, `independent-auditor`, 59 skill, `rules/AGENTS.md`, `hooks.json`) serta MCP `llamrei-whatsapp`, `wiki`, dan `memos`.

---

## 1. Arsitektur Target

```text
+-----------------------------------------------------------------------------+
|  ANTIGRAVITY IDE (v1.107.0, Tema Graphite Mac)                              |
|  Binary : /home/arthurreezan/Downloads/AI/Antigravity-IDE/bin/antigravity-ide
|  Config : ~/.config/Antigravity IDE/User/settings.json                      |
|                                                                             |
|  +---------------------------+  +----------------------------------------+  |
|  | Activity Bar / Sidebar    |  | Editor Group / Agent Chat Panel        |  |
|  | [Llamrei Hub Extension]   |  |                                        |  |
|  | - Status :4321 & WA       |  | - Otak Utama: plugin arthur-hq         |  |
|  | - Pintasan Tab/Panel      |  |   (@llamrei, @researcher, 59 skills)   |  |
|  | - Webview Panel (:4321)   |  | - Editor Kode / Skripsi / Vault        |  |
|  +-------------+-------------+  +-------------------+--------------------+  |
+----------------|------------------------------------|-----------------------+
                 | Webview iframe + portMapping       | MCP (llamrei-whatsapp,
                 | HTTP + SSE same-origin 127.0.0.1   | wiki, memos, opsional :4321)
                 v                                    v
+-----------------------------------------------------------------------------+
|  LLAMREI CORE SERVICE (Headless, NODE_ENV=production, 127.0.0.1:4321)       |
|  Entry  : node server/index.ts (template: docs/deploy/llamrei-core.service) |
|  UI     : dist/ (code-split ~110.17 kB gzip, tanpa Vite dev :5173)          |
|  Daemon : SQLite Vault (001-015), Baileys WA, Alarms, Android Widget Sync   |
|  Note   : OfficeCode (:8787) hanya on-demand; tidak auto-spawn di boot      |
+-----------------------------------------------------------------------------+
```

### Mengapa Backend `LLAMREI` Tetap Ada (Tetapi Diringankan)
- **Tetap dipertahankan di `:4321`:** SQLite database + encrypted secret vault, koneksi `@whiskeysockets/baileys` WhatsApp, scheduled chat/alarm, endpoint sinkronisasi Android (`/api/mobile-widget/*`), dan domain verticals (Personal Finance, Trading Pro, Academic OS, CRM, Life OS) — fitur-fitur ini tidak dimiliki oleh Antigravity IDE.
- **Diringankan dari beban harian:**
  - Tidak ada jendela Brave (`brave-browser --app`) maupun proses Vite dev (`:5173`).
  - Tidak menjalankan dua orkestrator agen sekaligus (saat bekerja di IDE, gunakan chat IDE langsung alih-alih memicu banyak sub-proses `agy -p` dari web Studio).
  - `OfficeCode` (`:8787`) tetap *strictly on-demand* sesuai `server/index.ts` (hanya aktif saat rute `/api/officecode/...` dipanggil) dan repo `/home/arthurreezan/Documents/Proyek-AI/OfficeCode` tetap *upstream-clean*.

---

## 2. Invarian & Batasan Teknis

1. **Kepatuhan `docs/agent/DECISIONS.md`:**
   - Menjaga seluruh keamanan Phase 08–11 (`isOriginAllowed`, `hasLocalRequestHeaders`, default-deny media permissions, SSRF guard, paired Android `ltok_` tokens, Trading HOLD gate).
   - Menjaga `127/127` server tests, `typecheck`, dan budget chunk `dist/` (`<500 kB` main chunk).
   - Patuh pada Google Antigravity Additional Terms Section 6 (`agy` tidak dibungkus jadi proxy umum atau loop latar).
2. **Anggaran RAM Host (`3,28 GiB` total, Ryzen 3 3250U / Vega 3):**
   - Sesuai `~/Documents/ArthurHQ/preferences/environment-and-tooling.md`, RAM bebas saat kerja berkisar `~561–696 MiB`.
   - Ekstensi IDE harus murni JavaScript ringan tanpa bundler/dependency berat, dan Webview tidak perlu menumpuk proses Electron/Chromium terpisah seperti Brave.
3. **Kesiapan Teknis `server/index.ts` Saat Ini:**
   - `serveStaticAsset` (`server/index.ts` baris 1140–1155) melayani `dist/` tanpa header `X-Frame-Options: DENY`.
   - `isOriginAllowed` (`server/index.ts` baris 1186–1196) mengizinkan origin same-host `http://127.0.0.1:4321`, sehingga `<iframe>` loopback dengan origin `http://127.0.0.1:4321` tetap kompatibel tanpa melemahkan proteksi CSRF.
4. **Batasan Sandbox Webview yang Perlu Diuji:**
   - Di dalam Webview VS Code / Antigravity IDE, API browser tertentu seperti `SpeechRecognition` (mikrofon STT Phase 08) atau `window.open()` bisa dibatasi oleh sandbox iframe Electron. Perlu uji langsung di Fase 3 dan fallback terkendali bila dibutuhkan.

---

## 3. Tahapan Implementasi (Jika Disetujui Nanti)

### Fase 0 — Baseline, Backup & Snapshot
- Salin cadangan `~/.config/Antigravity IDE/User/settings.json` (saat ini hanya berisi `"files.saveConflictResolution": "overwriteFileOnDisk"`).
- Catat daftar ekstensi aktif di `~/.antigravity-ide/extensions/` dan snapshot `git status` repo `LLAMREI` (`feat/antigravity-studio`, pertahankan semua perubahan kotor yang sudah ada).
- Catat pemakaian RAM baseline (IDE saja vs IDE + `node server/index.ts` production).

### Fase 1 — Ricing Antigravity IDE (*Graphite Mac*)
- **Target:** `~/.config/Antigravity IDE/User/settings.json` (dan ekstensi tema bila diinginkan).
- **Langkah:**
  - Terapkan palet `workbench.colorCustomizations` bernuansa charcoal/graphite (`#101113`, `#1B1D20`, `#282B30`) agar serasi dengan tema desktop `WhiteSur-Dark` / `MacTahoe-dark`.
  - Rapikan tipografi (UI font `Inter` bila tersedia, editor font bersih), kurangi visual noise (misal minimap opsional nonaktif, kontrol animasi ringan agar hemat GPU Vega 3), dan tata posisi panel agent chat + sidebar.
  - **Opsional:** Pasang tema/ikon VS Code atau `Custom UI Style` (`subframe7536.custom-ui-style`) hanya jika diinginkan penyesuaian CSS sudut membulat/layout di luar `settings.json` standar.

### Fase 2 — Backend Headless `llamrei-core` (`:4321`)
- **Langkah:**
  - Pastikan `npm run build` di `/home/arthurreezan/Documents/Proyek-AI/LLAMREI` menghasilkan `dist/` terbaru.
  - Siapkan mode jalankan headless `NODE_ENV=production LLAMREI_HOST=127.0.0.1 LLAMREI_PORT=4321 node server/index.ts` (bisa memakai unit `systemd --user` berbasis [`docs/deploy/llamrei-core.service.example`](./deploy/llamrei-core.service.example), atau dipicu oleh ekstensi IDE).
  - Biarkan [`start-llamrei.sh`](../start-llamrei.sh) tetap ada sebagai fallback bila suatu saat butuh membuka versi Brave secara terpisah (atau buat skrip terpisah khusus mode headless).

### Fase 3 — Penyatuan UI Llamrei ke Dalam Antigravity IDE
- **Uji Kelayakan Awal:**
  1. Uji buka `http://127.0.0.1:4321/` via `Simple Browser: Show` di Antigravity IDE untuk verifikasi rendering `dist/`, SSE `/api/events`, dan mutasi API same-origin.
  2. Cek apakah Antigravity IDE `v1.107.0` juga merender plugin `sidecars/` (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) atau hanya Antigravity 2.0 yang merender `AUX_PANE`.
- **Bangun Ekstensi Lokal Ringan (`~/.antigravity-ide/extensions/llamrei-ide/`):**
  - `package.json` + `extension.js` murni (0 runtime dependency eksternal).
  - **Activity Bar Container ("Llamrei"):** ikon khusus + menu ringkas/launcher untuk membuka UI Llamrei.
  - **Webview Panel / Sidebar View:** memuat `http://127.0.0.1:4321/` dengan `portMapping` ke `4321` dan opsi hemat memori (non-eager load sebelum dibuka).
  - **Status Bar Item:** menampilkan status kesehatan `llamrei-core :4321` (`GET /api/system/health` atau ping loopback) + aksi cepat start/buka panel.
  - **Penanganan Batasan Sandbox:** tombol buka tautan eksternal diteruskan aman lewat `vscode.env.openExternal`, dan dokumentasikan perilaku mic/STT di dalam Webview.

### Fase 4 — Penyatuan "Otak Utama" (`arthur-hq` Plugin + Opsional MCP Bridge)
- **Plugin `~/.gemini/config/plugins/arthur-hq/`:**
  - Pertahankan Two-Agent Studio (`@llamrei`, `@researcher`), `skripsi-specialist`, `independent-auditor`, 59 skills, `rules/AGENTS.md`, `hooks.json`, dan kontrak memori tunggal `~/Documents/ArthurHQ`.
  - *(Opsional)* Tambahkan MCP tool tipis untuk membaca/membuat item langsung ke REST API `http://127.0.0.1:4321` (Tasks, Alarms, Finance summary, Academic OS), sehingga agen di chat IDE bisa bertindak sebagai otak tunggal atas data Llamrei tanpa harus membuka tab UI setiap saat.

---

## 4. Kriteria Verifikasi (Saat Dieksekusi Nanti)

- [ ] Antigravity IDE tampil dengan skema warna *Graphite Mac* dan `settings.json` memiliki backup rollback.
- [ ] `NODE_ENV=production node server/index.ts` berjalan stabil di `127.0.0.1:4321` melayani `dist/` tanpa proses Vite `:5173` dan tanpa Brave.
- [ ] Ekstensi `llamrei-ide` memuat dashboard `:4321` di dalam Antigravity IDE dengan fetch + SSE real-time berjalan normal.
- [ ] Status perilaku Web Speech STT & popup eksternal di dalam Webview IDE terverifikasi jujur (berfungsi atau fallback).
- [ ] `npm run typecheck`, `npm test` (`127/127`), dan `npm run build` di `LLAMREI` tetap lulus tanpa regresi.
- [ ] Total pemakaian RAM workstation (`3,28 GiB`) tetap stabil tanpa swap thrashing.

---

## 5. Keputusan Terbuka untuk Arthur (TERJAWAB — 2026-12-14)

1. **Penempatan UI Llamrei di IDE:** **Tab penuh di area editor** (di tengah, bisa split kanan/kiri dengan kode).
2. **Lifecycle Backend `:4321`:** **Hanya menyala saat Antigravity IDE dibuka** (dikelola oleh ekstensi IDE, bukan `systemd --user` *always-on*).
3. **Kedalaman Ricing IDE:** Pakai **`settings.json` + theme extension + `Custom UI Style`** (`subframe7536.custom-ui-style`) untuk penyesuaian CSS sudut membulat dan gaya chrome ala macOS.
4. **Penamaan Plugin:** Plugin `~/.gemini/config/plugins/arthur-hq` diubah/ditampilkan menjadi **`llamrei`** (pastikan referensi path/registrasi plugin tetap sinkron).
