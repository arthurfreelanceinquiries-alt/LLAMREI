# Plan perbaikan LLAMREI

Dec 14, 2026 · @Arthur

## Ringkasan

Mulai dari Fase 0. Isinya perubahan kecil yang menutup ketiga temuan P0, atau membendungnya sampai Fase 2 memberi batas yang sebenarnya. Kode temuan (F-01 dan seterusnya) merujuk ke [dokumen audit](https://claude.ai/artifact/PsA4wKn5wRf6LTV4KFmCjS).

&#91;embedded content: urutan dan ketergantungan fase\]

| Fase | Tujuan | Temuan | Ukuran | Lulus kalau |
| --- | --- | --- | --- | --- |
| 0 | Tutup celah | F-01, F-02 (sementara), F-03 (sebagian), F-04, F-08 | Kecil | Perangkat lain ditolak, kirim gagal tidak tercatat terkirim |
| 1 | Satu sumber kebenaran | F-06, F-18 | Kecil | Tidak ada dokumen yang saling bertentangan |
| 2 | Batas aksi dan sandbox agent | F-02, F-03, F-07, F-10, F-15 | Besar | Agent tidak bisa baca rahasia atau mengubah Core |
| 3 | Tahan gagal dan data bersih | F-11, F-12, F-13 | Sedang | Latihan restore berhasil |
| 4 | Run agent tercatat | F-05 | Sedang | Setiap run berakhir dengan status tersimpan |
| 5 | Rapikan UI | F-17 | Besar | Semua 18 tab punya tujuan baru |
| 6 | IDE dan perangkat | F-09, F-14, F-16, F-19 | Sedang | Tes di perangkat asli lulus |

Ukuran bersifat relatif, bukan perkiraan waktu. Repo belum berubah sejak audit (`main` di `30b5eb5`).

## Sebelum mulai

### Lakukan sekarang, tanpa mengubah kode

1. Jangan jalankan `start-llamrei.sh` atau `npm run dev` di jaringan yang tidak kamu percaya.
2. Untuk pemakaian harian: `npm run build`, lalu `npm start`, lalu buka `http://127.0.0.1:4321`.
3. Kalau mode dev pernah jalan di Wi-Fi umum: hapus `data/.api.token`, jalankan ulang (token baru dibuat), lalu pasang lagi di HP.
4. Kalau Tailscale Serve pernah disetel lewat `scripts/setup-tailscale.sh`, arahkan ke port 4321. Skrip itu default-nya 5173.
5. Salin seluruh folder `data/` ke disk lain yang terenkripsi, saat LLAMREI sedang mati.
6. Jangan dispatch agent ke domain `platform` atau `personal` sampai Fase 0 selesai.

### Keputusan yang saya butuhkan

Kalau tidak dijawab, saya pakai pilihan default.

| Keputusan | Default | Dipakai di |
| --- | --- | --- |
| Perlu akses dari HP lewat LAN biasa? | Tidak, Tailscale Serve saja | Fase 0 |
| Boleh agent hanya membaca (tidak menulis file) sampai sandbox siap? | Ya | Fase 0 |
| Ruang kerja utama: Antigravity IDE atau Studio? | IDE untuk kode, Studio untuk lainnya | Fase 1 |
| File pribadi dan akademik boleh ke model gratis yang bisa melatih dari data? | Tidak | Fase 2 |
| Backup di luar laptop disimpan di mana? | Drive eksternal terenkripsi | Fase 3 |
| Data contoh di database yang sekarang boleh dibersihkan? | Ya, setelah kamu lihat daftarnya | Fase 3 |
| Modul mana yang dipakai tiap minggu? | Finance, Trading, CRM, Phone Hub ditunda | Fase 5 |

## Fase 0: Tutup celah

Tujuh tugas kecil. Setiap tugas diawali tes yang gagal, lalu diperbaiki.

| Tugas | Perubahan | Berkas | Tes selesai |
| --- | --- | --- | --- |
| T0.1 Tutup akses jaringan (F-01) | Default host Core dan Vite menjadi `127.0.0.1` | `scripts/dev.mjs:7`, `vite.config.ts:28` | Permintaan dari perangkat lain dengan `Host: localhost` tidak tersambung |
| T0.2 Peluncur harian pakai hasil build (F-01) | Build bila perlu, `npm start`, buka port 4321, cek `/api/health`, tanpa path yang dikunci ke satu komputer. Default port Tailscale jadi 4321 | `start-llamrei.sh`, `scripts/setup-tailscale.sh:4` | Peluncur jalan tanpa Vite |
| T0.3 Agent hanya baca (F-02, sementara) | `agy` memakai `--mode plan --sandbox`; OpenCode selalu `plan` | `server/ai/antigravity-cli.ts:276-290`, `server/ai/opencode-cli.ts:48-53` | Run tidak bisa membuat file penanda di workspace |
| T0.4 Jangan buang pesan error `agy` (temuan baru) | Tangkap stderr. Tool yang ditolak tidak boleh dilaporkan sukses | `server/ai/antigravity-cli.ts:345` | CLI palsu yang menolak tool menghasilkan status bukan sukses |
| T0.5 Status kirim jujur (F-04) | Tidak tersambung = gagal. Error saat kirim = `unknown`. Hanya yang terkonfirmasi disimpan sebagai terkirim | `server/services/whatsapp-baileys.service.ts:208-252`, `src/App.tsx:903, 1291` | Socket mati dan socket error tidak menghasilkan baris terkirim |
| T0.6 Batasi kunci pengaturan (F-03) | Hanya kunci yang dikenal dan bertipe benar | `server/index.ts:1112-1121` | Kunci asing ditolak dengan 400 |
| T0.7 Cabut `agy` sebagai model chat (F-08) | Hapus dari pilihan provider chat. Dispatch agent tetap ada | `server/services/ai-provider.service.ts:316, 666, 699-735`, `src/components/modals/SettingsModal.tsx:44, 232` | Setelan lama `antigravity_cli` jatuh ke `auto` |

Hal yang perlu diperhatikan:

- **T0.4 ditemukan saat menyusun plan.** Di mode headless, tool yang butuh izin ditolak diam-diam dan `agy` tetap keluar dengan kode 0 ([dokumentasi](https://antigravity.google/docs/cli/headless/)). LLAMREI sekarang membuang stderr, jadi penolakan itu tidak terlihat.
- **T0.5:** tes lama di `server/tests/baileys.test.ts:26-28` mengharapkan sukses padahal tidak tersambung. Tes itu harus diubah.
- **T0.3 bukan batas keamanan.** `--sandbox` diam saja bila sistem tidak mendukungnya, dan mode plan adalah perilaku agent. Cek dulu `agy --help` di laptopmu mendukung kedua flag ([referensi](https://antigravity.google/docs/cli/reference/)). Batas sebenarnya ada di Fase 2.
- **Efek samping:** sinkron HP lewat LAN berhenti, dan agent sementara tidak bisa menulis file.

## Fase 1: Satu sumber kebenaran

Hanya dokumen dan CI. Fase ini mencegah agent bekerja dari instruksi yang sudah basi.

| Tugas | Perubahan |
| --- | --- |
| T1.1 Tetapkan batas wewenang Core (F-06) | Tulis bahwa Core mengatur data dan integrasi LLAMREI. Aksi agent bawaan IDE hanya diamati |
| T1.2 Perbarui blueprint | Terapkan amandemen A1 sampai A10 di Bagian 7 dokumen audit |
| T1.3 Masukkan blueprint ke `main` | Merge PR #9 setelah diperbarui |
| T1.4 Satu berkas status (F-18) | Perbarui `PROJECT_STATE.md`, `OPEN_TASKS.md`, `.agent/CURRENT_TASK.md`. Di `AGENTS.md`, buang baseline `7797785` dan branch `develop/llamrei-4`, yang tidak ada lagi di GitHub |
| T1.5 Arsipkan rencana lama | `PLAN-ANTIGRAVITY-STUDIO.md`, `PLAN-LLAMREI-IDE-UNIFICATION.md`, PRD di root. Label "Selesai" di `DOKUMEN_INDUK` diganti taksonomi status |
| T1.6 Rapikan CI dan README | CI jalan saat push ke `main`. Badge tes mengikuti angka CI |

**Lulus kalau** agent baru bisa memulai dari satu berkas, dan tidak ada dua dokumen yang berbeda soal baseline, wewenang, atau status.

## Fase 2: Satu batas aksi dan sandbox agent

Ini fase terpenting. Urutannya tidak boleh ditukar: uji sandbox, pindahkan data, baru wajibkan login di loopback. Login tanpa sandbox tidak berguna, karena agent yang berjalan sebagai kamu bisa membaca token.

| Tugas | Perubahan | Berkas utama |
| --- | --- | --- |
| T2.1 Uji coba sandbox | Arthur HQ hanya boleh dibaca (F-14). Coba sandbox bawaan `agy` di laptopmu. Kalau tidak menutup `data/` dan port Core, bungkus kedua engine dengan `bubblewrap` | Prototipe terpisah |
| T2.2 Pindahkan data keluar repo (F-02, F-12) | Satu `LLAMREI_DATA_DIR`, default `~/.local/share/llamrei`, dengan migrasi salin lalu verifikasi. Folder lama disimpan sampai terbukti aman | `db/connection.ts:31`, `secret.service.ts:36`, `index.ts:1159`, `system/health.ts:122`, `whatsapp-baileys.service.ts:41` |
| T2.3 Login juga di loopback (F-02) | Peluncur membuka app dengan kode sekali pakai. Sesi browser mendukung `http://127.0.0.1`. Tauri dan skrip E2E disesuaikan | `server/index.ts:1227-1236`, `lib/browser-session.ts` |
| T2.4 Satu action service (F-03, F-10) | Daftar dulu semua rute dan kelas risikonya. Lalu semua efek samping lewat satu jalur: pelaku, argumen persis, kedaluwarsa, klaim sekali pakai, hasil, audit | Modul baru; rute kirim, Phone Hub, launcher, scheduler, settings, secrets |
| T2.5 Persempit auto-execute (F-10) | Keluarkan `delete_calendar_and_alarms` dan `open_web_url`. Isi tugas, memory, dan riwayat ditandai tidak tepercaya | `llamrei-agent.service.ts:205-211` |
| T2.6 Tegakkan aturan domain (F-15) | Tolak agent di luar `allowedAgents`. Studio hanya menampilkan agent yang diizinkan | `agent-dispatch.service.ts`, `StudioView.tsx:140, 381` |
| T2.7 Gerbang privasi dispatch (F-07) | Domain pribadi, skripsi, dan kuliah tidak boleh ke model yang bisa melatih dari data | `agent-dispatch.service.ts`, `domain-registry.ts` |

Saya sudah mencoba T2.6 di salinan: hanya `agent-dispatch.test.ts` yang gagal, karena tes paralelnya memakai kombinasi yang seharusnya dilarang.

**Lulus kalau** dari dalam sebuah run, membaca token, vault, atau database gagal, menulis ke Core ditolak, dan setiap rute tulis menolak permintaan tanpa login.

**Risiko:** sandbox bisa merusak login atau hook `agy`. Di dokumentasi juga belum jelas apakah sandbox bawaannya menutup localhost ([sandbox](https://antigravity.google/docs/sandbox/)). Karena itu T2.1 dikerjakan pertama. T0.3 baru dilonggarkan setelah tes penanda rahasia lulus.

## Fase 3: Tahan gagal dan data bersih

Satu Core yang dimulai, berhenti, dan pulih dengan aman.

| Tugas | Perubahan | Berkas utama |
| --- | --- | --- |
| T3.1 Core sebagai layanan (F-13) | systemd user service dengan batas memori. Peluncur hanya menyambung | `docs/deploy/llamrei-core.service.example` |
| T3.2 Urutan start aman (F-13) | Ambil kunci, backup, migrasi, bind port, baru jalankan worker. Port terpakai = keluar dengan pesan jelas | `server/index.ts:1272-1282`, `db/connection.ts` |
| T3.3 Tauri hanya menyambung (F-13) | Tidak menjalankan atau mematikan Core | `src-tauri/src/lib.rs:17-28` |
| T3.4 Backup dan restore (F-12) | Terjadwal, berotasi, terenkripsi, ke disk lain. Mencakup database, vault, kunci, token, sesi WhatsApp. Ada perintah restore | `system/health.ts`, skrip baru |
| T3.5 Database baru tanpa data palsu (F-11) | Pisahkan pengaturan dan struktur kosong dari data contoh. Data contoh hanya dengan `LLAMREI_SEED_DEMO=1` | `db/connection.ts:97`, `package.json` |
| T3.6 Bersihkan database lama (F-11) | Skrip yang menampilkan daftar dulu, baru menghapus setelah kamu setujui | Skrip baru |

**Penting untuk T3.5:** saya mencoba menghapus data contoh di salinan, dan 16 dari 32 berkas tes gagal. Tanpa perubahan, semuanya lulus kalau dijalankan per berkas. Jadi `npm test` dan CI harus menyalakan `LLAMREI_SEED_DEMO=1` dulu, lalu tes dipindahkan ke data uji sendiri secara bertahap.

**Penting untuk T3.6:** data contoh berisi satu pesan terjadwal berstatus disetujui. Periksa antrean pesan sebelum membersihkan.

**Lulus kalau** start ganda tidak merusak apa pun, mematikan Core saat migrasi bisa dipulihkan, dan restore ke folder kosong berhasil di laptopmu.

## Fase 4 sampai 6

Rincian tugasnya sengaja dibuat lebih kasar. Saya perinci setelah gerbang Fase 2 dan 3 lulus, karena hasil uji sandbox bisa mengubah desainnya.

### Fase 4: Run agent tercatat (F-05)

- Tabel `agent_runs` dan `run_events`, ditulis sebelum engine mulai.
- Status: queued, running, waiting approval, succeeded, failed, cancelled, interrupted.
- Menutup tab tidak membatalkan run (sekarang di `server/index.ts:792` membatalkan). Batalkan lewat tombol.
- Satu run pada satu waktu, matikan seluruh grup proses, simpan engine, model, dan pemakaian.
- Tidak ada fallback engine otomatis setelah ada tool yang bertindak.
- **Lulus kalau** Core dimatikan di tengah run, lalu run muncul sebagai `interrupted`.

### Fase 5: Rapikan UI (F-17)

- Pecah `App.tsx` per rute dan pasang router dengan URL.
- Tambah halaman Approvals dan tampilan run.
- Gabungkan Inbox, WhatsApp, Pesan Terjadwal; gabungkan Knowledge dan Riset. Satu halaman per PR.
- **Lulus kalau** semua 18 tab lama punya tujuan, dan kriteria di Bagian 5 audit terpenuhi.

### Fase 6: IDE dan perangkat (F-09, F-14, F-16, F-19)

- Token per perangkat dengan akses terbatas. HP tidak lagi menyimpan token utama, dan cleartext HTTP dimatikan.
- Arthur HQ dibaca lewat adapter read-only dengan manifest. Usulan memori masuk ke inbox yang kamu setujui.
- OfficeCode hanya menerima environment minimal dan ditampilkan di iframe tersandbox.
- Kalau kamu mau memakai build desktop: uji build Tauri asli, lalu izinkan origin-nya secara eksplisit (F-19).
- Prototipe ekstensi IDE, berakhir dengan keputusan lanjut atau tidak. Pemantau berkas hanya aktif dengan izinmu.
- **Lulus kalau** sudah diuji di HP dan IDE asli, bukan hanya mock.

## Cara kerja

- Satu branch per fase dari `main`, misalnya `fix/fase-0-containment`. Tidak ada push ke `main` tanpa persetujuanmu.
- Setiap temuan diawali tes yang mereproduksinya, lalu perbaikan.
- Sebelum PR: `npm run typecheck`, `npm test`, `npm run build`, `node scripts/verify-backup-restore.mjs`.
- Rollback: revert PR. Migrasi database hanya menambah dan didahului backup. Pemindahan folder data menyimpan salinan lama.
- Fitur baru dibekukan sampai Fase 2 lulus. Voice, computer use, home automation, dan data trading live tetap di luar plan sampai kamu membukanya lagi.
- Sebuah fitur baru disebut Operational setelah diuji di perangkat atau akun asli.

Pengecekan yang hanya bisa kamu lakukan di laptopmu: firewall, versi dan flag `agy`, isi `~/.gemini/antigravity-cli/settings.json` (aturan allow di sana bisa melewati batasan), dukungan sandbox, dan HP asli.

## Peta temuan ke tugas

| Temuan | Prioritas | Masalah | Tugas |
| --- | --- | --- | --- |
| F-01 | P0 | API terbuka di mode dev | T0.1, T0.2 |
| F-02 | P0 | Agent tidak terbendung | T0.3, T2.1 sampai T2.3 |
| F-03 | P1 | Efek samping tanpa approval | T0.6, T2.4 |
| F-04 | P0 | Kirim gagal tercatat terkirim | T0.5 |
| F-05 | P1 | Run tidak tersimpan | Fase 4 |
| F-06 | P1 | Wewenang IDE tidak jelas | T1.1 |
| F-07 | P1 | Dispatch melewati aturan privasi | T2.7 |
| F-08 | P1 | `agy` dipakai sebagai model chat | T0.7 |
| F-09 | P1 | HP menyimpan token utama | Langkah awal no. 3, lalu Fase 6 |
| F-10 | P1 | Integritas approval | T2.4, T2.5 |
| F-11 | P1 | Data contoh di database asli | T3.5, T3.6 |
| F-12 | P1 | Backup belum memadai | T2.2, T3.4 |
| F-13 | P1 | Lifecycle Core | T0.2, T3.1 sampai T3.3 |
| F-14 | P1 | Batas Arthur HQ | Fase 2 (read-only), Fase 6 |
| F-15 | P2 | Aturan domain tidak ditegakkan | T2.6 |
| F-16 | P2 | Sidecar OfficeCode | Fase 6 |
| F-17 | P2 | Navigasi dan URL | Fase 5 |
| F-18 | P2 | Dokumen saling bertentangan | T1.4 sampai T1.6 |
| F-19 | P2 | Build Tauri (dugaan) | Fase 6 |
| Baru | P1 | Penolakan tool `agy` tidak terlihat | T0.4 |
