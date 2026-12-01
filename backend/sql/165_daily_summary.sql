-- ===========================================================================
-- 165 — owner's nightly summary: tblDailySummary, the summary time setting,
--       the figures, the insert-once save that notifies admins, the read.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §5 (+ §16).
--       Incentives (Phase 2) and floor alerts (Phase 3) are not here.
--       Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 162-164:
--   Apply to EPCRM first; other client databases only after EPCRM is signed off.
--   e.g.  sqlcmd -I -S <server> -d EPCRM -i 165_daily_summary.sql
--
-- Altered objects, each copied from its live definition (2026-12-01), which
-- was byte-identical (MD5 of sys.sql_modules.definition) in all seven client
-- databases (EPCRM, TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM, SolarTest):
--   sp_SaveCompanySetting (+ @SummaryAtMin), sp_FetchWorkSettings (RS1 +
--   SummaryAtMin), sp_FetchLiveCompanies (+ SummaryAtMin). Changed lines carry
--   "-- 165". sp_CreateNotification is called as-is (identical in all seven).
--
-- Rules carried here:
--   * tblDailySummary is written only by sp_SaveDailySummary; UNIQUE
--     (CompId, Day) is the double-fire guard (a second tick or a second
--     container writes nothing and notifies nobody).
--   * Recipients = active members of the company's active IsAdmin roles.
--     Notification Type 'daily_summary', EntityType 'summary', EntityId =
--     tblDailySummary.Id, Body = the first 1000 characters of the text.
--   * Footfall figures read fn_FootfallDays (164) and nothing else; new leads
--     by channel = tblLeads created that day (the 'new' family's own rule:
--     CreatedAt in the day, visible through fn_VisibleLeads when scoped).
--   * Daily summary menu row: EPCRM and TestCRM only.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.fn_FootfallDays') IS NULL OR OBJECT_ID('dbo.sp_CreateNotification') IS NULL
BEGIN
    RAISERROR('165: apply 162-164 first (fn_FootfallDays missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 tables
-- ===========================================================================
IF OBJECT_ID('dbo.tblDailySummary', 'U') IS NULL
CREATE TABLE dbo.tblDailySummary (
    Id           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tblDailySummary PRIMARY KEY,
    CompId       INT            NOT NULL,
    Day          DATE           NOT NULL,
    Body         NVARCHAR(MAX)  NOT NULL,
    FiguresJson  NVARCHAR(MAX)  NULL CONSTRAINT CK_tblDailySummary_Json CHECK (FiguresJson IS NULL OR ISJSON(FiguresJson) = 1),
    CreatedAt    DATETIME       NOT NULL CONSTRAINT DF_tblDailySummary_CreatedAt DEFAULT (GETDATE()),
    CONSTRAINT UQ_tblDailySummary_CompId_Day UNIQUE (CompId, Day)
);
GO

IF COL_LENGTH('dbo.tblCompanySetting', 'SummaryAtMin') IS NULL
    ALTER TABLE dbo.tblCompanySetting ADD SummaryAtMin INT NULL;   -- minutes from midnight; NULL = off
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tblCompanySetting_SummaryAtMin')
    ALTER TABLE dbo.tblCompanySetting ADD CONSTRAINT CK_tblCompanySetting_SummaryAtMin
        CHECK (SummaryAtMin IS NULL OR SummaryAtMin BETWEEN 0 AND 1439);
GO

-- ===========================================================================
-- §2 altered settings procedures
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 165: dbo.sp_SaveCompanySetting from its live definition. + @SummaryAtMin
--      (NULL leaves the column, the @CallbackCap precedent; -1 turns the summary off).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 149: dbo.sp_SaveCompanySetting from its live definition. + @CallStartMin, @CallEndMin, @CallbackCap (NULL leaves the column, the @CommissionDueOn precedent).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_SaveCompanySetting
    @CompId            BIGINT,
    @LateGraceMin      INT,
    @SessionBufferMin  INT,
    @WarnPct           INT,
    @NotifyNotSignedIn BIT,
    @GoLiveDate        DATE = NULL,
    @CommissionDueOn   VARCHAR(10) = NULL,  -- 107: NULL leaves the column as it is
    @CallStartMin      INT = NULL,          -- 149: calling hours, minutes of the day; NULL leaves the column
    @CallEndMin        INT = NULL,          -- 149
    @CallbackCap       INT = NULL,          -- 149: open callbacks a caller may hold
    @SummaryAtMin      INT = NULL           -- 165: nightly summary time, minutes of the day; NULL leaves it, -1 turns it off
AS
BEGIN
    SET NOCOUNT ON;

    IF @LateGraceMin IS NULL OR @LateGraceMin NOT BETWEEN 0 AND 120
    BEGIN SELECT 400 AS ResponseCode, 'Late grace must be 0 to 120 minutes' AS ResponseMess; RETURN; END
    IF @SessionBufferMin IS NULL OR @SessionBufferMin NOT BETWEEN 0 AND 480
    BEGIN SELECT 400 AS ResponseCode, 'Session buffer must be 0 to 480 minutes' AS ResponseMess; RETURN; END
    IF @WarnPct IS NULL OR @WarnPct NOT BETWEEN 50 AND 95
    BEGIN SELECT 400 AS ResponseCode, 'Warn at must be 50 to 95 percent' AS ResponseMess; RETURN; END
    IF @CommissionDueOn IS NOT NULL AND @CommissionDueOn NOT IN ('manual','convert')   -- 107
    BEGIN SELECT 400 AS ResponseCode, 'Choose when commission becomes payable' AS ResponseMess; RETURN; END
    IF (@CallStartMin IS NOT NULL AND @CallStartMin NOT BETWEEN 0 AND 1440)   -- 149
       OR (@CallEndMin IS NOT NULL AND @CallEndMin NOT BETWEEN 0 AND 1440)
    BEGIN SELECT 400 AS ResponseCode, 'Calling hours must be within the day' AS ResponseMess; RETURN; END
    IF COALESCE(@CallStartMin, (SELECT CallStartMin FROM dbo.tblCompanySetting WHERE CompId = @CompId), 540)   -- 149
       >= COALESCE(@CallEndMin, (SELECT CallEndMin FROM dbo.tblCompanySetting WHERE CompId = @CompId), 1260)
    BEGIN SELECT 400 AS ResponseCode, 'Calling hours must start before they end' AS ResponseMess; RETURN; END
    IF @CallbackCap IS NOT NULL AND @CallbackCap NOT BETWEEN 1 AND 200   -- 149
    BEGIN SELECT 400 AS ResponseCode, 'Callback cap must be 1 to 200' AS ResponseMess; RETURN; END
    IF @SummaryAtMin IS NOT NULL AND @SummaryAtMin <> -1 AND @SummaryAtMin NOT BETWEEN 0 AND 1439   -- 165
    BEGIN SELECT 400 AS ResponseCode, 'Summary time must be within the day' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        UPDATE dbo.tblCompanySetting WITH (UPDLOCK, HOLDLOCK)
           SET LateGraceMin = @LateGraceMin, SessionBufferMin = @SessionBufferMin, WarnPct = @WarnPct,
               NotifyNotSignedIn = ISNULL(@NotifyNotSignedIn, 1), GoLiveDate = @GoLiveDate,
               CommissionDueOn = ISNULL(@CommissionDueOn, CommissionDueOn),   -- 107
               CallStartMin = ISNULL(@CallStartMin, CallStartMin), CallEndMin = ISNULL(@CallEndMin, CallEndMin),   -- 149
               CallbackCap = ISNULL(@CallbackCap, CallbackCap),   -- 149
               SummaryAtMin = CASE WHEN @SummaryAtMin IS NULL THEN SummaryAtMin WHEN @SummaryAtMin = -1 THEN NULL ELSE @SummaryAtMin END,   -- 165
               UpdatedAt = GETDATE()
         WHERE CompId = @CompId;
        IF @@ROWCOUNT = 0
            INSERT INTO dbo.tblCompanySetting (CompId, LateGraceMin, SessionBufferMin, WarnPct, NotifyNotSignedIn, GoLiveDate, CommissionDueOn,
                                               CallStartMin, CallEndMin, CallbackCap, SummaryAtMin)   -- 149, 165
            VALUES (@CompId, @LateGraceMin, @SessionBufferMin, @WarnPct, ISNULL(@NotifyNotSignedIn, 1), @GoLiveDate, ISNULL(@CommissionDueOn, 'manual'),
                    ISNULL(@CallStartMin, 540), ISNULL(@CallEndMin, 1260), ISNULL(@CallbackCap, 20),   -- 149
                    CASE WHEN @SummaryAtMin >= 0 THEN @SummaryAtMin END);   -- 165
        COMMIT;
        SELECT 200 AS ResponseCode, 'Settings saved' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT 500 AS ResponseCode, CAST(ERROR_MESSAGE() AS VARCHAR(400)) AS ResponseMess;
    END CATCH
END
GO

-- ---------------------------------------------------------------------------
-- 165: dbo.sp_FetchWorkSettings from its live definition. RS1 + SummaryAtMin.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 149: dbo.sp_FetchWorkSettings from its live definition. RS1 + CallStartMin, CallEndMin, CallbackCap.
-- ---------------------------------------------------------------------------
-- RS1–RS3 exactly as 099; RS4 now reads the policy. 107: RS1 also returns CommissionDueOn.
CREATE OR ALTER PROCEDURE dbo.sp_FetchWorkSettings
    @CompId BIGINT
AS
BEGIN
    SET NOCOUNT ON;

    -- RS1 always one row (defaults when the company has no settings row yet).
    SELECT ISNULL(s.LateGraceMin, 10)                   AS LateGraceMin,
           ISNULL(s.SessionBufferMin, 120)              AS SessionBufferMin,
           ISNULL(s.WarnPct, 80)                        AS WarnPct,
           ISNULL(s.NotifyNotSignedIn, CAST(1 AS BIT))  AS NotifyNotSignedIn,
           s.GoLiveDate,
           ISNULL(s.CommissionDueOn, 'manual')          AS CommissionDueOn,  -- 107
           ISNULL(s.CallStartMin, 540)                  AS CallStartMin,     -- 149
           ISNULL(s.CallEndMin, 1260)                   AS CallEndMin,       -- 149
           ISNULL(s.CallbackCap, 20)                    AS CallbackCap,      -- 149
           s.SummaryAtMin                               AS SummaryAtMin      -- 165: NULL = off
    FROM (SELECT 1 AS x) d
    LEFT JOIN dbo.tblCompanySetting s ON s.CompId = @CompId;

    -- RS2 shifts. The default also counts users with no shift of their own.
    SELECT w.Id, w.Name, w.IsDefault, w.DaysJson,
           (SELECT COUNT(*) FROM dbo.tblUser u
             WHERE u.CompId = @CompId AND u.IsActive = 1
               AND (u.WorkCalendarId = w.Id OR (w.IsDefault = 1 AND u.WorkCalendarId IS NULL))) AS UserCount
    FROM dbo.tblWorkCalendar w
    WHERE w.CompId = @CompId
    ORDER BY w.IsDefault DESC, w.Name;

    -- RS3 holidays from a year ago onward.
    SELECT h.Id, h.HolidayDate, h.Name, h.BranchId, b.BranchName
    FROM dbo.tblHoliday h
    LEFT JOIN dbo.tblBranch b ON b.Id = h.BranchId
    WHERE h.CompId = @CompId
      AND h.HolidayDate >= DATEADD(YEAR, -1, CAST(GETDATE() AS DATE))
    ORDER BY h.HolidayDate;

    -- RS4 TAT policy (100).
    SELECT CAST(Priority AS VARCHAR(30)) AS Priority, Minutes
    FROM dbo.tblTaskTatPolicy
    WHERE CompId = @CompId
    ORDER BY CASE Priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END;
END
GO

-- ---------------------------------------------------------------------------
-- 165: dbo.sp_FetchLiveCompanies from its live definition. + SummaryAtMin.
-- ---------------------------------------------------------------------------

CREATE OR ALTER PROCEDURE dbo.sp_FetchLiveCompanies
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CompId, SummaryAtMin FROM dbo.tblCompanySetting   -- 165: + SummaryAtMin (the sweep's summary step)
    WHERE GoLiveDate IS NOT NULL AND GoLiveDate <= CAST(GETDATE() AS DATE);
END
GO

-- ===========================================================================
-- §3 figures, save, read
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_DailySummaryFigures: the numbers behind one day's text.
--   @Day NULL = today. @UserId NULL = the whole company (the nightly run);
--   a user id scopes every set through that user's visibility
--   (fn_FootfallDays / fn_VisibleLeads / fn_VisibleTickets).
--   RS1 store totals, RS2 per showroom (revenue first; zeros included),
--   RS3 new leads by channel, RS4 complaints, RS5 stock-out models.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_DailySummaryFigures
    @CompId INT,
    @Day    DATE = NULL,
    @UserId INT  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Day = ISNULL(@Day, CAST(GETDATE() AS DATE));
    IF @UserId <= 0 SET @UserId = NULL;
    DECLARE @From DATETIME = @Day, @ToEx DATETIME = DATEADD(DAY, 1, CAST(@Day AS DATETIME));

    CREATE TABLE #S (BranchId INT NOT NULL PRIMARY KEY);
    IF @UserId IS NULL
        INSERT INTO #S (BranchId)
        SELECT CAST(b.Id AS INT) FROM dbo.tblBranch b
        CROSS APPLY dbo.fn_CompanyOffice(@CompId, b.Id) co
        WHERE b.Kind = 'store';
    ELSE
        INSERT INTO #S (BranchId)
        SELECT CAST(b.Id AS INT) FROM dbo.fn_WalkInOffices(@CompId, @UserId) o
        JOIN dbo.tblBranch b ON b.Id = o.BranchId AND b.Kind = 'store' AND b.IsActive = 1;

    CREATE TABLE #D (BranchId INT NOT NULL PRIMARY KEY, DoorCount INT NULL, WalkIns INT NOT NULL, Footfall INT NOT NULL,
                     CapturedWalkIns INT NOT NULL, Bills INT NOT NULL, Revenue DECIMAL(18,2) NOT NULL);
    INSERT INTO #D
    SELECT BranchId, DoorCount, WalkIns, Footfall, CapturedWalkIns, Bills, Revenue
    FROM dbo.fn_FootfallDays(@CompId, @From, @ToEx, @UserId);
    INSERT INTO #S (BranchId) SELECT d.BranchId FROM #D d WHERE NOT EXISTS (SELECT 1 FROM #S s WHERE s.BranchId = d.BranchId);

    -- RS1 store totals
    SELECT @Day AS Day,
           ISNULL(SUM(d.Footfall), 0) AS Footfall, ISNULL(SUM(d.WalkIns), 0) AS WalkIns, SUM(d.DoorCount) AS DoorCount,
           CAST(CASE WHEN SUM(d.DoorCount) > 0 THEN SUM(d.CapturedWalkIns) * 100.0 / SUM(d.DoorCount) END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(SUM(d.Bills), 0) AS Bills, CAST(ISNULL(SUM(d.Revenue), 0) AS DECIMAL(18,2)) AS Revenue,
           CAST(CASE WHEN SUM(d.Bills) > 0 THEN SUM(d.Revenue) / SUM(d.Bills) END AS DECIMAL(18,2)) AS AvgBill,
           CAST(CASE WHEN SUM(d.Footfall) > 0 THEN SUM(d.Bills) * 100.0 / SUM(d.Footfall) END AS DECIMAL(9,1)) AS ConversionPct,
           (SELECT COUNT(*) FROM #S) AS Stores,
           (SELECT COUNT(*) FROM #S s WHERE NOT EXISTS (SELECT 1 FROM #D x WHERE x.BranchId = s.BranchId AND x.WalkIns > 0)) AS StoresWithoutWalkIns
    FROM #S s LEFT JOIN #D d ON d.BranchId = s.BranchId;

    -- RS2 per showroom
    SELECT s.BranchId, b.BranchName, CAST(b.ParentId AS INT) AS ParentId, pb.BranchName AS ParentName,
           ISNULL(d.Footfall, 0) AS Footfall, ISNULL(d.WalkIns, 0) AS WalkIns, d.DoorCount,
           CAST(CASE WHEN d.DoorCount > 0 THEN d.CapturedWalkIns * 100.0 / d.DoorCount END AS DECIMAL(9,1)) AS CapturedPct,
           ISNULL(d.Bills, 0) AS Bills, ISNULL(d.Revenue, 0) AS Revenue,
           CAST(CASE WHEN d.Footfall > 0 THEN d.Bills * 100.0 / d.Footfall END AS DECIMAL(9,1)) AS ConversionPct
    FROM #S s
    JOIN dbo.tblBranch b ON b.Id = s.BranchId
    LEFT JOIN dbo.tblBranch pb ON pb.Id = b.ParentId
    LEFT JOIN #D d ON d.BranchId = s.BranchId
    ORDER BY ISNULL(d.Revenue, 0) DESC, ISNULL(d.Bills, 0) DESC, ISNULL(d.WalkIns, 0) DESC, b.BranchName;

    -- RS3 new leads by channel
    SELECT l.SourceId, ISNULL(src.Value, N'No source') AS SourceName, COUNT(*) AS Leads
    FROM dbo.tblLeads l
    LEFT JOIN dbo.tblLookup src ON src.Id = l.SourceId
    WHERE l.CompId = @CompId AND l.CreatedAt >= @From AND l.CreatedAt < @ToEx
      AND (@UserId IS NULL OR l.Id IN (SELECT LeadId FROM dbo.fn_VisibleLeads(@CompId, @UserId)))
    GROUP BY l.SourceId, src.Value
    ORDER BY COUNT(*) DESC, SourceName;

    -- RS4 complaints, as of now: active, past SLA (overdue on read), escalated
    SELECT ISNULL(SUM(1), 0) AS OpenComplaints,
           ISNULL(SUM(CASE WHEN t.DueAt < GETDATE() THEN 1 ELSE 0 END), 0) AS PastSla,
           ISNULL(SUM(CASE WHEN t.EscalatedTo IS NOT NULL THEN 1 ELSE 0 END), 0) AS LiveEscalations,
           ISNULL(SUM(CASE WHEN t.CreatedAt >= @From AND t.CreatedAt < @ToEx THEN 1 ELSE 0 END), 0) AS OpenedTodayStillOpen
    FROM dbo.tblTicket t
    JOIN dbo.tblLookup s ON s.Id = t.StatusId AND s.Code IN ('open', 'onhold')
    WHERE t.CompId = @CompId
      AND (@UserId IS NULL OR t.Id IN (SELECT TicketId FROM dbo.fn_VisibleTickets(@CompId, @UserId)));

    -- RS5 stock-out models: active models that have stock rows, all at 0 (first 20 by code)
    SELECT TOP (20) p.Id AS ProductId, p.Code, p.Name, COUNT(*) OVER () AS StockOutModels
    FROM dbo.tblProduct p
    WHERE p.CompId = @CompId AND p.IsActive = 1
      AND EXISTS (SELECT 1 FROM dbo.tblStock s WHERE s.CompId = @CompId AND s.ProductId = p.Id)
      AND NOT EXISTS (SELECT 1 FROM dbo.tblStock s WHERE s.CompId = @CompId AND s.ProductId = p.Id AND s.Qty > 0)
    ORDER BY p.Code;
END
GO

-- ---------------------------------------------------------------------------
-- sp_SaveDailySummary: the only writer of tblDailySummary. Inserts the day's
--   text once; on that insert, one 'daily_summary' notification per active
--   admin-role member. A second call for the same day changes nothing.
--   RS1 status (+ Created, Notified), RS2 the notified users.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveDailySummary
    @CompId      INT,
    @Day         DATE,
    @Body        NVARCHAR(MAX),
    @FiguresJson NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Body = NULLIF(LTRIM(RTRIM(@Body)), N'');
    IF ISNULL(@CompId, 0) <= 0 OR @Day IS NULL OR @Body IS NULL
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId, Day and Body are required' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified; RETURN; END
    IF @FiguresJson IS NOT NULL AND ISJSON(@FiguresJson) = 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Figures must be JSON' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified; RETURN; END

    DECLARE @Id INT;
    DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
    BEGIN TRY
        BEGIN TRAN;
        SELECT @Id = Id FROM dbo.tblDailySummary WITH (UPDLOCK, HOLDLOCK) WHERE CompId = @CompId AND Day = @Day;
        IF @Id IS NOT NULL
        BEGIN
            COMMIT;
            SELECT @Id AS Id, 200 AS ResponseCode, 'Summary already saved for this day' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified;
            SELECT CAST(NULL AS INT) AS UserId, CAST(NULL AS BIGINT) AS NotificationId WHERE 1 = 0;
            RETURN;
        END

        INSERT INTO dbo.tblDailySummary (CompId, Day, Body, FiguresJson) VALUES (@CompId, @Day, @Body, @FiguresJson);
        SET @Id = CAST(SCOPE_IDENTITY() AS INT);

        DECLARE @Title VARCHAR(200) = 'Daily summary - ' + FORMAT(@Day, 'd MMM yyyy');
        DECLARE @NBody NVARCHAR(1000) = LEFT(@Body, 1000);
        DECLARE @u INT, @ub BIGINT;
        DECLARE r CURSOR LOCAL FAST_FORWARD FOR
            SELECT DISTINCT u.Id, ISNULL(u.BranchId, 0)
            FROM dbo.tblUser u
            JOIN dbo.tblUserGroupMap m ON m.UserId = u.Id
            JOIN dbo.tblUserGroups g   ON g.Id = m.GroupId AND g.IsActive = 1 AND g.IsAdmin = 1 AND g.CompId = @CompId
            WHERE u.CompId = @CompId AND u.IsActive = 1;
        OPEN r;
        FETCH NEXT FROM r INTO @u, @ub;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @u, @Type = 'daily_summary', @EntityType = 'summary', @EntityId = @Id,
                @ActorUserId = NULL, @Title = @Title, @Body = @NBody,
                @CompId = @CompId, @BranchId = @ub, @SkipSelf = 0;
            FETCH NEXT FROM r INTO @u, @ub;
        END
        CLOSE r; DEALLOCATE r;

        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Summary saved' AS ResponseMess, CAST(1 AS BIT) AS Created,
               (SELECT COUNT(*) FROM @ntf WHERE NotificationId IS NOT NULL) AS Notified;
        SELECT UserId, NotificationId FROM @ntf WHERE NotificationId IS NOT NULL ORDER BY UserId;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        IF ERROR_NUMBER() IN (2601, 2627)      -- another container saved it a moment ago
        BEGIN
            SELECT (SELECT Id FROM dbo.tblDailySummary WHERE CompId = @CompId AND Day = @Day) AS Id, 200 AS ResponseCode,
                   'Summary already saved for this day' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified;
            SELECT CAST(NULL AS INT) AS UserId, CAST(NULL AS BIGINT) AS NotificationId WHERE 1 = 0;
        END
        ELSE
            SELECT ISNULL(@Id, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified;
    END CATCH
END
GO

-- ---------------------------------------------------------------------------
-- sp_FetchDailySummary: the stored text of one day (0 rows when none yet).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_FetchDailySummary
    @CompId INT,
    @Day    DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT Id, CompId, Day, Body, FiguresJson, CreatedAt
    FROM dbo.tblDailySummary
    WHERE CompId = @CompId AND Day = @Day;
END
GO

-- ===========================================================================
-- §4 menu row (EPCRM and TestCRM only): Sales Reports -> Daily summary
-- ===========================================================================
IF DB_NAME() IN (N'EPCRM', N'TestCRM')
BEGIN
    DECLARE @Rpt165 INT = (SELECT TOP (1) ParentId FROM dbo.tblMenu WHERE Route = N'/reports/sales/team' ORDER BY Id);
    IF @Rpt165 IS NULL
        RAISERROR('165 §4: Sales Reports menu parent not found; the Daily summary menu row was not added.', 10, 1);
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.tblMenu WHERE Route = N'/reports/sales/daily-summary')
        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        VALUES (@Rpt165, 'Daily summary', NULL, 0, 1, 0, 1, NULL, NULL, 1, N'/reports/sales/daily-summary', 'sales_reports',
                ISNULL((SELECT MAX(m.SortOrder) FROM dbo.tblMenu m WHERE m.ParentId = @Rpt165), 0) + 1);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT OBJECT_ID('dbo.tblDailySummary'), COL_LENGTH('dbo.tblCompanySetting','SummaryAtMin');   -- not NULL
--   SELECT name FROM sys.procedures WHERE name IN ('sp_DailySummaryFigures','sp_SaveDailySummary','sp_FetchDailySummary');  -- 3
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveCompanySetting') AND name = '@SummaryAtMin';   -- 1
--   EXEC dbo.sp_FetchWorkSettings @CompId = <comp>;     -- RS1 ends with SummaryAtMin
--   EXEC dbo.sp_FetchLiveCompanies;                     -- CompId, SummaryAtMin
--   SELECT Route, Module FROM dbo.tblMenu WHERE Route = N'/reports/sales/daily-summary';   -- 1 row (EPCRM / TestCRM)
--   EXEC dbo.sp_DailySummaryFigures @CompId = <comp>;   -- 5 result sets; RS2 one row per showroom
--   Once-only scenario (rolled back):
--     BEGIN TRAN;
--     EXEC dbo.sp_SaveDailySummary @CompId = <comp>, @Day = '2026-12-01', @Body = N'V165';   -- Created 1, Notified = admin members
--     EXEC dbo.sp_SaveDailySummary @CompId = <comp>, @Day = '2026-12-01', @Body = N'V165';   -- Created 0, Notified 0
--     SELECT COUNT(*) FROM dbo.tblNotifications WHERE Type = 'daily_summary';                -- = the first Notified
--     EXEC dbo.sp_FetchDailySummary @CompId = <comp>, @Day = '2026-12-01';                   -- the row
--     ROLLBACK;
-- ===========================================================================
