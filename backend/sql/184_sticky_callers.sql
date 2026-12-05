-- ===========================================================================
-- 184_sticky_callers.sql — a calling contact stays with its caller (2026-12-05)
--
-- The caller who saves a result on a number owns it (tblCallContact.OwnerId).
-- No answer / busy / callback without a time / a missed callback go back into
-- THAT caller's queue only: due again at NextEligibleAt, but only for the owner,
-- and before fresh numbers in their top-up. A waiting retry (pool + owner) is not
-- held, so it never counts against the hold size. Nobody else's top-up or Give
-- picks a contact owned by someone else.
-- Ownership moves only by a manager decision: the caller is taken off the list,
-- the list is archived, the caller is deactivated / loses leads add (sweep (c)),
-- or a manager's pull back says "give them to <someone>" or "free them for anyone"
-- (sp_RecallCallContacts @Mode). A move of callbacks (sp_SetCallContactState
-- 'move') moves ownership too. Leave never moves a number: a full-day leave
-- releases a booked callback into its owner's queue, no longer to everyone.
-- Undo restores the owner the contact had before that result
-- (tblCallAttempt.OwnerBefore, written by sp_SaveCallResult).
-- Same rule for every company, no setting.
--
-- Backfill (once, only in the run that adds the column): held / callback rows ->
-- HeldBy; otherwise the caller of the newest un-undone attempt, if that person is
-- active and still on the list's callers (an owner who cannot be served would
-- strand the number). Never-called contacts stay unowned. A rerun changes nothing.
--
-- Apply to TestCRM first, then every client DB. sqlcmd needs -I (filtered index).
-- All procedures are CREATE OR ALTER from their live definitions of 2026-12-05
-- (identical on DemoCRM, SolarCRM, TestCRM, EPCRM, MLSSCRM and eCRM+).
--
-- Verify after apply:
--   SELECT COL_LENGTH('dbo.tblCallContact','OwnerId') AS OwnerId, COL_LENGTH('dbo.tblCallAttempt','OwnerBefore') AS OwnerBefore,
--          (SELECT COUNT(*) FROM sys.indexes WHERE name = 'IX_tblCallContact_Owned') AS OwnedIx,
--          (SELECT COUNT(*) FROM sys.foreign_keys WHERE name = 'FK_tblCallContact_Owner') AS OwnerFk;
--   SELECT Status, COUNT(*) AS Contacts, COUNT(OwnerId) AS Owned FROM dbo.tblCallContact GROUP BY Status;
--   -- straight after the apply, every held / callback row is owned by its holder (expect 0;
--   -- later a fresh hand-out is held with no owner until its first result, by design):
--   SELECT COUNT(*) FROM dbo.tblCallContact WHERE Status IN ('held','callback') AND ISNULL(OwnerId, -1) <> HeldBy;
--   -- a waiting retry is never owned by someone off the list (expect 0):
--   SELECT COUNT(*) FROM dbo.tblCallContact c WHERE c.Status = 'pool' AND c.OwnerId IS NOT NULL
--      AND NOT EXISTS (SELECT 1 FROM dbo.tblCallListCaller lc WHERE lc.CallListId = c.CallListId AND lc.UserId = c.OwnerId);
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. the columns. #Sticky184 marks "this run added OwnerId" for the one-time backfill.
IF COL_LENGTH('dbo.tblCallContact', 'OwnerId') IS NULL
BEGIN
    ALTER TABLE dbo.tblCallContact ADD OwnerId INT NULL;
    CREATE TABLE #Sticky184 (x INT);
END
IF COL_LENGTH('dbo.tblCallAttempt', 'OwnerBefore') IS NULL
    ALTER TABLE dbo.tblCallAttempt ADD OwnerBefore INT NULL;   -- the contact's owner when this result was saved (undo puts it back)
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_tblCallContact_Owner')
    ALTER TABLE dbo.tblCallContact ADD CONSTRAINT FK_tblCallContact_Owner FOREIGN KEY (OwnerId) REFERENCES dbo.tblUser (Id);
GO

-- 2. the owner's pick: their due retries, in the draw order
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblCallContact_Owned' AND object_id = OBJECT_ID('dbo.tblCallContact'))
    CREATE INDEX IX_tblCallContact_Owned ON dbo.tblCallContact (CompId, OwnerId, CallListId, Priority DESC, Attempts, Id)
        INCLUDE (NextEligibleAt, Mobile, AltMobile)
        WHERE Status = 'pool' AND OwnerId IS NOT NULL;
GO
-- the fresh pick now also tests OwnerId IS NULL: carry it in the draw index, no key lookup per row
IF NOT EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id
               WHERE i.name = 'IX_tblCallContact_Draw' AND ic.object_id = OBJECT_ID('dbo.tblCallContact')
                 AND ic.column_id = COLUMNPROPERTY(ic.object_id, 'OwnerId', 'ColumnId'))
    CREATE INDEX IX_tblCallContact_Draw ON dbo.tblCallContact (CompId, CallListId, Status, Priority DESC, Attempts, Id)
        INCLUDE (NextEligibleAt, Mobile, AltMobile, OwnerId)
        WITH (DROP_EXISTING = ON);
GO

-- 3. backfill: whoever has it now keeps it (only in the run that added the column)
IF OBJECT_ID('tempdb..#Sticky184') IS NOT NULL
BEGIN
    UPDATE c
       SET OwnerId = CASE WHEN c.Status IN ('held','callback') THEN c.HeldBy ELSE x.UserId END
    FROM dbo.tblCallContact c
    OUTER APPLY (SELECT TOP (1) a.UserId FROM dbo.tblCallAttempt a
                 WHERE a.ContactId = c.Id AND a.UndoneAt IS NULL
                 ORDER BY a.CalledAt DESC, a.Id DESC) x
    WHERE c.OwnerId IS NULL
      AND (   c.Status IN ('held','callback')
           OR (    x.UserId IS NOT NULL
               AND EXISTS (SELECT 1 FROM dbo.tblCallListCaller lc WHERE lc.CallListId = c.CallListId AND lc.UserId = x.UserId)
               AND EXISTS (SELECT 1 FROM dbo.tblUser u WHERE u.Id = x.UserId AND u.IsActive = 1)));
    PRINT CAST(@@ROWCOUNT AS VARCHAR(12)) + ' contacts given an owner';
    DROP TABLE #Sticky184;
END
GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_TopUpCallList from its live definition.
-- ---------------------------------------------------------------------------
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
-- 184: my own due retries first, then numbers nobody owns. A waiting retry is
-- in the pool, not held, so it never counts against the hold size.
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
    DECLARE @rc INT, @L INT, @Need INT, @Held INT, @MaxAtt INT, @Got INT;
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
                -- 184 first: my own retries that are due again (owned by me, IX_tblCallContact_Owned)
                ;WITH pick AS (
                    SELECT TOP (@Need) c.*
                    FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE c.CompId = @CompId AND c.OwnerId = @UserId AND c.CallListId = @L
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
                SET @Got = @@ROWCOUNT;
                SELECT @Given = @Given + @Got, @Need = @Need - @Got;

                -- then fresh numbers nobody owns; a contact owned by someone else is never picked here
                IF @Need > 0
                BEGIN
                    ;WITH pick AS (
                        SELECT TOP (@Need) c.*
                        FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
                        WHERE c.CompId = @CompId AND c.CallListId = @L
                          AND c.Status = 'pool'                                          -- eligibility ON the locked row (spec 10.1),
                          AND c.OwnerId IS NULL                                          -- 184: nobody's number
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
-- 184: dbo.sp_AssignCallContacts from its live definition.
-- ---------------------------------------------------------------------------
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
-- 184: a receiver gets their own due retries first, then numbers nobody owns;
-- a number owned by someone else is never given (a pull back with "give them
-- to" is how a manager moves those).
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
              AND (c.OwnerId IS NULL OR c.OwnerId = @ToUserId)       -- 184: never someone else's number (pull back moves those)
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
            DECLARE @To INT, @Need INT, @Rest INT;
            DECLARE tg CURSOR LOCAL FAST_FORWARD FOR SELECT UserId, Asked FROM @T ORDER BY UserId;
            OPEN tg;
            FETCH NEXT FROM tg INTO @To, @Need;
            WHILE @@FETCH_STATUS = 0
            BEGIN
                -- 184 first: the receiver's own due retries
                ;WITH pick AS (
                    SELECT TOP (@Need) c.*
                    FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE c.CompId = @CompId AND c.OwnerId = @To AND c.CallListId = @CallListId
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
                SET @Rest = @Need - @n;

                -- then numbers nobody owns
                IF @Rest > 0
                BEGIN
                    ;WITH pick AS (
                        SELECT TOP (@Rest) c.*
                        FROM dbo.tblCallContact c WITH (UPDLOCK, READPAST, ROWLOCK)
                        WHERE c.CompId = @CompId AND c.CallListId = @CallListId
                          AND c.Status = 'pool'                                          -- eligibility ON the locked row (spec 10.1),
                          AND c.OwnerId IS NULL                                          -- 184: nobody's number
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
                    SET @n = @n + @@ROWCOUNT;
                END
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
-- 184: dbo.sp_SaveCallResult from its live definition.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_SaveCallResult (spec 10.5). 404 "Contact not found" when the caller holds
-- it not and never called it; 409 "This contact is no longer on your list"
-- when they called it and it has left (also what makes a double submit
-- harmless). 'interested' goes through sp_SaveLead (@CallContactId).
--   no_answer / busy   -> pool, +1 try, retry gap (busy 1 h); last try -> closed / no_response
--   callback, no time  -> pool tomorrow 10:00, no try counted (someone answered)
--   callback, a time   -> stays mine as a booked callback (cap per company setting)
--   not_interested / wrong_number -> closed
--   dnc                -> closed + a dnc mark on the number (note required)
-- Every branch writes one tblCallAttempt row, then tops up in the same
-- transaction. Status row: Id = the attempt, + Given.
-- 184: whoever saves a result owns the number (OwnerId); a no answer / busy /
-- callback without a time goes back into their queue only. The attempt keeps
-- the owner before it (OwnerBefore) so an undo can put it back.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_SaveCallResult
    @CompId            INT,
    @UserId            INT,
    @ContactId         INT,
    @Result            VARCHAR(16),
    @Notes             NVARCHAR(1000) = NULL,
    @DialedAt          DATETIME       = NULL,
    @CallbackAt        DATETIME       = NULL,
    @CallbackReleaseAt DATETIME       = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME = GETDATE(), @Given INT = 0, @AttemptId INT = 0;
    SET @Notes = NULLIF(LTRIM(RTRIM(@Notes)), N'');
    IF @DialedAt > @Now SET @DialedAt = NULL;           -- a clock ahead of the server is not a dial time

    IF @Result = 'interested'
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Use convert to turn an interested contact into a lead' AS ResponseMess, 0 AS Given; RETURN; END
    IF @Result IS NULL OR @Result NOT IN ('not_interested','wrong_number','no_answer','busy','callback','dnc')
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Unknown result' AS ResponseMess, 0 AS Given; RETURN; END
    IF @Result = 'dnc' AND @Notes IS NULL
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'A note is required' AS ResponseMess, 0 AS Given; RETURN; END
    IF @Result <> 'callback' SET @CallbackAt = NULL;
    IF @CallbackAt IS NOT NULL AND @CallbackAt <= @Now
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Pick a callback time in the future' AS ResponseMess, 0 AS Given; RETURN; END

    DECLARE @Status VARCHAR(10), @HeldBy INT, @ListId INT, @Attempts INT, @Mobile VARCHAR(10),
            @MaxAttempts INT, @GapHours INT, @Cap INT, @MyCallbacks INT,
            @MCode INT, @MMess NVARCHAR(200), @MarkId INT, @OwnerBefore INT;
    BEGIN TRY
        BEGIN TRAN;
        SELECT @Status = Status, @HeldBy = HeldBy, @ListId = CallListId, @Attempts = Attempts, @Mobile = Mobile,
               @OwnerBefore = OwnerId
        FROM dbo.tblCallContact WITH (UPDLOCK, HOLDLOCK)
        WHERE Id = @ContactId AND CompId = @CompId;

        IF NOT (ISNULL(@Status, '') IN ('held','callback') AND @HeldBy = @UserId)
        BEGIN
            ROLLBACK;
            IF @Status IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.tblCallAttempt
                                               WHERE ContactId = @ContactId AND CompId = @CompId AND UserId = @UserId)
                SELECT 0 AS Id, 409 AS ResponseCode, 'This contact is no longer on your list' AS ResponseMess, 0 AS Given;
            ELSE
                SELECT 0 AS Id, 404 AS ResponseCode, 'Contact not found' AS ResponseMess, 0 AS Given;
            RETURN;
        END

        SELECT @MaxAttempts = MaxAttempts, @GapHours = RetryGapHours FROM dbo.tblCallList WHERE Id = @ListId;

        IF @CallbackAt IS NOT NULL AND @Status <> 'callback'
        BEGIN
            SELECT @Cap = ISNULL(s.CallbackCap, 20) FROM (SELECT 1 AS x) d LEFT JOIN dbo.tblCompanySetting s ON s.CompId = @CompId;
            SELECT @MyCallbacks = COUNT(*) FROM dbo.tblCallContact WHERE CompId = @CompId AND HeldBy = @UserId AND Status = 'callback';
            IF @MyCallbacks >= @Cap
            BEGIN
                ROLLBACK;
                SELECT 0 AS Id, 409 AS ResponseCode,
                       'You already have ' + CAST(@Cap AS VARCHAR(10)) + ' callbacks booked' AS ResponseMess, 0 AS Given;
                RETURN;
            END
        END

        -- a booked callback that is now being made was kept
        IF @Status = 'callback'
            UPDATE dbo.tblCallAttempt SET CallbackOutcome = 'kept'
            WHERE Id = (SELECT MAX(Id) FROM dbo.tblCallAttempt
                        WHERE ContactId = @ContactId AND Result = 'callback' AND CallbackAt IS NOT NULL AND UndoneAt IS NULL);

        INSERT INTO dbo.tblCallAttempt (CompId, ContactId, CallListId, UserId, Result, Notes, DialedAt, CalledAt, CallbackAt, AttemptsBefore, OwnerBefore)
        VALUES (@CompId, @ContactId, @ListId, @UserId, @Result, @Notes, @DialedAt, @Now, @CallbackAt, @Attempts, @OwnerBefore);
        SET @AttemptId = CAST(SCOPE_IDENTITY() AS INT);

        -- the contact's next state, then ONE update (the holder CHECKs are per statement)
        DECLARE @NewStatus VARCHAR(10), @NewReason VARCHAR(16) = NULL, @NewAttempts INT = @Attempts, @NextElig DATETIME = NULL;
        IF @Result IN ('no_answer','busy')
        BEGIN
            SET @NewAttempts = @Attempts + 1;
            IF @NewAttempts >= @MaxAttempts
                SELECT @NewStatus = 'closed', @NewReason = 'no_response';
            ELSE
                SELECT @NewStatus = 'pool',
                       @NextElig = CASE WHEN @Result = 'busy' THEN DATEADD(HOUR, 1, @Now) ELSE DATEADD(HOUR, @GapHours, @Now) END;
        END
        ELSE IF @Result = 'callback' AND @CallbackAt IS NULL
            SELECT @NewStatus = 'pool', @NextElig = DATEADD(HOUR, 10, CAST(DATEADD(DAY, 1, CAST(@Now AS DATE)) AS DATETIME));
        ELSE IF @Result = 'callback'
            SET @NewStatus = 'callback';
        ELSE   -- not_interested, wrong_number, dnc
            SELECT @NewStatus = 'closed', @NewReason = @Result;

        UPDATE dbo.tblCallContact
           SET Status = @NewStatus, CloseReason = @NewReason, Attempts = @NewAttempts, NextEligibleAt = @NextElig,
               HeldBy  = CASE WHEN @NewStatus = 'callback' THEN @UserId END,
               HeldAt  = CASE WHEN @NewStatus = 'callback' THEN HeldAt END,
               HeldVia = CASE WHEN @NewStatus = 'callback' THEN HeldVia END,
               CallbackAt = CASE WHEN @NewStatus = 'callback' THEN @CallbackAt END,
               CallbackReleaseAt = CASE WHEN @NewStatus = 'callback'
                                        THEN ISNULL(@CallbackReleaseAt, DATEADD(DAY, 2, CAST(CAST(@CallbackAt AS DATE) AS DATETIME))) END,
               CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL,
               LastResult = @Result, LastCalledAt = @Now, LastCalledBy = @UserId, Priority = 0,
               OwnerId = @UserId                                  -- 184: the caller who saved a result owns the number
         WHERE Id = @ContactId;

        IF @Result = 'dnc'
        BEGIN
            EXEC dbo.sp_PhoneMarkApply @CompId = @CompId, @UserId = @UserId, @Mobile = @Mobile, @Mark = 'dnc',
                 @Note = @Notes, @Source = 'caller', @Code = @MCode OUTPUT, @Mess = @MMess OUTPUT, @MarkId = @MarkId OUTPUT;
        END

        -- a failed top-up must not undo the saved result: savepoint, catch, Given = 0
        SAVE TRANSACTION topup149;
        BEGIN TRY
            EXEC dbo.sp_TopUpCallList @CompId = @CompId, @UserId = @UserId, @Given = @Given OUTPUT;
        END TRY
        BEGIN CATCH
            IF XACT_STATE() = -1 THROW;                 -- a doomed transaction cannot keep the result either
            ROLLBACK TRANSACTION topup149;
            SET @Given = 0;
        END CATCH
        COMMIT;
        SELECT @AttemptId AS Id, 200 AS ResponseCode, 'Saved' AS ResponseMess, ISNULL(@Given, 0) AS Given;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT 0 AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess, 0 AS Given;
    END CATCH
END

GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_UndoCallResult from its live definition.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_UndoCallResult from its live definition; + the hand-out log row (OUTPUT ... INTO dbo.tblCallHandout).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_UndoCallResult: a wrong tap, within 2 minutes (Q9). Allowed only while
-- RS4's CanUndo holds: my attempt, not undone, not interested / dnc, the
-- contact's newest live attempt, and the contact is not a lead and not with
-- someone else. The contact returns to me as held, tries as before.
-- 184: and its owner as before that result (the attempt's OwnerBefore: the
-- earlier caller, the person a manager moved it to, or nobody).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_UndoCallResult
    @CompId    INT,
    @UserId    INT,
    @AttemptId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ContactId INT, @Result VARCHAR(16), @CalledAt DATETIME, @Undone DATETIME, @Before INT,
            @Status VARCHAR(10), @HeldBy INT, @OwnerBefore INT;
    SELECT @ContactId = ContactId, @Result = Result, @CalledAt = CalledAt, @Undone = UndoneAt, @Before = AttemptsBefore,
           @OwnerBefore = OwnerBefore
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
               LastResult = la.Result, LastCalledAt = la.CalledAt, LastCalledBy = la.UserId,
               OwnerId = @OwnerBefore                             -- 184: the owner before this result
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
-- 184: dbo.sp_CallSweep from its live definition.
-- ---------------------------------------------------------------------------
-- ===========================================================================
-- §9 sp_CallSweep — every minute per live company from jobs/sweep.js. Every
-- stamp is IS NULL-guarded, so a second tick or a second container cannot
-- double-fire. RS1 = notified UserId rows.
--   (a) a booked callback due within 10 minutes -> remind the holder
--   (b) a callback past its cut-off (CallbackReleaseAt, worked out in Node on
--       the working calendar), or due today while the holder has a full-day
--       leave mark -> back to the pool at the front (Priority 9), the booking
--       marked missed, the list's creator / last editor told (resolving every
--       manager whose reach covers the office is too heavy for a minute sweep)
--   (c) held / callback contacts of someone inactive or no longer able to add
--       leads -> back to the pool
-- 184: (b) keeps the owner: a missed callback goes to the front of its
--      caller's own queue (Priority 9), not to everyone; full-day leave too.
--      (c) a gone person (holder or owner of a waiting retry) loses every number
--      they own: those go back to anyone.
-- ===========================================================================
CREATE OR ALTER PROCEDURE dbo.sp_CallSweep
    @CompId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME = GETDATE();
    DECLARE @Warn   TABLE (ContactId INT, UserId INT, BranchId INT, Who NVARCHAR(200), At DATETIME);
    DECLARE @Missed TABLE (ContactId INT, CallListId INT, BranchId INT);
    DECLARE @Gone   TABLE (UserId INT PRIMARY KEY);
    DECLARE @Ntf    TABLE (UserId INT);

    BEGIN TRY
        BEGIN TRAN;

        -- (a)
        UPDATE c SET CallbackWarnedAt = @Now
        OUTPUT inserted.Id, inserted.HeldBy, inserted.BranchId, ISNULL(inserted.Name, inserted.Mobile), inserted.CallbackAt
        INTO @Warn (ContactId, UserId, BranchId, Who, At)
        FROM dbo.tblCallContact c
        WHERE c.CompId = @CompId AND c.Status = 'callback' AND c.CallbackWarnedAt IS NULL
          AND c.CallbackAt <= DATEADD(MINUTE, 10, @Now);

        INSERT INTO dbo.tblNotifications (UserId, Type, EntityType, EntityId, ActorUserId, Title, Body, CompId, BranchId)
        OUTPUT inserted.UserId INTO @Ntf (UserId)
        SELECT w.UserId, 'call_callback_due', 'call_contact', w.ContactId, NULL,
               LEFT(N'Call back ' + w.Who + N' at ' + FORMAT(w.At, 'h:mm tt'), 200), NULL, @CompId, w.BranchId
        FROM @Warn w
        JOIN dbo.tblUser r ON r.Id = w.UserId AND r.IsActive = 1
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblNotificationPreferences np
                          WHERE np.UserId = w.UserId AND np.Type = 'call_callback_due' AND np.Channel = 'inapp' AND np.IsEnabled = 0);

        -- (b)
        UPDATE c
           SET Status = 'pool', Priority = 9, HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
               CallbackNotifiedAt = @Now,
               OwnerId = c.HeldBy                                 -- 184: stays the caller's number
        OUTPUT inserted.Id, inserted.CallListId, inserted.BranchId INTO @Missed (ContactId, CallListId, BranchId)
        FROM dbo.tblCallContact c
        WHERE c.CompId = @CompId AND c.Status = 'callback' AND c.CallbackNotifiedAt IS NULL
          AND (   c.CallbackReleaseAt <= @Now
               OR (c.CallbackAt <= @Now
                   AND EXISTS (SELECT 1 FROM dbo.tblUserDayMark d
                               WHERE d.CompId = @CompId AND d.UserId = c.HeldBy AND d.Kind = 'leave' AND d.Part = 'full'
                                 AND d.WorkDate = CAST(c.CallbackAt AS DATE))));

        UPDATE a SET CallbackOutcome = 'missed'
        FROM dbo.tblCallAttempt a
        WHERE a.Id IN (SELECT MAX(x.Id) FROM dbo.tblCallAttempt x JOIN @Missed m ON m.ContactId = x.ContactId
                       WHERE x.Result = 'callback' AND x.CallbackAt IS NOT NULL AND x.UndoneAt IS NULL
                       GROUP BY x.ContactId)
          AND a.CallbackOutcome IS NULL;

        INSERT INTO dbo.tblNotifications (UserId, Type, EntityType, EntityId, ActorUserId, Title, Body, CompId, BranchId)
        OUTPUT inserted.UserId INTO @Ntf (UserId)
        SELECT r.UserId, 'call_callback_missed', 'call_list', g.CallListId, NULL,
               LEFT(CASE WHEN g.Cnt = 1 THEN N'Missed callback' ELSE CAST(g.Cnt AS NVARCHAR(10)) + N' missed callbacks' END
                    + N' · ' + l.Name, 200), NULL, @CompId, l.BranchId
        FROM (SELECT CallListId, COUNT(*) AS Cnt FROM @Missed GROUP BY CallListId) g
        JOIN dbo.tblCallList l ON l.Id = g.CallListId
        CROSS APPLY (SELECT l.CreatedBy AS UserId UNION SELECT l.EditBy) r
        JOIN dbo.tblUser u ON u.Id = r.UserId AND u.CompId = @CompId AND u.IsActive = 1
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblNotificationPreferences np
                          WHERE np.UserId = r.UserId AND np.Type = 'call_callback_missed' AND np.Channel = 'inapp' AND np.IsEnabled = 0);

        -- (c)
        INSERT INTO @Gone (UserId)
        SELECT h.HeldBy
        FROM (SELECT HeldBy FROM dbo.tblCallContact
              WHERE CompId = @CompId AND Status IN ('held','callback')
              UNION                                                    -- 184: + owners of waiting retries
              SELECT OwnerId FROM dbo.tblCallContact
              WHERE CompId = @CompId AND Status = 'pool' AND OwnerId IS NOT NULL) h
        WHERE NOT EXISTS (SELECT 1 FROM dbo.fn_AccessScope(@CompId, h.HeldBy, 'leads') s WHERE s.CanAdd = 1);
        -- (fn_AccessGrants already returns nothing for an inactive person)

        UPDATE c
           SET Status = 'pool', Priority = CASE WHEN c.Status = 'callback' THEN 9 ELSE c.Priority END,
               HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
               CallbackAt = NULL, CallbackReleaseAt = NULL, CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL
        FROM dbo.tblCallContact c
        JOIN @Gone g ON g.UserId = c.HeldBy
        WHERE c.CompId = @CompId AND c.Status IN ('held','callback');

        -- 184: and nothing stays theirs (pool, held, callback, closed: a recycled one would strand)
        IF EXISTS (SELECT 1 FROM @Gone)
            UPDATE c SET OwnerId = NULL
            FROM dbo.tblCallContact c
            JOIN @Gone g ON g.UserId = c.OwnerId
            WHERE c.CompId = @CompId;

        COMMIT;
        SELECT DISTINCT UserId FROM @Ntf;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        THROW;
    END CATCH
END

GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_RecallCallContacts from its live definition.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- sp_RecallCallContacts: pull back held contacts to the pool, no try counted.
-- By caller (@FromUserId), by ids, or the whole list. Callbacks only with
-- @IncludeCallbacks = 1.
-- 184 @Mode, the manager's decision about whose numbers they are:
--   'pool'    (default) held (+ callbacks) back to the pool; owners unchanged, so
--             an owned number waits for its own caller again
--   'release' the same, and the owner is cleared on them AND on the waiting
--             retries (pool, owned) in scope: free for anyone
--   'move'    held (+ callbacks) go to @ToUserId as held / callbacks, the
--             waiting retries in scope become @ToUserId's; ownership moves with
--             all of them. @ToUserId must be someone the manager may hand a lead
--             to (403); callbacks keep the callback cap (409); a receiver not on
--             the list is added to it.
-- With @FromUserId the scope is what that person holds or owns in the list.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_RecallCallContacts
    @CompId           INT,
    @UserId           INT,
    @CallListId       INT,
    @FromUserId       INT           = NULL,
    @ContactIdsJson   NVARCHAR(MAX) = NULL,
    @IncludeCallbacks BIT           = 0,
    @Mode             VARCHAR(8)    = 'pool',
    @ToUserId         INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @CallListId)
    BEGIN SELECT @CallListId AS Id, 404 AS ResponseCode, 'Calling list not found' AS ResponseMess, 0 AS Recalled; RETURN; END
    IF @FromUserId <= 0 SET @FromUserId = NULL;
    SET @Mode = ISNULL(NULLIF(@Mode, ''), 'pool');
    SET @IncludeCallbacks = ISNULL(@IncludeCallbacks, 0);
    IF @Mode NOT IN ('pool','release','move')
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Mode must be pool, release or move' AS ResponseMess, 0 AS Recalled; RETURN; END
    IF @Mode = 'move' AND (ISNULL(@ToUserId, 0) <= 0
                           OR NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) a WHERE a.Id = @ToUserId))
    BEGIN SELECT @CallListId AS Id, 403 AS ResponseCode, 'You cannot give contacts to that person' AS ResponseMess, 0 AS Recalled; RETURN; END
    IF @Mode = 'move' AND @ToUserId = @FromUserId
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Pick someone else to give them to' AS ResponseMess, 0 AS Recalled; RETURN; END
    DECLARE @Ids TABLE (Id INT PRIMARY KEY);
    DECLARE @ByIds BIT = 0;
    IF @ContactIdsJson IS NOT NULL
    BEGIN
        IF ISJSON(@ContactIdsJson) <> 1
        BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Contacts must be a JSON array' AS ResponseMess, 0 AS Recalled; RETURN; END
        INSERT INTO @Ids (Id) SELECT DISTINCT TRY_CAST(value AS INT) FROM OPENJSON(@ContactIdsJson) WHERE TRY_CAST(value AS INT) > 0;
        SET @ByIds = 1;
    END

    DECLARE @n INT = 0, @Now DATETIME = GETDATE(), @Cap INT;
    BEGIN TRY
        BEGIN TRAN;
        -- the rows in scope, locked: in hand (held, + callbacks when asked) and, for release / move, waiting retries
        DECLARE @R TABLE (Id INT PRIMARY KEY, Status VARCHAR(10) NOT NULL);
        INSERT INTO @R (Id, Status)
        SELECT c.Id, c.Status
        FROM dbo.tblCallContact c WITH (UPDLOCK, HOLDLOCK)
        WHERE c.CompId = @CompId AND c.CallListId = @CallListId
          AND (@ByIds = 0 OR c.Id IN (SELECT Id FROM @Ids))
          AND (   ((c.Status = 'held' OR (c.Status = 'callback' AND @IncludeCallbacks = 1))
                   AND (@FromUserId IS NULL OR c.HeldBy = @FromUserId)
                   AND NOT (@Mode = 'move' AND c.HeldBy = @ToUserId AND ISNULL(c.OwnerId, 0) = @ToUserId))
               OR (@Mode IN ('release','move') AND c.Status = 'pool' AND c.OwnerId IS NOT NULL
                   AND (@FromUserId IS NULL OR c.OwnerId = @FromUserId)
                   AND NOT (@Mode = 'move' AND c.OwnerId = @ToUserId)));

        IF @Mode = 'move'
        BEGIN
            SELECT @Cap = ISNULL(s.CallbackCap, 20) FROM (SELECT 1 AS x) d LEFT JOIN dbo.tblCompanySetting s ON s.CompId = @CompId;
            IF (SELECT COUNT(*) FROM dbo.tblCallContact WHERE CompId = @CompId AND HeldBy = @ToUserId AND Status = 'callback')
               + (SELECT COUNT(*) FROM @R r JOIN dbo.tblCallContact c ON c.Id = r.Id WHERE r.Status = 'callback' AND c.HeldBy <> @ToUserId) > @Cap
            BEGIN
                ROLLBACK;
                SELECT @CallListId AS Id, 409 AS ResponseCode,
                       'That person would hold more than ' + CAST(@Cap AS VARCHAR(10)) + ' callbacks' AS ResponseMess, 0 AS Recalled;
                RETURN;
            END
            INSERT INTO dbo.tblCallListCaller (CallListId, UserId, CompId, IsPaused, AddedBy)
            SELECT @CallListId, @ToUserId, @CompId, 0, @UserId
            WHERE NOT EXISTS (SELECT 1 FROM dbo.tblCallListCaller WHERE CallListId = @CallListId AND UserId = @ToUserId);

            UPDATE c
               SET HeldBy = @ToUserId, HeldAt = @Now, HeldVia = 'manual', OwnerId = @ToUserId,
                   CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL
            OUTPUT inserted.CompId, inserted.CallListId, inserted.Id, inserted.HeldBy, @UserId, inserted.HeldAt, 'move'
              INTO dbo.tblCallHandout (CompId, CallListId, ContactId, UserId, GivenBy, GivenAt, Via)   -- 159: hand-out log
            FROM dbo.tblCallContact c JOIN @R r ON r.Id = c.Id
            WHERE r.Status IN ('held','callback');
            SET @n = @@ROWCOUNT;
            UPDATE c SET OwnerId = @ToUserId
            FROM dbo.tblCallContact c JOIN @R r ON r.Id = c.Id
            WHERE r.Status = 'pool';
            SET @n = @n + @@ROWCOUNT;
        END
        ELSE
        BEGIN
            UPDATE c
               SET Status = 'pool', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                   CallbackAt = NULL, CallbackReleaseAt = NULL, CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL,
                   OwnerId = CASE WHEN @Mode = 'release' THEN NULL ELSE c.OwnerId END
            FROM dbo.tblCallContact c JOIN @R r ON r.Id = c.Id
            WHERE r.Status IN ('held','callback');
            SET @n = @@ROWCOUNT;
            IF @Mode = 'release'
            BEGIN
                UPDATE c SET OwnerId = NULL
                FROM dbo.tblCallContact c JOIN @R r ON r.Id = c.Id
                WHERE r.Status = 'pool';
                SET @n = @n + @@ROWCOUNT;
            END
        END
        COMMIT;
        SELECT @CallListId AS Id, 200 AS ResponseCode,
               CAST(@n AS VARCHAR(10)) + CASE WHEN @Mode = 'move' THEN ' contact(s) moved'
                                              WHEN @Mode = 'release' THEN ' contact(s) freed for anyone'
                                              ELSE ' contact(s) pulled back' END AS ResponseMess, @n AS Recalled;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @CallListId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess, 0 AS Recalled;
    END CATCH
END
GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_SaveCallListCallers from its live definition.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_SaveCallListCallers: [{UserId, HoldSize, IsPaused, Remove}]. A person
-- being added must be one the manager may already hand a lead to
-- (fn_AssignableUsers 'leads', unaltered); otherwise nothing changes (403).
-- A removed caller's held and callback contacts go back to the pool at once.
-- 184: and every number they own in this list is freed for anyone.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_SaveCallListCallers
    @CompId      INT,
    @UserId      INT,
    @CallListId  INT,
    @CallersJson NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @CallListId)
    BEGIN SELECT @CallListId AS Id, 404 AS ResponseCode, 'Calling list not found' AS ResponseMess; RETURN; END
    IF ISJSON(ISNULL(@CallersJson, '')) <> 1
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Callers must be a JSON array' AS ResponseMess; RETURN; END

    DECLARE @In TABLE (UserId INT PRIMARY KEY, HoldSize INT NULL, IsPaused BIT NOT NULL, Remove BIT NOT NULL, IsNew BIT NOT NULL DEFAULT 0);
    BEGIN TRY
        INSERT INTO @In (UserId, HoldSize, IsPaused, Remove)
        SELECT j.UserId, MAX(j.HoldSize), MAX(CAST(ISNULL(j.IsPaused, 0) AS INT)), MAX(CAST(ISNULL(j.Remove, 0) AS INT))
        FROM OPENJSON(@CallersJson) WITH (UserId INT, HoldSize INT, IsPaused BIT, Remove BIT) j
        WHERE j.UserId > 0
        GROUP BY j.UserId;
    END TRY
    BEGIN CATCH
        SELECT @CallListId AS Id, 400 AS ResponseCode, 'Callers must be a JSON array' AS ResponseMess; RETURN;
    END CATCH
    IF NOT EXISTS (SELECT 1 FROM @In)
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'No callers supplied' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM @In WHERE Remove = 0 AND HoldSize IS NOT NULL AND HoldSize NOT BETWEEN 1 AND 200)
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Hold size must be 1 to 200' AS ResponseMess; RETURN; END

    UPDATE i SET IsNew = 1 FROM @In i
    WHERE i.Remove = 0 AND NOT EXISTS (SELECT 1 FROM dbo.tblCallListCaller lc WHERE lc.CallListId = @CallListId AND lc.UserId = i.UserId);
    IF EXISTS (SELECT 1 FROM @In i WHERE i.IsNew = 1
               AND NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) a WHERE a.Id = i.UserId))
    BEGIN SELECT @CallListId AS Id, 403 AS ResponseCode, 'You cannot give contacts to that person' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        UPDATE lc SET HoldSize = i.HoldSize, IsPaused = i.IsPaused
        FROM dbo.tblCallListCaller lc JOIN @In i ON i.UserId = lc.UserId AND i.Remove = 0
        WHERE lc.CallListId = @CallListId;

        INSERT INTO dbo.tblCallListCaller (CallListId, UserId, CompId, HoldSize, IsPaused, AddedBy)
        SELECT @CallListId, i.UserId, @CompId, i.HoldSize, i.IsPaused, @UserId FROM @In i WHERE i.IsNew = 1;

        UPDATE c
           SET Status = 'pool', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
               CallbackAt = NULL, CallbackReleaseAt = NULL, CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL
        FROM dbo.tblCallContact c JOIN @In i ON i.UserId = c.HeldBy AND i.Remove = 1
        WHERE c.CompId = @CompId AND c.CallListId = @CallListId AND c.Status IN ('held','callback');

        UPDATE c SET OwnerId = NULL                                   -- 184: off the list = not their numbers any more
        FROM dbo.tblCallContact c JOIN @In i ON i.UserId = c.OwnerId AND i.Remove = 1
        WHERE c.CompId = @CompId AND c.CallListId = @CallListId;

        DELETE lc FROM dbo.tblCallListCaller lc JOIN @In i ON i.UserId = lc.UserId AND i.Remove = 1
        WHERE lc.CallListId = @CallListId;
        COMMIT;
        SELECT @CallListId AS Id, 200 AS ResponseCode, 'Callers saved' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @CallListId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END

GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_SetCallContactState from its live definition.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 159: dbo.sp_SetCallContactState from its live definition; + the hand-out log row (OUTPUT ... INTO dbo.tblCallHandout).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_SetCallContactState (<= 500 ids):
--   remove   -> pool / held / callback rows become closed / removed (never a lead)
--   recycle  -> closed rows with reason no_response / not_interested, or dnc once
--               its mark is cleared (spec 11.6), and no live dnc on either number,
--               back to the pool with tries reset; RecycledAt / RecycledBy stamped
--   move     -> callback rows to @ToUserId (gated like a hand-out; callback cap);
--               184: ownership moves with them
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
               SET HeldBy = @ToUserId, HeldAt = GETDATE(), HeldVia = 'manual', OwnerId = @ToUserId,   -- 184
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
-- 184: dbo.sp_SaveCallList from its live definition.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- §6 list, import and pool-view procedures (manager side)
-- Every one answers 404 "Calling list not found" for a list outside
-- fn_VisibleCallLists(@CompId, @UserId). Add / Edit / Delete rights are the
-- route's (requireModule('calling', ...)); visibility is decided here.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- sp_SaveCallList: @Id = 0 insert, > 0 update. A new list's office must be one
-- the person may write to and will then see (leads Company: any active office;
-- OfficeTree: any writable fn_AccessOffices office; otherwise a writable home /
-- extra office, the same offices fn_VisibleCallLists gives them). @Id > 0
-- never changes BranchId. Cost: only an admin's save writes it. Archiving
-- returns held and callback contacts to the pool. 184: and frees every owned number.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_SaveCallList
    @CompId        INT,
    @UserId        INT,
    @Id            INT            = 0,
    @BranchId      INT            = NULL,
    @Name          NVARCHAR(200)  = NULL,
    @Vendor        NVARCHAR(200)  = NULL,
    @PurchasedOn   DATE           = NULL,
    @Cost          DECIMAL(18,2)  = NULL,
    @ProductId     INT            = NULL,
    @Script        NVARCHAR(MAX)  = NULL,
    @AutoTopUp     BIT            = 0,
    @HoldSize      INT            = 10,
    @MaxAttempts   INT            = 3,
    @RetryGapHours INT            = 4,
    @Status        VARCHAR(10)    = 'active'
AS
BEGIN
    SET NOCOUNT ON;
    SET @Id = ISNULL(@Id, 0);
    SET @Name = NULLIF(LTRIM(RTRIM(@Name)), N'');
    SET @Vendor = NULLIF(LTRIM(RTRIM(@Vendor)), N'');
    SET @Script = NULLIF(LTRIM(RTRIM(@Script)), N'');
    SET @Status = ISNULL(NULLIF(@Status, ''), 'active');
    IF @ProductId <= 0 SET @ProductId = NULL;

    IF @CompId IS NULL OR @CompId <= 0 OR @UserId IS NULL OR @UserId <= 0
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess; RETURN; END
    IF @Id > 0 AND NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @Id)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Calling list not found' AS ResponseMess; RETURN; END
    IF @Name IS NULL
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Name is required' AS ResponseMess; RETURN; END
    IF @Status NOT IN ('active','paused','archived')
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Status must be active, paused or archived' AS ResponseMess; RETURN; END
    IF @HoldSize IS NULL OR @HoldSize NOT BETWEEN 1 AND 200
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Hold size must be 1 to 200' AS ResponseMess; RETURN; END
    IF @MaxAttempts IS NULL OR @MaxAttempts NOT BETWEEN 1 AND 10
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Tries must be 1 to 10' AS ResponseMess; RETURN; END
    IF @RetryGapHours IS NULL OR @RetryGapHours NOT BETWEEN 0 AND 168
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Retry gap must be 0 to 168 hours' AS ResponseMess; RETURN; END
    IF @Cost < 0
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Cost cannot be negative' AS ResponseMess; RETURN; END
    IF @ProductId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblProduct WHERE Id = @ProductId AND CompId = @CompId)
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Invalid product' AS ResponseMess; RETURN; END

    DECLARE @IsAdmin BIT = CASE WHEN EXISTS (
        SELECT 1 FROM dbo.tblUserGroupMap m
        JOIN dbo.tblUserGroups g ON g.Id = m.GroupId AND g.IsActive = 1 AND g.IsAdmin = 1 AND g.CompId = @CompId
        WHERE m.UserId = @UserId) THEN 1 ELSE 0 END;

    IF @Id = 0
    BEGIN
        DECLARE @Lvl TINYINT;
        SELECT @Lvl = ISNULL(ReachLevel, 1) FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads');
        IF @BranchId IS NULL OR NOT EXISTS (SELECT 1 FROM dbo.fn_CompanyOffice(@CompId, @BranchId))
           OR NOT (   @Lvl = 5
                   OR (EXISTS (SELECT 1 FROM dbo.fn_AccessOffices(@CompId, @UserId) o   -- any level: its writable Level-3 offices (ruling 2026-11-24)
                                                  WHERE o.BranchId = @BranchId AND o.CanWrite = 1
                                                    AND (o.Level = 3 OR @Lvl = 4))))
        BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot create a list for that office' AS ResponseMess; RETURN; END
    END

    IF @Status <> 'archived' AND EXISTS (SELECT 1 FROM dbo.tblCallList
                                         WHERE CompId = @CompId AND Name = @Name AND Status <> 'archived' AND Id <> @Id)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'A list with this name already exists' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        IF @Id = 0
        BEGIN
            INSERT INTO dbo.tblCallList (CompId, BranchId, Name, Vendor, PurchasedOn, Cost, ProductId, Script,
                                         AutoTopUp, HoldSize, MaxAttempts, RetryGapHours, Status, CreatedBy, EditBy)
            VALUES (@CompId, @BranchId, @Name, @Vendor, @PurchasedOn, CASE WHEN @IsAdmin = 1 THEN @Cost END, @ProductId, @Script,
                    ISNULL(@AutoTopUp, 0), @HoldSize, @MaxAttempts, @RetryGapHours, @Status, @UserId, @UserId);
            SET @Id = CAST(SCOPE_IDENTITY() AS INT);
        END
        ELSE
        BEGIN
            UPDATE dbo.tblCallList
               SET Name = @Name, Vendor = @Vendor, PurchasedOn = @PurchasedOn,
                   Cost = CASE WHEN @IsAdmin = 1 THEN @Cost ELSE Cost END,
                   ProductId = @ProductId, Script = @Script, AutoTopUp = ISNULL(@AutoTopUp, 0),
                   HoldSize = @HoldSize, MaxAttempts = @MaxAttempts, RetryGapHours = @RetryGapHours,
                   Status = @Status, EditBy = @UserId, UpdatedAt = GETDATE()
             WHERE Id = @Id AND CompId = @CompId;

            IF @Status = 'archived'
            BEGIN
                UPDATE dbo.tblCallContact
                   SET Status = 'pool', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                       CallbackAt = NULL, CallbackReleaseAt = NULL, CallbackWarnedAt = NULL, CallbackNotifiedAt = NULL
                 WHERE CompId = @CompId AND CallListId = @Id AND Status IN ('held','callback');
                UPDATE dbo.tblCallContact SET OwnerId = NULL             -- 184: an archived list owns nobody's numbers
                 WHERE CompId = @CompId AND CallListId = @Id AND OwnerId IS NOT NULL;
            END
        END
        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Calling list saved' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        IF ERROR_NUMBER() IN (2601, 2627)
            SELECT @Id AS Id, 409 AS ResponseCode, 'A list with this name already exists' AS ResponseMess;
        ELSE
            SELECT @Id AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END

GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_FetchMyCallList from its live definition.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- sp_FetchMyCallList: the caller's phone screen. Only HeldBy = @UserId, ever.
-- RS1 head  ToCall, Callbacks, CalledToday, Given, OutsideHours, EmptyReason,
--           CallbackCap, Active
-- RS2 to call  (held by me, HeldAt, Id)
-- RS3 callbacks (callback by me, by CallbackAt)
-- RS4 done today: a record — AttemptId, ContactId, Name, Result, CalledAt,
--     LeadId, CanUndo. No number, nothing to call.
-- RS5 lists behind RS2 / RS3 and the lists I am on: CallListId, Name, Script
-- A contact with a saved result is in neither RS2 nor RS3 (its status moved
-- in the same transaction as the result).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_FetchMyCallList
    @CompId INT,
    @UserId INT,
    @TopUp  BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Given INT = 0, @Now DATETIME = GETDATE();
    DECLARE @Today DATETIME = CAST(CAST(@Now AS DATE) AS DATETIME);
    IF ISNULL(@TopUp, 1) = 1
    BEGIN TRY
        EXEC dbo.sp_TopUpCallList @CompId = @CompId, @UserId = @UserId, @Given = @Given OUTPUT;
    END TRY
    BEGIN CATCH
        SET @Given = 0;                                 -- the list still loads; the next refresh tops up
    END CATCH

    DECLARE @Min INT = DATEPART(HOUR, @Now) * 60 + DATEPART(MINUTE, @Now), @Start INT, @End INT, @Cap INT;
    SELECT @Start = ISNULL(s.CallStartMin, 540), @End = ISNULL(s.CallEndMin, 1260), @Cap = ISNULL(s.CallbackCap, 20)
    FROM (SELECT 1 AS x) d LEFT JOIN dbo.tblCompanySetting s ON s.CompId = @CompId;
    DECLARE @Outside BIT = CASE WHEN @Min < @Start OR @Min >= @End THEN 1 ELSE 0 END;

    DECLARE @ToCall INT, @Cb INT, @CalledToday INT;
    SELECT @ToCall = SUM(CASE WHEN Status = 'held' THEN 1 ELSE 0 END),
           @Cb     = SUM(CASE WHEN Status = 'callback' THEN 1 ELSE 0 END)
    FROM dbo.tblCallContact WHERE CompId = @CompId AND HeldBy = @UserId AND Status IN ('held','callback');
    SELECT @CalledToday = COUNT(*) FROM dbo.tblCallAttempt
    WHERE CompId = @CompId AND UserId = @UserId AND UndoneAt IS NULL AND CalledAt >= @Today;

    -- the lists I am on, not archived
    DECLARE @Mine TABLE (CallListId INT PRIMARY KEY, Usable BIT NOT NULL, Auto BIT NOT NULL);
    INSERT INTO @Mine (CallListId, Usable, Auto)
    SELECT l.Id,
           CASE WHEN l.Status = 'active' AND lc.IsPaused = 0 THEN 1 ELSE 0 END,
           CASE WHEN l.Status = 'active' AND lc.IsPaused = 0 AND l.AutoTopUp = 1 THEN 1 ELSE 0 END
    FROM dbo.tblCallListCaller lc
    JOIN dbo.tblCallList l ON l.Id = lc.CallListId AND l.CompId = lc.CompId
    WHERE lc.CompId = @CompId AND lc.UserId = @UserId AND l.Status <> 'archived';

    DECLARE @Empty VARCHAR(10) = NULL;
    IF ISNULL(@ToCall, 0) = 0
        SET @Empty = CASE
            WHEN @Outside = 1 THEN 'hours'
            WHEN EXISTS (SELECT 1 FROM @Mine) AND NOT EXISTS (SELECT 1 FROM @Mine WHERE Usable = 1) THEN 'paused'
            WHEN EXISTS (SELECT 1 FROM @Mine WHERE Auto = 1)
                 AND NOT EXISTS (SELECT 1 FROM @Mine m CROSS APPLY dbo.fn_CallEligible(@CompId, m.CallListId) e
                                 JOIN dbo.tblCallContact x ON x.Id = e.Id
                                 WHERE m.Auto = 1 AND (x.OwnerId IS NULL OR x.OwnerId = @UserId))   -- 184: others' numbers are not mine to get
                 THEN 'finished'
            ELSE 'manual' END;

    -- RS1
    SELECT ISNULL(@ToCall, 0) AS ToCall, ISNULL(@Cb, 0) AS Callbacks, ISNULL(@CalledToday, 0) AS CalledToday,
           ISNULL(@Given, 0) AS Given, @Outside AS OutsideHours, @Empty AS EmptyReason, @Cap AS CallbackCap,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM @Mine) OR ISNULL(@ToCall, 0) + ISNULL(@Cb, 0) > 0 THEN 1 ELSE 0 END AS BIT) AS Active;

    -- RS2 to call
    SELECT c.Id, c.CallListId, l.Name AS ListName, c.Name, c.Company, c.City, c.State, c.Address, c.Mobile, c.AltMobile,
           c.Extra, c.Attempts, c.LastResult, c.LastCalledAt, c.CallbackAt, mk.Mark AS PhoneMark, mk.Note AS PhoneMarkNote
    FROM dbo.tblCallContact c
    JOIN dbo.tblCallList l ON l.Id = c.CallListId
    OUTER APPLY (SELECT TOP (1) pm.Mark, pm.Note FROM dbo.fn_PhoneMark(@CompId) pm
                 WHERE pm.Mobile IN (c.Mobile, c.AltMobile)
                 ORDER BY CASE pm.Mark WHEN 'dnc' THEN 0 ELSE 1 END, pm.SetAt DESC) mk
    WHERE c.CompId = @CompId AND c.HeldBy = @UserId AND c.Status = 'held'
    ORDER BY c.HeldAt, c.Id;

    -- RS3 callbacks
    SELECT c.Id, c.CallListId, l.Name AS ListName, c.Name, c.Company, c.City, c.State, c.Address, c.Mobile, c.AltMobile,
           c.Extra, c.Attempts, c.LastResult, c.LastCalledAt, c.CallbackAt, mk.Mark AS PhoneMark, mk.Note AS PhoneMarkNote
    FROM dbo.tblCallContact c
    JOIN dbo.tblCallList l ON l.Id = c.CallListId
    OUTER APPLY (SELECT TOP (1) pm.Mark, pm.Note FROM dbo.fn_PhoneMark(@CompId) pm
                 WHERE pm.Mobile IN (c.Mobile, c.AltMobile)
                 ORDER BY CASE pm.Mark WHEN 'dnc' THEN 0 ELSE 1 END, pm.SetAt DESC) mk
    WHERE c.CompId = @CompId AND c.HeldBy = @UserId AND c.Status = 'callback'
    ORDER BY c.CallbackAt, c.Id;

    -- RS4 done today (a record: name, result, time)
    SELECT a.Id AS AttemptId, a.ContactId, c.Name, a.Result, a.CalledAt, a.LeadId,
           CAST(CASE WHEN a.Result NOT IN ('interested','dnc')
                      AND a.CalledAt >= DATEADD(MINUTE, -2, @Now)
                      AND NOT EXISTS (SELECT 1 FROM dbo.tblCallAttempt n
                                      WHERE n.ContactId = a.ContactId AND n.Id > a.Id AND n.UndoneAt IS NULL)
                      AND c.Status <> 'lead'
                      AND NOT (c.Status IN ('held','callback') AND c.HeldBy <> @UserId)
                     THEN 1 ELSE 0 END AS BIT) AS CanUndo
    FROM dbo.tblCallAttempt a
    JOIN dbo.tblCallContact c ON c.Id = a.ContactId
    WHERE a.CompId = @CompId AND a.UserId = @UserId AND a.UndoneAt IS NULL AND a.CalledAt >= @Today
    ORDER BY a.CalledAt DESC, a.Id DESC;

    -- RS5 lists
    SELECT l.Id AS CallListId, l.Name, l.Script
    FROM dbo.tblCallList l
    WHERE l.CompId = @CompId
      AND (   l.Id IN (SELECT CallListId FROM @Mine)
           OR l.Id IN (SELECT CallListId FROM dbo.tblCallContact
                       WHERE CompId = @CompId AND HeldBy = @UserId AND Status IN ('held','callback')))
    ORDER BY l.Name;
END

GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_FetchCallLists from its live definition.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_FetchCallLists: RS1 the lists in view with their counts; RS2 pagination;
-- RS3 (only with @Id) the list's callers (184: + Waiting = their retries in the
-- pool, owned by them, not held; = sp_FetchCallContacts Status 'pool' + @OwnerId). Cost is NULL unless the caller is an
-- admin (Node strips it too). @Status NULL = every status.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_FetchCallLists
    @CompId     INT,
    @UserId     INT,
    @Id         INT           = NULL,
    @Status     VARCHAR(10)   = NULL,
    @SearchTerm NVARCHAR(200) = NULL,
    @PageNumber INT           = 1,
    @PageSize   INT           = 25
AS
BEGIN
    SET NOCOUNT ON;
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 25) < 1 THEN 25 ELSE @PageSize END;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), N'');
    SET @Status     = NULLIF(@Status, '');
    DECLARE @Today DATETIME = CAST(CAST(GETDATE() AS DATE) AS DATETIME);

    CREATE TABLE #VC (CallListId INT PRIMARY KEY);
    INSERT INTO #VC (CallListId) SELECT CallListId FROM dbo.fn_VisibleCallLists(@CompId, @UserId);
    DECLARE @IsAdmin BIT = CASE WHEN EXISTS (
        SELECT 1 FROM dbo.tblUserGroupMap m
        JOIN dbo.tblUserGroups g ON g.Id = m.GroupId AND g.IsActive = 1 AND g.IsAdmin = 1 AND g.CompId = @CompId
        WHERE m.UserId = @UserId) THEN 1 ELSE 0 END;

    DECLARE @F TABLE (Id INT PRIMARY KEY, CreatedAt DATETIME);
    INSERT INTO @F (Id, CreatedAt)
    SELECT cl.Id, cl.CreatedAt
    FROM dbo.tblCallList cl
    JOIN #VC v ON v.CallListId = cl.Id
    WHERE cl.CompId = @CompId
      AND (@Id IS NULL OR cl.Id = @Id)
      AND (@Status IS NULL OR cl.Status = @Status)
      AND (@SearchTerm IS NULL OR cl.Name LIKE '%' + @SearchTerm + '%' OR cl.Vendor LIKE '%' + @SearchTerm + '%');
    DECLARE @Total INT = (SELECT COUNT(*) FROM @F);

    -- RS1
    SELECT cl.Id, cl.CompId, cl.BranchId, b.BranchName, cl.Name, cl.Vendor, cl.PurchasedOn,
           CASE WHEN @IsAdmin = 1 THEN cl.Cost END AS Cost,   -- admins only (spec 3a, A5), in SQL as well as Node
           cl.ProductId, p.Name AS ProductName, cl.Script, cl.AutoTopUp, cl.HoldSize, cl.MaxAttempts,
           cl.RetryGapHours, cl.Status, cl.SheetRows, cl.SkippedDup, cl.SkippedBad, cl.SkippedDnc,
           cl.CreatedBy, CAST(COALESCE(NULLIF(cu.FullName, ''), cu.Username) AS NVARCHAR(200)) AS CreatedByName,
           cl.CreatedAt, cl.UpdatedAt,
           ISNULL(k.Contacts, 0) AS Contacts, ISNULL(k.InPool, 0) AS InPool, ISNULL(k.Held, 0) AS Held,
           ISNULL(k.Callbacks, 0) AS Callbacks, ISNULL(k.Closed, 0) AS Closed, ISNULL(k.Leads, 0) AS Leads,
           ISNULL(e.Eligible, 0) AS Eligible, ISNULL(t.CalledToday, 0) AS CalledToday,
           200 AS ResponseCode, 'Calling lists retrieved successfully' AS ResponseMess
    FROM @F f
    JOIN dbo.tblCallList cl    ON cl.Id = f.Id
    LEFT JOIN dbo.tblBranch b  ON b.Id = cl.BranchId
    LEFT JOIN dbo.tblProduct p ON p.Id = cl.ProductId
    LEFT JOIN dbo.tblUser cu   ON cu.Id = cl.CreatedBy
    OUTER APPLY (SELECT COUNT(*) AS Contacts,
                        SUM(CASE WHEN c.Status = 'pool'     THEN 1 ELSE 0 END) AS InPool,
                        SUM(CASE WHEN c.Status = 'held'     THEN 1 ELSE 0 END) AS Held,
                        SUM(CASE WHEN c.Status = 'callback' THEN 1 ELSE 0 END) AS Callbacks,
                        SUM(CASE WHEN c.Status = 'closed'   THEN 1 ELSE 0 END) AS Closed,
                        SUM(CASE WHEN c.Status = 'lead'     THEN 1 ELSE 0 END) AS Leads
                 FROM dbo.tblCallContact c WHERE c.CompId = @CompId AND c.CallListId = cl.Id) k
    OUTER APPLY (SELECT COUNT(*) AS Eligible FROM dbo.fn_CallEligible(@CompId, cl.Id)) e
    OUTER APPLY (SELECT COUNT(*) AS CalledToday FROM dbo.tblCallAttempt a
                 WHERE a.CompId = @CompId AND a.CallListId = cl.Id AND a.UndoneAt IS NULL AND a.CalledAt >= @Today) t
    ORDER BY f.CreatedAt DESC, f.Id DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    -- RS2
    SELECT @Total AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages,
           @PageNumber AS CurrentPage, @PageSize AS PageSize;

    -- RS3 callers of one list
    IF @Id IS NOT NULL
        SELECT lc.UserId, CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS FullName, u.Avatar,
               lc.HoldSize, lc.IsPaused, u.IsActive,
               ISNULL(h.Holding, 0) AS Holding, ISNULL(h.Callbacks, 0) AS Callbacks,
               ISNULL(a.CalledToday, 0) AS CalledToday, ISNULL(a.Leads, 0) AS Leads,
               ISNULL(w.Waiting, 0) AS Waiting                                                    -- 184
        FROM dbo.tblCallListCaller lc
        JOIN @F f ON f.Id = lc.CallListId
        JOIN dbo.tblUser u ON u.Id = lc.UserId
        OUTER APPLY (SELECT SUM(CASE WHEN c.Status = 'held' THEN 1 ELSE 0 END) AS Holding,
                            SUM(CASE WHEN c.Status = 'callback' THEN 1 ELSE 0 END) AS Callbacks
                     FROM dbo.tblCallContact c
                     WHERE c.CompId = @CompId AND c.CallListId = lc.CallListId AND c.HeldBy = lc.UserId) h
        OUTER APPLY (SELECT SUM(CASE WHEN x.CalledAt >= @Today THEN 1 ELSE 0 END) AS CalledToday,
                            SUM(CASE WHEN x.Result = 'interested' AND x.LeadId IS NOT NULL THEN 1 ELSE 0 END) AS Leads
                     FROM dbo.tblCallAttempt x
                     WHERE x.CompId = @CompId AND x.CallListId = lc.CallListId AND x.UserId = lc.UserId AND x.UndoneAt IS NULL) a
        OUTER APPLY (SELECT COUNT(*) AS Waiting FROM dbo.tblCallContact c                          -- 184
                     WHERE c.CompId = @CompId AND c.OwnerId = lc.UserId AND c.CallListId = lc.CallListId AND c.Status = 'pool') w
        WHERE lc.CompId = @CompId AND lc.CallListId = @Id
        ORDER BY FullName;
END

GO

-- ---------------------------------------------------------------------------
-- 184: dbo.sp_FetchCallContacts from its live definition.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- sp_FetchCallContacts: the pool view of one list (managers only; there is no
-- caller path into it). @Stale = held over 2 days; @Missed = missed callbacks.
-- 184: @OwnerId = the numbers a caller owns (with Status 'pool': their waiting
-- retries, the Callers tab's Waiting); + OwnerId / OwnerName on every row.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_FetchCallContacts
    @CompId     INT,
    @UserId     INT,
    @CallListId INT,
    @Status     VARCHAR(10)   = NULL,
    @HeldBy     INT           = NULL,
    @LastResult VARCHAR(16)   = NULL,
    @City       NVARCHAR(100) = NULL,
    @Stale      BIT           = 0,
    @Missed     BIT           = 0,
    @SearchTerm NVARCHAR(200) = NULL,
    @OwnerId    INT           = NULL,
    @PageNumber INT           = 1,
    @PageSize   INT           = 25
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @CallListId)
    BEGIN SELECT @CallListId AS Id, 404 AS ResponseCode, 'Calling list not found' AS ResponseMess; RETURN; END

    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 25) < 1 THEN 25 ELSE @PageSize END;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), N'');
    SET @City       = NULLIF(LTRIM(RTRIM(@City)), N'');
    SET @Status     = NULLIF(@Status, '');
    SET @LastResult = NULLIF(@LastResult, '');
    DECLARE @StaleBefore DATETIME = DATEADD(DAY, -2, GETDATE());

    CREATE TABLE #VL (LeadId INT PRIMARY KEY);
    INSERT INTO #VL (LeadId) SELECT LeadId FROM dbo.fn_VisibleLeads(@CompId, @UserId);

    DECLARE @F TABLE (Id INT PRIMARY KEY);
    INSERT INTO @F (Id)
    SELECT c.Id
    FROM dbo.tblCallContact c
    WHERE c.CompId = @CompId AND c.CallListId = @CallListId
      AND (@Status IS NULL OR c.Status = @Status)
      AND (@HeldBy IS NULL OR c.HeldBy = @HeldBy)
      AND (@OwnerId IS NULL OR c.OwnerId = @OwnerId)                 -- 184
      AND (@LastResult IS NULL OR c.LastResult = @LastResult)
      AND (@City IS NULL OR c.City = @City)
      AND (ISNULL(@Stale, 0) = 0 OR (c.Status = 'held' AND c.HeldAt < @StaleBefore))
      AND (ISNULL(@Missed, 0) = 0 OR (c.Status = 'pool' AND c.Priority = 9))
      AND (@SearchTerm IS NULL OR c.Name LIKE '%' + @SearchTerm + '%' OR c.Company LIKE '%' + @SearchTerm + '%'
                               OR c.Mobile LIKE '%' + @SearchTerm + '%' OR c.City LIKE '%' + @SearchTerm + '%');
    DECLARE @Total INT = (SELECT COUNT(*) FROM @F);

    SELECT c.Id, c.CallListId, c.Name, c.Company, c.City, c.State, c.Pincode, c.Email, c.Address,
           c.Mobile, c.AltMobile, c.Extra, c.Status, c.CloseReason,
           c.HeldBy, CAST(COALESCE(NULLIF(hu.FullName, ''), hu.Username) AS NVARCHAR(200)) AS HeldByName,
           c.HeldAt, c.HeldVia, c.CallbackAt, c.Attempts, c.LastResult, c.LastCalledAt, c.LastCalledBy,
           CAST(COALESCE(NULLIF(lu.FullName, ''), lu.Username) AS NVARCHAR(200)) AS LastCalledByName,
           c.NextEligibleAt, c.Priority,
           c.OwnerId, CAST(COALESCE(NULLIF(ou.FullName, ''), ou.Username) AS NVARCHAR(200)) AS OwnerName,   -- 184
           CASE WHEN c.LeadId IN (SELECT LeadId FROM #VL) THEN c.LeadId END AS LeadId,
           c.RecycledAt, c.CreatedAt,
           mk.Mark AS PhoneMark, mk.Note AS PhoneMarkNote,
           200 AS ResponseCode, 'Contacts retrieved successfully' AS ResponseMess
    FROM @F f
    JOIN dbo.tblCallContact c ON c.Id = f.Id
    LEFT JOIN dbo.tblUser hu ON hu.Id = c.HeldBy
    LEFT JOIN dbo.tblUser lu ON lu.Id = c.LastCalledBy
    LEFT JOIN dbo.tblUser ou ON ou.Id = c.OwnerId                    -- 184
    OUTER APPLY (SELECT TOP (1) pm.Mark, pm.Note FROM dbo.fn_PhoneMark(@CompId) pm
                 WHERE pm.Mobile IN (c.Mobile, c.AltMobile)
                 ORDER BY CASE pm.Mark WHEN 'dnc' THEN 0 ELSE 1 END, pm.SetAt DESC) mk
    ORDER BY c.Id
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    SELECT @Total AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages,
           @PageNumber AS CurrentPage, @PageSize AS PageSize;
END

GO
