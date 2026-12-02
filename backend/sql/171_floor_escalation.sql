-- ===========================================================================
-- 171 — live in-store escalation ("Need help" on the shop floor), foreground
--       only (no push): tblFloorAlert, FloorAckMin, raise / acknowledge /
--       resolve, the sweep's escalation stamps, the board fetch, the report,
--       two menu rows.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §9 as amended by
--       "Phase 2 + 3 rulings" (F7: foreground only; chain = ReportsTo; not a
--       complaint). Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md §171
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 164:
--   sqlcmd -I -S <server> -d EPCRM -i 171_floor_escalation.sql
--   EPCRM first, then TestCRM, then every other client DB (objects only; the
--   menu rows are added on EPCRM and TestCRM only).
--
-- No existing object is altered. New column tblCompanySetting.FloorAckMin
-- (NOT NULL DEFAULT 3) is read only by the new procedures.
--
-- Rules:
--   * Anyone with a home office raises for their own showroom (or another
--     office of their fn_WalkInOffices with CanWrite). L1 = the raiser's
--     ReportsTo. A raiser with no manager goes straight to the admins
--     (L2At = L3At = RaisedAt).
--   * Not acknowledged FloorAckMin minutes after the raise -> L2 = L1's
--     ReportsTo (L2At stamped once, IS NULL-guarded); no such person -> straight
--     to admins. Not acknowledged FloorAckMin minutes after L2At -> L3At, every
--     admin is told. Granularity is the 60 s sweep: a stamp can be a minute late.
--   * Who may acknowledge / resolve: anyone above the raiser on the ReportsTo
--     chain, L2, and admins. The raiser may resolve (withdraw) their own alert
--     but never acknowledge it.
--   * Every number in the report is a count / average of tblFloorAlert rows the
--     caller may see (fn_FloorAlertsFor); there is no other definition.
--
-- Idempotent: column / table / index guarded, functions and procs CREATE OR
-- ALTER, menu seeds NOT EXISTS.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.tblWalkIn', 'U') IS NULL OR OBJECT_ID('dbo.fn_WalkInOffices') IS NULL
BEGIN
    RAISERROR('171: apply 164 first (tblWalkIn / fn_WalkInOffices missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 setting + table
-- ===========================================================================
IF COL_LENGTH('dbo.tblCompanySetting', 'FloorAckMin') IS NULL
    ALTER TABLE dbo.tblCompanySetting ADD FloorAckMin INT NOT NULL
        CONSTRAINT DF_tblCompanySetting_FloorAckMin DEFAULT (3)
        CONSTRAINT CK_tblCompanySetting_FloorAckMin CHECK (FloorAckMin BETWEEN 1 AND 120);
GO

-- One "Need help" call on the shop floor. Written only by sp_RaiseFloorAlert,
-- sp_AckFloorAlert, sp_ResolveFloorAlert and sp_FloorAlertSweep.
IF OBJECT_ID('dbo.tblFloorAlert', 'U') IS NULL
CREATE TABLE dbo.tblFloorAlert (
    Id           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tblFloorAlert PRIMARY KEY,
    CompId       INT            NOT NULL,
    BranchId     INT            NOT NULL,                 -- the showroom
    RaisedBy     INT            NOT NULL,
    RaisedAt     DATETIME       NOT NULL CONSTRAINT DF_tblFloorAlert_RaisedAt DEFAULT (GETDATE()),
    Reason       VARCHAR(12)    NOT NULL,
    Note         NVARCHAR(300)  NULL,
    WalkInId     INT            NULL,
    L1UserId     INT            NULL,                     -- the raiser's ReportsTo at the raise
    L2UserId     INT            NULL,                     -- L1's ReportsTo at the first escalation
    L2At         DATETIME       NULL,
    L3At         DATETIME       NULL,                     -- admins told
    AckBy        INT            NULL,
    AckAt        DATETIME       NULL,
    ResolvedBy   INT            NULL,
    ResolvedAt   DATETIME       NULL,
    ResolveNote  NVARCHAR(300)  NULL,
    CONSTRAINT CK_tblFloorAlert_Reason CHECK (Reason IN ('price', 'stock', 'customer', 'other'))
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblFloorAlert_Open' AND object_id = OBJECT_ID('dbo.tblFloorAlert'))
    CREATE INDEX IX_tblFloorAlert_Open ON dbo.tblFloorAlert (CompId, ResolvedAt, AckAt) INCLUDE (RaisedAt, L2At, L3At);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblFloorAlert_Branch' AND object_id = OBJECT_ID('dbo.tblFloorAlert'))
    CREATE INDEX IX_tblFloorAlert_Branch ON dbo.tblFloorAlert (CompId, BranchId, RaisedAt);
GO

-- ===========================================================================
-- §2 who
-- ===========================================================================
-- Active admins of the company (IsAdmin is a role property, tblUserGroups).
CREATE OR ALTER FUNCTION dbo.fn_CompanyAdmins (@CompId BIGINT)
RETURNS TABLE
AS
RETURN
SELECT DISTINCT u.Id AS UserId, ISNULL(u.BranchId, 0) AS BranchId
FROM dbo.tblUser u
JOIN dbo.tblUserGroupMap m ON m.UserId = u.Id
JOIN dbo.tblUserGroups g   ON g.Id = m.GroupId AND g.IsActive = 1 AND g.IsAdmin = 1 AND g.CompId = @CompId
WHERE u.CompId = @CompId AND u.IsActive = 1;
GO

-- ---------------------------------------------------------------------------
-- fn_FloorAlertsFor: every alert the person may see, any date. CanAct = may
--   acknowledge / resolve (admin, L2, or the raiser reports to them through
--   the ReportsTo chain); the raiser sees their own with CanAct 0.
--   ponytail: the chain is walked 20 levels deep; a loop stops there.
-- ---------------------------------------------------------------------------
CREATE OR ALTER FUNCTION dbo.fn_FloorAlertsFor (@CompId BIGINT, @UserId INT)
RETURNS @T TABLE (AlertId INT NOT NULL PRIMARY KEY, CanAct BIT NOT NULL)
AS
BEGIN
    IF EXISTS (SELECT 1 FROM dbo.fn_CompanyAdmins(@CompId) a WHERE a.UserId = @UserId)
    BEGIN
        INSERT INTO @T (AlertId, CanAct)
        SELECT f.Id, CAST(CASE WHEN f.RaisedBy = @UserId THEN 0 ELSE 1 END AS BIT)
        FROM dbo.tblFloorAlert f WHERE f.CompId = @CompId;
        RETURN;
    END

    DECLARE @Down TABLE (UserId INT NOT NULL PRIMARY KEY);
    WITH dn AS (
        SELECT u.Id, 1 AS d FROM dbo.tblUser u
        WHERE u.CompId = @CompId AND u.ReportsTo = @UserId AND u.Id <> @UserId
        UNION ALL
        SELECT u.Id, dn.d + 1 FROM dn JOIN dbo.tblUser u ON u.ReportsTo = dn.Id AND u.CompId = @CompId
        WHERE dn.d < 20 AND u.Id <> @UserId
    )
    INSERT INTO @Down (UserId) SELECT DISTINCT Id FROM dn;

    INSERT INTO @T (AlertId, CanAct)
    SELECT f.Id,
           CAST(CASE WHEN f.RaisedBy = @UserId THEN 0 ELSE 1 END AS BIT)
    FROM dbo.tblFloorAlert f
    WHERE f.CompId = @CompId
      AND (   f.RaisedBy = @UserId
           OR f.L1UserId = @UserId
           OR (f.L2UserId = @UserId AND f.L2At IS NOT NULL)
           OR EXISTS (SELECT 1 FROM @Down d WHERE d.UserId = f.RaisedBy));
    RETURN;
END
GO

-- Everyone who has been told about an alert so far (+ the raiser): the people
-- whose banner changes when it is acknowledged or resolved.
CREATE OR ALTER FUNCTION dbo.fn_FloorAlertAudience (@CompId BIGINT, @AlertId INT)
RETURNS TABLE
AS
RETURN
SELECT f.RaisedBy AS UserId FROM dbo.tblFloorAlert f WHERE f.Id = @AlertId AND f.CompId = @CompId
UNION SELECT f.L1UserId FROM dbo.tblFloorAlert f WHERE f.Id = @AlertId AND f.CompId = @CompId AND f.L1UserId IS NOT NULL
UNION SELECT f.L2UserId FROM dbo.tblFloorAlert f WHERE f.Id = @AlertId AND f.CompId = @CompId AND f.L2UserId IS NOT NULL AND f.L2At IS NOT NULL
UNION SELECT a.UserId FROM dbo.tblFloorAlert f CROSS APPLY dbo.fn_CompanyAdmins(@CompId) a
      WHERE f.Id = @AlertId AND f.CompId = @CompId AND f.L3At IS NOT NULL;
GO

-- ===========================================================================
-- §3 raise / acknowledge / resolve
-- ===========================================================================
-- Status row first (Id, ResponseCode, ResponseMess); RS2 = UserId of everyone
-- notified (the controller emits to them).
CREATE OR ALTER PROC dbo.sp_RaiseFloorAlert
    @CompId    INT,
    @UserId    INT,
    @Reason    VARCHAR(12),
    @Note      NVARCHAR(300) = NULL,
    @BranchId  INT           = NULL,     -- NULL = the raiser's home office
    @WalkInId  INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    DECLARE @none TABLE (UserId INT);

    IF @Reason IS NULL OR @Reason NOT IN ('price', 'stock', 'customer', 'other')
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick what you need help with' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @Reason = 'other' AND @Note IS NULL
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Say what you need help with' AS ResponseMess; SELECT UserId FROM @none; RETURN; END

    DECLARE @Home INT, @Mgr INT, @Name NVARCHAR(200);
    SELECT @Home = BranchId, @Name = FullName,
           @Mgr = CASE WHEN ReportsTo <> Id THEN ReportsTo END
    FROM dbo.tblUser WHERE Id = @UserId AND CompId = @CompId AND IsActive = 1;
    IF @Name IS NULL
    BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'Unknown user' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @Mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblUser WHERE Id = @Mgr AND CompId = @CompId AND IsActive = 1)
        SET @Mgr = NULL;

    SET @BranchId = ISNULL(@BranchId, @Home);
    IF @BranchId IS NULL
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick a showroom' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @BranchId <> ISNULL(@Home, 0)
       AND NOT EXISTS (SELECT 1 FROM dbo.fn_WalkInOffices(@CompId, @UserId) o WHERE o.BranchId = @BranchId AND o.CanWrite = 1)
    BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot ask for help at that showroom' AS ResponseMess; SELECT UserId FROM @none; RETURN; END

    IF @WalkInId IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dbo.fn_VisibleWalkIns(@CompId, @UserId) v
        JOIN dbo.tblWalkIn w ON w.Id = v.WalkInId AND w.DeletedAt IS NULL
        WHERE v.WalkInId = @WalkInId)
    BEGIN SELECT 0 AS Id, 404 AS ResponseCode, 'Walk-in not found' AS ResponseMess; SELECT UserId FROM @none; RETURN; END

    DECLARE @Id INT, @Now DATETIME = GETDATE();
    DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
    BEGIN TRY
        BEGIN TRAN;
        -- A double tap or a retry: one open alert per person per minute.
        SELECT TOP (1) @Id = Id FROM dbo.tblFloorAlert WITH (UPDLOCK, HOLDLOCK)
        WHERE CompId = @CompId AND RaisedBy = @UserId AND ResolvedAt IS NULL AND RaisedAt > DATEADD(MINUTE, -1, @Now);
        IF @Id IS NOT NULL
        BEGIN
            COMMIT;
            SELECT @Id AS Id, 409 AS ResponseCode, 'You asked for help a moment ago; it is on its way' AS ResponseMess;
            SELECT UserId FROM @none;
            RETURN;
        END

        INSERT INTO dbo.tblFloorAlert (CompId, BranchId, RaisedBy, RaisedAt, Reason, Note, WalkInId, L1UserId, L2At, L3At)
        VALUES (@CompId, @BranchId, @UserId, @Now, @Reason, @Note, @WalkInId, @Mgr,
                CASE WHEN @Mgr IS NULL THEN @Now END, CASE WHEN @Mgr IS NULL THEN @Now END);
        SET @Id = CAST(SCOPE_IDENTITY() AS INT);

        DECLARE @Title VARCHAR(200) = LEFT('Help needed at ' + ISNULL((SELECT CAST(BranchName AS VARCHAR(150)) FROM dbo.tblBranch WHERE Id = @BranchId), 'the showroom')
            + ': ' + CASE @Reason WHEN 'price' THEN 'price approval' WHEN 'stock' THEN 'stock check'
                                  WHEN 'customer' THEN 'customer issue' ELSE 'other' END, 200);
        DECLARE @Body NVARCHAR(1000) = @Name + ISNULL(N' - ' + @Note, N'');
        DECLARE @u INT, @ub BIGINT;
        DECLARE r CURSOR LOCAL FAST_FORWARD FOR
            SELECT u.Id, ISNULL(u.BranchId, 0) FROM dbo.tblUser u WHERE u.Id = @Mgr
            UNION SELECT a.UserId, a.BranchId FROM dbo.fn_CompanyAdmins(@CompId) a WHERE @Mgr IS NULL;
        OPEN r;
        FETCH NEXT FROM r INTO @u, @ub;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @u, @Type = 'floor_alert', @EntityType = 'floor_alert', @EntityId = @Id,
                @ActorUserId = @UserId, @Title = @Title, @Body = @Body,
                @CompId = @CompId, @BranchId = @ub, @SkipSelf = 1;
            FETCH NEXT FROM r INTO @u, @ub;
        END
        CLOSE r; DEALLOCATE r;
        COMMIT;

        SELECT @Id AS Id, 200 AS ResponseCode,
               CASE WHEN @Mgr IS NULL THEN 'Help requested; the admins have been told' ELSE 'Help requested; your manager has been told' END AS ResponseMess;
        SELECT DISTINCT UserId FROM @ntf WHERE NotificationId IS NOT NULL;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT ISNULL(@Id, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
        SELECT UserId FROM @none;
    END CATCH
END
GO

-- Acknowledge = "I am coming". Stops the escalation clock. RS2 = everyone told
-- so far (their banners change); the raiser also gets a notification.
CREATE OR ALTER PROC dbo.sp_AckFloorAlert
    @CompId  INT,
    @UserId  INT,
    @Id      INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @none TABLE (UserId INT);
    DECLARE @CanAct BIT, @Raiser INT, @AckAt DATETIME, @ResolvedAt DATETIME;
    SELECT @CanAct = v.CanAct, @Raiser = f.RaisedBy, @AckAt = f.AckAt, @ResolvedAt = f.ResolvedAt
    FROM dbo.fn_FloorAlertsFor(@CompId, @UserId) v JOIN dbo.tblFloorAlert f ON f.Id = v.AlertId
    WHERE v.AlertId = @Id;

    IF @Raiser IS NULL
    BEGIN SELECT ISNULL(@Id, 0) AS Id, 404 AS ResponseCode, 'Alert not found' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @CanAct = 0
    BEGIN SELECT @Id AS Id, 403 AS ResponseCode, 'Someone above you on the floor acknowledges this' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @ResolvedAt IS NOT NULL
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'This alert is already resolved' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @AckAt IS NOT NULL
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Someone is already on it' AS ResponseMess; SELECT UserId FROM @none; RETURN; END

    DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
    BEGIN TRY
        BEGIN TRAN;
        UPDATE dbo.tblFloorAlert SET AckBy = @UserId, AckAt = GETDATE()
        WHERE Id = @Id AND CompId = @CompId AND AckAt IS NULL AND ResolvedAt IS NULL;
        IF @@ROWCOUNT = 0
        BEGIN
            COMMIT;
            SELECT @Id AS Id, 409 AS ResponseCode, 'Someone is already on it' AS ResponseMess; SELECT UserId FROM @none; RETURN;
        END
        DECLARE @Title VARCHAR(200) = LEFT(ISNULL((SELECT CAST(FullName AS VARCHAR(150)) FROM dbo.tblUser WHERE Id = @UserId), 'Your manager') + ' is coming to help', 200);
        INSERT INTO @ntf EXEC dbo.sp_CreateNotification
            @UserId = @Raiser, @Type = 'floor_ack', @EntityType = 'floor_alert', @EntityId = @Id,
            @ActorUserId = @UserId, @Title = @Title, @Body = NULL,
            @CompId = @CompId, @BranchId = 0, @SkipSelf = 1;
        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Acknowledged' AS ResponseMess;
        SELECT UserId FROM dbo.fn_FloorAlertAudience(@CompId, @Id);
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @Id AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess; SELECT UserId FROM @none;
    END CATCH
END
GO

-- Resolve with an optional note. An unacknowledged alert resolved by someone
-- who may act counts as acknowledged at the same moment; the raiser
-- withdrawing their own leaves it unacknowledged.
CREATE OR ALTER PROC dbo.sp_ResolveFloorAlert
    @CompId  INT,
    @UserId  INT,
    @Id      INT,
    @Note    NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    DECLARE @none TABLE (UserId INT);
    DECLARE @CanAct BIT, @Raiser INT, @ResolvedAt DATETIME;
    SELECT @CanAct = v.CanAct, @Raiser = f.RaisedBy, @ResolvedAt = f.ResolvedAt
    FROM dbo.fn_FloorAlertsFor(@CompId, @UserId) v JOIN dbo.tblFloorAlert f ON f.Id = v.AlertId
    WHERE v.AlertId = @Id;

    IF @Raiser IS NULL
    BEGIN SELECT ISNULL(@Id, 0) AS Id, 404 AS ResponseCode, 'Alert not found' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @CanAct = 0 AND @Raiser <> @UserId
    BEGIN SELECT @Id AS Id, 403 AS ResponseCode, 'You cannot resolve this alert' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @ResolvedAt IS NOT NULL
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'This alert is already resolved' AS ResponseMess; SELECT UserId FROM @none; RETURN; END

    DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
    BEGIN TRY
        BEGIN TRAN;
        UPDATE dbo.tblFloorAlert
        SET ResolvedBy = @UserId, ResolvedAt = GETDATE(), ResolveNote = @Note,
            AckBy = CASE WHEN AckAt IS NULL AND @UserId <> RaisedBy THEN @UserId ELSE AckBy END,
            AckAt = CASE WHEN AckAt IS NULL AND @UserId <> RaisedBy THEN GETDATE() ELSE AckAt END
        WHERE Id = @Id AND CompId = @CompId AND ResolvedAt IS NULL;
        IF @@ROWCOUNT = 0
        BEGIN
            COMMIT;
            SELECT @Id AS Id, 409 AS ResponseCode, 'This alert is already resolved' AS ResponseMess; SELECT UserId FROM @none; RETURN;
        END
        IF @Raiser <> @UserId
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @Raiser, @Type = 'floor_resolved', @EntityType = 'floor_alert', @EntityId = @Id,
                @ActorUserId = @UserId, @Title = 'Your help request was resolved', @Body = @Note,
                @CompId = @CompId, @BranchId = 0, @SkipSelf = 1;
        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Resolved' AS ResponseMess;
        SELECT UserId FROM dbo.fn_FloorAlertAudience(@CompId, @Id);
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @Id AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess; SELECT UserId FROM @none;
    END CATCH
END
GO

-- ===========================================================================
-- §4 sweep: the escalation stamps. Every stamp is IS NULL-guarded; a second
--   pass in the same minute stamps nothing. RS1 = (UserId, AlertId) notified.
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_FloorAlertSweep
    @CompId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Min INT = ISNULL((SELECT FloorAckMin FROM dbo.tblCompanySetting WHERE CompId = @CompId), 3);
    DECLARE @Now DATETIME = GETDATE();
    DECLARE @L2 TABLE (AlertId INT PRIMARY KEY, L2UserId INT NULL, ToAdmins BIT NOT NULL);
    DECLARE @L3 TABLE (AlertId INT PRIMARY KEY);
    DECLARE @out TABLE (UserId INT, AlertId INT);
    DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));

    BEGIN TRY
        BEGIN TRAN;
        -- Step 1: L1 did not acknowledge in time -> one level up (none -> admins).
        UPDATE f
        SET L2At = @Now,
            L2UserId = up.Id,
            L3At = CASE WHEN up.Id IS NULL THEN @Now ELSE f.L3At END
        OUTPUT inserted.Id, inserted.L2UserId, CASE WHEN inserted.L2UserId IS NULL THEN 1 ELSE 0 END INTO @L2 (AlertId, L2UserId, ToAdmins)
        FROM dbo.tblFloorAlert f
        LEFT JOIN dbo.tblUser l1 ON l1.Id = f.L1UserId
        OUTER APPLY (SELECT u.Id FROM dbo.tblUser u
                     WHERE u.Id = l1.ReportsTo AND u.CompId = @CompId AND u.IsActive = 1
                       AND u.Id <> l1.Id AND u.Id <> f.RaisedBy) up
        WHERE f.CompId = @CompId AND f.AckAt IS NULL AND f.ResolvedAt IS NULL
          AND f.L2At IS NULL AND f.RaisedAt <= DATEADD(MINUTE, -@Min, @Now);

        -- Step 2: L2 did not acknowledge in time -> the admins.
        UPDATE f SET L3At = @Now
        OUTPUT inserted.Id INTO @L3 (AlertId)
        FROM dbo.tblFloorAlert f
        WHERE f.CompId = @CompId AND f.AckAt IS NULL AND f.ResolvedAt IS NULL
          AND f.L2At IS NOT NULL AND f.L3At IS NULL AND f.L2At <= DATEADD(MINUTE, -@Min, @Now);
        INSERT INTO @L3 (AlertId) SELECT AlertId FROM @L2 WHERE ToAdmins = 1;

        INSERT INTO @out (UserId, AlertId)
        SELECT L2UserId, AlertId FROM @L2 WHERE L2UserId IS NOT NULL
        UNION
        SELECT a.UserId, l.AlertId FROM @L3 l CROSS APPLY dbo.fn_CompanyAdmins(@CompId) a
        JOIN dbo.tblFloorAlert f ON f.Id = l.AlertId
        WHERE a.UserId <> f.RaisedBy;

        DECLARE @u INT, @a INT, @Title VARCHAR(200), @Body NVARCHAR(1000);
        DECLARE r CURSOR LOCAL FAST_FORWARD FOR SELECT UserId, AlertId FROM @out;
        OPEN r;
        FETCH NEXT FROM r INTO @u, @a;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SELECT @Title = LEFT('Not answered: help needed at ' + ISNULL(CAST(b.BranchName AS VARCHAR(150)), 'a showroom'), 200),
                   @Body = ISNULL(r2.FullName, N'') + N' asked ' + CAST(DATEDIFF(MINUTE, f.RaisedAt, @Now) AS NVARCHAR(10))
                           + N' min ago' + ISNULL(N' - ' + f.Note, N'')
            FROM dbo.tblFloorAlert f
            LEFT JOIN dbo.tblBranch b ON b.Id = f.BranchId
            LEFT JOIN dbo.tblUser r2 ON r2.Id = f.RaisedBy
            WHERE f.Id = @a;
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @u, @Type = 'floor_escalated', @EntityType = 'floor_alert', @EntityId = @a,
                @ActorUserId = NULL, @Title = @Title, @Body = @Body,
                @CompId = @CompId, @BranchId = 0, @SkipSelf = 0;
            FETCH NEXT FROM r INTO @u, @a;
        END
        CLOSE r; DEALLOCATE r;
        COMMIT;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        THROW;
    END CATCH

    SELECT UserId, AlertId FROM @out ORDER BY AlertId, UserId;
END
GO

-- ===========================================================================
-- §5 reads
-- ===========================================================================
-- The board: every open alert the caller may see, plus today's resolved ones.
-- Level 1 / 2 / 3 = who has been told. WaitingOnMe = open, unacknowledged and
-- it has reached the caller (L1, L2 once escalated, an admin once at L3).
CREATE OR ALTER PROC dbo.sp_FetchFloorAlerts
    @CompId INT,
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(GETDATE() AS DATE);
    DECLARE @IsAdmin BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.fn_CompanyAdmins(@CompId) a WHERE a.UserId = @UserId) THEN 1 ELSE 0 END;

    SELECT f.Id, f.BranchId, b.BranchName, f.RaisedBy, ru.FullName AS RaisedByName, f.RaisedAt,
           f.Reason, f.Note, f.WalkInId, w.Name AS WalkInName,
           f.L1UserId, l1.FullName AS L1Name, f.L2UserId, l2.FullName AS L2Name, f.L2At, f.L3At,
           f.AckBy, ab.FullName AS AckByName, f.AckAt,
           f.ResolvedBy, rb.FullName AS ResolvedByName, f.ResolvedAt, f.ResolveNote,
           CASE WHEN f.L3At IS NOT NULL THEN 3 WHEN f.L2At IS NOT NULL THEN 2 ELSE 1 END AS Level,
           v.CanAct,
           CAST(CASE WHEN f.RaisedBy = @UserId THEN 1 ELSE 0 END AS BIT) AS Mine,
           CAST(CASE WHEN f.ResolvedAt IS NULL AND f.AckAt IS NULL
                      AND (f.L1UserId = @UserId OR (f.L2At IS NOT NULL AND f.L2UserId = @UserId) OR (f.L3At IS NOT NULL AND @IsAdmin = 1))
                      AND f.RaisedBy <> @UserId
                     THEN 1 ELSE 0 END AS BIT) AS WaitingOnMe,
           DATEDIFF(MINUTE, f.RaisedAt, GETDATE()) AS AgeMin
    FROM dbo.fn_FloorAlertsFor(@CompId, @UserId) v
    JOIN dbo.tblFloorAlert f  ON f.Id = v.AlertId
    LEFT JOIN dbo.tblBranch b ON b.Id = f.BranchId
    LEFT JOIN dbo.tblUser ru  ON ru.Id = f.RaisedBy
    LEFT JOIN dbo.tblUser l1  ON l1.Id = f.L1UserId
    LEFT JOIN dbo.tblUser l2  ON l2.Id = f.L2UserId
    LEFT JOIN dbo.tblUser ab  ON ab.Id = f.AckBy
    LEFT JOIN dbo.tblUser rb  ON rb.Id = f.ResolvedBy
    LEFT JOIN dbo.tblWalkIn w ON w.Id = f.WalkInId
    WHERE f.ResolvedAt IS NULL OR f.RaisedAt >= @Today
    ORDER BY CASE WHEN f.ResolvedAt IS NULL THEN 0 ELSE 1 END, f.RaisedAt DESC;
END
GO

-- The floor report: per showroom, over alerts RAISED in the range that the
-- caller may see. RS1 per showroom, RS2 the totals line (same expressions).
-- AvgAckMin averages acknowledged alerts only (seconds / 60, 1 decimal).
CREATE OR ALTER PROC dbo.sp_RptFloorAlerts
    @CompId   INT,
    @UserId   INT,
    @FromDate DATE = NULL,
    @ToDate   DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @FromDate = ISNULL(@FromDate, CAST(GETDATE() AS DATE));
    SET @ToDate   = ISNULL(@ToDate, @FromDate);
    IF @FromDate > @ToDate OR DATEDIFF(DAY, @FromDate, @ToDate) > 366
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick a range of up to a year, From on or before To' AS ResponseMess; RETURN; END

    SELECT f.BranchId, f.RaisedAt, f.AckAt, f.L2At, f.L3At, f.ResolvedAt
    INTO #R
    FROM dbo.fn_FloorAlertsFor(@CompId, @UserId) v
    JOIN dbo.tblFloorAlert f ON f.Id = v.AlertId
    WHERE f.RaisedAt >= @FromDate AND f.RaisedAt < DATEADD(DAY, 1, @ToDate);

    SELECT r.BranchId, b.BranchName,
           COUNT(*) AS Alerts,
           SUM(CASE WHEN r.AckAt IS NOT NULL THEN 1 ELSE 0 END) AS Acked,
           CAST(AVG(CASE WHEN r.AckAt IS NOT NULL THEN DATEDIFF(SECOND, r.RaisedAt, r.AckAt) / 60.0 END) AS DECIMAL(9,1)) AS AvgAckMin,
           SUM(CASE WHEN r.L2At IS NOT NULL THEN 1 ELSE 0 END) AS Escalated,
           SUM(CASE WHEN r.L3At IS NOT NULL THEN 1 ELSE 0 END) AS ToAdmins,
           SUM(CASE WHEN r.ResolvedAt IS NOT NULL THEN 1 ELSE 0 END) AS Resolved,
           SUM(CASE WHEN r.ResolvedAt IS NULL THEN 1 ELSE 0 END) AS StillOpen
    FROM #R r LEFT JOIN dbo.tblBranch b ON b.Id = r.BranchId
    GROUP BY r.BranchId, b.BranchName
    ORDER BY b.BranchName;

    SELECT COUNT(*) AS Alerts,
           ISNULL(SUM(CASE WHEN r.AckAt IS NOT NULL THEN 1 ELSE 0 END), 0) AS Acked,
           CAST(AVG(CASE WHEN r.AckAt IS NOT NULL THEN DATEDIFF(SECOND, r.RaisedAt, r.AckAt) / 60.0 END) AS DECIMAL(9,1)) AS AvgAckMin,
           ISNULL(SUM(CASE WHEN r.L2At IS NOT NULL THEN 1 ELSE 0 END), 0) AS Escalated,
           ISNULL(SUM(CASE WHEN r.L3At IS NOT NULL THEN 1 ELSE 0 END), 0) AS ToAdmins,
           ISNULL(SUM(CASE WHEN r.ResolvedAt IS NOT NULL THEN 1 ELSE 0 END), 0) AS Resolved,
           ISNULL(SUM(CASE WHEN r.ResolvedAt IS NULL THEN 1 ELSE 0 END), 0) AS StillOpen,
           @FromDate AS FromDate, @ToDate AS ToDate
    FROM #R r;
END
GO

-- ===========================================================================
-- §6 menu rows (EPCRM and TestCRM only), keyed on Route; filler columns as 164.
-- ===========================================================================
IF DB_NAME() IN (N'EPCRM', N'TestCRM')
BEGIN
    DECLARE @Sales171 INT = (SELECT TOP (1) Id FROM dbo.tblMenu WHERE Route = N'/sales' AND ISNULL(ParentId, 0) = 0 ORDER BY Id);
    DECLARE @Rpt171   INT = (SELECT TOP (1) ParentId FROM dbo.tblMenu WHERE Route = N'/reports/sales/team' ORDER BY Id);
    IF @Sales171 IS NULL OR @Rpt171 IS NULL
        RAISERROR('171 §6: Sales or Sales Reports menu parent not found; the floor-help menu rows were not added.', 10, 1);
    ELSE
        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        SELECT n.ParentId, n.Title, NULL, 0, 1, 0, 1, NULL, NULL, 1, n.Route, n.Module,
               ISNULL((SELECT MAX(m.SortOrder) FROM dbo.tblMenu m WHERE m.ParentId = n.ParentId), 0) + 1
        FROM (VALUES (@Sales171, 'Floor help', N'/sales/floor-help',         'leads'),
                     (@Rpt171,   'Floor help', N'/reports/sales/floor-help', 'sales_reports')) n (ParentId, Title, Route, Module)
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblMenu m WHERE m.Route = n.Route);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT COL_LENGTH('dbo.tblCompanySetting', 'FloorAckMin'), OBJECT_ID('dbo.tblFloorAlert');   -- not NULL
--   SELECT CompId, FloorAckMin FROM dbo.tblCompanySetting;                                         -- 3 everywhere
--   SELECT name FROM sys.objects WHERE name IN ('fn_CompanyAdmins','fn_FloorAlertsFor','fn_FloorAlertAudience',
--     'sp_RaiseFloorAlert','sp_AckFloorAlert','sp_ResolveFloorAlert','sp_FloorAlertSweep','sp_FetchFloorAlerts',
--     'sp_RptFloorAlerts');                                                                          -- 9 rows
--   SELECT Route, Module FROM dbo.tblMenu WHERE Route IN (N'/sales/floor-help', N'/reports/sales/floor-help');  -- 2 (EPCRM / TestCRM)
--   Scenario (rolled back; <sp> a salesperson whose ReportsTo is <mgr>, whose ReportsTo is <head>):
--     BEGIN TRAN;
--     EXEC dbo.sp_RaiseFloorAlert @CompId = <comp>, @UserId = <sp>, @Reason = 'price', @Note = N'V171';
--       -- 200 'Help requested; your manager has been told', RS2 = <mgr>
--     EXEC dbo.sp_RaiseFloorAlert @CompId = <comp>, @UserId = <sp>, @Reason = 'stock';    -- 409 (one per minute)
--     DECLARE @a INT = (SELECT MAX(Id) FROM dbo.tblFloorAlert WHERE RaisedBy = <sp>);
--     EXEC dbo.sp_AckFloorAlert @CompId = <comp>, @UserId = <sp>, @Id = @a;              -- 403 (raiser)
--     UPDATE dbo.tblFloorAlert SET RaisedAt = DATEADD(MINUTE, -4, RaisedAt) WHERE Id = @a;
--     EXEC dbo.sp_FloorAlertSweep @CompId = <comp>;      -- one row: <head>, @a   (L2At stamped)
--     EXEC dbo.sp_FloorAlertSweep @CompId = <comp>;      -- no rows (a second pass stamps nothing)
--     UPDATE dbo.tblFloorAlert SET L2At = DATEADD(MINUTE, -4, L2At) WHERE Id = @a;
--     EXEC dbo.sp_FloorAlertSweep @CompId = <comp>;      -- one row per admin (L3At stamped)
--     EXEC dbo.sp_FloorAlertSweep @CompId = <comp>;      -- no rows
--     EXEC dbo.sp_FetchFloorAlerts @CompId = <comp>, @UserId = <mgr>;   -- @a, Level 3, CanAct 1, WaitingOnMe 1
--     EXEC dbo.sp_AckFloorAlert @CompId = <comp>, @UserId = <mgr>, @Id = @a;            -- 200, RS2 = sp, mgr, head, admins
--     EXEC dbo.sp_AckFloorAlert @CompId = <comp>, @UserId = <head>, @Id = @a;           -- 409
--     EXEC dbo.sp_ResolveFloorAlert @CompId = <comp>, @UserId = <mgr>, @Id = @a, @Note = N'done';   -- 200
--     EXEC dbo.sp_RptFloorAlerts @CompId = <comp>, @UserId = <mgr>;
--       -- RS1 the store: Alerts 1, Acked 1, Escalated 1, ToAdmins 1, Resolved 1; RS2 = the sum of RS1
--     ROLLBACK;
-- ===========================================================================
