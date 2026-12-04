/* ===========================================================================
   183 — support (complaints) reports rebuild: one row source, two procs
   ---------------------------------------------------------------------------
   Apply by hand with sqlcmd -I (QUOTED_IDENTIFIER ON), CLAUDE.md §0.2.
   Order of databases: TestCRM, then eCRM+, SolarCRM, EPCRM, DemoCRM, MLSSCRM
   (safe on every client DB; idempotent — run it twice and nothing changes).

   APPLY TO A DATABASE IMMEDIATELY BEFORE DEPLOYING THE NEW BACKEND AND WEB
   TO IT. §5 (menu rows) and §6 (drop sp_TicketsByCategory /
   sp_ResolutionSummary) retire the old two report pages on purpose.

   Sections, in apply order:
     §1  dbo.fn_ReportTreeFor     — the in-view reporting tree for a module
         dbo.fn_ReportTree        — now a wrapper: fn_ReportTreeFor(..., 'leads'),
                                    body unchanged (sales reports untouched)
     §2  dbo.fn_SupportReportRows — every countable complaint fact, once
     §3  dbo.sp_RptSupport        — summary lines (Team / Category / Product / Ageing)
     §4  dbo.sp_RptSupportRows    — the complaints register: the rows behind a number
     §5  menu rows under 'Support Reports', keyed on Route
     §6  drop the old report procedures
     §7  verify after apply (end of file, -- comments only)

   Rulings this script carries:

   R1 — Every number is a count of fn_SupportReportRows rows. sp_RptSupport
   counts them per line, sp_RptSupportRows lists them; both run the same
   opening block, so a cell always equals its register total.

   R2 — Visibility is fn_VisibleTickets (the complaints reach), inside the row
   function. A complaint the caller cannot open is never a row, so the
   register can show the customer's mobile exactly as the complaint list does.
   Office / category / product / priority filters only narrow.

   R3 — One row per complaint per family (Metric):
     raised    — EventAt = CreatedAt
     resolved  — EventAt = ResolvedAt (resolved, or closed: sp_SetTicketStatus
                 stamps ResolvedAt on both; a reopen clears it)
     closed    — EventAt = ClosedAt, status closed
     rejected  — EventAt = ClosedAt, status rejected
     escalated — EventAt = EscalatedAt (the current escalation; a reopen clears it)
     reopened  — EventAt = the latest reopen in the period (tblTicketStatusHistory,
                 terminal -> active); one row per complaint, ReopensInPeriod says how many
     open      — open / on hold right now, undated (EventAt = CreatedAt)
   Dated families are filtered to [@From, @ToEx); NULL @From = any time.

   R4 — Every row is credited to whoever holds the complaint now
   (AssignedTo, else the logger while LoggerHolds = 1, as fn_VisibleTickets).
   The Team report rolls people up through fn_ReportTreeFor(..., 'complaints'):
   the caller is always a root, people in view by the complaints reach,
   support staff only (holders + complaints View grants + their managers).

   R5 — Time to resolve is wall-clock minutes CreatedAt -> ResolvedAt. Working
   time is not stored for complaints (DueAt is computed in Node on the working
   calendar); On time = ResolvedAt <= DueAt, so the working calendar is in it.
   =========================================================================== */
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ===========================================================================
-- §1 fn_ReportTreeFor — fn_ReportTree's body (122/131/143) with the module as
--    a parameter. 'leads' is byte-for-byte the old behaviour; 'complaints'
--    keeps the people a support report can credit (step 3b).
-- ===========================================================================
CREATE OR ALTER FUNCTION dbo.fn_ReportTreeFor
(
    @CompId BIGINT,
    @UserId INT,
    @Module VARCHAR(30)
)
RETURNS @T TABLE
(
    AncestorId INT NOT NULL,
    PersonId   INT NOT NULL,
    ChildId    INT NOT NULL,
    Depth      INT NOT NULL,
    NoManager  BIT NOT NULL,
    PRIMARY KEY (AncestorId, PersonId)
)
AS
BEGIN
    IF @Module IS NULL OR @Module NOT IN ('leads', 'complaints') RETURN;

    DECLARE @Lvl TINYINT;
    SELECT @Lvl = ISNULL(ReachLevel, 1) FROM dbo.fn_AccessScope(@CompId, @UserId, @Module);
    IF @Lvl IS NULL RETURN;

    DECLARE @P TABLE (UserId INT NOT NULL PRIMARY KEY);
    DECLARE @O TABLE (BranchId BIGINT NOT NULL PRIMARY KEY, Level TINYINT NOT NULL);
    IF @Lvl BETWEEN 2 AND 4 INSERT INTO @P (UserId) SELECT UserId FROM dbo.fn_AccessPeople(@CompId, @UserId);
    IF @Lvl IN (3, 4)       INSERT INTO @O (BranchId, Level) SELECT BranchId, Level FROM dbo.fn_AccessOffices(@CompId, @UserId);

    DECLARE @V TABLE (Id INT PRIMARY KEY, RawMgr INT NULL, Mgr INT NULL, Lvl INT NULL, NoManager BIT NOT NULL);

    -- 1. in view
    INSERT INTO @V (Id, RawMgr, NoManager)
    SELECT u.Id, u.ReportsTo,
           CASE WHEN u.ReportsTo IS NULL OR u.ReportsTo = u.Id THEN 1 ELSE 0 END
    FROM dbo.tblUser u
    WHERE u.CompId = @CompId
      AND (   u.Id = @UserId
           OR @Lvl = 5
           OR EXISTS (SELECT 1 FROM @P p WHERE p.UserId = u.Id)
           OR EXISTS (SELECT 1 FROM @O o WHERE o.BranchId = u.BranchId AND (o.Level = 3 OR @Lvl = 4)));

    -- 2. manager in view (the caller is always a root)
    UPDATE v SET Mgr = v.RawMgr
    FROM @V v
    WHERE v.RawMgr <> v.Id
      AND v.Id <> @UserId
      AND EXISTS (SELECT 1 FROM @V m WHERE m.Id = v.RawMgr);

    -- 3. walk from the roots; cut loops
    -- ponytail: depth capped at 50 levels; anyone deeper is cut like a loop member.
    UPDATE @V SET Lvl = 0 WHERE Mgr IS NULL;
    DECLARE @lvlN INT, @n INT, @cut INT;
    DECLARE @C TABLE (Id INT PRIMARY KEY, Mgr INT NULL);
    WHILE 1 = 1
    BEGIN
        SET @lvlN = 0; SET @n = 1;
        WHILE @n > 0 AND @lvlN < 50
        BEGIN
            UPDATE c SET Lvl = @lvlN + 1
            FROM @V c JOIN @V p ON p.Id = c.Mgr
            WHERE c.Lvl IS NULL AND p.Lvl = @lvlN;
            SET @n = @@ROWCOUNT;
            SET @lvlN += 1;
        END

        IF NOT EXISTS (SELECT 1 FROM @V WHERE Lvl IS NULL) BREAK;

        -- the loop members: prune unreached people nobody unreached reports to
        DELETE FROM @C;
        INSERT INTO @C (Id, Mgr) SELECT Id, Mgr FROM @V WHERE Lvl IS NULL;
        SET @n = 1;
        WHILE @n > 0
        BEGIN
            DELETE c FROM @C c WHERE NOT EXISTS (SELECT 1 FROM @C k WHERE k.Mgr = c.Id);
            SET @n = @@ROWCOUNT;
        END
        SELECT @cut = MIN(Id) FROM @C;
        IF @cut IS NULL SELECT @cut = MIN(Id) FROM @V WHERE Lvl IS NULL;   -- deeper than 50, no loop

        UPDATE @V SET Mgr = NULL, NoManager = 1, Lvl = 0 WHERE Id = @cut;
    END;

    -- 3b. only people who belong in this module's report: the caller (always a
    --     root), anyone holding the module's View through an active group (an
    --     admin group counts), anyone with history, and the managers that connect
    --     them to a root. History = every PersonId the module's row function can
    --     credit, in any period, so nobody who has a row is ever dropped.
    --     leads (143): owns a lead, a lead follow-up assigned / done, a call on a lead.
    --     complaints (183): holds a complaint (AssignedTo, or the logger while LoggerHolds).
    DECLARE @H TABLE (Id INT PRIMARY KEY);
    IF @Module = 'leads'
        INSERT INTO @H (Id)
        SELECT OwnerId    FROM dbo.tblLeads    WHERE CompId = @CompId AND OwnerId    IS NOT NULL
        UNION SELECT AssignedTo FROM dbo.tblFollowUp WHERE CompId = @CompId AND AssignedTo IS NOT NULL
        UNION SELECT DoneBy     FROM dbo.tblFollowUp WHERE CompId = @CompId AND DoneBy     IS NOT NULL
        UNION SELECT UserId     FROM dbo.tblCall     WHERE CompId = @CompId AND LeadId     IS NOT NULL;
    ELSE
        INSERT INTO @H (Id)
        SELECT AssignedTo FROM dbo.tblTicket WHERE CompId = @CompId AND AssignedTo IS NOT NULL
        UNION SELECT CreatedBy FROM dbo.tblTicket
              WHERE CompId = @CompId AND AssignedTo IS NULL AND LoggerHolds = 1 AND CreatedBy IS NOT NULL;

    DECLARE @K TABLE (Id INT PRIMARY KEY);
    INSERT INTO @K (Id)
    SELECT v.Id
    FROM @V v
    WHERE v.Id = @UserId
       OR EXISTS (SELECT 1 FROM @H h WHERE h.Id = v.Id)
       OR EXISTS (SELECT 1
                  FROM dbo.tblUser u
                  JOIN dbo.tblUserGroupMap m ON m.UserId = u.Id
                  JOIN dbo.tblUserGroups g   ON g.Id = m.GroupId AND g.IsActive = 1 AND g.CompId = @CompId
                  WHERE u.Id = v.Id AND u.CompId = @CompId AND u.IsActive = 1
                    AND (   g.IsAdmin = 1
                         OR EXISTS (SELECT 1 FROM dbo.tblGroupModule gm
                                    WHERE gm.GroupId = g.Id AND gm.Module = @Module AND gm.CanView = 1)));

    -- the managers on the way up (the kept edges of step 3; loops are already cut)
    SET @n = 1;
    WHILE @n > 0
    BEGIN
        INSERT INTO @K (Id)
        SELECT DISTINCT v.Mgr
        FROM @V v JOIN @K k ON k.Id = v.Id
        WHERE v.Mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM @K x WHERE x.Id = v.Mgr);
        SET @n = @@ROWCOUNT;
    END
    DELETE v FROM @V v WHERE NOT EXISTS (SELECT 1 FROM @K k WHERE k.Id = v.Id);

    -- 4. output: self rows + every ancestor through the kept edges (a forest now)
    WITH A AS
    (
        SELECT v.Id AS PersonId, v.Mgr AS AncestorId, v.Id AS ChildId, 1 AS Depth
        FROM @V v WHERE v.Mgr IS NOT NULL
        UNION ALL
        SELECT a.PersonId, p.Mgr, a.AncestorId, a.Depth + 1
        FROM A a JOIN @V p ON p.Id = a.AncestorId
        WHERE p.Mgr IS NOT NULL
    )
    INSERT INTO @T (AncestorId, PersonId, ChildId, Depth, NoManager)
    SELECT v.Id, v.Id, v.Id, 0, v.NoManager FROM @V v
    UNION ALL
    SELECT a.AncestorId, a.PersonId, a.ChildId, a.Depth, v.NoManager
    FROM A a JOIN @V v ON v.Id = a.PersonId;

    RETURN;
END
GO

-- fn_ReportTree: same signature, same rows (sp_RptSales, sp_RptSalesRows,
-- fn_SalesReportRows and sp_Dashboard call it unchanged).
CREATE OR ALTER FUNCTION dbo.fn_ReportTree
(
    @CompId BIGINT,
    @UserId INT
)
RETURNS @T TABLE
(
    AncestorId INT NOT NULL,
    PersonId   INT NOT NULL,
    ChildId    INT NOT NULL,
    Depth      INT NOT NULL,
    NoManager  BIT NOT NULL,
    PRIMARY KEY (AncestorId, PersonId)
)
AS
BEGIN
    INSERT INTO @T (AncestorId, PersonId, ChildId, Depth, NoManager)
    SELECT AncestorId, PersonId, ChildId, Depth, NoManager
    FROM dbo.fn_ReportTreeFor(@CompId, @UserId, 'leads');
    RETURN;
END
GO

-- ===========================================================================
-- §2 fn_SupportReportRows — one row per visible complaint per family (R3),
--    every column the register shows. Nothing else counts complaints.
-- ===========================================================================
CREATE OR ALTER FUNCTION dbo.fn_SupportReportRows
(
    @CompId INT,
    @From   DATE,
    @ToEx   DATE,
    @UserId INT
)
RETURNS TABLE
AS
RETURN
WITH B AS
(
    SELECT t.Id AS TicketId, t.TicketNo, t.Subject, t.CreatedAt,
           t.BranchId, br.BranchName,
           t.CustomerId, c.Name AS CustomerName, c.Mobile AS CustomerMobile, t.ContactPerson,
           t.ProductId, p.Name AS ProductName, p.Code AS ModelNo, bd.Value AS BrandName,
           t.CategoryId, cat.Value AS CategoryName,
           t.Priority AS PriorityId, pr.Value AS PriorityName, pr.SortOrder AS PrioritySort,
           t.ChannelId, ch.Value AS ChannelName,
           t.StatusId, st.Value AS StatusName, st.Code AS StatusCode,
           h.HolderId AS PersonId,
           CAST(COALESCE(NULLIF(hu.FullName, ''), hu.Username) AS NVARCHAR(200)) AS AssigneeName,
           t.DueAt,
           CAST(CASE WHEN x.IsActive = 1 AND t.DueAt < n.Now THEN 1 ELSE 0 END AS BIT) AS IsOverdue,
           CASE WHEN x.IsActive = 1 AND t.DueAt < n.Now THEN DATEDIFF(MINUTE, t.DueAt, n.Now) END AS OverdueMins,
           t.ResolvedAt, t.ClosedAt, rs.Value AS ResolutionName,
           CASE WHEN t.ResolvedAt IS NOT NULL THEN DATEDIFF(MINUTE, t.CreatedAt, t.ResolvedAt) END AS ResolveMins,
           CAST(CASE WHEN t.ResolvedAt IS NULL OR t.DueAt IS NULL THEN NULL
                     WHEN t.ResolvedAt <= t.DueAt THEN 1 ELSE 0 END AS BIT) AS OnTime,
           ISNULL(ro.ReopenCount, 0) AS ReopenCount, ISNULL(ro.ReopensInPeriod, 0) AS ReopensInPeriod, ro.LastReopenAt,
           t.EscalatedTo, CAST(COALESCE(NULLIF(eu.FullName, ''), eu.Username) AS NVARCHAR(200)) AS EscalatedToName, t.EscalatedAt,
           t.BrandTicketNo,
           x.IsActive,
           CASE WHEN x.IsActive = 1 THEN DATEDIFF(MINUTE, t.CreatedAt, n.Now) END AS AgeMins,
           CAST(CASE WHEN x.IsActive = 0 THEN NULL
                     WHEN DATEDIFF(MINUTE, t.CreatedAt, n.Now) <  1440      THEN '0_1'
                     WHEN DATEDIFF(MINUTE, t.CreatedAt, n.Now) <  3 * 1440  THEN '1_3'
                     WHEN DATEDIFF(MINUTE, t.CreatedAt, n.Now) <  7 * 1440  THEN '3_7'
                     WHEN DATEDIFF(MINUTE, t.CreatedAt, n.Now) < 15 * 1440  THEN '7_15'
                     ELSE '15p' END AS VARCHAR(4)) AS AgeBucket
    FROM dbo.fn_VisibleTickets(@CompId, @UserId) v
    JOIN dbo.tblTicket t          ON t.Id = v.TicketId AND t.CompId = @CompId
    JOIN dbo.tblLookup st         ON st.Id = t.StatusId
    JOIN dbo.tblCustomer c        ON c.Id = t.CustomerId
    LEFT JOIN dbo.tblBranch br    ON br.Id = t.BranchId
    LEFT JOIN dbo.tblProduct p    ON p.Id = t.ProductId AND p.CompId = @CompId
    LEFT JOIN dbo.tblLookup bd    ON bd.Id = COALESCE(t.BrandId, p.BrandId) AND bd.CompId = @CompId AND bd.Kind = 'brand'
    LEFT JOIN dbo.tblLookup cat   ON cat.Id = t.CategoryId
    LEFT JOIN dbo.tblLookup pr    ON pr.Id = t.Priority
    LEFT JOIN dbo.tblLookup ch    ON ch.Id = t.ChannelId
    LEFT JOIN dbo.tblLookup rs    ON rs.Id = t.ResolutionId
    LEFT JOIN dbo.tblUser eu      ON eu.Id = t.EscalatedTo
    CROSS APPLY (SELECT GETDATE() AS Now) n
    CROSS APPLY (SELECT CASE WHEN st.Code IN ('open', 'onhold') THEN 1 ELSE 0 END AS IsActive) x
    CROSS APPLY (SELECT COALESCE(t.AssignedTo, CASE WHEN t.LoggerHolds = 1 THEN t.CreatedBy END) AS HolderId) h
    LEFT JOIN dbo.tblUser hu      ON hu.Id = h.HolderId
    OUTER APPLY (SELECT COUNT(*) AS ReopenCount,
                        SUM(CASE WHEN (@From IS NULL OR sh.ChangedAt >= @From) AND (@ToEx IS NULL OR sh.ChangedAt < @ToEx)
                                 THEN 1 ELSE 0 END) AS ReopensInPeriod,
                        MAX(CASE WHEN (@From IS NULL OR sh.ChangedAt >= @From) AND (@ToEx IS NULL OR sh.ChangedAt < @ToEx)
                                 THEN sh.ChangedAt END) AS LastReopenAt
                 FROM dbo.tblTicketStatusHistory sh
                 JOIN dbo.tblLookup fs ON fs.Id = sh.FromStatusId AND fs.Code IN ('resolved', 'closed', 'rejected')
                 JOIN dbo.tblLookup ts ON ts.Id = sh.ToStatusId   AND ts.Code IN ('open', 'onhold')
                 WHERE sh.TicketId = t.Id AND sh.CompId = @CompId) ro
)
SELECT f.Metric, f.EventAt, B.*
FROM B
CROSS APPLY (VALUES
    (CAST('raised' AS VARCHAR(12)), B.CreatedAt),
    ('resolved',  B.ResolvedAt),
    ('closed',    CASE WHEN B.StatusCode = 'closed'   THEN B.ClosedAt END),
    ('rejected',  CASE WHEN B.StatusCode = 'rejected' THEN B.ClosedAt END),
    ('escalated', B.EscalatedAt),
    ('reopened',  B.LastReopenAt),
    ('open',      CASE WHEN B.IsActive = 1 THEN B.CreatedAt END)
) f (Metric, EventAt)
WHERE f.EventAt IS NOT NULL
  AND (   f.Metric = 'open'
       OR ((@From IS NULL OR f.EventAt >= @From) AND (@ToEx IS NULL OR f.EventAt < @ToEx)));
GO

-- ===========================================================================
-- §3 sp_RptSupport — summary lines. @GroupBy team | category | product |
--    priority (the Ageing report: open complaints only, "Raised in" dates).
--    The opening block is the same in sp_RptSupportRows; change both together.
--    RS1 lines (totals are summed in Node) · RS2 path to @NodeId · RS3 NodeOk.
-- ===========================================================================
CREATE OR ALTER PROCEDURE dbo.sp_RptSupport
    @CompId     INT,
    @FromDate   DATE        = NULL,
    @ToDate     DATE        = NULL,
    @GroupBy    VARCHAR(12),
    @NodeId     INT         = NULL,
    @BranchId   INT         = NULL,
    @CategoryId INT         = NULL,
    @ProductId  INT         = NULL,
    @PriorityId INT         = NULL,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    IF @GroupBy IS NULL OR @GroupBy NOT IN ('team', 'category', 'product', 'priority')
    BEGIN RAISERROR('sp_RptSupport: @GroupBy must be team, category, product or priority.', 16, 1); RETURN; END;

    -- opening block, same in sp_RptSupportRows -----------------------------
    DECLARE @ToEx DATE = DATEADD(DAY, 1, @ToDate);
    SELECT * INTO #T FROM dbo.fn_ReportTreeFor(@CompId, @UserId, 'complaints');
    SELECT r.* INTO #R
    FROM dbo.fn_SupportReportRows(@CompId, @FromDate, @ToEx, @UserId) r
    WHERE (@BranchId   IS NULL OR r.BranchId   = @BranchId)
      AND (@CategoryId IS NULL OR r.CategoryId = @CategoryId)
      AND (@ProductId  IS NULL OR r.ProductId  = @ProductId)
      AND (@PriorityId IS NULL OR r.PriorityId = @PriorityId)
      AND (@GroupBy <> 'priority' OR r.Metric = 'open')
      -- Ageing and the register: open complaints "Raised in" the dates
      AND NOT (@GroupBy IN ('priority', 'register') AND r.Metric = 'open'
               AND (   (@FromDate IS NOT NULL AND r.CreatedAt <  @FromDate)
                    OR (@ToEx     IS NOT NULL AND r.CreatedAt >= @ToEx)));
    -- end of the opening block ---------------------------------------------

    CREATE TABLE #Map (PersonId INT PRIMARY KEY, GroupKey INT NOT NULL);
    CREATE TABLE #L (GroupKey INT NULL, LineKind VARCHAR(10) NOT NULL, Ord INT NOT NULL,
                     NoManager BIT NOT NULL, TeamSize INT NOT NULL,
                     GroupLabel NVARCHAR(200) NULL, IsActive BIT NOT NULL DEFAULT 1, SortKey INT NULL);
    DECLARE @NodeOk BIT = 1, @Me INT, @Level INT;

    IF @GroupBy = 'team'
    BEGIN
        -- as sp_RptSales: the level's direct reports rolled up, the level person's own
        -- rows on their own line, every other root rolled up over its subtree.
        SELECT @Me = PersonId FROM #T WHERE Depth = 0 AND PersonId = @UserId;
        IF @NodeId IS NOT NULL
        BEGIN
            IF EXISTS (SELECT 1 FROM #T WHERE AncestorId = @NodeId AND Depth >= 1) SET @Level = @NodeId;
            ELSE SET @NodeOk = 0;
        END
        ELSE IF EXISTS (SELECT 1 FROM #T WHERE AncestorId = @Me AND Depth >= 1) SET @Level = @Me;

        INSERT INTO #Map (PersonId, GroupKey) SELECT PersonId, ChildId FROM #T WHERE AncestorId = @Level;

        IF @NodeId IS NULL
        BEGIN
            IF @Level IS NULL AND @Me IS NOT NULL INSERT INTO #Map (PersonId, GroupKey) VALUES (@Me, @Me);
            INSERT INTO #Map (PersonId, GroupKey)
            SELECT t.PersonId, t.AncestorId
            FROM #T t
            WHERE t.AncestorId <> ISNULL(@Me, -1)
              AND NOT EXISTS (SELECT 1 FROM #T up WHERE up.PersonId = t.AncestorId AND up.Depth >= 1);
        END;

        INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize)
        SELECT k.GroupKey,
               CASE WHEN k.GroupKey = @Level THEN 'own'
                    WHEN s.TeamSize > 1      THEN 'team' ELSE 'person' END,
               CASE WHEN k.GroupKey = @Level THEN 3
                    WHEN lv.IsLevel = 1      THEN 1
                    WHEN k.GroupKey = @Me    THEN 3
                    WHEN t0.NoManager = 1    THEN 4 ELSE 2 END,
               CASE WHEN lv.IsLevel = 0 AND k.GroupKey <> ISNULL(@Me, -1) THEN t0.NoManager ELSE 0 END,
               s.TeamSize
        FROM (SELECT DISTINCT GroupKey FROM #Map) k
        JOIN #T t0 ON t0.AncestorId = k.GroupKey AND t0.PersonId = k.GroupKey
        CROSS APPLY (SELECT COUNT(*) AS TeamSize FROM #T s WHERE s.AncestorId = k.GroupKey) s
        CROSS APPLY (SELECT CASE WHEN EXISTS (SELECT 1 FROM #T c WHERE c.AncestorId = @Level AND c.ChildId = k.GroupKey)
                                 THEN 1 ELSE 0 END AS IsLevel) lv;

        -- visible complaints nobody holds (rows are visible-only, so this widens nothing)
        IF @NodeId IS NULL AND EXISTS (SELECT 1 FROM #R WHERE PersonId IS NULL)
            INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize) VALUES (NULL, 'unassigned', 5, 0, 0);
    END;

    -- every counted row with its line key
    SELECT CASE @GroupBy WHEN 'category' THEN r.CategoryId WHEN 'product' THEN r.ProductId
                         WHEN 'priority' THEN r.PriorityId ELSE m.GroupKey END AS GroupKey,
           r.*
    INTO #G
    FROM #R r
    LEFT JOIN #Map m ON m.PersonId = r.PersonId
    WHERE @GroupBy <> 'team'
       OR m.PersonId IS NOT NULL
       OR (r.PersonId IS NULL AND EXISTS (SELECT 1 FROM #L WHERE LineKind = 'unassigned'));

    IF @GroupBy <> 'team'
        INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize)
        SELECT DISTINCT GroupKey, 'group', CASE WHEN GroupKey IS NULL THEN 2 ELSE 1 END, 0, 1 FROM #G;

    UPDATE l SET
        GroupLabel = CASE WHEN l.LineKind = 'unassigned' THEN N'Unassigned complaints'
                          WHEN @GroupBy = 'team'     THEN CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200))
                          WHEN @GroupBy = 'product'  THEN ISNULL(CAST(p.Name + ISNULL(N' · ' + NULLIF(p.Code, ''), N'') AS NVARCHAR(200)), N'No product')
                          WHEN @GroupBy = 'category' THEN ISNULL(lk.Value, N'No category')
                          ELSE ISNULL(lk.Value, N'No priority') END,
        IsActive   = CASE WHEN @GroupBy = 'team' AND l.LineKind <> 'unassigned' THEN ISNULL(u.IsActive, 0) ELSE 1 END,
        SortKey    = CASE WHEN @GroupBy = 'priority' THEN lk.SortOrder END
    FROM #L l
    LEFT JOIN dbo.tblUser    u  ON u.Id  = l.GroupKey AND @GroupBy = 'team'
    LEFT JOIN dbo.tblProduct p  ON p.Id  = l.GroupKey AND @GroupBy = 'product'
    LEFT JOIN dbo.tblLookup  lk ON lk.Id = l.GroupKey AND @GroupBy IN ('category', 'priority');

    -- RS1 lines
    SELECT l.GroupKey, l.GroupLabel, l.LineKind, l.TeamSize, l.IsActive, l.NoManager, l.Ord,
           SUM(CASE WHEN g.Metric = 'raised'    THEN 1 ELSE 0 END) AS Raised,
           SUM(CASE WHEN g.Metric = 'resolved'  THEN 1 ELSE 0 END) AS Resolved,
           SUM(CASE WHEN g.Metric = 'closed'    THEN 1 ELSE 0 END) AS Closed,
           SUM(CASE WHEN g.Metric = 'rejected'  THEN 1 ELSE 0 END) AS Rejected,
           SUM(CASE WHEN g.Metric = 'reopened'  THEN 1 ELSE 0 END) AS Reopened,
           SUM(CASE WHEN g.Metric = 'escalated' THEN 1 ELSE 0 END) AS Escalated,
           SUM(CASE WHEN g.Metric = 'resolved' AND g.OnTime = 1 THEN 1 ELSE 0 END) AS OnTime,
           SUM(CASE WHEN g.Metric = 'resolved' AND g.OnTime = 0 THEN 1 ELSE 0 END) AS Late,
           ISNULL(SUM(CASE WHEN g.Metric = 'resolved' THEN CAST(g.ResolveMins AS BIGINT) END), 0) AS ResolveMinsSum,
           SUM(CASE WHEN g.Metric = 'open' THEN 1 ELSE 0 END) AS OpenNow,
           SUM(CASE WHEN g.Metric = 'open' AND g.StatusCode = 'onhold' THEN 1 ELSE 0 END) AS OnHoldNow,
           SUM(CASE WHEN g.Metric = 'open' AND g.IsOverdue = 1 THEN 1 ELSE 0 END) AS OverdueNow,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeBucket = '0_1'  THEN 1 ELSE 0 END) AS Age0_1,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeBucket = '1_3'  THEN 1 ELSE 0 END) AS Age1_3,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeBucket = '3_7'  THEN 1 ELSE 0 END) AS Age3_7,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeBucket = '7_15' THEN 1 ELSE 0 END) AS Age7_15,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeBucket = '15p'  THEN 1 ELSE 0 END) AS Age15p
    FROM #L l
    LEFT JOIN #G g ON ISNULL(g.GroupKey, -1) = ISNULL(l.GroupKey, -1)
    GROUP BY l.GroupKey, l.GroupLabel, l.LineKind, l.TeamSize, l.IsActive, l.NoManager, l.Ord, l.SortKey
    HAVING COUNT(g.Metric) > 0
        OR (@GroupBy = 'team' AND l.LineKind <> 'unassigned' AND l.IsActive = 1)
    ORDER BY l.Ord, ISNULL(l.SortKey, 0), l.GroupLabel;

    -- RS2 path: the node's ancestors from the top down, the caller left out, then the node
    SELECT CAST(ROW_NUMBER() OVER (ORDER BY t.Depth DESC) AS INT) AS Ord, t.AncestorId AS Id,
           CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS Name
    FROM #T t
    JOIN dbo.tblUser u ON u.Id = t.AncestorId
    WHERE @GroupBy = 'team' AND @NodeOk = 1 AND t.PersonId = @NodeId
      AND t.AncestorId <> ISNULL(@UserId, -1)
    ORDER BY t.Depth DESC;

    -- RS3
    SELECT @NodeOk AS NodeOk;
END
GO

-- ===========================================================================
-- §4 sp_RptSupportRows — the complaints register. The rows behind any number
--    of sp_RptSupport (same opening block), or the register itself
--    (@GroupBy 'register'), narrowed by the register's own filters.
--    RS1 the page · RS2 totals of the whole filtered set + paging · RS3 who
--    (@PersonId's name, for the heading).
-- ===========================================================================
CREATE OR ALTER PROCEDURE dbo.sp_RptSupportRows
    @CompId         INT,
    @FromDate       DATE          = NULL,
    @ToDate         DATE          = NULL,
    @GroupBy        VARCHAR(12),
    @Metric         VARCHAR(12),
    @PersonId       INT           = NULL,
    @Rollup         BIT           = 0,
    @Unassigned     BIT           = 0,
    @GroupKey       INT           = NULL,
    @GroupKeyIsNull BIT           = 0,
    @Flag           VARCHAR(12)   = NULL,
    @AgeBucket      VARCHAR(4)    = NULL,
    @BranchId       INT           = NULL,
    @CategoryId     INT           = NULL,
    @ProductId      INT           = NULL,
    @PriorityId     INT           = NULL,
    @StatusCode     VARCHAR(12)   = NULL,
    @SearchTerm     NVARCHAR(200) = NULL,
    @SortBy         VARCHAR(20)   = NULL,
    @SortDir        VARCHAR(4)    = NULL,
    @PageNumber     INT           = 1,
    @PageSize       INT           = 25,
    @UserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    IF @GroupBy IS NULL OR @GroupBy NOT IN ('team', 'category', 'product', 'priority', 'register')
    BEGIN RAISERROR('sp_RptSupportRows: @GroupBy must be team, category, product, priority or register.', 16, 1); RETURN; END;
    IF @Metric IS NULL OR @Metric NOT IN ('raised', 'resolved', 'closed', 'rejected', 'reopened', 'escalated', 'open')
    BEGIN RAISERROR('sp_RptSupportRows: unknown @Metric.', 16, 1); RETURN; END;

    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 25) < 1 THEN 25 WHEN @PageSize > 1000 THEN 1000 ELSE @PageSize END;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), N'');
    SET @Rollup = ISNULL(@Rollup, 0); SET @Unassigned = ISNULL(@Unassigned, 0); SET @GroupKeyIsNull = ISNULL(@GroupKeyIsNull, 0);
    DECLARE @Asc BIT = CASE WHEN @SortDir = 'asc' THEN 1 ELSE 0 END;
    DECLARE @Digits VARCHAR(50) = CASE WHEN @SearchTerm IS NOT NULL
                                        AND REPLACE(REPLACE(@SearchTerm, ' ', ''), '-', '') NOT LIKE '%[^0-9+]%'
                                       THEN REPLACE(REPLACE(@SearchTerm, ' ', ''), '-', '') END;

    -- opening block, same in sp_RptSupport ---------------------------------
    DECLARE @ToEx DATE = DATEADD(DAY, 1, @ToDate);
    SELECT * INTO #T FROM dbo.fn_ReportTreeFor(@CompId, @UserId, 'complaints');
    SELECT r.* INTO #R
    FROM dbo.fn_SupportReportRows(@CompId, @FromDate, @ToEx, @UserId) r
    WHERE (@BranchId   IS NULL OR r.BranchId   = @BranchId)
      AND (@CategoryId IS NULL OR r.CategoryId = @CategoryId)
      AND (@ProductId  IS NULL OR r.ProductId  = @ProductId)
      AND (@PriorityId IS NULL OR r.PriorityId = @PriorityId)
      AND (@GroupBy <> 'priority' OR r.Metric = 'open')
      AND NOT (@GroupBy IN ('priority', 'register') AND r.Metric = 'open'
               AND (   (@FromDate IS NOT NULL AND r.CreatedAt <  @FromDate)
                    OR (@ToEx     IS NOT NULL AND r.CreatedAt >= @ToEx)));
    -- end of the opening block ---------------------------------------------

    SELECT r.*,
           CAST(NULL AS DATETIME) AS SD, CAST(NULL AS BIGINT) AS SN, CAST(NULL AS NVARCHAR(200)) AS SS
    INTO #F
    FROM #R r
    WHERE r.Metric = @Metric
      -- who: a line's person (rolled up = their subtree), nobody, or every line of the Team report
      AND (   (@PersonId IS NOT NULL AND @Rollup = 1
               AND r.PersonId IN (SELECT PersonId FROM #T WHERE AncestorId = @PersonId))
           OR (@PersonId IS NOT NULL AND @Rollup = 0 AND r.PersonId = @PersonId)
           OR (@PersonId IS NULL AND @Unassigned = 1 AND r.PersonId IS NULL)
           OR (@PersonId IS NULL AND @Unassigned = 0
               AND (@GroupBy <> 'team' OR r.PersonId IS NULL OR r.PersonId IN (SELECT PersonId FROM #T))))
      -- a category / product / priority line
      AND (   (@GroupKey IS NULL AND @GroupKeyIsNull = 0)
           OR (CASE @GroupBy WHEN 'category' THEN r.CategoryId WHEN 'product' THEN r.ProductId
                             WHEN 'priority' THEN r.PriorityId END = @GroupKey)
           OR (@GroupKeyIsNull = 1 AND CASE @GroupBy WHEN 'category' THEN r.CategoryId WHEN 'product' THEN r.ProductId
                                                     WHEN 'priority' THEN r.PriorityId END IS NULL
               AND @GroupBy IN ('category', 'product', 'priority')))
      AND (@Flag IS NULL
           OR (@Flag = 'overdue' AND r.IsOverdue = 1)
           OR (@Flag = 'onhold'  AND r.StatusCode = 'onhold')
           OR (@Flag = 'ontime'  AND r.OnTime = 1)
           OR (@Flag = 'late'    AND r.OnTime = 0))
      AND (@AgeBucket IS NULL OR r.AgeBucket = @AgeBucket)
      AND (@StatusCode IS NULL OR r.StatusCode = @StatusCode
           OR (@StatusCode = 'active' AND r.StatusCode IN ('open', 'onhold')))
      AND (@SearchTerm IS NULL
           OR r.TicketNo      LIKE '%' + @SearchTerm + '%'
           OR r.Subject       LIKE '%' + @SearchTerm + '%'
           OR r.CustomerName  LIKE '%' + @SearchTerm + '%'
           OR r.CustomerMobile LIKE '%' + ISNULL(@Digits, @SearchTerm) + '%'
           OR r.ContactPerson LIKE '%' + @SearchTerm + '%'
           OR r.ModelNo       LIKE '%' + @SearchTerm + '%'
           OR r.BrandTicketNo LIKE '%' + @SearchTerm + '%');

    -- one sort key per type; NULLs always last
    UPDATE #F SET
        SD = CASE @SortBy WHEN 'raised' THEN CreatedAt WHEN 'due' THEN DueAt WHEN 'resolved' THEN ResolvedAt
                          WHEN 'closed' THEN ClosedAt WHEN 'escalated' THEN EscalatedAt END,
        SN = CASE @SortBy WHEN 'overdue' THEN OverdueMins WHEN 'resolveTime' THEN ResolveMins
                          WHEN 'age' THEN AgeMins WHEN 'priority' THEN PrioritySort WHEN 'reopened' THEN ReopenCount END,
        SS = CASE @SortBy WHEN 'ticketNo' THEN CAST(TicketNo AS NVARCHAR(200)) WHEN 'customer' THEN CustomerName
                          WHEN 'status' THEN StatusName WHEN 'assignee' THEN AssigneeName
                          WHEN 'category' THEN CategoryName WHEN 'office' THEN BranchName END;

    DECLARE @Total INT = (SELECT COUNT(*) FROM #F);

    -- RS1 the page
    SELECT f.Metric, f.EventAt, f.TicketId, f.TicketNo, f.Subject, f.CreatedAt,
           f.BranchId, f.BranchName, f.CustomerId, f.CustomerName, f.CustomerMobile, f.ContactPerson,
           f.ProductId, f.ProductName, f.ModelNo, f.BrandName,
           f.CategoryId, f.CategoryName, f.PriorityId, f.PriorityName, f.ChannelName,
           f.StatusName, f.StatusCode, f.PersonId, f.AssigneeName,
           f.DueAt, f.IsOverdue, f.OverdueMins, f.ResolvedAt, f.ClosedAt, f.ResolutionName,
           f.ResolveMins, f.OnTime, f.ReopenCount, f.ReopensInPeriod,
           f.EscalatedTo, f.EscalatedToName, f.EscalatedAt, f.BrandTicketNo, f.AgeMins, f.AgeBucket
    FROM #F f
    ORDER BY
        CASE WHEN @SortBy IS NOT NULL AND f.SD IS NULL AND f.SN IS NULL AND f.SS IS NULL THEN 1 ELSE 0 END,
        CASE WHEN @Asc = 1 THEN f.SD END ASC,  CASE WHEN @Asc = 0 THEN f.SD END DESC,
        CASE WHEN @Asc = 1 THEN f.SN END ASC,  CASE WHEN @Asc = 0 THEN f.SN END DESC,
        CASE WHEN @Asc = 1 THEN f.SS END ASC,  CASE WHEN @Asc = 0 THEN f.SS END DESC,
        f.EventAt DESC, f.TicketId DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    -- RS2 totals of the whole filtered set + paging
    SELECT @PageNumber AS CurrentPage, @PageSize AS PageSize, @Total AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages,
           ISNULL(SUM(CAST(f.IsActive AS INT)), 0)                          AS OpenNow,
           ISNULL(SUM(CAST(f.IsOverdue AS INT)), 0)                         AS OverdueNow,
           ISNULL(SUM(CASE WHEN f.ResolvedAt IS NOT NULL THEN 1 ELSE 0 END), 0) AS ResolvedN,
           ISNULL(SUM(CAST(f.ResolveMins AS BIGINT)), 0)                    AS ResolveMinsSum,
           ISNULL(SUM(CASE WHEN f.OnTime = 1 THEN 1 ELSE 0 END), 0)         AS OnTime,
           ISNULL(SUM(CASE WHEN f.OnTime = 0 THEN 1 ELSE 0 END), 0)         AS Late
    FROM #F f;

    -- RS3 the person the rows are about (the heading), same company only
    SELECT u.Id, CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS Name
    FROM dbo.tblUser u
    WHERE u.Id = @PersonId AND u.CompId = @CompId;
END
GO

-- ===========================================================================
-- §5 menu rows under 'Support Reports', keyed on Route (ids differ per DB).
--    A database without the Support Reports parent (MLSSCRM) is left alone.
--    The only table pointing at tblMenu is the legacy tblGroupAccess (MenuId);
--    its rows for the two old children go first. Menus come from tblMenu.Module
--    joined to tblGroupModule (support_reports) since 096: no new grants.
-- ===========================================================================
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRAN;

    DECLARE @Parent INT =
        COALESCE((SELECT TOP (1) ParentId FROM dbo.tblMenu
                  WHERE Route IN (N'/reports/tickets-by-category', N'/reports/resolution-summary',
                                  N'/reports/support/register') AND ISNULL(ParentId, 0) <> 0 ORDER BY Id),
                 (SELECT TOP (1) Id FROM dbo.tblMenu WHERE Description = 'Support Reports' AND ISNULL(ParentId, 0) = 0 ORDER BY Id));

    IF @Parent IS NULL
        RAISERROR('183 §5: no Support Reports menu in this database; menu rows skipped.', 10, 1);
    ELSE
    BEGIN
        DELETE ga FROM dbo.tblGroupAccess ga
        JOIN dbo.tblMenu m ON m.Id = ga.MenuId
        WHERE m.Route IN (N'/reports/tickets-by-category', N'/reports/resolution-summary') AND m.ParentId <> 0;

        DELETE FROM dbo.tblMenu
        WHERE Route IN (N'/reports/tickets-by-category', N'/reports/resolution-summary') AND ParentId <> 0;

        -- the parent pointed at the old first page; Sales Reports' parent has no route either
        UPDATE dbo.tblMenu SET Route = NULL
        WHERE Id = @Parent AND Route IN (N'/reports/tickets-by-category', N'/reports/resolution-summary');

        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        SELECT @Parent, n.Title, NULL, 0, 1, 0, 1, NULL, NULL, 1, n.Route, 'support_reports', n.SortOrder
        FROM (VALUES (N'Complaints register', N'/reports/support/register', 1),
                     (N'Team report',         N'/reports/support/team',     2),
                     (N'By category',         N'/reports/support/category', 3),
                     (N'Ageing',              N'/reports/support/ageing',   4)) n (Title, Route, SortOrder)
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblMenu m WHERE m.Route = n.Route);
    END;

    COMMIT;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    THROW;
END CATCH;
GO

-- ===========================================================================
-- §6 drop the old report procedures. Reference check 2026-12-04 on DemoCRM
--    (sys.sql_modules LIKE each name): no other module mentions them; the
--    backend routes calling them are removed in the same release.
-- ===========================================================================
DROP PROCEDURE IF EXISTS dbo.sp_TicketsByCategory;
DROP PROCEDURE IF EXISTS dbo.sp_ResolutionSummary;
GO

-- ===========================================================================
-- §7 VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
-- V1 objects (4 rows; the two old procs gone):
--   SELECT name FROM sys.objects WHERE name IN ('fn_ReportTreeFor','fn_SupportReportRows','sp_RptSupport','sp_RptSupportRows');
--   SELECT OBJECT_ID('dbo.sp_TicketsByCategory'), OBJECT_ID('dbo.sp_ResolutionSummary');      -- NULL, NULL
-- V2 fn_ReportTree unchanged for sales (same rows both ways, 0 rows each):
--   DECLARE @c INT = <comp>, @u INT = <a manager>;
--   SELECT * FROM dbo.fn_ReportTree(@c, @u) EXCEPT SELECT * FROM dbo.fn_ReportTreeFor(@c, @u, 'leads');
--   SELECT * FROM dbo.fn_ReportTreeFor(@c, @u, 'leads') EXCEPT SELECT * FROM dbo.fn_ReportTree(@c, @u);
-- V3 a cell equals its register total (Team report, this month, the caller's Total line):
--   EXEC dbo.sp_RptSupport @CompId = <comp>, @FromDate = '2026-12-01', @ToDate = '2026-12-31', @GroupBy = 'team', @UserId = <admin>;
--   EXEC dbo.sp_RptSupportRows @CompId = <comp>, @FromDate = '2026-12-01', @ToDate = '2026-12-31', @GroupBy = 'team',
--        @Metric = 'raised', @UserId = <admin>;        -- RS2.TotalRecords = SUM(Raised) of RS1 above
-- V4 the register sees exactly the complaint list's set (admin, any time):
--   EXEC dbo.sp_RptSupportRows @CompId = <comp>, @GroupBy = 'register', @Metric = 'raised', @UserId = <admin>;
--   -- TotalRecords = SELECT COUNT(*) FROM dbo.fn_VisibleTickets(<comp>, <admin>)
-- V5 menus (4 rows under Support Reports; none on MLSSCRM):
--   SELECT Id, ParentId, Description, Route, Module, SortOrder FROM dbo.tblMenu
--   WHERE Route LIKE N'/reports/support/%' OR Route IN (N'/reports/tickets-by-category', N'/reports/resolution-summary');
