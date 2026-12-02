-- ===========================================================================
-- 175 — Stores page + franchise ownership tag on offices (2026-12-02)
--
-- A store IS an office (tblBranch, Kind = 'store'); nothing new is invented.
--   §1 tblBranch.Ownership 'company' | 'franchise' (NOT NULL, default 'company').
--   §2 sp_SaveBranch + @Ownership (NULL = leave it; other callers unchanged).
--   §3 sp_FetchBranches returns Ownership (appended column).
--   §4 sp_FetchStores — the Stores page and its detail view. Every number comes
--      from the existing single definitions: stores in reach = fn_WalkInOffices
--      (the leads grant, as sp_WalkInToday), footfall / walk-ins / bills /
--      revenue = fn_FootfallDays (store-wide), open complaints = tickets at the
--      office whose status code is open / onhold. Nothing is recounted here.
--   §5 EPCRM only: top-level menu row "Stores" (/stores, module leads).
-- Additive and idempotent; safe on every client DB (needs 162 + 169 + 173_c).
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- ===========================================================================
-- §1 tblBranch.Ownership
-- ===========================================================================
IF COL_LENGTH('dbo.tblBranch', 'Ownership') IS NULL
    ALTER TABLE dbo.tblBranch ADD Ownership VARCHAR(10) NOT NULL
        CONSTRAINT DF_tblBranch_Ownership DEFAULT ('company') WITH VALUES;
GO
IF OBJECT_ID('dbo.CK_tblBranch_Ownership', 'C') IS NULL
    ALTER TABLE dbo.tblBranch ADD CONSTRAINT CK_tblBranch_Ownership CHECK (Ownership IN ('company', 'franchise'));
GO

-- ===========================================================================
-- §2 sp_SaveBranch + @Ownership — from its live (169) definition.
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 162: + @Kind, @Pincode, @StockCode (NULL leaves the column; '' clears Pincode / StockCode); @Address widened.
-- 169: + @Latitude, @Longitude (same rule: NULL leaves, '' clears; both or neither).
-- 175: + @Ownership (company | franchise; NULL leaves it, 'company' on insert).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveBranch
    @Id         BIGINT       = 0,
    @BranchName VARCHAR(50),
    @ParentId   BIGINT       = NULL,
    @Address    NVARCHAR(300) = NULL,  -- 162: was VARCHAR(50)
    @IsActive   BIT          = 1,
    @CompId     BIGINT,
    @Kind       VARCHAR(10)  = NULL,   -- 162: office | store | godown; NULL leaves it ('office' on insert)
    @Pincode    VARCHAR(6)   = NULL,   -- 162: NULL leaves it, '' clears
    @StockCode  VARCHAR(30)  = NULL,   -- 162: NULL leaves it, '' clears; stored trimmed + upper-case
    @Latitude   VARCHAR(20)  = NULL,   -- 169: NULL leaves it, '' clears; decimal degrees
    @Longitude  VARCHAR(20)  = NULL,   -- 169: NULL leaves it, '' clears; give both or neither
    @Ownership  VARCHAR(10)  = NULL    -- 175: company | franchise; NULL leaves it ('company' on insert)
AS
BEGIN
    SET NOCOUNT ON;
    SET @Id = ISNULL(@Id, 0);
    SET @BranchName = NULLIF(LTRIM(RTRIM(@BranchName)), '');
    IF @ParentId <= 0 SET @ParentId = NULL;
    SET @Kind      = NULLIF(LTRIM(RTRIM(@Kind)), '');                 -- 162
    SET @Pincode   = LTRIM(RTRIM(@Pincode));                          -- 162 ('' kept: it means clear)
    SET @StockCode = UPPER(LTRIM(RTRIM(@StockCode)));                 -- 162
    SET @Latitude  = LTRIM(RTRIM(@Latitude));                         -- 169 ('' kept: it means clear)
    SET @Longitude = LTRIM(RTRIM(@Longitude));                        -- 169
    SET @Ownership = NULLIF(LOWER(LTRIM(RTRIM(@Ownership))), '');     -- 175
    DECLARE @Lat DECIMAL(10,8) = TRY_CONVERT(DECIMAL(10,8), NULLIF(@Latitude, '')),
            @Lon DECIMAL(11,8) = TRY_CONVERT(DECIMAL(11,8), NULLIF(@Longitude, ''));   -- 169

    IF @BranchName IS NULL
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Office name is required' AS ResponseMess; RETURN; END
    IF @Kind IS NOT NULL AND @Kind NOT IN ('office', 'store', 'godown')                                   -- 162
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Office type must be office, store or godown' AS ResponseMess; RETURN; END
    IF @Ownership IS NOT NULL AND @Ownership NOT IN ('company', 'franchise')                              -- 175
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Ownership must be company or franchise' AS ResponseMess; RETURN; END
    IF @Pincode <> '' AND @Pincode NOT LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]'                            -- 162
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'PIN code must be 6 digits' AS ResponseMess; RETURN; END
    IF @StockCode <> '' AND EXISTS (SELECT 1 FROM dbo.tblBranch WHERE StockCode = @StockCode AND Id <> @Id)  -- 162
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Another office already has this stock code' AS ResponseMess; RETURN; END
    IF (@Latitude IS NULL AND @Longitude IS NOT NULL) OR (@Latitude IS NOT NULL AND @Longitude IS NULL)
       OR (@Latitude = '' AND @Longitude <> '') OR (@Latitude <> '' AND @Longitude = '')                  -- 169
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Give both latitude and longitude, or neither' AS ResponseMess; RETURN; END
    IF (@Latitude <> '' AND (@Lat IS NULL OR @Lat NOT BETWEEN -90 AND 90))
       OR (@Longitude <> '' AND (@Lon IS NULL OR @Lon NOT BETWEEN -180 AND 180))                          -- 169
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Latitude must be -90 to 90 and longitude -180 to 180' AS ResponseMess; RETURN; END
    IF @Id > 0 AND NOT EXISTS (SELECT 1 FROM dbo.tblBranch WHERE Id = @Id)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Office not found' AS ResponseMess; RETURN; END
    IF @ParentId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblBranch WHERE Id = @ParentId)
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Parent office not found' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.tblBranch WHERE BranchName = @BranchName AND Id <> @Id)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Another office already has this name' AS ResponseMess; RETURN; END

    -- No loops: walk up from the new parent; meeting @Id means it would sit under itself.
    IF @Id > 0 AND @ParentId IS NOT NULL
    BEGIN
        DECLARE @cur BIGINT = @ParentId, @hops INT = 0;
        WHILE @cur IS NOT NULL AND @hops < 32
        BEGIN
            IF @cur = @Id
            BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'An office cannot sit under itself or one of its own offices' AS ResponseMess; RETURN; END
            SET @cur = (SELECT ParentId FROM dbo.tblBranch WHERE Id = @cur);
            SET @hops += 1;
        END
    END

    IF @Id > 0 AND @IsActive = 0
       AND EXISTS (SELECT 1 FROM dbo.tblUser WHERE BranchId = @Id AND CompId = @CompId AND IsActive = 1)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Move or deactivate the people in this office first' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        IF @Id > 0
            UPDATE dbo.tblBranch SET BranchName = @BranchName, ParentId = @ParentId,
                   Address = @Address, IsActive = ISNULL(@IsActive, 1),
                   Kind      = ISNULL(@Kind, Kind),                                               -- 162
                   Pincode   = CASE WHEN @Pincode IS NULL THEN Pincode ELSE NULLIF(@Pincode, '') END,       -- 162
                   StockCode = CASE WHEN @StockCode IS NULL THEN StockCode ELSE NULLIF(@StockCode, '') END, -- 162
                   Latitude  = CASE WHEN @Latitude IS NULL THEN Latitude ELSE @Lat END,                    -- 169
                   Longitude = CASE WHEN @Longitude IS NULL THEN Longitude ELSE @Lon END,                  -- 169
                   Ownership = ISNULL(@Ownership, Ownership)                                               -- 175
            WHERE Id = @Id;
        ELSE
        BEGIN
            -- tblBranch.Id is not an identity column.
            SELECT @Id = ISNULL(MAX(Id), 0) + 1 FROM dbo.tblBranch WITH (UPDLOCK, HOLDLOCK);
            INSERT INTO dbo.tblBranch (Id, BranchName, Address, ParentId, IsActive, Kind, Pincode, StockCode, Latitude, Longitude, Ownership)   -- 162, 169, 175
            VALUES (@Id, @BranchName, @Address, @ParentId, 1, ISNULL(@Kind, 'office'), NULLIF(@Pincode, ''), NULLIF(@StockCode, ''), @Lat, @Lon,
                    ISNULL(@Ownership, 'company'));
        END
        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Office saved' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @Id AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ===========================================================================
-- §3 sp_FetchBranches + Ownership (appended; existing columns unchanged)
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_FetchBranches
AS
BEGIN
    SET NOCOUNT ON;
    SELECT b.Id, b.BranchName, b.ParentId, b.IsActive, b.Address,
           (SELECT COUNT(*) FROM dbo.tblUser u WHERE u.BranchId = b.Id AND u.IsActive = 1) AS PeopleCount,
           b.Kind, b.Pincode, b.StockCode, b.Latitude, b.Longitude,   -- 162
           b.Ownership                                                -- 175
    FROM dbo.tblBranch b
    WHERE b.Id IS NOT NULL
    ORDER BY b.BranchName;
END
GO

-- ===========================================================================
-- §4 sp_FetchStores
-- ---------------------------------------------------------------------------
-- @BranchId NULL: the Stores page — every active Kind = 'store' office in the
--   caller's walk-in reach (fn_WalkInOffices, i.e. the leads grant; nothing
--   without leads View).
-- @BranchId given: that one store (the detail view); not a store or out of
--   reach = RS1 empty (the API answers 404).
-- RS1 stores: BranchId, BranchName, ParentId, ParentName, Pincode, Address,
--   Latitude, Longitude, Ownership, Managers, StaffCount,
--   today: Footfall, WalkIns, DoorCount, CapturedPct, Bills, Revenue,
--   last 7 days (today included): Footfall7, WalkIns7, Bills7, Revenue7,
--   ConversionPct7, AvgBill7; OpenComplaints (status code open / onhold).
-- RS2 days: BranchId, Day, Footfall, WalkIns, Bills, Revenue — 7 rows per store,
--   oldest first, zero-filled.
-- RS3 team (only with @BranchId): UserId, FullName, Role, IsManager.
-- Manager = a person based at the store who does not report to someone else
--   based there (the top of the store's own ReportsTo tree) — no role name is
--   matched, so a renamed role keeps working.
-- Controller ruling 2026-12-02: every number is the STORE total for anyone who
--   can see the store (fn_FootfallDays with @UserId NULL, complaints unscoped),
--   so a salesperson sees what the manager sees. Only WHICH stores are listed
--   follows reach. Counts only — no customer row leaves this proc; the drill
--   pages (footfall report, complaints) keep their own row visibility.
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_FetchStores
    @CompId   INT,
    @UserId   INT,
    @BranchId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @BranchId <= 0 SET @BranchId = NULL;
    DECLARE @Today DATE = CAST(GETDATE() AS DATE);
    DECLARE @First DATE = DATEADD(DAY, -6, @Today);
    DECLARE @From DATETIME = @First, @ToEx DATETIME = DATEADD(DAY, 1, CAST(@Today AS DATETIME));

    CREATE TABLE #S (BranchId INT NOT NULL PRIMARY KEY);
    INSERT INTO #S (BranchId)
    SELECT CAST(b.Id AS INT) FROM dbo.fn_WalkInOffices(@CompId, @UserId) o
    JOIN dbo.tblBranch b ON b.Id = o.BranchId AND b.Kind = 'store' AND b.IsActive = 1
    WHERE @BranchId IS NULL OR b.Id = @BranchId;

    CREATE TABLE #D (BranchId INT NOT NULL, Day DATE NOT NULL, DoorCount INT NULL, WalkIns INT NOT NULL, Footfall INT NOT NULL,
                     CapturedWalkIns INT NOT NULL, Bills INT NOT NULL, Revenue DECIMAL(18,2) NOT NULL);
    IF EXISTS (SELECT 1 FROM #S)
        INSERT INTO #D
        SELECT d.BranchId, d.Day, d.DoorCount, d.WalkIns, d.Footfall, d.CapturedWalkIns, d.Bills, d.Revenue
        FROM dbo.fn_FootfallDays(@CompId, @From, @ToEx, NULL) d   -- store-wide (ruling)
        WHERE d.BranchId IN (SELECT BranchId FROM #S);

    CREATE TABLE #T (BranchId INT NOT NULL PRIMARY KEY, OpenComplaints INT NOT NULL);
    IF EXISTS (SELECT 1 FROM #S)
        INSERT INTO #T (BranchId, OpenComplaints)
        SELECT t.BranchId, COUNT(*)
        FROM dbo.tblTicket t
        JOIN dbo.tblLookup s ON s.Id = t.StatusId AND s.Code IN ('open', 'onhold')
        WHERE t.CompId = @CompId AND t.BranchId IN (SELECT BranchId FROM #S)   -- store-wide (ruling)
        GROUP BY t.BranchId;

    -- People based at each store (active, this company); IsManager per the rule above.
    CREATE TABLE #P (BranchId INT NOT NULL, UserId INT NOT NULL, FullName NVARCHAR(200) NULL, IsManager BIT NOT NULL);
    INSERT INTO #P (BranchId, UserId, FullName, IsManager)
    SELECT CAST(u.BranchId AS INT), u.Id, u.FullName,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.tblUser r
                                  WHERE r.Id = u.ReportsTo AND r.BranchId = u.BranchId AND r.IsActive = 1 AND r.CompId = @CompId)
                     THEN 0 ELSE 1 END AS BIT)
    FROM dbo.tblUser u
    WHERE u.CompId = @CompId AND u.IsActive = 1 AND u.BranchId IN (SELECT BranchId FROM #S);

    -- RS1 stores
    SELECT s.BranchId, b.BranchName, CAST(b.ParentId AS INT) AS ParentId, pb.BranchName AS ParentName,
           b.Pincode, b.Address, b.Latitude, b.Longitude, b.Ownership,
           (SELECT STRING_AGG(p.FullName, ', ') WITHIN GROUP (ORDER BY p.FullName)
            FROM #P p WHERE p.BranchId = s.BranchId AND p.IsManager = 1) AS Managers,
           (SELECT COUNT(*) FROM #P p WHERE p.BranchId = s.BranchId) AS StaffCount,
           ISNULL(t.Footfall, 0) AS Footfall, ISNULL(t.WalkIns, 0) AS WalkIns, t.DoorCount,
           CAST(CASE WHEN t.DoorCount > 0 THEN t.CapturedWalkIns * 100.0 / t.DoorCount END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(t.Bills, 0) AS Bills, ISNULL(t.Revenue, 0) AS Revenue,
           ISNULL(w.Footfall7, 0) AS Footfall7, ISNULL(w.WalkIns7, 0) AS WalkIns7,
           ISNULL(w.Bills7, 0) AS Bills7, ISNULL(w.Revenue7, 0) AS Revenue7,
           CAST(CASE WHEN w.Footfall7 > 0 THEN w.Bills7 * 100.0 / w.Footfall7 END AS DECIMAL(9,1)) AS ConversionPct7,
           CAST(CASE WHEN w.Bills7 > 0 THEN w.Revenue7 / w.Bills7 END AS DECIMAL(18,2)) AS AvgBill7,
           ISNULL(c.OpenComplaints, 0) AS OpenComplaints
    FROM #S s
    JOIN dbo.tblBranch b ON b.Id = s.BranchId
    LEFT JOIN dbo.tblBranch pb ON pb.Id = b.ParentId
    LEFT JOIN #D t ON t.BranchId = s.BranchId AND t.Day = @Today
    LEFT JOIN (SELECT BranchId, SUM(Footfall) AS Footfall7, SUM(WalkIns) AS WalkIns7,
                      SUM(Bills) AS Bills7, CAST(SUM(Revenue) AS DECIMAL(18,2)) AS Revenue7
               FROM #D GROUP BY BranchId) w ON w.BranchId = s.BranchId
    LEFT JOIN #T c ON c.BranchId = s.BranchId
    ORDER BY pb.BranchName, b.BranchName;

    -- RS2 days (7 per store, zero-filled, oldest first)
    SELECT s.BranchId, k.Day, ISNULL(d.Footfall, 0) AS Footfall, ISNULL(d.WalkIns, 0) AS WalkIns,
           ISNULL(d.Bills, 0) AS Bills, ISNULL(d.Revenue, 0) AS Revenue
    FROM #S s
    CROSS JOIN (SELECT DATEADD(DAY, n, @First) AS Day FROM (VALUES (0),(1),(2),(3),(4),(5),(6)) v (n)) k
    LEFT JOIN #D d ON d.BranchId = s.BranchId AND d.Day = k.Day
    ORDER BY s.BranchId, k.Day;

    -- RS3 team (detail only)
    IF @BranchId IS NOT NULL
        SELECT p.UserId, p.FullName,
               (SELECT STRING_AGG(g.Name, ', ') WITHIN GROUP (ORDER BY g.Name)
                FROM dbo.tblUserGroupMap m JOIN dbo.tblUserGroups g ON g.Id = m.GroupId AND g.IsActive = 1
                WHERE m.UserId = p.UserId) AS Role,
               p.IsManager
        FROM #P p
        ORDER BY p.IsManager DESC, p.FullName;
END
GO

-- ===========================================================================
-- §5 EPCRM only: menu row "Stores" (top level, after Tasks; module leads).
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.tblMenu WHERE Route = N'/stores')
        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        VALUES (0, 'Stores', NULL, 0, 1, 0, 1, NULL, NULL, 1, N'/stores', 'leads', 40);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT COL_LENGTH('dbo.tblBranch', 'Ownership');                          -- 10
--   SELECT Ownership, COUNT(*) FROM dbo.tblBranch GROUP BY Ownership;         -- all 'company'
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveBranch') AND name = '@Ownership';   -- 1 row
--   EXEC dbo.sp_FetchBranches;                                                -- last column Ownership
--   EXEC dbo.sp_FetchStores @CompId = <comp>, @UserId = <owner>;              -- EPCRM: 29 stores, 203 day rows
--   EXEC dbo.sp_FetchStores @CompId = <comp>, @UserId = <rohini.mgr>;         -- EPCRM: EP Rohini only
--   EXEC dbo.sp_FetchStores @CompId = <comp>, @UserId = <owner>, @BranchId = 25;   -- 1 store, 7 days, team (manager first)
--   EXEC dbo.sp_FetchStores @CompId = <comp>, @UserId = <rohini.mgr>, @BranchId = 26;  -- RS1 empty
--   BEGIN TRAN; EXEC dbo.sp_SaveBranch @Id = 25, @BranchName = 'EP Rohini', @ParentId = 2, @Address = N'Rohini, Delhi 110085',
--        @CompId = <comp>, @Ownership = 'franchise';                          -- 200; Pincode / pins unchanged
--   EXEC dbo.sp_SaveBranch @Id = 25, @BranchName = 'EP Rohini', @CompId = <comp>, @Ownership = 'leased';   -- 400
--   ROLLBACK;
--   SELECT Id, ParentId, Description, Route, Module, SortOrder FROM dbo.tblMenu WHERE Route = N'/stores';   -- EPCRM: 1 row
-- ===========================================================================
