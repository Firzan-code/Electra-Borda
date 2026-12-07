# Spesifikasi Revisi Frontend & Alur GDSS: Peran Decision Maker dan Penguncian Hasil Borda

**Untuk:** Dimas Bagus Hari Murti (`Frontend / Aplikasi Web`)  
**Dari:** Safri Firzan Sururi (`Lead / Desain Sistem`)  
**Acuan Commit Terbaru:** `65c2584` (`origin/main`)  
**Tanggal:** 7 Desember 2026  

---

## 1. Latar Belakang Revisi (Masukan Aslab untuk Presentasi ke Bu Ashri)

Berdasarkan informasi aslab menjelang presentasi ke **Bu Ashri**, poin yang paling sering ditanyakan dan dicek pada sistem GDSS adalah:
1. **Alur perhitungan ELECTRE dan Borda.**
2. **Konsep pembagian Decision Maker (DM) dan siapa DM tertingginya.**
3. **Aturan akses hasil Borda:** hasil akhir Borda **baru boleh dihitung dan dilihat setelah seluruh DM (termasuk DM tertinggi) mengisi nilai, lalu DM tertinggi mengklik tombol hitung Borda**.

Saat ini pada commit `65c2584`, perhitungan ELECTRE–Borda, koneksi MySQL 9 tabel (`gdss_electre_borda`), dan unit test (`node --test` 3/3) **sudah berjalan baik dan cocok dengan Excel acuan**. Revisi ini hanya menambahkan **identitas peran DM** dan **alur penguncian (gating) hasil Borda** tanpa mengubah rumus inti maupun skema database Erai.

---

## 2. Pembagian Peran Decision Maker (Hirarki DM)

Mapping peran berdasarkan kolom `code` pada tabel `decision_makers` (skema database **tidak perlu diubah**, cukup tambahkan kolom `code` pada query `SELECT` di `database.js`):

| Kode DB | Label Peran di UI | Tingkat Hirarki | Hak Akses di Aplikasi |
|---|---|---|---|
| `DM01` | **Dosen Pembimbing / Ketua Program Studi** *(DM Tertinggi)* | **Tertinggi (Koordinator)** | Mengisi & konfirmasi nilai sendiri, melihat tahap ELECTRE individunya, **satu-satunya peran yang dapat mengklik tombol "Hitung hasil Borda"** setelah seluruh DM selesai mengisi, serta menyimpan hasil kelompok. |
| `DM02` | **Dosen Pengampu / Asisten Laboratorium** | Anggota | Mengisi & konfirmasi nilai sendiri, melihat tahap ELECTRE individunya (`Normalisasi`, `Perbandingan`, `Dominasi`). Tidak dapat memicu perhitungan Borda. |
| `DM03` | **Perwakilan Mahasiswa** | Anggota | Mengisi & konfirmasi nilai sendiri, melihat tahap ELECTRE individunya (`Normalisasi`, `Perbandingan`, `Dominasi`). Tidak dapat memicu perhitungan Borda. |

> **Catatan kesesuaian bobot seed:** Profil bobot yang sudah ada di `data/demo.json` & `gdss_mysql_seed.sql` langsung cocok dengan peran ini (`DM01` dominan ketepatan isi 30%, `DM02` dominan ketepatan isi 25% + keterlacakan referensi 25%, `DM03` dominan kemudahan penggunaan 20% + kecukupan akses 20%).

---

## 3. Alur Kerja (State Flow) yang Harus Diterapkan

```text
[1. Sesi Dimulai / Memilih Penilai]
        │
        ├─> DM02 & DM03:
        │     • Mengisi / memeriksa bobot & nilai di Beranda
        │     • Klik "Konfirmasi penilaian DM" -> status DM menjadi "Sudah diisi"
        │     • Bisa melihat tab Normalisasi, Perbandingan, Dominasi (ELECTRE individu)
        │     • Tab "Hasil kelompok" masih TERKUNCI (belum menampilkan peringkat Borda)
        │
        └─> DM01 (DM Tertinggi):
              • Mengisi / memeriksa bobot & nilai di Beranda
              • Klik "Konfirmasi penilaian DM" -> status DM01 menjadi "Sudah diisi"
              • Melihat ringkasan status: DM01 ✓ | DM02 ✓ | DM03 ✓
              • Tombol "Hitung hasil Borda" AKTIF khusus pada peran DM Tertinggi
              • Klik "Hitung hasil Borda" -> Tab "Hasil kelompok" TERBUKA & menampilkan Borda
              • Klik "Simpan hasil" -> Menyimpan transaksi ke MySQL & muncul di tab "Riwayat"
```

### Aturan Detail Perilaku UI

1. **Status Pengisian per DM (Ringkasan Progres di Beranda):**
   - Tampilkan status pengisian ketiga DM secara ringkas di halaman **Beranda** (misalnya badge/teks: `DM01 (Tertinggi): Belum · DM02: Sudah · DM03: Belum`).
   - Setiap DM memiliki tombol aksi **"Konfirmasi penilaian DM"** (memvalidasi semua input DM aktif terlebih dahulu dengan `valid()`).
   - Untuk memudahkan demo cepat jika dibutuhkan, status awal sesi dimulai dari **belum terkonfirmasi** (`confirmed = [false, false, false]`) dan hasil Borda dimulai dalam kondisi **terkunci** (`bordaUnlocked = false`), sehingga alur pengisian tiap DM sampai klik Borda oleh DM Tertinggi bisa didemokan langkah demi langkah di depan Bu Ashri.

2. **Tombol Aksi Berbeda Berdasarkan Peran Aktif (`DM01` vs `DM02`/`DM03`):**
   - **Saat `DM02` atau `DM03` aktif:**
     - Tampilkan tombol **"Konfirmasi penilaian saya"**.
     - **Sembunyikan atau nonaktifkan** tombol **"Hitung hasil Borda"** (beri keterangan singkat: *"Perhitungan akhir Borda hanya dapat dijalankan oleh DM Tertinggi setelah seluruh penilai mengonfirmasi nilai"*).
   - **Saat `DM01` (DM Tertinggi) aktif:**
     - Tampilkan tombol **"Konfirmasi penilaian saya"** (atau jika `DM01` sudah konfirmasi dan semua DM lain sudah konfirmasi, aktifkan tombol utama **"Hitung hasil Borda"**).
     - Jika ada DM yang belum konfirmasi, tombol **"Hitung hasil Borda"** dalam keadaan `disabled` dengan keterangan jelas DM mana yang belum mengisi/konfirmasi.

3. **Penguncian Tab `Hasil kelompok` (`#hasil`):**
   - Selama `bordaUnlocked === false`:
     - Jika pengguna membuka tab **Hasil kelompok**, **jangan tampilkan tabel poin Borda maupun pemenang**.
     - Tampilkan tampilan terkunci berisi:
       - Judul: *"Hasil akhir Borda belum tersedia"*
       - Penjelasan aturan: *"Hasil agregasi Borda hanya dapat dibuka setelah seluruh Decision Maker mengonfirmasi penilaiannya dan Decision Maker Tertinggi (DM01) menjalankan perhitungan Borda."*
       - Daftar status ketiga DM (`Sudah dikonfirmasi` / `Belum dikonfirmasi`).
       - Tombol kembali ke **Beranda**.
   - Setelah `DM01` mengklik **"Hitung hasil Borda"**:
     - `bordaUnlocked = true`, arahkan otomatis ke `#hasil`, tampilkan hasil Borda lengkap (tabel poin per DM, total poin, peringkat, penjelasan seri/pemenang) serta tombol **"Simpan hasil"**.

4. **Reset Kunci Otomatis Saat Input Diubah (Anti-Stale):**
   - Jika bobot atau nilai pada DM mana pun diubah (`input` event pada `public/app.js`), maka:
     - Status konfirmasi DM yang sedang diedit berubah kembali menjadi `false` (`Belum dikonfirmasi`).
     - `bordaUnlocked` otomatis kembali `false` (tab **Hasil kelompok** terkunci lagi sampai dikonfirmasi ulang dan **DM Tertinggi** mengklik **Hitung hasil Borda** kembali).
     - `savedId = null` (tetap seperti perilaku saat ini).

5. **Perilaku Muat Ulang dari `Riwayat` (`restore`):**
   - Saat memuat ulang rekaman lama dari tab **Riwayat** (`Gunakan nilai rekaman ini`), reset status konfirmasi ke belum dikonfirmasi dan `bordaUnlocked = false` agar penilai dapat memeriksa/menjalankan ulang alur dari Beranda secara konsisten.

---

## 4. Lingkup File yang Perlu Diubah (Minimal & Aman)

Target perubahan dibuat sekecil mungkin agar tidak merusak integrasi database Erai maupun unit test yang sudah lulus:

| File | Perubahan yang Diperlukan |
|---|---|
| `database.js` | Pada fungsi `readScenario` (baris ~139), tambahkan kolom `code` ke query: `SELECT id, code, name FROM decision_makers WHERE scenario_id=? ORDER BY code`. **Tidak perlu ubah struktur tabel/trigger MySQL.** |
| `public/app.js` | 1. Mapping label peran + penanda `isHighest` berdasarkan `code === 'DM01'` (fallback `index === 0`).<br>2. State `confirmed` per DM dan `bordaUnlocked`.<br>3. Tampilkan badge peran (**DM Tertinggi**) dan progres konfirmasi 3 DM di toolbar/Beranda.<br>4. Pisahkan tombol **"Konfirmasi penilaian"** dan tombol **"Hitung hasil Borda"** (khusus DM Tertinggi saat semua DM terkonfirmasi).<br>5. Kunci tampilan `group()` (`#hasil`) saat `!bordaUnlocked`.<br>6. Reset `confirmed[judgeIndex] = false` dan `bordaUnlocked = false` pada listener `input` dan `restore`. |
| `public/style.css` | Tambahkan gaya ringan untuk badge **DM Tertinggi**, indikator status konfirmasi (`Sudah` / `Belum`), tombol `disabled`, dan panel informasi terkunci di tab **Hasil kelompok** (tetap senada dengan tema hijau-putih yang ada). |
| `Database/gdss_mysql_seed.sql` *(opsional)* | **Tidak wajib diubah malam ini** jika label peran ditampilkan lewat mapping UI berdasarkan `code`, agar database lokal yang sudah diimpor tidak perlu re-import. Jika ingin disamakan juga di seed SQL, bisa di-sync bersama Erai setelah presentasi. |

### Yang TIDAK Boleh Diubah
- **`public/electre.js`:** Jangan ubah rumus normalisasi vektor, concordance/discordance, threshold off-diagonal, epsilon `1e-12`, outdegree, maupun Borda ordinal (`m - averageRank`). Hasil seed harus tetap **Claude = 5, Perplexity = 5 (Seri Peringkat 1), Gemini = 4,5 (Peringkat 3), ChatGPT = 3,5 (Peringkat 4)** agar cocok 100% dengan `deliverables/GDSS_ELECTRE_BORDA_Dummy.xlsx`.
- **`Database/gdss_mysql_schema.sql`:** Skema 9 tabel & 13 trigger Erai tidak perlu diubah.
- **`test/electre.test.js`:** Semua 3 unit test harus tetap lulus (`npm test`).

> **Catatan Konfirmasi Rumus Borda:** Untuk sementara suara ketiga DM pada agregasi Borda tetap **setara (1:1:1)** sesuai workbook Excel acuan; peran **DM Tertinggi** berfokus pada kewenangan verifikasi & pemicu finalisasi Borda. Jika besok Bu Ashri meminta bobot suara DM tertinggi lebih besar di Borda, hal itu dicatat sebagai revisi pasca-presentasi agar perubahan pada Excel, kode, dan database dilakukan serentak.

---

## 5. Checklist Uji Sebelum Push ke `main`

Mohon jalankan pengecekan singkat ini sebelum push:

- [ ] `npm test` tetap **3/3 lulus** (0 gagal).
- [ ] Buka `http://127.0.0.1:3000`:
  - [ ] Label peran ketiga DM tampil jelas dan **DM01** bertanda **DM Tertinggi**.
  - [ ] Buka tab **Hasil kelompok** di awal → tampil status **terkunci** (angka Borda tidak bocor).
  - [ ] Pilih `DM02` → klik **Konfirmasi penilaian** → tombol **Hitung hasil Borda** tidak aktif / tidak tersedia untuk `DM02`.
  - [ ] Pilih `DM03` → klik **Konfirmasi penilaian** → tab **Normalisasi / Perbandingan / Dominasi** tetap bisa dilihat.
  - [ ] Pilih `DM01` (DM Tertinggi) → klik **Konfirmasi penilaian** → tombol **Hitung hasil Borda** menjadi aktif.
  - [ ] Klik **Hitung hasil Borda** → tab **Hasil kelompok** terbuka dan menampilkan hasil seed (**Claude = 5 & Perplexity = 5 seri**, Gemini = 4,5, ChatGPT = 3,5).
  - [ ] Klik **Simpan hasil** → berhasil menyimpan ke MySQL (`POST /api/runs` HTTP 200) dan muncul di tab **Riwayat** lengkap dengan hash SHA-256.
  - [ ] Ubah 1 angka di **Beranda** → status DM & tab **Hasil kelompok** otomatis kembali terkunci sampai dikonfirmasi & dihitung ulang oleh DM Tertinggi.
