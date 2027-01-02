# Uji respons terlambat pada dialog estimasi

Gunakan data uji di Pelayanan dan Kanban, pada layar kecil dan besar. Tunda respons aksi yang diuji, bukan permintaan ringkasan ACC. Gunakan simulasi untuk menghindari pengiriman pesan atau perubahan stok nyata.

1. Buka order A dan pilih **Kirim Estimasi**. Tahan respons sukses.
2. Pilih **Batal**, buka order B, lalu ubah pilihan jasa mandiri. Catat nilai dan total draf.
3. Lepaskan respons A. Pastikan dialog B tetap terbuka, pilihan dan total tidak berubah, dan daftar order diperbarui satu kali.
4. Ulangi dengan membuka kembali A alih-alih B. Sesi baru harus terlindungi meski ID sama.
5. Ulangi kedua variasi dengan **Simpan & Kerjakan** pada order yang sudah disetujui. Pilih mekanik, konfirmasi pekerjaan, lalu tahan respons proses.
6. Sebagai kontrol, selesaikan setiap aksi tanpa menutup dialog. Sukses menutup dialog dan memperbarui daftar satu kali. Kegagalan tidak menutup dialog atau menghapus edit.

## Kirim ulang tautan ACC

Ulangi di Pelayanan dan Kanban pada layar 390 × 844 dan 1440 × 900. Gunakan order uji berstatus `ESTIMATED` dengan ACC yang belum dijawab, draf sesuai versi aktif, dan gateway tiruan. Periksa tujuan tautan manual tanpa mengirim WhatsApp nyata.

1. Tunggu ringkasan ACC dimuat. Fokuskan **Kirim ulang tautan** dengan keyboard dan tekan Enter. Selama pengiriman, tombol tidak dapat digunakan lagi.
2. Simulasikan gateway menolak pesan atau pengiriman otomatis nonaktif. Tahan pemuatan ulang ringkasan. Pastikan pesan hasil tetap terlihat dan **Kirim via WhatsApp** belum tampil. Gagalkan pemuatan, lalu pilih **Coba lagi**. Tautan manual hanya tampil setelah versi dan percobaan terbaru cocok serta ACC masih dapat dijawab. Pastikan tautan dapat difokuskan dengan keyboard.
3. Ubah draf. Pastikan tautan manual tersembunyi dan pemuatan ulang ringkasan tidak menimpa edit. Tanpa ACC aktif, tombol kirim ulang dan tautan manual tidak tampil.
4. Simulasikan hasil tidak pasti. Pastikan admin diarahkan untuk memeriksa gateway tanpa tautan manual atau pengiriman otomatis kedua. Untuk hasil diterima gateway, pastikan status ACC tetap menunggu keputusan pelanggan.
5. Tahan respons kirim ulang, lalu tutup dialog dan buka kembali order yang sama atau order lain. Lepaskan respons lama. Pesan dan tautan dari sesi sebelumnya tidak boleh muncul di dialog baru.
6. Ulangi dengan keputusan pelanggan, perubahan nomor, versi estimasi baru, atau pembatalan sebelum respons tiba. Setelah ringkasan dimuat ulang, tautan manual lama tidak boleh tampil.
