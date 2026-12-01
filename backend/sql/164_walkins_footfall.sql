-- ===========================================================================
-- 164 — walk-in log + footfall: tblWalkIn, tblFootfall, the walk-in save (the
--       only writer), sp_SaveLead @WalkInId, visibility, the footfall report
--       family, "stores today", two menu rows.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §3 as amended by
--       §16 (fn_SalesReportRows and sp_Dashboard are NOT touched; the per-
--       salesperson figures live in sp_RptFootfall; dashboard tiles read
--       sp_WalkInToday). Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 162 + 163:
--   Apply to EPCRM first; other client databases only after EPCRM is signed off.
--   e.g.  sqlcmd -I -S <server> -d EPCRM -i 164_walkins_footfall.sql
--
-- Altered object, copied from its live definition (2026-12-01), byte-identical
-- (MD5 of sys.sql_modules.definition) in all seven client databases (EPCRM,
-- TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM, SolarTest):
--   sp_SaveLead  (+ @WalkInId INT = NULL; NULL = exactly the old behaviour).
-- It must be applied before the backend that calls sp_SaveWalkIn. Read-only
-- dependencies used as-is (also identical in all seven): fn_AccessScope,
-- fn_AccessOffices, fn_AccessPeople, fn_AssignableUsers, fn_CompanyOffice,
-- fn_VisibleLeads, fn_PhoneMark.
--
-- Decisions:
--   * lead_source Code 'walkin' is set HERE for every company (every client DB
--     has a 'Walk-in' source with no Code today); a company with no Walk-in
--     source gets one. sp_SaveWalkIn depends on it; 166 does not repeat it.
--   * Walk-ins borrow the leads grant, exactly as calling lists do (no new
--     module): fn_WalkInOffices = the caller's leads offices read the way
--     fn_VisibleCallLists reads them (Company: every office; OfficeTree:
--     fn_AccessOffices; Own / Team / Office: Level-3 = home + extra offices).
--     Wide = the caller's leads reach covers the whole office (Office or wider).
--   * fn_VisibleWalkIns = fn_VisibleLeads' rule with ServedBy as the holder,
--     plus CreatedBy = me.
--   * sp_SaveWalkIn creates a lead by EXEC dbo.sp_SaveLead ... @WalkInId (not
--     INSERT ... EXEC: sp_SaveLead itself uses INSERT ... EXEC, which cannot
--     nest). sp_SaveLead's own status row therefore reaches the client first;
--     sp_SaveWalkIn's status row is always the LAST result set.
--   * Menu rows are added on EPCRM and TestCRM only (feature reached only
--     through its menu; other clients get the objects but no menu).
--
-- Idempotent: tables / indexes / constraints guarded, functions and procs
-- CREATE OR ALTER, seeds NOT EXISTS.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.tblBranch', 'Kind') IS NULL OR COL_LENGTH('dbo.tblProduct', 'Incentive') IS NULL
   OR OBJECT_ID('dbo.tblStock', 'U') IS NULL OR OBJECT_ID('dbo.fn_AssignableUsers') IS NULL
BEGIN
    RAISERROR('164: apply 162 and 163 first (tblBranch.Kind / tblProduct.Incentive / tblStock missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 seeds: the Walk-in lead source carries Code 'walkin'
-- ===========================================================================
UPDATE l SET Code = 'walkin'
FROM dbo.tblLookup l
WHERE l.Kind = 'lead_source' AND l.Code IS NULL AND l.IsActive = 1
  AND REPLACE(REPLACE(LOWER(l.Value), '-', ''), ' ', '') = 'walkin'
  AND l.Id = (SELECT MIN(x.Id) FROM dbo.tblLookup x
              WHERE x.CompId = l.CompId AND x.Kind = 'lead_source' AND x.Code IS NULL AND x.IsActive = 1
                AND REPLACE(REPLACE(LOWER(x.Value), '-', ''), ' ', '') = 'walkin')
  AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup y WHERE y.CompId = l.CompId AND y.Kind = 'lead_source' AND y.Code = 'walkin');

INSERT INTO dbo.tblLookup (CompId, Kind, Value, SortOrder, Code)
SELECT c.CompId, 'lead_source', N'Walk-in',
       ISNULL((SELECT MAX(SortOrder) FROM dbo.tblLookup m WHERE m.CompId = c.CompId AND m.Kind = 'lead_source'), 0) + 1, 'walkin'
FROM (SELECT DISTINCT CompId FROM dbo.tblLookup WHERE Kind = 'lead_source') c
WHERE NOT EXISTS (SELECT 1 FROM dbo.tblLookup y WHERE y.CompId = c.CompId AND y.Kind = 'lead_source' AND y.Code = 'walkin')
  AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup v WHERE v.CompId = c.CompId AND v.Kind = 'lead_source' AND v.Value = N'Walk-in' AND v.IsActive = 1);
GO

-- ===========================================================================
-- §2 tables
-- ===========================================================================
-- One person through a showroom door. Written only by sp_SaveWalkIn, except
-- LeadId, which sp_SaveLead stamps when sp_SaveWalkIn asks it for a lead.
IF OBJECT_ID('dbo.tblWalkIn', 'U') IS NULL
CREATE TABLE dbo.tblWalkIn (
    Id               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tblWalkIn PRIMARY KEY,
    CompId           INT            NOT NULL,
    BranchId         INT            NOT NULL,                 -- the showroom (tblBranch.Kind = 'store')
    VisitAt          DATETIME       NOT NULL CONSTRAINT DF_tblWalkIn_VisitAt DEFAULT (GETDATE()),
    Mobile           VARCHAR(10)    NOT NULL,
    Name             NVARCHAR(200)  NOT NULL,
    Pincode          VARCHAR(6)     NOT NULL,
    CategoryIdsJson  NVARCHAR(200)  NULL,                     -- [product_category ids], the chips
    ProductId        INT            NULL,                     -- model looked at
    BrandId          INT            NULL,                     -- preferred brand (tblLookup 'brand')
    Budget           DECIMAL(18,2)  NULL,
    Outcome          VARCHAR(12)    NOT NULL,
    SoldProductId    INT            NULL,
    BillAmount       DECIMAL(18,2)  NULL,
    BillNo           VARCHAR(30)    NULL,
    IncentiveAmt     DECIMAL(18,2)  NULL,                     -- snapshot of tblProduct.Incentive at the sale (feature 4)
    ServedBy         INT            NOT NULL,                 -- the salesperson credited
    Note             NVARCHAR(500)  NULL,
    LeadId           INT            NULL,
    CustomerId       INT            NULL,
    WaOptIn          BIT            NOT NULL CONSTRAINT DF_tblWalkIn_WaOptIn DEFAULT (0),
    CreatedBy        INT            NOT NULL,
    CreatedAt        DATETIME       NOT NULL CONSTRAINT DF_tblWalkIn_CreatedAt DEFAULT (GETDATE()),
    EditBy           INT            NULL,
    UpdatedAt        DATETIME       NULL,
    DeletedAt        DATETIME       NULL,                     -- void
    DeletedBy        INT            NULL,
    CONSTRAINT CK_tblWalkIn_Mobile  CHECK (Mobile LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
    CONSTRAINT CK_tblWalkIn_Pincode CHECK (Pincode LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]'),
    CONSTRAINT CK_tblWalkIn_Outcome CHECK (Outcome IN ('purchased', 'considering', 'followup', 'browsing')),
    CONSTRAINT CK_tblWalkIn_Bill    CHECK ((Outcome = 'purchased' AND BillAmount IS NOT NULL AND BillAmount > 0)
                                        OR (Outcome <> 'purchased' AND BillAmount IS NULL AND BillNo IS NULL
                                            AND SoldProductId IS NULL AND IncentiveAmt IS NULL)),
    CONSTRAINT CK_tblWalkIn_Money   CHECK ((Budget IS NULL OR Budget >= 0) AND (IncentiveAmt IS NULL OR IncentiveAmt >= 0)),
    CONSTRAINT CK_tblWalkIn_Cats    CHECK (CategoryIdsJson IS NULL OR ISJSON(CategoryIdsJson) = 1)
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblWalkIn_Branch_Visit' AND object_id = OBJECT_ID('dbo.tblWalkIn'))
    CREATE INDEX IX_tblWalkIn_Branch_Visit ON dbo.tblWalkIn (CompId, BranchId, VisitAt)
        INCLUDE (Outcome, ServedBy, BillAmount, IncentiveAmt, LeadId, DeletedAt);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblWalkIn_Mobile' AND object_id = OBJECT_ID('dbo.tblWalkIn'))
    CREATE INDEX IX_tblWalkIn_Mobile ON dbo.tblWalkIn (CompId, Mobile);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblWalkIn_ServedBy' AND object_id = OBJECT_ID('dbo.tblWalkIn'))
    CREATE INDEX IX_tblWalkIn_ServedBy ON dbo.tblWalkIn (CompId, ServedBy, VisitAt);
GO

-- One door count per showroom per day. Written only by sp_SaveFootfall.
IF OBJECT_ID('dbo.tblFootfall', 'U') IS NULL
CREATE TABLE dbo.tblFootfall (
    CompId     INT       NOT NULL,
    BranchId   INT       NOT NULL,
    Day        DATE      NOT NULL,
    DoorCount  INT       NOT NULL CONSTRAINT CK_tblFootfall_DoorCount CHECK (DoorCount >= 0),
    EnteredBy  INT       NOT NULL,
    EnteredAt  DATETIME  NOT NULL CONSTRAINT DF_tblFootfall_EnteredAt DEFAULT (GETDATE()),
    CONSTRAINT PK_tblFootfall PRIMARY KEY (CompId, BranchId, Day)
);
GO

-- ===========================================================================
-- §3 access
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- fn_WalkInOffices: the offices whose walk-ins a person works with, from their
--   leads grant (nothing without leads View). Read like fn_VisibleCallLists:
--   Company -> every active office (CanWrite 1, Wide 1); OfficeTree -> every
--   fn_AccessOffices row (Wide 1); Office -> Level-3 rows (Wide 1); Team / Own
--   -> Level-3 rows (Wide 0: they may LOG walk-ins there, but see only their
--   own / their people's). CanWrite = fn_AccessOffices.CanWrite.
--   Kind is not read here (access never reads it); callers filter on it.
-- ---------------------------------------------------------------------------
CREATE OR ALTER FUNCTION dbo.fn_WalkInOffices (@CompId BIGINT, @UserId INT)
RETURNS @T TABLE (BranchId BIGINT NOT NULL PRIMARY KEY, CanWrite BIT NOT NULL, Wide BIT NOT NULL)
AS
BEGIN
    DECLARE @Lvl TINYINT;
    SELECT @Lvl = ISNULL(ReachLevel, 1) FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads');
    IF @Lvl IS NULL RETURN;                                   -- no leads View: nothing (fail closed)

    IF @Lvl = 5
    BEGIN
        INSERT INTO @T (BranchId, CanWrite, Wide) SELECT Id, 1, 1 FROM dbo.tblBranch WHERE Id IS NOT NULL AND IsActive = 1;
        RETURN;
    END

    INSERT INTO @T (BranchId, CanWrite, Wide)
    SELECT o.BranchId, o.CanWrite, CAST(CASE WHEN @Lvl >= 3 THEN 1 ELSE 0 END AS BIT)
    FROM dbo.fn_AccessOffices(@CompId, @UserId) o
    WHERE o.Level = 3 OR @Lvl = 4;
    RETURN;
END
GO

-- ---------------------------------------------------------------------------
-- fn_VisibleWalkIns (Rule 1 for walk-ins, from the leads grant): Company ->
--   all; ServedBy = me or CreatedBy = me always; Team / Office / OfficeTree ->
--   ServedBy among fn_AccessPeople; Office / OfficeTree -> walk-ins of their
--   offices (Level 3; OfficeTree also Level 4). Voided rows included (fetches
--   drop them).
-- ---------------------------------------------------------------------------
CREATE OR ALTER FUNCTION dbo.fn_VisibleWalkIns (@CompId BIGINT, @UserId INT)
RETURNS @T TABLE (WalkInId INT NOT NULL PRIMARY KEY)
AS
BEGIN
    DECLARE @Lvl TINYINT;
    SELECT @Lvl = ISNULL(ReachLevel, 1) FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads');
    IF @Lvl IS NULL RETURN;

    DECLARE @P TABLE (UserId INT NOT NULL PRIMARY KEY);
    DECLARE @O TABLE (BranchId BIGINT NOT NULL PRIMARY KEY, Level TINYINT NOT NULL);
    IF @Lvl BETWEEN 2 AND 4 INSERT INTO @P (UserId) SELECT UserId FROM dbo.fn_AccessPeople(@CompId, @UserId);
    IF @Lvl IN (3, 4)       INSERT INTO @O (BranchId, Level) SELECT BranchId, Level FROM dbo.fn_AccessOffices(@CompId, @UserId);

    INSERT INTO @T (WalkInId)
    SELECT w.Id
    FROM dbo.tblWalkIn w
    WHERE w.CompId = @CompId
      AND (   @Lvl = 5
           OR w.ServedBy = @UserId
           OR w.CreatedBy = @UserId
           OR EXISTS (SELECT 1 FROM @P p WHERE p.UserId = w.ServedBy)
           OR EXISTS (SELECT 1 FROM @O o WHERE o.BranchId = w.BranchId AND (o.Level = 3 OR @Lvl = 4)));
    RETURN;
END
GO

-- ===========================================================================
-- §4 altered: sp_SaveLead
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 164: dbo.sp_SaveLead from its live definition. + @WalkInId (NULL = exactly the
--      old behaviour, the @CallContactId precedent): on create, the walk-in must
--      exist with no lead (404), and tblWalkIn.LeadId is stamped in the same
--      transaction. Changed lines carry "-- 164".
-- ---------------------------------------------------------------------------
-- ===========================================================================
-- §10 altered procedures (live text; no visibility predicate is touched)
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 149: dbo.sp_SaveLead from its live definition. + @CallContactId / @CallDialedAt (NULL = exactly the old behaviour, the @SetPartner precedent),
--      the conversion path (spec 12), and every new lead closes a pool contact with its number.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 9. sp_SaveLead — live body (071 / 075 / 107) with the 133 create-path rules
--    (same as sp_SaveTicket): Rule 2 on @OwnerId (403), Rule 3 office,
--    LoggerHolds, and a lead_assigned notice when the person is not the
--    creator (W5). Update still ignores @OwnerId. Lines marked "133".
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveLead
    @Id               INT            = 0,
    @CompId           INT,
    @BranchId         INT,
    @UserId           INT,
    @Name             NVARCHAR(200),
    @Company          NVARCHAR(200)  = NULL,
    @MobileNo         VARCHAR(20)    = NULL,
    @AltMobile        VARCHAR(20)    = NULL,
    @Email            VARCHAR(150)   = NULL,
    @Address          NVARCHAR(500)  = NULL,
    @City             NVARCHAR(100)  = NULL,
    @State            NVARCHAR(100)  = NULL,
    @Pincode          VARCHAR(10)    = NULL,
    @SourceId         INT            = NULL,
    @ProductId        INT            = NULL,
    @StatusId         INT            = NULL,
    @OwnerId          INT            = NULL,
    @EstValue         DECIMAL(18,2)  = NULL,
    @Remarks          NVARCHAR(MAX)  = NULL,
    @FirstFollowupAt  DATETIME       = NULL,
    @CustomJSON       NVARCHAR(MAX)  = NULL,
    @SetPartner       BIT            = 0,      -- 107
    @PartnerId        INT            = NULL,   -- 107
    @CommType         VARCHAR(5)     = NULL,   -- 107
    @CommValue        DECIMAL(12,2)  = NULL,   -- 107
    @SetTerms         BIT            = 0,      -- 107
    @CallContactId    INT            = NULL,   -- 149: convert this calling-list contact
    @CallDialedAt     DATETIME       = NULL,   -- 149: when the caller tapped Call
    @WalkInId         INT            = NULL    -- 164: the walk-in this new lead is born from (sp_SaveWalkIn only)
AS
BEGIN
    SET NOCOUNT ON;

    IF @CompId IS NULL OR @CompId <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId is required' AS ResponseMess; RETURN; END
    IF @UserId IS NULL OR @UserId <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'UserId is required' AS ResponseMess; RETURN; END
    -- 149 BEGIN calling-list conversion (spec 12): @CallContactId set and @Id = 0.
    --   The contact, never the client, supplies the lead: number, company, address,
    --   product (the list's), source (Code 'calling'), owner (the caller, U1) and
    --   office (the caller's own, as a hand-made lead). @Remarks = the caller's note
    --   then one "Label: value" line per extra sheet column. A contact the caller
    --   does not hold: 404 when never theirs, 409 when it has left them.
    DECLARE @CcStatus VARCHAR(10), @CcHeldBy INT, @CcListId INT, @CcAttempts INT,
            @CcNote NVARCHAR(MAX), @CcListName NVARCHAR(200);
    IF ISNULL(@Id, 0) > 0 SET @CallContactId = NULL;
    IF @CallDialedAt > GETDATE() SET @CallDialedAt = NULL;
    IF @CallContactId IS NOT NULL
    BEGIN
        SELECT @CcStatus = c.Status, @CcHeldBy = c.HeldBy, @CcListId = c.CallListId, @CcAttempts = c.Attempts
        FROM dbo.tblCallContact c WHERE c.Id = @CallContactId AND c.CompId = @CompId;
        IF NOT (ISNULL(@CcStatus, '') IN ('held','callback') AND @CcHeldBy = @UserId)
        BEGIN
            IF @CcStatus IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.tblCallAttempt
                                                 WHERE ContactId = @CallContactId AND CompId = @CompId AND UserId = @UserId)
                SELECT 0 AS Id, 409 AS ResponseCode, 'This contact is no longer on your list' AS ResponseMess;
            ELSE
                SELECT 0 AS Id, 404 AS ResponseCode, 'Contact not found' AS ResponseMess;
            RETURN;
        END
        SET @CcNote = NULLIF(LTRIM(RTRIM(@Remarks)), N'');
        SELECT @Name       = LEFT(COALESCE(NULLIF(LTRIM(RTRIM(@Name)), N''), c.Name, c.Mobile), 200),
               @Company    = c.Company, @MobileNo = c.Mobile, @AltMobile = c.AltMobile, @Email = c.Email,
               @Address    = c.Address, @City = c.City, @State = c.State, @Pincode = c.Pincode,
               @ProductId  = l.ProductId, @CcListName = l.Name,
               @Remarks    = NULLIF(CONCAT(@CcNote, CASE WHEN @CcNote IS NOT NULL AND x.Lines IS NOT NULL THEN NCHAR(10) END, x.Lines), N'')
        FROM dbo.tblCallContact c
        JOIN dbo.tblCallList l ON l.Id = c.CallListId
        OUTER APPLY (SELECT STRING_AGG(CAST(j.[key] + N': ' + ISNULL(j.[value], N'') AS NVARCHAR(MAX)), NCHAR(10)) AS Lines
                     FROM OPENJSON(c.Extra) j) x
        WHERE c.Id = @CallContactId;
        SET @OwnerId    = @UserId;
        SET @BranchId   = (SELECT CAST(BranchId AS INT) FROM dbo.tblUser WHERE Id = @UserId AND CompId = @CompId);
        SET @StatusId   = NULL;
        SET @SourceId   = (SELECT TOP (1) Id FROM dbo.tblLookup
                           WHERE CompId = @CompId AND Kind = 'lead_source' AND Code = 'calling' AND IsActive = 1 ORDER BY Id);
        SET @SetPartner = 0;
    END
    -- 149 END
    -- 164 BEGIN: @WalkInId (create only) must name a live walk-in of the company with no lead yet.
    IF ISNULL(@Id, 0) > 0 SET @WalkInId = NULL;
    IF @WalkInId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE Id = @WalkInId AND CompId = @CompId
                       AND LeadId IS NULL AND DeletedAt IS NULL)
    BEGIN SELECT 0 AS Id, 404 AS ResponseCode, 'Walk-in not found' AS ResponseMess; RETURN; END
    -- 164 END
    IF @Name IS NULL OR LTRIM(RTRIM(@Name)) = ''
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Name is required' AS ResponseMess; RETURN; END
    IF @Id > 0 AND NOT EXISTS (SELECT 1 FROM dbo.tblLeads WHERE Id=@Id AND CompId=@CompId)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Lead not found' AS ResponseMess; RETURN; END
    IF @ProductId IS NOT NULL AND @ProductId > 0
       AND NOT EXISTS (SELECT 1 FROM dbo.tblProduct WHERE Id=@ProductId AND CompId=@CompId)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid product' AS ResponseMess; RETURN; END
    IF @OwnerId IS NOT NULL AND @OwnerId <= 0 SET @OwnerId = NULL;
    IF @OwnerId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.tblUser WHERE Id=@OwnerId AND CompId=@CompId)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid owner' AS ResponseMess; RETURN; END
    -- 133: Rule 2 on create — the named person must be in the creator's "Can assign to" list.
    IF ISNULL(@Id, 0) <= 0 AND @OwnerId IS NOT NULL
       AND NOT (@CallContactId IS NOT NULL AND @OwnerId = @UserId)   -- 149: a caller converting their own contact
       AND NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) WHERE Id = @OwnerId)
    BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot assign records to that person' AS ResponseMess; RETURN; END
    -- 133: Rule 3 on create — the lead sits in an office its person works in.
    IF ISNULL(@Id, 0) <= 0 AND @OwnerId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.fn_AccessOffices(@CompId, @OwnerId) WHERE BranchId = @BranchId AND Level = 3)
        SET @BranchId = ISNULL((SELECT u.BranchId FROM dbo.tblUser u
                                CROSS APPLY dbo.fn_CompanyOffice(@CompId, u.BranchId) co
                                WHERE u.Id = @OwnerId AND u.CompId = @CompId), @BranchId);
    -- 133: the office must be an active office of this company (review fix 1).
    IF ISNULL(@Id, 0) <= 0 AND NOT EXISTS (SELECT 1 FROM dbo.fn_CompanyOffice(@CompId, @BranchId))
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Invalid branch' AS ResponseMess; RETURN; END
    -- 107: partner inputs that can be refused without reading the lead
    IF @SetPartner = 1 AND @PartnerId IS NOT NULL AND @PartnerId <= 0 SET @PartnerId = NULL;
    IF @SetPartner = 1 AND @PartnerId IS NOT NULL AND @SetTerms = 1 AND @CommType IS NOT NULL
       AND (@CommType NOT IN ('pct','fixed') OR @CommValue IS NULL OR @CommValue < 0
            OR (@CommType = 'pct' AND @CommValue > 100))
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Commission must be a percent from 0 to 100 or an amount of 0 or more' AS ResponseMess; RETURN; END
    IF @SetPartner = 1 AND @PartnerId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.tblPartner WHERE Id = @PartnerId AND CompId = @CompId)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid partner' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRANSACTION;

        DECLARE @actLog TABLE (Id INT, ResponseCode INT, ResponseMess NVARCHAR(200));
        DECLARE @LeadId INT = @Id;

        -- 149 BEGIN: lock the contact; refuse when it has left the caller. A number that is
        -- already an open lead or an active customer closes the contact as 'duplicate'
        -- and COMMITS that close before the 409 (the close must survive the refusal).
        IF @CallContactId IS NOT NULL
        BEGIN
            SELECT @CcStatus = Status, @CcHeldBy = HeldBy, @CcAttempts = Attempts
            FROM dbo.tblCallContact WITH (UPDLOCK, HOLDLOCK) WHERE Id = @CallContactId AND CompId = @CompId;
            IF NOT (ISNULL(@CcStatus, '') IN ('held','callback') AND @CcHeldBy = @UserId)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Id, 409 AS ResponseCode, 'This contact is no longer on your list' AS ResponseMess;
                RETURN;
            END
            DECLARE @CcDup NVARCHAR(400) = NULL;
            SELECT TOP (1) @CcDup = N'Already a lead with '
                                  + ISNULL(CAST(COALESCE(NULLIF(o.FullName, ''), o.Username) AS NVARCHAR(200)), N'nobody')
                                  + N' — opened ' + FORMAT(dl.CreatedAt, 'd MMM')
            FROM dbo.tblLeads dl
            JOIN dbo.tblLookup dst ON dst.Id = dl.StatusId
            LEFT JOIN dbo.tblUser o ON o.Id = dl.OwnerId
            WHERE dl.CompId = @CompId AND dst.Code NOT IN ('lost','junk','converted')
              AND (dl.MobileNo IN (@MobileNo, @AltMobile) OR dl.AltMobile IN (@MobileNo, @AltMobile))
            ORDER BY dl.CreatedAt DESC, dl.Id DESC;
            IF @CcDup IS NULL
                SELECT TOP (1) @CcDup = N'Already a customer: ' + cu.Name
                FROM dbo.tblCustomer cu
                WHERE cu.CompId = @CompId AND cu.IsActive = 1
                  AND (cu.Mobile IN (@MobileNo, @AltMobile) OR cu.AltMobile IN (@MobileNo, @AltMobile))
                ORDER BY cu.Id DESC;
            IF @CcDup IS NOT NULL
            BEGIN
                IF @CcStatus = 'callback'
                    UPDATE dbo.tblCallAttempt SET CallbackOutcome = 'kept'
                    WHERE Id = (SELECT MAX(Id) FROM dbo.tblCallAttempt
                                WHERE ContactId = @CallContactId AND Result = 'callback' AND CallbackAt IS NOT NULL AND UndoneAt IS NULL);
                UPDATE dbo.tblCallContact
                   SET Status = 'closed', CloseReason = 'duplicate', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                       CallbackAt = NULL, CallbackReleaseAt = NULL,
                       LastResult = 'interested', LastCalledAt = GETDATE(), LastCalledBy = @UserId, Priority = 0
                 WHERE Id = @CallContactId;
                INSERT INTO dbo.tblCallAttempt (CompId, ContactId, CallListId, UserId, Result, Notes, DialedAt, AttemptsBefore)
                VALUES (@CompId, @CallContactId, @CcListId, @UserId, 'interested', LEFT(@CcNote, 1000), @CallDialedAt, @CcAttempts);
                COMMIT TRANSACTION;
                SELECT 0 AS Id, 409 AS ResponseCode, @CcDup AS ResponseMess;
                RETURN;
            END
        END
        -- 149 END

        IF @Id > 0
        BEGIN
            UPDATE dbo.tblLeads
            SET Name = @Name, Company = @Company, MobileNo = @MobileNo, AltMobile = @AltMobile,
                Email = @Email, Address = @Address, City = @City, State = @State, Pincode = @Pincode,
                SourceId = @SourceId, ProductId = @ProductId, EstValue = @EstValue, Remarks = @Remarks,
                EditBy = @UserId, UpdatedAt = GETDATE()
            WHERE Id = @Id AND CompId = @CompId;
        END
        ELSE
        BEGIN
            IF @StatusId IS NULL OR @StatusId <= 0
                SET @StatusId = (SELECT TOP 1 Id FROM dbo.tblLookup
                                 WHERE CompId=@CompId AND Kind='lead_status' AND Code='open' AND IsActive=1
                                 ORDER BY SortOrder, Id);
            IF @StatusId IS NULL
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Id, 500 AS ResponseCode, 'No lead_status lookups configured for this company' AS ResponseMess;
                RETURN;
            END
            IF NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id=@StatusId AND CompId=@CompId AND Kind='lead_status')
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Id, 400 AS ResponseCode, 'Invalid status' AS ResponseMess;
                RETURN;
            END

            INSERT INTO dbo.tblLeads
                (CompId, BranchId, Name, Company, MobileNo, AltMobile, Email,
                 Address, City, State, Pincode, SourceId, ProductId, StatusId, OwnerId,
                 EstValue, Remarks, AssignedAt, CreatedBy, EditBy, CreatedAt, LoggerHolds)
            VALUES
                (@CompId, @BranchId, @Name, @Company, @MobileNo, @AltMobile, @Email,
                 @Address, @City, @State, @Pincode, @SourceId, @ProductId, @StatusId, @OwnerId,
                 @EstValue, @Remarks, CASE WHEN @OwnerId IS NULL THEN NULL ELSE GETDATE() END,
                 @UserId, @UserId, GETDATE(),
                 CASE WHEN @OwnerId IS NULL THEN 1 ELSE 0 END);   -- 133: Ruling 12

            SET @LeadId = CAST(SCOPE_IDENTITY() AS INT);

            -- 075: opening row of the status history (NULL -> first status).
            INSERT INTO dbo.tblLeadStatusHistory (CompId, LeadId, FromStatusId, ToStatusId, ChangedBy)
            VALUES (@CompId, @LeadId, NULL, @StatusId, @UserId);

            -- The first follow-up: today unless the form said otherwise.
            DECLARE @DueAt DATETIME = ISNULL(@FirstFollowupAt, CAST(CAST(GETDATE() AS DATE) AS DATETIME));
            INSERT INTO dbo.tblFollowUp (CompId, BranchId, LeadId, Type, DueAt, AssignedTo, Status, CreatedBy)
            VALUES (@CompId, @BranchId, @LeadId, 'call', @DueAt, @OwnerId, 'open', @UserId);

            UPDATE dbo.tblLeads SET NextFollowupDate = @DueAt WHERE Id = @LeadId;

            -- Opening record on the timeline; carries the assignment too, so a
            -- lead created straight onto someone shows who and when, and so
            -- "Send back" can find the creator (Ruling 13).
            IF @OwnerId IS NOT NULL
                INSERT INTO dbo.tblLeadAssignment (CompId, LeadId, FromUserId, ToUserId, FromBranchId, ToBranchId, ReasonId, Remarks, AssignedBy)
                VALUES (@CompId, @LeadId, NULL, @OwnerId, NULL, @BranchId, NULL, N'Assigned on creation', @UserId);

            -- 149 BEGIN: a pool contact with this number is now spoken for (spec 15); on the
            -- conversion path the contact becomes this lead and the call is recorded.
            UPDATE dbo.tblCallContact SET Status = 'closed', CloseReason = 'duplicate', Priority = 0
            WHERE CompId = @CompId AND Status = 'pool' AND Id <> ISNULL(@CallContactId, -1)
              AND (Mobile IN (@MobileNo, @AltMobile) OR AltMobile IN (@MobileNo, @AltMobile));
            IF @CallContactId IS NOT NULL
            BEGIN
                UPDATE dbo.tblLeads SET CallListId = @CcListId WHERE Id = @LeadId;
                IF @CcStatus = 'callback'
                    UPDATE dbo.tblCallAttempt SET CallbackOutcome = 'kept'
                    WHERE Id = (SELECT MAX(Id) FROM dbo.tblCallAttempt
                                WHERE ContactId = @CallContactId AND Result = 'callback' AND CallbackAt IS NOT NULL AND UndoneAt IS NULL);
                UPDATE dbo.tblCallContact
                   SET Status = 'lead', LeadId = @LeadId, HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                       CallbackAt = NULL, CallbackReleaseAt = NULL,
                       LastResult = 'interested', LastCalledAt = GETDATE(), LastCalledBy = @UserId, Priority = 0
                 WHERE Id = @CallContactId;
                INSERT INTO dbo.tblCallAttempt (CompId, ContactId, CallListId, UserId, Result, Notes, DialedAt, LeadId, AttemptsBefore)
                VALUES (@CompId, @CallContactId, @CcListId, @UserId, 'interested', LEFT(@CcNote, 1000), @CallDialedAt, @LeadId, @CcAttempts);
            END
            -- 149 END
            -- 164: stamp the walk-in with its lead, in this transaction.
            IF @WalkInId IS NOT NULL
            BEGIN
                UPDATE dbo.tblWalkIn SET LeadId = @LeadId
                WHERE Id = @WalkInId AND CompId = @CompId AND LeadId IS NULL AND DeletedAt IS NULL;
                IF @@ROWCOUNT = 0
                BEGIN
                    ROLLBACK TRANSACTION;
                    SELECT 0 AS Id, 409 AS ResponseCode, 'This walk-in already has a lead' AS ResponseMess;
                    RETURN;
                END
            END
        END

        -- Custom-field values. JSON: [{fieldId,type,value}].
        IF @CustomJSON IS NOT NULL AND LTRIM(RTRIM(@CustomJSON)) NOT IN ('', '[]')
        BEGIN
            ;WITH src AS (
                SELECT j.fieldId,
                       CASE WHEN j.type IN ('dropdown','text') THEN j.val END AS ValueText,
                       CASE WHEN j.type = 'number'   THEN TRY_CONVERT(DECIMAL(18,2), j.val)
                            WHEN j.type = 'checkbox'  THEN CASE WHEN j.val = 'true' THEN 1 ELSE 0 END
                       END AS ValueNumber,
                       CASE WHEN j.type = 'date' THEN TRY_CONVERT(DATETIME, j.val) END AS ValueDate
                FROM OPENJSON(@CustomJSON)
                     WITH (fieldId INT '$.fieldId',
                           type    VARCHAR(20) '$.type',
                           val     NVARCHAR(MAX) '$.value') j
                WHERE j.fieldId IS NOT NULL
            )
            MERGE dbo.tblCustomFieldValue AS tgt
            USING src
               ON tgt.CompId = @CompId AND tgt.Entity = 'lead'
              AND tgt.EntityId = @LeadId AND tgt.FieldId = src.fieldId
            WHEN MATCHED THEN
                UPDATE SET ValueText = src.ValueText, ValueNumber = src.ValueNumber, ValueDate = src.ValueDate
            WHEN NOT MATCHED THEN
                INSERT (CompId, Entity, EntityId, FieldId, ValueText, ValueNumber, ValueDate)
                VALUES (@CompId, 'lead', @LeadId, src.fieldId, src.ValueText, src.ValueNumber, src.ValueDate);
        END

        DECLARE @ActType VARCHAR(30) = CASE WHEN @Id > 0 THEN 'updated' ELSE 'created' END;
        DECLARE @ActSummary NVARCHAR(500) = CASE WHEN @Id > 0 THEN N'Lead details updated' ELSE N'Lead created' END;
        INSERT INTO @actLog
        EXEC dbo.sp_LogLeadActivity
            @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId,
            @Type = @ActType, @Summary = @ActSummary, @MetaJSON = NULL;

        -- 149: the purchase on the timeline ("From calling list Surat traders, Nov · 3rd call")
        IF @CallContactId IS NOT NULL
        BEGIN
            DECLARE @CcN INT = (SELECT COUNT(*) FROM dbo.tblCallAttempt WHERE ContactId = @CallContactId AND UndoneAt IS NULL);
            DECLARE @CcSummary NVARCHAR(500) = LEFT(N'From calling list ' + ISNULL(@CcListName, N'') + N' · '
                + CAST(@CcN AS NVARCHAR(10))
                + CASE WHEN @CcN % 100 IN (11, 12, 13) THEN N'th' WHEN @CcN % 10 = 1 THEN N'st'
                       WHEN @CcN % 10 = 2 THEN N'nd' WHEN @CcN % 10 = 3 THEN N'rd' ELSE N'th' END + N' call', 500);
            DECLARE @CcMeta NVARCHAR(MAX) = (SELECT @CcListId AS callListId, @CallContactId AS callContactId
                                             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
            INSERT INTO @actLog
            EXEC dbo.sp_LogLeadActivity
                @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId,
                @Type = 'calling', @Summary = @CcSummary, @MetaJSON = @CcMeta;
        END

        -- 133: W5 — tell the person a lead was assigned to them at creation
        -- (sp_CreateNotification skips the creator assigning to themself).
        IF ISNULL(@Id, 0) <= 0 AND @OwnerId IS NOT NULL
        BEGIN
            DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
            DECLARE @NtfBody NVARCHAR(1000) = LEFT(@Name, 1000);
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @OwnerId, @Type = 'lead_assigned', @EntityType = 'lead', @EntityId = @LeadId,
                @ActorUserId = @UserId, @Title = 'Lead assigned to you', @Body = @NtfBody,
                @CompId = @CompId, @BranchId = @BranchId;
        END

        -- 107 BEGIN partner block (amendment A1): set or clear the lead's partner and terms.
        --   @SetTerms = 1: take @CommType/@CommValue.  @SetTerms = 0: the partner's usual rule when
        --   the partner changes, the lead's current terms when it does not.
        --   Refused (409) when the live commission is already paid and partner/terms would change.
        IF @SetPartner = 1
        BEGIN
            DECLARE @OldPartner INT, @OldType VARCHAR(5), @OldValue DECIMAL(12,2),
                    @NewType VARCHAR(5), @NewValue DECIMAL(12,2);
            SELECT @OldPartner = PartnerId, @OldType = CommType, @OldValue = CommValue
            FROM dbo.tblLeads WITH (UPDLOCK, HOLDLOCK) WHERE Id = @LeadId AND CompId = @CompId;

            IF @PartnerId IS NOT NULL AND ISNULL(@OldPartner, 0) <> @PartnerId AND NOT EXISTS (
                SELECT 1 FROM dbo.tblPartner WHERE Id = @PartnerId AND CompId = @CompId AND IsActive = 1)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Pick an active partner' AS ResponseMess;
                RETURN;
            END

            IF @PartnerId IS NULL
                SELECT @NewType = NULL, @NewValue = NULL;
            ELSE IF @SetTerms = 1
                SELECT @NewType = @CommType, @NewValue = CASE WHEN @CommType IS NULL THEN NULL ELSE @CommValue END;
            ELSE IF ISNULL(@OldPartner, 0) <> @PartnerId
                SELECT @NewType = CommType, @NewValue = CommValue FROM dbo.tblPartner WHERE Id = @PartnerId;
            ELSE
                SELECT @NewType = @OldType, @NewValue = @OldValue;

            IF NOT (ISNULL(@OldPartner, 0) = ISNULL(@PartnerId, 0) AND ISNULL(@OldType, '') = ISNULL(@NewType, '')
                    AND ISNULL(@OldValue, -1) = ISNULL(@NewValue, -1))
            BEGIN
                IF EXISTS (SELECT 1 FROM dbo.tblPartnerCommission WITH (UPDLOCK, HOLDLOCK)
                           WHERE LeadId = @LeadId AND CompId = @CompId AND Status = 'paid')  -- 107: a Reverted paid row freezes too
                BEGIN
                    ROLLBACK TRANSACTION;
                    SELECT ISNULL(@Id,0) AS Id, 409 AS ResponseCode, 'The commission for this lead is already paid, so its partner and commission cannot change' AS ResponseMess;
                    RETURN;
                END

                DECLARE @PartnerSource INT = (SELECT TOP 1 Id FROM dbo.tblLookup
                                              WHERE CompId = @CompId AND Kind = 'lead_source' AND Code = 'partner' AND IsActive = 1);
                UPDATE dbo.tblLeads
                SET PartnerId = @PartnerId, CommType = @NewType, CommValue = @NewValue,
                    SourceId = CASE WHEN @PartnerId IS NOT NULL AND @PartnerSource IS NOT NULL THEN @PartnerSource ELSE SourceId END
                WHERE Id = @LeadId AND CompId = @CompId;

                DECLARE @PartnerName NVARCHAR(200) = (SELECT Name FROM dbo.tblPartner WHERE Id = @PartnerId);
                DECLARE @PartnerSummary NVARCHAR(500) = CASE WHEN @PartnerId IS NULL THEN N'Partner removed' ELSE N'Partner: ' + @PartnerName END;
                INSERT INTO @actLog
                EXEC dbo.sp_LogLeadActivity
                    @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId,
                    @Type = 'partner', @Summary = @PartnerSummary, @MetaJSON = NULL;

                EXEC dbo.sp_SyncPartnerCommission @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId;
            END
        END
        -- 107 END partner block

        COMMIT TRANSACTION;

        SELECT @LeadId AS Id, 200 AS ResponseCode, 'Lead saved successfully' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        SELECT ISNULL(@Id,0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ===========================================================================
-- §5 the walk-in save — the only writer of tblWalkIn
-- ---------------------------------------------------------------------------
-- @Id = 0 logs a walk-in; @Id > 0 edits it; @Void = 1 voids it (soft delete).
-- Outcome:
--   purchased   -> BillAmount required; the showroom's customer is the linked
--                  lead's customer, else matched on (CompId, BranchId, Mobile)
--                  among active customers (sp_ConvertLead's rule), else created;
--                  IncentiveAmt = tblProduct.Incentive of the sold model
--                  (SoldProductId, else ProductId) at that moment.
--   considering / followup -> EXEC sp_SaveLead @WalkInId (source Code 'walkin',
--                  owner ServedBy, office the showroom, first follow-up
--                  @FollowUpAt — required for followup, today for considering),
--                  unless @LeadId links an existing (visible) lead instead.
--   browsing    -> the row only.
-- Edit: same day by ServedBy / CreatedBy, or any day by someone with leads Edit
-- and Wide write reach over the showroom. The showroom never changes. Once a
-- walk-in made a lead or a bill its outcome is fixed (void + log again); a
-- browsing walk-in may move to any outcome, which then runs that outcome's step.
-- The status row (Id, ResponseCode, ResponseMess, LeadId, CustomerId) is always
-- the LAST result set; when a lead is made, sp_SaveLead's row precedes it.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveWalkIn
    @Id               INT            = 0,
    @CompId           INT,
    @UserId           INT,
    @BranchId         INT            = NULL,   -- required on create; ignored on edit
    @VisitAt          DATETIME       = NULL,   -- NULL: now (create) / unchanged (edit)
    @Mobile           VARCHAR(20)    = NULL,
    @Name             NVARCHAR(200)  = NULL,
    @Pincode          VARCHAR(10)    = NULL,
    @CategoryIdsJson  NVARCHAR(200)  = NULL,
    @ProductId        INT            = NULL,
    @BrandId          INT            = NULL,
    @Budget           DECIMAL(18,2)  = NULL,
    @Outcome          VARCHAR(12)    = NULL,
    @SoldProductId    INT            = NULL,
    @BillAmount       DECIMAL(18,2)  = NULL,
    @BillNo           VARCHAR(30)    = NULL,
    @ServedBy         INT            = NULL,   -- NULL: the caller (create) / unchanged (edit)
    @Note             NVARCHAR(500)  = NULL,
    @WaOptIn          BIT            = 0,
    @FollowUpAt       DATETIME       = NULL,   -- followup only: the lead's first follow-up
    @LeadId           INT            = NULL,   -- link an existing open lead instead of making one
    @Void             BIT            = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET @Id = ISNULL(@Id, 0);
    SET @Void = ISNULL(@Void, 0);

    IF ISNULL(@CompId, 0) <= 0 OR ISNULL(@UserId, 0) <= 0
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END

    DECLARE @Lvl TINYINT, @CanAdd BIT, @CanEdit BIT;
    SELECT @Lvl = ISNULL(ReachLevel, 1), @CanAdd = CanAdd, @CanEdit = CanEdit FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads');
    IF @Lvl IS NULL
    BEGIN SELECT @Id AS Id, 403 AS ResponseCode, 'You do not have access to walk-ins' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END

    DECLARE @Offices TABLE (BranchId BIGINT NOT NULL PRIMARY KEY, CanWrite BIT NOT NULL, Wide BIT NOT NULL);
    INSERT INTO @Offices SELECT BranchId, CanWrite, Wide FROM dbo.fn_WalkInOffices(@CompId, @UserId);

    DECLARE @OldBranch INT, @OldOutcome VARCHAR(12), @OldLead INT, @OldServed INT, @OldCreated INT,
            @OldVisit DATETIME, @OldSold INT, @OldIncentive DECIMAL(18,2), @OldCustomer INT, @OldDeleted DATETIME;

    IF @Id > 0
    BEGIN
        SELECT @OldBranch = BranchId, @OldOutcome = Outcome, @OldLead = LeadId, @OldServed = ServedBy,
               @OldCreated = CreatedBy, @OldVisit = VisitAt, @OldSold = SoldProductId, @OldIncentive = IncentiveAmt,
               @OldCustomer = CustomerId, @OldDeleted = DeletedAt
        FROM dbo.tblWalkIn WHERE Id = @Id AND CompId = @CompId;
        IF @OldBranch IS NULL OR @OldDeleted IS NOT NULL
           OR NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleWalkIns(@CompId, @UserId) WHERE WalkInId = @Id)
        BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Walk-in not found' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END
        IF NOT (   ((@OldServed = @UserId OR @OldCreated = @UserId) AND CAST(@OldVisit AS DATE) = CAST(GETDATE() AS DATE))
                OR (@CanEdit = 1 AND EXISTS (SELECT 1 FROM @Offices WHERE BranchId = @OldBranch AND Wide = 1 AND CanWrite = 1)))
        BEGIN SELECT @Id AS Id, 403 AS ResponseCode, 'You can change only today''s walk-ins you logged' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END

        IF @Void = 1
        BEGIN
            UPDATE dbo.tblWalkIn SET DeletedAt = GETDATE(), DeletedBy = @UserId, EditBy = @UserId, UpdatedAt = GETDATE()
            WHERE Id = @Id AND CompId = @CompId AND DeletedAt IS NULL;
            SELECT @Id AS Id, 200 AS ResponseCode, 'Walk-in voided' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId;
            RETURN;
        END
        SET @BranchId = @OldBranch;
        SET @VisitAt  = ISNULL(@VisitAt, @OldVisit);
        SET @ServedBy = ISNULL(NULLIF(@ServedBy, 0), @OldServed);
        IF @OldLead IS NOT NULL SET @LeadId = NULL;               -- a linked lead never changes
    END
    ELSE IF @Void = 1
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick a walk-in to void' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END

    -- normalise + validate the form
    SET @Mobile          = LTRIM(RTRIM(@Mobile));
    SET @Name            = NULLIF(LTRIM(RTRIM(@Name)), N'');
    SET @Pincode         = LTRIM(RTRIM(@Pincode));
    SET @Outcome         = LOWER(LTRIM(RTRIM(@Outcome)));
    SET @CategoryIdsJson = NULLIF(LTRIM(RTRIM(@CategoryIdsJson)), N'');
    SET @Note            = NULLIF(LTRIM(RTRIM(@Note)), N'');
    SET @BillNo          = NULLIF(LTRIM(RTRIM(@BillNo)), '');
    SET @ServedBy        = ISNULL(NULLIF(@ServedBy, 0), @UserId);
    SET @VisitAt         = ISNULL(@VisitAt, GETDATE());
    IF @ProductId <= 0 SET @ProductId = NULL;
    IF @SoldProductId <= 0 SET @SoldProductId = NULL;
    IF @BrandId <= 0 SET @BrandId = NULL;
    IF @LeadId <= 0 SET @LeadId = NULL;

    DECLARE @Err NVARCHAR(200) =
        CASE WHEN @Mobile IS NULL OR @Mobile NOT LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' THEN N'Enter a 10-digit mobile number'
             WHEN @Name IS NULL THEN N'Name is required'
             WHEN @Pincode IS NULL OR @Pincode NOT LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]' THEN N'PIN code must be 6 digits'
             WHEN @Outcome IS NULL OR @Outcome NOT IN ('purchased', 'considering', 'followup', 'browsing') THEN N'Pick what happened'
             WHEN @CategoryIdsJson IS NOT NULL AND (ISJSON(@CategoryIdsJson) = 0 OR LEFT(@CategoryIdsJson, 1) <> N'[') THEN N'Categories must be a list'
             WHEN @Budget < 0 THEN N'Budget cannot be negative'
             WHEN @Outcome = 'purchased' AND (@BillAmount IS NULL OR @BillAmount <= 0) THEN N'Enter the bill amount'
             WHEN @VisitAt > DATEADD(MINUTE, 5, GETDATE()) OR @VisitAt < DATEADD(DAY, -7, CAST(CAST(GETDATE() AS DATE) AS DATETIME))
                  THEN N'Visit time must be within the last 7 days'
        END;
    IF @Err IS NOT NULL
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, @Err AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
    IF @Id > 0 AND @Outcome <> @OldOutcome AND (@OldOutcome = 'purchased' OR @OldLead IS NOT NULL)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'This walk-in already made a lead or a bill — void it and log it again' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
    IF @Outcome <> 'purchased' SELECT @BillAmount = NULL, @BillNo = NULL, @SoldProductId = NULL;
    IF @Outcome = 'browsing' SET @LeadId = NULL;

    -- what this save does beyond the row
    DECLARE @MakeLead BIT = CASE WHEN @Outcome IN ('considering', 'followup') AND @LeadId IS NULL
                                       AND (@Id = 0 OR (@OldOutcome = 'browsing' AND @OldLead IS NULL)) THEN 1 ELSE 0 END;
    DECLARE @MakeCustomer BIT = CASE WHEN @Outcome = 'purchased' AND (@Id = 0 OR @OldOutcome <> 'purchased') THEN 1 ELSE 0 END;

    IF @MakeLead = 1 AND @Outcome = 'followup' AND (@FollowUpAt IS NULL OR @FollowUpAt < CAST(CAST(GETDATE() AS DATE) AS DATETIME))
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Pick when to follow up' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
    IF (@ProductId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblProduct WHERE Id = @ProductId AND CompId = @CompId))
       OR (@SoldProductId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblProduct WHERE Id = @SoldProductId AND CompId = @CompId))
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Invalid product' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
    IF @BrandId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id = @BrandId AND CompId = @CompId AND Kind = 'brand')
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Invalid brand' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END

    IF @Id = 0
    BEGIN
        IF ISNULL(@CanAdd, 0) = 0
        BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot log walk-ins' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END
        IF NOT EXISTS (SELECT 1 FROM dbo.tblBranch b CROSS APPLY dbo.fn_CompanyOffice(@CompId, b.Id) co
                       WHERE b.Id = @BranchId AND b.Kind = 'store')
        BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick a showroom' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END
        IF NOT EXISTS (SELECT 1 FROM @Offices WHERE BranchId = @BranchId AND CanWrite = 1)
        BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot log walk-ins for this showroom' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END
    END

    -- the person credited: the caller, or a person of this showroom the caller may assign leads to
    IF @ServedBy <> @UserId AND (@Id = 0 OR @ServedBy <> @OldServed)
       AND NOT (    EXISTS (SELECT 1 FROM dbo.fn_AccessOffices(@CompId, @ServedBy) WHERE BranchId = @BranchId AND Level = 3)
                AND EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) WHERE Id = @ServedBy))
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Pick a salesperson of this showroom' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END

    IF @LeadId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleLeads(@CompId, @UserId) WHERE LeadId = @LeadId)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Lead not found' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END

    DECLARE @SourceId INT;
    IF @MakeLead = 1
    BEGIN
        SET @SourceId = (SELECT TOP (1) Id FROM dbo.tblLookup
                         WHERE CompId = @CompId AND Kind = 'lead_source' AND Code = 'walkin' AND IsActive = 1 ORDER BY Id);
        IF @SourceId IS NULL
        BEGIN SELECT @Id AS Id, 500 AS ResponseCode, 'No Walk-in lead source (Code walkin) is configured' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
        IF NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE CompId = @CompId AND Kind = 'lead_status' AND Code = 'open' AND IsActive = 1)
        BEGIN SELECT @Id AS Id, 500 AS ResponseCode, 'No lead_status lookups configured for this company' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
        IF NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) WHERE Id = @ServedBy)
        BEGIN SELECT @Id AS Id, 403 AS ResponseCode, 'This salesperson cannot own leads' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
    END

    DECLARE @Incentive DECIMAL(18,2) = NULL;
    IF @Outcome = 'purchased'
        SET @Incentive = CASE WHEN @Id > 0 AND @OldOutcome = 'purchased'
                                   AND ISNULL(@SoldProductId, ISNULL(@ProductId, -1)) = ISNULL(@OldSold, ISNULL(@ProductId, -1))
                              THEN @OldIncentive
                              ELSE (SELECT Incentive FROM dbo.tblProduct WHERE Id = ISNULL(@SoldProductId, @ProductId) AND CompId = @CompId) END;

    DECLARE @CustomerId INT = NULL, @NewLead INT = NULL;
    BEGIN TRY
        BEGIN TRANSACTION;

        IF @MakeCustomer = 1
        BEGIN
            IF @LeadId IS NOT NULL
                SELECT @CustomerId = c.Id FROM dbo.tblLeads l
                JOIN dbo.tblCustomer c ON c.Id = l.CustomerId AND c.CompId = l.CompId AND c.IsActive = 1
                WHERE l.Id = @LeadId AND l.CompId = @CompId;
            IF @CustomerId IS NULL
                SELECT TOP 1 @CustomerId = Id FROM dbo.tblCustomer WITH (UPDLOCK, HOLDLOCK)
                WHERE CompId = @CompId AND BranchId = @BranchId AND Mobile = @Mobile AND IsActive = 1 ORDER BY Id;
            IF @CustomerId IS NULL
            BEGIN
                INSERT INTO dbo.tblCustomer (CompId, BranchId, Name, Mobile, Pincode, IsActive, CreatedBy, EditBy, CreatedAt)
                VALUES (@CompId, @BranchId, @Name, @Mobile, @Pincode, 1, @UserId, @UserId, GETDATE());
                SET @CustomerId = CAST(SCOPE_IDENTITY() AS INT);
            END
        END

        IF @Id = 0
        BEGIN
            INSERT INTO dbo.tblWalkIn
                (CompId, BranchId, VisitAt, Mobile, Name, Pincode, CategoryIdsJson, ProductId, BrandId, Budget,
                 Outcome, SoldProductId, BillAmount, BillNo, IncentiveAmt, ServedBy, Note, LeadId, CustomerId,
                 WaOptIn, CreatedBy, CreatedAt)
            VALUES
                (@CompId, @BranchId, @VisitAt, @Mobile, @Name, @Pincode, @CategoryIdsJson, @ProductId, @BrandId, @Budget,
                 @Outcome, @SoldProductId, @BillAmount, @BillNo, @Incentive, @ServedBy, @Note, @LeadId, @CustomerId,
                 ISNULL(@WaOptIn, 0), @UserId, GETDATE());
            SET @Id = CAST(SCOPE_IDENTITY() AS INT);
        END
        ELSE
            UPDATE dbo.tblWalkIn
               SET VisitAt = @VisitAt, Mobile = @Mobile, Name = @Name, Pincode = @Pincode, CategoryIdsJson = @CategoryIdsJson,
                   ProductId = @ProductId, BrandId = @BrandId, Budget = @Budget, Outcome = @Outcome,
                   SoldProductId = @SoldProductId, BillAmount = @BillAmount, BillNo = @BillNo, IncentiveAmt = @Incentive,
                   ServedBy = @ServedBy, Note = @Note, WaOptIn = ISNULL(@WaOptIn, 0),
                   LeadId = ISNULL(LeadId, @LeadId), CustomerId = ISNULL(@CustomerId, CustomerId),
                   EditBy = @UserId, UpdatedAt = GETDATE()
             WHERE Id = @Id AND CompId = @CompId;

        IF @MakeLead = 1
        BEGIN
            DECLARE @FirstAt DATETIME = CASE WHEN @Outcome = 'followup' THEN @FollowUpAt END;
            EXEC dbo.sp_SaveLead
                @Id = 0, @CompId = @CompId, @BranchId = @BranchId, @UserId = @UserId,
                @Name = @Name, @MobileNo = @Mobile, @Pincode = @Pincode,
                @SourceId = @SourceId, @ProductId = @ProductId, @OwnerId = @ServedBy,
                @EstValue = @Budget, @Remarks = @Note, @FirstFollowupAt = @FirstAt,
                @WalkInId = @Id;
            IF @@TRANCOUNT = 0      -- sp_SaveLead rolled the whole transaction back
            BEGIN
                SELECT @Id AS Id, 500 AS ResponseCode, 'The lead could not be created; nothing was saved' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId;
                RETURN;
            END
            SET @NewLead = (SELECT LeadId FROM dbo.tblWalkIn WHERE Id = @Id);
            IF @NewLead IS NULL      -- sp_SaveLead refused before writing (its row above says why)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CASE WHEN @OldBranch IS NULL THEN 0 ELSE @Id END AS Id, 400 AS ResponseCode,
                       'The lead could not be created; nothing was saved' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId;
                RETURN;
            END
        END

        COMMIT TRANSACTION;
        SELECT w.Id, 200 AS ResponseCode,
               CAST(CASE WHEN @NewLead IS NOT NULL THEN 'Walk-in saved and lead created'
                         WHEN @MakeCustomer = 1 THEN 'Walk-in saved and bill recorded'
                         ELSE 'Walk-in saved' END AS VARCHAR(100)) AS ResponseMess,
               w.LeadId, w.CustomerId
        FROM dbo.tblWalkIn w WHERE w.Id = @Id;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        IF ERROR_NUMBER() IN (2601, 2627)
            SELECT CASE WHEN @OldBranch IS NULL THEN 0 ELSE @Id END AS Id, 409 AS ResponseCode,
                   'A customer with this mobile was just created — please try again' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId;
        ELSE IF ERROR_NUMBER() = 266   -- sp_SaveLead refused and rolled back; its own status row (an earlier result set) says why
            SELECT CASE WHEN @OldBranch IS NULL THEN 0 ELSE @Id END AS Id, 400 AS ResponseCode,
                   'The lead could not be created; nothing was saved' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId;
        ELSE
            SELECT CASE WHEN @OldBranch IS NULL THEN 0 ELSE @Id END AS Id, 500 AS ResponseCode,
                   ERROR_MESSAGE() AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId;
    END CATCH
END
GO

-- ===========================================================================
-- §6 reads
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_FetchWalkIns: visible, not voided walk-ins, newest first, paged.
--   @Day (one day) wins over @From / @To (inclusive days). CanEdit = the
--   sp_SaveWalkIn edit rule for this caller.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_FetchWalkIns
    @CompId     INT,
    @UserId     INT,
    @PageNumber INT = 1,
    @PageSize   INT = 25,
    @SearchTerm NVARCHAR(100) = NULL,
    @BranchId   INT = NULL,
    @Day        DATE = NULL,
    @From       DATE = NULL,
    @To         DATE = NULL,
    @Outcome    VARCHAR(12) = NULL,
    @ServedBy   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber,1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize,25) < 1 THEN 25 WHEN @PageSize > 500 THEN 500 ELSE @PageSize END;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), N'');
    SET @Outcome    = NULLIF(@Outcome, '');
    IF @Day IS NOT NULL SELECT @From = @Day, @To = @Day;

    DECLARE @V TABLE (WalkInId INT NOT NULL PRIMARY KEY);
    INSERT INTO @V SELECT WalkInId FROM dbo.fn_VisibleWalkIns(@CompId, @UserId);
    DECLARE @O TABLE (BranchId BIGINT NOT NULL PRIMARY KEY, CanWrite BIT NOT NULL, Wide BIT NOT NULL);
    INSERT INTO @O SELECT BranchId, CanWrite, Wide FROM dbo.fn_WalkInOffices(@CompId, @UserId);
    DECLARE @CanEdit BIT = ISNULL((SELECT CanEdit FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads')), 0);

    DECLARE @Page TABLE (Id INT NOT NULL, Total INT NOT NULL, Rn INT NOT NULL);
    INSERT INTO @Page (Id, Total, Rn)
    SELECT w.Id, COUNT(*) OVER (), ROW_NUMBER() OVER (ORDER BY w.VisitAt DESC, w.Id DESC)
    FROM dbo.tblWalkIn w
    JOIN @V v ON v.WalkInId = w.Id
    WHERE w.CompId = @CompId AND w.DeletedAt IS NULL
      AND (@BranchId IS NULL OR w.BranchId = @BranchId)
      AND (@From IS NULL OR w.VisitAt >= @From)
      AND (@To   IS NULL OR w.VisitAt <  DATEADD(DAY, 1, CAST(@To AS DATETIME)))
      AND (@Outcome IS NULL OR w.Outcome = @Outcome)
      AND (@ServedBy IS NULL OR w.ServedBy = @ServedBy)
      AND (@SearchTerm IS NULL OR w.Name LIKE N'%' + @SearchTerm + N'%' OR w.Mobile LIKE '%' + @SearchTerm + '%'
           OR w.BillNo LIKE '%' + @SearchTerm + '%')
    ORDER BY w.VisitAt DESC, w.Id DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    SELECT w.Id, w.BranchId, b.BranchName, w.VisitAt, w.Mobile, w.Name, w.Pincode, w.CategoryIdsJson,
           w.ProductId, p.Code AS ProductCode, p.Name AS ProductName,
           w.BrandId, br.Value AS BrandName, w.Budget, w.Outcome,
           w.SoldProductId, sp.Code AS SoldProductCode, sp.Name AS SoldProductName,
           w.BillAmount, w.BillNo, w.IncentiveAmt,
           w.ServedBy, CAST(COALESCE(NULLIF(su.FullName, ''), su.Username) AS NVARCHAR(200)) AS ServedByName,
           w.Note, w.LeadId, w.CustomerId, w.WaOptIn,
           w.CreatedBy, CAST(COALESCE(NULLIF(cu.FullName, ''), cu.Username) AS NVARCHAR(200)) AS CreatedByName,
           w.CreatedAt, w.UpdatedAt,
           CAST(CASE WHEN ((w.ServedBy = @UserId OR w.CreatedBy = @UserId) AND CAST(w.VisitAt AS DATE) = CAST(GETDATE() AS DATE))
                       OR (@CanEdit = 1 AND EXISTS (SELECT 1 FROM @O o WHERE o.BranchId = w.BranchId AND o.Wide = 1 AND o.CanWrite = 1))
                     THEN 1 ELSE 0 END AS BIT) AS CanEdit
    FROM @Page x
    JOIN dbo.tblWalkIn w ON w.Id = x.Id
    LEFT JOIN dbo.tblBranch b   ON b.Id = w.BranchId
    LEFT JOIN dbo.tblProduct p  ON p.Id = w.ProductId
    LEFT JOIN dbo.tblProduct sp ON sp.Id = w.SoldProductId
    LEFT JOIN dbo.tblLookup br  ON br.Id = w.BrandId
    LEFT JOIN dbo.tblUser su    ON su.Id = w.ServedBy
    LEFT JOIN dbo.tblUser cu    ON cu.Id = w.CreatedBy
    ORDER BY x.Rn;

    DECLARE @Total INT = ISNULL((SELECT MAX(Total) FROM @Page), 0);
    IF @Total = 0 AND @PageNumber > 1
        SELECT @Total = COUNT(*)
        FROM dbo.tblWalkIn w JOIN @V v ON v.WalkInId = w.Id
        WHERE w.CompId = @CompId AND w.DeletedAt IS NULL
          AND (@BranchId IS NULL OR w.BranchId = @BranchId)
          AND (@From IS NULL OR w.VisitAt >= @From)
          AND (@To   IS NULL OR w.VisitAt <  DATEADD(DAY, 1, CAST(@To AS DATETIME)))
          AND (@Outcome IS NULL OR w.Outcome = @Outcome)
          AND (@ServedBy IS NULL OR w.ServedBy = @ServedBy)
          AND (@SearchTerm IS NULL OR w.Name LIKE N'%' + @SearchTerm + N'%' OR w.Mobile LIKE '%' + @SearchTerm + '%'
               OR w.BillNo LIKE '%' + @SearchTerm + '%');

    SELECT @Total AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages,
           @PageNumber AS CurrentPage, @PageSize AS PageSize;
END
GO

-- ---------------------------------------------------------------------------
-- sp_WalkInReturning: what the counter should know about a number at a
--   showroom. No row unless the mobile is 10 digits and the showroom is one
--   the caller may log walk-ins for. Visits = the caller's visible walk-ins
--   with this number (any showroom). The open lead (open / qualified, at this
--   showroom, Mobile or AltMobile) is returned only when visible; an invisible
--   one sets OpenLeadHidden = 1 and nothing else.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_WalkInReturning
    @CompId   INT,
    @UserId   INT,
    @Mobile   VARCHAR(20),
    @BranchId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET @Mobile = LTRIM(RTRIM(@Mobile));
    IF @Mobile IS NULL OR @Mobile NOT LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
       OR NOT EXISTS (SELECT 1 FROM dbo.fn_WalkInOffices(@CompId, @UserId) WHERE BranchId = @BranchId AND CanWrite = 1)
        RETURN;

    DECLARE @VL TABLE (LeadId INT NOT NULL PRIMARY KEY);
    INSERT INTO @VL SELECT LeadId FROM dbo.fn_VisibleLeads(@CompId, @UserId);

    SELECT @Mobile AS Mobile,
           ISNULL(v.Visits, 0) AS Visits, lv.VisitAt AS LastVisitAt, lv.BranchId AS LastVisitBranchId,
           lv.BranchName AS LastVisitBranchName, lv.Outcome AS LastOutcome, lv.ServedByName AS LastServedByName,
           CASE WHEN ol.Visible = 1 THEN ol.Id END AS OpenLeadId,
           CASE WHEN ol.Visible = 1 THEN ol.Name END AS OpenLeadName,
           CASE WHEN ol.Visible = 1 THEN ol.StatusName END AS OpenLeadStatus,
           CASE WHEN ol.Visible = 1 THEN ol.OwnerId END AS OpenLeadOwnerId,
           CASE WHEN ol.Visible = 1 THEN ol.OwnerName END AS OpenLeadOwnerName,
           CAST(CASE WHEN ol.Id IS NOT NULL AND ol.Visible = 0 THEN 1 ELSE 0 END AS BIT) AS OpenLeadHidden,
           cu.Id AS CustomerId, cu.Name AS CustomerName,
           mk.Mark AS PhoneMark, mk.Note AS PhoneMarkNote
    FROM (SELECT 1 AS x) d
    OUTER APPLY (SELECT COUNT(*) AS Visits FROM dbo.tblWalkIn w
                 JOIN dbo.fn_VisibleWalkIns(@CompId, @UserId) vw ON vw.WalkInId = w.Id
                 WHERE w.CompId = @CompId AND w.Mobile = @Mobile AND w.DeletedAt IS NULL) v
    OUTER APPLY (SELECT TOP (1) w.VisitAt, w.BranchId, b.BranchName, w.Outcome,
                        CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS ServedByName
                 FROM dbo.tblWalkIn w
                 JOIN dbo.fn_VisibleWalkIns(@CompId, @UserId) vw ON vw.WalkInId = w.Id
                 LEFT JOIN dbo.tblBranch b ON b.Id = w.BranchId
                 LEFT JOIN dbo.tblUser u ON u.Id = w.ServedBy
                 WHERE w.CompId = @CompId AND w.Mobile = @Mobile AND w.DeletedAt IS NULL
                 ORDER BY w.VisitAt DESC, w.Id DESC) lv
    OUTER APPLY (SELECT TOP (1) l.Id, l.Name, st.Value AS StatusName, l.OwnerId,
                        CAST(COALESCE(NULLIF(o.FullName, ''), o.Username) AS NVARCHAR(200)) AS OwnerName,
                        CAST(CASE WHEN EXISTS (SELECT 1 FROM @VL x WHERE x.LeadId = l.Id) THEN 1 ELSE 0 END AS BIT) AS Visible
                 FROM dbo.tblLeads l
                 JOIN dbo.tblLookup st ON st.Id = l.StatusId
                 LEFT JOIN dbo.tblUser o ON o.Id = l.OwnerId
                 WHERE l.CompId = @CompId AND l.BranchId = @BranchId AND st.Code IN ('open', 'qualified')
                   AND (l.MobileNo = @Mobile OR l.AltMobile = @Mobile)
                 ORDER BY CASE WHEN EXISTS (SELECT 1 FROM @VL x WHERE x.LeadId = l.Id) THEN 0 ELSE 1 END, l.CreatedAt DESC, l.Id DESC) ol
    OUTER APPLY (SELECT TOP (1) c.Id, c.Name FROM dbo.tblCustomer c
                 WHERE c.CompId = @CompId AND c.BranchId = @BranchId AND c.Mobile = @Mobile AND c.IsActive = 1 ORDER BY c.Id) cu
    OUTER APPLY (SELECT TOP (1) pm.Mark, pm.Note FROM dbo.fn_PhoneMark(@CompId) pm
                 WHERE pm.Mobile = @Mobile
                 ORDER BY CASE pm.Mark WHEN 'dnc' THEN 0 ELSE 1 END, pm.SetAt DESC) mk;
END
GO

-- ---------------------------------------------------------------------------
-- sp_SaveFootfall: the only writer of tblFootfall. One door count per
--   showroom-day; @DoorCount NULL removes it (footfall falls back to walk-ins).
--   Needs leads Edit and Wide write reach over the showroom; day not in the
--   future and not older than 60 days.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveFootfall
    @CompId    INT,
    @UserId    INT,
    @BranchId  INT,
    @Day       DATE = NULL,
    @DoorCount INT  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Day = ISNULL(@Day, CAST(GETDATE() AS DATE));
    IF ISNULL(@CompId, 0) <= 0 OR ISNULL(@UserId, 0) <= 0
    BEGIN SELECT ISNULL(@BranchId, 0) AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess; RETURN; END
    IF @Day > CAST(GETDATE() AS DATE)
    BEGIN SELECT @BranchId AS Id, 400 AS ResponseCode, 'The day cannot be in the future' AS ResponseMess; RETURN; END
    IF @Day < DATEADD(DAY, -60, CAST(GETDATE() AS DATE))
    BEGIN SELECT @BranchId AS Id, 400 AS ResponseCode, 'The day must be within the last 60 days' AS ResponseMess; RETURN; END
    IF @DoorCount < 0 OR @DoorCount > 100000
    BEGIN SELECT @BranchId AS Id, 400 AS ResponseCode, 'Door count must be 0 to 100000' AS ResponseMess; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.tblBranch b CROSS APPLY dbo.fn_CompanyOffice(@CompId, b.Id) co
                   WHERE b.Id = @BranchId AND b.Kind = 'store')
    BEGIN SELECT ISNULL(@BranchId, 0) AS Id, 400 AS ResponseCode, 'Pick a showroom' AS ResponseMess; RETURN; END
    IF ISNULL((SELECT CanEdit FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads')), 0) = 0
       OR NOT EXISTS (SELECT 1 FROM dbo.fn_WalkInOffices(@CompId, @UserId) WHERE BranchId = @BranchId AND Wide = 1 AND CanWrite = 1)
    BEGIN SELECT @BranchId AS Id, 403 AS ResponseCode, 'Only a showroom manager can enter the door count' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        IF @DoorCount IS NULL
            DELETE FROM dbo.tblFootfall WHERE CompId = @CompId AND BranchId = @BranchId AND Day = @Day;
        ELSE
            MERGE dbo.tblFootfall WITH (HOLDLOCK) AS t
            USING (SELECT @CompId AS CompId, @BranchId AS BranchId, @Day AS Day) s
               ON t.CompId = s.CompId AND t.BranchId = s.BranchId AND t.Day = s.Day
            WHEN MATCHED THEN UPDATE SET DoorCount = @DoorCount, EnteredBy = @UserId, EnteredAt = GETDATE()
            WHEN NOT MATCHED THEN INSERT (CompId, BranchId, Day, DoorCount, EnteredBy, EnteredAt)
                                  VALUES (@CompId, @BranchId, @Day, @DoorCount, @UserId, GETDATE());
        COMMIT;
        SELECT @BranchId AS Id, 200 AS ResponseCode,
               CAST(CASE WHEN @DoorCount IS NULL THEN 'Door count removed' ELSE 'Door count saved' END AS VARCHAR(50)) AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @BranchId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ===========================================================================
-- §7 footfall figures — defined once
-- ---------------------------------------------------------------------------
-- fn_FootfallRows: one row per fact. Kind 'walkin' (every live walk-in),
--   'bill' (a purchased walk-in: Amount = BillAmount, Incentive = IncentiveAmt),
--   'door' (a door count: Qty = DoorCount). Bills are counted from tblWalkIn
--   only. @UserId NULL = the whole company (the nightly summary); otherwise
--   walk-in rows come from fn_VisibleWalkIns and door rows from offices where
--   fn_WalkInOffices.Wide = 1. @From / @ToEx are datetimes (pass midnights).
--   Hour = DATEPART(HOUR, VisitAt), naive IST.
-- ---------------------------------------------------------------------------
CREATE OR ALTER FUNCTION dbo.fn_FootfallRows (@CompId INT, @From DATETIME, @ToEx DATETIME, @UserId INT)
RETURNS TABLE
AS
RETURN
SELECT CAST(k.Kind AS VARCHAR(6)) AS Kind, w.BranchId, CAST(w.VisitAt AS DATE) AS Day,
       DATEPART(HOUR, w.VisitAt) AS Hour, w.ServedBy AS PersonId, 1 AS Qty,
       CAST(CASE WHEN k.Kind = 'bill' THEN w.BillAmount END AS DECIMAL(18,2)) AS Amount,
       CAST(CASE WHEN k.Kind = 'bill' THEN w.IncentiveAmt END AS DECIMAL(18,2)) AS Incentive,
       w.Id AS RefId, w.Outcome, w.LeadId
FROM dbo.tblWalkIn w
CROSS APPLY (SELECT 'walkin' AS Kind UNION ALL SELECT 'bill' WHERE w.Outcome = 'purchased') k
WHERE w.CompId = @CompId AND w.DeletedAt IS NULL
  AND w.VisitAt >= @From AND w.VisitAt < @ToEx
  AND (@UserId IS NULL OR w.Id IN (SELECT WalkInId FROM dbo.fn_VisibleWalkIns(@CompId, @UserId)))
UNION ALL
SELECT CAST('door' AS VARCHAR(6)), f.BranchId, f.Day, CAST(NULL AS INT), CAST(NULL AS INT), f.DoorCount,
       CAST(NULL AS DECIMAL(18,2)), CAST(NULL AS DECIMAL(18,2)), CAST(NULL AS INT), CAST(NULL AS VARCHAR(12)), CAST(NULL AS INT)
FROM dbo.tblFootfall f
WHERE f.CompId = @CompId
  AND CAST(f.Day AS DATETIME) >= @From AND CAST(f.Day AS DATETIME) < @ToEx
  AND (@UserId IS NULL OR f.BranchId IN (SELECT BranchId FROM dbo.fn_WalkInOffices(@CompId, @UserId) WHERE Wide = 1));
GO

-- ---------------------------------------------------------------------------
-- fn_FootfallDays: fn_FootfallRows per showroom-day. THE definitions:
--   Footfall        = DoorCount when entered, else WalkIns
--   CapturedWalkIns = WalkIns on a day with a door count (else 0); Captured % =
--                     SUM(CapturedWalkIns) / SUM(DoorCount), "—" without one
--   Bills / Revenue = purchased walk-ins / their BillAmount
--   Conversion %    = Bills / Footfall;  AvgBill = Revenue / Bills
-- ---------------------------------------------------------------------------
CREATE OR ALTER FUNCTION dbo.fn_FootfallDays (@CompId INT, @From DATETIME, @ToEx DATETIME, @UserId INT)
RETURNS TABLE
AS
RETURN
SELECT r.BranchId, r.Day,
       SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END) AS DoorCount,
       SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END) AS WalkIns,
       ISNULL(SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END), SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END)) AS Footfall,
       CASE WHEN SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END) IS NULL THEN 0
            ELSE SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END) END AS CapturedWalkIns,
       SUM(CASE WHEN r.Kind = 'bill' THEN 1 ELSE 0 END) AS Bills,
       CAST(ISNULL(SUM(CASE WHEN r.Kind = 'bill' THEN r.Amount END), 0) AS DECIMAL(18,2)) AS Revenue,
       CAST(ISNULL(SUM(CASE WHEN r.Kind = 'bill' THEN r.Incentive END), 0) AS DECIMAL(18,2)) AS Incentive,
       SUM(CASE WHEN r.Kind = 'walkin' AND r.Outcome = 'considering' THEN 1 ELSE 0 END) AS Considering,
       SUM(CASE WHEN r.Kind = 'walkin' AND r.Outcome = 'followup' THEN 1 ELSE 0 END) AS Followup,
       SUM(CASE WHEN r.Kind = 'walkin' AND r.Outcome = 'browsing' THEN 1 ELSE 0 END) AS Browsing,
       SUM(CASE WHEN r.Kind = 'walkin' AND r.LeadId IS NOT NULL THEN 1 ELSE 0 END) AS LeadsMade
FROM dbo.fn_FootfallRows(@CompId, @From, @ToEx, @UserId) r
GROUP BY r.BranchId, r.Day;
GO

-- ---------------------------------------------------------------------------
-- sp_RptFootfall: the footfall report. Every number is a sum of
--   fn_FootfallDays / fn_FootfallRows rows. Prev* = the same range shifted back
--   by whole weeks (7 x CEILING(days / 7)), so a single day compares with the
--   same weekday last week. @ParentId narrows to the showrooms directly under
--   one region office. Range at most 366 days.
--   RS1 per showroom (every visible showroom, zeros included), RS2 14-day trend
--   ending @ToDate, RS3 showroom x hour, RS4 per salesperson, RS5 totals.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_RptFootfall
    @CompId   INT,
    @UserId   INT,
    @FromDate DATE = NULL,
    @ToDate   DATE = NULL,
    @BranchId INT  = NULL,
    @ParentId INT  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @ToDate   = ISNULL(@ToDate, CAST(GETDATE() AS DATE));
    SET @FromDate = ISNULL(@FromDate, @ToDate);
    IF ISNULL(@UserId, 0) <= 0 OR @FromDate > @ToDate OR DATEDIFF(DAY, @FromDate, @ToDate) > 365
    BEGIN SELECT 400 AS ResponseCode, 'Pick a range of up to a year, From on or before To' AS ResponseMess; RETURN; END

    DECLARE @Days INT = DATEDIFF(DAY, @FromDate, @ToDate) + 1;
    DECLARE @Shift INT = 7 * CEILING(@Days / 7.0);
    DECLARE @From DATETIME = @FromDate, @ToEx DATETIME = DATEADD(DAY, 1, CAST(@ToDate AS DATETIME));
    DECLARE @PFrom DATETIME = DATEADD(DAY, -@Shift, @From), @PToEx DATETIME = DATEADD(DAY, -@Shift, @ToEx);
    DECLARE @TFrom DATETIME = DATEADD(DAY, -13, CAST(@ToDate AS DATETIME));
    DECLARE @SpanFrom DATETIME = CASE WHEN @PFrom < @TFrom THEN @PFrom ELSE @TFrom END;

    -- the showrooms in this report
    CREATE TABLE #S (BranchId INT NOT NULL PRIMARY KEY);
    INSERT INTO #S (BranchId)
    SELECT CAST(b.Id AS INT) FROM dbo.fn_WalkInOffices(@CompId, @UserId) o
    JOIN dbo.tblBranch b ON b.Id = o.BranchId AND b.Kind = 'store' AND b.IsActive = 1;

    CREATE TABLE #D (BranchId INT NOT NULL, Day DATE NOT NULL, DoorCount INT NULL, WalkIns INT NOT NULL, Footfall INT NOT NULL,
                     CapturedWalkIns INT NOT NULL, Bills INT NOT NULL, Revenue DECIMAL(18,2) NOT NULL, Incentive DECIMAL(18,2) NOT NULL,
                     Considering INT NOT NULL, Followup INT NOT NULL, Browsing INT NOT NULL, LeadsMade INT NOT NULL);
    INSERT INTO #D
    SELECT BranchId, Day, DoorCount, WalkIns, Footfall, CapturedWalkIns, Bills, Revenue, Incentive, Considering, Followup, Browsing, LeadsMade
    FROM dbo.fn_FootfallDays(@CompId, @SpanFrom, @ToEx, @UserId);

    INSERT INTO #S (BranchId) SELECT DISTINCT d.BranchId FROM #D d WHERE NOT EXISTS (SELECT 1 FROM #S s WHERE s.BranchId = d.BranchId);
    DELETE s FROM #S s JOIN dbo.tblBranch b ON b.Id = s.BranchId
    WHERE (@BranchId IS NOT NULL AND s.BranchId <> @BranchId) OR (@ParentId IS NOT NULL AND ISNULL(b.ParentId, -1) <> @ParentId);
    DELETE d FROM #D d WHERE NOT EXISTS (SELECT 1 FROM #S s WHERE s.BranchId = d.BranchId);

    -- RS1 per showroom
    SELECT s.BranchId, b.BranchName, CAST(b.ParentId AS INT) AS ParentId, pb.BranchName AS ParentName,
           ISNULL(c.Footfall, 0) AS Footfall, ISNULL(c.DoorDays, 0) AS DoorDays, c.DoorCount,
           ISNULL(c.WalkIns, 0) AS WalkIns, ISNULL(c.CapturedWalkIns, 0) AS CapturedWalkIns,
           CAST(CASE WHEN c.DoorCount > 0 THEN c.CapturedWalkIns * 100.0 / c.DoorCount END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(c.Bills, 0) AS Bills, ISNULL(c.Revenue, 0) AS Revenue,
           CAST(CASE WHEN c.Bills > 0 THEN c.Revenue / c.Bills END AS DECIMAL(18,2)) AS AvgBill,
           CAST(CASE WHEN c.Footfall > 0 THEN c.Bills * 100.0 / c.Footfall END AS DECIMAL(9,1)) AS ConversionPct,
           ISNULL(c.Considering, 0) AS Considering, ISNULL(c.Followup, 0) AS Followup, ISNULL(c.Browsing, 0) AS Browsing,
           ISNULL(c.LeadsMade, 0) AS LeadsMade, ISNULL(c.Incentive, 0) AS Incentive,
           ISNULL(p.Footfall, 0) AS PrevFootfall, ISNULL(p.WalkIns, 0) AS PrevWalkIns,
           ISNULL(p.Bills, 0) AS PrevBills, ISNULL(p.Revenue, 0) AS PrevRevenue
    FROM #S s
    JOIN dbo.tblBranch b ON b.Id = s.BranchId
    LEFT JOIN dbo.tblBranch pb ON pb.Id = b.ParentId
    OUTER APPLY (SELECT SUM(Footfall) AS Footfall, SUM(CASE WHEN DoorCount IS NOT NULL THEN 1 ELSE 0 END) AS DoorDays,
                        SUM(DoorCount) AS DoorCount, SUM(WalkIns) AS WalkIns, SUM(CapturedWalkIns) AS CapturedWalkIns,
                        SUM(Bills) AS Bills, SUM(Revenue) AS Revenue, SUM(Considering) AS Considering, SUM(Followup) AS Followup,
                        SUM(Browsing) AS Browsing, SUM(LeadsMade) AS LeadsMade, SUM(Incentive) AS Incentive
                 FROM #D d WHERE d.BranchId = s.BranchId AND d.Day >= @FromDate AND d.Day <= @ToDate) c
    OUTER APPLY (SELECT SUM(Footfall) AS Footfall, SUM(WalkIns) AS WalkIns, SUM(Bills) AS Bills, SUM(Revenue) AS Revenue
                 FROM #D d WHERE d.BranchId = s.BranchId AND d.Day >= CAST(@PFrom AS DATE) AND d.Day < CAST(@PToEx AS DATE)) p
    ORDER BY pb.BranchName, b.BranchName;

    -- RS2 14-day trend (every day present, zeros included)
    ;WITH n AS (SELECT TOP (14) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS i FROM sys.all_objects)
    SELECT CAST(DATEADD(DAY, n.i, @TFrom) AS DATE) AS Day,
           ISNULL(SUM(d.Footfall), 0) AS Footfall, ISNULL(SUM(d.WalkIns), 0) AS WalkIns,
           ISNULL(SUM(d.Bills), 0) AS Bills, CAST(ISNULL(SUM(d.Revenue), 0) AS DECIMAL(18,2)) AS Revenue
    FROM n
    LEFT JOIN #D d ON d.Day = CAST(DATEADD(DAY, n.i, @TFrom) AS DATE)
    GROUP BY n.i
    ORDER BY n.i;

    CREATE TABLE #R (Kind VARCHAR(6) NOT NULL, BranchId INT NOT NULL, Hour INT NULL, PersonId INT NULL,
                     Amount DECIMAL(18,2) NULL, Incentive DECIMAL(18,2) NULL, Outcome VARCHAR(12) NULL, LeadId INT NULL);
    INSERT INTO #R
    SELECT r.Kind, r.BranchId, r.Hour, r.PersonId, r.Amount, r.Incentive, r.Outcome, r.LeadId
    FROM dbo.fn_FootfallRows(@CompId, @From, @ToEx, @UserId) r
    WHERE r.Kind IN ('walkin', 'bill') AND EXISTS (SELECT 1 FROM #S s WHERE s.BranchId = r.BranchId);

    -- RS3 showroom x hour
    SELECT BranchId, Hour,
           SUM(CASE WHEN Kind = 'walkin' THEN 1 ELSE 0 END) AS WalkIns,
           SUM(CASE WHEN Kind = 'bill' THEN 1 ELSE 0 END) AS Bills,
           CAST(ISNULL(SUM(Amount), 0) AS DECIMAL(18,2)) AS Revenue
    FROM #R GROUP BY BranchId, Hour ORDER BY BranchId, Hour;

    -- RS4 per salesperson (ServedBy)
    SELECT r.PersonId, CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS PersonName,
           CAST(u.BranchId AS INT) AS HomeBranchId, hb.BranchName AS HomeBranchName,
           r.WalkIns, r.Bills, r.Revenue,
           CAST(CASE WHEN r.Bills > 0 THEN r.Revenue / r.Bills END AS DECIMAL(18,2)) AS AvgBill,
           CAST(CASE WHEN r.WalkIns > 0 THEN r.Bills * 100.0 / r.WalkIns END AS DECIMAL(9,1)) AS ConversionPct,
           r.Considering, r.Followup, r.Browsing, r.LeadsMade, r.Incentive
    FROM (SELECT PersonId,
                 SUM(CASE WHEN Kind = 'walkin' THEN 1 ELSE 0 END) AS WalkIns,
                 SUM(CASE WHEN Kind = 'bill' THEN 1 ELSE 0 END) AS Bills,
                 CAST(ISNULL(SUM(Amount), 0) AS DECIMAL(18,2)) AS Revenue,
                 CAST(ISNULL(SUM(Incentive), 0) AS DECIMAL(18,2)) AS Incentive,
                 SUM(CASE WHEN Kind = 'walkin' AND Outcome = 'considering' THEN 1 ELSE 0 END) AS Considering,
                 SUM(CASE WHEN Kind = 'walkin' AND Outcome = 'followup' THEN 1 ELSE 0 END) AS Followup,
                 SUM(CASE WHEN Kind = 'walkin' AND Outcome = 'browsing' THEN 1 ELSE 0 END) AS Browsing,
                 SUM(CASE WHEN Kind = 'walkin' AND LeadId IS NOT NULL THEN 1 ELSE 0 END) AS LeadsMade
          FROM #R GROUP BY PersonId) r
    LEFT JOIN dbo.tblUser u ON u.Id = r.PersonId
    LEFT JOIN dbo.tblBranch hb ON hb.Id = u.BranchId
    ORDER BY r.Revenue DESC, r.WalkIns DESC, PersonName;

    -- RS5 totals (= the sum of RS1)
    SELECT ISNULL(SUM(c.Footfall), 0) AS Footfall, ISNULL(SUM(CASE WHEN c.DoorCount IS NOT NULL THEN 1 ELSE 0 END), 0) AS DoorDays,
           SUM(c.DoorCount) AS DoorCount, ISNULL(SUM(c.WalkIns), 0) AS WalkIns, ISNULL(SUM(c.CapturedWalkIns), 0) AS CapturedWalkIns,
           CAST(CASE WHEN SUM(c.DoorCount) > 0 THEN SUM(c.CapturedWalkIns) * 100.0 / SUM(c.DoorCount) END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(SUM(c.Bills), 0) AS Bills, CAST(ISNULL(SUM(c.Revenue), 0) AS DECIMAL(18,2)) AS Revenue,
           CAST(CASE WHEN SUM(c.Bills) > 0 THEN SUM(c.Revenue) / SUM(c.Bills) END AS DECIMAL(18,2)) AS AvgBill,
           CAST(CASE WHEN SUM(c.Footfall) > 0 THEN SUM(c.Bills) * 100.0 / SUM(c.Footfall) END AS DECIMAL(9,1)) AS ConversionPct,
           ISNULL(SUM(c.Considering), 0) AS Considering, ISNULL(SUM(c.Followup), 0) AS Followup, ISNULL(SUM(c.Browsing), 0) AS Browsing,
           ISNULL(SUM(c.LeadsMade), 0) AS LeadsMade, CAST(ISNULL(SUM(c.Incentive), 0) AS DECIMAL(18,2)) AS Incentive,
           ISNULL((SELECT SUM(Footfall) FROM #D WHERE Day >= CAST(@PFrom AS DATE) AND Day < CAST(@PToEx AS DATE)), 0) AS PrevFootfall,
           ISNULL((SELECT SUM(WalkIns)  FROM #D WHERE Day >= CAST(@PFrom AS DATE) AND Day < CAST(@PToEx AS DATE)), 0) AS PrevWalkIns,
           ISNULL((SELECT SUM(Bills)    FROM #D WHERE Day >= CAST(@PFrom AS DATE) AND Day < CAST(@PToEx AS DATE)), 0) AS PrevBills,
           CAST(ISNULL((SELECT SUM(Revenue) FROM #D WHERE Day >= CAST(@PFrom AS DATE) AND Day < CAST(@PToEx AS DATE)), 0) AS DECIMAL(18,2)) AS PrevRevenue,
           @FromDate AS FromDate, @ToDate AS ToDate,
           CAST(@PFrom AS DATE) AS PrevFromDate, CAST(DATEADD(DAY, -1, @PToEx) AS DATE) AS PrevToDate
    FROM #D c
    WHERE c.Day >= @FromDate AND c.Day <= @ToDate;
END
GO

-- ---------------------------------------------------------------------------
-- sp_RptFootfallRows: the walk-ins behind any footfall cell. @Kind 'walkin'
--   (default) or 'bill' (purchased only; any other value = 'walkin'); the
--   other filters narrow (@Day, @Hour, @PersonId = ServedBy, @Outcome).
--   RS1 rows (TOP @MaxRows, newest first; @MaxRows 0 = no cap), RS2 Total /
--   AmountTotal counted before TOP (Total = the report cell).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_RptFootfallRows
    @CompId   INT,
    @UserId   INT,
    @FromDate DATE = NULL,
    @ToDate   DATE = NULL,
    @BranchId INT  = NULL,
    @ParentId INT  = NULL,
    @PersonId INT  = NULL,
    @Day      DATE = NULL,
    @Hour     INT  = NULL,
    @Kind     VARCHAR(6)  = 'walkin',
    @Outcome  VARCHAR(12) = NULL,
    @MaxRows  INT  = 2000
AS
BEGIN
    SET NOCOUNT ON;
    SET @ToDate   = ISNULL(@ToDate, CAST(GETDATE() AS DATE));
    SET @FromDate = ISNULL(@FromDate, @ToDate);
    SET @Kind     = CASE WHEN @Kind = 'bill' THEN 'bill' ELSE 'walkin' END;
    SET @Outcome  = NULLIF(@Outcome, '');
    SET @MaxRows  = CASE WHEN @MaxRows IS NULL THEN 2000 WHEN @MaxRows < 0 THEN 0 ELSE @MaxRows END;
    IF ISNULL(@UserId, 0) <= 0 OR @FromDate > @ToDate OR DATEDIFF(DAY, @FromDate, @ToDate) > 365
    BEGIN SELECT 400 AS ResponseCode, 'Pick a range of up to a year, From on or before To' AS ResponseMess; RETURN; END

    DECLARE @From DATETIME = @FromDate, @ToEx DATETIME = DATEADD(DAY, 1, CAST(@ToDate AS DATETIME));

    CREATE TABLE #F (RefId INT NOT NULL PRIMARY KEY, Amount DECIMAL(18,2) NULL);
    INSERT INTO #F (RefId, Amount)
    SELECT r.RefId, r.Amount
    FROM dbo.fn_FootfallRows(@CompId, @From, @ToEx, @UserId) r
    JOIN dbo.tblBranch b ON b.Id = r.BranchId
    WHERE r.Kind = @Kind
      AND (@BranchId IS NULL OR r.BranchId = @BranchId)
      AND (@ParentId IS NULL OR b.ParentId = @ParentId)
      AND (@PersonId IS NULL OR r.PersonId = @PersonId)
      AND (@Day IS NULL OR r.Day = @Day)
      AND (@Hour IS NULL OR r.Hour = @Hour)
      AND (@Outcome IS NULL OR r.Outcome = @Outcome);

    SELECT TOP (CASE WHEN @MaxRows = 0 THEN 2147483647 ELSE @MaxRows END)
           w.Id, w.VisitAt, w.BranchId, b.BranchName, w.Name, w.Mobile, w.Pincode, w.Outcome,
           w.ProductId, p.Code AS ProductCode, p.Name AS ProductName, w.BrandId, br.Value AS BrandName, w.Budget,
           w.SoldProductId, sp.Code AS SoldProductCode, sp.Name AS SoldProductName,
           w.BillAmount, w.BillNo, w.IncentiveAmt,
           w.ServedBy, CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS ServedByName,
           w.LeadId, w.CustomerId, w.Note
    FROM #F f
    JOIN dbo.tblWalkIn w ON w.Id = f.RefId
    LEFT JOIN dbo.tblBranch b   ON b.Id = w.BranchId
    LEFT JOIN dbo.tblProduct p  ON p.Id = w.ProductId
    LEFT JOIN dbo.tblProduct sp ON sp.Id = w.SoldProductId
    LEFT JOIN dbo.tblLookup br  ON br.Id = w.BrandId
    LEFT JOIN dbo.tblUser u     ON u.Id = w.ServedBy
    ORDER BY w.VisitAt DESC, w.Id DESC;

    SELECT COUNT(*) AS Total, CAST(ISNULL(SUM(Amount), 0) AS DECIMAL(18,2)) AS AmountTotal FROM #F;
END
GO

-- ---------------------------------------------------------------------------
-- sp_WalkInToday: the dashboard's "Stores today" — the caller's showrooms,
--   today against the same weekday last week (fn_FootfallDays).
--   RS1 totals (one row), RS2 per showroom (every visible showroom).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_WalkInToday
    @CompId INT,
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(GETDATE() AS DATE);
    DECLARE @Prev DATE = DATEADD(DAY, -7, @Today);
    DECLARE @From DATETIME = @Prev, @ToEx DATETIME = DATEADD(DAY, 1, CAST(@Today AS DATETIME));

    CREATE TABLE #S (BranchId INT NOT NULL PRIMARY KEY);
    INSERT INTO #S (BranchId)
    SELECT CAST(b.Id AS INT) FROM dbo.fn_WalkInOffices(@CompId, @UserId) o
    JOIN dbo.tblBranch b ON b.Id = o.BranchId AND b.Kind = 'store' AND b.IsActive = 1;

    CREATE TABLE #D (BranchId INT NOT NULL, Day DATE NOT NULL, DoorCount INT NULL, WalkIns INT NOT NULL, Footfall INT NOT NULL,
                     CapturedWalkIns INT NOT NULL, Bills INT NOT NULL, Revenue DECIMAL(18,2) NOT NULL);
    INSERT INTO #D
    SELECT BranchId, Day, DoorCount, WalkIns, Footfall, CapturedWalkIns, Bills, Revenue
    FROM dbo.fn_FootfallDays(@CompId, @From, @ToEx, @UserId)
    WHERE Day IN (@Today, @Prev);
    INSERT INTO #S (BranchId) SELECT DISTINCT d.BranchId FROM #D d WHERE NOT EXISTS (SELECT 1 FROM #S s WHERE s.BranchId = d.BranchId);

    -- RS1 totals
    SELECT @Today AS Day, @Prev AS PrevDay,
           ISNULL(SUM(CASE WHEN Day = @Today THEN Footfall END), 0) AS Footfall,
           ISNULL(SUM(CASE WHEN Day = @Today THEN WalkIns END), 0) AS WalkIns,
           CAST(CASE WHEN SUM(CASE WHEN Day = @Today THEN DoorCount END) > 0
                     THEN SUM(CASE WHEN Day = @Today THEN CapturedWalkIns END) * 100.0 / SUM(CASE WHEN Day = @Today THEN DoorCount END) END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(SUM(CASE WHEN Day = @Today THEN Bills END), 0) AS Bills,
           CAST(ISNULL(SUM(CASE WHEN Day = @Today THEN Revenue END), 0) AS DECIMAL(18,2)) AS Revenue,
           CAST(CASE WHEN SUM(CASE WHEN Day = @Today THEN Footfall END) > 0
                     THEN SUM(CASE WHEN Day = @Today THEN Bills END) * 100.0 / SUM(CASE WHEN Day = @Today THEN Footfall END) END AS DECIMAL(9,1)) AS ConversionPct,
           ISNULL(SUM(CASE WHEN Day = @Prev THEN Footfall END), 0) AS PrevFootfall,
           ISNULL(SUM(CASE WHEN Day = @Prev THEN WalkIns END), 0) AS PrevWalkIns,
           CAST(CASE WHEN SUM(CASE WHEN Day = @Prev THEN DoorCount END) > 0
                     THEN SUM(CASE WHEN Day = @Prev THEN CapturedWalkIns END) * 100.0 / SUM(CASE WHEN Day = @Prev THEN DoorCount END) END AS DECIMAL(9,1)) AS PrevCapturedPct,
           ISNULL(SUM(CASE WHEN Day = @Prev THEN Bills END), 0) AS PrevBills,
           CAST(ISNULL(SUM(CASE WHEN Day = @Prev THEN Revenue END), 0) AS DECIMAL(18,2)) AS PrevRevenue,
           CAST(CASE WHEN SUM(CASE WHEN Day = @Prev THEN Footfall END) > 0
                     THEN SUM(CASE WHEN Day = @Prev THEN Bills END) * 100.0 / SUM(CASE WHEN Day = @Prev THEN Footfall END) END AS DECIMAL(9,1)) AS PrevConversionPct,
           (SELECT COUNT(*) FROM #S) AS Stores
    FROM #D;

    -- RS2 per showroom
    SELECT s.BranchId, b.BranchName, CAST(b.ParentId AS INT) AS ParentId, pb.BranchName AS ParentName,
           ISNULL(t.Footfall, 0) AS Footfall, ISNULL(t.WalkIns, 0) AS WalkIns, t.DoorCount,
           CAST(CASE WHEN t.DoorCount > 0 THEN t.CapturedWalkIns * 100.0 / t.DoorCount END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(t.Bills, 0) AS Bills, ISNULL(t.Revenue, 0) AS Revenue,
           CAST(CASE WHEN t.Footfall > 0 THEN t.Bills * 100.0 / t.Footfall END AS DECIMAL(9,1)) AS ConversionPct,
           ISNULL(p.Footfall, 0) AS PrevFootfall, ISNULL(p.WalkIns, 0) AS PrevWalkIns, p.DoorCount AS PrevDoorCount,
           CAST(CASE WHEN p.DoorCount > 0 THEN p.CapturedWalkIns * 100.0 / p.DoorCount END AS DECIMAL(9,1)) AS PrevCapturedPct,
           ISNULL(p.Bills, 0) AS PrevBills, ISNULL(p.Revenue, 0) AS PrevRevenue,
           CAST(CASE WHEN p.Footfall > 0 THEN p.Bills * 100.0 / p.Footfall END AS DECIMAL(9,1)) AS PrevConversionPct
    FROM #S s
    JOIN dbo.tblBranch b ON b.Id = s.BranchId
    LEFT JOIN dbo.tblBranch pb ON pb.Id = b.ParentId
    LEFT JOIN #D t ON t.BranchId = s.BranchId AND t.Day = @Today
    LEFT JOIN #D p ON p.BranchId = s.BranchId AND p.Day = @Prev
    ORDER BY pb.BranchName, b.BranchName;
END
GO

-- ===========================================================================
-- §8 menu rows (EPCRM and TestCRM only), keyed on Route; filler columns as 149.
-- Menus come from tblMenu.Module joined to tblGroupModule; no tblGroupAccess rows.
-- ===========================================================================
IF DB_NAME() IN (N'EPCRM', N'TestCRM')
BEGIN
    DECLARE @Sales164 INT = (SELECT TOP (1) Id FROM dbo.tblMenu WHERE Route = N'/sales' AND ISNULL(ParentId, 0) = 0 ORDER BY Id);
    DECLARE @Rpt164   INT = (SELECT TOP (1) ParentId FROM dbo.tblMenu WHERE Route = N'/reports/sales/team' ORDER BY Id);
    IF @Sales164 IS NULL OR @Rpt164 IS NULL
        RAISERROR('164 §8: Sales or Sales Reports menu parent not found; the walk-in menu rows were not added.', 10, 1);
    ELSE
        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        SELECT n.ParentId, n.Title, NULL, 0, 1, 0, 1, NULL, NULL, 1, n.Route, n.Module,
               ISNULL((SELECT MAX(m.SortOrder) FROM dbo.tblMenu m WHERE m.ParentId = n.ParentId), 0) + 1
        FROM (VALUES (@Sales164, 'Walk-ins', N'/sales/walk-ins',         'leads'),
                     (@Rpt164,   'Footfall', N'/reports/sales/footfall', 'sales_reports')) n (ParentId, Title, Route, Module)
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblMenu m WHERE m.Route = n.Route);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT CompId, Id, Value FROM dbo.tblLookup WHERE Kind = 'lead_source' AND Code = 'walkin';   -- one per company
--   SELECT OBJECT_ID('dbo.tblWalkIn'), OBJECT_ID('dbo.tblFootfall');                             -- not NULL
--   SELECT name FROM sys.objects WHERE name IN ('fn_WalkInOffices','fn_VisibleWalkIns','sp_SaveWalkIn','sp_FetchWalkIns',
--     'sp_WalkInReturning','sp_SaveFootfall','fn_FootfallRows','fn_FootfallDays','sp_RptFootfall','sp_RptFootfallRows',
--     'sp_WalkInToday');                                                                            -- 11 rows
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveLead') AND name = '@WalkInId';   -- 1 row
--   SELECT Id, ParentId, Description, Route, Module, SortOrder FROM dbo.tblMenu
--   WHERE Route IN (N'/sales/walk-ins', N'/reports/sales/footfall');                              -- 2 rows (EPCRM / TestCRM)
--   sp_SaveLead regression (rolled back): a lead saved without @WalkInId behaves as before:
--     BEGIN TRAN; EXEC dbo.sp_SaveLead @CompId = <comp>, @BranchId = <branch>, @UserId = <admin>, @Name = N'V164', @MobileNo = '9000000164';
--     -- one row, 200 'Lead saved successfully'
--     ROLLBACK;
--   Walk-in scenario (rolled back; <store> a Kind = 'store' office, <sp> a salesperson based there):
--     BEGIN TRAN;
--     EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <sp>, @BranchId = <store>, @Mobile = '9000000001', @Name = N'A',
--          @Pincode = '110085', @Outcome = 'browsing';                                       -- 200, LeadId NULL
--     EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <sp>, @BranchId = <store>, @Mobile = '9000000002', @Name = N'B',
--          @Pincode = '110085', @Outcome = 'followup', @FollowUpAt = '<tomorrow 11:00>';     -- 2 result sets; last 200 with LeadId
--     EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <sp>, @BranchId = <store>, @Mobile = '9000000003', @Name = N'C',
--          @Pincode = '110085', @Outcome = 'purchased', @BillAmount = 45000;                 -- 200 with CustomerId
--     EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <sp>, @BranchId = <store>, @Mobile = '900000000', @Name = N'D',
--          @Pincode = '110085', @Outcome = 'browsing';                                       -- 400 'Enter a 10-digit mobile number'
--     EXEC dbo.sp_SaveFootfall @CompId = <comp>, @UserId = <mgr>, @BranchId = <store>, @DoorCount = 6;   -- 200
--     EXEC dbo.sp_RptFootfall @CompId = <comp>, @UserId = <mgr>;
--       -- RS1 <store>: Footfall 6, WalkIns 3, CapturedPct 50.0, Bills 1, Revenue 45000, ConversionPct 16.7
--       -- RS5 totals = the sum of RS1 columns; RS4 rows sum to RS5 WalkIns / Bills / Revenue
--     EXEC dbo.sp_RptFootfallRows @CompId = <comp>, @UserId = <mgr>, @BranchId = <store>;   -- 3 rows, Total 3
--     EXEC dbo.sp_RptFootfallRows @CompId = <comp>, @UserId = <mgr>, @Kind = 'bill';        -- Total = RS5 Bills, AmountTotal = Revenue
--     EXEC dbo.sp_WalkInToday @CompId = <comp>, @UserId = <mgr>;                            -- RS1 = today's RS5
--     ROLLBACK;
-- ===========================================================================
