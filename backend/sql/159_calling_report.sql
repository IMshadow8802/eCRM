-- 159_calling_report.sql — the new Calling report (spec docs/superpowers/specs/2026-11-30-calling-report). ALL client DBs.
--
-- 1. tblCallHandout (new): one row each time a contact is put in a person's hands — the auto top-up
--    (sp_TopUpCallList, Via 'auto', GivenBy NULL), a manager's hand-out (sp_AssignCallContacts, 'manual'),
--    a call-back moved to someone else (sp_SetCallContactState 'move'), and a wrong tap undone, which puts
--    the contact back with the caller (sp_UndoCallResult, 'undo'). Those are the only places HeldBy is set
--    to a person (sp_SaveCallResult keeps a call-back with the caller who already holds it: not a hand-out).
--    Written with OUTPUT ... INTO in the same UPDATE, so a hand-out and its log row cannot part.
--    OUTPUT INTO forbids FOREIGN KEY and CHECK constraints on the target, so the table has none; the
--    four procs are its only writers. EXISTING HISTORY HAS NO LOG ROWS: "Given" counts from the
--    moment 159 is applied; earlier days show Given 0.
-- 2. fn_SalesReportRows: + the 'given' family (one row per caller + contact handed out in the period,
--    its latest hand-out); calling rows carry ContactId, CallbackAt, NotCalled, LeadCanOpen; a call's
--    lead status and won value travel even when the lead is out of the viewer's reach (never its id,
--    name, number or link), so Open + Won + Lost = Leads made; contact rows carry EventAt = HeldAt and
--    are visible also when their holder is in the viewer's report tree (a caller's own In hand).
--    Every other column of every non-calling family: NULL / unchanged.
-- 3. sp_RptSales: caller lines = everyone on a (not archived) list the viewer manages + anyone with a
--    row (no "Not with anyone" pool line any more); + the 159 columns (In hand now, Given, the eight
--    results (Interested splits into a lead made / 'duplicate' = already a lead or customer, no lead made), Last call, those leads now, a list's pool / leads / closed split, ListStatus).
-- 4. sp_RptSalesRows: + @Result, @CloseReason, flags inhand / notcalled / cb / cbover / pool / lead
--    (@Flag widened to VARCHAR(10)), @Metric 'given', @State on calling rows (open = not won / lost /
--    junk, lost = lost + junk); calling rows return the call's notes, try, call-back time and the
--    contact's holder / tries / last call; contact shapes oldest first; totals + WonValueTotal.
--    Each summary column and its drill filter are the same expression, so a cell = its drill's Total.
--
-- Bodies are the live definitions (identical on TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM on 2026-11-30)
-- with the 159 lines marked. Apply to TestCRM first, then eCRM+, SolarCRM, OSG, MLSSCRM:
--   sqlcmd ... -d <DB> -C -b -I -i sql/159_calling_report.sql
-- Re-runnable. Run the VERIFY AFTER APPLY block at the end (read-only) on each DB.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID('dbo.tblCallContact') IS NULL OR OBJECT_ID('dbo.fn_SalesReportRows') IS NULL
BEGIN
    RAISERROR(N'159: calling lists (149) are not on this database - nothing changed.', 16, 1);
    SET NOEXEC ON;
END
GO
-- ---------------------------------------------------------------------------
-- 1. tblCallHandout. No FK / CHECK on purpose (OUTPUT ... INTO targets cannot have them).
--    Via: auto | manual | move | undo. GivenBy: who handed it out (NULL = the auto top-up).
-- ---------------------------------------------------------------------------
IF OBJECT_ID('dbo.tblCallHandout') IS NULL
    CREATE TABLE dbo.tblCallHandout
    (
        Id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tblCallHandout PRIMARY KEY,
        CompId     INT          NOT NULL,
        CallListId INT          NOT NULL,
        ContactId  INT          NOT NULL,
        UserId     INT          NOT NULL,   -- who got it
        GivenBy    INT          NULL,
        GivenAt    DATETIME     NOT NULL,
        Via        VARCHAR(6)   NOT NULL
    );
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblCallHandout') AND name = 'IX_tblCallHandout_GivenAt')
    CREATE INDEX IX_tblCallHandout_GivenAt ON dbo.tblCallHandout (CompId, GivenAt) INCLUDE (CallListId, ContactId, UserId, Via);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblCallHandout') AND name = 'IX_tblCallHandout_Contact')
    CREATE INDEX IX_tblCallHandout_Contact ON dbo.tblCallHandout (ContactId, UserId, GivenAt);
GO
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_TopUpCallList from its live definition; + the hand-out log row (OUTPUT ... INTO dbo.tblCallHandout).
-- ---------------------------------------------------------------------------
-- ===========================================================================
-- §8 distribution engine. A contact changes hands only in these procedures.
-- The pick (both hand-outs, spec 10.4):
--     ;WITH pick AS (SELECT TOP (@Need) c.* FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
--                    WHERE c.CompId = @CompId AND c.CallListId = @L AND c.Status = 'pool'
--                      AND <the fn_CallEligible conditions, written on c itself>
--                    ORDER BY c.Priority DESC, c.Attempts, c.Id)
--     UPDATE pick SET Status = 'held', HeldBy = @To, HeldAt = GETDATE(), HeldVia = @Via, Priority = 0;
-- UPDLOCK + READPAST: two pickers in the same instant lock different rows; the
-- second skips the first one's rows instead of waiting or taking them. The
-- eligibility test sits on the hinted alias c, so it is evaluated on the row
-- under the U lock: a row another picker has just committed as 'held' fails
-- Status = 'pool' and is never overwritten. (fn_CallEligible stays for the
-- read-only counts.) IX_tblCallContact_Draw is keyed in the ORDER BY's order,
-- so TOP stops early and a concurrent picker is not starved into 0 rows.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- sp_TopUpCallList: automatic top-up for one caller. No result set (it runs
-- inside sp_SaveCallResult and sp_FetchMyCallList). Per-caller app lock, so a
-- double tap cannot draw twice; "need" is computed inside the lock. Nothing
-- outside calling hours, nothing for someone who can no longer add leads.
-- Per list the caller is on (AutoTopUp, list active, caller not paused),
-- oldest list first: refill only when they hold 0 from it (U5; callbacks do
-- not count as held, so a booked callback never blocks the next batch).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_TopUpCallList
    @CompId INT,
    @UserId INT,
    @Given  INT = 0 OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET @Given = 0;
    DECLARE @Now DATETIME = GETDATE();
    DECLARE @Min INT = DATEPART(HOUR, @Now) * 60 + DATEPART(MINUTE, @Now), @Start INT, @End INT;
    SELECT @Start = ISNULL(s.CallStartMin, 540), @End = ISNULL(s.CallEndMin, 1260)
    FROM (SELECT 1 AS x) d LEFT JOIN dbo.tblCompanySetting s ON s.CompId = @CompId;
    IF @Min < @Start OR @Min >= @End RETURN;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads') WHERE CanAdd = 1) RETURN;

    DECLARE @OwnTran BIT = CASE WHEN @@TRANCOUNT = 0 THEN 1 ELSE 0 END;
    DECLARE @Res NVARCHAR(255) = N'calltopup:' + CAST(@CompId AS NVARCHAR(12)) + N':' + CAST(@UserId AS NVARCHAR(12));
    DECLARE @rc INT, @L INT, @Need INT, @Held INT, @MaxAtt INT;
    BEGIN TRY
        IF @OwnTran = 1 BEGIN TRAN;
        EXEC @rc = sp_getapplock @Resource = @Res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
        IF @rc < 0
        BEGIN
            IF @OwnTran = 1 ROLLBACK;
            RETURN;                                                   -- busy: the next refresh tops up
        END

        DECLARE lists CURSOR LOCAL FAST_FORWARD FOR
            SELECT l.Id, ISNULL(lc.HoldSize, l.HoldSize), l.MaxAttempts
            FROM dbo.tblCallListCaller lc
            JOIN dbo.tblCallList l ON l.Id = lc.CallListId AND l.CompId = lc.CompId
            WHERE lc.CompId = @CompId AND lc.UserId = @UserId AND lc.IsPaused = 0
              AND l.AutoTopUp = 1 AND l.Status = 'active'
            ORDER BY l.CreatedAt, l.Id;
        OPEN lists;
        FETCH NEXT FROM lists INTO @L, @Need, @MaxAtt;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SELECT @Held = COUNT(*) FROM dbo.tblCallContact
            WHERE CompId = @CompId AND CallListId = @L AND HeldBy = @UserId AND Status = 'held';
            IF @Held = 0 AND @Need > 0
            BEGIN
                ;WITH pick AS (
                    SELECT TOP (@Need) c.*
                    FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE c.CompId = @CompId AND c.CallListId = @L
                      AND c.Status = 'pool'                                          -- eligibility ON the locked row (spec 10.1),
                      AND (c.NextEligibleAt IS NULL OR c.NextEligibleAt <= GETDATE())   -- never a second unlocked read
                      AND c.Attempts < @MaxAtt
                      AND NOT EXISTS (SELECT 1 FROM dbo.tblPhoneMark pm
                                      WHERE pm.CompId = c.CompId AND pm.ClearedAt IS NULL AND pm.Mark = 'dnc'
                                        AND pm.Mobile IN (c.Mobile, c.AltMobile))
                    ORDER BY c.Priority DESC, c.Attempts, c.Id
                )
                UPDATE pick SET Status = 'held', HeldBy = @UserId, HeldAt = @Now, HeldVia = 'auto', Priority = 0
                OUTPUT inserted.CompId, inserted.CallListId, inserted.Id, inserted.HeldBy, NULL, inserted.HeldAt, 'auto'
                  INTO dbo.tblCallHandout (CompId, CallListId, ContactId, UserId, GivenBy, GivenAt, Via);   -- 159: hand-out log
                SET @Given = @Given + @@ROWCOUNT;
            END
            FETCH NEXT FROM lists INTO @L, @Need, @MaxAtt;
        END
        CLOSE lists; DEALLOCATE lists;

        IF @OwnTran = 1 COMMIT;
    END TRY
    BEGIN CATCH
        -- a LOCAL cursor is deallocated when the procedure ends
        IF @OwnTran = 1 AND @@TRANCOUNT > 0 ROLLBACK;
        THROW;
    END CATCH
END

GO
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_AssignCallContacts from its live definition; + the hand-out log row (OUTPUT ... INTO dbo.tblCallHandout).
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- sp_AssignCallContacts: manual hand-out. @AssignJson [{UserId, Count}]
-- ("Ramesh gets 30"; the client splits "N equally" into this shape) or
-- @ContactIdsJson (<= 500 exact rows, still eligible ones only) + @ToUserId.
-- No cap and not blocked by calling hours; refused on a paused / archived list.
-- Every receiver must be one the giver may already hand a lead to (403, nothing
-- handed out). A receiver not on the list is added, paused for top-up.
-- One in-app notice per receiver. RS1 status + Given, Asked; RS2 UserId,
-- Given; RS3 notified UserId.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_AssignCallContacts
    @CompId         INT,
    @UserId         INT,
    @CallListId     INT,
    @AssignJson     NVARCHAR(MAX) = NULL,
    @ContactIdsJson NVARCHAR(MAX) = NULL,
    @ToUserId       INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Code INT = 200, @Mess NVARCHAR(300) = NULL, @Given INT = 0, @Asked INT = 0,
            @ListStatus VARCHAR(10), @ListName NVARCHAR(200), @ListBranch INT, @Now DATETIME = GETDATE();
    DECLARE @T TABLE (UserId INT PRIMARY KEY, Asked INT NOT NULL, Given INT NOT NULL DEFAULT 0);
    DECLARE @Ids TABLE (Id INT PRIMARY KEY);
    DECLARE @Ntf TABLE (UserId INT);
    DECLARE @n INT = 0;

    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @CallListId)
    BEGIN SELECT @Code = 404, @Mess = N'Calling list not found'; GOTO Answer; END
    DECLARE @MaxAtt INT;
    SELECT @ListStatus = Status, @ListName = Name, @ListBranch = BranchId, @MaxAtt = MaxAttempts
    FROM dbo.tblCallList WHERE Id = @CallListId AND CompId = @CompId;
    IF @ListStatus <> 'active'
    BEGIN SELECT @Code = 409, @Mess = CASE WHEN @ListStatus = 'paused' THEN N'This list is paused; nothing can be handed out'
                                          ELSE N'This list is archived' END; GOTO Answer; END

    BEGIN TRY
        IF @ContactIdsJson IS NOT NULL AND ISJSON(@ContactIdsJson) = 1
        BEGIN
            INSERT INTO @Ids (Id) SELECT DISTINCT TRY_CAST(value AS INT) FROM OPENJSON(@ContactIdsJson) WHERE TRY_CAST(value AS INT) > 0;
            IF NOT EXISTS (SELECT 1 FROM @Ids) OR ISNULL(@ToUserId, 0) <= 0
            BEGIN SELECT @Code = 400, @Mess = N'Pick the contacts and the person to give them to'; GOTO Answer; END
            IF (SELECT COUNT(*) FROM @Ids) > 500
            BEGIN SELECT @Code = 400, @Mess = N'At most 500 contacts at once'; GOTO Answer; END
            INSERT INTO @T (UserId, Asked) SELECT @ToUserId, COUNT(*) FROM @Ids;
        END
        ELSE IF @AssignJson IS NOT NULL AND ISJSON(@AssignJson) = 1
            INSERT INTO @T (UserId, Asked)
            SELECT j.UserId, SUM(j.Cnt) FROM OPENJSON(@AssignJson) WITH (UserId INT, Cnt INT '$.Count') j
            WHERE j.UserId > 0 AND j.Cnt > 0
            GROUP BY j.UserId;
    END TRY
    BEGIN CATCH
        SELECT @Code = 400, @Mess = N'Hand-out could not be read'; GOTO Answer;
    END CATCH
    IF NOT EXISTS (SELECT 1 FROM @T)
    BEGIN SELECT @Code = 400, @Mess = N'Say who gets how many'; GOTO Answer; END
    IF EXISTS (SELECT 1 FROM @T t WHERE NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) a WHERE a.Id = t.UserId))
    BEGIN SELECT @Code = 403, @Mess = N'You cannot give contacts to that person'; GOTO Answer; END
    SET @Asked = (SELECT SUM(Asked) FROM @T);

    BEGIN TRY
        BEGIN TRAN;
        INSERT INTO dbo.tblCallListCaller (CallListId, UserId, CompId, IsPaused, AddedBy)
        SELECT @CallListId, t.UserId, @CompId, 0, @UserId FROM @T t   -- 157: a hand-out no longer marks the caller paused
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblCallListCaller lc WHERE lc.CallListId = @CallListId AND lc.UserId = t.UserId);

        IF EXISTS (SELECT 1 FROM @Ids)
        BEGIN
            UPDATE c SET Status = 'held', HeldBy = @ToUserId, HeldAt = @Now, HeldVia = 'manual', Priority = 0
            OUTPUT inserted.CompId, inserted.CallListId, inserted.Id, inserted.HeldBy, @UserId, inserted.HeldAt, 'manual'
              INTO dbo.tblCallHandout (CompId, CallListId, ContactId, UserId, GivenBy, GivenAt, Via)   -- 159: hand-out log
            FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
            WHERE c.CompId = @CompId AND c.CallListId = @CallListId
              AND c.Id IN (SELECT Id FROM @Ids)
              AND c.Status = 'pool'                                  -- eligibility ON the locked row (spec 10.1),
              AND (c.NextEligibleAt IS NULL OR c.NextEligibleAt <= GETDATE())   -- never a second unlocked read
              AND c.Attempts < @MaxAtt
              AND NOT EXISTS (SELECT 1 FROM dbo.tblPhoneMark pm
                              WHERE pm.CompId = c.CompId AND pm.ClearedAt IS NULL AND pm.Mark = 'dnc'
                                AND pm.Mobile IN (c.Mobile, c.AltMobile));
            SET @n = @@ROWCOUNT;
            UPDATE @T SET Given = @n;
        END
        ELSE
        BEGIN
            DECLARE @To INT, @Need INT;
            DECLARE tg CURSOR LOCAL FAST_FORWARD FOR SELECT UserId, Asked FROM @T ORDER BY UserId;
            OPEN tg;
            FETCH NEXT FROM tg INTO @To, @Need;
            WHILE @@FETCH_STATUS = 0
            BEGIN
                ;WITH pick AS (
                    SELECT TOP (@Need) c.*
                    FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE c.CompId = @CompId AND c.CallListId = @CallListId
                      AND c.Status = 'pool'                                          -- eligibility ON the locked row (spec 10.1),
                      AND (c.NextEligibleAt IS NULL OR c.NextEligibleAt <= GETDATE())   -- never a second unlocked read
                      AND c.Attempts < @MaxAtt
                      AND NOT EXISTS (SELECT 1 FROM dbo.tblPhoneMark pm
                                      WHERE pm.CompId = c.CompId AND pm.ClearedAt IS NULL AND pm.Mark = 'dnc'
                                        AND pm.Mobile IN (c.Mobile, c.AltMobile))
                    ORDER BY c.Priority DESC, c.Attempts, c.Id
                )
                UPDATE pick SET Status = 'held', HeldBy = @To, HeldAt = @Now, HeldVia = 'manual', Priority = 0
                OUTPUT inserted.CompId, inserted.CallListId, inserted.Id, inserted.HeldBy, @UserId, inserted.HeldAt, 'manual'
                  INTO dbo.tblCallHandout (CompId, CallListId, ContactId, UserId, GivenBy, GivenAt, Via);   -- 159: hand-out log
                SET @n = @@ROWCOUNT;
                UPDATE @T SET Given = @n WHERE UserId = @To;
                FETCH NEXT FROM tg INTO @To, @Need;
            END
            CLOSE tg; DEALLOCATE tg;
        END
        SET @Given = (SELECT SUM(Given) FROM @T);

        INSERT INTO dbo.tblNotifications (UserId, Type, EntityType, EntityId, ActorUserId, Title, Body, CompId, BranchId)
        OUTPUT inserted.UserId INTO @Ntf (UserId)
        SELECT t.UserId, 'call_assigned', 'call_list', @CallListId, @UserId,
               CAST(t.Given AS VARCHAR(10)) + CASE WHEN t.Given = 1 THEN ' contact to call' ELSE ' contacts to call' END,
               LEFT(@ListName, 1000), @CompId, @ListBranch
        FROM @T t
        JOIN dbo.tblUser r ON r.Id = t.UserId AND r.CompId = @CompId AND r.IsActive = 1
        WHERE t.Given > 0 AND t.UserId <> @UserId
          AND NOT EXISTS (SELECT 1 FROM dbo.tblNotificationPreferences np
                          WHERE np.UserId = t.UserId AND np.Type = 'call_assigned' AND np.Channel = 'inapp' AND np.IsEnabled = 0);
        COMMIT;
        SET @Mess = CASE WHEN @Given < @Asked THEN CAST(@Given AS NVARCHAR(10)) + N' given, the list has no more'
                         ELSE CAST(@Given AS NVARCHAR(10)) + N' contacts given' END;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @Code = 500, @Mess = ERROR_MESSAGE(), @Given = 0;
        DELETE FROM @Ntf; UPDATE @T SET Given = 0;
    END CATCH

Answer:
    SELECT @CallListId AS Id, @Code AS ResponseCode, @Mess AS ResponseMess, @Given AS Given, @Asked AS Asked;
    SELECT UserId, Given FROM @T WHERE @Code = 200;
    SELECT DISTINCT UserId FROM @Ntf;
END

GO
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_SetCallContactState from its live definition; + the hand-out log row (OUTPUT ... INTO dbo.tblCallHandout).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_SetCallContactState (<= 500 ids):
--   remove   -> pool / held / callback rows become closed / removed (never a lead)
--   recycle  -> closed rows with reason no_response / not_interested, or dnc once
--               its mark is cleared (spec 11.6), and no live dnc on either number,
--               back to the pool with tries reset; RecycledAt / RecycledBy stamped
--   move     -> callback rows to @ToUserId (gated like a hand-out; callback cap)
--   priority -> Priority 5 on pool rows
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_SetCallContactState
    @CompId         INT,
    @UserId         INT,
    @CallListId     INT,
    @ContactIdsJson NVARCHAR(MAX),
    @Action         VARCHAR(10),
    @ToUserId       INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Ids TABLE (Id INT PRIMARY KEY);
    DECLARE @n INT = 0, @Cap INT;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @CallListId)
    BEGIN SELECT @CallListId AS Id, 404 AS ResponseCode, 'Calling list not found' AS ResponseMess, 0 AS Changed; RETURN; END
    IF @Action IS NULL OR @Action NOT IN ('remove','recycle','move','priority')
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Action must be remove, recycle, move or priority' AS ResponseMess, 0 AS Changed; RETURN; END
    IF ISJSON(ISNULL(@ContactIdsJson, '')) <> 1
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Contacts must be a JSON array' AS ResponseMess, 0 AS Changed; RETURN; END
    INSERT INTO @Ids (Id) SELECT DISTINCT TRY_CAST(value AS INT) FROM OPENJSON(@ContactIdsJson) WHERE TRY_CAST(value AS INT) > 0;
    IF NOT EXISTS (SELECT 1 FROM @Ids)
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'No contacts supplied' AS ResponseMess, 0 AS Changed; RETURN; END
    IF (SELECT COUNT(*) FROM @Ids) > 500
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'At most 500 contacts at once' AS ResponseMess, 0 AS Changed; RETURN; END

    IF @Action = 'move'
    BEGIN
        IF ISNULL(@ToUserId, 0) <= 0
           OR NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) a WHERE a.Id = @ToUserId)
        BEGIN SELECT @CallListId AS Id, 403 AS ResponseCode, 'You cannot give contacts to that person' AS ResponseMess, 0 AS Changed; RETURN; END
        SELECT @Cap = ISNULL(s.CallbackCap, 20) FROM (SELECT 1 AS x) d LEFT JOIN dbo.tblCompanySetting s ON s.CompId = @CompId;
    END

    BEGIN TRY
        BEGIN TRAN;
        IF @Action = 'remove'
        BEGIN
            UPDATE dbo.tblCallContact
               SET Status = 'closed', CloseReason = 'removed', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                   CallbackAt = NULL, CallbackReleaseAt = NULL, Priority = 0
             WHERE CompId = @CompId AND CallListId = @CallListId AND Id IN (SELECT Id FROM @Ids)
               AND Status IN ('pool','held','callback');
            SET @n = @@ROWCOUNT;
        END
        ELSE IF @Action = 'recycle'
        BEGIN
            UPDATE c
               SET Status = 'pool', CloseReason = NULL, Attempts = 0, NextEligibleAt = NULL, Priority = 0,
                   RecycledAt = GETDATE(), RecycledBy = @UserId
            FROM dbo.tblCallContact c
            WHERE c.CompId = @CompId AND c.CallListId = @CallListId AND c.Id IN (SELECT Id FROM @Ids)
              AND c.Status = 'closed' AND c.CloseReason IN ('no_response','not_interested','dnc')
              AND NOT EXISTS (SELECT 1 FROM dbo.tblPhoneMark pm
                              WHERE pm.CompId = @CompId AND pm.ClearedAt IS NULL AND pm.Mark = 'dnc'
                                AND pm.Mobile IN (c.Mobile, c.AltMobile));
            SET @n = @@ROWCOUNT;
        END
        ELSE IF @Action = 'move'
        BEGIN
            DECLARE @Moving INT = (SELECT COUNT(*) FROM dbo.tblCallContact WITH (UPDLOCK, HOLDLOCK)
                                   WHERE CompId = @CompId AND CallListId = @CallListId AND Id IN (SELECT Id FROM @Ids)
                                     AND Status = 'callback' AND HeldBy <> @ToUserId);
            IF (SELECT COUNT(*) FROM dbo.tblCallContact WHERE CompId = @CompId AND HeldBy = @ToUserId AND Status = 'callback') + @Moving > @Cap
            BEGIN
                ROLLBACK;
                SELECT @CallListId AS Id, 409 AS ResponseCode,
                       'That person would hold more than ' + CAST(@Cap AS VARCHAR(10)) + ' callbacks' AS ResponseMess, 0 AS Changed;
                RETURN;
            END
            INSERT INTO dbo.tblCallListCaller (CallListId, UserId, CompId, IsPaused, AddedBy)
            SELECT @CallListId, @ToUserId, @CompId, 0, @UserId   -- 157: a hand-out no longer marks the caller paused
            WHERE NOT EXISTS (SELECT 1 FROM dbo.tblCallListCaller WHERE CallListId = @CallListId AND UserId = @ToUserId);
            UPDATE dbo.tblCallContact
               SET HeldBy = @ToUserId, HeldAt = GETDATE(), HeldVia = 'manual',
                   CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL
            OUTPUT inserted.CompId, inserted.CallListId, inserted.Id, inserted.HeldBy, @UserId, inserted.HeldAt, 'move'
              INTO dbo.tblCallHandout (CompId, CallListId, ContactId, UserId, GivenBy, GivenAt, Via)   -- 159: hand-out log
             WHERE CompId = @CompId AND CallListId = @CallListId AND Id IN (SELECT Id FROM @Ids)
               AND Status = 'callback' AND HeldBy <> @ToUserId;
            SET @n = @@ROWCOUNT;
        END
        ELSE
        BEGIN
            UPDATE dbo.tblCallContact SET Priority = 5
             WHERE CompId = @CompId AND CallListId = @CallListId AND Id IN (SELECT Id FROM @Ids) AND Status = 'pool';
            SET @n = @@ROWCOUNT;
        END
        COMMIT;
        SELECT @CallListId AS Id, 200 AS ResponseCode, CAST(@n AS VARCHAR(10)) + ' contact(s) changed' AS ResponseMess, @n AS Changed;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @CallListId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess, 0 AS Changed;
    END CATCH
END

GO
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_UndoCallResult from its live definition; + the hand-out log row (OUTPUT ... INTO dbo.tblCallHandout).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_UndoCallResult: a wrong tap, within 2 minutes (Q9). Allowed only while
-- RS4's CanUndo holds: my attempt, not undone, not interested / dnc, the
-- contact's newest live attempt, and the contact is not a lead and not with
-- someone else. The contact returns to me as held, tries as before.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_UndoCallResult
    @CompId    INT,
    @UserId    INT,
    @AttemptId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ContactId INT, @Result VARCHAR(16), @CalledAt DATETIME, @Undone DATETIME, @Before INT,
            @Status VARCHAR(10), @HeldBy INT;
    SELECT @ContactId = ContactId, @Result = Result, @CalledAt = CalledAt, @Undone = UndoneAt, @Before = AttemptsBefore
    FROM dbo.tblCallAttempt WHERE Id = @AttemptId AND CompId = @CompId AND UserId = @UserId;
    IF @ContactId IS NULL
    BEGIN SELECT @AttemptId AS Id, 404 AS ResponseCode, 'Contact not found' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        SELECT @Status = Status, @HeldBy = HeldBy
        FROM dbo.tblCallContact WITH (UPDLOCK, HOLDLOCK) WHERE Id = @ContactId AND CompId = @CompId;

        IF @Undone IS NOT NULL OR @Result IN ('interested','dnc') OR @CalledAt < DATEADD(MINUTE, -2, GETDATE())
           OR @Status = 'lead' OR (@Status IN ('held','callback') AND @HeldBy <> @UserId)
           OR EXISTS (SELECT 1 FROM dbo.tblCallAttempt WHERE ContactId = @ContactId AND Id > @AttemptId AND UndoneAt IS NULL)
        BEGIN
            ROLLBACK;
            SELECT @AttemptId AS Id, 409 AS ResponseCode, 'This can no longer be undone; ask your manager' AS ResponseMess;
            RETURN;
        END

        UPDATE dbo.tblCallAttempt SET UndoneAt = GETDATE() WHERE Id = @AttemptId;
        UPDATE c
           SET Status = 'held', HeldBy = @UserId, HeldAt = GETDATE(), HeldVia = ISNULL(c.HeldVia, 'manual'),
               Attempts = @Before, CloseReason = NULL, NextEligibleAt = NULL,
               CallbackAt = NULL, CallbackReleaseAt = NULL, CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL,
               LastResult = la.Result, LastCalledAt = la.CalledAt, LastCalledBy = la.UserId
        OUTPUT inserted.CompId, inserted.CallListId, inserted.Id, inserted.HeldBy, @UserId, inserted.HeldAt, 'undo'
          INTO dbo.tblCallHandout (CompId, CallListId, ContactId, UserId, GivenBy, GivenAt, Via)   -- 159: hand-out log (the contact comes back to the caller)
        FROM dbo.tblCallContact c
        OUTER APPLY (SELECT TOP (1) a.Result, a.CalledAt, a.UserId FROM dbo.tblCallAttempt a
                     WHERE a.ContactId = c.Id AND a.UndoneAt IS NULL ORDER BY a.Id DESC) la
        WHERE c.Id = @ContactId;
        COMMIT;
        SELECT @AttemptId AS Id, 200 AS ResponseCode, 'Undone' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @AttemptId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END

GO
-- ---------------------------------------------------------------------------
-- 159: dbo.fn_SalesReportRows from its live definition; + given family, + ContactId / CallbackAt / NotCalled /
--      LeadCanOpen, lead status + won value by LeadRef on calling rows, contact EventAt = HeldAt + tree visibility,
--      dial Detail2 'duplicate' = Interested on a number already a lead / customer (no lead made).
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- §11 report families (spec 13.5 as amended 2026-11-24). No report procedure of
-- its own: three Src = 'K' families in fn_SalesReportRows, read by sp_RptSales /
-- sp_RptSalesRows under @GroupBy 'caller' and 'calllist'. Every number is still a
-- count or sum of these rows, so a cell equals its drill by construction.
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 149: dbo.fn_SalesReportRows from its live definition. + CallListId on every row; + the dial, dial_first and contact families (Src 'K').
--      dial / dial_first: visible by the people-subject rule (who rang) or when the list is in
--      fn_VisibleCallLists; contact: list in fn_VisibleCallLists. Existing families untouched.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 3. fn_SalesReportRows (spec 3.6, D8). The 122 body; only the scope changes:
--    record families (Src 'L': new, won, lost, open) count only leads the
--    viewer can see (fn_VisibleLeads); activity families (Src 'F' / 'C':
--    done follow-ups, calls, follow-up states) count when the lead is visible
--    OR the person the row is credited to (PersonId) has a line in the
--    viewer's Team report (fn_ReportTree). CanOpen = the lead is visible.
--    Every number of sp_RptSales / sp_RptSalesRows is a count or sum of these
--    rows, so a cell still equals its drill by construction. Actor1 / Actor2
--    stay in the fact rows (unused now).
-- ---------------------------------------------------------------------------
CREATE OR ALTER FUNCTION dbo.fn_SalesReportRows
(
    @CompId        INT,
    @From          DATETIME,
    @ToEx          DATETIME,
    @UserId        INT
)
RETURNS TABLE
AS
RETURN
WITH V AS (SELECT LeadId FROM dbo.fn_VisibleLeads(@CompId, @UserId)),
VC AS (SELECT CallListId FROM dbo.fn_VisibleCallLists(@CompId, @UserId)),   -- 149
P AS (SELECT PersonId FROM dbo.fn_ReportTree(@CompId, @UserId) WHERE Depth = 0),
L AS
(
    SELECT l.Id, l.BranchId, l.SourceId, l.ProductId, l.PartnerId, l.StatusId,
           st.Code AS StatusCode, l.LostReasonId, l.OwnerId, l.CreatedBy, l.CreatedAt,
           l.EstValue, l.WonValue, l.NextFollowupDate, l.CallListId,   -- 149
           la.LastActivityAt,
           DATEDIFF(DAY, l.CreatedAt, GETDATE()) AS AgeDays,
           CAST(CASE WHEN l.NextFollowupDate < CASE WHEN CAST(l.NextFollowupDate AS TIME) = '00:00' THEN CAST(CAST(GETDATE() AS DATE) AS DATETIME) ELSE GETDATE() END AND st.Code IN ('open','qualified') THEN 1 ELSE 0 END AS BIT) AS IsOverdue,
           CAST(CASE WHEN st.Code IN ('open','qualified') AND l.NextFollowupDate IS NULL THEN 1 ELSE 0 END AS BIT) AS NoNext,
           CAST(CASE WHEN st.Code IN ('open','qualified')
                      AND ISNULL(la.LastActivityAt, l.CreatedAt) < DATEADD(DAY, -7, GETDATE()) THEN 1 ELSE 0 END AS BIT) AS IsStale,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.tblFollowUp f WHERE f.CompId = l.CompId AND f.LeadId = l.Id AND f.Status = 'done')
                       OR EXISTS (SELECT 1 FROM dbo.tblCall c WHERE c.CompId = l.CompId AND c.LeadId = l.Id)
                     THEN 1 ELSE 0 END AS BIT) AS Contacted,
           CAST(CASE WHEN l.Id IN (SELECT LeadId FROM V) THEN 1 ELSE 0 END AS BIT) AS CanOpen
    FROM dbo.tblLeads l
    JOIN dbo.tblLookup st ON st.Id = l.StatusId
    CROSS APPLY (
        SELECT CASE WHEN fd.MaxDone IS NULL THEN ac.MaxAct
                    WHEN ac.MaxAct  IS NULL OR fd.MaxDone >= ac.MaxAct THEN fd.MaxDone
                    ELSE ac.MaxAct END AS LastActivityAt
        FROM (SELECT MAX(f.DoneAt) AS MaxDone FROM dbo.tblFollowUp f
              WHERE f.CompId = l.CompId AND f.LeadId = l.Id AND f.Status = 'done') fd
        CROSS JOIN
             (SELECT MAX(a.CreatedAt) AS MaxAct FROM dbo.tblLeadActivity a
              WHERE a.CompId = l.CompId AND a.LeadId = l.Id
                AND a.Type IN ('call','followup','note','status','quotation','assigned')) ac
    ) la
    WHERE l.CompId = @CompId
),
Facts AS
(
    -- new
    SELECT CAST('new' AS VARCHAR(12)) AS Metric, CAST('L' AS CHAR(1)) AS Src, l.Id AS RefId, l.Id AS LeadId,
           l.OwnerId AS PersonId, l.CreatedAt AS EventAt, CAST(l.EstValue AS DECIMAL(18,2)) AS Amount,
           CAST(NULL AS NVARCHAR(200)) AS Detail1, CAST(NULL AS NVARCHAR(200)) AS Detail2,
           CAST(NULL AS INT) AS Actor1, CAST(NULL AS INT) AS Actor2
    FROM dbo.tblLeads l
    WHERE l.CompId = @CompId AND l.CreatedAt >= @From AND l.CreatedAt < @ToEx

    UNION ALL   -- done follow-ups, metric = Type
    SELECT CAST(f.Type AS VARCHAR(12)), 'F', f.Id, f.LeadId,
           f.DoneBy, f.DoneAt, CAST(f.Duration AS DECIMAL(18,2)),
           CAST(f.Type AS NVARCHAR(200)), LEFT(f.Remarks, 200),
           f.DoneBy, f.AssignedTo
    FROM dbo.tblFollowUp f
    WHERE f.CompId = @CompId AND f.Status = 'done' AND f.DoneAt >= @From AND f.DoneAt < @ToEx

    UNION ALL   -- calls logged on a lead (Ruling 1)
    SELECT 'call', 'C', c.Id, c.LeadId,
           c.UserId, c.CalledAt, CAST(c.Duration AS DECIMAL(18,2)),
           N'call', LEFT(c.Notes, 200),
           c.UserId, NULL
    FROM dbo.tblCall c
    WHERE c.CompId = @CompId AND c.LeadId IS NOT NULL AND c.CalledAt >= @From AND c.CalledAt < @ToEx

    UNION ALL   -- follow-ups that fell due, one state each (Rulings 4, 5)
    SELECT CAST(CASE
             WHEN f.Status = 'done' AND f.DoneAt <= CASE WHEN CAST(f.DueAt AS TIME) = '00:00'
                                                         THEN DATEADD(DAY, 1, f.DueAt) ELSE DATEADD(HOUR, 2, f.DueAt) END THEN 'fu_ontime'
             WHEN f.Status = 'done'    THEN 'fu_late'
             WHEN f.Status = 'skipped' THEN 'fu_skipped'
             WHEN f.Status = 'open' AND st.Code IN ('open','qualified')
                  AND f.DueAt < CASE WHEN CAST(f.DueAt AS TIME) = '00:00'
                                     THEN CAST(CAST(GETDATE() AS DATE) AS DATETIME) ELSE GETDATE() END THEN 'fu_missed'
             ELSE 'fu_open'
           END AS VARCHAR(12)), 'F', f.Id, f.LeadId,
           COALESCE(f.DoneBy, f.AssignedTo, l.OwnerId), f.DueAt, NULL,
           CAST(f.Type AS NVARCHAR(200)), LEFT(f.Remarks, 200),
           f.DoneBy, f.AssignedTo
    FROM dbo.tblFollowUp f
    JOIN dbo.tblLeads l    ON l.Id = f.LeadId AND l.CompId = f.CompId
    JOIN dbo.tblLookup st  ON st.Id = l.StatusId
    WHERE f.CompId = @CompId AND f.Status <> 'cancelled' AND f.DueAt >= @From AND f.DueAt < @ToEx
      -- an open follow-up on a lost / junk / converted lead is a leftover (119 cancels them now;
      -- older ones were never cancelled): nobody owes it, so it is neither fu_open nor fu_missed
      AND NOT (f.Status = 'open' AND st.Code IN ('lost','junk','converted'))

    UNION ALL   -- won
    SELECT 'won', 'L', l.Id, l.Id, l.OwnerId, l.WonAt, l.WonValue, NULL, NULL, NULL, NULL
    FROM dbo.tblLeads l
    JOIN dbo.tblLookup st ON st.Id = l.StatusId
    WHERE l.CompId = @CompId AND st.Code = 'converted' AND l.WonAt >= @From AND l.WonAt < @ToEx

    UNION ALL   -- lost
    SELECT 'lost', 'L', l.Id, l.Id, l.OwnerId, l.LostAt, l.EstValue, NULL, NULL, NULL, NULL
    FROM dbo.tblLeads l
    JOIN dbo.tblLookup st ON st.Id = l.StatusId
    WHERE l.CompId = @CompId AND st.Code = 'lost' AND l.LostAt >= @From AND l.LostAt < @ToEx

    UNION ALL   -- open now: ignores @From / @ToEx
    SELECT 'open', 'L', l.Id, l.Id, l.OwnerId, NULL, l.EstValue, NULL, NULL, NULL, NULL
    FROM dbo.tblLeads l
    JOIN dbo.tblLookup st ON st.Id = l.StatusId
    WHERE l.CompId = @CompId AND st.Code IN ('open','qualified')
),
-- 149 BEGIN calling families (Src 'K'). Amount: dial = seconds DialedAt -> CalledAt (NULL when
-- saved without dialling); contact = its tries so far. Detail1 / Detail2: dial = Result /
-- callback booking (booked | kept | missed, NULL when none); contact = Status / CloseReason.
-- LeadId only when the viewer can see that lead (a hidden lead's attributes never travel).
K AS
(
    SELECT CAST('dial' AS VARCHAR(12)) AS Metric, a.Id AS RefId,
           CASE WHEN a.LeadId IN (SELECT LeadId FROM V) THEN a.LeadId END AS LeadId,
           a.UserId AS PersonId, a.CalledAt AS EventAt,
           CAST(CASE WHEN a.DialedAt IS NULL THEN NULL WHEN a.DialedAt > a.CalledAt THEN 0
                     ELSE DATEDIFF(SECOND, a.DialedAt, a.CalledAt) END AS DECIMAL(18,2)) AS Amount,
           CAST(a.Result AS NVARCHAR(200)) AS Detail1,
           CAST(COALESCE(a.CallbackOutcome, CASE WHEN a.Result = 'callback' AND a.CallbackAt IS NOT NULL THEN 'booked'
                                                 -- 159: Interested on a number that is already a lead / customer: no lead made (sp_SaveLead 409)
                                                 WHEN a.Result = 'interested' AND a.LeadId IS NULL THEN 'duplicate' END) AS NVARCHAR(200)) AS Detail2,
           a.CallListId,
           a.LeadId AS LeadRef, a.ContactId, a.CallbackAt, CAST(NULL AS BIT) AS NotCalled   -- 159
    FROM dbo.tblCallAttempt a
    WHERE a.CompId = @CompId AND a.UndoneAt IS NULL AND a.CalledAt >= @From AND a.CalledAt < @ToEx

    UNION ALL   -- dial_first: that caller's first call on that contact inside the period ("contacts called")
    SELECT 'dial_first', a.Id, CASE WHEN a.LeadId IN (SELECT LeadId FROM V) THEN a.LeadId END,
           a.UserId, a.CalledAt, NULL, CAST(a.Result AS NVARCHAR(200)),
           CAST(CASE WHEN a.Result = 'interested' AND a.LeadId IS NULL THEN 'duplicate' END AS NVARCHAR(200)), a.CallListId,   -- 159
           a.LeadId, a.ContactId, a.CallbackAt, NULL   -- 159
    FROM dbo.tblCallAttempt a
    WHERE a.CompId = @CompId AND a.UndoneAt IS NULL AND a.CalledAt >= @From AND a.CalledAt < @ToEx
      AND NOT EXISTS (SELECT 1 FROM dbo.tblCallAttempt e
                      WHERE e.CompId = a.CompId AND e.ContactId = a.ContactId AND e.UserId = a.UserId
                        AND e.UndoneAt IS NULL AND e.CalledAt >= @From
                        AND (e.CalledAt < a.CalledAt OR (e.CalledAt = a.CalledAt AND e.Id < a.Id)))

    UNION ALL   -- contact: every contact of a list as it stands now (ignores the dates, like 'open')
                -- 159: EventAt = HeldAt; NotCalled = held and its holder has not rung since getting it
    SELECT 'contact', c.Id, CASE WHEN c.LeadId IN (SELECT LeadId FROM V) THEN c.LeadId END,
           c.HeldBy, c.HeldAt, CAST(c.Attempts AS DECIMAL(18,2)),
           CAST(c.Status AS NVARCHAR(200)), CAST(c.CloseReason AS NVARCHAR(200)), c.CallListId,
           c.LeadId, c.Id, c.CallbackAt,
           CAST(CASE WHEN c.Status = 'held'
                      AND (c.LastCalledAt IS NULL OR c.LastCalledAt < c.HeldAt OR c.LastCalledBy <> c.HeldBy)
                     THEN 1 ELSE 0 END AS BIT)
    FROM dbo.tblCallContact c
    WHERE c.CompId = @CompId

    UNION ALL   -- 159 given: one row per (caller, contact) handed out in the period (tblCallHandout),
                -- the latest hand-out of the pair. Detail1 = the contact's status now, Detail2 = Via.
    SELECT 'given', h.Id, CASE WHEN c.LeadId IN (SELECT LeadId FROM V) THEN c.LeadId END,
           h.UserId, h.GivenAt, CAST(c.Attempts AS DECIMAL(18,2)),
           CAST(c.Status AS NVARCHAR(200)), CAST(h.Via AS NVARCHAR(200)), h.CallListId,
           c.LeadId, h.ContactId, c.CallbackAt, NULL
    FROM dbo.tblCallHandout h
    JOIN dbo.tblCallContact c ON c.Id = h.ContactId AND c.CompId = h.CompId
    WHERE h.CompId = @CompId AND h.GivenAt >= @From AND h.GivenAt < @ToEx
      AND NOT EXISTS (SELECT 1 FROM dbo.tblCallHandout n
                      WHERE n.CompId = h.CompId AND n.ContactId = h.ContactId AND n.UserId = h.UserId
                        AND n.GivenAt < @ToEx
                        AND (n.GivenAt > h.GivenAt OR (n.GivenAt = h.GivenAt AND n.Id > h.Id)))
)
-- 149 END
SELECT x.Metric, x.Src, x.RefId, x.LeadId, x.PersonId, x.EventAt, x.Amount, x.Detail1, x.Detail2,
       L.BranchId, L.SourceId, L.ProductId, L.PartnerId, L.StatusId, L.StatusCode, L.LostReasonId,
       L.OwnerId, L.CreatedAt, L.EstValue, L.WonValue, L.NextFollowupDate, L.LastActivityAt,
       L.AgeDays, L.IsOverdue, L.NoNext, L.IsStale, L.Contacted, L.CanOpen,
       L.CallListId,  -- 149: every row carries its list (the lead's, or the call's / contact's)
       CAST(NULL AS INT) AS ContactId, CAST(NULL AS DATETIME) AS CallbackAt, CAST(NULL AS BIT) AS NotCalled,   -- 159
       L.CanOpen AS LeadCanOpen                                                                              -- 159
FROM Facts x
JOIN L ON L.Id = x.LeadId
WHERE
    -- record families: only leads the viewer can see (Rule 1)
    (x.Src = 'L' AND L.CanOpen = 1)
    -- activity families (spec 3.6): the lead is visible, or the person credited
    -- with the row has a line in the viewer's Team report
 OR (x.Src IN ('F','C') AND (L.CanOpen = 1 OR x.PersonId IN (SELECT PersonId FROM P)))
UNION ALL   -- 149: the calling families. BranchId = the list's office; CanOpen = the viewer manages
            -- the list (a caller's own drill then shows names, never numbers or links).
SELECT k.Metric, CAST('K' AS CHAR(1)), k.RefId, k.LeadId, k.PersonId, k.EventAt, k.Amount, k.Detail1, k.Detail2,
       -- 159: the lead's status and won value travel even when the lead is out of view (ls / lst, by
       -- LeadRef), so Open + Won + Lost = Leads made; its id, name, link and other attributes do not (L, by LeadId)
       cl.BranchId, L.SourceId, L.ProductId, L.PartnerId, ls.StatusId, lst.Code, L.LostReasonId,
       L.OwnerId, L.CreatedAt, L.EstValue, ls.WonValue, L.NextFollowupDate, L.LastActivityAt,
       L.AgeDays, L.IsOverdue, L.NoNext, L.IsStale, L.Contacted,
       CAST(CASE WHEN k.CallListId IN (SELECT CallListId FROM VC) THEN 1 ELSE 0 END AS BIT),
       k.CallListId,
       k.ContactId, k.CallbackAt, k.NotCalled,                                   -- 159
       CAST(CASE WHEN k.LeadId IS NOT NULL THEN 1 ELSE 0 END AS BIT)           -- 159: LeadCanOpen
FROM K k
JOIN dbo.tblCallList cl ON cl.Id = k.CallListId AND cl.CompId = @CompId
LEFT JOIN L ON L.Id = k.LeadId
LEFT JOIN dbo.tblLeads ls   ON ls.Id = k.LeadRef AND ls.CompId = @CompId   -- 159
LEFT JOIN dbo.tblLookup lst ON lst.Id = ls.StatusId                        -- 159
WHERE
    -- calls (159: + given): by the people-subject rule with the caller as the actor (as a done call follow-up), or the list is managed
    (k.Metric IN ('dial','dial_first','given') AND (k.PersonId IN (SELECT PersonId FROM P) OR k.CallListId IN (SELECT CallListId FROM VC)))
    -- the pool as it stands: list managers; 159: + what a person in the viewer's report tree holds
 OR (k.Metric = 'contact' AND (k.CallListId IN (SELECT CallListId FROM VC) OR k.PersonId IN (SELECT PersonId FROM P)));

GO
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_RptSales from its live definition; caller lines from tblCallListCaller too, + the 159 columns.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 149: dbo.sp_RptSales from its live definition. + @GroupBy 'caller' (flat, by PersonId, K rows only) and 'calllist' (by CallListId, every family);
--      + @CallListId (narrows); RS1 + the calling columns and a list's attributes. K rows reach
--      only the two calling group-bys, so team / source / person / reason are unchanged.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 4. sp_RptSales (122 body). The two lists are gone; the opening block reads
--    the definitions:
--    - "unassigned" line (owner axis off) = leads reach Office or wider, as the
--      old lists made it (Own and Team carried an owner list);
--    - Ruling 7 (N2): with @BranchId / @SourceId / @ProductId set, or grouped
--      by source, only rows on visible leads count (an activity on a hidden
--      lead would otherwise tell the viewer that lead's office / source /
--      product). Team / person lines are people; reason lines are lost rows.
--    The opening block is the same in sp_RptSalesRows; change both together.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_RptSales
    @CompId                  INT,
    @FromDate                DATE          = NULL,
    @ToDate                  DATE          = NULL,
    @GroupBy                 VARCHAR(12),
    @NodeId                  INT           = NULL,
    @BranchId                INT           = NULL,
    @SourceId                INT           = NULL,
    @ProductId               INT           = NULL,
    @UserId                  INT,
    @LinesOnly               BIT           = 0,
    @CallListId              INT           = NULL   -- 149: narrows to one calling list
AS
BEGIN
    SET NOCOUNT ON;
    IF @GroupBy IS NULL OR @GroupBy NOT IN ('team','source','person','reason','caller','calllist')   -- 149
    BEGIN RAISERROR('sp_RptSales: @GroupBy must be team, source, person, reason, caller or calllist.', 16, 1); RETURN; END;
    DECLARE @IsAdmin149 BIT = CASE WHEN EXISTS (   -- 149: ListCost goes to admins only
        SELECT 1 FROM dbo.tblUserGroupMap m
        JOIN dbo.tblUserGroups g ON g.Id = m.GroupId AND g.IsActive = 1 AND g.IsAdmin = 1 AND g.CompId = @CompId
        WHERE m.UserId = @UserId) THEN 1 ELSE 0 END;

    -- opening block, same in sp_RptSalesRows -------------------------------
    DECLARE @ToEx DATE = DATEADD(DAY, 1, @ToDate);
    -- "unassigned" line only for leads reach Office or wider (owner axis off, as the old lists made it)
    DECLARE @OwnerOff BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads')
                                              WHERE ReachLevel >= 3) THEN 1 ELSE 0 END;
    -- Ruling 7 (N2): filtered by office / source / product, or grouped by source (each
    -- line names a lead attribute) -> rows on visible leads only. Team / person lines are
    -- people; reason lines are lost rows (a record family, always visible).
    DECLARE @Filtered BIT = CASE WHEN @BranchId IS NULL AND @SourceId IS NULL AND @ProductId IS NULL
                                  AND @GroupBy <> 'source'
                                  AND @CallListId IS NULL AND @GroupBy <> 'calllist'   -- 149: a list names a record attribute too
                             THEN 0 ELSE 1 END;
    SELECT * INTO #T FROM dbo.fn_ReportTree(@CompId, @UserId);
    SELECT r.* INTO #R
    FROM dbo.fn_SalesReportRows(@CompId, @FromDate, @ToEx, @UserId) r
    WHERE (@Filtered = 0 OR r.CanOpen = 1)
      AND (@BranchId  IS NULL OR r.BranchId  = @BranchId)
      AND (@SourceId  IS NULL OR r.SourceId  = @SourceId)
      AND (@ProductId IS NULL OR r.ProductId = @ProductId)
      AND (@CallListId IS NULL OR r.CallListId = @CallListId)                -- 149
      AND (r.Src <> 'K' OR @GroupBy IN ('caller','calllist'))                 -- 149: calling rows only on calling lines
      -- Open leads report: "Leads created in"
      AND NOT (@GroupBy = 'person' AND r.Metric = 'open'
               AND (   (@FromDate IS NOT NULL AND r.CreatedAt <  @FromDate)
                    OR (@ToEx     IS NOT NULL AND r.CreatedAt >= @ToEx)));
    -- end of the opening block ---------------------------------------------

    CREATE TABLE #Map (PersonId INT PRIMARY KEY, GroupKey INT NOT NULL);
    CREATE TABLE #L (GroupKey INT NULL, LineKind VARCHAR(10) NOT NULL, Ord INT NOT NULL,
                     NoManager BIT NOT NULL, TeamSize INT NOT NULL,
                     GroupLabel NVARCHAR(200) NULL, IsActive BIT NOT NULL DEFAULT 1);
    DECLARE @NodeOk BIT = 1, @Me INT, @Level INT;

    IF @GroupBy = 'team'
    BEGIN
        SELECT @Me = PersonId FROM #T WHERE Depth = 0 AND PersonId = @UserId;
        IF @NodeId IS NOT NULL
        BEGIN
            IF EXISTS (SELECT 1 FROM #T WHERE AncestorId = @NodeId AND Depth >= 1) SET @Level = @NodeId;
            ELSE SET @NodeOk = 0;
        END
        ELSE IF EXISTS (SELECT 1 FROM #T WHERE AncestorId = @Me AND Depth >= 1) SET @Level = @Me;

        -- the level: direct reports rolled up, the level person's own rows on ChildId = @Level
        INSERT INTO #Map (PersonId, GroupKey) SELECT PersonId, ChildId FROM #T WHERE AncestorId = @Level;

        IF @NodeId IS NULL
        BEGIN
            IF @Level IS NULL AND @Me IS NOT NULL INSERT INTO #Map (PersonId, GroupKey) VALUES (@Me, @Me);
            -- every other root, rolled up over its subtree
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

        IF @NodeId IS NULL AND @OwnerOff = 1
            INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize) VALUES (NULL, 'unassigned', 5, 0, 0);
    END
    ELSE IF @GroupBy = 'person'
    BEGIN
        INSERT INTO #Map (PersonId, GroupKey) SELECT PersonId, PersonId FROM #T WHERE Depth = 0;
        INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize)
        SELECT GroupKey, 'person', 1, 0, 1 FROM #Map;
        IF @OwnerOff = 1
            INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize) VALUES (NULL, 'unassigned', 5, 0, 0);
    END;

    -- every counted row with its line key
    -- source / reason lines take every #R row: they are NOT person-scoped through #T (those reports
    -- have no person axis), so a Lead sources total can differ from the Team report total by the rows
    -- credited to people out of view (V13) — the 'team' / 'person' lines drop those.
    SELECT CASE @GroupBy WHEN 'source' THEN r.SourceId WHEN 'reason' THEN r.LostReasonId
                         WHEN 'caller' THEN r.PersonId WHEN 'calllist' THEN r.CallListId   -- 149
                         ELSE m.GroupKey END AS GroupKey,
           r.*
    INTO #G
    FROM #R r
    LEFT JOIN #Map m ON m.PersonId = r.PersonId
    WHERE @GroupBy = 'source'
       OR (@GroupBy = 'reason' AND r.Metric = 'lost')
       OR (@GroupBy = 'caller' AND r.Src = 'K' AND r.PersonId IS NOT NULL)   -- 149: flat, by who rang / holds; 159: a person's rows only (no pool line)
       OR (@GroupBy = 'calllist' AND r.CallListId IS NOT NULL)          -- 149: every family of a list
       OR (@GroupBy IN ('team','person')
           AND (   m.PersonId IS NOT NULL
                OR (r.PersonId IS NULL AND EXISTS (SELECT 1 FROM #L WHERE LineKind = 'unassigned'))));

    IF @GroupBy IN ('source','reason','caller','calllist')   -- 149
        INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize)
        SELECT DISTINCT GroupKey, 'group', 1, 0, 1 FROM #G;

    IF @GroupBy = 'caller'   -- 159: everyone on a (not archived) list the viewer manages has a line, calls or not
        INSERT INTO #L (GroupKey, LineKind, Ord, NoManager, TeamSize)
        SELECT DISTINCT lc.UserId, 'group', 1, 0, 1
        FROM dbo.tblCallListCaller lc
        JOIN dbo.tblCallList cl ON cl.Id = lc.CallListId AND cl.CompId = @CompId AND cl.Status <> 'archived'
        JOIN dbo.tblUser u      ON u.Id = lc.UserId AND u.CompId = @CompId AND u.IsActive = 1
        WHERE lc.CompId = @CompId
          AND lc.CallListId IN (SELECT CallListId FROM dbo.fn_VisibleCallLists(@CompId, @UserId))
          AND (@CallListId IS NULL OR lc.CallListId = @CallListId)
          AND (@BranchId   IS NULL OR cl.BranchId   = @BranchId)
          AND NOT EXISTS (SELECT 1 FROM #L x WHERE x.GroupKey = lc.UserId);

    UPDATE l SET
        GroupLabel = CASE WHEN l.LineKind = 'unassigned' THEN N'Unassigned leads'
                          WHEN @GroupBy = 'caller' THEN ISNULL(CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)), N'Not with anyone')   -- 149
                          WHEN @GroupBy = 'calllist' THEN cl.Name   -- 149
                          WHEN @GroupBy IN ('team','person') THEN CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200))
                          WHEN @GroupBy = 'source' THEN ISNULL(lk.Value, N'No source')
                          ELSE ISNULL(lk.Value, N'No reason given') END,
        IsActive   = CASE WHEN @GroupBy IN ('team','person') AND l.LineKind <> 'unassigned' THEN ISNULL(u.IsActive, 0)
                          WHEN @GroupBy = 'caller' AND l.GroupKey IS NOT NULL THEN ISNULL(u.IsActive, 0)   -- 149
                          ELSE 1 END
    FROM #L l
    LEFT JOIN dbo.tblUser   u  ON u.Id  = l.GroupKey AND @GroupBy IN ('team','person','caller')   -- 149: + caller
    LEFT JOIN dbo.tblLookup lk ON lk.Id = l.GroupKey AND @GroupBy IN ('source','reason')
    LEFT JOIN dbo.tblCallList cl ON cl.Id = l.GroupKey AND @GroupBy = 'calllist';   -- 149

    -- RS1 lines
    SELECT l.GroupKey, l.GroupLabel, l.LineKind, l.TeamSize, l.IsActive, l.NoManager, l.Ord,
           SUM(CASE WHEN g.Metric = 'new'        THEN 1 ELSE 0 END) AS New,
           SUM(CASE WHEN g.Metric = 'call'       THEN 1 ELSE 0 END) AS Calls,
           SUM(CASE WHEN g.Metric = 'visit'      THEN 1 ELSE 0 END) AS Visits,
           SUM(CASE WHEN g.Metric = 'meeting'    THEN 1 ELSE 0 END) AS Meetings,
           SUM(CASE WHEN g.Metric = 'other'      THEN 1 ELSE 0 END) AS Other,
           SUM(CASE WHEN g.Metric = 'fu_ontime'  THEN 1 ELSE 0 END) AS FuOnTime,
           SUM(CASE WHEN g.Metric = 'fu_late'    THEN 1 ELSE 0 END) AS FuLate,
           SUM(CASE WHEN g.Metric = 'fu_skipped' THEN 1 ELSE 0 END) AS FuSkipped,
           SUM(CASE WHEN g.Metric = 'fu_missed'  THEN 1 ELSE 0 END) AS FuMissed,
           SUM(CASE WHEN g.Metric = 'fu_open'    THEN 1 ELSE 0 END) AS FuOpen,
           SUM(CASE WHEN g.Metric = 'won'        THEN 1 ELSE 0 END) AS Won,
           CAST(SUM(CASE WHEN g.Metric = 'won'   THEN ISNULL(g.Amount, 0) ELSE 0 END) AS DECIMAL(18,2)) AS WonValue,
           SUM(CASE WHEN g.Metric = 'lost'       THEN 1 ELSE 0 END) AS Lost,
           CAST(SUM(CASE WHEN g.Metric = 'lost'  THEN ISNULL(g.Amount, 0) ELSE 0 END) AS DECIMAL(18,2)) AS LostValue,
           SUM(CASE WHEN g.Metric = 'open'       THEN 1 ELSE 0 END) AS OpenNow,
           CAST(SUM(CASE WHEN g.Metric = 'open'  THEN ISNULL(g.Amount, 0) ELSE 0 END) AS DECIMAL(18,2)) AS OpenValue,
           SUM(CASE WHEN g.Metric = 'open' AND g.IsOverdue = 1 THEN 1 ELSE 0 END) AS OverdueNow,
           SUM(CASE WHEN g.Metric = 'open' AND g.NoNext    = 1 THEN 1 ELSE 0 END) AS NoNext,
           SUM(CASE WHEN g.Metric = 'open' AND g.IsStale   = 1 THEN 1 ELSE 0 END) AS Stale,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeDays <= 7              THEN 1 ELSE 0 END) AS Age0_7,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeDays BETWEEN 8  AND 30 THEN 1 ELSE 0 END) AS Age8_30,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeDays BETWEEN 31 AND 90 THEN 1 ELSE 0 END) AS Age31_90,
           SUM(CASE WHEN g.Metric = 'open' AND g.AgeDays > 90              THEN 1 ELSE 0 END) AS Age90Plus,
           SUM(CASE WHEN g.Metric = 'new' AND g.StatusCode IN ('open','qualified') THEN 1 ELSE 0 END) AS CohortOpen,
           SUM(CASE WHEN g.Metric = 'new' AND g.StatusCode = 'converted'           THEN 1 ELSE 0 END) AS CohortWon,
           CAST(SUM(CASE WHEN g.Metric = 'new' AND g.StatusCode = 'converted' THEN ISNULL(g.WonValue, 0) ELSE 0 END) AS DECIMAL(18,2)) AS CohortWonValue,
           SUM(CASE WHEN g.Metric = 'new' AND g.StatusCode = 'lost'                THEN 1 ELSE 0 END) AS CohortLost,
           SUM(CASE WHEN g.Metric = 'new' AND g.StatusCode = 'junk'                THEN 1 ELSE 0 END) AS CohortJunk,
           SUM(CASE WHEN g.Metric = 'new' AND g.StatusCode IN ('open','qualified') AND g.Contacted = 0 THEN 1 ELSE 0 END) AS CohortUntouched,
           SUM(CASE WHEN g.Metric = 'lost' THEN DATEDIFF(DAY, g.CreatedAt, g.EventAt) ELSE 0 END) AS DaysOpenSum,
           SUM(CASE WHEN g.Metric = 'lost' THEN 1 ELSE 0 END) AS DaysOpenN,
           -- 149 calling columns; each flag of sp_RptSalesRows repeats its expression here
           SUM(CASE WHEN g.Metric = 'dial'       THEN 1 ELSE 0 END) AS Dials,
           SUM(CASE WHEN g.Metric = 'dial_first' THEN 1 ELSE 0 END) AS DialContacts,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 IN ('interested','not_interested','callback','dnc') THEN 1 ELSE 0 END) AS DialReached,   -- = @Flag 'reached'
           SUM(CASE WHEN g.Metric = 'dial' AND g.Amount IS NULL THEN 1 ELSE 0 END) AS DialNoDial,                 -- = @Flag 'nodial'
           CAST(SUM(CASE WHEN g.Metric = 'dial' AND g.Amount IS NOT NULL THEN g.Amount ELSE 0 END) AS DECIMAL(18,2)) AS DialSecSum,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Amount IS NOT NULL THEN 1 ELSE 0 END) AS DialSecN,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'callback' AND g.Detail2 IS NOT NULL THEN 1 ELSE 0 END) AS CbBooked,   -- = @Flag 'cbbooked'
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail2 = 'kept'   THEN 1 ELSE 0 END) AS CbKept,                 -- = @Flag 'cbkept'
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail2 = 'missed' THEN 1 ELSE 0 END) AS CbMissed,               -- = @Flag 'cbmissed'
           SUM(CASE WHEN g.Metric = 'contact' THEN 1 ELSE 0 END) AS ListContacts,
           SUM(CASE WHEN g.Metric = 'contact' AND (g.Detail1 <> 'pool' OR g.Amount > 0) THEN 1 ELSE 0 END) AS ListUsed,   -- = @Flag 'used'
           -- 159 calling report. Each column names the sp_RptSalesRows filter that lists its rows (same expression).
           -- In hand now (contact rows, PersonId = HeldBy)
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 IN ('held','callback') THEN 1 ELSE 0 END) AS HandNow,                        -- @Flag 'inhand'
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'held' AND g.NotCalled = 1 THEN 1 ELSE 0 END) AS HandNotCalled,             -- @Flag 'notcalled'
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'callback' THEN 1 ELSE 0 END) AS HandCb,                                    -- @Flag 'cb'
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'callback' AND g.CallbackAt < GETDATE() THEN 1 ELSE 0 END) AS HandCbOver,   -- @Flag 'cbover'
           MIN(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'held' AND g.NotCalled = 1 THEN g.EventAt END) AS OldestHeldAt,             -- not summed
           -- the period
           SUM(CASE WHEN g.Metric = 'given' THEN 1 ELSE 0 END) AS Given,                                                                  -- @Metric 'given'
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'no_answer'      THEN 1 ELSE 0 END) AS DialNoAnswer,                           -- @Result
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'busy'           THEN 1 ELSE 0 END) AS DialBusy,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'callback'       THEN 1 ELSE 0 END) AS DialCallback,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'not_interested' THEN 1 ELSE 0 END) AS DialNotInt,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'wrong_number'   THEN 1 ELSE 0 END) AS DialWrong,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'dnc'            THEN 1 ELSE 0 END) AS DialDnc,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'interested' AND ISNULL(g.Detail2, '') <> 'duplicate' THEN 1 ELSE 0 END) AS DialLeads,   -- @Result 'interested'
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'interested' AND g.Detail2 = 'duplicate' THEN 1 ELSE 0 END) AS DialDup,                 -- @Result 'duplicate'
           MAX(CASE WHEN g.Metric = 'dial' THEN g.EventAt END) AS LastCallAt,                                                             -- not summed
           -- those leads now (@Result 'interested' + @State; the eight results add up to Dials; calling lines: open = not won / lost / junk, lost = lost + junk)
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'interested' AND ISNULL(g.Detail2, '') <> 'duplicate' AND ISNULL(g.StatusCode, '') NOT IN ('converted','lost','junk') THEN 1 ELSE 0 END) AS LeadOpen,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'interested' AND ISNULL(g.Detail2, '') <> 'duplicate' AND g.StatusCode = 'converted' THEN 1 ELSE 0 END) AS LeadWon,
           CAST(SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'interested' AND ISNULL(g.Detail2, '') <> 'duplicate' AND g.StatusCode = 'converted' THEN ISNULL(g.WonValue, 0) ELSE 0 END) AS DECIMAL(18,2)) AS LeadWonValue,
           SUM(CASE WHEN g.Metric = 'dial' AND g.Detail1 = 'interested' AND ISNULL(g.Detail2, '') <> 'duplicate' AND g.StatusCode IN ('lost','junk') THEN 1 ELSE 0 END) AS LeadLost,
           -- a list as it stands (contact rows): pool + in hand + leads + the five closed = ListContacts
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'pool' THEN 1 ELSE 0 END) AS ListPool,                                      -- @Flag 'pool'
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'lead' THEN 1 ELSE 0 END) AS ListLeads,                                     -- @Flag 'lead'
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'lead' AND ISNULL(g.StatusCode, '') NOT IN ('converted','lost','junk') THEN 1 ELSE 0 END) AS ListLeadOpen,
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'lead' AND g.StatusCode = 'converted' THEN 1 ELSE 0 END) AS ListLeadWon,
           CAST(SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'lead' AND g.StatusCode = 'converted' THEN ISNULL(g.WonValue, 0) ELSE 0 END) AS DECIMAL(18,2)) AS ListLeadWonValue,
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'lead' AND g.StatusCode IN ('lost','junk') THEN 1 ELSE 0 END) AS ListLeadLost,
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'closed' AND g.Detail2 = 'not_interested' THEN 1 ELSE 0 END) AS ListClosedNotInt,   -- @CloseReason
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'closed' AND g.Detail2 = 'wrong_number'   THEN 1 ELSE 0 END) AS ListClosedWrong,
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'closed' AND g.Detail2 = 'dnc'            THEN 1 ELSE 0 END) AS ListClosedDnc,
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'closed' AND g.Detail2 = 'no_response'    THEN 1 ELSE 0 END) AS ListClosedNoResp,
           SUM(CASE WHEN g.Metric = 'contact' AND g.Detail1 = 'closed' AND g.Detail2 IN ('removed','duplicate') THEN 1 ELSE 0 END) AS ListClosedRemoved,
           -- 149: a list's own attributes on calllist lines (ListCost NULL unless the caller is an admin)
           MAX(CASE WHEN @IsAdmin149 = 1 THEN cl149.Cost END) AS ListCost, MAX(cl149.SheetRows) AS SheetRows,   -- cost: admins only, in SQL too
           MAX(cl149.SkippedDup) AS SkippedDup, MAX(cl149.SkippedBad) AS SkippedBad,
           MAX(cl149.Status) AS ListStatus   -- 159: active | paused | archived (calllist lines)
    FROM #L l
    LEFT JOIN #G g ON ISNULL(g.GroupKey, -1) = ISNULL(l.GroupKey, -1)
    LEFT JOIN dbo.tblCallList cl149 ON @GroupBy = 'calllist' AND cl149.Id = l.GroupKey   -- 149
    GROUP BY l.GroupKey, l.GroupLabel, l.LineKind, l.TeamSize, l.IsActive, l.NoManager, l.Ord
    HAVING COUNT(g.Metric) > 0
        OR (@GroupBy = 'team' AND l.LineKind <> 'unassigned' AND l.IsActive = 1)
        OR @GroupBy = 'caller'   -- 159: a caller on a managed list with nothing is a line of zeros
    ORDER BY l.Ord, l.GroupLabel;

    IF @LinesOnly = 1 RETURN;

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
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_RptSalesRows from its live definition; + @Result, @CloseReason, new flags, given, calling columns.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 149: dbo.sp_RptSalesRows from its live definition. + @GroupBy 'caller' / 'calllist' (drilled by @GroupKey / @GroupKeyIsNull, as source / reason);
--      + @CallListId; @Metric + dial, dial_first, contact; @Flag + reached, nodial, cbbooked, cbkept,
--      cbmissed, used. K rows fill LeadName (contact name), Company, MobileNo (NULL when CanOpen = 0),
--      + CallListId, CallListName. Total is still counted before TOP.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 5. sp_RptSalesRows (122 body), same opening block. F2 / D8:
--    - rows are returned only where CanOpen = 1 (both shapes);
--    - RS2 Total still counts every matching row, so it equals the summary
--      cell (= returned rows + HiddenCount); AmountTotal (and WonValue in the
--      leads shape) only from rows on visible leads; in the leads shape Total
--      = every matching lead (listed + HiddenCount), the N* counts stay = the
--      summary cells;
--    - a last recordset HiddenCount INT = matching rows (leads shape: leads)
--      out of view ("N activities on leads no longer in your view"), only when
--      @MaxRows > 0 (@MaxRows = 0 stays one result set for INSERT ... EXEC).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_RptSalesRows
    @CompId                  INT,
    @FromDate                DATE          = NULL,
    @ToDate                  DATE          = NULL,
    @GroupBy                 VARCHAR(12),
    @Metric                  VARCHAR(12),
    @Shape                   VARCHAR(6),
    @PersonId                INT           = NULL,
    @Rollup                  BIT           = 0,
    @Unassigned              BIT           = 0,
    @GroupKey                INT           = NULL,
    @GroupKeyIsNull          BIT           = 0,
    @State                   VARCHAR(10)   = NULL,
    @AgeBucket               VARCHAR(6)    = NULL,
    @Flag                    VARCHAR(10)   = NULL,   -- 159: was VARCHAR(8) ('notcalled' is 9)
    @BranchId                INT           = NULL,
    @SourceId                INT           = NULL,
    @ProductId               INT           = NULL,
    @MaxRows                 INT           = 2000,
    @UserId                  INT,
    @CallListId              INT           = NULL,  -- 149: narrows to one calling list
    @Result                  VARCHAR(16)   = NULL,  -- 159: dial / dial_first rows with this result
    @CloseReason             VARCHAR(16)   = NULL   -- 159: closed contact rows with this reason ('removed' = removed + duplicate)
AS
BEGIN
    SET NOCOUNT ON;
    SET @Rollup         = ISNULL(@Rollup, 0);
    SET @Unassigned     = ISNULL(@Unassigned, 0);
    SET @GroupKeyIsNull = ISNULL(@GroupKeyIsNull, 0);
    SET @MaxRows        = CASE WHEN @MaxRows IS NULL THEN 2000 WHEN @MaxRows < 0 THEN 0 ELSE @MaxRows END;

    IF @GroupBy IS NULL OR @GroupBy NOT IN ('team','source','person','reason','caller','calllist')   -- 149
    BEGIN RAISERROR('sp_RptSalesRows: @GroupBy must be team, source, person, reason, caller or calllist.', 16, 1); RETURN; END;
    IF @Shape IS NULL OR @Shape NOT IN ('events','leads')
    BEGIN RAISERROR('sp_RptSalesRows: @Shape must be events or leads.', 16, 1); RETURN; END;
    IF (@State IS NOT NULL AND @State NOT IN ('open','won','lost','junk','untouched'))
       OR (@AgeBucket IS NOT NULL AND @AgeBucket NOT IN ('0_7','8_30','31_90','90p'))
       OR (@Flag IS NOT NULL AND @Flag NOT IN ('overdue','nonext','stale',
                                               'reached','nodial','cbbooked','cbkept','cbmissed','used',   -- 149
                                               'inhand','notcalled','cb','cbover','pool','lead'))          -- 159
    BEGIN RAISERROR('sp_RptSalesRows: unknown @State, @AgeBucket or @Flag.', 16, 1); RETURN; END;
    IF (@Result IS NOT NULL AND @Result NOT IN ('no_answer','busy','callback','not_interested','wrong_number','dnc','interested','duplicate'))
       OR (@CloseReason IS NOT NULL AND @CloseReason NOT IN ('not_interested','wrong_number','dnc','no_response','removed'))   -- 159
    BEGIN RAISERROR('sp_RptSalesRows: unknown @Result or @CloseReason.', 16, 1); RETURN; END;
    IF @Shape = 'leads' AND (@Metric <> 'all' OR @PersonId IS NULL OR @Rollup = 1)
    BEGIN RAISERROR('sp_RptSalesRows: @Shape leads needs @Metric all and one @PersonId without @Rollup.', 16, 1); RETURN; END;

    DECLARE @M TABLE (Metric VARCHAR(12) PRIMARY KEY);
    INSERT INTO @M (Metric)
    SELECT v.m
    FROM (VALUES ('new'),('call'),('visit'),('meeting'),('other'),
                 ('fu_ontime'),('fu_late'),('fu_skipped'),('fu_missed'),('fu_open'),
                 ('won'),('lost'),('open'),
                 ('dial'),('dial_first'),('contact'),('given')) v(m)   -- 149; 159: + given
    WHERE v.m = @Metric
       OR (@Metric = 'visits' AND v.m IN ('visit','meeting'))
       OR (@Metric = 'fu_due' AND v.m LIKE 'fu[_]%')
       OR (@Metric = 'all'    AND v.m NOT IN ('open','dial','dial_first','contact','given'));   -- 149: 'all' stays the lead families
    IF NOT EXISTS (SELECT 1 FROM @M)
    BEGIN RAISERROR('sp_RptSalesRows: unknown @Metric.', 16, 1); RETURN; END;

    -- opening block, same in sp_RptSales -----------------------------------
    DECLARE @ToEx DATE = DATEADD(DAY, 1, @ToDate);
    -- "unassigned" line only for leads reach Office or wider (owner axis off, as the old lists made it)
    DECLARE @OwnerOff BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads')
                                              WHERE ReachLevel >= 3) THEN 1 ELSE 0 END;
    -- Ruling 7 (N2): filtered by office / source / product, or grouped by source (each
    -- line names a lead attribute) -> rows on visible leads only. Team / person lines are
    -- people; reason lines are lost rows (a record family, always visible).
    DECLARE @Filtered BIT = CASE WHEN @BranchId IS NULL AND @SourceId IS NULL AND @ProductId IS NULL
                                  AND @GroupBy <> 'source'
                                  AND @CallListId IS NULL AND @GroupBy <> 'calllist'   -- 149: a list names a record attribute too
                             THEN 0 ELSE 1 END;
    SELECT * INTO #T FROM dbo.fn_ReportTree(@CompId, @UserId);
    SELECT r.* INTO #R
    FROM dbo.fn_SalesReportRows(@CompId, @FromDate, @ToEx, @UserId) r
    WHERE (@Filtered = 0 OR r.CanOpen = 1)
      AND (@BranchId  IS NULL OR r.BranchId  = @BranchId)
      AND (@SourceId  IS NULL OR r.SourceId  = @SourceId)
      AND (@ProductId IS NULL OR r.ProductId = @ProductId)
      AND (@CallListId IS NULL OR r.CallListId = @CallListId)                -- 149
      AND (r.Src <> 'K' OR @GroupBy IN ('caller','calllist'))                 -- 149: calling rows only on calling lines
      -- Open leads report: "Leads created in"
      AND NOT (@GroupBy = 'person' AND r.Metric = 'open'
               AND (   (@FromDate IS NOT NULL AND r.CreatedAt <  @FromDate)
                    OR (@ToEx     IS NOT NULL AND r.CreatedAt >= @ToEx)));
    -- end of the opening block ---------------------------------------------

    SELECT r.* INTO #F
    FROM #R r
    WHERE r.Metric IN (SELECT Metric FROM @M)
      -- person
      AND (   (@Unassigned = 1 AND r.PersonId IS NULL AND @OwnerOff = 1)
           OR (@Unassigned = 0 AND @PersonId IS NOT NULL
               AND r.PersonId IN (SELECT t.PersonId FROM #T t
                                  WHERE t.AncestorId = @PersonId AND (@Rollup = 1 OR t.Depth = 0)))
           OR (@Unassigned = 0 AND @PersonId IS NULL AND @GroupBy IN ('team','person')
               AND (   r.PersonId IN (SELECT t.PersonId FROM #T t WHERE t.Depth = 0)
                    OR (r.PersonId IS NULL AND @OwnerOff = 1)))
           OR (@Unassigned = 0 AND @PersonId IS NULL AND @GroupBy IN ('source','reason','caller','calllist')))   -- 149
      -- source / reason / caller / calllist line (149: + caller = PersonId, calllist = CallListId, as sp_RptSales #G)
      AND (@GroupBy <> 'reason' OR r.Metric = 'lost')
      AND (@GroupBy <> 'caller' OR (r.Src = 'K' AND r.PersonId IS NOT NULL))   -- 149; 159: a person's rows only, as sp_RptSales #G
      AND (@GroupBy <> 'calllist' OR r.CallListId IS NOT NULL)        -- 149
      AND (   @GroupBy NOT IN ('source','reason','caller','calllist')
           OR (@GroupKeyIsNull = 0 AND @GroupKey IS NULL)
           OR (@GroupKeyIsNull = 1 AND CASE @GroupBy WHEN 'source' THEN r.SourceId WHEN 'reason' THEN r.LostReasonId
                                                     WHEN 'caller' THEN r.PersonId ELSE r.CallListId END IS NULL)
           OR (@GroupKeyIsNull = 0 AND CASE @GroupBy WHEN 'source' THEN r.SourceId WHEN 'reason' THEN r.LostReasonId
                                                     WHEN 'caller' THEN r.PersonId ELSE r.CallListId END = @GroupKey))
      -- the summary's column expressions
      AND (   @State IS NULL
           -- 159: calling rows (Src 'K'): open = not won / lost / junk, lost = lost + junk (Open + Won + Lost = Leads made)
           OR (@State = 'open'      AND r.Src <> 'K' AND r.StatusCode IN ('open','qualified'))
           OR (@State = 'open'      AND r.Src =  'K' AND ISNULL(r.StatusCode, '') NOT IN ('converted','lost','junk'))
           OR (@State = 'won'       AND r.StatusCode = 'converted')
           OR (@State = 'lost'      AND r.StatusCode = 'lost')
           OR (@State = 'lost'      AND r.Src = 'K' AND r.StatusCode = 'junk')
           OR (@State = 'junk'      AND r.StatusCode = 'junk')
           OR (@State = 'untouched' AND r.StatusCode IN ('open','qualified') AND r.Contacted = 0))
      AND (   @AgeBucket IS NULL
           OR (@AgeBucket = '0_7'   AND r.AgeDays <= 7)
           OR (@AgeBucket = '8_30'  AND r.AgeDays BETWEEN 8  AND 30)
           OR (@AgeBucket = '31_90' AND r.AgeDays BETWEEN 31 AND 90)
           OR (@AgeBucket = '90p'   AND r.AgeDays > 90))
      AND (   @Flag IS NULL
           OR (@Flag = 'overdue' AND r.IsOverdue = 1)
           OR (@Flag = 'nonext'  AND r.NoNext    = 1)
           OR (@Flag = 'stale'   AND r.IsStale   = 1)
           -- 149: each flag is the same expression as its sp_RptSales column (named on the right)
           OR (@Flag = 'reached'  AND r.Metric = 'dial' AND r.Detail1 IN ('interested','not_interested','callback','dnc'))   -- DialReached
           OR (@Flag = 'nodial'   AND r.Metric = 'dial' AND r.Amount IS NULL)                                              -- DialNoDial
           OR (@Flag = 'cbbooked' AND r.Metric = 'dial' AND r.Detail1 = 'callback' AND r.Detail2 IS NOT NULL)            -- CbBooked
           OR (@Flag = 'cbkept'   AND r.Metric = 'dial' AND r.Detail2 = 'kept')                                            -- CbKept
           OR (@Flag = 'cbmissed' AND r.Metric = 'dial' AND r.Detail2 = 'missed')                                          -- CbMissed
           OR (@Flag = 'used'     AND r.Metric = 'contact' AND (r.Detail1 <> 'pool' OR r.Amount > 0))                      -- ListUsed
           -- 159
           OR (@Flag = 'inhand'    AND r.Metric = 'contact' AND r.Detail1 IN ('held','callback'))                           -- HandNow
           OR (@Flag = 'notcalled' AND r.Metric = 'contact' AND r.Detail1 = 'held' AND r.NotCalled = 1)                     -- HandNotCalled
           OR (@Flag = 'cb'        AND r.Metric = 'contact' AND r.Detail1 = 'callback')                                     -- HandCb
           OR (@Flag = 'cbover'    AND r.Metric = 'contact' AND r.Detail1 = 'callback' AND r.CallbackAt < GETDATE())        -- HandCbOver
           OR (@Flag = 'pool'      AND r.Metric = 'contact' AND r.Detail1 = 'pool')                                         -- ListPool
           OR (@Flag = 'lead'      AND r.Metric = 'contact' AND r.Detail1 = 'lead'))                                        -- ListLeads
      -- 159: Dial<Result>. 'interested' = a lead was made (DialLeads); 'duplicate' = Interested on a number already a lead / customer (DialDup)
      AND (   @Result IS NULL
           OR (r.Metric IN ('dial','dial_first') AND @Result NOT IN ('interested','duplicate') AND r.Detail1 = @Result)
           OR (r.Metric IN ('dial','dial_first') AND @Result = 'interested' AND r.Detail1 = 'interested' AND ISNULL(r.Detail2, '') <> 'duplicate')
           OR (r.Metric IN ('dial','dial_first') AND @Result = 'duplicate'  AND r.Detail1 = 'interested' AND r.Detail2 = 'duplicate'))
      AND (   @CloseReason IS NULL                                                                                          -- 159: ListClosed*
           OR (r.Metric = 'contact' AND r.Detail1 = 'closed'
               AND (r.Detail2 = @CloseReason OR (@CloseReason = 'removed' AND r.Detail2 = 'duplicate'))));

    IF @Shape = 'events'
    BEGIN
        IF @MaxRows > 0
            SELECT TOP (@MaxRows)
                   f.EventAt, f.Metric, f.Src, f.RefId, f.LeadId,
                   -- 149: a finished contact is cleared for callers: its name shows only to a manager of the list
                   -- (CanOpen) or on the viewer's own call of today
                   CASE WHEN f.Src <> 'K' THEN l.Name
                        WHEN f.CanOpen = 1 THEN COALESCE(kc.Name, kc.Mobile)
                        WHEN f.Metric IN ('dial','dial_first') AND f.PersonId = @UserId
                             AND f.EventAt >= CAST(CAST(GETDATE() AS DATE) AS DATETIME) THEN kc.Name END AS LeadName,   -- 149; 159: own calls only
                   f.CreatedAt,
                   CASE WHEN f.CanOpen = 1 THEN CASE WHEN f.Src = 'K' THEN kc.Mobile ELSE l.MobileNo END END AS MobileNo,   -- 149
                   CASE WHEN f.Src <> 'K' THEN l.Company
                        WHEN f.CanOpen = 1 OR (f.Metric IN ('dial','dial_first') AND f.PersonId = @UserId
                                               AND f.EventAt >= CAST(CAST(GETDATE() AS DATE) AS DATETIME))
                        THEN kc.Company END AS Company,   -- 149: same rule as the name
                   f.PersonId, CAST(COALESCE(NULLIF(p.FullName, ''), p.Username) AS NVARCHAR(200)) AS PersonName,
                   CAST(COALESCE(NULLIF(o.FullName, ''), o.Username) AS NVARCHAR(200)) AS OwnerName,
                   src.Value AS SourceName, st.Value AS StatusName, f.StatusCode, f.Amount, f.Detail1, f.Detail2, f.CanOpen,
                   lr.Value AS LostReason, l.Remarks, q.QuoteNo, f.LastActivityAt, f.NextFollowupDate,
                   f.AgeDays, f.IsOverdue, f.IsStale,
                   f.CallListId, kl.Name AS CallListName,   -- 149
                   -- 159 calling rows: the call's notes (same rule as the name), try no. - 1, booked call-back time;
                   -- the contact now: holder, given at, tries, last result / call; the list's state; the lead visible?
                   f.ContactId,
                   CASE WHEN f.Metric IN ('dial','dial_first')
                         AND (f.CanOpen = 1 OR (f.PersonId = @UserId AND f.EventAt >= CAST(CAST(GETDATE() AS DATE) AS DATETIME)))
                        THEN ka.Notes END AS Notes,
                   ka.AttemptsBefore, f.CallbackAt,
                   kc.HeldBy, CAST(COALESCE(NULLIF(kh.FullName, ''), kh.Username) AS NVARCHAR(200)) AS HeldByName, kc.HeldAt,
                   kc.Attempts AS Tries, kc.LastResult, kc.LastCalledAt, kc.Status AS ContactStatus,
                   kl.Status AS CallListStatus, f.LeadCanOpen
            FROM #F f
            LEFT JOIN dbo.tblLeads l   ON l.Id = f.LeadId   -- 149: LEFT, a calling row may have no lead
            LEFT JOIN dbo.tblCallList kl ON kl.Id = f.CallListId   -- 149
            LEFT JOIN dbo.tblCallContact kc ON f.Src = 'K' AND kc.Id = f.ContactId AND kc.CompId = @CompId   -- 149: the contact behind a K row (159: by ContactId)
            LEFT JOIN dbo.tblCallAttempt ka ON f.Metric IN ('dial','dial_first') AND ka.Id = f.RefId           -- 159: the call
            LEFT JOIN dbo.tblUser kh ON kh.Id = kc.HeldBy                                                      -- 159
            LEFT JOIN dbo.tblUser p    ON p.Id = f.PersonId
            LEFT JOIN dbo.tblUser o    ON o.Id = f.OwnerId
            LEFT JOIN dbo.tblLookup src ON src.Id = f.SourceId
            LEFT JOIN dbo.tblLookup st  ON st.Id = f.StatusId
            LEFT JOIN dbo.tblLookup lr  ON lr.Id = f.LostReasonId
            OUTER APPLY (SELECT TOP 1 qq.QuoteNo FROM dbo.tblQuotation qq
                         WHERE qq.CompId = @CompId AND qq.LeadId = f.LeadId AND qq.Status = 'accepted'
                         ORDER BY qq.Id DESC) q
            WHERE (f.CanOpen = 1 OR f.Src = 'K')    -- F2 / D8: no rows for leads out of view; 149: calling rows list
                                                    -- (name / number only as the rule above allows)
            ORDER BY CASE WHEN @Metric IN ('contact','given') THEN f.EventAt END ASC,   -- 159: oldest waiting first
                     CASE WHEN @Metric = 'open' THEN f.AgeDays END DESC,
                     CASE WHEN @Metric = 'open' THEN f.LeadId  END DESC,
                     f.EventAt DESC, f.RefId DESC;

        -- Total = every matching row (= the summary cell); money only from visible leads
        -- 159: WonValueTotal = won value of the calling rows' leads (travels out of view, as the summary's LeadWonValue)
        SELECT COUNT(*) AS Total, CAST(ISNULL(SUM(CASE WHEN CanOpen = 1 THEN Amount END), 0) AS DECIMAL(18,2)) AS AmountTotal,
               CAST(ISNULL(SUM(CASE WHEN Src = 'K' AND StatusCode = 'converted' THEN WonValue END), 0) AS DECIMAL(18,2)) AS WonValueTotal
        FROM #F;
    END
    ELSE
    BEGIN
        SELECT f.LeadId, f.StatusId, f.StatusCode, f.OwnerId, f.CreatedAt, f.EstValue, f.WonValue,
               f.LastActivityAt, f.NextFollowupDate, f.IsOverdue, f.IsStale, f.CanOpen,
               SUM(CASE WHEN f.Metric = 'new'                    THEN 1 ELSE 0 END) AS NNew,
               SUM(CASE WHEN f.Metric = 'call'                   THEN 1 ELSE 0 END) AS NCalls,
               SUM(CASE WHEN f.Metric IN ('visit','meeting')     THEN 1 ELSE 0 END) AS NVisits,
               SUM(CASE WHEN f.Metric = 'other'                  THEN 1 ELSE 0 END) AS NOther,
               SUM(CASE WHEN f.Metric LIKE 'fu[_]%'              THEN 1 ELSE 0 END) AS NDue,
               SUM(CASE WHEN f.Metric = 'fu_ontime'              THEN 1 ELSE 0 END) AS NOnTime,
               SUM(CASE WHEN f.Metric = 'fu_late'                THEN 1 ELSE 0 END) AS NLate,
               SUM(CASE WHEN f.Metric = 'fu_skipped'             THEN 1 ELSE 0 END) AS NSkipped,
               SUM(CASE WHEN f.Metric = 'fu_missed'              THEN 1 ELSE 0 END) AS NMissed,
               SUM(CASE WHEN f.Metric = 'won'                    THEN 1 ELSE 0 END) AS NWon,
               SUM(CASE WHEN f.Metric = 'won' THEN ISNULL(f.Amount, 0) ELSE 0 END)  AS WonAmount,
               SUM(CASE WHEN f.Metric = 'lost'                   THEN 1 ELSE 0 END) AS NLost
        INTO #LD
        FROM #F f
        GROUP BY f.LeadId, f.StatusId, f.StatusCode, f.OwnerId, f.CreatedAt, f.EstValue, f.WonValue,
                 f.LastActivityAt, f.NextFollowupDate, f.IsOverdue, f.IsStale, f.CanOpen;

        IF @MaxRows > 0
            SELECT TOP (@MaxRows)
                   d.LeadId, l.Name AS LeadName, d.CreatedAt,
                   CASE WHEN d.CanOpen = 1 THEN l.MobileNo END AS MobileNo, l.Company,
                   CAST(COALESCE(NULLIF(o.FullName, ''), o.Username) AS NVARCHAR(200)) AS OwnerName,
                   st.Value AS StatusName, d.StatusCode, d.EstValue, d.WonValue,
                   d.LastActivityAt, d.NextFollowupDate, d.IsOverdue, d.IsStale, d.CanOpen,
                   d.NNew, d.NCalls, d.NVisits, d.NOther, d.NDue, d.NOnTime, d.NLate, d.NSkipped, d.NMissed, d.NWon, d.NLost
            FROM #LD d
            JOIN dbo.tblLeads l        ON l.Id = d.LeadId
            LEFT JOIN dbo.tblUser o    ON o.Id = d.OwnerId
            LEFT JOIN dbo.tblLookup st ON st.Id = d.StatusId
            WHERE d.CanOpen = 1                     -- F2 / D8: no rows for leads out of view
            ORDER BY d.CreatedAt DESC, d.LeadId DESC;

        -- Total = every matching lead (= listed leads + HiddenCount); AmountTotal = the visible leads'
        -- estimated value; the N* counts = the summary cells; WonValue = Won of the period, visible leads only
        SELECT COUNT(*) AS Total,
               CAST(ISNULL(SUM(CASE WHEN CanOpen = 1 THEN EstValue END), 0) AS DECIMAL(18,2)) AS AmountTotal,
               ISNULL(SUM(NNew), 0) AS NNew, ISNULL(SUM(NCalls), 0) AS NCalls, ISNULL(SUM(NVisits), 0) AS NVisits,
               ISNULL(SUM(NOther), 0) AS NOther, ISNULL(SUM(NDue), 0) AS NDue, ISNULL(SUM(NOnTime), 0) AS NOnTime,
               ISNULL(SUM(NLate), 0) AS NLate, ISNULL(SUM(NSkipped), 0) AS NSkipped, ISNULL(SUM(NMissed), 0) AS NMissed,
               ISNULL(SUM(NWon), 0) AS NWon, CAST(ISNULL(SUM(CASE WHEN CanOpen = 1 THEN WonAmount END), 0) AS DECIMAL(18,2)) AS WonValue,
               ISNULL(SUM(NLost), 0) AS NLost
        FROM #LD;
    END;

    IF @MaxRows = 0 RETURN;

    -- RS3 path (team + @PersonId): ancestors from the top down, the caller left out, then the person
    SELECT CAST(ROW_NUMBER() OVER (ORDER BY t.Depth DESC) AS INT) AS Ord, t.AncestorId AS Id,
           CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS Name
    FROM #T t
    JOIN dbo.tblUser u ON u.Id = t.AncestorId
    WHERE @GroupBy = 'team' AND t.PersonId = @PersonId
      AND t.AncestorId <> ISNULL(@UserId, -1)
    ORDER BY t.Depth DESC;

    -- RS4 (last): what matched on leads out of view - events: rows ("N activities on leads no
    -- longer in your view"); leads shape: leads. Either way listed + HiddenCount = RS2 Total.
    SELECT CAST(CASE WHEN @Shape = 'leads' THEN (SELECT COUNT(DISTINCT LeadId) FROM #F WHERE CanOpen = 0)
                     ELSE (SELECT COUNT(*) FROM #F WHERE CanOpen = 0 AND Src <> 'K') END AS INT) AS HiddenCount;   -- 149: K rows are listed
END

GO

SET NOEXEC OFF;
GO

/* ===========================================================================
   VERIFY AFTER APPLY (read-only). Set @CompId and @UserId (an admin, who manages every list) and run
   the whole block. Expect: HandoutTable not NULL, every "bad" = 0, and the last two queries empty.

SET NOCOUNT ON;
DECLARE @CompId INT = 1, @UserId INT = 1,
        @From DATE = DATEADD(DAY, -30, CAST(GETDATE() AS DATE)), @To DATE = CAST(GETDATE() AS DATE);
SELECT OBJECT_ID('dbo.tblCallHandout') AS HandoutTable,
       CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_TopUpCallList')) LIKE '%tblCallHandout%'
             AND OBJECT_DEFINITION(OBJECT_ID('dbo.sp_AssignCallContacts')) LIKE '%tblCallHandout%'
             AND OBJECT_DEFINITION(OBJECT_ID('dbo.sp_SetCallContactState')) LIKE '%tblCallHandout%'
             AND OBJECT_DEFINITION(OBJECT_ID('dbo.sp_UndoCallResult')) LIKE '%tblCallHandout%' THEN 1 ELSE 0 END AS LogWired;   -- 1

IF OBJECT_ID('tempdb..#S') IS NOT NULL DROP TABLE #S;
IF OBJECT_ID('tempdb..#A') IS NOT NULL DROP TABLE #A;
CREATE TABLE #S (
    GroupKey INT, GroupLabel NVARCHAR(200), LineKind VARCHAR(10), TeamSize DECIMAL(18,2),
    IsActive DECIMAL(18,2), NoManager DECIMAL(18,2), Ord DECIMAL(18,2), New DECIMAL(18,2),
    Calls DECIMAL(18,2), Visits DECIMAL(18,2), Meetings DECIMAL(18,2), Other DECIMAL(18,2),
    FuOnTime DECIMAL(18,2), FuLate DECIMAL(18,2), FuSkipped DECIMAL(18,2), FuMissed DECIMAL(18,2),
    FuOpen DECIMAL(18,2), Won DECIMAL(18,2), WonValue DECIMAL(18,2), Lost DECIMAL(18,2),
    LostValue DECIMAL(18,2), OpenNow DECIMAL(18,2), OpenValue DECIMAL(18,2), OverdueNow DECIMAL(18,2),
    NoNext DECIMAL(18,2), Stale DECIMAL(18,2), Age0_7 DECIMAL(18,2), Age8_30 DECIMAL(18,2),
    Age31_90 DECIMAL(18,2), Age90Plus DECIMAL(18,2), CohortOpen DECIMAL(18,2), CohortWon DECIMAL(18,2),
    CohortWonValue DECIMAL(18,2), CohortLost DECIMAL(18,2), CohortJunk DECIMAL(18,2),
    CohortUntouched DECIMAL(18,2), DaysOpenSum DECIMAL(18,2), DaysOpenN DECIMAL(18,2), Dials DECIMAL(18,2),
    DialContacts DECIMAL(18,2), DialReached DECIMAL(18,2), DialNoDial DECIMAL(18,2),
    DialSecSum DECIMAL(18,2), DialSecN DECIMAL(18,2), CbBooked DECIMAL(18,2), CbKept DECIMAL(18,2),
    CbMissed DECIMAL(18,2), ListContacts DECIMAL(18,2), ListUsed DECIMAL(18,2), HandNow DECIMAL(18,2),
    HandNotCalled DECIMAL(18,2), HandCb DECIMAL(18,2), HandCbOver DECIMAL(18,2), OldestHeldAt DATETIME,
    Given DECIMAL(18,2), DialNoAnswer DECIMAL(18,2), DialBusy DECIMAL(18,2), DialCallback DECIMAL(18,2),
    DialNotInt DECIMAL(18,2), DialWrong DECIMAL(18,2), DialDnc DECIMAL(18,2), DialLeads DECIMAL(18,2), DialDup DECIMAL(18,2),
    LastCallAt DATETIME, LeadOpen DECIMAL(18,2), LeadWon DECIMAL(18,2), LeadWonValue DECIMAL(18,2),
    LeadLost DECIMAL(18,2), ListPool DECIMAL(18,2), ListLeads DECIMAL(18,2), ListLeadOpen DECIMAL(18,2),
    ListLeadWon DECIMAL(18,2), ListLeadWonValue DECIMAL(18,2), ListLeadLost DECIMAL(18,2),
    ListClosedNotInt DECIMAL(18,2), ListClosedWrong DECIMAL(18,2), ListClosedDnc DECIMAL(18,2),
    ListClosedNoResp DECIMAL(18,2), ListClosedRemoved DECIMAL(18,2), ListCost DECIMAL(18,2),
    SheetRows DECIMAL(18,2), SkippedDup DECIMAL(18,2), SkippedBad DECIMAL(18,2), ListStatus VARCHAR(10));
INSERT INTO #S EXEC dbo.sp_RptSales @CompId = @CompId, @FromDate = @From, @ToDate = @To, @GroupBy = 'caller', @UserId = @UserId, @LinesOnly = 1;
SELECT CAST('caller' AS VARCHAR(12)) AS GB, * INTO #A FROM #S;
TRUNCATE TABLE #S;
INSERT INTO #S EXEC dbo.sp_RptSales @CompId = @CompId, @FromDate = @From, @ToDate = @To, @GroupBy = 'calllist', @UserId = @UserId, @LinesOnly = 1;
INSERT INTO #A SELECT 'calllist', * FROM #S;

-- the eight results add up to Calls; Open + Won + Lost = Leads made; a list's split adds up to its contacts
SELECT COUNT(*) AS bad_results FROM #A
WHERE DialNoAnswer + DialBusy + DialCallback + DialNotInt + DialWrong + DialDnc + DialLeads + DialDup <> Dials;
SELECT COUNT(*) AS bad_leads FROM #A WHERE LeadOpen + LeadWon + LeadLost <> DialLeads OR ListLeadOpen + ListLeadWon + ListLeadLost <> ListLeads;
SELECT COUNT(*) AS bad_list_split FROM #A
WHERE GB = 'calllist'
  AND ListPool + HandNow + ListLeads + ListClosedNotInt + ListClosedWrong + ListClosedDnc + ListClosedNoResp + ListClosedRemoved <> ListContacts;

-- every person on a managed, not archived list has a caller line (expect no rows)
SELECT DISTINCT lc.UserId AS caller_without_line
FROM dbo.tblCallListCaller lc
JOIN dbo.tblCallList cl ON cl.Id = lc.CallListId AND cl.Status <> 'archived'
JOIN dbo.tblUser u ON u.Id = lc.UserId AND u.IsActive = 1
WHERE lc.CompId = @CompId
  AND lc.CallListId IN (SELECT CallListId FROM dbo.fn_VisibleCallLists(@CompId, @UserId))
  AND NOT EXISTS (SELECT 1 FROM #A a WHERE a.GB = 'caller' AND a.GroupKey = lc.UserId);

-- every cell = its drill's Total (expect no rows)
IF OBJECT_ID('tempdb..#C') IS NOT NULL DROP TABLE #C;
IF OBJECT_ID('tempdb..#D') IS NOT NULL DROP TABLE #D;
IF OBJECT_ID('tempdb..#Bad') IS NOT NULL DROP TABLE #Bad;
CREATE TABLE #C (GB VARCHAR(12), Col SYSNAME, Metric VARCHAR(12), Flag VARCHAR(10), Result VARCHAR(16), State VARCHAR(10), CloseReason VARCHAR(16));
INSERT INTO #C VALUES
 ('caller','HandNow','contact','inhand',NULL,NULL,NULL), ('caller','HandNotCalled','contact','notcalled',NULL,NULL,NULL),
 ('caller','HandCb','contact','cb',NULL,NULL,NULL), ('caller','HandCbOver','contact','cbover',NULL,NULL,NULL),
 ('caller','Given','given',NULL,NULL,NULL,NULL), ('caller','DialContacts','dial_first',NULL,NULL,NULL,NULL),
 ('caller','Dials','dial',NULL,NULL,NULL,NULL), ('caller','DialNoAnswer','dial',NULL,'no_answer',NULL,NULL),
 ('caller','DialBusy','dial',NULL,'busy',NULL,NULL), ('caller','DialCallback','dial',NULL,'callback',NULL,NULL),
 ('caller','DialNotInt','dial',NULL,'not_interested',NULL,NULL), ('caller','DialWrong','dial',NULL,'wrong_number',NULL,NULL),
 ('caller','DialDnc','dial',NULL,'dnc',NULL,NULL), ('caller','DialLeads','dial',NULL,'interested',NULL,NULL),
 ('caller','DialDup','dial',NULL,'duplicate',NULL,NULL),
 ('caller','CbMissed','dial','cbmissed',NULL,NULL,NULL), ('caller','DialNoDial','dial','nodial',NULL,NULL,NULL),
 ('caller','LeadOpen','dial',NULL,'interested','open',NULL), ('caller','LeadWon','dial',NULL,'interested','won',NULL),
 ('caller','LeadLost','dial',NULL,'interested','lost',NULL),
 ('calllist','ListContacts','contact',NULL,NULL,NULL,NULL), ('calllist','ListPool','contact','pool',NULL,NULL,NULL),
 ('calllist','HandNow','contact','inhand',NULL,NULL,NULL), ('calllist','HandCb','contact','cb',NULL,NULL,NULL),
 ('calllist','Dials','dial',NULL,NULL,NULL,NULL), ('calllist','Given','given',NULL,NULL,NULL,NULL),
 ('calllist','ListLeads','contact','lead',NULL,NULL,NULL), ('calllist','ListLeadOpen','contact','lead',NULL,'open',NULL),
 ('calllist','ListLeadWon','contact','lead',NULL,'won',NULL), ('calllist','ListLeadLost','contact','lead',NULL,'lost',NULL),
 ('calllist','ListClosedNotInt','contact',NULL,NULL,NULL,'not_interested'), ('calllist','ListClosedWrong','contact',NULL,NULL,NULL,'wrong_number'),
 ('calllist','ListClosedDnc','contact',NULL,NULL,NULL,'dnc'), ('calllist','ListClosedNoResp','contact',NULL,NULL,NULL,'no_response'),
 ('calllist','ListClosedRemoved','contact',NULL,NULL,NULL,'removed');
CREATE TABLE #D (Total INT, AmountTotal DECIMAL(18,2), WonValueTotal DECIMAL(18,2));
CREATE TABLE #Bad (GB VARCHAR(12), GroupKey INT, Col SYSNAME, Cell DECIMAL(18,2), Drill INT);
DECLARE @GB VARCHAR(12), @K INT, @Col SYSNAME, @M VARCHAR(12), @F VARCHAR(10), @R VARCHAR(16), @St VARCHAR(10), @CR VARCHAR(16),
        @Cell DECIMAL(18,2), @Drill INT, @sql NVARCHAR(400);
DECLARE vc CURSOR LOCAL FAST_FORWARD FOR
    SELECT a.GB, a.GroupKey, c.Col, c.Metric, c.Flag, c.Result, c.State, c.CloseReason FROM #A a JOIN #C c ON c.GB = a.GB;
OPEN vc;
FETCH NEXT FROM vc INTO @GB, @K, @Col, @M, @F, @R, @St, @CR;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = N'SELECT @v = ' + QUOTENAME(@Col) + N' FROM #A WHERE GB = @gb AND GroupKey = @k';
    EXEC sp_executesql @sql, N'@v DECIMAL(18,2) OUTPUT, @gb VARCHAR(12), @k INT', @Cell OUTPUT, @GB, @K;
    DELETE FROM #D;
    INSERT INTO #D EXEC dbo.sp_RptSalesRows @CompId = @CompId, @FromDate = @From, @ToDate = @To, @GroupBy = @GB,
        @Metric = @M, @Shape = 'events', @GroupKey = @K, @Flag = @F, @Result = @R, @State = @St, @CloseReason = @CR,
        @MaxRows = 0, @UserId = @UserId;
    SELECT @Drill = Total FROM #D;
    IF ISNULL(@Drill, -1) <> @Cell INSERT INTO #Bad VALUES (@GB, @K, @Col, @Cell, @Drill);
    FETCH NEXT FROM vc INTO @GB, @K, @Col, @M, @F, @R, @St, @CR;
END
CLOSE vc; DEALLOCATE vc;
SELECT * FROM #Bad;
=========================================================================== */
