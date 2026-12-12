# RENCANA: Antigravity Studio di dalam Llamrei

> **Tujuan:** Arthur tidak lagi membuka Antigravity IDE (UI putih) atau Hermes untuk bekerja.
> Semua pekerjaan berpusat di **Llamrei web** (`http://127.0.0.1:4321` / Vite `:5173`).
> **Mesinnya Antigravity** (`agy`), **matanya OfficeCode** (pixel office), **otaknya agency skills** (20 keahlian).
>
> Status: **IMPLEMENTASI SELESAI & DIPERLUAS (2026-12-11).** Fase F0–F6 + 6-room OfficeCode `mirrorOnly: true`, Dual-Engine OpenCode CLI `$0`, dan `open_web_url` terverifikasi (`106/106` tes + Brave E2E). Lihat status kanonis di `docs/agent/PROJECT_STATE.md`.

---

## 0. Ringkasan keputusan arsitektur

```
┌──────────────────────────────────────────────────────────────┐
│  LLAMREI WEB  (React 19 + Vite + Tailwind 4)   :5173 / :4321 │
│                                                              │
│   ┌────────────────────────┐   ┌──────────────────────────┐  │
│   │  Chat Orchestrator     │   │  OfficeCode Panel        │  │
│   │  (@llamrei)            │   │  (iframe, pixel office)  │  │
│   │  "kerjakan skripsi X"  │   │  agent terlihat bekerja  │  │
│   └───────────┬────────────┘   └────────────▲─────────────┘  │
└───────────────┼─────────────────────────────┼────────────────┘
                │ POST /api/agent/...          │ POST /api/mirror/event
                ▼                              │
┌───────────────────────────────┐              │
│  LLAMREI SERVER (Node 24)     │──────────────┘
│  services/llamrei-agent.service.ts            (event bridge)
│  ai/antigravity-cli.ts  ──► runAntigravityCli()
│  db: agent_audit_logs  ──► SSE /api/events
└───────────────┬───────────────┘
                │ spawn
                ▼
┌──────────────────────────────────────────────────────────────┐
│  agy CLI  (~/.gemini/bin/agy)   — kuota Antigravity = GRATIS  │
│  --agent llamrei | researcher | skripsi-specialist | auditor  │
│  --output-format stream-json                                  │
│  plugin arthur-hq: 59 skills (20 agency-*) + hooks + rule     │
└──────────────────────────────────────────────────────────────┘
```

**Prinsip:**
1. **LLAMREI = satu-satunya UI.** Antigravity IDE & Hermes Desktop tidak dibuka lagi.
2. **`agy` = mesin.** Kuota Antigravity, biaya token $0.
3. **OfficeCode = mata.** Nol panggilan model (sudah dijamin upstream).
4. **`agent_audit_logs` = sumber kebenaran** aktivitas. Semua visualisasi diturunkan dari situ, bukan dari tebakan.
5. **OfficeCode tetap upstream-clean** → dipasang sebagai checkout terpisah, disambung lewat API-nya, bukan difork.

---

## 1. Yang SUDAH ADA (terverifikasi di kode)

Ini bukan rencana dari nol. Fondasinya sudah dibangun:

| Komponen | Lokasi | Bukti |
|---|---|---|
| Runner agy non-interaktif | `server/ai/antigravity-cli.ts` → `runAntigravityCli()` | export terverifikasi |
| Parser stream-json | `parseAgyStreamJsonLines()` | ada + ada test |
| **Parser tool call** | `parseAgyToolCall()` | **kunci untuk OfficeCode** |
| Pemetaan agen | `VALID_AGY_AGENTS = {llamrei, researcher, skripsi-specialist, independent-auditor}` | ada + ada test |
| Fallback model + budget | `services/ai-provider.service.ts` → `invokeAiWithFallback()`, `getAiBudgetSummary()` | ada + ada test |
| Audit log aktivitas | tabel `agent_audit_logs` (`tool_name`, `tool_args_json`, `status`) | dipakai di service |
| SSE ke frontend | `sseBus.emit('agent:message', …)`, `GET /api/events` | ada |
| Service agen utama | `services/llamrei-agent.service.ts` (~800 baris) | ada |
| Plugin Antigravity | `arthur-hq` v1.0.0: 59 skills (20 `agency-*`), 4 agent, 1 rule, 1 hook | `agy plugin list` |
| MCP WhatsApp | `llamrei-whatsapp` (stdio, enabled) | `agy mcp list` |
| Test suite | 20+ file test termasuk `antigravity-cli.test.ts`, `agent-stream.test.ts` | ada |

**Kesimpulan: yang kurang bukan mesin, tapi (a) OfficeCode, (b) event bridge, (c) panel UI, (d) roster tim, (e) dispatch paralel.**

---

## 2. Yang BELUM ADA (scope pekerjaan)

| # | Kekurangan | Dampak |
|---|---|---|
| G1 | OfficeCode tidak terpasang | tidak ada visualisasi |
| G2 | Tidak ada event bridge `agent_audit_logs` → OfficeCode | pixel office kosong |
| G3 | OfficeCode tidak tertanam di LLAMREI | harus buka tab lain |
| G4 | Roster "tim" (20 agency skill) tidak terlihat | Arthur tidak tahu siapa bekerja |
| G5 | Dispatch paralel multi-agen | hanya 1 agen per turn |
| G6 | Scoping workspace per agen | agen bisa menyentuh folder salah |

---

## 3. FASE EKSEKUSI

Setiap fase punya **gate bukti** — tidak boleh lanjut tanpa keluaran perintah nyata.

### FASE 0 — Baseline & verifikasi (30 menit)

Tujuan: pastikan fondasi benar-benar jalan sebelum menambah apa pun.

```bash
cd ~/AI/Proyek/LLAMREI
npm run typecheck
npm test                      # 20+ test, harus hijau
node --test server/tests/antigravity-cli.test.ts
```

**Gate F0:** semua test hijau + `npm run typecheck` bersih.
**Kalau gagal di sini:** STOP. Perbaiki fondasi dulu; jangan tambah lapisan.

---

### FASE 1 — OfficeCode berdiri sendiri (1–2 jam)

Tujuan: buktikan pixel office hidup dan bisa menerima event, **terpisah** dari LLAMREI.

```bash
cd ~
git clone https://github.com/ReBioNC/OfficeCode.git ~/AI/Proyek/OfficeCode
cd ~/AI/Proyek/OfficeCode
npm ci
npm run install:hermes        # jalur resmi yang didukung upstream
```

Lalu buka dashboard-nya dan kirim satu event uji:

```bash
curl -X POST http://127.0.0.1:<PORT>/api/mirror/event \
  -H 'Content-Type: application/json' \
  -d '{"runtime":"agy","agent":"researcher","workspace":"skripsi","timeline":[...]}'
```

**Gate F1:** dashboard menampilkan ≥1 agen bergerak dari event yang kita kirim sendiri.
**Risiko:** installer resmi hanya untuk OpenCode/Hermes. Kalau `install:hermes` mengubah config Hermes, **cadangkan dulu** `~/.hermes/config.yaml`.

**Catatan RAM:** mesin ini RAM total ~3,2 GB, tersedia ~678 MB, swap sudah terpakai. OfficeCode + Vite + agy bisa menekan memori. Kalau `min_free_memory_mb` Hermes (1536) memblokir, itu tanda nyata — bukan bug.

---

### FASE 2 — Event bridge: agy → OfficeCode (½–1 hari)

Tujuan: pixel office menggambar aktivitas **nyata** dari agy.

**Sumber event (sudah ada, tidak perlu dibuat):**
- `agent_audit_logs` → `tool_name`, `tool_args_json`, `status`, `created_at`
- `sseBus.emit()` → tambah channel `office:event`

**Pekerjaan:**
1. File baru `server/services/officecode-bridge.service.ts`
   - `mapAuditToMirrorEvent(row)` → payload OfficeCode
   - `postMirrorEvent(payload)` → HTTP POST ke OfficeCode, **timeout 800 ms, fail-open**
   - antrean in-memory + drop-oldest saat OfficeCode mati (jangan pernah memblokir agen)
2. Hook di `llamrei-agent.service.ts`: setiap `tool_name` tercatat → emit ke bridge
3. Hook di `antigravity-cli.ts`: `parseAgyToolCall()` sudah menghasilkan tool call — pakai itu untuk event real-time, bukan menunggu audit tertulis

**Aturan keras:** bridge **tidak boleh** menggagalkan turn agen. OfficeCode mati = visualisasi hilang, pekerjaan tetap jalan.

**Gate F2:** jalankan satu perintah nyata di Llamrei → muncul ≥3 event berbeda di OfficeCode (read → edit → run), dengan nama agen benar.
**Bukti:** log bridge + screenshot pixel office.

---

### FASE 3 — Tanam di LLAMREI (1 hari)

Tujuan: satu layar. Arthur tidak pindah tab.

**Pekerjaan:**
1. Komponen baru `src/components/OfficePanel.tsx`
   - `<iframe src="http://127.0.0.1:<PORT>">` — **iframe dulu, bukan port kode**
   - Alasan: OfficeCode tetap upstream-clean → `git pull` tetap aman
2. Panel bisa di-*resize* / di-*collapse* (OfficeCode sudah punya "Hide activity")
3. Sinkron tema: kirim `postMessage` tema LLAMREI → OfficeCode (light/dark mengikuti jam lokal)
4. Health check: kalau OfficeCode mati, panel menampilkan tombol "Nyalakan" — bukan kotak putih

**Gate F3:** buka LLAMREI → chat di kiri, pixel office di kanan, keduanya hidup dalam satu halaman.
**Bukti:** screenshot satu layar.

---

### FASE 4 — Roster tim yang terlihat (1 hari)

Tujuan: Arthur melihat **siapa saja yang tersedia dan siapa sedang bekerja**.

**Pekerjaan:**
1. `src/components/TeamRoster.tsx` — kartu per agen:
   - nama, peran, status (`idle` / `working` / `waiting-approval`), tugas aktif
2. Sumber: `VALID_AGY_AGENTS` (4 agen) + `agent_audit_logs` terakhir per agen
3. Pemetaan **20 `agency-*` skill → spesialisasi agen**, supaya "tim" terasa nyata:
   - `researcher` → `agency-software-architect`, `agency-code-reviewer`, `agency-ai-engineer`, …
   - `skripsi-specialist` → skill akademik
   - `independent-auditor` → `agency-application-security-engineer`, `agency-ai-generated-code-security-auditor`
   - `llamrei` → orkestrator, tidak memegang skill teknis
4. Tampilkan di roster sebagai *badge keahlian*, bukan agen terpisah
   → **hindari 20 agen palsu**; 4 agen nyata + badge keahlian

**Gate F4:** roster menampilkan 4 agen dengan status benar; saat satu agen bekerja, kartunya berubah `working` **tanpa refresh**.

---

### FASE 5 — Orchestrator dispatch (2 hari)

Tujuan: chat di Llamrei → pekerjaan dibagi ke beberapa agen.

**Pekerjaan:**
1. Endpoint `POST /api/agent/dispatch` — terima `{ goal, agents: [...], workspace }`
2. `runAntigravityCli()` dipanggil berurutan dulu; paralel (maks 2) hanya jika `available > 600 MB` (lihat §5.1)
3. Setiap agen punya `workspace` sendiri (`--add-dir`)
4. Hasil digabung ke satu balasan orkestrator (@llamrei), bukan 4 balasan terpisah
5. **Circuit breaker 3 iterasi** (sudah jadi pola di `rules/AGENTS.md` — pakai yang sama)

**Gate F5:** satu perintah → 2 agen bekerja paralel → keduanya terlihat di pixel office → satu ringkasan gabungan.
**Risiko:** 2 agen × agy = memori besar. Ukur dulu; kalau swap jebol, turunkan ke 1 + antrean.

---

### FASE 6 — Scoping & gate keselamatan (1 hari)

Tujuan: agen tidak menyentuh folder yang salah.

**Pekerjaan:**
1. Peta domain (sudah ada di `arthur-hq/rules/AGENTS.md` — 6/7 domain): skripsi, LK-FEB/Portal, tugas kuliah, trading, ricing/infra, personal
2. Setiap agen dibatasi `--add-dir` ke domainnya saja
3. Hook `PreToolUse` → `safety_guard.py` (sudah ada) diperluas: tolak tulis di luar domain
4. `agy` mendukung `--dangerously-skip-permissions` — **JANGAN dipakai** di orkestrator

**Gate F6:** agen skripsi mencoba menulis ke folder Portal → ditolak hook, tercatat di audit log.

---

## 4. Peta kekurangan → fase

| # | Kekurangan | Fase |
|---|---|---|
| G1 | OfficeCode tidak terpasang | F1 |
| G2 | Event bridge | F2 |
| G3 | Tanam di LLAMREI | F3 |
| G4 | Roster tim | F4 |
| G5 | Dispatch paralel | F5 |
| G6 | Scoping & gate | F6 |

---

## 5. Risiko (jujur)

| Risiko | Tingkat | Mitigasi |
|---|---|---|
| **RAM** — terukur 2026-12-11: total **3.355 MB**, terpakai **2.658 MB**, tersedia **696 MB**, swap **2.274 / 3.521 MB terpakai (65%)** | **KRITIS** | Lihat §5.1 di bawah — ini bisa menggagalkan seluruh rencana kalau diabaikan |
| Installer OfficeCode menyentuh config Hermes | Sedang | Backup `~/.hermes/config.yaml` sebelum `install:hermes` |
| OfficeCode upstream berubah (API `mirror/event`) | Sedang | Bridge diisolasi 1 file; kalau API berubah, hanya 1 file diperbaiki |
| `agy` stream-json berubah format | Sedang | `parseAgyStreamJsonLines` sudah ada test — jadikan regression guard |
| Port bentrok (:4321, :5173, port OfficeCode) | Rendah | Semua port dikonfigurasi, bukan hardcode |
| 2 agen menulis file yang sama | Sedang | Scoping domain F6 + satu workspace per agen |

### 5.1 Risiko KRITIS: memori

Diukur langsung pada 2026-12-11:

```
               total   used   free   available
Mem:            3355   2658    255        696      MB
Swap:           3521   2274   1247                 MB  (65% terpakai)
```

**Ini bukan peringatan teoretis.** 696 MB tersedia, dan swap sudah dua pertiga terpakai. Rencana ini menambah:

| Komponen baru | Perkiraan RSS |
|---|---|
| OfficeCode dashboard (Node + Vite build) | 200–400 MB |
| Proses `agy` per agen | 150–300 MB |
| LLAMREI server + Vite dev | sudah berjalan |
| Bridge service | < 20 MB |

**Dua agen paralel + OfficeCode bisa melewati batas dan memicu OOM killer** — yang dibunuh kernel biasanya bukan yang kita pilih.

**Mitigasi wajib, bukan opsional:**
1. **Ukur sebelum bangun.** Jalankan `free -m` di setiap gate. Kalau `available < 400 MB`, jangan lanjut.
2. **F5 diturunkan default-nya ke 1 agen paralel**, bukan 2. Paralel jadi opsi yang harus diaktifkan sadar, bukan default.
3. **OfficeCode harus bisa dimatikan** tanpa mengganggu pekerjaan — ini konsekuensi desain bridge *fail-open* di F2, bukan sekadar fitur.
4. **Matikan `hermes-gateway`** (saat ini `disabled` tapi masih `active`, ~475 MB RSS) sebelum F1. Itu satu-satunya sumber 475 MB yang bisa dibebaskan tanpa kehilangan apa pun yang belum kamu putuskan.
5. **Pertimbangkan menutup Vite dev server** saat mengukur produksi; pakai `npm run build` + `npm start` untuk baseline yang jujur.

**Kalau setelah semua ini masih tidak cukup:** rencana ini tetap bisa jalan, tapi **tanpa F5 (dispatch paralel)**. Satu agen + pixel office sudah memenuhi 90% tujuan Arthur.

---

## 6. Definisi "selesai"

Arthur bisa, **tanpa membuka Antigravity IDE atau Hermes Desktop**:

1. Buka `http://127.0.0.1:4321`
2. Mengetik perintah ke @llamrei di panel chat
3. Melihat agen-agen bergerak di pixel office, dengan nama dan keahliannya
4. Mendapat satu ringkasan hasil
5. Biaya model: **$0** (kuota Antigravity)

---

## 7. Urutan yang disarankan untuk dieksekusi

```
F0 (baseline, 30m)  →  F1 (OfficeCode hidup, 1-2j)  →  F2 (bridge, ½-1h)
   →  F3 (tanam, 1h)  →  F4 (roster, 1h)  →  F5 (dispatch, 2h)  →  F6 (gate, 1h)
```

**Berhenti di setiap gate.** Kalau F1 gagal, jangan lanjut F2 — kita tidak akan tahu apakah masalahnya di fondasi atau di jembatan.

**Estimasi total:** 3–4 hari kerja terfokus.

---

## 8. Yang TIDAK termasuk rencana ini

- Menyalin 23 profil Hermes → sengaja ditolak; 4 agen + badge keahlian lebih jujur dan lebih murah dirawat
- Fork OfficeCode → sengaja ditolak; iframe + API menjaga upstream tetap bersih
- Menghapus Hermes → tetap hidup sebagai cadangan & sumber skill
- Migrasi data LLAMREI → tidak ada perubahan skema selain kolom audit yang sudah ada
