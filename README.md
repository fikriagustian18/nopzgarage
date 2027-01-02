# NopzGarage Management System

## Notifikasi WhatsApp pelanggan

Isi variabel server berikut, lalu mulai ulang aplikasi. Jangan masukkan token ke Git.

- `WHATSAPP_API_KEY`: token perangkat WhatsApp yang terhubung ke [Fonnte](https://docs.fonnte.com/api-send-message/).
- `WHATSAPP_API_URL`: kosongkan atau gunakan `https://api.fonnte.com/send`.
- `WHATSAPP_GARAGE_PHONE`: nomor bengkel (format 628...), opsional untuk balasan WhatsApp pada estimasi jasa tanpa ACC digital.
- `ORDER_APPROVAL_ORIGIN`: alamat publik aplikasi tanpa path, misalnya `https://bengkel.example`. Jika kosong, estimasi ACC tetap tersimpan tetapi tautan tidak dikirim.

Konfirmasi booking dan penyelesaian servis memicu pesan otomatis. Gunakan **Kirim Estimasi**
untuk menyimpan rincian sebelum pengerjaan, tanpa memotong stok atau mencatat komisi.
Untuk sparepart, balasan SETUJU di WhatsApp tidak menggantikan [keputusan melalui tautan ACC](#persetujuan-estimasi-pelanggan).
Order jasa murni tanpa riwayat ACC tetap dapat langsung diproses.

Periksa log WHATSAPP: `accepted` berarti diterima gateway, bukan bukti diterima pelanggan.
Jika `disabled` atau `failed`, gunakan tautan manual di notifikasi admin. Jika `unknown`
atau `pending`, periksa riwayat gateway terlebih dahulu. Hanya HTTP 429 dicoba ulang
otomatis satu kali. Pengiriman manual tidak dilacak oleh aplikasi. Untuk [kirim ulang tautan ACC](#mengirim-ulang-tautan-acc), pilihan pengiriman manual muncul di dialog estimasi.

## 📋 Deskripsi Proyek

**NopzGarage Management System** adalah sistem manajemen bengkel motor berbasis web yang komprehensif dan terintegrasi. Aplikasi ini dirancang untuk mendigitalkan seluruh operasional bengkel motor "NopzGarage", mencakup manajemen order servis, inventori suku cadang, pengelolaan karyawan dan penggajian (payroll), pencatatan keuangan kas & bank terintegrasi (kasir, pengeluaran operasional & penggajian), serta portal publik untuk pelanggan melacak status servis kendaraan mereka secara real-time.

Sistem ini dibangun menggunakan arsitektur modern dengan Next.js 14 App Router, memanfaatkan React Server Components dan Server Actions untuk performa optimal dan type-safety end-to-end. Database PostgreSQL dengan Prisma ORM memastikan integritas data dan kemudahan dalam pengembangan. Antarmuka pengguna dibangun dengan Tailwind CSS dan komponen Shadcn/UI yang memberikan pengalaman visual yang modern, responsif, dan profesional.

### 🛠️ Tech Stack
| Kategori | Teknologi |
|----------|-----------|
| Framework | Next.js 14 (App Router) |
| Language | TypeScript |
| Styling | Tailwind CSS & Shadcn/UI |
| Database | PostgreSQL |
| ORM | Prisma |
| Authentication | NextAuth.js |
| State Management | React Server Components & Server Actions |
| Charts | Recharts |
| Validation | Zod |

---

## Hak akses internal

**Owner hanya dapat membaca data internal.** Owner tetap dapat masuk, keluar, mencari, memfilter, membuka detail, mencetak, dan mengekspor data yang sebelumnya diizinkan. Server menolak perubahan, termasuk perubahan profil dan kata sandi sendiri. Laporan keuangan tetap khusus Owner.

**Admin** tetap menangani pelayanan, pembayaran, kuota antrean, dan inventori sesuai izin sebelumnya. **Employee** tetap terbatas pada data miliknya. Tidak ada pengalihan izin Owner ke kedua peran tersebut.

Belum ada operator untuk pengelolaan akun dan permintaan reset, karyawan, jabatan, komisi, payroll, pengeluaran, rekening dan penyesuaian saldo, penambahan part, perubahan harga jual, konten situs, maupun konfigurasi sistem. Booking dan permintaan lupa kata sandi melalui halaman publik tidak berubah.

Konsol internal membuka halaman 404 di `/query` untuk semua peran. Hanya Admin yang dapat mengunggah melalui `/api/upload`; Owner dan pengguna tanpa sesi menerima HTTP 401.

## 🎯 Fitur Utama (Feature Overview)

### 1. Dashboard Admin (`/admin`)

Dashboard Admin dapat diakses oleh role `OWNER` dan `ADMIN`. Halaman ini menampilkan lima metrik: Total Booking hari ini, Order Servis yang sedang diproses, Selesai Hari Ini, Total Transaksi hari ini, dan Stok Menipis. Ringkasan saldo kas dan rekening bank ditampilkan khusus untuk `OWNER`.

**Grafik Pendapatan** menyediakan pilihan **7 hari terakhir** (default) dan **30 hari terakhir**, termasuk hari ini. Pilihan periode memakai komponen [Select](components/ui/Select.tsx) yang digunakan bersama oleh halaman admin. Grafik menampilkan pendapatan harian dari total harga order berstatus pembayaran `PAID`, dikelompokkan berdasarkan tanggal pembuatan order (`createdAt`), bukan tanggal pembayaran. Hari tanpa pendapatan tetap ditampilkan sebagai Rp0. Batas hari mengikuti zona waktu runtime server.

[Halaman dashboard](app/admin/page.tsx) memuat data 30 hari melalui [getDashboardStats](lib/actions/dashboard.ts) sekali saat halaman dimuat. Pergantian periode hanya memilih bagian data yang ditampilkan, tanpa permintaan ulang ke server. Data tidak diperbarui otomatis selama halaman tetap terbuka. Pemanggil `getDashboardStats()` tanpa argumen tetap menerima data 7 hari. Agregasi pendapatan memindai order sekali sebelum menyusun titik grafik secara kronologis.

Dashboard juga menampilkan diagram status order (Menunggu, Diproses, Selesai), lima order terbaru, dan maksimal lima barang dengan stok menipis. Tata letak menyesuaikan layar desktop dan mobile.

**Catatan kepatuhan kode:** halaman dashboard masih memiliki penggunaan `any` dan pengambilan data melalui `useEffect` dari implementasi lama. Keduanya belum memenuhi pedoman tipe data dan pengambilan data di server, sehingga halaman secara keseluruhan belum dapat dinyatakan sepenuhnya sesuai coding guideline. Tindak lanjutnya adalah memperjelas tipe data serta memindahkan pengambilan data awal ke server dengan interaktivitas grafik di komponen klien.

### 2. Manajemen Order dan Pelayanan (`/admin/pelayanan`)

Owner dan Admin dapat membuka **Pelayanan** dari menu desktop atau seluler. Alamat lama `/admin/orders` mengarah ke halaman ini. Owner hanya dapat memantau pesanan. Admin membuat dan mengubah pesanan, memproses servis, serta mencatat pembayaran. Log mencatat identitas dan peran pelaku dari sesi.

Modul Manajemen Order adalah inti dari operasional bengkel yang menangani seluruh siklus hidup servis kendaraan. Halaman ini menampilkan daftar semua order dalam format tabel yang dapat difilter berdasarkan status (Pending, Estimated, Confirmed, Queue, In Progress, Ready, Completed, Cancelled) dan dapat dicari berdasarkan nama pelanggan, nomor plat, atau keluhan.

Proses pembuatan order baru dimulai dengan pengisian form yang mencakup data pelanggan (nama, nomor telepon), data kendaraan (jenis motor, nomor plat), jenis servis (Light Service atau Modification), dan deskripsi keluhan. Di dialog estimasi, admin menambahkan jasa dan sparepart serta memilih mekanik. Stok hanya berkurang untuk sparepart yang disetujui ketika pengerjaan berhasil dimulai.

Setiap order memiliki tracking pembayaran terintegrasi yang mendukung pembayaran parsial, memungkinkan pelanggan membayar secara bertahap. Status pembayaran (Unpaid, Partial, Paid) ditampilkan dengan badge visual yang jelas. Sistem juga mencatat fee mekanik secara otomatis berdasarkan commission rate yang telah dikonfigurasi untuk setiap karyawan.

### 3. Kanban Board (`/admin/orders/kanban` & `/kanban`)

Tampilan Kanban Board menyajikan visualisasi status order dalam format drag-and-drop yang intuitif. Order dikelompokkan dalam kolom berdasarkan status: Antrian (Queue), Dikerjakan (In Progress), Selesai (Ready), dan Diambil (Completed). Admin dapat dengan mudah memindahkan order antar status dengan drag-and-drop, yang akan secara otomatis memperbarui database.

Terdapat juga Kanban Board publik (`/kanban`) yang dapat diakses oleh pelanggan tanpa perlu login. Board ini menampilkan daftar antrian servis dengan informasi nomor plat yang disamarkan sebagian (privasi), jenis kendaraan, dan status terkini. Data diperbarui secara otomatis setiap 20 detik (auto-refresh), memungkinkan pelanggan di ruang tunggu untuk memantau posisi kendaraan mereka dalam antrian melalui TV display.

### 4. Manajemen Inventori (`/admin/inventory`)

Modul Inventori mengelola seluruh katalog suku cadang dan parts bengkel. Setiap item memiliki data lengkap mencakup kode part, nama produk, stok saat ini, minimum stok (reorder point), satuan, harga beli, dan harga jual. Sistem menampilkan indikator visual (badge merah) untuk item yang stoknya telah mencapai atau di bawah minimum stok, memudahkan admin untuk segera melakukan restocking.

Fitur pencarian memungkinkan admin menemukan part dengan cepat berdasarkan kode atau nama. Admin dapat menyesuaikan stok, mengubah data selain harga jual, serta menonaktifkan atau mengaktifkan kembali part. Belum ada peran yang dapat menambah part atau mengubah harga jual. Sistem juga menghitung margin keuntungan per item (selisih harga jual dan harga beli) dan menampilkan total nilai inventori. Ketika order diproses dan sparepart digunakan, stok akan otomatis berkurang berdasarkan quantity yang digunakan.

Di **Detail Barang**, Owner dapat melihat rincian, status, dan jumlah stok. Tab **Stok Masuk** dan **Stok Keluar**, beserta formulirnya, hanya tersedia untuk Admin.

### 5. Manajemen Karyawan (`/admin/employees`)

Modul Karyawan mengelola data seluruh staff bengkel termasuk mekanik, helper, kasir, dan admin. Tampilan utama didesain dalam bentuk **Card Grid** interaktif dan memiliki **Pagination** di sudut kanan bawah. Setiap kartu karyawan menampilkan nama, inisial avatar, ID unik, status keaktifan (`"Aktif"` atau `"Non"`), nomor telepon, skema gaji, dan nominal/persentase rate gaji. 

Owner dapat melihat data karyawan, jabatan, dan komisi. Membuka daftar jabatan kosong menampilkan nilai bawaan tanpa menyimpannya ke database.

### 6. Payroll & Penggajian (`/admin/payroll`)

Sistem Payroll terintegrasi dalam modul karyawan dengan perhitungan otomatis berbasis snapshot periode kerja dan komisi order. Halaman **Gaji & Payroll** menampilkan histori slip gaji yang dapat diperiksa Owner. Pembuatan, persetujuan, dan pembayaran slip belum memiliki operator. Untuk karyawan bertipe komisi, sistem mengagregasi pendapatan jasa servis dari seluruh order selesai (`COMPLETED` & `PAID`) yang ditangani mekanik terkait dikalikan dengan **Rate Komisi % / Nominal (IDR)** karyawan.

Data slip gaji dicatat pada tabel model `Payroll`. Proses pencairan gaji mendukung pembayaran via Cash atau Bank Transfer (terhubung ke akun kas & bank pada tabel `Account`). Ketika pembayaran dikonfirmasi, sistem secara otomatis: (1) membuat record `Payment` baru dengan status/type `PAYROLL`, (2) memperbarui status `Payroll` menjadi `PAID`, dan (3) memotong saldo rekening Kas/Bank terkait secara otomatis (`Account.currentBalance`). Slip gaji yang digenerate dapat dicetak dalam format slip fisik terstruktur.

### 7. Pencatatan Pemasukan (`/admin/income`)

Halaman Income mencatat seluruh pemasukan non-order seperti penjualan aksesori, donasi, atau pendapatan lain-lain. Form input mencakup tanggal transaksi, kategori pemasukan (dari daftar kategori yang dapat dikonfigurasi), jumlah, rekening kas/bank penerima, dan catatan/deskripsi. Setiap pencatatan income akan otomatis menambah saldo akun Kas/Bank terkait (`Account.currentBalance`) dan mencatat mutasi pada tabel `Payment`.

Daftar pemasukan ditampilkan dalam tabel dengan fitur pencarian dan filter berdasarkan tanggal. Admin dapat melihat detail setiap transaksi dan menghapus transaksi jika terjadi kesalahan input. Summary card di bagian atas menampilkan total pemasukan periode berjalan.

### 8. Pencatatan Pengeluaran (`/admin/expenses`)

Owner dapat melihat riwayat pengeluaran operasional, seperti pembelian stok, biaya listrik, dan sewa tempat. Pencatatan pengeluaran baru belum tersedia untuk peran mana pun.

Setiap expense yang dicatat diproses secara atomik dalam transaksi database: memvalidasi keaktifan rekening dan kecukupan saldo, memotong saldo akun Kas/Bank terkait (`Account.currentBalance`), serta mencatat mutasi pada tabel `Payment` berelasi dengan `bankAccountId`. Jika data pengeluaran dihapus, sistem secara otomatis mengembalikan (*restore*) saldo ke rekening/kas terkait sebelum menghapus record pembayaran. Tabel pengeluaran menampilkan histori lengkap dengan kolom sumber dana, filter, dan pencarian. Dashboard expense menampilkan total pengeluaran dan breakdown per kategori.

### 9. Laporan Keuangan Harian, Bulanan, dan Tahunan (`/admin/reports`)

Hanya **Owner** yang dapat membuka [Laporan Keuangan](app/admin/reports/page.tsx). Halaman dibuka pada laporan hari ini. Gunakan **Periode (WIB)** untuk memilih cakupan laporan:

| Periode | Cara memilih | Grafik arus kas |
| --- | --- | --- |
| Harian | Pilih tanggal. | Satu titik untuk tanggal terpilih. |
| Bulanan | Pilih bulan, isi tahun, lalu klik **Terapkan**. | Satu titik per hari dalam bulan tersebut. |
| Tahunan | Isi tahun, lalu klik **Terapkan**. | 12 titik, dari Januari sampai Desember. |

Setiap periode dimulai pukul 00.00 WIB pada hari pertama dan berakhir tepat sebelum pukul 00.00 WIB periode berikutnya. Hari atau bulan tanpa transaksi ditampilkan sebagai Rp0 pada grafik. Gunakan **Hari Ini**, **Bulan Ini**, atau **Tahun Ini** untuk kembali ke periode berjalan dan mengatur ulang filter pesanan. **Muat Ulang** memperbarui data periode aktif.

| Bagian | Dasar perhitungan |
| --- | --- |
| Laba rugi | Pendapatan dikurangi pengeluaran yang tercatat dalam periode aktif. |
| Pendapatan | Pembayaran pesanan, termasuk cicilan, dan pemasukan lain. Grafik memisahkan jasa, suku cadang, dan pendapatan lain. |
| Pengeluaran | Biaya operasional, gaji, dan harga pokok penjualan (HPP). HPP dihitung satu kali. |
| Arus kas | Penerimaan pelanggan, penerimaan lain, pengeluaran, dan perubahan kas bersih. Saldo awal, saldo akhir, dan saldo per mutasi ditandai **Tidak tersedia** karena saldo historis belum dihitung. |

**Pesanan Masuk** mengikuti tanggal pembuatan pesanan, sedangkan pendapatan mengikuti tanggal pembayaran. Misalnya, pesanan Rp300.000 dibuat pada Desember 2025, dicicil Rp100.000 bulan itu, lalu dilunasi Rp200.000 pada Januari 2026. Pesanan hanya muncul di daftar Desember. Pendapatan Desember 2025 bertambah Rp100.000 dan pendapatan Januari 2026 bertambah Rp200.000. Pembagian yang sama berlaku pada laporan tahunan masing-masing.

Grafik pendapatan di dashboard dapat berbeda karena mengelompokkan pesanan lunas berdasarkan tanggal pembuatan. Pilihan 7 dan 30 hari di dashboard terpisah dari periode laporan keuangan.

Filter **Jenis Pesanan** dan **Metode Pembayaran Pesanan** hanya memengaruhi daftar dan jumlah pesanan di layar serta ekspor, bukan total keuangan atau grafik arus kas. Metode bayar diambil dari pembayaran dalam periode aktif. Pesanan yang dibayar sebagian secara tunai dan sebagian lewat QRIS dalam periode yang sama cocok dengan kedua metode.

**Unduh Laporan Keuangan** mengekspor ringkasan laba rugi, penerimaan kas, pesanan masuk, dan pengeluaran. Bagian pesanan mencantumkan filter yang diterapkan. **Unduh Arus Kas** mengekspor ringkasan arus kas dan rincian mutasi. Keduanya tersedia dalam PDF dan Excel dengan kop bengkel, periode aktif, dan tanggal tiap transaksi. Jika pemuatan gagal, pilih **Coba Lagi** sebelum mengunduh.

### 10. Settings & Konfigurasi (`/admin/settings`)

Owner dapat meninjau pengaturan berikut tanpa mengubahnya:

**General Settings**: Konfigurasi nama bengkel, alamat, nomor telepon, jam operasional, dan informasi umum lainnya yang ditampilkan di landing page dan dokumen.

**Holiday Settings**: Pengaturan hari libur bengkel dan jam operasional khusus. Dilengkapi proteksi sistem end-to-end: penolakan booking publik di tingkat server (`createBooking`), tampilan state tutup informatif pada `/booking`, dan penonaktifan tombol CTA booking pada landing page.

**User Management**: Daftar akun, peran, dan keterkaitan akun dengan karyawan.

**Bank Accounts**: Owner dapat memeriksa rekening dan saldo, tetapi tidak dapat mengubah atau menghapus rekening. Rekening nonaktif tidak dapat digunakan untuk pembayaran baru. Sisa saldonya tetap diperhitungkan di dashboard.

**Forgot Password Requests**: Owner dapat melihat permintaan. Pengguna tetap dapat mengirim permintaan publik, tetapi belum ada peran yang dapat menyelesaikannya.

**Website Content**: Owner dapat meninjau konten situs dan tautan media sosial.

**Activity Logs**: Audit trail yang mencatat seluruh aktivitas pengguna dalam sistem untuk keperluan monitoring dan investigasi.

### 11. Portal Publik & Tracking Status (`/` & `/status`)

Landing page publik (`/`) menampilkan profil bengkel dengan design modern yang mencakup: hero section dengan tagline dan CTA booking, statistik pencapaian (jumlah pelanggan, order selesai), daftar layanan yang ditawarkan, dan form booking untuk pelanggan baru. Content landing page dapat dikustomisasi melalui admin settings.

Halaman Status (`/status`) memungkinkan pelanggan melacak status servis kendaraan mereka dengan memasukkan nomor plat. Sistem akan mencari order aktif terakhir dengan plat tersebut dan menampilkan: status terkini (Pending, Dikerjakan, Selesai, dll), estimasi biaya, histori pembayaran, dan sisa yang harus dibayar. Informasi ditampilkan dengan visual yang jelas dan mudah dipahami.

### 12. Dashboard Karyawan (`/employee`)

Portal baca saja untuk karyawan (mekanik/helper) dengan role `EMPLOYEE` dan akun yang terhubung ke data karyawan melalui `employeeId`. Dashboard menampilkan pekerjaan aktif, antrian pekerjaan, total pendapatan dari fee/komisi order selesai, total pembayaran payroll, sisa pendapatan yang belum dibayar, riwayat pekerjaan, slip gaji, dan profil karyawan. Ringkasan pendapatan mencakup seluruh riwayat yang dimuat, tanpa filter bulan berjalan.

Data dimuat di server melalui `getEmployeeDetail()` pada [`lib/actions/employees.ts`](lib/actions/employees.ts) dan ditampilkan oleh [`EmployeeDashboardClient.tsx`](app/employee/EmployeeDashboardClient.tsx). Tab **Riwayat** menampilkan maksimal 20 entri fee terbaru dari order berstatus `COMPLETED`. Fee berasal dari item eksplisit bertipe `fee` untuk karyawan tersebut, atau dari perhitungan komisi jasa servis jika karyawan adalah mekanik utama dan tidak memiliki fee eksplisit pada order itu.

Setiap entri `orderFees` menyertakan `order.id`, `order.custName`, `order.vehicle`, dan `order.plateNumber`, baik untuk fee eksplisit maupun komisi hasil perhitungan. ID order digunakan untuk menampilkan lima karakter terakhir, sedangkan nama pelanggan dan informasi kendaraan ditampilkan sebagai identitas pekerjaan. Query order harus mengambil `custName` dan pemetaan kedua jenis fee harus mempertahankan seluruh field tersebut agar tampilan riwayat dapat dirender tanpa error.

---

## 📊 Alur Sistem & Prosedur (System Flow & Procedures)

### Flow 1: Siklus Order Servis (Order Lifecycle)

```
CUSTOMER                    ADMIN/KASIR                 MEKANIK                     SISTEM
    │                            │                          │                          │
    │  [1] Request Servis        │                          │                          │
    │ ─────────────────────────► │                          │                          │
    │                            │                          │                          │
    │                            │ [2] Create Order         │                          │
    │                            │ ────────────────────────────────────────────────────►│
    │                            │                          │                          │
    │                            │ [3] Order Created        │                          │
    │                            │ (Status: PENDING)        │                          │
    │                            │ ◄────────────────────────────────────────────────────│
    │                            │                          │                          │
    │                            │ [4] Process Order        │                          │
    │                            │ - Add Items/Services     │                          │
    │                            │ - Select Mechanic        │                          │
    │                            │ - Calculate Price        │                          │
    │                            │ ────────────────────────────────────────────────────►│
    │                            │                          │                          │
    │                            │                          │       [5] Transaction:   │
    │                            │                          │       - Update Status    │
    │                            │                          │       - Reduce Stock     │
    │                            │                          │       - Record Items JSON│
    │                            │                          │ ◄────────────────────────│
    │                            │                          │                          │
    │                            │ [6] Status: QUEUE        │                          │
    │                            │ ◄────────────────────────────────────────────────────│
    │                            │                          │                          │
    │                            │ [7] Assign to Queue      │                          │
    │                            │ ─────────────────────────►                          │
    │                            │                          │                          │
    │  [8] Check Status          │                          │ [9] Start Work           │
    │  (via /status page)        │                          │ Status: IN_PROGRESS      │
    │ ──────────────────────────────────────────────────────────────────────────────────►
    │                            │                          │                          │
    │  [10] Status Update        │                          │ [11] Complete Work       │
    │ ◄──────────────────────────────────────────────────────────────────────────────────
    │                            │                          │ Status: READY            │
    │                            │                          │ ─────────────────────────►│
    │                            │                          │                          │
    │  [12] Pick Up Vehicle      │                          │                          │
    │ ─────────────────────────► │                          │                          │
    │                            │                          │                          │
    │                            │ [13] Process Payment     │                          │
    │                            │ ────────────────────────────────────────────────────►│
    │                            │                          │                          │
    │                            │                          │    [14] Transaction:     │
    │                            │                          │    - Create Payment      │
    │                            │                          │    - Update Cash/Bank    │
    │                            │                          │    - Update PaymentStatus│
    │                            │                          │ ◄────────────────────────│
    │                            │                          │                          │
    │                            │ [15] Complete Order      │                          │
    │                            │ Status: COMPLETED        │                          │
    │                            │ ────────────────────────────────────────────────────►│
    │                            │                          │                          │
    │  [16] Receive Invoice      │                          │                          │
    │ ◄───────────────────────── │                          │                          │
    │                            │                          │                          │
```

### Flow 2: Proses Pembayaran Order

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                           PAYMENT PROCESSING FLOW                                │
└─────────────────────────────────────────────────────────────────────────────────┘

    ┌──────────────┐
    │ Order Ready  │
    │ (READY)      │
    └──────┬───────┘
           │
           ▼
    ┌──────────────────────────────────────────┐
    │ Admin Opens Payment Dialog               │
    │ - View Total Price                       │
    │ - View Previous Payments                 │
    │ - View Remaining Balance                 │
    └──────────────────┬───────────────────────┘
                       │
                       ▼
    ┌──────────────────────────────────────────┐
    │ Input Payment Details                    │
    │ - Amount (Full/Partial)                  │
    │ - Payment Method (Cash/Transfer)         │
    │ - Bank Account (if Transfer)             │
    │ - Notes                                  │
    └──────────────────┬───────────────────────┘
                       │
                       ▼
           ┌───────────────────────┐
           │ Amount == Remaining?  │
           └───────────┬───────────┘
                       │
          ┌────────────┴────────────┐
          │                         │
          ▼                         ▼
    ┌───────────┐            ┌───────────────┐
    │ FULL PAID │            │ PARTIAL PAID  │
    │           │            │               │
    │ Status:   │            │ Status:       │
    │ PAID      │            │ PARTIAL       │
    └─────┬─────┘            └───────┬───────┘
          │                          │
          └────────────┬─────────────┘
                       │
                       ▼
    ┌──────────────────────────────────────────┐
    │           DATABASE TRANSACTION           │
    │                                          │
    │ 1. Create Payment Record                 │
    │    - id, date, amount, orderId           │
    │    - paymentMethod, bankAccountId        │
    │    - type: ORDER_PAYMENT                 │
    │                                          │
    │ 2. Update Order                          │
    │    - totalPaid += amount                 │
    │    - paymentStatus (PAID/PARTIAL)        │
    │                                          │
    │ 3. Update Account Balance                │
    │    - currentBalance += amount            │
    │                                          │
    │ 4. Log Activity                          │
    │    - action: PAYMENT_RECEIVED            │
    │    - userId, timestamp                   │
    └──────────────────────────────────────────┘
```

### Flow 3: Proses Payroll Karyawan (referensi teknis, belum ada operator)

```
                    ┌─────────────────────────────┐
                    │      PAYROLL PROCESS        │
                    └──────────────┬──────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────────┐
                    │ View Employee Detail        │
                    │ - View Unpaid Commissions   │
                    │ - View Order History        │
                    └──────────────┬──────────────┘
                                   │
                                   ▼
    ┌──────────────────────────────────────────────────────────────┐
    │                    CALCULATION ENGINE                        │
    │                                                              │
    │  For COMMISSION-based employees:                             │
    │  ┌────────────────────────────────────────────────────────┐  │
    │  │ SUM(service revenue from completed orders)             │  │
    │  │ * employee.commissionRate                              │  │
    │  │ - previously paid commission (Payment type PAYROLL)   │  │
    │  └────────────────────────────────────────────────────────┘  │
    │                                                              │
    │  + Base Salary (dailyRate x working days / monthlyRate)      │
    │  + Bonus / Extra (if any)                                    │
    │  ────────────────────────────────────────                    │
    │  = TOTAL PAYABLE                                             │
    │                                                              │
    └──────────────────────────────┬───────────────────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────────┐
                    │   Confirm Payment Dialog    │
                    │   - Period (Start-End)      │
                    │   - Total Amount            │
                    │   - Payment Method & Bank   │
                    └──────────────┬──────────────┘
                                   │
                                   ▼
    ┌──────────────────────────────────────────────────────────────┐
    │                    DATABASE TRANSACTION                       │
    │                                                              │
    │  1. Create Payment Record                                    │
    │     - employeeId, amount, type: "PAYROLL"                    │
    │     - bankAccountId, paymentMethod, date                     │
    │                                                              │
    │  2. Update Payroll Record                                    │
    │     - SET status = "PAID", totalPaid += amount               │
    │                                                              │
    │  3. Update Account Balance                                   │
    │     - currentBalance -= amount                               │
    │                                                              │
    │  4. Log Activity                                             │
    │     - action: PAYROLL_PAID                                   │
    │                                                              │
    └──────────────────────────────────────────────────────────────┘
```

---

## 🗂️ Entity Relationship Diagram (ERD)

Diagram crow's-foot yang menjadi sumber dokumentasi utama tersedia pada bagian
[Database Schema & Entity Relationship Diagram](#database-schema--entity-relationship-diagram-erd).
Diagram tersebut dihasilkan dari 9 model aktif dan mengikuti nullability foreign key pada schema Prisma.

---

## 📈 Data Flow Diagram (DFD)

### DFD Level 0 (Context Diagram)

```
                                    ┌─────────────┐
                                    │   Admin     │
                                    └──────┬──────┘
                                           │
                    Order Management       │        Financial Reports
                    Employee Data          │        Inventory Data
                    Settings               ▼        Activity Logs
                          ┌────────────────────────────────┐
    ┌──────────┐          │                                │         ┌──────────┐
    │ Customer │◄────────►│     NOPZGARAGE MANAGEMENT      │◄───────►│ Employee │
    └──────────┘          │           SYSTEM               │         └──────────┘
         │                │     (9 Active Models)          │              │
         │                └────────────────────────────────┘              │
         │                               ▲                                │
    Booking Request                      │                          View Orders
    Status Tracking              ┌───────┴───────┐                  Update Status
         │                       │  PostgreSQL   │                  View Payroll
         │                       └───────────────┘                        │
         ▼                                                                ▼
```

### DFD Level 1

```
┌────────────────────────────────────────────────────────────────────────────────────┐
│                               DFD LEVEL 1                                          │
└────────────────────────────────────────────────────────────────────────────────────┘

                              ┌─────────────────┐
                              │     ADMIN       │
                              └────────┬────────┘
                                       │
         ┌─────────────────────────────┼─────────────────────────────┐
         │                             │                             │
         ▼                             ▼                             ▼
┌─────────────────┐          ┌─────────────────┐          ┌─────────────────┐
│   1.0 Order     │          │  2.0 Employee   │          │  3.0 Inventory  │
│   Management    │          │   Management    │          │   Management    │
├─────────────────┤          ├─────────────────┤          ├─────────────────┤
│ - Create Order  │          │ - CRUD Employee │          │ - CRUD SparePart│
│ - Process Order │          │ - View Payroll  │          │ - Stock Tracking│
│ - Update Status │          │ - Pay Commission│          │ - Stock Opname  │
│ - Record Payment│          │ - Link to User  │          │ - Low Stock Alert
└────────┬────────┘          └────────┬────────┘          └────────┬────────┘
         │                            │                            │
         │         ┌──────────────────┼──────────────────┐         │
         │         │                  │                  │         │
         ▼         ▼                  ▼                  ▼         ▼
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│                              D1: ACTIVE DATABASE (8 MODELS)                               │
│ ┌──────┐ ┌──────────┐ ┌───────┐ ┌───────────┐ ┌─────────┐ ┌───────┐ ┌─────────┐ ┌──────┐   │
│ │ User │ │ Employee │ │ Order │ │ SparePart │ │ Account │ │Payment│ │ Payroll │ │Config│   │
│ └──────┘ └──────────┘ └───────┘ └───────────┘ └─────────┘ └───────┘ └─────────┘ └──────┘   │
└────────────────────────────────────────────────────────────────────────────────────────────┘
         ▲                            ▲                            ▲
         │                            │                            │
┌────────┴────────┐          ┌────────┴────────┐          ┌────────┴────────┐
│   4.0 Finance   │          │   5.0 Reports   │          │   6.0 Auth &    │
│   Management    │          │   Generation    │          │   Settings      │
├─────────────────┤          ├─────────────────┤          ├─────────────────┤
│ - Record Income │          │ - Revenue Report│          │ - Login/Logout  │
│ - Record Expense│          │ - Expense Report│          │ - User Mgmt     │
│ - Account Balances         │ - Profit/Loss   │          │ - System Config │
│ - Payout Payroll│          │ - Cash Flow     │          │ - Activity Log  │
└─────────────────┘          └─────────────────┘          └─────────────────┘
         ▲                            │                            ▲
         │                            │                            │
         └────────────────────────────┼────────────────────────────┘
                                      │
                                      ▼
                              ┌─────────────────┐
                              │   CUSTOMER      │
                              │ (Public Access) │
                              ├─────────────────┤
                              │ - View Landing  │
                              │ - Submit Booking│
                              │ - Track Status  │
                              │ - View Kanban   │
                              └─────────────────┘
```

---

## 🔄 Sequence Diagram

### Sequence: Create & Process Order

```
┌──────────┐     ┌──────────┐     ┌──────────┐     ┌──────────┐     ┌──────────┐
│  Admin   │     │Orders Page│    │ Server   │     │ Database │     │  Prisma  │
│  (UI)    │     │Component │     │ Action   │     │PostgreSQL│     │  Client  │
└────┬─────┘     └────┬─────┘     └────┬─────┘     └────┬─────┘     └────┬─────┘
     │                │                │                │                │
     │ Click "New     │                │                │                │
     │ Order" Button  │                │                │                │
     │───────────────►│                │                │                │
     │                │                │                │                │
     │                │ Open Dialog    │                │                │
     │◄───────────────│                │                │                │
     │                │                │                │                │
     │ Fill Form &    │                │                │                │
     │ Submit         │                │                │                │
     │───────────────►│                │                │                │
     │                │                │                │                │
     │                │ createOrder()  │                │                │
     │                │───────────────►│                │                │
     │                │                │                │                │
     │                │                │ Validate with  │                │
     │                │                │ Zod Schema     │                │
     │                │                │───────┐        │                │
     │                │                │       │        │                │
     │                │                │◄──────┘        │                │
     │                │                │                │                │
     │                │                │ prisma.order   │                │
     │                │                │ .create()      │                │
     │                │                │───────────────────────────────► │
     │                │                │                │                │
     │                │                │                │ INSERT INTO    │
     │                │                │                │ "Order"        │
     │                │                │                │◄───────────────│
     │                │                │                │                │
     │                │                │      Created Order              │
     │                │                │◄───────────────────────────────-│
     │                │                │                │                │
     │                │                │ Log Activity   │                │
     │                │                │───────────────────────────────► │
     │                │                │                │                │
     │                │ { success,     │                │                │
     │                │   order }      │                │                │
     │                │◄───────────────│                │                │
     │                │                │                │                │
     │ Show Toast     │                │                │                │
     │ "Order Created"│                │                │                │
     │◄───────────────│                │                │                │
     │                │                │                │                │
     │ Refresh List   │                │                │                │
     │◄───────────────│                │                │                │
     │                │                │                │                │
```

### Sequence: Process Payment

```
┌──────────┐     ┌──────────┐     ┌──────────┐     ┌──────────┐
│  Admin   │     │ Payment  │     │ Server   │     │ Database │
│  (UI)    │     │ Dialog   │     │ Action   │     │PostgreSQL│
└────┬─────┘     └────┬─────┘     └────┬─────┘     └────┬─────┘
     │                │                │                │
     │ Open Payment   │                │                │
     │───────────────►│                │                │
     │                │                │                │
     │                │ Fetch Order    │                │
     │                │ Details        │                │
     │                │───────────────►│                │
     │                │                │                │
     │                │                │ SELECT order   │
     │                │                │───────────────►│
     │                │                │                │
     │                │                │ Order + Payments
     │                │                │◄───────────────│
     │                │                │                │
     │                │ Display:       │                │
     │                │ - Total: Rp X  │                │
     │                │ - Paid: Rp Y   │                │
     │                │ - Due: Rp Z    │                │
     │◄───────────────│                │                │
     │                │                │                │
     │ Input Amount   │                │                │
     │ Select Method  │                │                │
     │───────────────►│                │                │
     │                │                │                │
     │                │ createPayment()│                │
     │                │───────────────►│                │
     │                │                │                │
     │                │                │ BEGIN          │
     │                │                │ TRANSACTION    │
     │                │                │───────────────►│
     │                │                │                │
     │                │                │ 1. INSERT      │
     │                │                │    Payment     │
     │                │                │───────────────►│
     │                │                │                │
     │                │                │ 2. UPDATE      │
     │                │                │    Order       │
     │                │                │───────────────►│
     │                │                │                │
     │                │ 3. UPDATE      │
     │                │    Account     │
     │                │───────────────►│
     │                │                │                │
     │                │                │ COMMIT         │
     │                │                │───────────────►│
     │                │                │                │
     │                │ { success }    │                │
     │                │◄───────────────│                │
     │                │                │                │
     │ Toast: Payment │                │                │
     │ Recorded       │                │                │
     │◄───────────────│                │                │
     │                │                │                │
```

---

## 🏗️ Class Diagram

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                                     CLASS DIAGRAM                                       │
└─────────────────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────┐          ┌─────────────────────────────┐
│          <<Entity>>         │          │          <<Entity>>         │
│           Order             │          │          Employee           │
├─────────────────────────────┤          ├─────────────────────────────┤
│ - id: string                │          │ - id: string                │
│ - custName: string          │          │ - name: string              │
│ - custPhone: string         │          │ - role: string              │
│ - vehicle: string           │   N:1    │ - phone: string?            │
│ - plateNumber: string?      │◄─────────│ - jabatan: string?          │
│ - complaint: string         │          │ - salaryType: SalaryType    │
│ - serviceType: ServiceType  │          │ - dailyRate: Decimal        │
│ - status: OrderStatus       │          │ - commissionRate: Decimal   │
│ - scheduledAt: DateTime?    │          │ - isActive: boolean         │
│ - items: Json?              │          ├─────────────────────────────┤
│ - totalPrice: Decimal       │          │ + getOrders(): Order[]      │
│ - totalPaid: Decimal        │          │ + getUnpaidItems(): Item[]  │
│ - paymentStatus: PaymentSt  │          │ + calculateSalary(): Dec    │
│ - mechanicId: string?       │          └─────────────────────────────┘
├─────────────────────────────┤                        ▲
│ + calculateTotal(): Decimal │                        │
│ + updateStatus(): void      │                        │
│ + addPayment(): Payment     │          ┌─────────────────────────────┐
│ + getRemaining(): Decimal   │          │          <<Entity>>         │
└──────────────┬──────────────┘          │           User              │
               │                         │ - email: string             │
     ┌─────────┴─────────┐               │ - password: string          │
     │                   │               │ - role: string              │
     ▼                   ▼               │ - employeeId: string?       │
┌─────────────────┐ ┌─────────────────┐  │ - resetToken: string?       │
│     Payroll     │ │     Payment     │  │ - forgotRequests: Json?     │
├─────────────────┤ ├─────────────────┤  │ - isActive: boolean         │
│ - id: string    │ │ - id: string    │  ├─────────────────────────────┤
│ - employeeId:str│ │ - date: DateTime│  │ + login(): Session          │
│ - startDate:Date│ │ - amount: Dec   │  │ + logout(): void            │
│ - endDate: Date │ │ - type: string  │  │ + requestReset(): void      │
│ - salaryType:str│ │ - note: string? │  └─────────────────────────────┘
│ - baseSalary:Dec│ │ - orderId: str? │
│ - bonus: Decimal│ │ - empId: string?│
│ - totalEarned   │ │ - bankAccId: str│
│ - totalPaid: Dec│ │ - payMethod: str│
│ - status: enum  │ └────────┬────────┘
│ - details: str? │          │
└────────┬────────┘          │
         │                   │
         ▼                   ▼
┌─────────────────┐ ┌─────────────────┐  ┌─────────────────────────────┐
│    SparePart    │ │     Account     │  │          <<Entity>>         │
├─────────────────┤ ├─────────────────┤  │        SystemConfig         │
├─────────────────┤ ├─────────────────┤  ├─────────────────────────────┤
│ - id: string    │ │ - id: string    │  │ - id: string                │
│ - code: string  │ │ - code: string  │  │ - category: string          │
│ - name: string  │ │ - name: string  │  │ - key: string?              │
│ - category: str │ │ - type: string  │  │ - title: string?            │
│ - stock: int    │ │ - category: str?│  │ - subtitle: string?         │
│ - minStock: int │ │ - bankCode: str?│  │ - content: Json?            │
│ - unit: string  │ │ - accNumber: str│  │ - isVisible: boolean        │
│ - buyPrice: Dec │ │ - accName: str? │  │ - displayOrder: int         │
│ - sellPrice: Dec│ │ - currBalance   │  ├─────────────────────────────┤
│ - isActive: bool│ │ - isActive: bool│  │ + getSettings(): Config     │
├─────────────────┤ ├─────────────────┤  │ + updateConfig(): void      │
│ + reduceStock() │ │ + updateBalance │  └─────────────────────────────┘
│ + isLowStock()  │ │ + getStatement()│
└─────────────────┘ └─────────────────┘

<<enumeration>>                 <<enumeration>>
┌──────────────────┐           ┌──────────────────┐
│   OrderStatus    │           │  PaymentStatus   │
├──────────────────┤           ├──────────────────┤
│ PENDING          │           │ UNPAID           │
│ ESTIMATED        │           │ PARTIAL          │
│ CONFIRMED        │           │ PAID             │
│ QUEUE            │           └──────────────────┘
│ IN_PROGRESS      │
│ READY            │           <<enumeration>>
│ COMPLETED        │           ┌──────────────────┐
│ CANCELLED        │           │   SalaryType     │
└──────────────────┘           ├──────────────────┤
                               │ DAILY            │
<<enumeration>>                │ COMMISSION       │
┌──────────────────┐           │ MONTHLY          │
│   ServiceType    │           └──────────────────┘
├──────────────────┤
│ LIGHT_SERVICE    │
│ MODIFICATION     │
└──────────────────┘
```

---

## 📋 Use Case Diagram

Diagram menggambarkan fungsi sistem, bukan izin yang berlaku. Untuk hak akses aktual, lihat [Hak akses internal](#hak-akses-internal).

```
┌────────────────────────────────────────────────────────────────────────────────────┐
│                              USE CASE DIAGRAM                                       │
└────────────────────────────────────────────────────────────────────────────────────┘

                            ┌─────────────────────────────────────────┐
                            │           NOPZGARAGE SYSTEM             │
                            │                                         │
    ┌─────────┐             │  ┌─────────────────────────────────┐   │
    │         │             │  │       Order Management          │   │
    │  Admin  │─────────────┼──►  ○ Create Order                 │   │
    │         │             │  │  ○ Process Order (Estimation)   │   │
    └────┬────┘             │  │  ○ Update Order Status          │   │
         │                  │  │  ○ Record Payment               │   │
         │                  │  │  ○ Delete Order                 │   │
         │                  │  │  ○ View Kanban Board            │   │
         │                  │  └─────────────────────────────────┘   │
         │                  │                                         │
         │                  │  ┌─────────────────────────────────┐   │
         │                  │  │     Employee Management          │   │
         ├──────────────────┼──►  ○ Create Employee               │   │
         │                  │  │  ○ Edit Employee                 │   │
         │                  │  │  ○ Deactivate Employee           │   │
         │                  │  │  ○ View Employee Details         │   │
         │                  │  │  ○ Process Payroll               │   │
         │                  │  └─────────────────────────────────┘   │
         │                  │                                         │
         │                  │  ┌─────────────────────────────────┐   │
         │                  │  │     Inventory Management         │   │
         ├──────────────────┼──►  ○ Add Spare Part                │   │
         │                  │  │  ○ Edit Spare Part               │   │
         │                  │  │  ○ Update Stock                  │   │
         │                  │  │  ○ Delete Spare Part             │   │
         │                  │  │  ○ View Low Stock Alert          │   │
         │                  │  └─────────────────────────────────┘   │
         │                  │                                         │
         │                  │  ┌─────────────────────────────────┐   │
         │                  │  │     Financial Management         │   │
         ├──────────────────┼──►  ○ Record Income                 │   │
         │                  │  │  ○ Record Expense                │   │
         │                  │  │  ○ View Cash Flow & Balances          │   │
         │                  │  │  ○ Generate Reports (PDF/Excel)              │   │
         │                  │  │  ○ View Dashboard Stats          │   │
         │                  │  └─────────────────────────────────┘   │
         │                  │                                         │
         │                  │  ┌─────────────────────────────────┐   │
         │                  │  │     System Administration        │   │
         └──────────────────┼──►  ○ Manage Users                  │   │
                            │  │  ○ Configure Settings            │   │
                            │  │  ○ Manage Bank Accounts          │   │
                            │  │  ○ Edit Website Content          │   │
                            │  │  ○ View Activity Logs            │   │
                            │  │  ○ Handle Password Requests      │   │
                            │  └─────────────────────────────────┘   │
                            │                                         │
    ┌─────────┐             │  ┌─────────────────────────────────┐   │
    │         │             │  │       Employee Portal            │   │
    │Employee │─────────────┼──►  ○ View Assigned Orders          │   │
    │(Mechanic│             │  │  ○ Update Order Status           │   │
    │         │             │  │  ○ View Commission Summary       │   │
    └─────────┘             │  │  ○ View Payroll History          │   │
                            │  └─────────────────────────────────┘   │
                            │                                         │
    ┌─────────┐             │  ┌─────────────────────────────────┐   │
    │         │             │  │       Public Portal              │   │
    │Customer │─────────────┼──►  ○ View Landing Page             │   │
    │         │             │  │  ○ Submit Booking Request        │   │
    └────┬────┘             │  │  ○ Track Order Status            │   │
         │                  │  │  ○ View Public Kanban            │   │
         │                  │  └─────────────────────────────────┘   │
         │                  │                                         │
         │                  └─────────────────────────────────────────┘
         │
         │                  ┌─────────────────────────────────────────┐
         │                  │        External Interactions            │
         └──────────────────►  ○ Receive Status Notifications         │
                            │  ○ View Real-time Queue                 │
                            └─────────────────────────────────────────┘
```

---

## 🚀 Cara Menjalankan Proyek

### Prerequisites
- Node.js 18+ 
- PostgreSQL 14+
- npm atau yarn

### Instalasi

```bash
# 1. Clone repository
git clone <repository-url>
cd nopzgarage

# 2. Install dependencies
npm install

# 3. Setup environment variables
cp .env.example .env
# Edit .env dan isi DATABASE_URL

# 4. Setup database
npx prisma db push
npx prisma generate

# 5. Seed data awal (opsional)
npx prisma db seed

# 6. Jalankan development server
npm run dev
```

### Environment Variables

```env
DATABASE_URL="postgresql://user:password@localhost:5432/nopzgarage_db"
NEXTAUTH_SECRET="your-secret-key"
NEXTAUTH_URL="http://localhost:3000"
```

---

## 📁 Struktur Direktori

```
nopzgarage/
├── app/                   # App Router (Pages, Layouts & API)
│   ├── (admin)/admin/     # Protected Admin & Owner Dashboard
│   ├── (employee)/employee/# Employee Portal & Task Board
│   ├── api/               # API Routes & NextAuth Handler
│   ├── kanban/            # Public Kanban Queue Display
│   ├── login/             # Authentication & Reset Password
│   └── status/            # Public Order Status Tracking
├── components/            # Reusable UI & Dialog Components
│   ├── shared/            # Common UI (Mermaid, Guard, etc.)
│   └── ui/                # Base Components (Shadcn/UI)
├── hooks/                 # Custom React Hooks
├── lib/                   # Core Utilities & Backend Logic
│   ├── actions/           # Server Actions (Orders, Inventory, Payroll, etc.)
│   ├── export/            # Financial Export Helpers (PDF & Excel)
│   ├── auth.ts            # NextAuth Configuration
│   └── prisma.ts          # Prisma Client Instance
├── prisma/                # Database Schema & Seed Script
│   ├── schema.prisma      # 9 Active PostgreSQL Models
│   └── seed.ts            # Initial Seed Data
└── public/                # Static Assets & Uploads
```

---

## 🗄️ Database Schema & Entity Relationship Diagram (ERD)

Arsitektur database sistem NopzGarage menggunakan **9 model aktif** pada PostgreSQL dan Prisma ORM. Slip payroll dipisahkan dari transaksi kas agar hak gaji dapat dilacak sebelum maupun sesudah pembayaran:

```mermaid
erDiagram
    User {
        string id PK
        string email UK
        string password
        string role
        string employeeId FK
        string resetToken UK
        datetime resetTokenExpiry
        json forgotRequests
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Employee {
        string id PK
        string name
        string role
        string phone
        string jabatan
        enum salaryType
        decimal dailyRate
        decimal monthlyRate
        decimal commissionRate
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Order {
        string id PK
        string custName
        string custPhone
        string vehicle
        string plateNumber
        string complaint
        enum serviceType
        enum status
        datetime scheduledAt
        json items
        decimal totalPrice
        decimal totalPaid
        enum paymentStatus
        string mechanicId FK
        datetime createdAt
        datetime updatedAt
    }
    SparePart {
        string id PK
        string code UK
        string name
        string category
        int stock
        int minStock
        string unit
        decimal buyPrice
        decimal sellPrice
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Account {
        string id PK
        string code UK
        string name
        string type
        string category
        string bankCode
        string accountNumber
        string accountName
        decimal currentBalance
        boolean isActive
        datetime createdAt
    }
    Payment {
        string id PK
        datetime date
        decimal amount
        string type
        string note
        string orderId FK
        string employeeId FK
        string payrollId FK
        string bankAccountId FK
        string paymentMethod
        datetime createdAt
    }
    Payroll {
        string id PK
        string employeeId FK
        datetime startDate
        datetime endDate
        enum salaryType
        decimal baseSalary
        decimal bonus
        decimal totalEarned
        decimal totalPaid
        enum status
        string details
        datetime createdAt
        datetime updatedAt
    }
    SystemConfig {
        string id PK
        string category
        string key UK
        string title
        string subtitle
        json content
        string embedUrl
        string platform
        string userId
        string userName
        boolean isVisible
        int displayOrder
        datetime createdAt
        datetime updatedAt
    }

    Employee o|--o| User : "optional account"
    Employee o|--o{ Order : "optional mechanic"
    Employee o|--o{ Payment : "optional payee"
    Employee ||--o{ Payroll : "payroll slips"
    Order o|--o{ Payment : "optional order payment"
    Account o|--o{ Payment : "optional bank account"
    Payroll o|--o{ Payment : "optional payroll payment"
```

### 🔑 Panduan Notasi & Kardinalitas (Crow's Foot)
| Notasi | Hubungan Kardinalitas | Penjelasan |
|---|---|---|
| `\|\|--\|\|` | Exactly One to Exactly One | 1 entitas induk wajib berelasi tepat dengan 1 entitas anak |
| `\|\|--o\|` | One to Optional One (1 : 0..1) | 1 entitas induk memiliki maksimal 1 entitas anak opsional |
| `\|\|--\|{` | One to Mandatory Many (1 : 1..*) | 1 entitas induk memiliki sekurang-kurangnya 1 entitas anak |
| `\|\|--o{` | One to Optional Many (1 : 0..*) | 1 entitas induk memiliki 0 atau banyak entitas anak |
| `o\|--o{` | Optional One to Optional Many (0..1 : 0..*) | Foreign key induk boleh kosong dan induk dapat memiliki banyak anak |
| **PK** | Primary Key | Kunci utama / identitas unik setiap baris tabel |
| **FK** | Foreign Key | Kunci asing yang merujuk pada tabel relasi |
| **UK** | Unique Key | Constraint yang menjamin keunikan nilai kolom |

> [!NOTE]
> **Integritas Relasi Finansial (`ON DELETE RESTRICT`)**:
> Relasi `Account` ke `Payment` (`bankAccountId`) dikonfigurasi dengan constraint `onDelete: Restrict` baik di tingkat database PostgreSQL maupun validasi Server Actions. Hal ini mencegah *cascade delete* rekening yang memiliki riwayat transaksi moneter, sehingga rekam jejak audit laporan laba rugi, arus kas, dan histori pembayaran tetap utuh tanpa risiko anomali data.

---

## 📜 Standar & Panduan Pengodean (Coding Guidelines)

Seluruh pengembang proyek NopzGarage wajib mematuhi 12 aturan dan standar pengodean berikut:

### 1. Prinsip Umum
- **App Router**: Gunakan App Router (`app/`) sebagai standar routing utama.
- **TypeScript**: Wajib menggunakan TypeScript (`.ts` / `.tsx`). Penggunaan JavaScript murni dilarang kecuali file konfigurasi root (`next.config.mjs`).
- **ES6+**: Maksimalkan `const`/`let`, arrow functions, template literals, destructuring, optional chaining (`?.`), dan nullish coalescing (`??`).
- **React Server Components (RSC)**: Komponen di `app/` secara default adalah Server Component. Direktif `"use client"` hanya ditambahkan jika membutuhkan interaktivitas klien (`useState`, `useEffect`, event handler).
- **Format Kode Otomatis**: Gunakan Prettier untuk konsistensi formatting.
- **Sistem Tipe**: Deklarasikan tipe secara eksplisit. Gunakan `interface` daripada `type` alias untuk struktur objek.
- **Eksport Modul**: Selalu gunakan named exports (`export function Component()`). Dilarang default export kecuali file konvensi Next.js (`page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx`).

### 2. Penamaan File & Folder
- **Route / Fitur**: Format `kebab-case` (contoh: `user-profile/`, `dashboard/`)
- **File Konvensi Next.js**: Format `lowercase` (contoh: `page.tsx`, `layout.tsx`, `route.ts`)
- **Komponen React**: Format `PascalCase` (contoh: `UserCard.tsx`, `InvoiceTable.tsx`)
- **Utilitas / Helper**: Format `camelCase` (contoh: `formatDate.ts`, `fetchRevenue.ts`)
- **Konfigurasi Root**: Mengikuti standar ekosistem (contoh: `next.config.mjs`, `tailwind.config.ts`)
- **Dokumentasi**: Format `UPPERCASE` / `kebab-case` (contoh: `README.md`, `CHANGELOG.md`)

### 3. Penulisan Kode & Identifier
- **Variabel, Fungsi & Metode**: `camelCase` (contoh: `getUserName()`, `isActive`)
- **Komponen & Tipe**: `PascalCase` (contoh: `<UserProfile />`, `InvoiceStatus`)
- **Konstanta Statis**: `CONSTANT_CASE` (contoh: `MAX_TIMEOUT`, `API_BASE_URL`)
- **Props Component & DOM**: `camelCase` (contoh: `userId`, `className`, `htmlFor`)
- **Event Handlers**: Awalan `on` untuk props (`onClick`, `onValueChange`) & awalan `handle` untuk fungsi internal (`handleClick`, `handleSubmit`)
- **Array / Koleksi**: Format Plural tanpa suffix tipe (`users`, `invoices` — bukan `userList`)
- **Larangan**: Notasi Hungarian (`sName`) dan prefix/suffix underscore (`_name`) dilarang.

### 4. Struktur Direktori Proyek
Mengikuti standar Next.js App Router dengan pemisahan komponen UI (`components/`), Server Actions (`lib/actions/`), utilities (`lib/`), static assets (`public/`), dan database schema (`prisma/`).

### 5. Urutan Penulisan File Komponen
1. Direktif `"use client";` (jika diperlukan)
2. Import statements (External → Internal Components → Utilities → Types)
3. Interface / Type definition untuk Props
4. Deklarasi fungsi utama komponen (`export default function Component()`)
5. Fungsi helper internal lokal
6. Export statement

### 6 & 7. Deklarasi Fungsi, Control Flow & Perulangan
- Gunakan `function` declaration untuk komponen dan fungsi utama. Arrow function `() => {}` khusus callback inline.
- Wajib menggunakan blok kurung kurawal `{ ... }` pada statement pengkondisian.
- Terapkan Guard Pattern / Early Return (hindari `else` jika cabang `if` mengembalikan nilai).
- Gunakan metode Array modern (`.map()`, `.filter()`, `.find()`, `.forEach()`, `.every()`) daripada `for` berindeks.
- Pada `switch`, letakkan `default` paling bawah dan tanpa `break` setelah `return`.

### 8. Konvensi File Khusus Next.js
- `layout.tsx` → `export default function Layout()`
- `page.tsx` → `export default function Page()`
- `loading.tsx` → `export default function Loading()`
- `error.tsx` → `export default function Error()`
- `not-found.tsx` → `export default function NotFound()`
- `route.ts` → `export async function GET() / POST()`
- `middleware.ts` → `export function middleware()`

### 9, 10, 11, 12. Format, Komentar, CSS & JSON
- **Formatting**: Indentasi 2 spasi (bukan Tab). 1 baris 1 deklarasi. Atribut JSX > 2 ditulis multi-baris. Self-closing tag dengan spasi `<Input />`.
- **Komentar**: Bahasa Inggris. `//` di luar JSX (max 60-80 char), `{/* */}` di dalam JSX, dan JSDoc `/** */` untuk exported function.
- **CSS**: Lowercase selectors & kebab-case class names (`.card-header`). Utamakan class selector (hindari ID). Mobile-first. Format warna modern `rgb(31 41 59 / 0.26)`. Media query modern `@media (width >= 480px)`. Dilarang menggunakan `!important`.
- **JSON**: Indentasi 2 spasi, double quotes `""`, camelCase keys, tanpa trailing comma, format tanggal ISO 8601 UTC.

---

## Persetujuan estimasi pelanggan

**Status: belum tervalidasi untuk produksi.** Sebelum menjalankan versi ini, uji [migrasi ACC](prisma/migrations/20261228000000_add_order_approval/migration.sql) pada salinan PostgreSQL dengan skema awal yang sesuai. Lihat [konfigurasi WhatsApp](#notifikasi-whatsapp-pelanggan).

1. Tandai jasa yang bisa dikerjakan tanpa sparepart, lalu pilih **Kirim Estimasi**. Jasa pemasangan yang tidak ditandai mandiri dikelompokkan dengan seluruh sparepart.
2. Pelanggan membuka tautan yang berlaku 24 jam, lalu menyetujui pilihan, menolak seluruh estimasi, atau meminta revisi. Batas waktu berlaku untuk menjawab, bukan untuk membatalkan keputusan yang sudah tersimpan.
3. Di **Pelayanan** atau **Kanban**, periksa versi estimasi dan pilihan pelanggan. Jika pelanggan hanya menyetujui sebagian item, daftar edit tetap memuat seluruh estimasi. Hanya item yang disetujui yang masuk ke total pekerjaan dan dasar perhitungan komisi.
4. Pilih **Simpan & Kerjakan**, periksa item dan total di dialog konfirmasi, lalu pilih **Pelanggan Setuju, Kerjakan**. Untuk order yang wajib ACC, pembayaran tersedia setelah pekerjaan dimulai.

### Membaca keputusan pelanggan

Di **Pelayanan** atau **Kanban**, buka dialog **Estimasi & Alokasi Fee**. Jika dialog sudah terbuka saat pelanggan menjawab, tutup lalu buka kembali untuk memuat keputusan terbaru. Di bawah status **ACC pelanggan**, periksa **Catatan pelanggan** dan **Waktu keputusan** (WIB). Catatan bersifat opsional, jadi waktu tetap bisa tampil tanpa catatan.

Jika pelanggan meminta revisi, baca alasannya sebelum mengirim estimasi baru. Setelah versi baru dibuat, catatan versi sebelumnya tersedia di **Riwayat estimasi**. Jika muncul label **Keputusan pelanggan sebelum perubahan order**, detail tersebut berasal dari sebelum admin mengubah order. Jangan menganggap catatan itu sebagai permintaan revisi baru.

### Revisi item setelah ACC

Saat dialog dibuka, tunggu sampai status ACC selesai dimuat. Jika ada ACC aktif, draf awal memuat seluruh item dari versi yang ditampilkan, termasuk item yang tidak disetujui. Jika belum ada ACC atau keputusan sebelumnya tidak lagi berlaku karena order diubah, draf awal mengikuti data order di halaman.

Jika draf berbeda dari estimasi aktif, **Simpan & Kerjakan** dinonaktifkan dan server menolak proses. Aturan ini berlaku meskipun total tetap sama atau yang diubah hanya item yang tidak dipilih pelanggan.

- **Untuk melanjutkan revisi**, pilih **Kirim Estimasi** dan tunggu ACC pelanggan untuk versi baru. **Kirim ulang tautan** hanya mengirim tautan untuk versi yang sudah tersimpan, bukan revisi draf.
- **Untuk membatalkan perubahan lokal**, kembalikan seluruh daftar seperti semula. ACC yang masih aktif dapat digunakan kembali selama versi baru belum diterbitkan.
- **Jika status ACC gagal dimuat**, pilih **Coba lagi**. Saat pertama dibuka, editor baru tersedia setelah pemuatan berhasil. Jika Anda sudah mengedit draf, mencoba lagi dalam dialog yang sama tidak menimpa perubahan tersebut.
- **Jika versi berubah saat Anda mengedit**, periksa perbedaannya sebelum mengirim revisi. Menutup lalu membuka kembali dialog akan memuat ulang draf dan membuang edit yang belum dikirim.

### Mengirim ulang tautan ACC

Di **Pelayanan** atau **Kanban**, buka **Estimasi & Alokasi Fee**. Jika order masih menunggu persetujuan dan draf sesuai dengan estimasi tersimpan, pilih **Kirim ulang tautan**. Anda juga bisa mengirim ulang saat tautan terakhir sudah kedaluwarsa.

Setiap tautan berlaku 24 jam sejak diterbitkan untuk versi estimasi yang sama. Kirim ulang tidak memperpanjang, mengaktifkan kembali, atau membatalkan tautan sebelumnya. Misalnya, jika tautan pertama terbit Senin pukul 09.00 dan tautan kedua pukul 15.00, batas jawaban masing-masing adalah Selasa pukul 09.00 dan 15.00. Setelah satu keputusan sah tersimpan, pelanggan tidak dapat menjawab lagi melalui tautan lain.

- **Gateway menerima pesan:** ini bukan bukti pesan sampai atau pelanggan menyetujui estimasi.
- **Gateway menolak atau pengiriman otomatis nonaktif:** setelah status ACC dimuat ulang, pilih **Kirim via WhatsApp** untuk mengirim tautan baru secara manual. Jika status gagal dimuat, pilih **Coba lagi**. Tautan manual tidak disimpan setelah dialog ditutup.
- **Hasil belum pasti:** periksa riwayat gateway sebelum mencoba lagi agar pelanggan tidak menerima pesan ganda. Jika pengiriman dipastikan gagal dan tautan manual sudah tidak tersedia, kirim ulang dari dialog.
- **Nomor salah:** jangan gunakan kirim ulang untuk mencabut akses. Perbaiki data order lalu pilih **Kirim Estimasi**. Perubahan order membatalkan akses lama. Versi pengganti dan pembatalan order juga menutup akses sebelumnya.

### Verifikasi teknis dan rilis ACC

1. Jalankan `npm test` untuk tes tanpa database.
2. Untuk [tes integrasi ACC](tests/approval-resend.integration.mjs), gunakan PostgreSQL di `localhost` atau `127.0.0.1` dengan database kosong khusus berakhiran `_test`. Arahkan `DATABASE_URL` dan `ACC_TEST_DATABASE_URL` ke database tersebut. Periksa tujuan koneksi sebelum menjalankan `npx prisma db push`, lalu jalankan `npm run test:approval`. Tes memakai data sintetis dan gateway tiruan.
3. Untuk menguji migrasi, gunakan database uji terpisah dengan skema sebelum migrasi riwayat token dan satu estimasi aktif. Buka formulir, terapkan migrasi, lalu kirim ulang. Pastikan formulir awal masih bisa dijawab sebelum tenggatnya dan tautan baru tidak menerima keputusan kedua.
4. Jalankan [skenario dialog kirim ulang](tests/process-order-session.md#kirim-ulang-tautan-acc) di Pelayanan dan Kanban.

Saat rilis, hentikan sementara kirim ulang di semua instance, terapkan [migrasi riwayat token](prisma/migrations/20270102000000_preserve_approval_tokens/migration.sql), lalu gunakan versi aplikasi yang dapat membaca dan mencabut token arsip di semua instance sebelum mengaktifkan kembali kirim ulang. Uji tautan sebelum dan sesudah kirim ulang di lingkungan uji. Jika perlu pemulihan, hentikan kirim ulang dan pertahankan pembaca serta pencabutan yang kompatibel sampai seluruh tautan arsip kedaluwarsa. Migrasi tidak dapat memulihkan hash yang sudah tertimpa sebelumnya.

## 📄 Lisensi

Copyright © 2024 NopzGarage. All rights reserved.
