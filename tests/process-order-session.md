# Uji respons terlambat pada dialog estimasi

Gunakan data uji di Pelayanan dan Kanban, pada layar kecil dan besar. Tunda respons aksi yang diuji, bukan permintaan ringkasan ACC. Gunakan simulasi untuk menghindari pengiriman pesan atau perubahan stok nyata.

1. Buka order A dan pilih **Kirim Estimasi**. Tahan respons sukses.
2. Pilih **Batal**, buka order B, lalu ubah pilihan jasa mandiri. Catat nilai dan total draf.
3. Lepaskan respons A. Pastikan dialog B tetap terbuka, pilihan dan total tidak berubah, dan daftar order diperbarui satu kali.
4. Ulangi dengan membuka kembali A alih-alih B. Sesi baru harus terlindungi meski ID sama.
5. Ulangi kedua variasi dengan **Simpan & Kerjakan** pada order yang sudah disetujui. Pilih mekanik, konfirmasi pekerjaan, lalu tahan respons proses.
6. Sebagai kontrol, selesaikan setiap aksi tanpa menutup dialog. Sukses menutup dialog dan memperbarui daftar satu kali. Kegagalan tidak menutup dialog atau menghapus edit.
