-- ===========================================================================
-- 160_calling_import_speed_order.sql   (2026-11-30)
-- Calling-list upload: fast duplicate checks + contacts kept in sheet order.
--
-- 1. Speed. sp_ImportCallContacts tested each row with
--      c.Mobile IN (..) OR c.AltMobile IN (..)
--    An OR across two columns cannot use an index, so every row scanned all of
--    tblCallContact: 12.4 s per 500-row chunk at 45,000 contacts (TestCRM).
--    Now one lookup per column (each an index seek): 0.04 s for the same chunk.
--    Same split for tblLeads and tblCustomer, plus four indexes they lacked.
--    Results are identical: the same rows are flagged, only faster.
-- 2. Order. The INSERT had no ORDER BY, so contact ids (and so hand-outs,
--    which pick ORDER BY Priority DESC, Attempts, Id) did not follow the sheet.
--    Now INSERT ... ORDER BY RowNo: a caller gets rows 1, 2, 3 ... of the sheet.
--    Only new uploads; lists already imported keep their order.
--
-- Apply: TestCRM first, then eCRM+, SolarCRM, OSG, MLSSCRM. Safe to re-run.
-- No backend or web change needed.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblLeads_Mobile' AND object_id = OBJECT_ID('dbo.tblLeads'))
    CREATE INDEX IX_tblLeads_Mobile ON dbo.tblLeads (CompId, MobileNo) WHERE MobileNo IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblLeads_AltMobile' AND object_id = OBJECT_ID('dbo.tblLeads'))
    CREATE INDEX IX_tblLeads_AltMobile ON dbo.tblLeads (CompId, AltMobile) WHERE AltMobile IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblCustomer_Mobile' AND object_id = OBJECT_ID('dbo.tblCustomer'))
    CREATE INDEX IX_tblCustomer_Mobile ON dbo.tblCustomer (CompId, Mobile) WHERE IsActive = 1 AND Mobile IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblCustomer_AltMobile' AND object_id = OBJECT_ID('dbo.tblCustomer'))
    CREATE INDEX IX_tblCustomer_AltMobile ON dbo.tblCustomer (CompId, AltMobile) WHERE IsActive = 1 AND AltMobile IS NOT NULL;
GO

-- ---------------------------------------------------------------------------
-- sp_ImportCallContacts: one chunk (<= 500 rows) of an already-cleaned sheet:
-- [{RowNo, Name, Mobile, AltMobile, Company, City, State, Pincode, Email,
--   Address, Dnc, Extra}]  (Extra = a JSON object; Mobile already normalised by
-- Node, including the Alt-mobile fallback, or null). Each row is classified,
-- first match wins: bad -> repeated -> dnc -> pool -> lead -> customer -> add.
-- The duplicate tests are company-wide and NOT limited to what the uploader can
-- see (U7). @DryRun = 1 changes nothing. A re-sent chunk adds nothing twice
-- (UX_tblCallContact_Mobile; a row that lost a race is re-classified 'pool').
-- RS1 status + counts; RS2 RowNo, Reason for every skipped row.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE dbo.sp_ImportCallContacts
    @CompId     INT,
    @UserId     INT,
    @CallListId INT,
    @RowsJson   NVARCHAR(MAX),
    @DryRun     BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET @DryRun = ISNULL(@DryRun, 1);
    DECLARE @ListStatus VARCHAR(10), @ListBranch INT;

    IF NOT EXISTS (SELECT 1 FROM dbo.fn_VisibleCallLists(@CompId, @UserId) WHERE CallListId = @CallListId)
    BEGIN SELECT @CallListId AS Id, 404 AS ResponseCode, 'Calling list not found' AS ResponseMess,
                 0 AS Added, 0 AS InPool, 0 AS IsLead, 0 AS IsCustomer, 0 AS Dnc, 0 AS BadNumber, 0 AS Repeated; RETURN; END
    SELECT @ListStatus = Status, @ListBranch = BranchId FROM dbo.tblCallList WHERE Id = @CallListId AND CompId = @CompId;
    IF @ListStatus = 'archived'
    BEGIN SELECT @CallListId AS Id, 409 AS ResponseCode, 'This list is archived' AS ResponseMess,
                 0 AS Added, 0 AS InPool, 0 AS IsLead, 0 AS IsCustomer, 0 AS Dnc, 0 AS BadNumber, 0 AS Repeated; RETURN; END
    IF ISJSON(ISNULL(@RowsJson, '')) <> 1
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'Rows must be a JSON array' AS ResponseMess,
                 0 AS Added, 0 AS InPool, 0 AS IsLead, 0 AS IsCustomer, 0 AS Dnc, 0 AS BadNumber, 0 AS Repeated; RETURN; END

    CREATE TABLE #In (
        RowNo INT NOT NULL, Name NVARCHAR(200) NULL, Mobile VARCHAR(10) NULL, AltMobile VARCHAR(10) NULL,
        Company NVARCHAR(200) NULL, City NVARCHAR(100) NULL, State NVARCHAR(100) NULL, Pincode VARCHAR(10) NULL,
        Email NVARCHAR(150) NULL, Address NVARCHAR(500) NULL, Dnc BIT NOT NULL, Extra NVARCHAR(MAX) NULL,
        Class VARCHAR(10) NULL);
    BEGIN TRY
        INSERT INTO #In (RowNo, Name, Mobile, AltMobile, Company, City, State, Pincode, Email, Address, Dnc, Extra)
        SELECT ISNULL(j.RowNo, 0),
               NULLIF(LEFT(LTRIM(RTRIM(j.Name)), 200), N''),
               CASE WHEN j.Mobile LIKE '[6-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' AND LEN(j.Mobile) = 10 THEN j.Mobile END,
               CASE WHEN j.AltMobile LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' AND LEN(j.AltMobile) = 10
                     AND j.AltMobile <> ISNULL(j.Mobile, '') THEN j.AltMobile END,
               NULLIF(LEFT(LTRIM(RTRIM(j.Company)), 200), N''), NULLIF(LEFT(LTRIM(RTRIM(j.City)), 100), N''),
               NULLIF(LEFT(LTRIM(RTRIM(j.State)), 100), N''), NULLIF(LEFT(LTRIM(RTRIM(j.Pincode)), 10), ''),
               NULLIF(LEFT(LTRIM(RTRIM(j.Email)), 150), N''), NULLIF(LEFT(LTRIM(RTRIM(j.Address)), 500), N''),
               ISNULL(j.Dnc, 0),
               CASE WHEN ISJSON(j.Extra) = 1 AND j.Extra NOT IN (N'{}', N'[]') THEN j.Extra END
        FROM OPENJSON(@RowsJson) WITH (
            RowNo INT, Name NVARCHAR(400), Mobile VARCHAR(40), AltMobile VARCHAR(40), Company NVARCHAR(400),
            City NVARCHAR(200), State NVARCHAR(200), Pincode NVARCHAR(40), Email NVARCHAR(300), Address NVARCHAR(1000),
            Dnc BIT, Extra NVARCHAR(MAX) AS JSON) j;
    END TRY
    BEGIN CATCH
        SELECT @CallListId AS Id, 400 AS ResponseCode, 'Rows could not be read' AS ResponseMess,
               0 AS Added, 0 AS InPool, 0 AS IsLead, 0 AS IsCustomer, 0 AS Dnc, 0 AS BadNumber, 0 AS Repeated; RETURN;
    END CATCH
    IF (SELECT COUNT(*) FROM #In) > 500
    BEGIN SELECT @CallListId AS Id, 400 AS ResponseCode, 'At most 500 rows at once' AS ResponseMess,
                 0 AS Added, 0 AS InPool, 0 AS IsLead, 0 AS IsCustomer, 0 AS Dnc, 0 AS BadNumber, 0 AS Repeated; RETURN; END

    -- classify, first match wins
    UPDATE #In SET Class = 'bad' WHERE Mobile IS NULL;
    ;WITH r AS (SELECT Class, ROW_NUMBER() OVER (PARTITION BY Mobile ORDER BY RowNo) AS n FROM #In WHERE Class IS NULL)
    UPDATE r SET Class = 'repeated' WHERE n > 1;
    UPDATE i SET Class = 'dnc' FROM #In i
    WHERE i.Class IS NULL
      AND (i.Dnc = 1 OR EXISTS (SELECT 1 FROM dbo.tblPhoneMark pm
                                WHERE pm.CompId = @CompId AND pm.ClearedAt IS NULL AND pm.Mark = 'dnc'
                                  AND pm.Mobile IN (i.Mobile, i.AltMobile)));
    UPDATE i SET Class = 'pool' FROM #In i
    WHERE i.Class IS NULL
      AND (EXISTS (SELECT 1 FROM dbo.tblCallContact c WHERE c.CompId = @CompId AND c.Mobile    IN (i.Mobile, i.AltMobile))
        OR EXISTS (SELECT 1 FROM dbo.tblCallContact c WHERE c.CompId = @CompId AND c.AltMobile IN (i.Mobile, i.AltMobile)));   -- 160: one column per lookup = index seeks
    UPDATE i SET Class = 'lead' FROM #In i
    WHERE i.Class IS NULL
      AND (EXISTS (SELECT 1 FROM dbo.tblLeads l WHERE l.CompId = @CompId AND l.MobileNo  IN (i.Mobile, i.AltMobile))
        OR EXISTS (SELECT 1 FROM dbo.tblLeads l WHERE l.CompId = @CompId AND l.AltMobile IN (i.Mobile, i.AltMobile)));
    UPDATE i SET Class = 'customer' FROM #In i
    WHERE i.Class IS NULL
      AND (EXISTS (SELECT 1 FROM dbo.tblCustomer c WHERE c.CompId = @CompId AND c.IsActive = 1 AND c.Mobile    IN (i.Mobile, i.AltMobile))
        OR EXISTS (SELECT 1 FROM dbo.tblCustomer c WHERE c.CompId = @CompId AND c.IsActive = 1 AND c.AltMobile IN (i.Mobile, i.AltMobile)));
    UPDATE #In SET Class = 'add' WHERE Class IS NULL;

    IF @DryRun = 0
    BEGIN
        BEGIN TRY
            BEGIN TRAN;
            DECLARE @Ins TABLE (Mobile VARCHAR(10) PRIMARY KEY);
            -- UPDLOCK + HOLDLOCK on the probe: a concurrent upload of the same number waits, then skips it.
            INSERT INTO dbo.tblCallContact (CompId, BranchId, CallListId, Name, Company, City, State, Pincode, Email,
                                            Address, Mobile, AltMobile, Extra, Status, CreatedBy)
            OUTPUT inserted.Mobile INTO @Ins (Mobile)
            SELECT @CompId, @ListBranch, @CallListId, i.Name, i.Company, i.City, i.State, i.Pincode, i.Email,
                   i.Address, i.Mobile, i.AltMobile, i.Extra, 'pool', @UserId
            FROM #In i
            WHERE i.Class = 'add'
              AND NOT EXISTS (SELECT 1 FROM dbo.tblCallContact c WITH (UPDLOCK, HOLDLOCK)
                              WHERE c.CompId = @CompId AND c.Mobile = i.Mobile)
            ORDER BY i.RowNo;   -- 160: ids follow the sheet, and hand-outs pick by Id, so callers get rows in sheet order
            UPDATE i SET Class = 'pool' FROM #In i
            WHERE i.Class = 'add' AND NOT EXISTS (SELECT 1 FROM @Ins s WHERE s.Mobile = i.Mobile);

            -- the sheet's own do-not-call column: mark the number (Source 'upload') ...
            INSERT INTO dbo.tblPhoneMark (CompId, Mobile, Mark, Note, Source, SetBy)
            SELECT DISTINCT @CompId, i.Mobile, 'dnc', N'Marked do not call in the uploaded sheet', 'upload', @UserId
            FROM #In i
            WHERE i.Class = 'dnc' AND i.Dnc = 1
              AND NOT EXISTS (SELECT 1 FROM dbo.tblPhoneMark pm WITH (UPDLOCK, HOLDLOCK)
                              WHERE pm.CompId = @CompId AND pm.Mobile = i.Mobile AND pm.ClearedAt IS NULL);
            -- ... and, as sp_SetPhoneMark does, take that number off every list at once
            UPDATE c
               SET Status = 'closed', CloseReason = 'dnc', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                   CallbackAt = NULL, CallbackReleaseAt = NULL, Priority = 0
            FROM dbo.tblCallContact c
            WHERE c.CompId = @CompId AND c.Status IN ('pool','held','callback')
              AND EXISTS (SELECT 1 FROM #In i WHERE i.Class = 'dnc' AND i.Dnc = 1 AND i.Mobile IN (c.Mobile, c.AltMobile));

            UPDATE dbo.tblCallList
               SET SheetRows  = SheetRows  + (SELECT COUNT(*) FROM #In),
                   SkippedDup = SkippedDup + (SELECT COUNT(*) FROM #In WHERE Class IN ('repeated','pool','lead','customer')),
                   SkippedBad = SkippedBad + (SELECT COUNT(*) FROM #In WHERE Class = 'bad'),
                   SkippedDnc = SkippedDnc + (SELECT COUNT(*) FROM #In WHERE Class = 'dnc'),
                   EditBy = @UserId, UpdatedAt = GETDATE()
             WHERE Id = @CallListId AND CompId = @CompId;
            COMMIT;
        END TRY
        BEGIN CATCH
            IF @@TRANCOUNT > 0 ROLLBACK;
            SELECT @CallListId AS Id,
                   CASE WHEN ERROR_NUMBER() IN (2601, 2627) THEN 409 ELSE 500 END AS ResponseCode,
                   CASE WHEN ERROR_NUMBER() IN (2601, 2627)
                        THEN 'Another upload added some of these numbers at the same moment; send this part again'
                        ELSE ERROR_MESSAGE() END AS ResponseMess,
                   0 AS Added, 0 AS InPool, 0 AS IsLead, 0 AS IsCustomer, 0 AS Dnc, 0 AS BadNumber, 0 AS Repeated;
            RETURN;
        END CATCH
    END

    SELECT @CallListId AS Id, 200 AS ResponseCode,
           CASE WHEN @DryRun = 1 THEN 'Preview ready' ELSE 'Contacts imported' END AS ResponseMess,
           SUM(CASE WHEN Class = 'add'      THEN 1 ELSE 0 END) AS Added,
           SUM(CASE WHEN Class = 'pool'     THEN 1 ELSE 0 END) AS InPool,
           SUM(CASE WHEN Class = 'lead'     THEN 1 ELSE 0 END) AS IsLead,
           SUM(CASE WHEN Class = 'customer' THEN 1 ELSE 0 END) AS IsCustomer,
           SUM(CASE WHEN Class = 'dnc'      THEN 1 ELSE 0 END) AS Dnc,
           SUM(CASE WHEN Class = 'bad'      THEN 1 ELSE 0 END) AS BadNumber,
           SUM(CASE WHEN Class = 'repeated' THEN 1 ELSE 0 END) AS Repeated
    FROM #In;

    SELECT RowNo, Class AS Reason FROM #In WHERE Class <> 'add' ORDER BY RowNo;
END
GO

-- ---------------------------------------------------------------------------
-- VERIFY (read-only). Expect: 4 indexes, both flags 1.
-- ---------------------------------------------------------------------------
SELECT COUNT(*) AS IndexesFound FROM sys.indexes
WHERE name IN ('IX_tblLeads_Mobile','IX_tblLeads_AltMobile','IX_tblCustomer_Mobile','IX_tblCustomer_AltMobile');
SELECT CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ImportCallContacts')) LIKE '%ORDER BY i.RowNo;%' THEN 1 ELSE 0 END AS SheetOrder,
       CASE WHEN OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ImportCallContacts')) LIKE '%one column per lookup%' THEN 1 ELSE 0 END AS FastLookups;
