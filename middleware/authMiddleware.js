// backend/middleware/authMiddleware.js

const verifyOwnerRole = (req, res, next) => {
  const ownerAuthHeader = req.headers['x-owner-auth']; 
  const validSecretToken = process.env.OWNER_SECRET_TOKEN;

  if (!validSecretToken) {
    console.error('CRITICAL ERROR: OWNER_SECRET_TOKEN belum diatur di Environment Variables!');
    return res.status(500).json({
      success: false,
      message: 'Konfigurasi autentikasi server belum lengkap.'
    });
  }

  if (!ownerAuthHeader || ownerAuthHeader !== validSecretToken) {
    return res.status(403).json({
      success: false,
      message: 'Akses Ditolak (403 Forbidden): Anda tidak memiliki hak akses tingkat Owner!'
    });
  }

  next();
};

// Middleware khusus verifikasi role Admin
const verifyAdminRole = (req, res, next) => {
  const adminToken = req.headers['x-admin-auth'];
  const validAdminToken = process.env.ADMIN_SECRET_TOKEN;

  if (!validAdminToken) {
    console.error('CRITICAL ERROR: ADMIN_SECRET_TOKEN belum diatur di Environment Variables!');
    return res.status(500).json({
      success: false,
      message: 'Konfigurasi autentikasi server belum lengkap.'
    });
  }

  if (!adminToken || adminToken !== validAdminToken) {
    return res.status(403).json({
      success: false,
      message: "Akses Ditolak (403 Forbidden): Anda tidak memiliki hak akses tingkat Admin!"
    });
  }
  next();
};

// [REVISI] Middleware baru khusus verifikasi Admin ATAU Owner (untuk ubah parameter kuota)
const verifyAdminOrOwnerRole = (req, res, next) => {
  const adminToken = req.headers['x-admin-auth'];
  const ownerToken = req.headers['x-owner-auth'];
  const validAdminToken = process.env.ADMIN_SECRET_TOKEN;
  const validOwnerToken = process.env.OWNER_SECRET_TOKEN;

  const isAdmin = validAdminToken && adminToken && adminToken === validAdminToken;
  const isOwner = validOwnerToken && ownerToken && ownerToken === validOwnerToken;

  if (!isAdmin && !isOwner) {
    return res.status(403).json({
      success: false,
      message: "Akses Ditolak (403 Forbidden): Hanya Admin atau Owner yang dapat mengubah parameter ini!"
    });
  }
  next();
};

module.exports = { verifyOwnerRole, verifyAdminRole, verifyAdminOrOwnerRole };