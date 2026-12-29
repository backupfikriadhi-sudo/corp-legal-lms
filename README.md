# Corporate Legal & Compliance LMS

Ekosistem *Personal Learning Management System* (LMS) statis berbasis arsitektur **App Shell + Unit Data** untuk kurikulum **8 Modul / 220 Sub-Materi Corporate Legal & Compliance**, terintegrasi dua arah dengan Google Sheets (`Master Silabus & Tracker Belajar`) melalui Google Apps Script.

## Struktur Repositori

```text
corp-legal-lms/
├── index.html              # Single-page shell (Home, Detail Modul, Workspace, Modals, Drawer)
├── .nojekyll               # Nonaktifkan pemrosesan Jekyll di GitHub Pages
├── README.md               # Panduan deploy & penambahan unit
├── assets/
│   ├── styles.css          # Obsidian Dark (default) + Editorial Warm Light, Flush Header, Smart Auto-Hide
│   └── app.js              # Mesin LMS: Router, Focus Timer, Streak, Gate 2 Kunci (Opsi B), Two-Way Sheets Sync
├── data/
│   └── catalog.js          # Katalog 8 modul & 53 unit awal (auto-hydrate 220 unit via Sync Sheets)
├── units/
│   ├── registry.js         # Daftar kode unit yang siap dibuka + dynamic plug-and-play loader
│   └── M1-03.js            # Unit percontohan penuh (zero-loss)
└── apps-script/
    └── Code.gs             # Skrip Google Apps Script untuk dipasang di Google Sheets akun utama
```

## 1. Cara Deploy ke GitHub Pages (Gratis & Bisa Diakses di Laptop/HP)

1. Buat repositori baru di GitHub (misal: `corp-legal-lms`, boleh *Public* untuk GitHub Pages gratis).
2. Ekstrak seluruh isi `corp-legal-lms.zip` dan unggah semua file/folder ke *root* repositori (pastikan `index.html` berada di tingkat paling atas, bukan di dalam subfolder ekstra).
3. Di repositori GitHub, buka **Settings → Pages**.
4. Pada bagian **Build and deployment → Source**, pilih **Deploy from a branch**.
5. Pilih branch **`main`** dan folder **`/ (root)`**, lalu klik **Save**.
6. Tunggu 1–2 menit hingga muncul alamat web aktif (`https://<username>.github.io/corp-legal-lms/`).

## 2. Cara Menghubungkan ke Google Sheets Akun Utama

1. Buka spreadsheet **Master Silabus & Tracker Belajar** di akun Google utama Anda.
2. Buka **Extensions → Apps Script**, hapus kode bawaan, lalu salin seluruh isi file `apps-script/Code.gs` dan tekan **Ctrl+S**.
3. Pilih fungsi **`setupGenerateAndSaveToken`** di toolbar atas lalu klik **Run** (selesaikan otorisasi). Salin token berawalan `CLMS-...` dari *Execution log*.
4. Jalankan fungsi **`testDiagnostikSpreadsheet`** untuk memastikan 220 unit terbaca dan token aktif.
5. Klik **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` (terkunci aman oleh token `CLMS-...`)
6. Salin **Web app URL** (`https://script.google.com/macros/s/.../exec`).
7. Buka Web LMS Anda di GitHub Pages → klik **Settings → Google Sheets Sync** → masukkan **Web App URL** dan **Token `CLMS-...`** → klik **Simpan Kredensial** → klik **Tarik 220 Unit Sekarang**.

## 3. Cara Menambah Unit Baru (Misal: M1-04, M1-05, dst.)

Anda **tidak pernah perlu mengedit** `index.html`, `assets/styles.css`, atau `assets/app.js`:

1. Buat file data unit baru `units/M1-04.js` (nanti diproduksi otomatis 1 klik lewat *skill* generator).
2. Unggah `units/M1-04.js` ke folder `units/` di repositori GitHub Anda.
3. Buka file `units/registry.js` dan tambahkan `'M1-04'` ke dalam array `window.LMS_READY_UNITS`:
   ```js
   window.LMS_READY_UNITS = [
     'M1-03',
     'M1-04'
   ];
   ```
4. Commit perubahan. Dalam ~1 menit, unit **M1-04** otomatis berubah dari *Coming Soon* menjadi **Workspace Siap** di Web LMS Anda.
