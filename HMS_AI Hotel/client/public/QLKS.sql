-- Bảng Roles
CREATE TABLE Roles (
    id INT IDENTITY(1,1) PRIMARY KEY,
    name NVARCHAR(50) NOT NULL,
    description NVARCHAR(255) NULL
);

-- Bảng Users
CREATE TABLE Users (
    id INT IDENTITY(1,1) PRIMARY KEY,
    email NVARCHAR(100) NOT NULL,
    password NVARCHAR(255) NOT NULL,
    phone NVARCHAR(50) NULL,
    address NVARCHAR(255) NULL,
    avatar NVARCHAR(MAX) NULL,
    name NVARCHAR(50) NOT NULL,
    date_of_birth DATE NULL,
    country NVARCHAR(50) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL,
    roleId INT NULL FOREIGN KEY REFERENCES Roles(id),
    verificationCode NVARCHAR(10) NULL,
    verificationCodeExpiresAt DATETIME2 NULL,
    isVerified BIT NOT NULL DEFAULT 0
);

-- Bảng Hotels
CREATE TABLE Hotels (
    id INT IDENTITY(1,1) PRIMARY KEY,
    name NVARCHAR(100) NOT NULL,
    address NVARCHAR(255) NOT NULL,
    city NVARCHAR(60) NOT NULL,
    country NVARCHAR(60) NOT NULL,
    phone NVARCHAR(20) NULL,
    email NVARCHAR(100) NULL,
    rating DECIMAL(2,1) NULL,
    image NVARCHAR(255) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL
);

-- Bảng Room_Types
CREATE TABLE Room_Types (
    id INT IDENTITY(1,1) PRIMARY KEY,
    hotelId INT NOT NULL FOREIGN KEY REFERENCES Hotels(id),
    name NVARCHAR(60) NOT NULL,
    description NVARCHAR(MAX) NULL,
    basePrice DECIMAL(10,2) NOT NULL,
    maxAdults INT NOT NULL,
    maxChildren INT NOT NULL,
    image NVARCHAR(255) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL
);

-- Bảng Rooms
CREATE TABLE Rooms (
    id INT IDENTITY(1,1) PRIMARY KEY,
    hotelId INT NOT NULL FOREIGN KEY REFERENCES Hotels(id),
    roomTypeId INT NOT NULL FOREIGN KEY REFERENCES Room_Types(id),
    roomNumber NVARCHAR(20) NOT NULL,
    floor INT NULL,
    status NVARCHAR(20) NOT NULL,
    image NVARCHAR(255) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL,
    description NVARCHAR(255) NULL
);

-- Bảng Amenities
CREATE TABLE Amenities (
    id INT IDENTITY(1,1) PRIMARY KEY,
    name NVARCHAR(60) NOT NULL,
    icon NVARCHAR(100) NULL,
    image NVARCHAR(255) NULL,
    description NVARCHAR(255) NULL
);

-- Bảng Room_Amenities
CREATE TABLE Room_Amenities (
    roomTypeId INT NOT NULL FOREIGN KEY REFERENCES Room_Types(id),
    amenityId INT NOT NULL FOREIGN KEY REFERENCES Amenities(id),
    isIncluded BIT NOT NULL DEFAULT 0,
    PRIMARY KEY (roomTypeId, amenityId)
);

-- Bảng Bookings
CREATE TABLE Bookings (
    id INT IDENTITY(1,1) PRIMARY KEY,
    userId INT NOT NULL FOREIGN KEY REFERENCES Users(id),
    hotelId INT NOT NULL FOREIGN KEY REFERENCES Hotels(id),
    roomTypeId INT NOT NULL FOREIGN KEY REFERENCES Room_Types(id),
    roomId INT NULL FOREIGN KEY REFERENCES Rooms(id),
    checkInDate DATE NOT NULL,
    checkOutDate DATE NOT NULL,
    adults INT NOT NULL,
    children INT NULL,
    status NVARCHAR(20) NOT NULL,
    totalAmount DECIMAL(10,2) NOT NULL,
    paymentStatus NVARCHAR(20) NOT NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL
);

-- Bảng Payments
CREATE TABLE Payments (
    id INT IDENTITY(1,1) PRIMARY KEY,
    bookingId INT NOT NULL FOREIGN KEY REFERENCES Bookings(id),
    userId INT NOT NULL FOREIGN KEY REFERENCES Users(id),
    amount DECIMAL(10,2) NOT NULL,
    method NVARCHAR(30) NOT NULL,
    status NVARCHAR(20) NOT NULL,
    orderId NVARCHAR(50) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL
);

-- Bảng Stays
CREATE TABLE Stays (
    id INT IDENTITY(1,1) PRIMARY KEY,
    bookingId INT NOT NULL FOREIGN KEY REFERENCES Bookings(id),
    roomId INT NOT NULL FOREIGN KEY REFERENCES Rooms(id),
    actualCheckIn DATETIME2 NULL,
    actualCheckOut DATETIME2 NULL,
    note NVARCHAR(MAX) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL
);

-- Bảng Reviews
CREATE TABLE Reviews (
    id INT IDENTITY(1,1) PRIMARY KEY,
    bookingId INT NOT NULL FOREIGN KEY REFERENCES Bookings(id),
    userId INT NOT NULL FOREIGN KEY REFERENCES Users(id),
    rating INT NOT NULL,
    comment NVARCHAR(MAX) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME()
);

-- Bảng Chatbot_Sessions
CREATE TABLE Chatbot_Sessions (
    id INT IDENTITY(1,1) PRIMARY KEY,
    userId INT NULL FOREIGN KEY REFERENCES Users(id),
    startedAt DATETIME2 NOT NULL,
    endedAt DATETIME2 NULL,
    channel NVARCHAR(20) NOT NULL
);

-- Bảng Chatbot_Messages
CREATE TABLE Chatbot_Messages (
    id INT IDENTITY(1,1) PRIMARY KEY,
    sessionId INT NOT NULL FOREIGN KEY REFERENCES Chatbot_Sessions(id),
    sender NVARCHAR(10) NOT NULL,
    message NVARCHAR(MAX) NOT NULL,
    intent NVARCHAR(50) NULL,
    confidence DECIMAL(3,2) NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME()
);

-- Bảng Notifications
CREATE TABLE Notifications (
    id INT IDENTITY(1,1) PRIMARY KEY,
    userId INT NOT NULL FOREIGN KEY REFERENCES Users(id),
    title NVARCHAR(100) NOT NULL,
    message NVARCHAR(255) NOT NULL,
    type NVARCHAR(20) NOT NULL,
    sentAt DATETIME2 NOT NULL,
    isRead BIT NOT NULL DEFAULT 0
);

-- Bảng Promotions
CREATE TABLE Promotions (
    id INT IDENTITY(1,1) PRIMARY KEY,
    code NVARCHAR(30) NOT NULL UNIQUE,
    description NVARCHAR(255) NULL,
    discountType NVARCHAR(10) NOT NULL,
    discountValue DECIMAL(10,2) NOT NULL,
    startDate DATETIME2 NOT NULL,
    endDate DATETIME2 NOT NULL,
    minOrderAmount DECIMAL(10,2) NULL,
    maxDiscount DECIMAL(10,2) NULL,
    isActive BIT NOT NULL DEFAULT 1,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updatedAt DATETIME2 NULL,
    createdBy INT NULL FOREIGN KEY REFERENCES Users(id)
);

-- Bảng Blacklisted_Tokens
CREATE TABLE Blacklisted_Tokens (
    id INT IDENTITY(1,1) PRIMARY KEY,
    userId INT NOT NULL FOREIGN KEY REFERENCES Users(id),
    token NVARCHAR(MAX) NOT NULL,
    createdAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    expiresAt DATETIME2 NOT NULL
);

SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRAN;

-- 1) Hotels
IF NOT EXISTS (SELECT 1 FROM Hotels WHERE Name = 'HSM Hotel HaNoi')
INSERT INTO Hotels (Name, Address, City, Country, Phone, Email, Rating)
VALUES ('HSM Hotel Hanoi', '123 Pho Hue', 'Hanoi', 'Vietnam', '01234567890', 'info@sunrisehanoi.vn', 4.3);

IF NOT EXISTS (SELECT 1 FROM Hotels WHERE Name = 'Saigon HSM Hotel')
INSERT INTO Hotels (Name, Address, City, Country, Phone, Email, Rating)
VALUES ('Saigon HSM Hotel', '45 Nguyen Hue', 'Ho Chi Minh City', 'Vietnam', '01234567890', 'hello@saigonriverside.vn', 4.6);

IF NOT EXISTS (SELECT 1 FROM Hotels WHERE Name = 'Da Nang HSM Hotel')
INSERT INTO Hotels (Name, Address, City, Country, Phone, Email, Rating)
VALUES ('Da Nang HSM Hotel', '8 Vo Nguyen Giap', 'Da Nang', 'Vietnam', '01234567890', 'stay@dnbeachresort.vn', 4.8);

DECLARE @HanoiId INT = (SELECT Id FROM Hotels WHERE Name = 'HSM Hotel HaNoi');
DECLARE @SaigonId INT = (SELECT Id FROM Hotels WHERE Name = 'Saigon HSM Hotel');
DECLARE @DaNangId INT = (SELECT Id FROM Hotels WHERE Name = 'Da Nang HSM Hotel');

-- 2) Amenities
;WITH src(Name, Icon, Description) AS (
    SELECT * FROM (VALUES
        ('Wi-Fi', NULL, 'High-speed wireless internet'),
        ('Air Conditioning', NULL, 'Room air conditioning'),
        ('Television', NULL, 'Flat-screen TV'),
        ('Mini Bar', NULL, 'In-room mini bar'),
        ('Sea View', NULL, 'View to the sea'),
        ('City View', NULL, 'City view'),
        ('Breakfast', NULL, 'Daily breakfast'),
        ('Parking', NULL, 'On-site parking'),
        ('Swimming Pool', NULL, 'Outdoor/indoor pool'),
        ('Gym', NULL, 'Fitness center'),
        ('Spa', NULL, 'Spa services'),
        ('Airport Shuttle', NULL, 'Airport transfer'),
        ('Room Service', NULL, '24/7 room service'),
        ('Laundry', NULL, 'Laundry service'),
        ('Coffee Maker', NULL, 'Coffee/tea maker'),
        ('Safe Box', NULL, 'In-room safe'),
        ('Balcony', NULL, 'Private balcony'),
        ('Bathtub', NULL, 'Bathtub'),
        ('Kitchenette', NULL, 'Small kitchen'),
        ('Desk', NULL, 'Work desk')
    ) v(Name, Icon, Description)
)
INSERT INTO Amenities (Name, Icon, Description)
SELECT s.Name, s.Icon, s.Description
FROM src s
WHERE NOT EXISTS (SELECT 1 FROM Amenities a WHERE a.Name = s.Name);

SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRAN;

-- Room_Types
;WITH src(HotelName, Name, Description, BasePrice, MaxAdults, MaxChildren) AS (
    SELECT * FROM (VALUES
        ('HSM Hotel Hanoi', 'Standard', 'Phòng tiêu chuẩn', 750000.00, 2, 1),
        ('HSM Hotel Hanoi', 'Deluxe',   'Phòng cao cấp',     1100000.00, 2, 1),
        ('HSM Hotel Hanoi', 'Suite',    'Phòng suite rộng rãi', 2200000.00, 3, 2),

        ('Sagon HSM Hotel', 'Superior','Phòng superior',  900000.00, 2, 1),
        ('Sagon HSM Hotel', 'Deluxe',  'Phòng deluxe',   1400000.00, 2, 1),
        ('Sagon HSM Hotel', 'Family',  'Phòng gia đình', 2000000.00, 3, 2),

        ('Da Nang HSM Hotel', 'Garden Villa',     'Biệt thự vườn',       2500000.00, 4, 2),
        ('Da Nang HSM Hotel', 'Ocean View Suite', 'Suite hướng biển',    3000000.00, 3, 2),
        ('Da Nang HSM Hotel', 'Bungalow',         'Bungalow riêng tư',   1800000.00, 2, 1)
    ) v(HotelName, Name, Description, BasePrice, MaxAdults, MaxChildren)
)
INSERT INTO Room_Types (HotelId, Name, Description, BasePrice, MaxAdults, MaxChildren)
SELECT h.Id, s.Name, s.Description, s.BasePrice, s.MaxAdults, s.MaxChildren
FROM src s
JOIN Hotels h ON h.Name = s.HotelName
WHERE NOT EXISTS (
    SELECT 1 FROM Room_Types t WHERE t.HotelId = h.Id AND t.Name = s.Name
);

-- Rooms
;WITH src(HotelName, RoomTypeName, RoomNumber, Floor, Status) AS (
    SELECT * FROM (VALUES
        -- Hanoi
        ('HSM Hotel Hanoi','Standard','101',1,'Available'),
        ('HSM Hotel Hanoi','Standard','102',1,'Occupied'),
        ('HSM Hotel Hanoi','Standard','103',1,'Maintenance'),
        ('HSM Hotel Hanoi','Deluxe','201',2,'Available'),
        ('HSM Hotel Hanoi','Deluxe','202',2,'Cleaning'),
        ('HSM Hotel Hanoi','Suite','203',2,'Available'),

        -- Sagon
        ('Sagon HSM Hotel','Superior','301',3,'Available'),
        ('Sagon HSM Hotel','Superior','302',3,'Occupied'),
        ('Sagon HSM Hotel','Superior','303',3,'Available'),
        ('Sagon HSM Hotel','Deluxe','401',4,'Available'),
        ('Sagon HSM Hotel','Deluxe','402',4,'Cleaning'),
        ('Sagon HSM Hotel','Family','403',4,'Available'),

        -- Da Nang (villa/bungalow không tầng)
        ('Da Nang HSM Hotel','Garden Villa','V01',NULL,'Available'),
        ('Da Nang HSM Hotel','Garden Villa','V02',NULL,'Occupied'),
        ('Da Nang HSM Hotel','Garden Villa','V03',NULL,'Maintenance'),
        ('Da Nang HSM Hotel','Ocean View Suite','S01',NULL,'Available'),
        ('Da Nang HSM Hotel','Ocean View Suite','S02',NULL,'Cleaning'),
        ('Da Nang HSM Hotel','Bungalow','B01',NULL,'Available')
    ) v(HotelName, RoomTypeName, RoomNumber, Floor, Status)
)
INSERT INTO Rooms (HotelId, RoomTypeId, RoomNumber, Floor, Status)
SELECT h.Id, rt.Id, s.RoomNumber, s.Floor, s.Status
FROM src s
JOIN Hotels h ON h.Name = s.HotelName
JOIN Room_Types rt ON rt.HotelId = h.Id AND rt.Name = s.RoomTypeName
WHERE NOT EXISTS (
    SELECT 1 FROM Rooms r WHERE r.HotelId = h.Id AND r.RoomNumber = s.RoomNumber
);

-- Room_Amenities
;WITH src(HotelName, RoomTypeName, AmenityName, IsIncluded) AS (
    SELECT * FROM (VALUES
        -- Hanoi - Standard
        ('HSM Hotel Hanoi','Standard','Wi-Fi',1),
        ('HSM Hotel Hanoi','Standard','Air Conditioning',1),
        ('HSM Hotel Hanoi','Standard','Television',1),
        ('HSM Hotel Hanoi','Standard','Safe Box',1),
        ('HSM Hotel Hanoi','Standard','City View',1),
        ('HSM Hotel Hanoi','Standard','Desk',1),
        ('HSM Hotel Hanoi','Standard','Mini Bar',0),
        ('HSM Hotel Hanoi','Standard','Breakfast',0),
        ('HSM Hotel Hanoi','Standard','Coffee Maker',0),
        -- Hanoi - Deluxe
        ('HSM Hotel Hanoi','Deluxe','Wi-Fi',1),
        ('HSM Hotel Hanoi','Deluxe','Air Conditioning',1),
        ('HSM Hotel Hanoi','Deluxe','Television',1),
        ('HSM Hotel Hanoi','Deluxe','Safe Box',1),
        ('HSM Hotel Hanoi','Deluxe','City View',1),
        ('HSM Hotel Hanoi','Deluxe','Breakfast',1),
        ('HSM Hotel Hanoi','Deluxe','Mini Bar',1),
        ('HSM Hotel Hanoi','Deluxe','Coffee Maker',1),
        ('HSM Hotel Hanoi','Deluxe','Desk',1),
        ('HSM Hotel Hanoi','Deluxe','Bathtub',1),
        -- Hanoi - Suite
        ('HSM Hotel Hanoi','Suite','Wi-Fi',1),
        ('HSM Hotel Hanoi','Suite','Air Conditioning',1),
        ('HSM Hotel Hanoi','Suite','Television',1),
        ('HSM Hotel Hanoi','Suite','Safe Box',1),
        ('HSM Hotel Hanoi','Suite','Breakfast',1),
        ('HSM Hotel Hanoi','Suite','Mini Bar',1),
        ('HSM Hotel Hanoi','Suite','Coffee Maker',1),
        ('HSM Hotel Hanoi','Suite','Desk',1),
        ('HSM Hotel Hanoi','Suite','Bathtub',1),
        ('HSM Hotel Hanoi','Suite','Balcony',1),
        ('HSM Hotel Hanoi','Suite','City View',1),
        -- Sagon - Superior
        ('Sagon HSM Hotel','Superior','Wi-Fi',1),
        ('Sagon HSM Hotel','Superior','Air Conditioning',1),
        ('Sagon HSM Hotel','Superior','Television',1),
        ('Sagon HSM Hotel','Superior','Safe Box',1),
        ('Sagon HSM Hotel','Superior','City View',1),
        ('Sagon HSM Hotel','Superior','Desk',1),
        ('Sagon HSM Hotel','Superior','Breakfast',0),
        ('Sagon HSM Hotel','Superior','Mini Bar',0),
        -- Sagon - Deluxe
        ('Sagon HSM Hotel','Deluxe','Wi-Fi',1),
        ('Sagon HSM Hotel','Deluxe','Air Conditioning',1),
        ('Sagon HSM Hotel','Deluxe','Television',1),
        ('Sagon HSM Hotel','Deluxe','Safe Box',1),
        ('Sagon HSM Hotel','Deluxe','Breakfast',1),
        ('Sagon HSM Hotel','Deluxe','Mini Bar',1),
        ('Sagon HSM Hotel','Deluxe','Coffee Maker',1),
        ('Sagon HSM Hotel','Deluxe','Desk',1),
        ('Sagon HSM Hotel','Deluxe','Bathtub',1),
        ('Sagon HSM Hotel','Deluxe','City View',1),
        -- Sagon - Family
        ('Sagon HSM Hotel','Family','Wi-Fi',1),
        ('Sagon HSM Hotel','Family','Air Conditioning',1),
        ('Sagon HSM Hotel','Family','Television',1),
        ('Sagon HSM Hotel','Family','Safe Box',1),
        ('Sagon HSM Hotel','Family','Breakfast',1),
        ('Sagon HSM Hotel','Family','Mini Bar',1),
        ('Sagon HSM Hotel','Family','Coffee Maker',1),
        ('Sagon HSM Hotel','Family','Desk',1),
        ('Sagon HSM Hotel','Family','Bathtub',1),
        -- Da Nang - Garden Villa
        ('Da Nang HSM Hotel','Garden Villa','Wi-Fi',1),
        ('Da Nang HSM Hotel','Garden Villa','Air Conditioning',1),
        ('Da Nang HSM Hotel','Garden Villa','Television',1),
        ('Da Nang HSM Hotel','Garden Villa','Safe Box',1),
        ('Da Nang HSM Hotel','Garden Villa','Breakfast',1),
        ('Da Nang HSM Hotel','Garden Villa','Mini Bar',1),
        ('Da Nang HSM Hotel','Garden Villa','Coffee Maker',1),
        ('Da Nang HSM Hotel','Garden Villa','Desk',1),
        ('Da Nang HSM Hotel','Garden Villa','Bathtub',1),
        ('Da Nang HSM Hotel','Garden Villa','Balcony',1),
        ('Da Nang HSM Hotel','Garden Villa','City View',1),
        -- Da Nang - Ocean View Suite
        ('Da Nang HSM Hotel','Ocean View Suite','Wi-Fi',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Air Conditioning',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Television',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Safe Box',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Breakfast',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Mini Bar',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Coffee Maker',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Desk',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Bathtub',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Balcony',1),
        ('Da Nang HSM Hotel','Ocean View Suite','Sea View',1),
        -- Da Nang - Bungalow
        ('Da Nang HSM Hotel','Bungalow','Wi-Fi',1),
        ('Da Nang HSM Hotel','Bungalow','Air Conditioning',1),
        ('Da Nang HSM Hotel','Bungalow','Television',1),
        ('Da Nang HSM Hotel','Bungalow','Safe Box',1),
        ('Da Nang HSM Hotel','Bungalow','Breakfast',0),
        ('Da Nang HSM Hotel','Bungalow','Mini Bar',0),
        ('Da Nang HSM Hotel','Bungalow','Coffee Maker',1),
        ('Da Nang HSM Hotel','Bungalow','Desk',1),
        ('Da Nang HSM Hotel','Bungalow','Balcony',1)
    ) v(HotelName, RoomTypeName, AmenityName, IsIncluded)
)
INSERT INTO Room_Amenities (RoomTypeId, AmenityId, IsIncluded)
SELECT rt.Id, a.Id, s.IsIncluded
FROM src s
JOIN Hotels h ON h.Name = s.HotelName
JOIN Room_Types rt ON rt.HotelId = h.Id AND rt.Name = s.RoomTypeName
JOIN Amenities a ON a.Name = s.AmenityName
WHERE NOT EXISTS (
    SELECT 1 FROM Room_Amenities ra
    WHERE ra.RoomTypeId = rt.Id AND ra.AmenityId = a.Id
);
