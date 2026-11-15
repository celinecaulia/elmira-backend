const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const app = express();

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/elmira_salon';

// Simpan promise koneksi agar bisa ditunggu (await) oleh Serverless Vercel saat Cold Start
const dbConnection = mongoose.connect(MONGO_URI)
  .then(() => console.log('✅ Berhasil terhubung ke MongoDB'))
  .catch((err) => console.error('❌ Gagal terhubung ke MongoDB:', err));

// [TAMBAHAN ANTI-TIMEOUT VERCEL]: Pastikan MongoDB benar-benar sudah terhubung sebelum masuk ke Routes
app.use(async (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    try {
      await dbConnection;
      if (mongoose.connection.readyState !== 1) {
        await mongoose.connect(MONGO_URI);
      }
    } catch (error) {
      console.error('❌ Koneksi ulang MongoDB gagal:', error);
    }
  }
  next();
});

app.get('/', (req, res) => {
  res.send('API Backend Elmira Salon Aktif! 🚀');
});

// Routes
app.use('/api/bookings', require('./routes/bookingRoutes'));

app.listen(PORT, () => {
  console.log(`🚀 Server backend berjalan di port ${PORT}`);
});

// Wajib ditaruh di luar app.listen untuk Vercel Serverless
module.exports = app;