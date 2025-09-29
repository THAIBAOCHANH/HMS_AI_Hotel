const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { sql, getPool } = require('./db');
const os = require('os');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const app = express();
app.use(cors());
app.use(bodyParser.json());
// Static serve uploads
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
app.use('/uploads', express.static(uploadDir));
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const name = `avatar_${Date.now()}_${Math.round(Math.random()*1e6)}${ext}`;
    cb(null, name);
  }
});
const upload = multer({ storage });

// Ensure Payments table exists for online payments
async function ensurePaymentsTable() {
  try {
    const pool = await getPool();
    await pool.request().query(`
      IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[Payments]') AND type in (N'U'))
      BEGIN
        CREATE TABLE Payments (
          Id INT IDENTITY(1,1) PRIMARY KEY,
          BookingId INT NOT NULL,
          UserId INT NOT NULL,
          Amount DECIMAL(18,2) NOT NULL,
          Method NVARCHAR(50) NULL,
          Status NVARCHAR(50) NULL,
          OrderId NVARCHAR(100) NULL,
          CreatedAt DATETIME2 NOT NULL DEFAULT SYSDATETIME()
        );
      END;
    `);
  } catch (e) {
    console.warn('ensurePaymentsTable warning:', e && e.message ? e.message : e);
  }
}

ensurePaymentsTable();

// Ensure Support tables for tickets/messages
async function ensureSupportTables() {
  try {
    const pool = await getPool();
    await pool.request().query(`
      IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[SupportTickets]') AND type in (N'U'))
      BEGIN
        CREATE TABLE SupportTickets (
          Id INT IDENTITY(1,1) PRIMARY KEY,
          UserId INT NULL,
          Subject NVARCHAR(200) NULL,
          Status NVARCHAR(20) NOT NULL DEFAULT N'Open',
          Priority NVARCHAR(20) NULL,
          CreatedAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
          UpdatedAt DATETIME2 NOT NULL DEFAULT SYSDATETIME()
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[SupportMessages]') AND type in (N'U'))
      BEGIN
        CREATE TABLE SupportMessages (
          Id INT IDENTITY(1,1) PRIMARY KEY,
          TicketId INT NOT NULL,
          SenderUserId INT NULL,
          SenderRole NVARCHAR(20) NULL,
          Body NVARCHAR(MAX) NOT NULL,
          CreatedAt DATETIME2 NOT NULL DEFAULT SYSDATETIME()
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportMessages_TicketId' AND object_id = OBJECT_ID(N'[dbo].[SupportMessages]'))
        CREATE INDEX IX_SupportMessages_TicketId ON SupportMessages(TicketId);
    `);
  } catch (e) {
    console.warn('ensureSupportTables warning:', e && e.message ? e.message : e);
  }
}

ensureSupportTables();

// Ensure table to store admin replies to reviews
async function ensureReviewReplies() {
  try {
    const pool = await getPool();
    await pool.request().query(`
      IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[ReviewReplies]') AND type in (N'U'))
      BEGIN
        CREATE TABLE ReviewReplies (
          Id INT IDENTITY(1,1) PRIMARY KEY,
          ReviewId INT NOT NULL,
          AdminUserId INT NULL,
          Reply NVARCHAR(MAX) NULL,
          CreatedAt DATETIME2 NOT NULL DEFAULT SYSDATETIME()
        );
        CREATE INDEX IX_ReviewReplies_ReviewId ON ReviewReplies(ReviewId);
      END
    `);
  } catch (e) {
    console.warn('ensureReviewReplies warning:', e && e.message ? e.message : e);
  }
}
ensureReviewReplies();

// ===== Simple role-based auth via header x-user-email =====
function normalizeRoleToKey(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'Customer';
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (ascii === 'admin' || ascii.includes('quan tri')) return 'Admin';
  if (ascii === 'staff' || ascii.includes('nhan vien') || ascii.includes('nhan-vien')) return 'Staff';
  return 'Customer';
}
async function ensureDefaultRoles() {
  try {
    const pool = await getPool();
    await pool.request().query(`
      IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[Roles]') AND type in (N'U'))
      BEGIN
        CREATE TABLE Roles (
          Id INT IDENTITY(1,1) PRIMARY KEY,
          Name NVARCHAR(50) NOT NULL UNIQUE
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM Roles WHERE Name = N'Admin') INSERT INTO Roles(Name) VALUES (N'Admin');
      IF NOT EXISTS (SELECT 1 FROM Roles WHERE Name = N'Staff') INSERT INTO Roles(Name) VALUES (N'Staff');
      IF NOT EXISTS (SELECT 1 FROM Roles WHERE Name = N'Customer') INSERT INTO Roles(Name) VALUES (N'Customer');
    `);
  } catch (e) {
    console.warn('ensureDefaultRoles warning:', e && e.message ? e.message : e);
  }
}

ensureDefaultRoles();

async function getUserRoleByEmail(email) {
  if (!email) return null;
  try {
    const pool = await getPool();
    const rs = await pool
      .request()
      .input('email', sql.NVarChar(100), email)
      .query(`
        SELECT TOP 1 COALESCE(r.Name, N'Customer') AS RoleName
        FROM Users u
        LEFT JOIN Roles r ON r.Id = u.RoleId
        WHERE u.Email = @email
      `);
    if (!rs.recordset.length) return null;
    const dbRole = (rs.recordset[0].RoleName || 'Customer');
    return normalizeRoleToKey(dbRole);
  } catch (e) {
    return null;
  }
}

function authorize(allowedRoles) {
  return async (req, res, next) => {
    try {
      const email = (req.headers['x-user-email'] || '').toString().trim();
      if (!email) return res.status(401).json({ message: 'Thiếu thông tin xác thực' });
      const role = await getUserRoleByEmail(email);
      if (!role) return res.status(403).json({ message: 'Không có quyền truy cập' });
      // Compare on normalized keys
      const allowedKeys = (allowedRoles || []).map(normalizeRoleToKey);
      if (Array.isArray(allowedKeys) && allowedKeys.length && !allowedKeys.includes(normalizeRoleToKey(role))) {
        return res.status(403).json({ message: 'Không có quyền truy cập' });
      }
      // Attach for downstream usage if needed
      req.user = { email, role };
      next();
    } catch (e) {
      res.status(500).json({ message: 'Lỗi xác thực' });
    }
  };
}
// Get Hotel by Id
app.get('/api/hotels/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu mã khách sạn' });
  try {
    const pool = await getPool();
    const rs = await pool.request().input('id', sql.Int, id)
      .query('SELECT TOP 1 Id, Name FROM Hotels WHERE Id = @id');
    if (!rs.recordset.length) return res.status(404).json({ message: 'Không tìm thấy khách sạn' });
    const h = rs.recordset[0];
    res.json({ id: h.Id, name: h.Name });
  } catch (err) {
    console.error('Get hotel error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy thông tin khách sạn' });
  }
});
// LAN origin helper for QR: returns http://<lan-ip>:<clientPort>
app.get('/api/lan-origin', (req, res) => {
  try {
    const nets = os.networkInterfaces();
    let ip = '';
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net && net.family === 'IPv4' && !net.internal) {
          ip = net.address;
          break;
        }
      }
      if (ip) break;
    }
    const clientPort = process.env.CLIENT_PORT ? Number(process.env.CLIENT_PORT) : 3000;
    const serverPort = process.env.PORT ? Number(process.env.PORT) : 5000;
    if (!ip) return res.json({ origin: '', serverOrigin: '', note: 'No LAN IPv4 detected' });
    res.json({
      origin: `http://${ip}:${clientPort}`,
      serverOrigin: `http://${ip}:${serverPort}`,
      ip,
      clientPort,
      serverPort
    });
  } catch (err) {
    console.error('lan-origin error', err);
    res.json({ origin: '', serverOrigin: '', error: 'lan-origin failed' });
  }
});

// Transactions by user email (recent)
app.get('/api/transactions', async (req, res) => {
  const email = (req.query.email || '').trim();
  const q = (req.query.q || '').trim();
  const from = req.query.from ? new Date(req.query.from) : null;
  const to = req.query.to ? new Date(req.query.to) : null;
  const status = (req.query.status || '').trim();
  if (!email) return res.status(400).json({ message: 'Thiếu email' });
  try {
    const pool = await getPool();
    const r = pool.request().input('email', sql.NVarChar(100), email);
    if (from && !isNaN(from)) r.input('from', sql.Date, from);
    if (to && !isNaN(to)) r.input('to', sql.Date, to);
    if (q) r.input('q', sql.NVarChar(200), `%${q}%`);
    const statusMap = { paid: 'Đã thanh toán', pending: 'Chờ thanh toán', canceled: 'Hủy' };
    let statusFilter = '';
    if (status && statusMap[status]) {
      statusFilter = ' AND (b.paymentStatus = @status) ';
      r.input('status', sql.NVarChar(20), statusMap[status]);
    }
    // Build date filter: include any booking overlapping [from, to]
    let dateFilter = '';
    if (from && to) {
      dateFilter = ' AND (b.CheckOutDate >= @from AND b.CheckInDate <= @to) ';
    } else if (from) {
      dateFilter = ' AND (b.CheckOutDate >= @from) ';
    } else if (to) {
      dateFilter = ' AND (b.CheckInDate <= @to) ';
    }

    const rs = await r.query(`
      SELECT TOP 100
        b.Id AS BookingId,
        'HMS' + RIGHT('000000' + CAST(b.Id AS NVARCHAR(6)), 6) AS Code,
        h.Name AS HotelName,
        rt.Name AS RoomType,
        ro.RoomNumber AS RoomName,
        b.CheckInDate, b.CheckOutDate,
        DATEDIFF(day, b.CheckInDate, b.CheckOutDate) AS Nights,
        CONCAT(b.Adults, ' NL', CASE WHEN b.Children IS NULL OR b.Children=0 THEN '' ELSE ' + ' + CAST(b.Children AS NVARCHAR(10)) + ' TE' END) AS Guests,
        rt.BasePrice AS PricePerNight,
        b.TotalAmount,
        CASE WHEN b.PaymentStatus IN (N'Đã thanh toán', N'Da thanh toan') THEN 'paid'
             WHEN b.PaymentStatus IN (N'Hủy', N'Huy') THEN 'canceled'
             ELSE 'pending' END AS PaymentStatus,
        p.CreatedAt AS PaidAt,
        p.Method
      FROM Bookings b
      INNER JOIN Users u ON u.Id = b.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      INNER JOIN Room_Types rt ON rt.Id = b.RoomTypeId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      OUTER APPLY (
        SELECT TOP 1 CreatedAt, Method FROM Payments p WHERE p.BookingId = b.Id ORDER BY CreatedAt DESC
      ) p
      WHERE u.Email = @email
        ${dateFilter}
        ${q ? ' AND (h.Name LIKE @q OR rt.Name LIKE @q OR CAST(b.Id AS NVARCHAR(20)) LIKE @q OR ro.RoomNumber LIKE @q)' : ''}
        ${statusFilter}
      ORDER BY b.CreatedAt DESC`);

    const items = rs.recordset.map(r => ({
      bookingId: r.BookingId,
      code: r.Code,
      hotelName: r.HotelName,
      roomType: r.RoomType,
      roomName: r.RoomName,
      checkIn: r.CheckInDate,
      checkOut: r.CheckOutDate,
      nights: r.Nights,
      guests: r.Guests,
      pricePerNight: r.PricePerNight,
      total: r.TotalAmount,
      paymentStatus: r.PaymentStatus,
      paidAt: r.PaidAt,
      method: r.Method
    }));
    res.json({ items });
  } catch (err) {
    console.error('transactions error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy lịch sử giao dịch' });
  }
});

// List room types (optional helper for client)
app.get('/api/room-types', async (req, res) => {
  try {
    const pool = await getPool();
    const hotelId = req.query.hotelId ? Number(req.query.hotelId) : null;
    const r = pool.request();
    if (hotelId) r.input('hid', sql.Int, hotelId);
    const rs = await r.query(`
        SELECT rt.Id, rt.Name, rt.Description, rt.BasePrice, rt.MaxAdults, rt.MaxChildren, rt.Image,
               rt.HotelId, h.Name AS HotelName
        FROM Room_Types rt
        LEFT JOIN Hotels h ON h.Id = rt.HotelId
        ${hotelId ? 'WHERE rt.HotelId = @hid' : ''}
        ORDER BY rt.Name`);
    res.json(rs.recordset.map(r => ({
      id: r.Id,
      name: r.Name,
      description: r.Description,
      basePrice: r.BasePrice,
      maxAdults: r.MaxAdults,
      maxChildren: r.MaxChildren,
      image: r.Image,
      hotelId: r.HotelId,
      hotelName: r.HotelName || null,
    })));
  } catch (err) {
    console.error('List room types error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách hạng phòng' });
  }
});

// Get rooms by room type name
app.get('/api/room-types/:name/rooms', async (req, res) => {
  const { name } = req.params;
  try {
    const pool = await getPool();

    // Maintenance: mark past bookings as Completed and release rooms no longer occupied
    try {
      await pool.request().query(`
        UPDATE b SET b.Status = 'Completed'
        FROM Bookings b
        WHERE b.Status <> 'Completed' AND b.CheckOutDate <= CAST(GETDATE() AS DATE);
      `);
      const hasUpdRooms = await pool.request()
        .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Rooms')")
        .then(r=>!!r.recordset.length).catch(()=>false);
      const setAvail = `r.Status = 'Available'${hasUpdRooms ? ", r.UpdatedAt = SYSDATETIME()" : ''}`;
      await pool.request().query(`
        UPDATE r SET ${setAvail}
        FROM Rooms r
        WHERE r.Status = 'Occupied'
          AND NOT EXISTS (
            SELECT 1 FROM Bookings b
            WHERE b.RoomId = r.Id
              AND b.CheckInDate <= CAST(GETDATE() AS DATE)
              AND b.CheckOutDate > CAST(GETDATE() AS DATE)
          );
      `);
    } catch (e) {
      console.warn('Room maintenance skipped:', e && e.message ? e.message : e);
    }

    // Find Room Type by exact name (NVARCHAR)
    const rt = await pool.request()
      .input('name', sql.NVarChar(60), name)
      .query(`
        SELECT TOP 1 rt.Id, rt.Name, rt.HotelId, rt.Image, rt.Description, h.Name AS HotelName
        FROM Room_Types rt
        LEFT JOIN Hotels h ON h.Id = rt.HotelId
        WHERE RTRIM(LTRIM(rt.Name)) COLLATE Vietnamese_CI_AI = RTRIM(LTRIM(@name)) COLLATE Vietnamese_CI_AI
      `);

    if (!rt.recordset.length) {
      return res.status(404).json({ message: 'Không tìm thấy hạng phòng', name });
    }

    const roomType = rt.recordset[0];

    // Fetch Rooms that reference this roomTypeId
    const cin = req.query.checkIn ? new Date(req.query.checkIn) : null;
    const cout = req.query.checkOut ? new Date(req.query.checkOut) : null;

  const reqRooms = pool.request().input('roomTypeId', sql.Int, roomType.Id);
    let sqlRooms = `
      SELECT r.Id, r.HotelId, r.RoomTypeId, r.RoomNumber, r.Floor, r.Status, r.Image,
             rt.Name as RoomTypeName, rt.BasePrice, rt.MaxAdults, rt.MaxChildren`;
    if (cin && !isNaN(cin) && cout && !isNaN(cout)) {
      reqRooms.input('cin', sql.Date, cin).input('cout', sql.Date, cout);
      sqlRooms += `,
        CASE WHEN EXISTS (
          SELECT 1 FROM Bookings b
          WHERE b.RoomId = r.Id
            AND b.CheckOutDate > @cin
            AND b.CheckInDate < @cout
            AND NOT (
              (b.Status COLLATE Vietnamese_CI_AI IN (N'Canceled', N'Cancel', N'Huy', N'Hủy', N'Completed', N'Checked-out', N'Checked out'))
              OR (b.PaymentStatus COLLATE Vietnamese_CI_AI IN (N'Huy', N'Hủy', N'Canceled', N'Cancel'))
            )
        ) THEN 1 ELSE 0 END AS IsBooked`;
    } else {
      sqlRooms += `, CAST(0 AS INT) AS IsBooked`;
    }
    sqlRooms += `
      FROM Rooms r
      INNER JOIN Room_Types rt ON rt.Id = r.RoomTypeId
      WHERE r.RoomTypeId = @roomTypeId
      ORDER BY r.RoomNumber`;

    const roomsRs = await reqRooms.query(sqlRooms);

    res.json({
      roomType: {
        id: roomType.Id,
        name: roomType.Name,
        hotelId: roomType.HotelId,
        hotelName: roomType.HotelName || null,
        image: roomType.Image,
        description: roomType.Description,
      },
      rooms: roomsRs.recordset.map(r => ({
        id: r.Id,
        hotelId: r.HotelId,
        roomTypeId: r.RoomTypeId,
        roomNumber: r.RoomNumber,
        floor: r.Floor,
        status: r.Status,
        image: r.Image,
        basePrice: r.BasePrice,
        maxAdults: r.MaxAdults,
        maxChildren: r.MaxChildren,
        isBooked: (typeof r.IsBooked !== 'undefined') ? !!r.IsBooked : false,
      }))
    });
  } catch (err) {
    console.error('Get rooms by type name error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách phòng theo hạng' });
  }
});

// Register
app.post('/api/register', async (req, res) => {
  const { name, email, password } = req.body;
  try {
    const pool = await getPool();

    // Check email exists
    const exists = await pool.request()
      .input('email', sql.NVarChar(100), email)
      .query('SELECT 1 FROM Users WHERE Email = @email');
    if (exists.recordset.length) {
      return res.status(400).json({ message: 'Email đã tồn tại!' });
    }

    // Ensure default role 'Customer' exists and get RoleId
    const roleRs = await pool.request()
      .input('roleName', sql.NVarChar(50), 'Customer')
      .query(`
        IF NOT EXISTS (SELECT 1 FROM Roles WHERE Name = @roleName)
          INSERT INTO Roles (Name) VALUES (@roleName);
        SELECT TOP 1 Id FROM Roles WHERE Name = @roleName;
      `);
    const roleId = roleRs.recordset[0].Id;

    // Insert user
    await pool.request()
      .input('name', sql.NVarChar(50), name || null)
      .input('email', sql.NVarChar(100), email)
      .input('password', sql.NVarChar(255), password)
      .input('roleId', sql.Int, roleId)
      .query(`
        INSERT INTO Users (Email, Password, Name, RoleId)
        VALUES (@email, @password, @name, @roleId);
      `);

    res.json({ message: 'Đăng ký thành công!' });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi đăng ký' });
  }
});

// Login
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const pool = await getPool();
    const rs = await pool.request()
      .input('email', sql.NVarChar(100), email)
      .query(`
        SELECT TOP 1 u.Id, u.Name, u.Email, u.Password, u.[avatar] AS Avatar, COALESCE(r.Name, N'Customer') AS Role
        FROM Users u
        LEFT JOIN Roles r ON r.Id = u.RoleId
        WHERE u.Email = @email
      `);
    if (!rs.recordset.length) {
      return res.status(401).json({ message: 'Email hoặc mật khẩu không đúng!' });
    }
    const user = rs.recordset[0];
    if (user.Password !== password) {
      return res.status(401).json({ message: 'Email hoặc mật khẩu không đúng!' });
    }
    const roleKey = normalizeRoleToKey(user.Role || 'Customer');
    res.json({ message: 'Đăng nhập thành công!', user: { name: user.Name, email: user.Email, avatar: user.Avatar || null, role: roleKey } });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi đăng nhập' });
  }
});

// Get user profile by email
app.get('/api/users/profile', async (req, res) => {
  const email = (req.query.email || '').trim();
  if (!email) return res.status(400).json({ message: 'Thiếu email' });
  try {
    const pool = await getPool();
    const rs = await pool.request()
      .input('email', sql.NVarChar(100), email)
      .query('SELECT TOP 1 [Id], [Email], [Name], [Phone], [Address], [avatar] AS Avatar, [date_of_birth] AS DateOfBirth, [country] AS Country FROM [Users] WHERE [Email] = @email');
    if (!rs.recordset.length) return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    const u = rs.recordset[0];
    res.json({
      user: {
        id: u.Id,
        email: u.Email,
        name: u.Name,
        phone: u.Phone,
        address: u.Address,
        avatar: u.Avatar,
        date_of_birth: u.DateOfBirth,
        country: u.Country,
      }
    });
  } catch (err) {
    console.error('Get profile error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy hồ sơ' });
  }
});

// Update user profile (by email)
app.put('/api/users/profile', upload.single('avatar'), async (req, res) => {
  const { email, originalEmail, name, phone, address, birthDate, country, removeAvatar } = req.body || {};
  const identifyEmail = (originalEmail || email || '').trim();
  if (!identifyEmail) return res.status(400).json({ message: 'Thiếu email' });
  try {
    const pool = await getPool();
  // Build dynamic update
  const hasUpdUsers = await usersHasColumn(pool, 'UpdatedAt');
  const sets = [];
  if (hasUpdUsers) sets.push('[UpdatedAt] = SYSDATETIME()');
    const request = pool.request().input('email', sql.NVarChar(100), identifyEmail);
    if (name !== undefined) { sets.push('[Name] = @name'); request.input('name', sql.NVarChar(50), name || null); }
    if (phone !== undefined) { sets.push('[Phone] = @phone'); request.input('phone', sql.NVarChar(50), phone || null); }
    if (address !== undefined) { sets.push('[Address] = @address'); request.input('address', sql.NVarChar(255), address || null); }
    if (birthDate !== undefined) { sets.push('[date_of_birth] = @dob'); request.input('dob', sql.Date, birthDate ? new Date(birthDate) : null); }
    if (country !== undefined) { sets.push('[country] = @country'); request.input('country', sql.NVarChar(50), country || null); }
    let avatarUrl = null;
    if (req.file) {
      const rel = `/uploads/${req.file.filename}`;
      avatarUrl = rel.replace(/\\/g, '/');
      sets.push('[avatar] = @avatar');
      request.input('avatar', sql.NVarChar(sql.MAX), avatarUrl);
    } else if (removeAvatar) {
      sets.push('[avatar] = NULL');
    }
    const sqlText = `UPDATE [Users] SET ${sets.join(', ')} WHERE [Email] = @email`;
    const result = await request.query(sqlText);
    if (result.rowsAffected[0] === 0) return res.status(404).json({ message: 'Không tìm thấy người dùng' });

    const rs = await pool.request().input('email', sql.NVarChar(100), identifyEmail)
      .query('SELECT TOP 1 [Id], [Email], [Name], [Phone], [Address], [avatar] AS Avatar, [date_of_birth] AS DateOfBirth, [country] AS Country FROM [Users] WHERE [Email] = @email');
    const u = rs.recordset[0];
    res.json({
      message: 'Cập nhật thành công',
      user: {
        id: u.Id,
        email: u.Email,
        name: u.Name,
        phone: u.Phone,
        address: u.Address,
        avatar: u.Avatar,
        date_of_birth: u.DateOfBirth,
        country: u.Country,
      }
    });
  } catch (err) {
    console.error('Update profile error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi cập nhật hồ sơ' });
  }
});

// Reset Password
app.post('/api/reset-password', async (req, res) => {
  const { email, password } = req.body;
  try {
    const pool = await getPool();
    const hasUpdUsers = await usersHasColumn(pool, 'UpdatedAt');
    const result = await pool.request()
      .input('email', sql.NVarChar(100), email)
      .input('password', sql.NVarChar(255), password)
      .query(`UPDATE Users SET Password = @password${hasUpdUsers ? ', UpdatedAt = GETDATE()' : ''} WHERE Email = @email`);
    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ message: 'Email không tồn tại!' });
    }
    res.json({ message: 'Đổi mật khẩu thành công!' });
  } catch (err) {
    console.error('Reset error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi đổi mật khẩu' });
  }
});

// ===== Admin: Users & Roles =====
// Helper to check if Users table has a specific column
async function usersHasColumn(pool, col) {
  try {
    const rs = await pool.request()
      .input('col', sql.NVarChar(128), col)
      .query("SELECT 1 AS ok FROM sys.columns WHERE [name] = @col AND [object_id] = OBJECT_ID('dbo.Users')");
    return !!rs.recordset.length;
  } catch {
    return false;
  }
}

// Generic helper to check if a table has a column
async function tableHasColumn(pool, table, col) {
  try {
    const rs = await pool.request()
      .input('tbl', sql.NVarChar(256), table)
      .input('col', sql.NVarChar(128), col)
      .query("SELECT 1 AS ok FROM sys.columns WHERE [name] = @col AND [object_id] = OBJECT_ID(@tbl)");
    return !!rs.recordset.length;
  } catch {
    return false;
  }
}

// List roles
app.get('/api/admin/roles', authorize(['Admin']), async (_req, res) => {
  try {
    const pool = await getPool();
    const rs = await pool.request().query('SELECT Id, Name FROM Roles ORDER BY Name');
    res.json({ roles: rs.recordset.map(r => ({ id: r.Id, name: r.Name })) });
  } catch (err) {
    console.error('List roles error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách quyền' });
  }
});

// List users with roles
app.get('/api/admin/users', authorize(['Admin']), async (req, res) => {
  const q = (req.query.q || '').trim();
  try {
    const pool = await getPool();
    const hasStatus = await usersHasColumn(pool, 'Status');
    const r = pool.request();
    if (q) r.input('q', sql.NVarChar(200), `%${q}%`);
    const rs = await r.query(`
      SELECT u.Id, u.Name, u.Email, u.Phone, u.Address, u.RoleId, r.Name AS RoleName${hasStatus ? ', u.Status' : ", N'Hoạt động' AS Status"}
      FROM Users u
      LEFT JOIN Roles r ON r.Id = u.RoleId
      ${q ? 'WHERE (u.Name LIKE @q OR u.Email LIKE @q OR u.Phone LIKE @q)' : ''}
      ORDER BY u.Id`);
    res.json({ users: rs.recordset.map(u => ({
      id: u.Id,
      name: u.Name,
      email: u.Email,
      phone: u.Phone,
      address: u.Address,
      roleId: u.RoleId,
      roleName: u.RoleName,
      status: u.Status || 'Hoạt động'
    })) });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách người dùng' });
  }
});

// Create user
app.post('/api/admin/users', authorize(['Admin']), async (req, res) => {
  const { name, email, password, phone, address, roleId, status } = req.body || {};
  if (!email || !password) return res.status(400).json({ message: 'Thiếu email hoặc mật khẩu' });
  try {
    const pool = await getPool();
    const exists = await pool.request().input('email', sql.NVarChar(100), email)
      .query('SELECT 1 FROM Users WHERE Email = @email');
    if (exists.recordset.length) return res.status(400).json({ message: 'Email đã tồn tại' });
    const hasStatus = await usersHasColumn(pool, 'Status');
    const reqQ = pool.request()
      .input('name', sql.NVarChar(50), name || null)
      .input('email', sql.NVarChar(100), email)
      .input('password', sql.NVarChar(255), password)
      .input('phone', sql.NVarChar(50), phone || null)
      .input('address', sql.NVarChar(255), address || null)
      .input('roleId', sql.Int, roleId || null);
    let fields = 'Name, Email, Password, Phone, Address, RoleId';
    let values = '@name, @email, @password, @phone, @address, @roleId';
    if (hasStatus) {
      reqQ.input('status', sql.NVarChar(50), status || 'Hoạt động');
      fields += ', Status'; values += ', @status';
    }
    await reqQ.query(`INSERT INTO Users (${fields}) VALUES (${values})`);
    res.json({ message: 'Tạo người dùng thành công' });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi tạo người dùng' });
  }
});

// Update user
app.put('/api/admin/users/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  const { name, email, phone, address, roleId, status } = req.body || {};
  try {
    const pool = await getPool();
    const hasStatus = await usersHasColumn(pool, 'Status');
    const sets = [];
    const r = pool.request().input('id', sql.Int, id);
    if (name !== undefined) { sets.push('Name = @name'); r.input('name', sql.NVarChar(50), name || null); }
    if (email !== undefined) { sets.push('Email = @email'); r.input('email', sql.NVarChar(100), email || null); }
    if (phone !== undefined) { sets.push('Phone = @phone'); r.input('phone', sql.NVarChar(50), phone || null); }
    if (address !== undefined) { sets.push('Address = @address'); r.input('address', sql.NVarChar(255), address || null); }
    if (roleId !== undefined) { sets.push('RoleId = @roleId'); r.input('roleId', sql.Int, roleId || null); }
    if (hasStatus && status !== undefined) { sets.push('Status = @status'); r.input('status', sql.NVarChar(50), status || null); }
    if (!sets.length) return res.status(400).json({ message: 'Không có trường nào để cập nhật' });
  const hasUpdUsers2 = await usersHasColumn(pool, 'UpdatedAt');
  await r.query(`UPDATE Users SET ${sets.join(', ')}${hasUpdUsers2 ? ', UpdatedAt = GETDATE()' : ''} WHERE Id = @id`);
    res.json({ message: 'Cập nhật thành công' });
  } catch (err) {
    console.error('Update user error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi cập nhật người dùng' });
  }
});

// Delete user
app.delete('/api/admin/users/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    await pool.request().input('id', sql.Int, id).query('DELETE FROM Users WHERE Id = @id');
    res.json({ message: 'Đã xóa người dùng' });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi xóa người dùng' });
  }
});

// Change role
app.put('/api/admin/users/:id/role', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  const roleId = Number(req.body && req.body.roleId);
  if (!id || !roleId) return res.status(400).json({ message: 'Thiếu ID hoặc RoleId' });
  try {
    const pool = await getPool();
    const hasUpdUsers3 = await usersHasColumn(pool, 'UpdatedAt');
    await pool.request().input('id', sql.Int, id).input('roleId', sql.Int, roleId)
      .query(`UPDATE Users SET RoleId = @roleId${hasUpdUsers3 ? ', UpdatedAt = GETDATE()' : ''} WHERE Id = @id`);
    res.json({ message: 'Đã cập nhật phân quyền' });
  } catch (err) {
    console.error('Change role error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi đổi quyền' });
  }
});

// Lock/Unlock user
app.put('/api/admin/users/:id/lock', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  const lock = !!(req.body && req.body.lock);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    const hasStatus = await usersHasColumn(pool, 'Status');
    if (!hasStatus) return res.status(400).json({ message: 'Bảng Users không có cột Status' });
    const hasUpdUsers4 = await usersHasColumn(pool, 'UpdatedAt');
    await pool.request().input('id', sql.Int, id)
      .input('status', sql.NVarChar(50), lock ? 'Khóa' : 'Hoạt động')
      .query(`UPDATE Users SET Status = @status${hasUpdUsers4 ? ', UpdatedAt = GETDATE()' : ''} WHERE Id = @id`);
    res.json({ message: lock ? 'Đã khóa tài khoản' : 'Đã mở khóa tài khoản' });
  } catch (err) {
    console.error('Lock user error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi cập nhật trạng thái' });
  }
});

// Complete payment: create bookings + payments, mark rooms occupied
app.post('/api/payments/complete', async (req, res) => {
  const {
    token,
    email,
    checkIn,
    checkOut,
    rooms,
    method,
  } = req.body || {};
  if (!email || !Array.isArray(rooms) || rooms.length === 0 || !checkIn || !checkOut) {
    return res.status(400).json({ message: 'Thiếu thông tin giao dịch' });
  }
  try {
    const pool = await getPool();
    // Find user
    const u = await pool.request().input('email', sql.NVarChar(100), email)
      .query('SELECT TOP 1 Id FROM Users WHERE Email = @email');
    if (!u.recordset.length) return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    const userId = u.recordset[0].Id;


    // Convert dates
    const inD = new Date(checkIn);
    const outD = new Date(checkOut);
    const nights = Math.max(1, Math.ceil((outD - inD) / (1000*60*60*24)));

    const created = [];
    for (const r of rooms) {
      const roomId = Number(r.id);
      if (!roomId) continue;
      // Get room + price + roomTypeId + hotelId
      const rr = await pool.request().input('rid', sql.Int, roomId).query(`
        SELECT TOP 1 r.Id, r.HotelId, r.RoomTypeId, rt.BasePrice
        FROM Rooms r
        INNER JOIN Room_Types rt ON rt.Id = r.RoomTypeId
        WHERE r.Id = @rid`);
      if (!rr.recordset.length) continue;
      const row = rr.recordset[0];
      const amount = Number(r.price || row.BasePrice || 0) * nights;

      // Skip if a paid booking for this room and date range already exists
      const existB = await pool.request()
        .input('uid', sql.Int, userId)
        .input('rid', sql.Int, row.Id)
        .input('cin', sql.Date, inD)
        .input('cout', sql.Date, outD)
        .query(`
          SELECT TOP 1 b.Id FROM Bookings b
          WHERE b.UserId=@uid AND b.RoomId=@rid AND b.CheckInDate=@cin AND b.CheckOutDate=@cout
            AND (b.PaymentStatus=N'Đã thanh toán' OR b.PaymentStatus=N'Da thanh toan')`);
      if (existB.recordset.length) { created.push(existB.recordset[0].Id); continue; }

      // Insert booking
      const b = await pool.request()
        .input('userId', sql.Int, userId)
        .input('hotelId', sql.Int, row.HotelId)
        .input('roomTypeId', sql.Int, row.RoomTypeId)
        .input('roomId', sql.Int, row.Id)
        .input('checkIn', sql.Date, inD)
        .input('checkOut', sql.Date, outD)
        .input('adults', sql.Int, r.adults || 1)
        .input('children', sql.Int, r.children || 0)
        .input('status', sql.NVarChar(20), 'Booked')
        .input('totalAmount', sql.Decimal(10,2), amount)
  .input('paymentStatus', sql.NVarChar(20), 'Đã thanh toán')
        .query(`
          INSERT INTO Bookings (UserId, HotelId, RoomTypeId, RoomId, CheckInDate, CheckOutDate, Adults, Children, Status, TotalAmount, PaymentStatus)
          OUTPUT INSERTED.Id AS Id
          VALUES (@userId, @hotelId, @roomTypeId, @roomId, @checkIn, @checkOut, @adults, @children, @status, @totalAmount, @paymentStatus)`);
      const bookingId = b.recordset[0].Id;

      // Mark room occupied
      try {
        const hasUpdRooms = await pool.request()
          .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Rooms')")
          .then(r=>!!r.recordset.length).catch(()=>false);
        const setRoom = `Status = 'Occupied'${hasUpdRooms ? ", UpdatedAt = SYSDATETIME()" : ''}`;
        await pool.request().input('rid', sql.Int, row.Id).query(`UPDATE Rooms SET ${setRoom} WHERE Id = @rid`);
      } catch {}

      // Add payment row
      await pool.request()
        .input('bookingId', sql.Int, bookingId)
        .input('userId', sql.Int, userId)
        .input('amount', sql.Decimal(10,2), amount)
        .input('method', sql.NVarChar(30), method || 'Unknown')
  .input('status', sql.NVarChar(20), 'Đã thanh toán')
        .input('orderId', sql.NVarChar(50), token || null)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM Payments WHERE OrderId = @orderId AND BookingId=@bookingId)
          INSERT INTO Payments (BookingId, UserId, Amount, Method, Status, OrderId)
          VALUES (@bookingId, @userId, @amount, @method, @status, @orderId)`);

      created.push(bookingId);
    }
    res.json({ ok: true, bookings: created });
  } catch (err) {
    console.error('complete payment error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lưu giao dịch' });
  }
    // Generic helper to check if a table exists
    async function tableExists(pool, table) {
      try {
        const rs = await pool.request()
          .input('tbl', sql.NVarChar(256), table)
          .query("SELECT 1 AS ok FROM sys.objects WHERE object_id = OBJECT_ID(@tbl) AND type in (N'U')");
        return !!rs.recordset.length;
      } catch {
        return false;
      }
    }

    // Diagnostics: check tables and columns existence
    app.get('/api/diagnostics/schema', authorize(['Admin','Staff']), async (_req, res) => {
      try {
        const pool = await getPool();
        const versionRs = await pool.request().query('SELECT @@VERSION AS Ver');
        const Ver = versionRs.recordset?.[0]?.Ver || '';
        const tables = {
          Users: await tableExists(pool, 'dbo.Users'),
          Roles: await tableExists(pool, 'dbo.Roles'),
          Hotels: await tableExists(pool, 'dbo.Hotels'),
          Rooms: await tableExists(pool, 'dbo.Rooms'),
          Room_Types: await tableExists(pool, 'dbo.Room_Types'),
          Bookings: await tableExists(pool, 'dbo.Bookings'),
          Payments: await tableExists(pool, 'dbo.Payments'),
          Services: await tableExists(pool, 'dbo.Services'),
          SupportTickets: await tableExists(pool, 'dbo.SupportTickets'),
          SupportMessages: await tableExists(pool, 'dbo.SupportMessages'),
        };
        const columns = {
          Users: {
            UpdatedAt: await tableHasColumn(pool, 'dbo.Users', 'UpdatedAt'),
            avatar: await tableHasColumn(pool, 'dbo.Users', 'avatar'),
            date_of_birth: await tableHasColumn(pool, 'dbo.Users', 'date_of_birth'),
            country: await tableHasColumn(pool, 'dbo.Users', 'country'),
            Phone: await tableHasColumn(pool, 'dbo.Users', 'Phone'),
            Address: await tableHasColumn(pool, 'dbo.Users', 'Address'),
            RoleId: await tableHasColumn(pool, 'dbo.Users', 'RoleId'),
          },
          Rooms: {
            UpdatedAt: await tableHasColumn(pool, 'dbo.Rooms', 'UpdatedAt'),
            Status: await tableHasColumn(pool, 'dbo.Rooms', 'Status'),
            Price: await tableHasColumn(pool, 'dbo.Rooms', 'Price'),
          },
          Bookings: {
            Status: await tableHasColumn(pool, 'dbo.Bookings', 'Status'),
            PaymentStatus: await tableHasColumn(pool, 'dbo.Bookings', 'PaymentStatus'),
            TotalAmount: await tableHasColumn(pool, 'dbo.Bookings', 'TotalAmount'),
            ActualCheckIn: await tableHasColumn(pool, 'dbo.Bookings', 'ActualCheckIn'),
            ActualCheckOut: await tableHasColumn(pool, 'dbo.Bookings', 'ActualCheckOut'),
            FinalAmount: await tableHasColumn(pool, 'dbo.Bookings', 'FinalAmount'),
            UpdatedAt: await tableHasColumn(pool, 'dbo.Bookings', 'UpdatedAt'),
            RoomId: await tableHasColumn(pool, 'dbo.Bookings', 'RoomId'),
            HotelId: await tableHasColumn(pool, 'dbo.Bookings', 'HotelId'),
            RoomTypeId: await tableHasColumn(pool, 'dbo.Bookings', 'RoomTypeId'),
          },
          Payments: {
            Amount: await tableHasColumn(pool, 'dbo.Payments', 'Amount'),
            Status: await tableHasColumn(pool, 'dbo.Payments', 'Status'),
            OrderId: await tableHasColumn(pool, 'dbo.Payments', 'OrderId'),
            CreatedAt: await tableHasColumn(pool, 'dbo.Payments', 'CreatedAt'),
          },
          Services: {
            UpdatedAt: await tableHasColumn(pool, 'dbo.Services', 'UpdatedAt'),
          },
        };
        res.json({ sqlVersion: Ver, tables, columns });
      } catch (err) {
        console.error('schema diagnostics error:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi kiểm tra schema' });
      }
    });
});

// Removed: staff cash booking endpoint

// Removed: admin notifications APIs

// Removed: admin confirm-cash endpoint

// ===== Staff Support: tickets and messages =====
// List tickets
app.get('/api/staff/support/tickets', authorize(['Staff']), async (req, res) => {
  const status = (req.query.status || '').trim();
  const q = (req.query.q || '').trim();
  try {
    const pool = await getPool();
    const r = pool.request();
    let where = '1=1';
    if (status) { where += ' AND (t.Status = @st)'; r.input('st', sql.NVarChar(20), status); }
    if (q) { where += ' AND (u.Name LIKE @q OR u.Email LIKE @q OR t.Subject LIKE @q)'; r.input('q', sql.NVarChar(200), `%${q}%`); }
    const rs = await r.query(`
      SELECT TOP 200 t.Id, t.Subject, t.Status, t.Priority, t.CreatedAt, t.UpdatedAt,
             u.Name AS CustomerName, u.Email AS CustomerEmail
      FROM SupportTickets t
      LEFT JOIN Users u ON u.Id = t.UserId
      WHERE ${where}
      ORDER BY t.UpdatedAt DESC, t.Id DESC`);
    res.json({ items: rs.recordset.map(x => ({
      id: x.Id,
      subject: x.Subject || `Ticket #${x.Id}`,
      status: x.Status || 'Open',
      priority: x.Priority || null,
      createdAt: x.CreatedAt,
      updatedAt: x.UpdatedAt,
      customerName: x.CustomerName || null,
      customerEmail: x.CustomerEmail || null,
    }))});
  } catch (err) {
    console.error('support list error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy yêu cầu hỗ trợ' });
  }
});

// Ticket details + messages
app.get('/api/staff/support/tickets/:id', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    const head = await pool.request().input('id', sql.Int, id).query(`
      SELECT TOP 1 t.Id, t.Subject, t.Status, t.Priority, t.CreatedAt, t.UpdatedAt,
             u.Id AS CustomerId, u.Name AS CustomerName, u.Email AS CustomerEmail
      FROM SupportTickets t
      LEFT JOIN Users u ON u.Id = t.UserId
      WHERE t.Id = @id`);
    if (!head.recordset.length) return res.status(404).json({ message: 'Không tìm thấy ticket' });
    const tk = head.recordset[0];
    const msgs = await pool.request().input('id', sql.Int, id).query(`
      SELECT m.Id, m.SenderUserId, m.SenderRole, m.Body, m.CreatedAt,
             u.Name AS SenderName, u.Email AS SenderEmail
      FROM SupportMessages m
      LEFT JOIN Users u ON u.Id = m.SenderUserId
      WHERE m.TicketId = @id
      ORDER BY m.CreatedAt ASC, m.Id ASC`);
    res.json({
      ticket: {
        id: tk.Id,
        subject: tk.Subject || `Ticket #${tk.Id}`,
        status: tk.Status || 'Open',
        priority: tk.Priority || null,
        createdAt: tk.CreatedAt,
        updatedAt: tk.UpdatedAt,
        customer: { id: tk.CustomerId || null, name: tk.CustomerName || null, email: tk.CustomerEmail || null }
      },
      messages: msgs.recordset.map(m => ({
        id: m.Id,
        role: m.SenderRole || (m.SenderEmail ? 'Customer' : 'Staff'),
        senderName: m.SenderName || null,
        senderEmail: m.SenderEmail || null,
        body: m.Body,
        createdAt: m.CreatedAt,
      }))
    });
  } catch (err) {
    console.error('support detail error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy chi tiết hỗ trợ' });
  }
});

// Reply to a ticket as staff
app.post('/api/staff/support/tickets/:id/reply', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  const body = (req.body && req.body.body) ? String(req.body.body).trim() : '';
  if (!id || !body) return res.status(400).json({ message: 'Thiếu nội dung' });
  try {
    const pool = await getPool();
    const email = (req.user && req.user.email) ? String(req.user.email).trim() : '';
    const u = await pool.request().input('email', sql.NVarChar(100), email)
      .query('SELECT TOP 1 Id FROM Users WHERE Email = @email');
    const staffId = u.recordset.length ? u.recordset[0].Id : null;
    await pool.request()
      .input('tid', sql.Int, id)
      .input('uid', sql.Int, staffId)
      .input('role', sql.NVarChar(20), 'Staff')
      .input('body', sql.NVarChar(sql.MAX), body)
      .query('INSERT INTO SupportMessages (TicketId, SenderUserId, SenderRole, Body) VALUES (@tid, @uid, @role, @body)');
    await pool.request().input('id', sql.Int, id).query('UPDATE SupportTickets SET UpdatedAt = SYSDATETIME() WHERE Id = @id');
    res.json({ ok: true });
  } catch (err) {
    console.error('support reply error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi gửi trả lời' });
  }
});

// Resolve/close a ticket
app.post('/api/staff/support/tickets/:id/resolve', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    await pool.request().input('id', sql.Int, id).query("UPDATE SupportTickets SET Status = N'Closed', UpdatedAt = SYSDATETIME() WHERE Id = @id");
    res.json({ ok: true });
  } catch (err) {
    console.error('support resolve error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi đóng ticket' });
  }
});

// Create or update a review for a booking
app.post('/api/reviews', async (req, res) => {
  const { email, bookingId, rating, comment } = req.body || {};
  if (!email || !bookingId || !rating) {
    return res.status(400).json({ message: 'Thiếu thông tin đánh giá' });
  }
  try {
    const pool = await getPool();
    const u = await pool.request().input('email', sql.NVarChar(100), email)
      .query('SELECT TOP 1 Id FROM Users WHERE Email = @email');
    if (!u.recordset.length) return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    const userId = u.recordset[0].Id;

    // Ensure the booking belongs to this user
    const b = await pool.request().input('bid', sql.Int, Number(bookingId)).input('uid', sql.Int, userId)
      .query('SELECT TOP 1 Id FROM Bookings WHERE Id = @bid AND UserId = @uid');
    if (!b.recordset.length) return res.status(404).json({ message: 'Không tìm thấy đặt phòng phù hợp' });

    // Store rating as half-star integer (1..10)
    let rHalf = Math.round(Number(rating) * 2);
    if (!isFinite(rHalf)) rHalf = 1;
    rHalf = Math.max(1, Math.min(10, rHalf));

    // Upsert: if a review exists for this booking+user, update; else insert
    const exist = await pool.request().input('bid', sql.Int, Number(bookingId)).input('uid', sql.Int, userId)
      .query('SELECT TOP 1 Id FROM Reviews WHERE BookingId = @bid AND UserId = @uid');

    if (exist.recordset.length) {
      const rid = exist.recordset[0].Id;
      await pool.request()
        .input('rid', sql.Int, rid)
        .input('rating', sql.Int, rHalf)
        .input('comment', sql.NVarChar(sql.MAX), comment || null)
        .query('UPDATE Reviews SET Rating = @rating, Comment = @comment WHERE Id = @rid');
      return res.json({ ok: true, updated: true });
    }

    await pool.request()
      .input('bid', sql.Int, Number(bookingId))
      .input('uid', sql.Int, userId)
      .input('rating', sql.Int, rHalf)
      .input('comment', sql.NVarChar(sql.MAX), comment || null)
      .query('INSERT INTO Reviews (BookingId, UserId, Rating, Comment) VALUES (@bid, @uid, @rating, @comment)');
    res.json({ ok: true, created: true });
  } catch (err) {
    console.error('create review error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lưu đánh giá' });
  }
});

// Get existing review for a booking by user
app.get('/api/reviews', async (req, res) => {
  const email = (req.query.email || '').trim();
  const bookingId = req.query.bookingId ? Number(req.query.bookingId) : null;
  if (!email) return res.status(400).json({ message: 'Thiếu tham số' });
  try {
    const pool = await getPool();
    const u = await pool.request().input('email', sql.NVarChar(100), email)
      .query('SELECT TOP 1 Id FROM Users WHERE Email = @email');
    if (!u.recordset.length) return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    const userId = u.recordset[0].Id;

    if (bookingId) {
      const rs = await pool.request().input('bid', sql.Int, bookingId).input('uid', sql.Int, userId)
        .query('SELECT TOP 1 Id, Rating, Comment, CreatedAt FROM Reviews WHERE BookingId = @bid AND UserId = @uid ORDER BY Id DESC');
      if (!rs.recordset.length) return res.json({ review: null });
      const r = rs.recordset[0];
      return res.json({ review: { id: r.Id, rating: (Number(r.Rating)||0) / 2, comment: r.Comment || '', createdAt: r.CreatedAt } });
    } else {
      // List all reviews for this user, joined with booking/hotel/room
      const rs = await pool.request().input('uid', sql.Int, userId)
        .query(`
          SELECT r.Id, r.Rating, r.Comment, r.CreatedAt,
                 b.Id AS BookingId, b.CheckInDate, b.CheckOutDate,
                 h.Name AS HotelName, ro.RoomNumber AS RoomName
          FROM Reviews r
          INNER JOIN Bookings b ON b.Id = r.BookingId
          INNER JOIN Hotels h ON h.Id = b.HotelId
          LEFT JOIN Rooms ro ON ro.Id = b.RoomId
          WHERE r.UserId = @uid
          ORDER BY r.CreatedAt DESC
        `);
      const reviews = rs.recordset.map(r => ({
        id: r.Id,
        rating: (Number(r.Rating)||0)/2,
        comment: r.Comment || '',
        createdAt: r.CreatedAt,
        bookingId: r.BookingId,
        checkIn: r.CheckInDate,
        checkOut: r.CheckOutDate,
        hotelName: r.HotelName,
        roomName: r.RoomName
      }));
      return res.json({ reviews });
    }
  } catch (err) {
    console.error('get review error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy đánh giá' });
  }
});

// Public: list reviews by room or room type (no login required)
app.get('/api/public-reviews', async (req, res) => {
  const roomId = req.query.roomId ? Number(req.query.roomId) : null;
  const roomTypeName = (req.query.roomType || '').trim();
  if (!roomId && !roomTypeName) return res.status(400).json({ message: 'Thiếu tham số phòng' });
  try {
    const pool = await getPool();
    let where = '';
    const r = pool.request();
    if (roomId) {
      where = 'b.RoomId = @rid';
      r.input('rid', sql.Int, roomId);
    } else {
      // Find room type by name (case/diacritic insensitive)
      const rt = await pool.request().input('name', sql.NVarChar(60), roomTypeName).query(`
        SELECT TOP 1 Id FROM Room_Types WHERE RTRIM(LTRIM(Name)) COLLATE Vietnamese_CI_AI = RTRIM(LTRIM(@name)) COLLATE Vietnamese_CI_AI
      `);
      if (!rt.recordset.length) return res.json({ reviews: [], avgRating: 0 });
      where = 'b.RoomTypeId = @rtid';
      r.input('rtid', sql.Int, rt.recordset[0].Id);
    }

    const sqlText = `
      SELECT r.Id, r.Rating, r.Comment, r.CreatedAt,
             b.Id AS BookingId,
             h.Name AS HotelName,
             ro.RoomNumber AS RoomName,
             rt.Name AS RoomType,
             COALESCE(
               NULLIF(u.Name, ''),
               CASE WHEN CHARINDEX('@', u.Email) > 1 THEN LEFT(u.Email, CHARINDEX('@', u.Email) - 1) ELSE u.Email END
             ) AS UserDisplay
      FROM Reviews r
      INNER JOIN Bookings b ON b.Id = r.BookingId
      INNER JOIN Users u ON u.Id = r.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      LEFT JOIN Room_Types rt ON rt.Id = b.RoomTypeId
      WHERE ${where}
      ORDER BY r.CreatedAt DESC`;
    const rs = await r.query(sqlText);
    const reviews = rs.recordset.map(x => ({
      id: x.Id,
      rating: (Number(x.Rating) || 0) / 2,
      comment: x.Comment || '',
      createdAt: x.CreatedAt,
      bookingId: x.BookingId,
      hotelName: x.HotelName,
      roomName: x.RoomName,
      roomType: x.RoomType,
      user: x.UserDisplay || 'Khách'
    }));
    const avgRating = reviews.length ? (reviews.reduce((s, v) => s + (v.rating || 0), 0) / reviews.length) : 0;
    res.json({ reviews, avgRating });
  } catch (err) {
    console.error('public reviews error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy đánh giá phòng' });
  }
});

// ===== Admin: Reviews (Feedback) Management =====
// List all reviews with reply status; q=search text; status=replied|unreplied|all
app.get('/api/admin/reviews', authorize(['Admin']), async (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || 'all').toLowerCase();
  try {
    const pool = await getPool();
    const r = pool.request();
    let whereQ = '';
    if (q) {
      r.input('q', sql.NVarChar(300), `%${q}%`);
      whereQ = ` AND (
        u.Name LIKE @q OR u.Email LIKE @q OR
        h.Name LIKE @q OR ro.RoomNumber LIKE @q OR
        r.Comment LIKE @q
      )`;
    }
    let statusHaving = '';
    if (status === 'replied') statusHaving = ' AND rep.RepliedAt IS NOT NULL';
    if (status === 'unreplied') statusHaving = ' AND rep.RepliedAt IS NULL';

    const sqlText = `
      SELECT TOP 500 r.Id AS ReviewId, r.Rating, r.Comment, r.CreatedAt,
             u.Name AS CustomerName, u.Email AS CustomerEmail,
             b.Id AS BookingId, h.Name AS HotelName, ro.RoomNumber AS RoomName,
             rep.RepliedAt
      FROM Reviews r
      INNER JOIN Bookings b ON b.Id = r.BookingId
      INNER JOIN Users u ON u.Id = r.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      OUTER APPLY (
        SELECT TOP 1 rr.CreatedAt AS RepliedAt
        FROM ReviewReplies rr
        WHERE rr.ReviewId = r.Id
        ORDER BY rr.Id DESC
      ) rep
      WHERE 1=1 ${whereQ} ${statusHaving}
      ORDER BY r.CreatedAt DESC`;
    const rs = await r.query(sqlText);
    const rows = rs.recordset.map(x => ({
      reviewId: x.ReviewId,
      code: 'PH' + String(x.ReviewId).padStart(3, '0'),
      customerName: x.CustomerName || x.CustomerEmail,
      customerEmail: x.CustomerEmail,
      content: x.Comment || '',
      rating: (Number(x.Rating)||0)/2,
      reviewDate: x.CreatedAt,
      replyDate: x.RepliedAt || null,
      status: x.RepliedAt ? 'replied' : 'unreplied',
      bookingId: x.BookingId,
      hotelName: x.HotelName,
      roomName: x.RoomName,
    }));
    res.json({ items: rows });
  } catch (err) {
    console.error('admin reviews list error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi tải phản hồi' });
  }
});

// Get detail of a specific review, include reply history
app.get('/api/admin/reviews/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    const rs = await pool.request().input('id', sql.Int, id).query(`
      SELECT TOP 1 r.Id AS ReviewId, r.Rating, r.Comment, r.CreatedAt,
             u.Name AS CustomerName, u.Email AS CustomerEmail,
             b.Id AS BookingId, b.CheckInDate, b.CheckOutDate,
             h.Name AS HotelName, ro.RoomNumber AS RoomName
      FROM Reviews r
      INNER JOIN Bookings b ON b.Id = r.BookingId
      INNER JOIN Users u ON u.Id = r.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      WHERE r.Id = @id
    `);
    if (!rs.recordset.length) return res.status(404).json({ message: 'Không tìm thấy đánh giá' });
    const row = rs.recordset[0];
    const replies = await pool.request().input('rid', sql.Int, id).query(`
      SELECT rr.Id, rr.Reply, rr.CreatedAt,
             au.Name AS AdminName, au.Email AS AdminEmail
      FROM ReviewReplies rr
      LEFT JOIN Users au ON au.Id = rr.AdminUserId
      WHERE rr.ReviewId = @rid
      ORDER BY rr.Id DESC
    `);
    res.json({
      review: {
        id: row.ReviewId,
        rating: (Number(row.Rating)||0)/2,
        comment: row.Comment || '',
        createdAt: row.CreatedAt,
        customerName: row.CustomerName || row.CustomerEmail,
        customerEmail: row.CustomerEmail,
        bookingId: row.BookingId,
        checkIn: row.CheckInDate,
        checkOut: row.CheckOutDate,
        hotelName: row.HotelName,
        roomName: row.RoomName,
      },
      replies: replies.recordset.map(r => ({ id: r.Id, body: r.Reply || '', createdAt: r.CreatedAt, adminName: r.AdminName || r.AdminEmail }))
    });
  } catch (err) {
    console.error('admin reviews detail error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy chi tiết phản hồi' });
  }
});

// Post an admin reply to a review
app.post('/api/admin/reviews/:id/reply', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  const { body } = req.body || {};
  if (!id || !body) return res.status(400).json({ message: 'Thiếu nội dung phản hồi' });
  try {
    const email = String(req.headers['x-user-email'] || '').trim();
    const pool = await getPool();
    let adminUserId = null;
    if (email) {
      const u = await pool.request().input('email', sql.NVarChar(100), email).query('SELECT TOP 1 Id FROM Users WHERE Email = @email');
      adminUserId = u.recordset.length ? u.recordset[0].Id : null;
    }
    await pool.request()
      .input('rid', sql.Int, id)
      .input('auid', sql.Int, adminUserId)
      .input('reply', sql.NVarChar(sql.MAX), body)
      .query('INSERT INTO ReviewReplies (ReviewId, AdminUserId, Reply) VALUES (@rid, @auid, @reply)');
    res.json({ ok: true });
  } catch (err) {
    console.error('admin reviews reply error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi gửi phản hồi' });
  }
});

// ===== Admin: Bookings Management =====
// Map database payment/status combos into UI keys
function mapBookingStatus(row) {
  const ps = String(row.PaymentStatus || '').toLowerCase();
  const bs = String(row.Status || '').toLowerCase();
  // prioritize explicit pending keywords
  if (ps.includes('chờ') || ps.includes('cho') || ps.includes('pending')) return 'pending';
  if (ps.includes('đã') || ps.includes('da') || ps.includes('paid')) return 'success';
  if (bs.includes('xác nhận') || bs.includes('xac nhan') || bs === 'booked' || bs === 'confirmed') return 'confirmed';
  if (ps.includes('hủy') || ps.includes('huy') || bs.includes('cancel')) return 'canceled';
  return 'pending';
}

// GET /api/admin/bookings?q=...&status=(success|confirmed|pending|canceled)
app.get('/api/admin/bookings', authorize(['Admin']), async (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim().toLowerCase();
  try {
    const pool = await getPool();
  const r = pool.request();
  const hasUserPhone = await tableHasColumn(pool, 'dbo.Users', 'Phone');
  const hasRoomNumber = await tableHasColumn(pool, 'dbo.Rooms', 'RoomNumber');
    let whereQ = '';
    if (q) {
      r.input('q', sql.NVarChar(200), `%${q}%`);
      whereQ = ` AND (
        u.Name LIKE @q OR u.Email LIKE @q OR u.Phone LIKE @q OR
        h.Name LIKE @q OR rt.Name LIKE @q OR ro.RoomNumber LIKE @q OR
        CAST(b.Id AS NVARCHAR(20)) LIKE @q OR
        ('BK' + RIGHT('000000' + CAST(b.Id AS NVARCHAR(6)), 6)) LIKE @q
      )`;
    }

    const rs = await r.query(`
      SELECT TOP 500
        b.Id AS BookingId,
        b.Status,
        b.PaymentStatus,
        'BK' + RIGHT('000000' + CAST(b.Id AS NVARCHAR(6)), 6) AS Code,
        u.Name AS CustomerName, u.Email AS CustomerEmail, ${hasUserPhone ? 'u.Phone' : "NULL"} AS CustomerPhone,
        h.Name AS HotelName,
        ${hasRoomNumber ? 'ro.RoomNumber' : "NULL"} AS RoomName,
        rt.Name AS RoomType,
        b.CheckInDate, b.CheckOutDate,
        DATEDIFF(day, b.CheckInDate, b.CheckOutDate) AS Nights,
        CONCAT(b.Adults, ' NL', CASE WHEN b.Children IS NULL OR b.Children=0 THEN '' ELSE ' + ' + CAST(b.Children AS NVARCHAR(10)) + ' TE' END) AS Guests,
        b.TotalAmount,
        p.Method
      FROM Bookings b
      INNER JOIN Users u ON u.Id = b.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      INNER JOIN Room_Types rt ON rt.Id = b.RoomTypeId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      OUTER APPLY (
        SELECT TOP 1 Method FROM Payments p WHERE p.BookingId = b.Id ORDER BY CreatedAt DESC
      ) p
      WHERE 1=1 ${whereQ}
        AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')
      ORDER BY b.CreatedAt DESC`);

    let items = rs.recordset.map(rw => ({
      bookingId: rw.BookingId,
      code: rw.Code,
      customerName: rw.CustomerName,
      customerEmail: rw.CustomerEmail,
      customerPhone: rw.CustomerPhone,
      hotelName: rw.HotelName,
      roomName: rw.RoomName,
      roomType: rw.RoomType,
      checkIn: rw.CheckInDate,
      checkOut: rw.CheckOutDate,
      nights: rw.Nights,
      guests: rw.Guests,
      total: rw.TotalAmount,
      method: rw.Method || null,
      statusKey: mapBookingStatus(rw)
    }));

    if (status) {
      items = items.filter(x => x.statusKey === status);
    }

    res.json({ items });
  } catch (err) {
    console.error('admin bookings list error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách đặt phòng' });
  }
});

// ===== Admin: Check-in / Check-out =====
// GET /api/admin/checkinout?date=YYYY-MM-DD&q=
app.get('/api/admin/checkinout', authorize(['Staff']), async (req, res) => {
  const dateStr = (req.query.date || '').trim();
  const q = (req.query.q || '').trim();
  let date = null;
  if (dateStr) {
    const d = new Date(dateStr);
    if (!isNaN(d)) date = d;
  }
  try {
    const pool = await getPool();
  const r = pool.request();
  const hasUserPhone = await tableHasColumn(pool, 'dbo.Users', 'Phone');
  const hasRoomNumber = await tableHasColumn(pool, 'dbo.Rooms', 'RoomNumber');
    let where = '1=1';
    if (date) {
      r.input('d', sql.Date, date);
      where += ' AND (CAST(b.CheckInDate AS DATE) <= @d AND CAST(b.CheckOutDate AS DATE) >= @d)';
    }
    if (q) {
      r.input('q', sql.NVarChar(200), `%${q}%`);
      where += ` AND (
        (u.Name COLLATE Vietnamese_CI_AI LIKE @q) OR
        ${hasUserPhone ? '(u.Phone LIKE @q) OR' : ''} (u.Email LIKE @q) OR
        (CAST(b.Id AS NVARCHAR(20)) LIKE @q) OR
        (RIGHT('000000' + CAST(b.Id AS NVARCHAR(6)), 6) LIKE @q) OR
        (('BK' + RIGHT('000000' + CAST(b.Id AS NVARCHAR(6)), 6)) LIKE @q) OR
        ${hasRoomNumber ? '(ro.RoomNumber LIKE @q) OR' : ''} (rt.Name COLLATE Vietnamese_CI_AI LIKE @q)
      )`;
    }
    const rs = await r.query(`
      SELECT b.Id AS BookingId,
             'BK' + RIGHT('000000' + CAST(b.Id AS NVARCHAR(6)), 6) AS Code,
             u.Name AS CustomerName,
             ${hasUserPhone ? 'u.Phone' : "NULL"} AS Phone,
             ${hasRoomNumber ? 'ro.RoomNumber' : "NULL"} AS RoomNumber,
             rt.Name AS RoomType,
             b.CheckInDate, b.CheckOutDate,
             b.Status,
             b.PaymentStatus
      FROM Bookings b
      INNER JOIN Users u ON u.Id = b.UserId
      INNER JOIN Room_Types rt ON rt.Id = b.RoomTypeId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      WHERE ${where}
        AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')
      ORDER BY b.CheckInDate ASC, b.Id ASC`);
    const itemsRaw = rs.recordset;
    const today = date ? new Date(date) : new Date();
    const isSameDate = (a, b) => a.toISOString().slice(0,10) === b.toISOString().slice(0,10);
    let stToday = { checkin: 0, checkout: 0, stay: 0 };
    const items = itemsRaw.map(rw => {
      const st = String(rw.Status || '').toLowerCase();
      const cin = rw.CheckInDate ? new Date(rw.CheckInDate) : null;
      const cout = rw.CheckOutDate ? new Date(rw.CheckOutDate) : null;
      // Count stats if date provided (or today by default)
      if (cin && isSameDate(new Date(cin), today)) stToday.checkin += 1;
      if (cout && isSameDate(new Date(cout), today)) stToday.checkout += 1;
      if (cin && cout && (today >= new Date(cin)) && (today < new Date(cout))) stToday.stay += 1;
      // Determine ui state
      // Robust mapping: handle hyphen/space/diacritics and Vietnamese keywords
      const stNorm = st.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const isCompleted = /complet(ed)?/.test(stNorm);
      const isCheckOut = /\bcheck(?:ed)?[\s_-]*out\b/.test(stNorm) || /tra\s*-?\s*phong/.test(stNorm) || /tra phong/.test(stNorm);
      const isCheckIn = /\bcheck(?:ed)?[\s_-]*in\b/.test(stNorm) || /nhan\s*-?\s*phong/.test(stNorm) || /nhan phong/.test(stNorm);
      let uiState = 'pending'; // Chưa check-in
      if (isCompleted) uiState = 'completed';
      else if (isCheckOut) uiState = 'checkedout';
      else if (isCheckIn || st.replace(/[^a-z]/g,'') === 'checkedin') uiState = 'checkedin';
      return {
        bookingId: rw.BookingId,
        code: rw.Code,
        customerName: rw.CustomerName,
        phone: rw.Phone,
        roomNumber: rw.RoomNumber,
        roomType: rw.RoomType,
        checkIn: rw.CheckInDate,
        checkOut: rw.CheckOutDate,
        status: uiState
      };
    });
    res.json({ items, stats: stToday });
  } catch (err) {
    console.error('checkinout list error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách check-in/out' });
  }
});

// PUT /api/admin/checkinout/:id/checkin
app.put('/api/admin/checkinout/:id/checkin', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    try { console.log('[CHECKIN] request by', req.user?.email, 'booking', id); } catch {}
    // optional columns detection
    const hasActualCin = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckIn' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasUpdBookings = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasUpdRooms = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Rooms')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    // Update booking status
    const rq = pool.request().input('id', sql.Int, id);
    let setSql = "Status = 'Checked-in'";
    if (hasUpdBookings) setSql += ", UpdatedAt = SYSDATETIME()";
    if (hasActualCin) setSql += ", ActualCheckIn = SYSDATETIME()";
    const upd = await rq.query(`UPDATE Bookings SET ${setSql} WHERE Id = @id`);
    if (!upd.rowsAffected || !upd.rowsAffected[0]) {
      return res.status(404).json({ message: 'Không tìm thấy đặt phòng để cập nhật' });
    }
    // Try to mark room occupied (only if booking has a RoomId)
    const hasRoom = await pool.request().input('id', sql.Int, id)
      .query('SELECT TOP 1 RoomId FROM Bookings WHERE Id = @id');
    const roomId = hasRoom.recordset?.[0]?.RoomId;
    if (roomId) {
      const setRoom = `Status = 'Occupied'${hasUpdRooms ? ", UpdatedAt = SYSDATETIME()" : ''}`;
      await pool.request().input('rid', sql.Int, roomId)
        .query(`UPDATE Rooms SET ${setRoom} WHERE Id = @rid`);
    } else {
      try { console.warn('[CHECKIN] booking', id, 'has no RoomId; room status not updated'); } catch {}
    }
    // Return updated snapshot
    const snap = await pool.request().input('id', sql.Int, id).query(`
      SELECT b.Id AS BookingId, b.Status,
             ro.RoomNumber, r2.Status AS RoomStatus
      FROM Bookings b
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      LEFT JOIN Rooms r2 ON r2.Id = b.RoomId
      WHERE b.Id = @id`);
    const row = snap.recordset && snap.recordset[0] ? snap.recordset[0] : null;
    try { console.log('[CHECKIN] done booking', id, 'snapshot:', row); } catch {}
    res.json({ message: 'Đã check-in', booking: row });
  } catch (err) {
    console.error('check-in error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi check-in' });
  }
});

// PUT /api/admin/checkinout/:id/checkout
app.put('/api/admin/checkinout/:id/checkout', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    try { console.log('[CHECKOUT] request by', req.user?.email, 'booking', id); } catch {}
    const hasActualCin = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckIn' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasActualCout = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckOut' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasUpdBookings = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasUpdRooms = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Rooms')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasFinalAmount = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='FinalAmount' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasRoomPrice = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='Price' AND [object_id]=OBJECT_ID('dbo.Rooms')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasPaymentStatusCol = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='Status' AND [object_id]=OBJECT_ID('dbo.Payments')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasPaymentsTable = await pool.request()
      .query("SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[Payments]') AND type in (N'U')")
      .then(r=>!!r.recordset.length).catch(()=>false);

    // Update booking status and actual checkout time if column exists
  const rq = pool.request().input('id', sql.Int, id);
  let setSql = "Status = 'Checked-out'";
  if (hasUpdBookings) setSql += ", UpdatedAt = SYSDATETIME()";
    if (hasActualCout) setSql += ", ActualCheckOut = SYSDATETIME()";
    await rq.query(`UPDATE Bookings SET ${setSql} WHERE Id = @id`);

    // Set room to Cleaning after checkout (only if booking has a RoomId)
    const hasRoom2 = await pool.request().input('id', sql.Int, id)
      .query('SELECT TOP 1 RoomId FROM Bookings WHERE Id = @id');
    const roomId2 = hasRoom2.recordset?.[0]?.RoomId;
    if (roomId2) {
      const setRoom = `Status = 'Cleaning'${hasUpdRooms ? ", UpdatedAt = SYSDATETIME()" : ''}`;
      await pool.request().input('rid', sql.Int, roomId2)
        .query(`UPDATE Rooms SET ${setRoom} WHERE Id = @rid`);
    } else {
      try { console.warn('[CHECKOUT] booking', id, 'has no RoomId; room status not updated'); } catch {}
    }

    // Build invoice details with planned vs actual
    const aCinExpr = hasActualCin ? 'COALESCE(b.ActualCheckIn, b.CheckInDate)' : 'b.CheckInDate';
    const aCoutExpr = hasActualCout ? 'COALESCE(b.ActualCheckOut, SYSDATE())' : 'SYSDATETIME()';
    const inv = await pool.request().input('id', sql.Int, id).query(`
      SELECT b.Id AS BookingId,
             u.Name AS CustomerName, u.Phone,
             h.Name AS HotelName,
             ro.RoomNumber,
             rt.Name AS RoomType,
             ${hasRoomPrice ? 'COALESCE(ro.Price, rt.BasePrice)' : 'rt.BasePrice'} AS UnitPrice,
             b.CheckInDate AS PCheckIn,
             b.CheckOutDate AS PCheckOut,
             COALESCE(b.TotalAmount, 0) AS PlannedTotal,
             ${aCinExpr} AS ACheckIn,
             ${aCoutExpr} AS ACheckOut,
        b.PaymentStatus AS PaymentStatus
      FROM Bookings b
      INNER JOIN Users u ON u.Id = b.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      INNER JOIN Room_Types rt ON rt.Id = b.RoomTypeId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      WHERE b.Id = @id`);
    const row = inv.recordset[0];
    const cin = row && row.ACheckIn ? new Date(row.ACheckIn) : null;
    const cout = row && row.ACheckOut ? new Date(row.ACheckOut) : null;
    const pCin = row && row.PCheckIn ? new Date(row.PCheckIn) : null;
    const pCout = row && row.PCheckOut ? new Date(row.PCheckOut) : null;
    const nights = (cin && cout) ? Math.max(1, Math.ceil((cout - cin) / (1000*60*60*24))) : 1;
    const plannedNights = (pCin && pCout) ? Math.max(1, Math.ceil((pCout - pCin) / (1000*60*60*24))) : nights;
    const unit = Number(row && row.UnitPrice || 0);
    const total = unit * nights;
    const plannedTotal = Number(row && row.PlannedTotal != null ? row.PlannedTotal : (unit * plannedNights));
   // Sum payments for this booking
   let paid = 0;
   if (hasPaymentsTable) {
    const paySql = hasPaymentStatusCol
      ? `SELECT COALESCE(SUM(CAST(Amount AS DECIMAL(18,2))), 0) AS Paid
        FROM Payments WHERE BookingId = @id
        AND (Status COLLATE Vietnamese_CI_AI IN (N'Đã thanh toán', N'Da thanh toan', N'Paid', N'paid') OR Status IS NULL)`
      : `SELECT COALESCE(SUM(CAST(Amount AS DECIMAL(18,2))), 0) AS Paid
        FROM Payments WHERE BookingId = @id`;
    const pay = await pool.request().input('id', sql.Int, id).query(paySql);
    paid = Number(pay.recordset?.[0]?.Paid || 0);
   }
    // Fallback: if no payment rows but booking marked as paid, assume planned total was paid
    const ps = String(row && row.PaymentStatus || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const isPaid = /da thanh toan|paid/.test(ps) || ps === 'đã thanh toán' || ps === 'da thanh toan';
    if (paid <= 0 && isPaid) paid = Number(plannedTotal || 0);

    const diff = paid - total; // >0 refund to customer, <0 collect more
    const earlyCheckout = pCout && cout ? (cout.getTime() < pCout.getTime()) : false;

    if (hasFinalAmount) {
      await pool.request().input('id', sql.Int, id)
        .input('amt', sql.Decimal(10,2), total)
        .query('UPDATE Bookings SET FinalAmount = @amt WHERE Id = @id');
    }

  try { console.log('[CHECKOUT] done booking', id, 'total', total); } catch {}
  res.json({ message: 'Đã check-out', invoice: {
      bookingId: id,
      customerName: row.CustomerName,
      phone: row.Phone,
      hotelName: row.HotelName,
      roomNumber: row.RoomNumber,
      roomType: row.RoomType,
      checkIn: row.ACheckIn,
      checkOut: row.ACheckOut,
      nights,
      unitPrice: unit,
      total,
      plannedCheckOut: row.PCheckOut,
      plannedNights,
      plannedTotal,
      paidAmount: paid,
      refund: diff > 0 ? diff : 0,
      collect: diff < 0 ? -diff : 0,
      earlyCheckout
    }});
  } catch (err) {
    console.error('check-out error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi check-out' });
  }
});

// GET /api/admin/checkinout/:id/checkout-preview
// Compute invoice and early-checkout flag WITHOUT updating booking/room
app.get('/api/admin/checkinout/:id/checkout-preview', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    const hasActualCin = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckIn' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasActualCout = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckOut' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasRoomPrice = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='Price' AND [object_id]=OBJECT_ID('dbo.Rooms')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasPaymentsTable = await pool.request()
      .query("SELECT 1 FROM sys.objects WHERE object_id = OBJECT_ID(N'[dbo].[Payments]') AND type in (N'U')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasPaymentStatusCol = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='Status' AND [object_id]=OBJECT_ID('dbo.Payments')")
      .then(r=>!!r.recordset.length).catch(()=>false);

    const aCinExpr = hasActualCin ? 'COALESCE(b.ActualCheckIn, b.CheckInDate)' : 'b.CheckInDate';
    const aCoutExpr = hasActualCout ? 'COALESCE(b.ActualCheckOut, SYSDATETIME())' : 'SYSDATETIME()';
    const inv = await pool.request().input('id', sql.Int, id).query(`
      SELECT b.Id AS BookingId,
             u.Name AS CustomerName, u.Phone,
             h.Name AS HotelName,
             ro.RoomNumber,
             rt.Name AS RoomType,
             ${hasRoomPrice ? 'COALESCE(ro.Price, rt.BasePrice)' : 'rt.BasePrice'} AS UnitPrice,
             b.CheckInDate AS PCheckIn,
             b.CheckOutDate AS PCheckOut,
             COALESCE(b.TotalAmount, 0) AS PlannedTotal,
             ${aCinExpr} AS ACheckIn,
             ${aCoutExpr} AS ACheckOut,
             b.PaymentStatus AS PaymentStatus
      FROM Bookings b
      INNER JOIN Users u ON u.Id = b.UserId
      INNER JOIN Hotels h ON h.Id = b.HotelId
      INNER JOIN Room_Types rt ON rt.Id = b.RoomTypeId
      LEFT JOIN Rooms ro ON ro.Id = b.RoomId
      WHERE b.Id = @id`);
    if (!inv.recordset.length) return res.status(404).json({ message: 'Không tìm thấy đặt phòng' });
    const row = inv.recordset[0];
    const cin = row && row.ACheckIn ? new Date(row.ACheckIn) : null;
    const cout = row && row.ACheckOut ? new Date(row.ACheckOut) : null;
    const pCin = row && row.PCheckIn ? new Date(row.PCheckIn) : null;
    const pCout = row && row.PCheckOut ? new Date(row.PCheckOut) : null;
    const nights = (cin && cout) ? Math.max(1, Math.ceil((cout - cin) / (1000*60*60*24))) : 1;
    const plannedNights = (pCin && pCout) ? Math.max(1, Math.ceil((pCout - pCin) / (1000*60*60*24))) : nights;
    const unit = Number(row && row.UnitPrice || 0);
    const total = unit * nights;
    const plannedTotal = Number(row && row.PlannedTotal != null ? row.PlannedTotal : (unit * plannedNights));
   let paid = 0;
   if (hasPaymentsTable) {
    const paySql = hasPaymentStatusCol
      ? `SELECT COALESCE(SUM(CAST(Amount AS DECIMAL(18,2))), 0) AS Paid
        FROM Payments WHERE BookingId = @id
        AND (Status COLLATE Vietnamese_CI_AI IN (N'Đã thanh toán', N'Da thanh toan', N'Paid', N'paid') OR Status IS NULL)`
      : `SELECT COALESCE(SUM(CAST(Amount AS DECIMAL(18,2))), 0) AS Paid
        FROM Payments WHERE BookingId = @id`;
    const pay = await pool.request().input('id', sql.Int, id).query(paySql);
    paid = Number(pay.recordset?.[0]?.Paid || 0);
   }
    const ps = String(row && row.PaymentStatus || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const isPaid = /da thanh toan|paid/.test(ps) || ps === 'đã thanh toán' || ps === 'da thanh toan';
    if (paid <= 0 && isPaid) paid = Number(plannedTotal || 0);
    const diff = paid - total;
    const earlyCheckout = pCout && cout ? (cout.getTime() < pCout.getTime()) : false;
    return res.json({ invoice: {
      bookingId: id,
      customerName: row.CustomerName,
      phone: row.Phone,
      hotelName: row.HotelName,
      roomNumber: row.RoomNumber,
      roomType: row.RoomType,
      checkIn: row.ACheckIn,
      checkOut: row.ACheckOut,
      nights,
      unitPrice: unit,
      total,
      plannedCheckOut: row.PCheckOut,
      plannedNights,
      plannedTotal,
      paidAmount: paid,
      refund: diff > 0 ? diff : 0,
      collect: diff < 0 ? -diff : 0,
      earlyCheckout
    }});
  } catch (err) {
    console.error('checkout preview error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi tính hóa đơn' });
  }
});

// PUT /api/admin/checkinout/:id/complete - mark room available after cleaning
app.put('/api/admin/checkinout/:id/complete', authorize(['Staff']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    try { console.log('[COMPLETE] request by', req.user?.email, 'booking', id); } catch {}
    const hasUpdBookings = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasUpdRooms = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Rooms')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    // Update booking status to Completed (if such a state is desired), but do not overwrite payment
    try {
      const setSql = `Status = 'Completed'${hasUpdBookings ? ", UpdatedAt = SYSDATETIME()" : ''}`;
      await pool.request().input('id', sql.Int, id)
        .query(`UPDATE Bookings SET ${setSql} WHERE Id = @id`);
    } catch (e) {
      // ignore non-fatal
    }
    // Set room Available
    const hasRoom3 = await pool.request().input('id', sql.Int, id)
      .query('SELECT TOP 1 RoomId FROM Bookings WHERE Id = @id');
    const roomId3 = hasRoom3.recordset?.[0]?.RoomId;
    if (roomId3) {
      const setRoom = `Status = 'Available'${hasUpdRooms ? ", UpdatedAt = SYSDATETIME()" : ''}`;
      await pool.request().input('rid', sql.Int, roomId3)
        .query(`UPDATE Rooms SET ${setRoom} WHERE Id = @rid`);
    } else {
      try { console.warn('[COMPLETE] booking', id, 'has no RoomId; room status not updated'); } catch {}
    }
    res.json({ message: 'Đã chuyển phòng về Trống' });
  } catch (err) {
    console.error('complete cleaning error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi hoàn tất dọn dẹp' });
  }
});

// DELETE /api/admin/checkinout/:id - soft delete a booking (admin)
app.delete('/api/admin/checkinout/:id', authorize(['Staff','Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    // Optional: prevent deleting bookings that are already checked-in/out/completed
    const st = await pool.request().input('id', sql.Int, id)
      .query("SELECT TOP 1 Status FROM Bookings WHERE Id = @id");
    if (!st.recordset.length) return res.status(404).json({ message: 'Không tìm thấy đặt phòng' });
    const status = String(st.recordset[0].Status || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    if (/deleted/.test(status)) {
      return res.json({ message: 'Đơn đã được xóa trước đó' });
    }
    if (/checked.?in|checked.?out/.test(status)) {
      return res.status(400).json({ message: 'Không thể xóa đơn đang xử lý' });
    }
    // Soft delete: set Status = 'Deleted' and update UpdatedAt if exists
    const hasUpdBookings = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    await pool.request().input('id', sql.Int, id)
      .query(`UPDATE Bookings SET Status = N'Deleted'${hasUpdBookings ? ", UpdatedAt = SYSDATETIME()" : ''} WHERE Id = @id`);
    res.json({ message: 'Đã xóa đơn' });
  } catch (err) {
    console.error('delete booking error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi xóa đơn' });
  }
});

// POST /api/admin/checkinout/bulk-delete - soft delete multiple bookings (admin)
app.post('/api/admin/checkinout/bulk-delete', authorize(['Staff','Admin']), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
  if (!ids.length) return res.status(400).json({ message: 'Thiếu danh sách ID' });
  try {
    const pool = await getPool();
    // Filter out processed bookings
    const tmp = await pool.request().query(`SELECT Id, Status FROM Bookings WHERE Id IN (${ids.join(',')})`);
    const removable = tmp.recordset.filter(r => {
      const s = String(r.Status || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
      if (/deleted/.test(s)) return false; // already deleted
      return /complete/.test(s) && !(/checked.?in|checked.?out/.test(s));
    }).map(r => r.Id);
    if (!removable.length) return res.status(400).json({ message: 'Không có đơn hợp lệ để xóa' });
    const hasUpdBookings = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    await pool.request().query(`UPDATE Bookings SET Status = N'Deleted'${hasUpdBookings ? ', UpdatedAt = SYSDATETIME()' : ''} WHERE Id IN (${removable.join(',')})`);
    res.json({ message: `Đã xóa ${removable.length} đơn`, deletedIds: removable });
  } catch (err) {
    console.error('bulk delete error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi xóa hàng loạt' });
  }
});

// List hotels for admin/client selectors
app.get('/api/hotels', async (req, res) => {
  try {
    const pool = await getPool();
    const rs = await pool.request().query('SELECT Id, Name, City, Country FROM Hotels ORDER BY Name');
    res.json(rs.recordset.map(h => ({ id: h.Id, name: h.Name, city: h.City, country: h.Country })));
  } catch (err) {
    console.error('List hotels error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách khách sạn' });
  }
});

// ===== Admin: Hotel Services =====
// services table expected columns: Id, Name, Description, Price (decimal), Status (NVarChar, e.g., 'Hoạt động' | 'Tạm dừng')
app.get('/api/admin/services', authorize(['Admin']), async (req, res) => {
  const q = (req.query.q || '').trim();
  try {
    const pool = await getPool();
    const r = pool.request();
    if (q) r.input('q', sql.NVarChar(200), `%${q}%`);
    const rs = await r.query(`
      SELECT Id, Name, Description, Price, Status
      FROM Services
      ${q ? 'WHERE (Name LIKE @q OR Description LIKE @q)' : ''}
      ORDER BY Id`);
    res.json({ services: rs.recordset.map(s => ({
      id: s.Id,
      name: s.Name,
      description: s.Description,
      price: Number(s.Price || 0),
      status: s.Status || 'Hoạt động'
    })) });
  } catch (err) {
    console.error('List services error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách dịch vụ' });
  }
});

app.post('/api/admin/services', authorize(['Admin']), async (req, res) => {
  const { name, description, price, status } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ message: 'Thiếu tên dịch vụ' });
  const p = Number(price);
  if (!Number.isFinite(p) || p < 0) return res.status(400).json({ message: 'Giá không hợp lệ' });
  try {
    const pool = await getPool();
    await pool.request()
      .input('name', sql.NVarChar(100), name.trim())
      .input('desc', sql.NVarChar(sql.MAX), description || null)
      .input('price', sql.Decimal(10,2), p)
      .input('status', sql.NVarChar(50), status || 'Hoạt động')
      .query('INSERT INTO Services (Name, Description, Price, Status) VALUES (@name, @desc, @price, @status)');
    res.json({ message: 'Tạo dịch vụ thành công' });
  } catch (err) {
    console.error('Create service error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi tạo dịch vụ' });
  }
});

app.put('/api/admin/services/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  const { name, description, price, status } = req.body || {};
  try {
    const sets = [];
    const pool = await getPool();
    const r = pool.request().input('id', sql.Int, id);
    if (name !== undefined) { sets.push('Name = @name'); r.input('name', sql.NVarChar(100), name || null); }
    if (description !== undefined) { sets.push('Description = @desc'); r.input('desc', sql.NVarChar(sql.MAX), description || null); }
    if (price !== undefined) { const p = Number(price); if (!Number.isFinite(p) || p < 0) return res.status(400).json({ message: 'Giá không hợp lệ' }); sets.push('Price = @price'); r.input('price', sql.Decimal(10,2), p); }
    if (status !== undefined) { sets.push('Status = @status'); r.input('status', sql.NVarChar(50), status || null); }
    if (!sets.length) return res.status(400).json({ message: 'Không có trường nào để cập nhật' });
    const hasUpdServices = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Services')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    await r.query(`UPDATE Services SET ${sets.join(', ')}${hasUpdServices ? ', UpdatedAt = SYSDATETIME()' : ''} WHERE Id = @id`);
    res.json({ message: 'Cập nhật dịch vụ thành công' });
  } catch (err) {
    console.error('Update service error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi cập nhật dịch vụ' });
  }
});

app.delete('/api/admin/services/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    await pool.request().input('id', sql.Int, id).query('DELETE FROM Services WHERE Id = @id');
    res.json({ message: 'Đã xóa dịch vụ' });
  } catch (err) {
    console.error('Delete service error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi xóa dịch vụ' });
  }
});

app.put('/api/admin/services/:id/status', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  const status = (req.body && req.body.status) || '';
  if (!id || !status) return res.status(400).json({ message: 'Thiếu ID hoặc trạng thái' });
  try {
    const pool = await getPool();
    const hasUpdServices2 = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Services')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    await pool.request().input('id', sql.Int, id).input('status', sql.NVarChar(50), status)
      .query(`UPDATE Services SET Status = @status${hasUpdServices2 ? ', UpdatedAt = SYSDATETIME()' : ''} WHERE Id = @id`);
    res.json({ message: 'Đã cập nhật trạng thái' });
  } catch (err) {
    console.error('Change service status error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi cập nhật trạng thái' });
  }
});

// ===== Admin: Rooms =====
app.get('/api/admin/rooms', authorize(['Admin']), async (req, res) => {
  const q = (req.query.q || '').trim();
  const typeId = req.query.typeId ? Number(req.query.typeId) : null;
  const hotelId = req.query.hotelId ? Number(req.query.hotelId) : null;
  try {
    const pool = await getPool();
    // detect optional columns
  const hasName = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Name' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
    const hasFloor = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Floor' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
  const hasPrice = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Price' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
    const hasAdults = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='MaxAdults' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
    const hasChildren = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='MaxChildren' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
    const hasDesc = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Description' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
  const hasImages = await (async()=>{ try { const r = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Images' AND [object_id]=OBJECT_ID('dbo.Rooms')"); return !!r.recordset.length; } catch { return false; } })();
    const r = pool.request();
  if (q) r.input('q', sql.NVarChar(200), `%${q}%`);
  if (typeId) r.input('typeId', sql.Int, typeId);
  if (hotelId) r.input('hid', sql.Int, hotelId);
    const rs = await r.query(`
      SELECT r.Id, r.HotelId, r.RoomNumber, r.RoomTypeId, r.Status,
             ${hasName ? 'r.Name' : 'NULL'} AS RoomName,
             ${hasFloor ? 'r.Floor' : 'NULL'} AS Floor,
             ${hasPrice ? 'r.Price' : 'NULL'} AS Price,
             ${hasAdults ? 'r.MaxAdults' : 'NULL'} AS RMaxAdults,
             ${hasChildren ? 'r.MaxChildren' : 'NULL'} AS RMaxChildren,
             ${hasDesc ? 'r.Description' : 'NULL'} AS RDescription,
             ${hasImages ? 'r.Images' : 'NULL'} AS Images,
             rt.Name AS RoomTypeName, rt.BasePrice, rt.MaxAdults, rt.MaxChildren,
             rt.Description AS Amenities
      FROM Rooms r
      INNER JOIN Room_Types rt ON rt.Id = r.RoomTypeId
      WHERE 1=1
        ${q ? ' AND (r.RoomNumber LIKE @q OR rt.Name LIKE @q' + (hasName ? ' OR r.Name LIKE @q)' : ')') : ''}
        ${typeId ? ' AND (r.RoomTypeId = @typeId)' : ''}
        ${hotelId ? ' AND (r.HotelId = @hid)' : ''}
      ORDER BY r.RoomNumber`);
    const rooms = rs.recordset.map(x => ({
      id: x.Id,
      name: x.RoomName || null,
      roomNumber: x.RoomNumber,
      hotelId: x.HotelId,
      roomTypeId: x.RoomTypeId,
      roomTypeName: x.RoomTypeName,
      basePrice: Number((hasPrice && x.Price != null) ? x.Price : (x.BasePrice || 0)),
      maxAdults: (hasAdults && x.RMaxAdults != null) ? x.RMaxAdults : x.MaxAdults,
      maxChildren: (hasChildren && x.RMaxChildren != null) ? x.RMaxChildren : x.MaxChildren,
      amenities: (hasDesc && x.RDescription != null) ? x.RDescription : (x.Amenities || null),
      floor: hasFloor ? x.Floor : null,
      images: hasImages && x.Images ? x.Images : null,
      status: x.Status || 'Available'
    }));
    res.json({ rooms });
  } catch (err) {
    console.error('List rooms error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy danh sách phòng' });
  }
});

app.post('/api/admin/rooms', authorize(['Admin']), async (req, res) => {
  const { roomNumber, roomTypeId, status, name, floor, price, maxAdults, maxChildren, description, images, hotelId: hotelIdBody } = req.body || {};
  if (!roomNumber || !String(roomNumber).trim()) return res.status(400).json({ message: 'Thiếu số phòng' });
  if (!roomTypeId) return res.status(400).json({ message: 'Thiếu loại phòng' });
  try {
    const pool = await getPool();
    // Find hotelId from the selected room type
    let hotelId = hotelIdBody ? Number(hotelIdBody) : null;
    if (!hotelId) {
      const typeRow = await pool.request().input('rt', sql.Int, Number(roomTypeId)).query('SELECT HotelId FROM Room_Types WHERE Id = @rt');
      if (!typeRow.recordset.length) return res.status(400).json({ message: 'Loại phòng không tồn tại' });
      hotelId = typeRow.recordset[0].HotelId;
    }
    // Prevent duplicate room number within the same hotel
    const dup = await pool.request()
      .input('rn', sql.NVarChar(20), String(roomNumber).trim())
      .input('hid', sql.Int, Number(hotelId))
      .query('SELECT COUNT(1) AS n FROM Rooms WHERE RoomNumber = @rn AND HotelId = @hid');
    if ((dup.recordset?.[0]?.n || 0) > 0) {
      return res.status(400).json({ message: 'Số phòng đã tồn tại trong khách sạn này' });
    }
    // detect optional columns
    const hasName = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Name' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasFloor = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Floor' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasPrice = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Price' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasAdults = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='MaxAdults' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasChildren = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='MaxChildren' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasDesc = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Description' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasImages = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Images' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);

    const rq = pool.request()
      .input('rn', sql.NVarChar(20), String(roomNumber).trim())
      .input('rt', sql.Int, Number(roomTypeId))
      .input('st', sql.NVarChar(30), status || 'Available');
    let fields = 'HotelId, RoomNumber, RoomTypeId, Status';
    let values = '@hid, @rn, @rt, @st';
    rq.input('hid', sql.Int, Number(hotelId));
    if (hasName && name !== undefined) { fields += ', Name'; values += ', @name'; rq.input('name', sql.NVarChar(100), name || null); }
    if (hasFloor && floor !== undefined) { fields += ', Floor'; values += ', @floor'; rq.input('floor', sql.Int, floor ? Number(floor) : null); }
    if (hasPrice && price !== undefined) { fields += ', Price'; values += ', @price'; rq.input('price', sql.Decimal(10,2), Number(price) || 0); }
    if (hasAdults && maxAdults !== undefined) { fields += ', MaxAdults'; values += ', @adults'; rq.input('adults', sql.Int, maxAdults ? Number(maxAdults) : null); }
    if (hasChildren && maxChildren !== undefined) { fields += ', MaxChildren'; values += ', @children'; rq.input('children', sql.Int, maxChildren ? Number(maxChildren) : null); }
    if (hasDesc && description !== undefined) { fields += ', Description'; values += ', @desc'; rq.input('desc', sql.NVarChar(sql.MAX), description || null); }
    if (hasImages && images !== undefined) { fields += ', Images'; values += ', @images'; rq.input('images', sql.NVarChar(sql.MAX), Array.isArray(images) ? JSON.stringify(images) : (images || null)); }
    await rq.query(`INSERT INTO Rooms (${fields}) VALUES (${values})`);
    res.json({ message: 'Tạo phòng thành công' });
  } catch (err) {
    console.error('Create room error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi tạo phòng' });
  }
});

app.put('/api/admin/rooms/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  const { roomNumber, roomTypeId, status, name, floor, price, maxAdults, maxChildren, description, images } = req.body || {};
  try {
    const pool = await getPool();
    const sets = [];
    const r = pool.request().input('id', sql.Int, id);
    if (roomNumber !== undefined) { sets.push('RoomNumber = @rn'); r.input('rn', sql.NVarChar(20), roomNumber || null); }
    if (roomTypeId !== undefined) {
      // also update HotelId according to room type
      const typeRow = await pool.request().input('rt', sql.Int, Number(roomTypeId)).query('SELECT HotelId FROM Room_Types WHERE Id = @rt');
      if (!typeRow.recordset.length) return res.status(400).json({ message: 'Loại phòng không tồn tại' });
      const hotelId = typeRow.recordset[0].HotelId;
      sets.push('RoomTypeId = @rt'); r.input('rt', sql.Int, roomTypeId || null);
      sets.push('HotelId = @hid'); r.input('hid', sql.Int, hotelId);
    }
    if (status !== undefined) { sets.push('Status = @st'); r.input('st', sql.NVarChar(30), status || null); }
    // optional columns
    const hasName = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Name' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasFloor = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Floor' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasPrice = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Price' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasAdults = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='MaxAdults' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasChildren = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='MaxChildren' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasDesc = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Description' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    const hasImages = await pool.request().query("SELECT 1 FROM sys.columns WHERE [name]='Images' AND [object_id]=OBJECT_ID('dbo.Rooms')").then(r2=>!!r2.recordset.length).catch(()=>false);
    if (hasName && name !== undefined) { sets.push('Name = @name'); r.input('name', sql.NVarChar(100), name || null); }
    if (hasFloor && floor !== undefined) { sets.push('Floor = @floor'); r.input('floor', sql.Int, floor ? Number(floor) : null); }
    if (hasPrice && price !== undefined) { sets.push('Price = @price'); r.input('price', sql.Decimal(10,2), Number(price) || 0); }
    if (hasAdults && maxAdults !== undefined) { sets.push('MaxAdults = @adults'); r.input('adults', sql.Int, maxAdults ? Number(maxAdults) : null); }
    if (hasChildren && maxChildren !== undefined) { sets.push('MaxChildren = @children'); r.input('children', sql.Int, maxChildren ? Number(maxChildren) : null); }
    if (hasDesc && description !== undefined) { sets.push('Description = @desc'); r.input('desc', sql.NVarChar(sql.MAX), description || null); }
    if (hasImages && images !== undefined) { sets.push('Images = @images'); r.input('images', sql.NVarChar(sql.MAX), Array.isArray(images) ? JSON.stringify(images) : (images || null)); }
    if (!sets.length) return res.status(400).json({ message: 'Không có trường nào để cập nhật' });
    const hasUpdRooms = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='UpdatedAt' AND [object_id]=OBJECT_ID('dbo.Rooms')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    await r.query(`UPDATE Rooms SET ${sets.join(', ')}${hasUpdRooms ? ', UpdatedAt = SYSDATETIME()' : ''} WHERE Id = @id`);
    res.json({ message: 'Cập nhật phòng thành công' });
  } catch (err) {
    console.error('Update room error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi cập nhật phòng' });
  }
});

app.delete('/api/admin/rooms/:id', authorize(['Admin']), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ message: 'Thiếu ID' });
  try {
    const pool = await getPool();
    await pool.request().input('id', sql.Int, id).query('DELETE FROM Rooms WHERE Id = @id');
    res.json({ message: 'Đã xóa phòng' });
  } catch (err) {
    console.error('Delete room error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi xóa phòng' });
  }
});

// Upload room images
app.post('/api/admin/rooms/upload', authorize(['Admin']), upload.array('files', 5), async (req, res) => {
  try {
    const sel = (req.files || []).slice(0, 5);
    const files = sel.map(f => `/uploads/${f.filename}`.replace(/\\/g, '/'));
    res.json({ files });
  } catch (err) {
    console.error('Upload room images error:', err);
    res.status(500).json({ message: 'Lỗi tải ảnh' });
  }
});

// ===== Admin: Today Stats =====
// GET /api/admin/stats/today
// Returns counts for today: { checkInsToday, checkOutsToday, notArrivedToday }
app.get('/api/admin/stats/today', authorize(['Staff']), async (_req, res) => {
  try {
    const pool = await getPool();
    const hasActualCin = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckIn' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);
    const hasActualCout = await pool.request()
      .query("SELECT 1 FROM sys.columns WHERE [name]='ActualCheckOut' AND [object_id]=OBJECT_ID('dbo.Bookings')")
      .then(r=>!!r.recordset.length).catch(()=>false);

    let sqlText = `DECLARE @today DATE = CAST(GETDATE() AS DATE);
      SELECT
        CheckInsToday = (
          SELECT COUNT(1) FROM Bookings b
          WHERE ${hasActualCin ? "b.ActualCheckIn IS NOT NULL AND CAST(b.ActualCheckIn AS DATE) = @today" : "b.Status = 'Checked-in' AND CAST(b.CheckInDate AS DATE) = @today"}
            AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')
        ),
        CheckOutsToday = (
          SELECT COUNT(1) FROM Bookings b
          WHERE ${hasActualCout ? "b.ActualCheckOut IS NOT NULL AND CAST(b.ActualCheckOut AS DATE) = @today" : "b.Status = 'Checked-out' AND CAST(b.CheckOutDate AS DATE) = @today"}
            AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')
        ),
        NotArrivedToday = (
          SELECT COUNT(1) FROM Bookings b
          WHERE CAST(b.CheckInDate AS DATE) = @today
            AND NOT (
              b.Status COLLATE Vietnamese_CI_AI IN (N'Checked-in', N'Checked in', N'Checked-out', N'Checked out', N'Completed', N'Canceled', N'Cancel', N'Huy', N'Hủy')
              OR COALESCE(b.PaymentStatus, N'') COLLATE Vietnamese_CI_AI IN (N'Canceled', N'Cancel', N'Huy', N'Hủy')
            )
            AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')
        );`;
    const rs = await pool.request().query(sqlText);
    const row = rs.recordset && rs.recordset[0] ? rs.recordset[0] : { CheckInsToday: 0, CheckOutsToday: 0, NotArrivedToday: 0 };
    res.json({
      checkInsToday: Number(row.CheckInsToday || 0),
      checkOutsToday: Number(row.CheckOutsToday || 0),
      notArrivedToday: Number(row.NotArrivedToday || 0)
    });
  } catch (err) {
    console.error('today stats error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi thống kê hôm nay' });
  }
});

// ===== Admin: Reports (Summary + Monthly Revenue) =====
// GET /api/admin/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD
app.get('/api/admin/reports/summary', authorize(['Admin']), async (req, res) => {
  try {
    const pool = await getPool();
    const fromStr = (req.query.from || '').toString();
    const toStr = (req.query.to || '').toString();
    const today = new Date();
    const toDate = toStr ? new Date(toStr) : null;
    const fromDate = fromStr ? new Date(fromStr) : null;
    const hasRange = !!(fromDate && toDate);

    const hasBookingsStatus = await tableHasColumn(pool, 'dbo.Bookings', 'Status');
    const hasPaymentsTable = await pool.request()
      .query("SELECT 1 AS ok FROM sys.objects WHERE object_id = OBJECT_ID(N'dbo.Payments') AND type in (N'U')")
      .then(r => !!r.recordset.length).catch(() => false);
    const hasPaymentsCreatedAt = hasPaymentsTable ? await tableHasColumn(pool, 'dbo.Payments', 'CreatedAt') : false;
  const hasBookingsFinalAmount = await tableHasColumn(pool, 'dbo.Bookings', 'FinalAmount');
  const hasBookingsPaymentStatus = await tableHasColumn(pool, 'dbo.Bookings', 'PaymentStatus');

    // Total bookings in range by CheckInDate
    const rbReq = pool.request();
    if (hasRange) { rbReq.input('from', sql.Date, fromDate).input('to', sql.Date, toDate); }
    const rb = await rbReq.query(`SELECT COUNT(1) AS n FROM Bookings b
              WHERE 1=1
                ${hasRange ? 'AND CAST(b.CheckInDate AS DATE) BETWEEN CAST(@from AS DATE) AND CAST(@to AS DATE)' : ''}
                ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
                ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}`);
    const totalBookings = Number(rb.recordset?.[0]?.n || 0);

    // Check-ins today (kept for compatibility)
    const hasActualCin = await tableHasColumn(pool, 'dbo.Bookings', 'ActualCheckIn');
    const hasActualCout = await tableHasColumn(pool, 'dbo.Bookings', 'ActualCheckOut');
    const rsToday = await pool.request().query(`DECLARE @today DATE = CAST(GETDATE() AS DATE);
      SELECT
        CheckInsToday = (
          SELECT COUNT(1) FROM Bookings b
          WHERE ${hasActualCin ? "b.ActualCheckIn IS NOT NULL AND CAST(b.ActualCheckIn AS DATE) = @today" : "b.Status = 'Checked-in' AND CAST(b.CheckInDate AS DATE) = @today"}
            ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
        );`);
    const checkInsToday = Number(rsToday.recordset?.[0]?.CheckInsToday || 0);

    // Check-ins count (all-time or by date range)
    let checkInsCount = 0;
    if (hasActualCin) {
      const rci = pool.request();
      if (hasRange) { rci.input('from', sql.Date, fromDate).input('to', sql.Date, toDate); }
      const q = `SELECT COUNT(1) AS n FROM Bookings b
        WHERE b.ActualCheckIn IS NOT NULL
          ${hasRange ? 'AND CAST(b.ActualCheckIn AS DATE) BETWEEN CAST(@from AS DATE) AND CAST(@to AS DATE)' : ''}
          ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
          ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}`;
      const rs = await rci.query(q);
      checkInsCount = Number(rs.recordset?.[0]?.n || 0);
    } else {
      const rci = pool.request();
      if (hasRange) { rci.input('from', sql.Date, fromDate).input('to', sql.Date, toDate); }
      const q = `SELECT COUNT(1) AS n FROM Bookings b
        WHERE 1=1
          ${hasRange ? 'AND CAST(b.CheckInDate AS DATE) BETWEEN CAST(@from AS DATE) AND CAST(@to AS DATE)' : ''}
          ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
          ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}`;
      const rs = await rci.query(q);
      checkInsCount = Number(rs.recordset?.[0]?.n || 0);
    }

    // Revenue in range
    // Revenue: prefer Payments; if none (0 or NULL), fallback to Bookings
    let revenue = 0;
    let paymentsRev = 0;
    if (hasPaymentsTable && hasPaymentsCreatedAt) {
      const r1Req = pool.request();
      if (hasRange) { r1Req.input('from', sql.DateTime2, fromDate).input('to', sql.DateTime2, toDate); }
      const r1 = await r1Req.query(`SELECT SUM(CAST(p.Amount AS DECIMAL(18,2))) AS rev
                FROM Payments p
                INNER JOIN Bookings b ON b.Id = p.BookingId
                WHERE 1=1
                  ${hasRange ? 'AND CAST(p.CreatedAt AS DATE) BETWEEN CAST(@from AS DATE) AND CAST(@to AS DATE)' : ''}
                  AND (COALESCE(p.Status,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))
                  ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}`);
      paymentsRev = Number(r1.recordset?.[0]?.rev || 0);
    }
    if (!paymentsRev) {
      // Fallback: sum Bookings amounts by CheckOutDate and paid status
      const r2Req = pool.request();
      if (hasRange) { r2Req.input('from', sql.Date, fromDate).input('to', sql.Date, toDate); }
      const r2 = await r2Req.query(`SELECT SUM(CAST(COALESCE(${hasBookingsFinalAmount ? 'b.FinalAmount' : 'b.TotalAmount'}, 0) AS DECIMAL(18,2))) AS rev
                FROM Bookings b
                WHERE 1=1
                  ${hasRange ? 'AND CAST(b.CheckOutDate AS DATE) BETWEEN CAST(@from AS DATE) AND CAST(@to AS DATE)' : ''}
                  ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
                  ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}`);
      revenue = Number(r2.recordset?.[0]?.rev || 0);
      if (!revenue) {
        // Second fallback: sum by CheckInDate window
        const r3Req = pool.request();
        if (hasRange) { r3Req.input('from', sql.Date, fromDate).input('to', sql.Date, toDate); }
        const r3 = await r3Req.query(`SELECT SUM(CAST(COALESCE(${hasBookingsFinalAmount ? 'b.FinalAmount' : 'b.TotalAmount'}, 0) AS DECIMAL(18,2))) AS rev
                  FROM Bookings b
                  WHERE 1=1
                    ${hasRange ? 'AND CAST(b.CheckInDate AS DATE) BETWEEN CAST(@from AS DATE) AND CAST(@to AS DATE)' : ''}
                    ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
                    ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}`);
        revenue = Number(r3.recordset?.[0]?.rev || 0);
      }
    } else {
      revenue = paymentsRev;
    }

    // Available rooms now
    const roomsHasStatus = await tableHasColumn(pool, 'dbo.Rooms', 'Status');
    const rr = await pool.request().query(`SELECT COUNT(1) AS n FROM Rooms ${roomsHasStatus ? "WHERE Status COLLATE Vietnamese_CI_AI = 'Available'" : ''}`);
    const availableRooms = Number(rr.recordset?.[0]?.n || 0);

    res.json({
      totalBookings,
      checkInsToday,
      checkInsCount,
      revenue,
      availableRooms
    });
  } catch (err) {
    console.error('reports summary error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy báo cáo tổng quan' });
  }
});

// GET /api/admin/reports/monthly?year=YYYY
app.get('/api/admin/reports/monthly', authorize(['Admin']), async (req, res) => {
  try {
    const pool = await getPool();
    const year = Number(req.query.year) || new Date().getFullYear();
    const hasBookingsStatus = await tableHasColumn(pool, 'dbo.Bookings', 'Status');
    const hasPaymentsTable = await pool.request()
      .query("SELECT 1 AS ok FROM sys.objects WHERE object_id = OBJECT_ID(N'dbo.Payments') AND type in (N'U')")
      .then(r => !!r.recordset.length).catch(() => false);
    const hasPaymentsCreatedAt = hasPaymentsTable ? await tableHasColumn(pool, 'dbo.Payments', 'CreatedAt') : false;
    const hasBookingsFinalAmount = await tableHasColumn(pool, 'dbo.Bookings', 'FinalAmount');
    const hasBookingsPaymentStatus = await tableHasColumn(pool, 'dbo.Bookings', 'PaymentStatus');

    let rows = [];
    let rowsFromPayments = [];
    if (hasPaymentsTable && hasPaymentsCreatedAt) {
      const sqlText = `
        WITH X AS (
          SELECT MONTH(p.CreatedAt) AS m, SUM(CAST(p.Amount AS DECIMAL(18,2))) AS rev
          FROM Payments p
          INNER JOIN Bookings b ON b.Id = p.BookingId
          WHERE YEAR(p.CreatedAt) = @y
            AND (COALESCE(p.Status,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))
            ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
          GROUP BY MONTH(p.CreatedAt)
        )
        SELECT m, rev FROM X`;
      const rs = await pool.request().input('y', sql.Int, year).query(sqlText);
      rowsFromPayments = rs.recordset || [];
    }
    const paymentsTotal = (rowsFromPayments || []).reduce((s, r) => s + Number(r.rev || 0), 0);
    if (paymentsTotal > 0) {
      rows = rowsFromPayments;
    } else {
      const sqlText = `
        WITH X AS (
          SELECT MONTH(b.CheckOutDate) AS m,
                 SUM(CAST(COALESCE(${hasBookingsFinalAmount ? 'b.FinalAmount' : 'b.TotalAmount'},0) AS DECIMAL(18,2))) AS rev
          FROM Bookings b
          WHERE YEAR(b.CheckOutDate) = @y
            ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
            ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}
          GROUP BY MONTH(b.CheckOutDate)
        )
        SELECT m, rev FROM X`;
      const rs = await pool.request().input('y', sql.Int, year).query(sqlText);
      rows = rs.recordset || [];
      const bookingsTotal = (rows || []).reduce((s, r) => s + Number(r.rev || 0), 0);
      if (!bookingsTotal) {
        // Second fallback: derive by CheckInDate month
        const sqlAlt = `
          WITH X AS (
            SELECT MONTH(b.CheckInDate) AS m,
                   SUM(CAST(COALESCE(${hasBookingsFinalAmount ? 'b.FinalAmount' : 'b.TotalAmount'},0) AS DECIMAL(18,2))) AS rev
            FROM Bookings b
            WHERE YEAR(b.CheckInDate) = @y
              ${hasBookingsStatus ? "AND (COALESCE(b.Status, N'') COLLATE Vietnamese_CI_AI <> N'Deleted')" : ''}
              ${hasBookingsPaymentStatus ? "AND (COALESCE(b.PaymentStatus,N'') COLLATE Vietnamese_CI_AI NOT IN (N'Canceled', N'Cancel', N'Huy', N'Hủy'))" : ''}
            GROUP BY MONTH(b.CheckInDate)
          )
          SELECT m, rev FROM X`;
        const rsAlt = await pool.request().input('y', sql.Int, year).query(sqlAlt);
        rows = rsAlt.recordset || [];
      }
    }

    // Ensure 12 months output
    const byMonth = new Map(rows.map(r => [Number(r.m), Number(r.rev || 0)]));
    const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, revenue: byMonth.get(i + 1) || 0 }));
    res.json({ year, months });
  } catch (err) {
    console.error('reports monthly error:', err);
    res.status(500).json({ message: 'Lỗi máy chủ khi lấy doanh thu theo tháng' });
  }
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
