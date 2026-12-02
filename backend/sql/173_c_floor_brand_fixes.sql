-- ===========================================================================
-- 173_c — floor help + brand desk + footfall fixes from the live F7/F8 test
--         (2026-12-02, owner ruling: nothing left for later).
-- ---------------------------------------------------------------------------
-- Apply by hand (CLAUDE.md §0.2) with -I, after 164, 171 and 172, on every DB
-- that has them (EPCRM first, then TestCRM, then the rest):
--   sqlcmd -I -S <server> -d EPCRM -i 173_c_floor_brand_fixes.sql
-- A DB without 164/171/172 is left untouched (the guard below stops the batch).
-- Idempotent: CREATE OR ALTER only; no table, column or data change.
--
--   §1 sp_SetTicketBrandRef  — once "Mark sent" is stamped the brand cannot
--      change (409); the brand complaint number stays editable.
--   §2 sp_RaiseFloorAlert    — only showroom staff raise: the raiser's home
--      office, and the showroom asked at, must be Kind 'store' (403 in words).
--   §3 sp_FetchFloorAlerts   — RS2 CanRaise (same rule) for the web/phone button.
--   §4 sp_FloorAlertSweep    — one notification per person per alert: an admin
--      who was the manager (L1) or L2 is not told again at the admins step;
--      RS1 still lists them so their banner refreshes.
--   §5 fn_FootfallDays       — a door count below the walk-ins logged that day
--      counts as the walk-ins (DoorCount = the larger; Footfall follows), so
--      Captured % can no longer pass 100 anywhere it is computed (report, Stores
--      today, nightly summary, web totals). DoorEntered = as typed.
--   §6 sp_WalkInToday        — RS2 also returns DoorEntered (the door-count edit
--      shows what was typed, not the corrected figure).
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.fn_FootfallDays') IS NULL OR OBJECT_ID('dbo.sp_FloorAlertSweep') IS NULL OR OBJECT_ID('dbo.sp_SetTicketBrandRef') IS NULL
BEGIN
    RAISERROR('173_c: apply 164, 171 and 172 first. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- §1
CREATE OR ALTER PROC dbo.sp_SetTicketBrandRef
    @CompId        INT,
    @UserId        INT,
    @TicketId      INT,
    @BrandId       INT          = NULL,
    @BrandTicketNo VARCHAR(50)  = NULL,
    @MarkSent      BIT          = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @RefGiven BIT = CASE WHEN @BrandTicketNo IS NULL THEN 0 ELSE 1 END;
    SET @BrandTicketNo = NULLIF(LTRIM(RTRIM(@BrandTicketNo)), '');
    SET @MarkSent = ISNULL(@MarkSent, 0);

    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleTickets(@CompId, @UserId) WHERE TicketId = @TicketId)
    BEGIN SELECT ISNULL(@TicketId, 0) AS Id, 404 AS ResponseCode, 'Complaint not found' AS ResponseMess; RETURN; END
    IF @BrandId IS NULL AND @RefGiven = 0 AND @MarkSent = 0
    BEGIN SELECT @TicketId AS Id, 400 AS ResponseCode, 'Nothing to change' AS ResponseMess; RETURN; END
    IF ISNULL(@BrandId, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id = @BrandId AND CompId = @CompId AND Kind = 'brand' AND IsActive = 1)
    BEGIN SELECT @TicketId AS Id, 400 AS ResponseCode, 'Pick a brand from the list' AS ResponseMess; RETURN; END

    DECLARE @log TABLE (Id INT, ResponseCode INT, ResponseMess VARCHAR(400));
    BEGIN TRY
        BEGIN TRAN;
        DECLARE @OldOverride INT, @OldRef VARCHAR(50), @SentAt DATETIME, @ProductBrand INT;
        SELECT @OldOverride = t.BrandId, @OldRef = t.BrandTicketNo, @SentAt = t.BrandSentAt, @ProductBrand = p.BrandId
        FROM dbo.tblTicket t WITH (UPDLOCK, HOLDLOCK)
        LEFT JOIN dbo.tblProduct p ON p.Id = t.ProductId
        WHERE t.Id = @TicketId AND t.CompId = @CompId;

        IF @MarkSent = 1 AND @SentAt IS NOT NULL
        BEGIN
            COMMIT;
            SELECT @TicketId AS Id, 409 AS ResponseCode,
                   'Already marked sent on ' + FORMAT(@SentAt, 'd MMM yyyy, h:mm tt') AS ResponseMess;
            RETURN;
        END

        DECLARE @NewOverride INT = CASE WHEN @BrandId IS NULL THEN @OldOverride WHEN @BrandId = 0 THEN NULL ELSE @BrandId END;
        DECLARE @Brand INT = COALESCE(@NewOverride, @ProductBrand);
        DECLARE @Name NVARCHAR(200) = (SELECT Value FROM dbo.tblLookup WHERE Id = @Brand);

        -- 173_c: once sent, the brand is fixed: BrandSentAt / BrandDueAt belong to it.
        IF @SentAt IS NOT NULL AND @BrandId IS NOT NULL AND ISNULL(@NewOverride, 0) <> ISNULL(@OldOverride, 0)
        BEGIN
            COMMIT;
            SELECT @TicketId AS Id, 409 AS ResponseCode, 'Already sent to the brand; the brand cannot change now' AS ResponseMess;
            RETURN;
        END

        IF @MarkSent = 1 AND @Brand IS NULL
        BEGIN
            COMMIT;
            SELECT @TicketId AS Id, 400 AS ResponseCode, 'Pick the brand first' AS ResponseMess;
            RETURN;
        END

        IF @BrandId IS NOT NULL AND ISNULL(@NewOverride, 0) <> ISNULL(@OldOverride, 0)
        BEGIN
            UPDATE dbo.tblTicket SET BrandId = @NewOverride, EditBy = @UserId, UpdatedAt = GETDATE() WHERE Id = @TicketId AND CompId = @CompId;
            DECLARE @s1 NVARCHAR(500) = N'Brand set to ' + ISNULL(@Name, N'the model''s brand');
            INSERT INTO @log EXEC dbo.sp_LogTicketActivity @CompId = @CompId, @TicketId = @TicketId, @UserId = @UserId,
                @Type = 'brand_set', @Summary = @s1, @MetaJSON = NULL;
        END

        IF @MarkSent = 1
        BEGIN
            DECLARE @Now DATETIME = GETDATE();
            DECLARE @Sla INT = (SELECT TatHours FROM dbo.tblLookup WHERE Id = @Brand);
            UPDATE dbo.tblTicket
            SET BrandSentAt = @Now, BrandDueAt = CASE WHEN @Sla > 0 THEN DATEADD(HOUR, @Sla, @Now) END,
                EditBy = @UserId, UpdatedAt = @Now
            WHERE Id = @TicketId AND CompId = @CompId;
            DECLARE @s2 NVARCHAR(500) = N'Sent to ' + ISNULL(@Name, N'the brand')
                + ISNULL(N' (they promise ' + CAST(@Sla AS NVARCHAR(10)) + N' h)', N'');
            DECLARE @m2 NVARCHAR(MAX) = (SELECT @Brand AS BrandId, @Sla AS SlaHours FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
            INSERT INTO @log EXEC dbo.sp_LogTicketActivity @CompId = @CompId, @TicketId = @TicketId, @UserId = @UserId,
                @Type = 'brand_sent', @Summary = @s2, @MetaJSON = @m2;
        END

        IF @RefGiven = 1 AND ISNULL(@BrandTicketNo, '') <> ISNULL(@OldRef, '')
        BEGIN
            UPDATE dbo.tblTicket SET BrandTicketNo = @BrandTicketNo, EditBy = @UserId, UpdatedAt = GETDATE() WHERE Id = @TicketId AND CompId = @CompId;
            DECLARE @s3 NVARCHAR(500) = CASE WHEN @BrandTicketNo IS NULL THEN N'Brand complaint number cleared'
                                             ELSE N'Brand complaint number ' + CAST(@BrandTicketNo AS NVARCHAR(50)) END;
            INSERT INTO @log EXEC dbo.sp_LogTicketActivity @CompId = @CompId, @TicketId = @TicketId, @UserId = @UserId,
                @Type = 'brand_ref', @Summary = @s3, @MetaJSON = NULL;
        END
        COMMIT;
        SELECT @TicketId AS Id, 200 AS ResponseCode,
               CASE WHEN @MarkSent = 1 THEN 'Marked sent to the brand' ELSE 'Brand details saved' END AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT ISNULL(@TicketId, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- §2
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

    -- 173_c: "Need help" is for showroom staff: the home office must be a store.
    IF NOT EXISTS (SELECT 1 FROM dbo.tblBranch br CROSS APPLY dbo.fn_CompanyOffice(@CompId, br.Id) co WHERE br.Id = @Home AND br.Kind = 'store')
    BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'Need help is for showroom staff; your office is not a showroom' AS ResponseMess; SELECT UserId FROM @none; RETURN; END

    SET @BranchId = ISNULL(@BranchId, @Home);
    IF @BranchId IS NULL
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick a showroom' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF @BranchId <> ISNULL(@Home, 0)
       AND NOT EXISTS (SELECT 1 FROM dbo.fn_WalkInOffices(@CompId, @UserId) o WHERE o.BranchId = @BranchId AND o.CanWrite = 1)
    BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot ask for help at that showroom' AS ResponseMess; SELECT UserId FROM @none; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.tblBranch br CROSS APPLY dbo.fn_CompanyOffice(@CompId, br.Id) co WHERE br.Id = @BranchId AND br.Kind = 'store')   -- 173_c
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

-- §3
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

    -- 173_c RS2: may the caller raise "Need help" (home office is a store)? Same rule as sp_RaiseFloorAlert.
    SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.tblUser u JOIN dbo.tblBranch b ON b.Id = u.BranchId AND b.Kind = 'store' CROSS APPLY dbo.fn_CompanyOffice(@CompId, b.Id) co
                                  WHERE u.Id = @UserId AND u.CompId = @CompId AND u.IsActive = 1)
                     THEN 1 ELSE 0 END AS BIT) AS CanRaise;
END
GO

-- §4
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
    DECLARE @tell TABLE (UserId INT, AlertId INT);   -- 173_c: realtime audience (notified + already told)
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
        WHERE a.UserId <> f.RaisedBy
          -- 173_c: one notification per person per alert: the manager (told at the raise)
          -- and L2 (told at step 1) are not told again when they are also admins.
          AND a.UserId <> ISNULL(f.L1UserId, 0) AND a.UserId <> ISNULL(f.L2UserId, 0);

        INSERT INTO @tell (UserId, AlertId)
        SELECT UserId, AlertId FROM @out
        UNION SELECT f.L1UserId, f.Id FROM @L3 l JOIN dbo.tblFloorAlert f ON f.Id = l.AlertId WHERE f.L1UserId IS NOT NULL
        UNION SELECT f.L2UserId, f.Id FROM @L3 l JOIN dbo.tblFloorAlert f ON f.Id = l.AlertId WHERE f.L2UserId IS NOT NULL;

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

    SELECT UserId, AlertId FROM @tell ORDER BY AlertId, UserId;   -- 173_c: every banner that changes
END
GO

-- §5
CREATE OR ALTER FUNCTION dbo.fn_FootfallDays (@CompId INT, @From DATETIME, @ToEx DATETIME, @UserId INT)
RETURNS TABLE
AS
RETURN
SELECT r.BranchId, r.Day,
       -- 173_c: a door count below the walk-ins logged that day is a miscount; the larger counts.
       CASE WHEN SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END) > SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END)
            THEN SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END)
            ELSE SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END) END AS DoorCount,
       SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END) AS DoorEntered,   -- 173_c: as typed (the edit control)
       SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END) AS WalkIns,
       CASE WHEN SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END) > ISNULL(SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END), 0)
            THEN SUM(CASE WHEN r.Kind = 'walkin' THEN 1 ELSE 0 END)
            ELSE SUM(CASE WHEN r.Kind = 'door' THEN r.Qty END) END AS Footfall,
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

-- §6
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
                     CapturedWalkIns INT NOT NULL, Bills INT NOT NULL, Revenue DECIMAL(18,2) NOT NULL,
                     DoorEntered INT NULL);   -- 173_c
    INSERT INTO #D
    SELECT BranchId, Day, DoorCount, WalkIns, Footfall, CapturedWalkIns, Bills, Revenue, DoorEntered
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
           ISNULL(t.Footfall, 0) AS Footfall, ISNULL(t.WalkIns, 0) AS WalkIns, t.DoorCount, t.DoorEntered,   -- 173_c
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

SET NOEXEC OFF;
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT o.name, CHARINDEX('173_c', m.definition) FROM sys.sql_modules m JOIN sys.objects o ON o.object_id = m.object_id
--   WHERE o.name IN ('sp_SetTicketBrandRef','sp_RaiseFloorAlert','sp_FetchFloorAlerts','sp_FloorAlertSweep','fn_FootfallDays','sp_WalkInToday');  -- 6 rows, all > 0
--   Captured never above 100:
--     SELECT MAX(CASE WHEN DoorCount > 0 THEN CapturedWalkIns * 100.0 / DoorCount END) FROM dbo.fn_FootfallDays(<comp>, '2026-01-01', GETDATE() + 1, NULL);   -- <= 100
--   Rolled back (<head> a head-office user, <sp> a salesperson at a store, <t> a complaint with a branded model, <agent> may edit it):
--     BEGIN TRAN;
--     EXEC dbo.sp_RaiseFloorAlert @CompId = <comp>, @UserId = <head>, @Reason = 'price';   -- 403 'Need help is for showroom staff; ...'
--     EXEC dbo.sp_FetchFloorAlerts @CompId = <comp>, @UserId = <head>;                     -- RS2 CanRaise 0
--     EXEC dbo.sp_FetchFloorAlerts @CompId = <comp>, @UserId = <sp>;                       -- RS2 CanRaise 1
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @MarkSent = 1;        -- 200
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @BrandId = <other>;   -- 409
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @BrandTicketNo = 'X1'; -- 200
--     ROLLBACK;
--   Escalation with an admin as L2 (store manager -> owner): after both steps the owner holds ONE
--   floor_escalated notification for the alert (SELECT UserId, COUNT(*) FROM dbo.tblNotifications
--   WHERE EntityType = 'floor_alert' AND EntityId = <a> AND Type = 'floor_escalated' GROUP BY UserId).
-- ===========================================================================
