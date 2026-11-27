-- 158_calling_address_on_phone.sql — callers see the contact's address on the phone. ALL client DBs.
--
-- sp_FetchMyCallList (the phone's Calling screen) never sent tblCallContact.Address, so an
-- address mapped on upload (e.g. all 718 RATANLAL NAGAR contacts on SolarCRM) never reached
-- the caller. Adds c.Address to its "to call" and "callbacks" result sets; nothing else changes
-- (text taken from the live DBs, identical on all five on 2026-11-27). Older apps ignore the
-- extra column; the next APK shows it.
--
-- Apply to TestCRM first, then eCRM+, SolarCRM, OSG, MLSSCRM:
--   sqlcmd ... -d <DB> -C -b -I -i sql/158_calling_address_on_phone.sql
-- Re-runnable.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID('dbo.sp_FetchMyCallList') IS NULL
BEGIN
    RAISERROR(N'158: calling lists (149) are not on this database - nothing changed.', 16, 1);
    SET NOEXEC ON;
END
GO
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
                 AND NOT EXISTS (SELECT 1 FROM @Mine m CROSS APPLY dbo.fn_CallEligible(@CompId, m.CallListId) e WHERE m.Auto = 1)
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

SET NOEXEC OFF;
GO

-- VERIFY AFTER APPLY (expect 1):
-- SELECT CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_FetchMyCallList')) LIKE '%c.State, c.Address, c.Mobile%' THEN 1 ELSE 0 END;
