-- 161_epcrm_client.sql — new demo client EPCRM (Electronic Paradise, 29 electronics showrooms).
--
-- Creates database [EPCRM] as a copy of [OSG] (schema up to 160, every menu, lookups,
-- 1 office, 2 users, no records), then sets it up as Electronic Paradise:
--   * OSG's records go (visiting cards, notifications, sessions, presence days, logs);
--   * offices: Head Office (1) -> Delhi (2) / Uttar Pradesh (3) / Haryana (4) -> the 29
--     showrooms (11..39), names and areas as listed on electronicparadise.in;
--   * no attendance: Attendance report + Work calendar menus go, NotifyNotSignedIn = 0,
--     everyone PresenceExempt. (Attendance is a separate product.)
--   * roles: Owner/Admin stay; new Store Manager (own showroom), Salesperson (own leads,
--     showroom customers), Call Centre (every showroom); OSG's other roles go;
--   * users (all the same demo password, kept in backend/.env.live EPCRM_PASSWORD):
--       Super (Owner) · callcentre · <store>.mgr x29 (the showroom managers' names)
--       · rohini/rajouri/ambedkarroad .sales1/.sales2;
--   * lookups for a shop: product categories (TV, AC, ...), lead sources (+ WhatsApp,
--     Instagram, Facebook, IVR), complaint categories (Installation, Repair, ...);
--   * products: their 58 Samsung TV models with price (EPCRM price list v2, 2026-12-01);
--   * Central: company code EPCRM, ECRM_ADMIN + ECRM_EMP -> https://shadowcodes.in/EPCRM
-- The bcrypt hash is in the applied copy only — never commit this file with it.
-- [OSG] is only read (BACKUP ... COPY_ONLY).
--
-- Run ONCE, against master:
--   sqlcmd ... -d master -C -b -I -i sql/161_epcrm_client.sql
-- Re-running is safe: the restore is skipped if EPCRM exists, every later step is
-- guarded. To start over: DROP DATABASE [EPCRM], then run again.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF DB_ID(N'EPCRM') IS NOT NULL
BEGIN
    RAISERROR(N'EPCRM already exists - nothing restored.', 10, 1);
END
ELSE
BEGIN
    BACKUP DATABASE [OSG] TO DISK = N'OSG_for_EPCRM.bak'
        WITH COPY_ONLY, INIT, FORMAT;

    RESTORE DATABASE [EPCRM] FROM DISK = N'OSG_for_EPCRM.bak'
        WITH MOVE N'SolarCRM'     TO N'C:\Program Files\Microsoft SQL Server\MSSQL15.MSSQLSERVER\MSSQL\DATA\EPCRM.mdf',
             MOVE N'SolarCRM_log' TO N'C:\Program Files\Microsoft SQL Server\MSSQL15.MSSQLSERVER\MSSQL\DATA\EPCRM_log.ldf',
             RECOVERY;

    ALTER DATABASE [EPCRM] MODIFY FILE (NAME = N'SolarCRM',     NEWNAME = N'EPCRM');
    ALTER DATABASE [EPCRM] MODIFY FILE (NAME = N'SolarCRM_log', NEWNAME = N'EPCRM_log');
END
GO

USE [EPCRM];
GO
IF DB_NAME() <> N'EPCRM'
BEGIN
    RAISERROR(N'161: not on EPCRM - nothing changed.', 16, 1);
    SET NOEXEC ON;
END
GO

SET XACT_ABORT ON;
BEGIN TRAN;

-- OSG's records.
DELETE FROM dbo.tblVisitingCard;
DELETE FROM dbo.tblNotifications;
DELETE FROM dbo.tblUserSession;
DELETE FROM dbo.tblPresenceDay;
DELETE FROM dbo.tblActivityLog;
DELETE FROM dbo.tblAccessModelBackup;

-- No attendance.
DELETE FROM dbo.tblGroupAccess WHERE MenuId IN (SELECT Id FROM dbo.tblMenu WHERE Route IN ('/reports/attendance', '/settings/work-calendar'));
DELETE FROM dbo.tblMenu WHERE Route IN ('/reports/attendance', '/settings/work-calendar');
UPDATE dbo.tblCompanySetting SET NotifyNotSignedIn = 0, UpdatedAt = GETDATE();

-- Offices: Head Office -> region -> showroom.
UPDATE dbo.tblBranch SET BranchName = 'EP Head Office', Address = 'Delhi', ParentId = NULL, IsActive = 1 WHERE Id = 1;

DECLARE @Office TABLE (Id BIGINT PRIMARY KEY, Name VARCHAR(50), Addr VARCHAR(50), ParentId BIGINT, Slug VARCHAR(30), Mgr VARCHAR(100));
INSERT INTO @Office (Id, Name, Addr, ParentId, Slug, Mgr) VALUES
 ( 2, 'Delhi',                               'Delhi',                                       1, NULL, NULL),
 ( 3, 'Uttar Pradesh',                       'Uttar Pradesh',                               1, NULL, NULL),
 ( 4, 'Haryana',                             'Haryana',                                     1, NULL, NULL),
 (11, 'EP Ashok Vihar',                      'Ashok Vihar Phase II, Delhi 110052',          2, 'ashokvihar',    'Mahender Singh Kathait'),
 (12, 'EP Green Park - Yusuf Sarai',         'Yusuf Sarai, Green Park, Delhi 110016',       2, 'yusufsarai',    'Dheeraj Bhatia'),
 (13, 'EP Dwarka',                           'Dwarka, Delhi 110075',                        2, 'dwarka',        'Sameer Nayyar'),
 (14, 'EP Janakpuri - B-1/2',                'B-1/2, Janakpuri, Delhi 110058',              2, 'janakpurib12',  'Deep Narain Tiwari'),
 (15, 'EP Hari Nagar - Jail Road',           'Jail Road, Hari Nagar, Delhi 110058',         2, 'jailroad',      'Arvind Kumar'),
 (16, 'EP Kanti Nagar Extension',            'Kanti Nagar Extn, Shahdara, Delhi 110051',    2, 'kantinagar',    'Anuj Kumar'),
 (17, 'EP Lajpat Nagar',                     'Lajpat Nagar, Delhi 110024',                  2, 'lajpatnagar',   'Ram Babu Soni'),
 (18, 'EP Janakpuri - DDA Complex',          'DDA Comm. Complex, Janakpuri, Delhi 110058',  2, 'janakpuridda',  'Surinder Pal Singh'),
 (19, 'EP Najafgarh',                        'Maksudabad Colony, Najafgarh, Delhi 110043',  2, 'najafgarh',     'Surender Soni'),
 (20, 'EP Narela',                           'Railway Road, Narela, Delhi 110040',          2, 'narela',        'Jaskirat Singh'),
 (21, 'EP Pitampura - Vaishali',             'Vaishali, Pitampura, Delhi 110034',           2, 'pitampura',     'Haribansh Kumar'),
 (22, 'EP Preet Vihar',                      'C-52, Preet Vihar, Delhi 110092',             2, 'preetvihar',    'Gopi Nath Giri'),
 (23, 'EP Preet Vihar 2',                    'Preet Vihar, Delhi 110092',                   2, 'preetvihar2',   'Manoj Kurra'),
 (24, 'EP Paschim Vihar',                    'Paschim Vihar, Delhi 110063',                 2, 'paschimvihar',  'Alok Chandra'),
 (25, 'EP Rohini',                           'Rohini, Delhi 110085',                        2, 'rohini',        'Gaurav Juneja'),
 (26, 'EP Rajouri Garden',                   'Rajouri Garden, Delhi 110027',                2, 'rajouri',       'Harpreet Singh'),
 (27, 'EP Ramphal Chowk - Dwarka Sec 7',     'Ramphal Chowk, Dwarka Sec 7, Delhi 110075',   2, 'ramphal',       'Manoj Kumar'),
 (28, 'EP Uttam Nagar',                      'Najafgarh Road, Uttam Nagar, Delhi 110059',   2, 'uttamnagar',    'Jatinder Khemani'),
 (29, 'EP Laxmi Nagar - Vikas Marg',         'Vikas Marg, Laxmi Nagar, Delhi 110092',       2, 'vikasmarg',     'Brij Mohan'),
 (30, 'EP Ghaziabad - Ambedkar Road',        'Ambedkar Road, Ghaziabad 201001',             3, 'ambedkarroad',  'Deepak Kumar'),
 (31, 'EP Indirapuram - Orange County',      'Orange County, Indirapuram 201014',           3, 'indirapuram',   'Ajay Kumar Jain'),
 (32, 'EP Greater Noida West - Galaxy Plaza','Galaxy Plaza, Sec 4, Gr. Noida West 201318',  3, 'noidawest',     'Harish Verma'),
 (33, 'EP Raj Nagar - District Centre',      'RDC, Raj Nagar, Ghaziabad 201002',            3, 'rajnagar',      'Nitin Sikka'),
 (34, 'EP Saharanpur',                       'Saharanpur 247001',                           3, 'saharanpur',    'Mani Goel'),
 (35, 'EP Karnal',                           'Kunjpura Road, Karnal 132001',                4, 'karnal',        'Himanshu Dudeja'),
 (36, 'EP Panipat',                          'G.T. Road, Panipat 132103',                   4, 'panipat',       'Rishi Vohra'),
 (37, 'EP Rohtak',                           'Rohtak 124001',                               4, 'rohtak',        'Sanjay'),
 (38, 'EP Sonipat',                          'Sonipat 131001',                              4, 'sonipat',       'Manpreet Singh'),
 (39, 'EP Yamunanagar',                      'Jagadhri Road, Yamunanagar 135001',           4, 'yamunanagar',   'Rohit Syall');

INSERT INTO dbo.tblBranch (Id, BranchName, Address, ParentId, IsActive)
SELECT o.Id, o.Name, o.Addr, o.ParentId, 1 FROM @Office o
WHERE NOT EXISTS (SELECT 1 FROM dbo.tblBranch b WHERE b.Id = o.Id);

-- Roles.
DECLARE @Owner INT = (SELECT Id FROM dbo.tblUserGroups WHERE Name = N'Owner' AND IsAdmin = 1);

IF NOT EXISTS (SELECT 1 FROM dbo.tblUserGroups WHERE Name = N'Store Manager')
    INSERT INTO dbo.tblUserGroups (Name, Description, IsActive, CompId, BranchId, CreatedDate, HierarchyLevel, IsAdmin, CanSeeSensitive)
    VALUES (N'Store Manager', N'Runs one showroom: its leads, customers, complaints and staff', 1, 1, 1, GETDATE(), 3, 0, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.tblUserGroups WHERE Name = N'Salesperson')
    INSERT INTO dbo.tblUserGroups (Name, Description, IsActive, CompId, BranchId, CreatedDate, HierarchyLevel, IsAdmin, CanSeeSensitive)
    VALUES (N'Salesperson', N'Serves walk-ins; keeps the leads they bring in', 1, 1, 1, GETDATE(), 5, 0, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.tblUserGroups WHERE Name = N'Call Centre')
    INSERT INTO dbo.tblUserGroups (Name, Description, IsActive, CompId, BranchId, CreatedDate, HierarchyLevel, IsAdmin, CanSeeSensitive)
    VALUES (N'Call Centre', N'Takes calls for every showroom: leads, customers, complaints', 1, 1, 1, GETDATE(), 4, 0, 0);

DECLARE @Mgr   INT = (SELECT Id FROM dbo.tblUserGroups WHERE Name = N'Store Manager');
DECLARE @Sales INT = (SELECT Id FROM dbo.tblUserGroups WHERE Name = N'Salesperson');
DECLARE @CC    INT = (SELECT Id FROM dbo.tblUserGroups WHERE Name = N'Call Centre');

DELETE FROM dbo.tblGroupModule WHERE GroupId IN (@Mgr, @Sales, @CC);
INSERT INTO dbo.tblGroupModule (GroupId, Module, CanView, CanAdd, CanEdit, CanDelete, Reach) VALUES
 (@Mgr,   'leads',           1, 1, 1, 1, 'Office'),
 (@Mgr,   'customers',       1, 1, 1, 0, 'Office'),
 (@Mgr,   'complaints',      1, 1, 1, 0, 'Office'),
 (@Mgr,   'calling',         1, 1, 1, 0, NULL),
 (@Mgr,   'cards',           1, 1, 0, 1, 'Office'),
 (@Mgr,   'people',          1, 0, 0, 0, 'Office'),
 (@Mgr,   'sales_reports',   1, 0, 0, 0, NULL),
 (@Mgr,   'support_reports', 1, 0, 0, 0, NULL),
 (@Mgr,   'dashboard',       1, 0, 0, 0, NULL),
 (@Mgr,   'tasks',           1, 1, 1, 1, NULL),
 (@Sales, 'leads',           1, 1, 1, 0, 'Own'),
 (@Sales, 'customers',       1, 1, 1, 0, 'Office'),
 (@Sales, 'complaints',      1, 1, 0, 0, 'Own'),
 (@Sales, 'cards',           1, 1, 0, 1, 'Own'),
 (@Sales, 'dashboard',       1, 0, 0, 0, NULL),
 (@Sales, 'tasks',           1, 1, 1, 1, NULL),
 (@CC,    'leads',           1, 1, 1, 0, 'Company'),
 (@CC,    'customers',       1, 1, 1, 0, 'Company'),
 (@CC,    'complaints',      1, 1, 1, 0, 'Company'),
 (@CC,    'dashboard',       1, 0, 0, 0, NULL),
 (@CC,    'tasks',           1, 1, 1, 1, NULL);

-- Users. OSG's two are repurposed rather than deleted (FKs): 2 -> Super, 27 -> callcentre.
DECLARE @Pw VARCHAR(500) = '<bcrypt hash - applied 2026-12-01, not kept in the repo>';

UPDATE dbo.tblUser
SET Username = N'Super', FullName = N'Super', Email = NULL, Mobile = NULL, JobTitle = N'Owner',
    Password = @Pw, IsActive = 1, IsAdmin = 1, BranchId = 1, ReportsTo = NULL, PresenceExempt = 1
WHERE Id = 2;
DELETE FROM dbo.tblUserGroupMap WHERE UserId = 2;
INSERT INTO dbo.tblUserGroupMap (UserId, GroupId) VALUES (2, @Owner);

UPDATE dbo.tblUser
SET Username = N'callcentre', FullName = N'Call Centre Agent', Email = NULL, Mobile = NULL, JobTitle = N'Call Centre',
    Password = @Pw, IsActive = 1, IsAdmin = 0, BranchId = 1, ReportsTo = 2, PresenceExempt = 1
WHERE Id = 27;
DELETE FROM dbo.tblUserGroupMap WHERE UserId = 27;
INSERT INTO dbo.tblUserGroupMap (UserId, GroupId) VALUES (27, @CC);

-- A manager per showroom, reporting to Super.
INSERT INTO dbo.tblUser (Username, Password, IsActive, IsAdmin, FullName, JobTitle, CompId, BranchId, CreatedDate, ReportsTo, PresenceExempt)
SELECT o.Slug + '.mgr', @Pw, 1, 0, o.Mgr, 'Store Manager', 1, o.Id, GETDATE(), 2, 1
FROM @Office o
WHERE o.Slug IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblUser u WHERE u.Username = o.Slug + '.mgr');

INSERT INTO dbo.tblUserGroupMap (UserId, GroupId)
SELECT u.Id, @Mgr FROM dbo.tblUser u
WHERE u.Username LIKE '%.mgr' AND NOT EXISTS (SELECT 1 FROM dbo.tblUserGroupMap m WHERE m.UserId = u.Id);

-- Two salespeople in each of the three busiest showrooms, reporting to its manager.
INSERT INTO dbo.tblUser (Username, Password, IsActive, IsAdmin, FullName, JobTitle, CompId, BranchId, CreatedDate, ReportsTo, PresenceExempt)
SELECT o.Slug + '.sales' + CAST(n.n AS VARCHAR(1)), @Pw, 1, 0,
       REPLACE(o.Name, 'EP ', '') + ' Sales ' + CAST(n.n AS VARCHAR(1)), 'Salesperson', 1, o.Id, GETDATE(), m.Id, 1
FROM @Office o
CROSS JOIN (VALUES (1), (2)) n(n)
JOIN dbo.tblUser m ON m.Username = o.Slug + '.mgr'
WHERE o.Slug IN ('rohini', 'rajouri', 'ambedkarroad')
  AND NOT EXISTS (SELECT 1 FROM dbo.tblUser u WHERE u.Username = o.Slug + '.sales' + CAST(n.n AS VARCHAR(1)));

INSERT INTO dbo.tblUserGroupMap (UserId, GroupId)
SELECT u.Id, @Sales FROM dbo.tblUser u
WHERE u.Username LIKE '%.sales_' AND NOT EXISTS (SELECT 1 FROM dbo.tblUserGroupMap m WHERE m.UserId = u.Id);

-- OSG's roles, now held by nobody.
DECLARE @Gone TABLE (Id INT PRIMARY KEY);
INSERT INTO @Gone (Id)
SELECT g.Id FROM dbo.tblUserGroups g
WHERE g.IsAdmin = 0 AND g.Id NOT IN (@Mgr, @Sales, @CC)
  AND NOT EXISTS (SELECT 1 FROM dbo.tblUserGroupMap m WHERE m.GroupId = g.Id);
DELETE FROM dbo.tblGroupAccess WHERE GroupId IN (SELECT Id FROM @Gone);
DELETE FROM dbo.tblGroupModule WHERE GroupId IN (SELECT Id FROM @Gone);
DELETE FROM dbo.tblUserGroups  WHERE Id      IN (SELECT Id FROM @Gone);

-- Lookups for a shop. Existing rows are renamed (they may be referenced), new ones added.
UPDATE dbo.tblLookup SET Value = N'TV'           WHERE Kind = 'product_category' AND Value = N'General';
UPDATE dbo.tblLookup SET Value = N'Installation' WHERE Kind = 'ticket_category'  AND Value = N'General';
UPDATE dbo.tblLookup SET Value = N'Repair'       WHERE Kind = 'ticket_category'  AND Value = N'Technical';

DECLARE @Add TABLE (Kind VARCHAR(30), Value NVARCHAR(200), SortOrder INT);
INSERT INTO @Add (Kind, Value, SortOrder) VALUES
 ('product_category', N'AC', 2), ('product_category', N'Refrigerator', 3), ('product_category', N'Washing machine', 4),
 ('product_category', N'Water purifier', 5), ('product_category', N'Geyser', 6), ('product_category', N'Mobile', 7),
 ('product_category', N'Laptop', 8), ('product_category', N'Air cooler', 9), ('product_category', N'Kitchen', 10),
 ('lead_source', N'WhatsApp', 20), ('lead_source', N'Instagram', 21), ('lead_source', N'Facebook', 22), ('lead_source', N'IVR', 23),
 ('ticket_category', N'Delivery', 4), ('ticket_category', N'Warranty', 5), ('ticket_category', N'Other', 6),
 ('lost_reason', N'Out of stock', 6);
INSERT INTO dbo.tblLookup (CompId, Kind, Value, SortOrder, IsActive)
SELECT 1, a.Kind, a.Value, a.SortOrder, 1 FROM @Add a
WHERE NOT EXISTS (SELECT 1 FROM dbo.tblLookup l WHERE l.Kind = a.Kind AND l.Value = a.Value);

-- Products: EP's 58 Samsung TVs (price list v2, 2026-12-01).
DECLARE @TV INT = (SELECT TOP 1 Id FROM dbo.tblLookup WHERE Kind = 'product_category' AND Value = N'TV');
DECLARE @P TABLE (Code VARCHAR(50), Price DECIMAL(12,2));
INSERT INTO @P (Code, Price) VALUES
 ('UA32H4660FUXXL',18900),('UA32H4610FUXXL',18900),('UA43F5600FUXXL',28300),('43U7900H',33700),('UA43U8400HULXL',36400),
 ('UA43M71HAULXL',42700),('UA50U8300HULXL',44000),('55U7900H',46900),('UA50M70HAULXL',48800),('UA55U8300HULXL',51200),
 ('QA43QN70HAULXL',51500),('QA43LS03HEULXL',55500),('QA50QN70HAULXL',58100),('UA55M70HAULXL',59000),('UA55M80HAULXL',65300),
 ('65U7900H',65600),('UA65U8300HULXL',72200),('QA55QN70HAULXL',77200),('QA55LS03HEULXL',83900),('UA65M70HAULXL',85000),
 ('QA55QN80HAULXL',89600),('UA65M80HAULXL',95900),('UA75U8300HULXL',102200),('QA65QN70HAULXL',111400),('QA55S85HAELXL',112100),
 ('UA75M70HAULXL',113100),('QA48S90HAELXL',116600),('QA65QN80HAULXL',120400),('QA65LS03HEULXL',124000),('MRA55R85HAULXL',130500),
 ('QA55S90HAULXL',138400),('UA75M80HAULXL',140500),('QA65S85HAELXL',150900),('QA75QN70HAULXL',153700),('MRA65R85HAULXL',167500),
 ('QA55S95HXULXL',173500),('QA75QN80HAUXXL',181900),('QA65S90HAELXL',195100),('UA85U8300HULXL',197800),('UA85M70HAULXL',213600),
 ('MRA65R95HXUXXL',224000),('QA75LS03HEUXXL',224300),('QA65S95HXULXL',225800),('QA85QN70HAULXL',263700),('QA77S85HAELXL',305000),
 ('MRA75R85HAUXXL',308100),('QA77S90HAULXL',363100),('MRA85R85HAUXXL',376500),('UA98U9000HUXXL',400800),('QA77S95HXELXL',416600),
 ('QA83S90HAEXXL',438900),('UA100M90HUXXL',442600),('MRA75R95HXUXXL',471900),('QA83S95HXEXXL',496000),('QA100QN80HUXXL',516600),
 ('MRA100R85HUXXL',547700),('MRA85R95HXUXXL',629000),('MRA115MR95FXXL',2052800);
INSERT INTO dbo.tblProduct (CompId, Name, Code, CategoryId, UnitPrice, IsActive, CreatedBy, CreatedAt, HSNCode, TaxPct, Unit)
SELECT 1, N'Samsung TV ' + p.Code, p.Code, @TV, p.Price, 1, 2, GETDATE(), '8528', 18, 'Nos' FROM @P p
WHERE NOT EXISTS (SELECT 1 FROM dbo.tblProduct x WHERE x.Code = p.Code);

COMMIT;
GO
SET NOEXEC OFF;
GO

-- Central: company code EPCRM -> the EPCRM backend (web + phone app).
IF NOT EXISTS (SELECT 1 FROM PRDInfotech.dbo.tblCompURL WHERE CompCode = 'EPCRM' AND AppType IN ('ECRM_ADMIN', 'ECRM_EMP'))
    INSERT INTO PRDInfotech.dbo.tblCompURL
        (Company, Location, ActivationDate, IsActive, Ref, CompCode, AppType, BaseURL, LogoURL, PrimaryColor)
    VALUES
        ('Electronic Paradise', 'Delhi NCR', GETDATE(), 1, '', 'EPCRM', 'ECRM_ADMIN', 'https://shadowcodes.in/EPCRM', '', ''),
        ('Electronic Paradise', 'Delhi NCR', GETDATE(), 1, '', 'EPCRM', 'ECRM_EMP',   'https://shadowcodes.in/EPCRM', '', '');
GO

-- VERIFY AFTER APPLY:
-- SELECT name, state_desc FROM sys.databases WHERE name = 'EPCRM';                                   -- ONLINE
-- SELECT COUNT(*) FROM [EPCRM].dbo.tblBranch;                                                        -- 33 (HO + 3 regions + 29)
-- SELECT g.Name, COUNT(*) FROM [EPCRM].dbo.tblUser u JOIN [EPCRM].dbo.tblUserGroupMap m ON m.UserId = u.Id
--   JOIN [EPCRM].dbo.tblUserGroups g ON g.Id = m.GroupId GROUP BY g.Name;      -- Owner 1, Call Centre 1, Store Manager 29, Salesperson 6
-- SELECT COUNT(*) FROM [EPCRM].dbo.tblProduct;                                                       -- 58
-- SELECT COUNT(*) FROM [EPCRM].dbo.tblMenu WHERE Route IN ('/reports/attendance','/settings/work-calendar'); -- 0
-- SELECT CompCode, AppType, BaseURL FROM PRDInfotech.dbo.tblCompURL WHERE CompCode = 'EPCRM';       -- 2 rows
