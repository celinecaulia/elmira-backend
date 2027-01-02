const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const Setting = require('../models/Setting'); // [REVISI] Import model parameter Setting
const Expense = require('../models/Expense'); // [REVISI] Import model pengeluaran operasional
const Service = require('../models/Service'); // [REVISI] Import model katalog layanan & harga
const midtransClient = require('midtrans-client');
require('dotenv').config();

// Import middleware pengaman Owner dan Admin dari authMiddleware.js
const { verifyOwnerRole, verifyAdminRole, verifyAdminOrOwnerRole } = require('../middleware/authMiddleware');

// Inisialisasi Midtrans Snap
let snap = new midtransClient.Snap({
    isProduction: false, // Ubah ke true jika sudah live/production
    serverKey: process.env.MIDTRANS_SERVER_KEY,
    clientKey: process.env.MIDTRANS_CLIENT_KEY
});

// =========================================================================
// ENDPOINT KHUSUS ADMIN (TERPROTEKSI MIDDLEWARE - TOLAK 403 JIKA BUKAN ADMIN)
// =========================================================================
router.get('/', verifyAdminRole, async (req, res) => {
  try {
    const bookings = await Booking.find().sort({ createdAt: -1 });
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST: Membuat booking baru DAN meminta Token Midtrans (Publik)
router.post('/', async (req, res) => {
  try {
    const { fullName, email, whatsapp, date, time, services } = req.body;
    
    // Validasi Kuota Harian
    // [REVISI] Ambil batas kuota dinamis dari koleksi settings di MongoDB
    const quotaSetting = await Setting.findOne({ key: 'max_daily_quota' });
    const maxDailyQuota = quotaSetting ? quotaSetting.value : 5; // Default 5 jika belum diset di DB
    const existingBookingsCount = await Booking.countDocuments({ date: date, status: { $ne: 'Cancelled' } });
    
    if (existingBookingsCount >= maxDailyQuota) {
      return res.status(400).json({ error: 'Mohon maaf, kuota reservasi untuk tanggal ' + date + ' sudah penuh (Full).' });
    }

    // 1. Simpan data ke MongoDB
    const newBooking = new Booking({ 
      fullName, 
      email, 
      whatsapp, 
      date, 
      time, 
      services,
      status: 'Pending' 
    });
    const savedBooking = await newBooking.save();

    // 2. Buat ID unik untuk transaksi Midtrans
    const orderId = 'ELMIRA-' + savedBooking._id + '-' + Date.now();

    // [DIREVISI] 3. Hitung total harga otomatis dari array services yang dipilih pelanggan
    let calculatedTotal = 0;
    if (services && services.length > 0) {
      services.forEach(srv => {
        // Ekstrak angka dari format "Hair Cut - Rp. 35.000" menggunakan Regex
        const match = srv.match(/Rp\.?\s*([\d\.]+)/i);
        if (match && match[1]) {
          calculatedTotal += parseInt(match[1].replace(/\./g, '')); // Bersihkan titik jadi angka murni
        }
      });
    }
    
    // Fallback jika tidak ada layanan tercentang, cegah error nominal 0 di Midtrans
    const grossAmount = calculatedTotal > 0 ? calculatedTotal : 150000; 

    let parameter = {
        transaction_details: {
            order_id: orderId,
            gross_amount: grossAmount
        },
        customer_details: {
            first_name: fullName,
            email: email,
            phone: whatsapp
        }
    };

    // 4. Minta Snap Token ke Midtrans
    const transaction = await snap.createTransaction(parameter);

    res.status(201).json({ 
      message: 'Booking berhasil disimpan & token Midtrans dibuat!', 
      data: savedBooking,
      token: transaction.token 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =========================================================================
// [REVISI] RUTE PARAMETER KUOTA MAKSIMAL HARIAN (DINAMIS DARI MONGODB)
// Dipindahkan ke atas /:id agar "max-quota" tidak dianggap sebagai _id booking
// =========================================================================
router.get('/max-quota', async (req, res) => {
  try {
    const quotaSetting = await Setting.findOne({ key: 'max_daily_quota' });
    res.status(200).json({ success: true, maxDailyQuota: quotaSetting ? quotaSetting.value : 5 });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put('/max-quota', verifyAdminOrOwnerRole, async (req, res) => {
  try {
    const { maxDailyQuota } = req.body;
    const quotaNumber = Number(maxDailyQuota);
    if (!quotaNumber || quotaNumber < 1) {
      return res.status(400).json({ success: false, error: 'Batas kuota harian minimal harus 1.' });
    }

    const updated = await Setting.findOneAndUpdate(
      { key: 'max_daily_quota' },
      { value: quotaNumber, updatedAt: new Date() },
      { upsert: true, new: true }
    );
    res.status(200).json({
      success: true,
      message: 'Batas kuota harian berhasil diperbarui menjadi ' + updated.value + ' pelanggan.',
      maxDailyQuota: updated.value
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =========================================================================
// [REVISI] RUTE PARAMETER SLOT WAKTU / JAM OPERASIONAL (DINAMIS DARI MONGODB)
// =========================================================================
router.get('/time-slots', async (req, res) => {
  try {
    const slotSetting = await Setting.findOne({ key: 'time_slots' });
    const defaultSlots = ['10.00 WIB', '12.00 WIB', '15.00 WIB', '17.00 WIB'];
    res.status(200).json({
      success: true,
      timeSlots: slotSetting && Array.isArray(slotSetting.value) ? slotSetting.value : defaultSlots
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put('/time-slots', verifyAdminOrOwnerRole, async (req, res) => {
  try {
    const { timeSlots } = req.body;
    if (!Array.isArray(timeSlots) || timeSlots.length === 0) {
      return res.status(400).json({ success: false, error: 'Minimal harus ada 1 slot waktu operasional.' });
    }

    const cleanedSlots = timeSlots.map(s => String(s).trim()).filter(Boolean);
    const updated = await Setting.findOneAndUpdate(
      { key: 'time_slots' },
      { value: cleanedSlots, updatedAt: new Date() },
      { upsert: true, new: true }
    );
    res.status(200).json({
      success: true,
      message: 'Slot waktu operasional berhasil diperbarui!',
      timeSlots: updated.value
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =========================================================================
// [REVISI] RUTE PENGELUARAN OPERASIONAL OWNER (DINAMIS DARI MONGODB)
// =========================================================================
router.get('/expenses', verifyOwnerRole, async (req, res) => {
  try {
    const expenses = await Expense.find().sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: expenses });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/expenses', verifyOwnerRole, async (req, res) => {
  try {
    const { title, category, amount, date } = req.body;
    if (!title || !amount || Number(amount) <= 0 || !date) {
      return res.status(400).json({ success: false, error: 'Data pengeluaran tidak lengkap atau tidak valid.' });
    }
    const newExpense = new Expense({
      title: String(title).trim(),
      category: category || 'Bahan Baku',
      amount: Number(amount),
      date
    });
    await newExpense.save();
    res.status(201).json({ success: true, message: 'Pengeluaran berhasil dicatat ke database!', data: newExpense });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.delete('/expenses/:id', verifyOwnerRole, async (req, res) => {
  try {
    const deleted = await Expense.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Data pengeluaran tidak ditemukan.' });
    }
    res.status(200).json({ success: true, message: 'Pengeluaran berhasil dihapus.' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =========================================================================
// [REVISI] RUTE KATALOG LAYANAN & HARGA (AUTO-SEED 7 LAYANAN AWAL)
// =========================================================================
const DEFAULT_SERVICES = [
  { name: 'Hair Cut', category: 'Hair Styling', price: 35000 },
  { name: 'Wash dan Blow Dry', category: 'Hair Styling', price: 20000 },
  { name: 'Wash dan Blow In', category: 'Hair Styling', price: 50000 },
  { name: 'Creambath', category: 'Treatments', price: 65000 },
  { name: 'Hair Mask / Spa', category: 'Treatments', price: 85000 },
  { name: 'Basic Color', category: 'Hair Coloring', price: 100000 },
  { name: 'Balayage / Highlight', category: 'Hair Coloring', price: 250000 },
];

router.get('/services', async (req, res) => {
  try {
    let services = await Service.find({ isActive: true }).sort({ category: 1, name: 1 });
    // Jika koleksi services di MongoDB masih kosong, otomatis isi 7 layanan awal Elmira Salon
    if (services.length === 0) {
      await Service.insertMany(DEFAULT_SERVICES);
      services = await Service.find({ isActive: true }).sort({ category: 1, name: 1 });
    }
    res.status(200).json({ success: true, data: services });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/services', verifyAdminOrOwnerRole, async (req, res) => {
  try {
    const { name, category, price } = req.body;
    if (!name || !price || Number(price) <= 0) {
      return res.status(400).json({ success: false, error: 'Nama layanan dan harga valid wajib diisi.' });
    }
    const newService = new Service({
      name: String(name).trim(),
      category: category || 'Hair Styling',
      price: Number(price)
    });
    await newService.save();
    res.status(201).json({ success: true, message: 'Layanan baru berhasil ditambahkan!', data: newService });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put('/services/:id', verifyAdminOrOwnerRole, async (req, res) => {
  try {
    const { name, category, price } = req.body;
    const updated = await Service.findByIdAndUpdate(
      req.params.id,
      { name: String(name).trim(), category, price: Number(price) },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, error: 'Layanan tidak ditemukan.' });
    }
    res.status(200).json({ success: true, message: 'Layanan berhasil diperbarui!', data: updated });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.delete('/services/:id', verifyAdminOrOwnerRole, async (req, res) => {
  try {
    const deleted = await Service.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Layanan tidak ditemukan.' });
    }
    res.status(200).json({ success: true, message: 'Layanan berhasil dihapus.' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// PUT: Update status booking (Terproteksi Admin)
router.put('/:id', verifyAdminRole, async (req, res) => {
  try {
    const { status } = req.body;
    const updated = await Booking.findByIdAndUpdate(req.params.id, { status }, { new: true });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE: Hapus booking (Terproteksi Admin)
router.delete('/:id', verifyAdminRole, async (req, res) => {
  try {
    await Booking.findByIdAndDelete(req.params.id);
    res.json({ message: 'Booking berhasil dihapus' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =========================================================================
// POST: Menerima Webhook / Notifikasi Otomatis langsung dari Midtrans (Publik)
// =========================================================================
router.post('/notification', async (req, res) => {
  try {
    // 1. Verifikasi data webhook pakai fungsi bawaan Midtrans
    const statusResponse = await snap.transaction.notification(req.body);
    
    let orderId = statusResponse.order_id;
    let transactionStatus = statusResponse.transaction_status;
    let fraudStatus = statusResponse.fraud_status;

    // 2. Ekstrak ID Booking dari format orderId (ELMIRA-{id}-{timestamp})
    const bookingId = orderId.split('-')[1];

    // 3. Tentukan status baru sesuai laporan dari server Midtrans
    let newStatus = 'Pending';
    
    if (transactionStatus === 'capture' || transactionStatus === 'settlement') {
      if (fraudStatus === 'challenge') {
        newStatus = 'Pending';
      } else if (fraudStatus === 'accept' || transactionStatus === 'settlement') {
        newStatus = 'Confirmed'; // LUNAS!
      }
    } else if (transactionStatus === 'cancel' || transactionStatus === 'deny' || transactionStatus === 'expire') {
      newStatus = 'Cancelled'; // BATAL/KEDALUWARSA! Slot kuota akan otomatis kembali terbuka
    } else if (transactionStatus === 'pending') {
      newStatus = 'Pending';
    }

    // 4. Update status di MongoDB tanpa menghapus data sama sekali
    await Booking.findByIdAndUpdate(bookingId, { status: newStatus });

    // 5. Beri kode 200 OK ke Midtrans biar dia tau laporannya sukses diterima
    res.status(200).json({ status: 'OK', message: 'Notifikasi Midtrans berhasil diproses dan status diupdate.' });
  } catch (error) {
    console.error('Error saat memproses notifikasi Midtrans:', error);
    res.status(500).json({ error: error.message });
  }
});

// =========================================================================
// RUTE BARU KHUSUS KUOTA KALENDER (PUBLIK - TANPA MIDDLEWARE ADMIN)
// =========================================================================
router.get('/quota', async (req, res) => {
  try {
    // Hanya ambil tanggal dan status untuk keperluan penghitungan kuota, hindari data pribadi
    const bookings = await Booking.find({}, 'date status');
    // [REVISI] Sertakan maxDailyQuota terbaru agar frontend bisa membaca batas dinamis
    const quotaSetting = await Setting.findOne({ key: 'max_daily_quota' });
    const maxDailyQuota = quotaSetting ? quotaSetting.value : 5;
    res.status(200).json({ success: true, data: bookings, maxDailyQuota });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =========================================================================
// RUTE TAMBAHAN KHUSUS ADMIN: KUNCI / BUKA KUOTA MANUAL VIA MONGODB
// =========================================================================
router.post('/toggle-quota', verifyAdminRole, async (req, res) => {
  try {
    const { date } = req.body;
    if (!date) {
      return res.status(400).json({ success: false, error: 'Tanggal wajib diisi' });
    }

    // Cek apakah tanggal ini sedang dikunci manual oleh admin di MongoDB
    const existingBlock = await Booking.findOne({ date: date, status: 'BlockedByAdmin' });

    if (existingBlock) {
      // Jika sudah ada kunci manual, hapus penandanya agar tanggal kembali Ready
      await Booking.findByIdAndDelete(existingBlock._id);
      return res.status(200).json({ 
        success: true, 
        action: 'unblocked', 
        message: 'Tanggal kembali dibuka (Ready).' 
      });
    } else {
      // Jika belum dikunci, simpan dokumen penanda ke MongoDB agar tanggal langsung Full di semua perangkat
      const blockDoc = new Booking({
        fullName: 'SISTEM_KUNCI_ADMIN',
        email: 'admin@elmirasalon.com',
        whatsapp: '0000000000',
        date: date,
        time: 'FULL-DAY',
        services: ['Kuota Ditutup Manual Oleh Admin'],
        status: 'BlockedByAdmin'
      });
      await blockDoc.save();
      return res.status(201).json({ 
        success: true, 
        action: 'blocked', 
        message: 'Tanggal berhasil dikunci manual menjadi Full.' 
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =========================================================================
// ENDPOINT KHUSUS OWNER (TERPROTEKSI MIDDLEWARE - TOLAK 403 JIKA BUKAN OWNER)
// =========================================================================
router.get('/owner-analytics', verifyOwnerRole, async (req, res) => {
  try {
    const allBookings = await Booking.find().sort({ createdAt: -1 });
    res.status(200).json({
      success: true,
      message: 'Akses Owner Terverifikasi',
      data: allBookings,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;