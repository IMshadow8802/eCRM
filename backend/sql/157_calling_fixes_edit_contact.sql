-- 157_calling_fixes_edit_contact.sql — calling fixes + edit contact + 1000 rows a page. ALL client DBs.
--
--   1. sp_AssignCallContacts, sp_SetCallContactState: a hand-out added the caller to the list
--      as PAUSED (IsPaused = 1), so automatic top-up skipped them and, once their batch was
--      done, the phone said "Calling is paused - your manager has paused this list". New caller
--      rows are now not paused. Only that one value changes in each (texts taken from the live
--      DBs, identical on all five on 2026-11-27). Existing caller rows are not touched.
--   2. sp_FetchVisitingCards: a page holds up to 1000 rows (was 200), to match the web's new
--      500 / 1000 rows-a-page options and the backend's MAX_PAGE_SIZE.
--   3. NEW sp_UpdateCallContact: an admin/manager with calling edit fixes a contact's name,
--      numbers and details after upload (POST /api/calling/editContact). Not for a contact that
--      is already a lead; a changed number is refused if it is do-not-call, on a calling list,
--      a lead or a customer (the upload's own checks).
--
-- Apply to TestCRM first, then eCRM+, SolarCRM, OSG, MLSSCRM:
--   sqlcmd ... -d <DB> -C -b -I -i sql/157_calling_fixes_edit_contact.sql
-- Re-runnable.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID('dbo.tblCallContact') IS NULL OR OBJECT_ID('dbo.sp_AssignCallContacts') IS NULL
BEGIN
    RAISERROR(N'157: calling lists (149) are not on this database - nothing changed.', 16, 1);
    SET NOEXEC ON;
END
GO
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
                UPDATE pick SET Status = 'held', HeldBy = @To, HeldAt = @Now, HeldVia = 'manual', Priority = 0;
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

-- 5. Fetch ----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_FetchVisitingCards
    @CompId INT,
    @Id UNIQUEIDENTIFIER = NULL,
    @Search NVARCHAR(100) = NULL,
    @PageNumber INT = 1,
    @PageSize INT = 50,
    @UserId INT,
    @AccessibleBranchIdsJson NVARCHAR(MAX) = NULL,
    @OwnerIdsJson NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 50) < 1 THEN 50 WHEN @PageSize > 1000 THEN 1000 ELSE @PageSize END;
    SET @Search = LTRIM(RTRIM(ISNULL(@Search, N'')));
    DECLARE @Like NVARCHAR(400) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    DECLARE @BranchIds TABLE (BranchId INT PRIMARY KEY);
    DECLARE @OwnerIds  TABLE (OwnerId  INT PRIMARY KEY);
    DECLARE @UseBranchScope BIT = 0, @UseOwnerScope BIT = 0;
    IF (@AccessibleBranchIdsJson IS NOT NULL AND @AccessibleBranchIdsJson <> '')
    BEGIN
        INSERT INTO @BranchIds (BranchId) SELECT DISTINCT CAST(value AS INT) FROM OPENJSON(@AccessibleBranchIdsJson);
        SET @UseBranchScope = 1;
    END
    IF (@OwnerIdsJson IS NOT NULL AND @OwnerIdsJson <> '')
    BEGIN
        INSERT INTO @OwnerIds (OwnerId) SELECT DISTINCT CAST(value AS INT) FROM OPENJSON(@OwnerIdsJson);
        SET @UseOwnerScope = 1;
    END

    SELECT COUNT(*) AS TotalCount
    FROM dbo.tblVisitingCard c
    WHERE c.CompId = @CompId AND c.IsDeleted = 0 AND (@Id IS NULL OR c.Id = @Id)
      AND (@Search = N'' OR c.BusinessName LIKE @Like OR c.ContactPerson LIKE @Like OR c.Gstin LIKE @Like
           OR c.Mobiles LIKE @Like OR c.Landlines LIKE @Like OR c.Emails LIKE @Like)
      AND (c.OwnerId = @UserId
           OR ((@UseBranchScope = 0 OR c.BranchId IN (SELECT BranchId FROM @BranchIds))
               AND (@UseOwnerScope = 0 OR c.OwnerId IN (SELECT OwnerId FROM @OwnerIds))));

    SELECT c.Id, c.BusinessName, c.ContactPerson, c.Designation, c.Website, c.Gstin, c.Description, c.Other, c.Notes,
           c.Mobiles, c.Landlines, c.Emails, c.Addresses, c.FrontPath, c.BackPath,
           c.AppCreatedAt, c.AppUpdatedAt, c.ReceivedAt, c.OwnerId, u.FullName AS OwnerName
    FROM dbo.tblVisitingCard c
    LEFT JOIN dbo.tblUser u ON u.Id = c.OwnerId
    WHERE c.CompId = @CompId AND c.IsDeleted = 0 AND (@Id IS NULL OR c.Id = @Id)
      AND (@Search = N'' OR c.BusinessName LIKE @Like OR c.ContactPerson LIKE @Like OR c.Gstin LIKE @Like
           OR c.Mobiles LIKE @Like OR c.Landlines LIKE @Like OR c.Emails LIKE @Like)
      AND (c.OwnerId = @UserId
           OR ((@UseBranchScope = 0 OR c.BranchId IN (SELECT BranchId FROM @BranchIds))
               AND (@UseOwnerScope = 0 OR c.OwnerId IN (SELECT OwnerId FROM @OwnerIds))))
    ORDER BY c.ReceivedAt DESC, c.Id
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdateCallContact
    @CompId    INT,
    @UserId    INT,
    @ContactId INT,
    @Name      NVARCHAR(200) = NULL,
    @Mobile    VARCHAR(10),
    @AltMobile VARCHAR(10)   = NULL,
    @Company   NVARCHAR(200) = NULL,
    @City      NVARCHAR(100) = NULL,
    @State     NVARCHAR(100) = NULL,
    @Pincode   VARCHAR(10)   = NULL,
    @Email     NVARCHAR(150) = NULL,
    @Address   NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    -- Fixes a contact's details after upload (157). Numbers arrive cleaned by Node
    -- (ten digits, 6-9); here: the contact is in a list the caller manages, is not a
    -- lead yet, and a CHANGED number clashes with nothing (same checks as the upload).
    DECLARE @OldMobile VARCHAR(10), @OldAlt VARCHAR(10), @Status VARCHAR(10);
    SELECT @OldMobile = c.Mobile, @OldAlt = c.AltMobile, @Status = c.Status
    FROM dbo.tblCallContact c
    JOIN dbo.fn_VisibleCallLists(@CompId, @UserId) v ON v.CallListId = c.CallListId
    WHERE c.Id = @ContactId AND c.CompId = @CompId;
    IF @Status IS NULL
    BEGIN SELECT @ContactId AS Id, 404 AS ResponseCode, 'Contact not found' AS ResponseMess; RETURN; END
    IF @Status = 'lead'
    BEGIN SELECT @ContactId AS Id, 409 AS ResponseCode, 'This contact is already a lead; edit it in Leads' AS ResponseMess; RETURN; END
    IF @Mobile IS NULL OR @Mobile NOT LIKE '[6-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
    BEGIN SELECT @ContactId AS Id, 400 AS ResponseCode, 'Mobile number must be 10 digits starting 6 to 9' AS ResponseMess; RETURN; END
    IF @AltMobile = @Mobile SET @AltMobile = NULL;

    DECLARE @New TABLE (Mobile VARCHAR(10) PRIMARY KEY);
    INSERT INTO @New (Mobile) SELECT m FROM (VALUES (@Mobile), (@AltMobile)) x(m)
    WHERE m IS NOT NULL AND m NOT IN (ISNULL(@OldMobile, ''), ISNULL(@OldAlt, ''));

    IF EXISTS (SELECT 1 FROM @New n JOIN dbo.tblPhoneMark pm ON pm.Mobile = n.Mobile
               WHERE pm.CompId = @CompId AND pm.ClearedAt IS NULL AND pm.Mark = 'dnc')
    BEGIN SELECT @ContactId AS Id, 409 AS ResponseCode, 'That number is on the do-not-call list' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM @New n JOIN dbo.tblCallContact c ON c.CompId = @CompId AND c.Id <> @ContactId
                                                       AND n.Mobile IN (c.Mobile, c.AltMobile))
    BEGIN SELECT @ContactId AS Id, 409 AS ResponseCode, 'That number is already on a calling list' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM @New n JOIN dbo.tblLeads l ON l.CompId = @CompId AND n.Mobile IN (l.MobileNo, l.AltMobile))
    BEGIN SELECT @ContactId AS Id, 409 AS ResponseCode, 'That number is already a lead' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM @New n JOIN dbo.tblCustomer c ON c.CompId = @CompId AND c.IsActive = 1 AND n.Mobile IN (c.Mobile, c.AltMobile))
    BEGIN SELECT @ContactId AS Id, 409 AS ResponseCode, 'That number is already a customer' AS ResponseMess; RETURN; END

    BEGIN TRY
        UPDATE dbo.tblCallContact
        SET Name = NULLIF(LTRIM(RTRIM(@Name)), N''), Mobile = @Mobile, AltMobile = @AltMobile,
            Company = NULLIF(LTRIM(RTRIM(@Company)), N''), City = NULLIF(LTRIM(RTRIM(@City)), N''),
            State = NULLIF(LTRIM(RTRIM(@State)), N''), Pincode = NULLIF(LTRIM(RTRIM(@Pincode)), ''),
            Email = NULLIF(LTRIM(RTRIM(@Email)), N''), Address = NULLIF(LTRIM(RTRIM(@Address)), N'')
        WHERE Id = @ContactId AND CompId = @CompId AND Status <> 'lead';
        SELECT @ContactId AS Id, 200 AS ResponseCode, 'Contact updated' AS ResponseMess,
               @OldMobile AS OldMobile, @OldAlt AS OldAltMobile;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER() IN (2601, 2627)   -- the unique number index: another save took it meanwhile
            SELECT @ContactId AS Id, 409 AS ResponseCode, 'That number is already on a calling list' AS ResponseMess;
        ELSE
            SELECT @ContactId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

SET NOEXEC OFF;
GO

-- VERIFY AFTER APPLY (expect 1 | 1 | 1 | 1):
-- SELECT
--   CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_AssignCallContacts'))  LIKE '%t.UserId, @CompId, 0, @UserId%' THEN 1 ELSE 0 END,
--   CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_SetCallContactState')) LIKE '%@ToUserId, @CompId, 0, @UserId%' THEN 1 ELSE 0 END,
--   CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_FetchVisitingCards'))  LIKE '%@PageSize > 1000 THEN 1000%' THEN 1 ELSE 0 END,
--   CASE WHEN OBJECT_ID('dbo.sp_UpdateCallContact') IS NOT NULL THEN 1 ELSE 0 END;
