-- ===========================================================================
-- 168 — staff commission (EPCRM Phase 2, feature 4): the commission per unit a
--       salesperson earns on a showroom sale, on the partner-commission engine.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §6 + "After the
--       Fable review" (owner, 2026-12-02): incentives ARE commissions; no slabs;
--       no separate incentives report (the footfall report already shows it).
--       Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md §168.
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 162-167,
-- to EVERY client database (EPCRM, TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM,
-- SolarTest) BEFORE the backend that sends @PayeeKind:
--   sqlcmd -I -S <server> -d EPCRM -i 168_staff_commission.sql
--
-- What changes for partner commission on other clients: nothing.
--   * tblPartnerCommission + UserId (the staff payee) + WalkInId (the sale).
--     LeadId / PartnerId become NULLable; CK_tblPartnerCommission_Payee keeps a
--     row either a partner row (PartnerId + LeadId, no UserId / WalkInId) or a
--     staff row (UserId + WalkInId, no PartnerId). Existing rows are partner rows.
--   * UX_tblPartnerCommission_Live (one live row per lead) is rebuilt with
--     "LeadId IS NOT NULL" added to its filter (staff rows have no lead);
--     IX_tblPartnerCommission_Partner is rebuilt unchanged (it blocks the
--     ALTER COLUMN). New UX_tblPartnerCommission_LiveWalkIn: one live row per walk-in.
--   * sp_FetchCommissions + @PayeeKind ('partner' default = today's rows, same
--     columns plus new ones at the end), @OwnUserId (only that person's staff
--     rows), @PayeeUserId (staff filter). Default call = exactly today's answer.
--   * sp_SetCommissionStatus is unchanged: earned -> due -> paid works for staff rows.
--
-- Altered objects, copied from their live EPCRM definitions (2026-12-02):
--   sp_SaveWalkIn (as left by 167) — two EXEC dbo.sp_SyncStaffCommission lines,
--     marked "168", nothing else; sp_FetchCommissions (as described above).
-- New: sp_SyncStaffCommission (modelled on sp_SyncPartnerCommission).
--
-- Rules (sp_SyncStaffCommission, called inside sp_SaveWalkIn's transaction on
-- every save and on a void):
--   purchased, live, ServedBy set, IncentiveAmt > 0 -> one live row: payee =
--       ServedBy, CommType 'fixed', CommValue = Amount = IncentiveAmt (the
--       per-unit snapshot taken at the sale), BaseValue = BillAmount,
--       EarnedAt = VisitAt. Status earned / due by tblCompanySetting.CommissionDueOn
--       ('convert' = due at the sale). An unpaid row is kept in line on edit; a
--       paid row is never touched (a Reverted paid row is restored, not duplicated).
--   anything else (voided, no commission) -> an unpaid live row is cancelled;
--       a paid one is kept and flagged Reverted.
-- Backfill (§5): every purchased live walk-in with IncentiveAmt > 0 and no live
-- row gets one, so history from day one is on the Commissions page.
-- EPCRM section: Owner (1) + Admin (2) get the partners module (view / edit),
-- which opens the Commissions page to them by grant, not only by IsAdmin.
-- Menu row Sales -> My commissions (/sales/commissions, leads) on EPCRM / TestCRM.
--
-- Idempotent: columns / constraints / indexes guarded, procs CREATE OR ALTER,
-- backfill and grants NOT EXISTS.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.tblWalkIn') IS NULL OR COL_LENGTH('dbo.tblWalkIn', 'ClientKey') IS NULL OR OBJECT_ID('dbo.tblPartnerCommission') IS NULL
BEGIN
    RAISERROR('168: apply 162-167 first (tblWalkIn.ClientKey / tblPartnerCommission missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 tblPartnerCommission: staff payee
-- ===========================================================================
IF COL_LENGTH('dbo.tblPartnerCommission', 'UserId') IS NULL
    ALTER TABLE dbo.tblPartnerCommission ADD UserId INT NULL CONSTRAINT FK_tblPartnerCommission_User REFERENCES dbo.tblUser (Id);
IF COL_LENGTH('dbo.tblPartnerCommission', 'WalkInId') IS NULL
    ALTER TABLE dbo.tblPartnerCommission ADD WalkInId INT NULL CONSTRAINT FK_tblPartnerCommission_WalkIn REFERENCES dbo.tblWalkIn (Id);
GO

-- LeadId / PartnerId NULLable: the two indexes on them are dropped first and rebuilt below.
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name IN ('LeadId', 'PartnerId') AND is_nullable = 0)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'UX_tblPartnerCommission_Live')
        DROP INDEX UX_tblPartnerCommission_Live ON dbo.tblPartnerCommission;
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'IX_tblPartnerCommission_Partner')
        DROP INDEX IX_tblPartnerCommission_Partner ON dbo.tblPartnerCommission;
    ALTER TABLE dbo.tblPartnerCommission ALTER COLUMN LeadId INT NULL;
    ALTER TABLE dbo.tblPartnerCommission ALTER COLUMN PartnerId INT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'UX_tblPartnerCommission_Live')
    CREATE UNIQUE INDEX UX_tblPartnerCommission_Live ON dbo.tblPartnerCommission (LeadId)
        WHERE LeadId IS NOT NULL AND Status <> 'cancelled' AND Reverted = 0;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'IX_tblPartnerCommission_Partner')
    CREATE INDEX IX_tblPartnerCommission_Partner ON dbo.tblPartnerCommission (CompId, PartnerId, Status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'UX_tblPartnerCommission_LiveWalkIn')
    CREATE UNIQUE INDEX UX_tblPartnerCommission_LiveWalkIn ON dbo.tblPartnerCommission (WalkInId)
        WHERE WalkInId IS NOT NULL AND Status <> 'cancelled' AND Reverted = 0;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'IX_tblPartnerCommission_Staff')
    CREATE INDEX IX_tblPartnerCommission_Staff ON dbo.tblPartnerCommission (CompId, UserId, Status) WHERE UserId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID('dbo.tblPartnerCommission') AND name = 'CK_tblPartnerCommission_Payee')
    ALTER TABLE dbo.tblPartnerCommission WITH CHECK ADD CONSTRAINT CK_tblPartnerCommission_Payee CHECK (
        (PartnerId IS NOT NULL AND LeadId IS NOT NULL AND UserId IS NULL AND WalkInId IS NULL)
     OR (UserId IS NOT NULL AND WalkInId IS NOT NULL AND PartnerId IS NULL));
GO

-- ===========================================================================
-- §2 sp_SyncStaffCommission — the only writer of staff commission rows
-- ---------------------------------------------------------------------------
-- Brings the walk-in's live staff row in line with the walk-in (rules in the
-- header). Idempotent: a second call changes nothing. Plain EXEC from
-- sp_SaveWalkIn inside its transaction; returns no result set.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SyncStaffCommission @CompId INT, @WalkInId INT, @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Found BIT = 0, @Earns BIT = 0, @Payee INT, @Comm DECIMAL(12,2), @Bill DECIMAL(18,2), @Visit DATETIME;
    SELECT @Found = 1, @Payee = ServedBy, @Comm = IncentiveAmt, @Bill = BillAmount, @Visit = VisitAt,
           @Earns = CASE WHEN Outcome = 'purchased' AND DeletedAt IS NULL AND ServedBy IS NOT NULL AND ISNULL(IncentiveAmt, 0) > 0
                         THEN 1 ELSE 0 END
    FROM dbo.tblWalkIn WHERE Id = @WalkInId AND CompId = @CompId;
    IF @Found = 0 RETURN;

    BEGIN TRAN;
    DECLARE @LiveId INT, @LiveStatus VARCHAR(10);
    SELECT @LiveId = Id, @LiveStatus = Status
    FROM dbo.tblPartnerCommission WITH (UPDLOCK, HOLDLOCK)
    WHERE WalkInId = @WalkInId AND CompId = @CompId AND Status <> 'cancelled' AND Reverted = 0;

    IF @Earns = 1
    BEGIN
        DECLARE @RevId INT = (SELECT TOP 1 Id FROM dbo.tblPartnerCommission
                              WHERE WalkInId = @WalkInId AND CompId = @CompId AND Status = 'paid' AND Reverted = 1
                              ORDER BY Id DESC);
        IF @LiveId IS NULL AND @RevId IS NOT NULL
            UPDATE dbo.tblPartnerCommission SET Reverted = 0 WHERE Id = @RevId;   -- settled again, never paid twice
        ELSE IF @LiveId IS NULL
        BEGIN
            DECLARE @DueOn VARCHAR(10) = ISNULL((SELECT CommissionDueOn FROM dbo.tblCompanySetting WHERE CompId = @CompId), 'manual');
            INSERT INTO dbo.tblPartnerCommission
                (CompId, LeadId, PartnerId, UserId, WalkInId, BaseValue, CommType, CommValue, Amount, Status, EarnedAt, DueAt, DueBy)
            VALUES (@CompId, NULL, NULL, @Payee, @WalkInId, @Bill, 'fixed', @Comm, @Comm,
                    CASE @DueOn WHEN 'convert' THEN 'due' ELSE 'earned' END, @Visit,
                    CASE @DueOn WHEN 'convert' THEN GETDATE() END,
                    CASE @DueOn WHEN 'convert' THEN @UserId END);
        END
        ELSE IF @LiveStatus IN ('earned', 'due')
            UPDATE dbo.tblPartnerCommission
               SET UserId = @Payee, BaseValue = @Bill, CommValue = @Comm, Amount = @Comm, EarnedAt = @Visit
             WHERE Id = @LiveId;
    END
    ELSE IF @LiveId IS NOT NULL
    BEGIN
        IF @LiveStatus = 'paid'
            UPDATE dbo.tblPartnerCommission SET Reverted = 1 WHERE Id = @LiveId;
        ELSE
            UPDATE dbo.tblPartnerCommission SET Status = 'cancelled', CancelledAt = GETDATE() WHERE Id = @LiveId;
    END
    COMMIT;
END
GO

-- ===========================================================================
-- §3 sp_FetchCommissions — partner rows (default, unchanged) or staff rows
-- ---------------------------------------------------------------------------
-- @PayeeKind 'partner' (NULL / anything else) = today's list: partner rows,
--   same filters, same order. 'staff' = staff rows: payee = tblUser, the sale
--   = the walk-in (showroom, model, bill). @PartnerId narrows partner rows,
--   @PayeeUserId narrows staff rows. @OwnUserId (set by the API for a caller
--   without the partners module) = only that person's staff rows, whatever
--   else is asked. Columns: today's, then UserId, PayeeName, WalkInId,
--   VisitAt, BranchId, BranchName, ProductCode, ProductName.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_FetchCommissions
    @CompId INT, @PartnerId INT = NULL, @Status VARCHAR(10) = NULL, @FromDate DATE = NULL, @ToDate DATE = NULL,
    @PayeeKind VARCHAR(10) = NULL, @OwnUserId INT = NULL, @PayeeUserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Staff BIT = CASE WHEN @PayeeKind = 'staff' OR @OwnUserId IS NOT NULL THEN 1 ELSE 0 END;
    SELECT c.Id, c.LeadId, l.Name AS LeadName, c.PartnerId, p.Name AS PartnerName,
           c.BaseValue, c.CommType, c.CommValue, c.Amount, c.Status, c.Reverted,
           c.EarnedAt, c.DueAt, c.PaidAt, c.PaidRef,
           c.UserId, CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS PayeeName,
           c.WalkInId, w.VisitAt, w.BranchId, b.BranchName, pr.Code AS ProductCode, pr.Name AS ProductName
    FROM dbo.tblPartnerCommission c
    LEFT JOIN dbo.tblPartner  p  ON p.Id = c.PartnerId
    LEFT JOIN dbo.tblLeads    l  ON l.Id = c.LeadId
    LEFT JOIN dbo.tblUser     u  ON u.Id = c.UserId
    LEFT JOIN dbo.tblWalkIn   w  ON w.Id = c.WalkInId
    LEFT JOIN dbo.tblBranch   b  ON b.Id = w.BranchId
    LEFT JOIN dbo.tblProduct  pr ON pr.Id = ISNULL(w.SoldProductId, w.ProductId)
    WHERE c.CompId = @CompId
      AND (   (@Staff = 0 AND c.PartnerId IS NOT NULL AND c.LeadId IS NOT NULL
               AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId))
           OR (@Staff = 1 AND c.UserId IS NOT NULL
               AND (@OwnUserId IS NULL OR c.UserId = @OwnUserId)
               AND (@PayeeUserId IS NULL OR c.UserId = @PayeeUserId)))
      AND (@Status IS NULL OR c.Status = @Status)
      AND (@FromDate IS NULL OR c.EarnedAt >= @FromDate)
      AND (@ToDate   IS NULL OR c.EarnedAt < DATEADD(DAY, 1, @ToDate))
    ORDER BY CASE c.Status WHEN 'due' THEN 0 WHEN 'earned' THEN 1 WHEN 'paid' THEN 2 ELSE 3 END, c.EarnedAt DESC;
END
GO

-- ===========================================================================
-- §4 sp_SaveWalkIn (167's text + the two 168 lines)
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
-- 167: a purchase with no sold model stores the model looked at (the form's
--      "Same as <model>"); a follow-up date with no time takes the visit's time
--      of day (11:00 when the visit was outside 10:00-21:00); a 'considering'
--      lead's first follow-up is due at the visit time, not midnight.
-- 167 (F2): @ClientKey, one UUID per form the client opened. A create whose key
--      the company already has (from this caller) writes nothing and answers
--      that walk-in's row with 200 'Walk-in already saved' (same Id / LeadId /
--      CustomerId): a re-tap after a lost response is not a second walk-in.
--      Race-safe through UX_tblWalkIn_ClientKey: the loser of two concurrent
--      inserts gets 2601, rolls back, and answers the winner's row.
-- 167 (F5): LeadMade = 1 marks the lead this walk-in created (not one it linked).
--      Voiding such a walk-in closes that lead as 'junk' through sp_SetLeadStatus
--      (its open follow-ups cancelled, status history written) plus a 'note'
--      activity "Walk-in voided" — only while the lead is still 'open', has no
--      done follow-up, no logged call and no other live walk-in pointing at it.
--      Otherwise the lead is left and the message says it stays open. A bill's
--      customer is never touched by a void.
-- The status row (Id, ResponseCode, ResponseMess, LeadId, CustomerId) is always
-- the LAST result set; when a lead is made, sp_SaveLead's row precedes it.
-- 168: every save and every void ends with EXEC sp_SyncStaffCommission (no result set).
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
    @Void             BIT            = 0,
    @ClientKey        UNIQUEIDENTIFIER = NULL  -- 167 (F2): the form's idempotency key (create only)
AS
BEGIN
    SET NOCOUNT ON;
    SET @Id = ISNULL(@Id, 0);
    SET @Void = ISNULL(@Void, 0);
    IF @Id > 0 OR @Void = 1 SET @ClientKey = NULL;   -- 167 (F2)

    IF ISNULL(@CompId, 0) <= 0 OR ISNULL(@UserId, 0) <= 0
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END

    DECLARE @Lvl TINYINT, @CanAdd BIT, @CanEdit BIT;
    SELECT @Lvl = ISNULL(ReachLevel, 1), @CanAdd = CanAdd, @CanEdit = CanEdit FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads');
    IF @Lvl IS NULL
    BEGIN SELECT @Id AS Id, 403 AS ResponseCode, 'You do not have access to walk-ins' AS ResponseMess, CAST(NULL AS INT) AS LeadId, CAST(NULL AS INT) AS CustomerId; RETURN; END

    -- 167 (F2): a retried create answers the walk-in its first try saved.
    IF @ClientKey IS NOT NULL
       AND EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE CompId = @CompId AND ClientKey = @ClientKey AND CreatedBy = @UserId)
    BEGIN
        SELECT Id, 200 AS ResponseCode, CAST('Walk-in already saved' AS VARCHAR(100)) AS ResponseMess, LeadId, CustomerId
        FROM dbo.tblWalkIn WHERE CompId = @CompId AND ClientKey = @ClientKey AND CreatedBy = @UserId;
        RETURN;
    END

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
            -- 167 (F5): the lead this walk-in made is closed as junk while nobody has worked it.
            DECLARE @VoidMess VARCHAR(100) = 'Walk-in voided', @JunkId INT = NULL, @LeadCode VARCHAR(30) = NULL;
            IF @OldLead IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE Id = @Id AND LeadMade = 1)
            BEGIN
                SELECT @LeadCode = st.Code FROM dbo.tblLeads l JOIN dbo.tblLookup st ON st.Id = l.StatusId
                WHERE l.Id = @OldLead AND l.CompId = @CompId;
                IF @LeadCode = 'open'
                   AND NOT EXISTS (SELECT 1 FROM dbo.tblFollowUp WHERE CompId = @CompId AND LeadId = @OldLead AND Status = 'done')
                   AND NOT EXISTS (SELECT 1 FROM dbo.tblCall WHERE CompId = @CompId AND LeadId = @OldLead)
                   AND NOT EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE CompId = @CompId AND LeadId = @OldLead
                                   AND Id <> @Id AND DeletedAt IS NULL)
                    SET @JunkId = (SELECT TOP (1) Id FROM dbo.tblLookup
                                   WHERE CompId = @CompId AND Kind = 'lead_status' AND Code = 'junk' AND IsActive = 1
                                   ORDER BY SortOrder, Id);
                IF @JunkId IS NULL AND @LeadCode NOT IN ('lost', 'junk', 'converted')
                    SET @VoidMess = 'Walk-in voided; its lead stays open (it has been worked)';
            END
            BEGIN TRY
                BEGIN TRANSACTION;
                UPDATE dbo.tblWalkIn SET DeletedAt = GETDATE(), DeletedBy = @UserId, EditBy = @UserId, UpdatedAt = GETDATE()
                WHERE Id = @Id AND CompId = @CompId AND DeletedAt IS NULL;
                EXEC dbo.sp_SyncStaffCommission @CompId = @CompId, @WalkInId = @Id, @UserId = @UserId;   -- 168: a void cancels its commission
                IF @JunkId IS NOT NULL
                BEGIN
                    -- plain EXEC (sp_SetLeadStatus nests INSERT ... EXEC); its status row precedes ours
                    EXEC dbo.sp_SetLeadStatus @CompId = @CompId, @LeadId = @OldLead, @StatusId = @JunkId, @UserId = @UserId;
                    IF @@TRANCOUNT = 0
                    BEGIN SELECT @Id AS Id, 500 AS ResponseCode, 'The walk-in could not be voided; nothing was changed' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId; RETURN; END
                    IF NOT EXISTS (SELECT 1 FROM dbo.tblLeads WHERE Id = @OldLead AND CompId = @CompId AND StatusId = @JunkId)
                    BEGIN
                        ROLLBACK TRANSACTION;
                        SELECT @Id AS Id, 500 AS ResponseCode, 'The walk-in could not be voided; nothing was changed' AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId;
                        RETURN;
                    END
                    DECLARE @voidAct TABLE (Id INT, ResponseCode INT, ResponseMess NVARCHAR(200));
                    INSERT INTO @voidAct
                    EXEC dbo.sp_LogLeadActivity @CompId = @CompId, @LeadId = @OldLead, @UserId = @UserId,
                         @Type = 'note', @Summary = N'Walk-in voided', @MetaJSON = NULL;
                    SET @VoidMess = 'Walk-in voided and its lead closed';
                END
                COMMIT TRANSACTION;
                SELECT @Id AS Id, 200 AS ResponseCode, @VoidMess AS ResponseMess, @OldLead AS LeadId, @OldCustomer AS CustomerId;
            END TRY
            BEGIN CATCH
                IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
                SELECT @Id AS Id, 500 AS ResponseCode,
                       CASE WHEN ERROR_NUMBER() = 266 THEN 'The walk-in could not be voided; nothing was changed' ELSE ERROR_MESSAGE() END AS ResponseMess,
                       @OldLead AS LeadId, @OldCustomer AS CustomerId;
            END CATCH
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
    IF @Outcome = 'purchased' SET @SoldProductId = ISNULL(@SoldProductId, @ProductId);   -- 167: "Same as the model looked at"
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
                 WaOptIn, CreatedBy, CreatedAt, ClientKey)                                -- 167 (F2)
            VALUES
                (@CompId, @BranchId, @VisitAt, @Mobile, @Name, @Pincode, @CategoryIdsJson, @ProductId, @BrandId, @Budget,
                 @Outcome, @SoldProductId, @BillAmount, @BillNo, @Incentive, @ServedBy, @Note, @LeadId, @CustomerId,
                 ISNULL(@WaOptIn, 0), @UserId, GETDATE(), @ClientKey);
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
            -- 167: never midnight. A date without a time takes the visit's time of day (11:00 outside 10:00-21:00);
            --      considering = call back at the visit time.
            DECLARE @VisitMin INT = DATEDIFF(MINUTE, CAST(CAST(@VisitAt AS DATE) AS DATETIME), @VisitAt);
            DECLARE @FirstAt DATETIME =
                CASE WHEN @Outcome = 'followup' AND CAST(@FollowUpAt AS TIME) = '00:00'
                         THEN DATEADD(MINUTE, CASE WHEN @VisitMin BETWEEN 600 AND 1260 THEN @VisitMin ELSE 660 END,
                                      CAST(CAST(@FollowUpAt AS DATE) AS DATETIME))
                     WHEN @Outcome = 'followup' THEN @FollowUpAt
                     ELSE @VisitAt END;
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
            UPDATE dbo.tblWalkIn SET LeadMade = 1 WHERE Id = @Id;   -- 167 (F5): this walk-in made the lead
        END

        EXEC dbo.sp_SyncStaffCommission @CompId = @CompId, @WalkInId = @Id, @UserId = @UserId;   -- 168: the sale's commission row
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
        IF ERROR_NUMBER() IN (2601, 2627) AND @ClientKey IS NOT NULL      -- 167 (F2): lost the race to our own retry
           AND EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE CompId = @CompId AND ClientKey = @ClientKey AND CreatedBy = @UserId)
            SELECT Id, 200 AS ResponseCode, CAST('Walk-in already saved' AS VARCHAR(100)) AS ResponseMess, LeadId, CustomerId
            FROM dbo.tblWalkIn WHERE CompId = @CompId AND ClientKey = @ClientKey AND CreatedBy = @UserId;
        ELSE IF ERROR_NUMBER() IN (2601, 2627)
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
-- §5 backfill: purchased live walk-ins with a commission and no live row
-- ===========================================================================
INSERT INTO dbo.tblPartnerCommission
    (CompId, LeadId, PartnerId, UserId, WalkInId, BaseValue, CommType, CommValue, Amount, Status, EarnedAt, DueAt, DueBy)
SELECT w.CompId, NULL, NULL, w.ServedBy, w.Id, w.BillAmount, 'fixed', w.IncentiveAmt, w.IncentiveAmt,
       CASE ISNULL(cs.CommissionDueOn, 'manual') WHEN 'convert' THEN 'due' ELSE 'earned' END, w.VisitAt,
       CASE ISNULL(cs.CommissionDueOn, 'manual') WHEN 'convert' THEN GETDATE() END, NULL
FROM dbo.tblWalkIn w
LEFT JOIN dbo.tblCompanySetting cs ON cs.CompId = w.CompId
WHERE w.Outcome = 'purchased' AND w.DeletedAt IS NULL AND w.ServedBy IS NOT NULL AND ISNULL(w.IncentiveAmt, 0) > 0
  AND NOT EXISTS (SELECT 1 FROM dbo.tblPartnerCommission c WHERE c.WalkInId = w.Id AND c.Status <> 'cancelled' AND c.Reverted = 0);
GO

-- ===========================================================================
-- §6 EPCRM only: Owner (1) and Admin (2) hold the partners module (view, add,
--    edit), so the Commissions page is theirs by grant. Nobody else's role changes.
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
    INSERT INTO dbo.tblGroupModule (GroupId, Module, CanView, CanAdd, CanEdit, CanDelete, Reach, AssignReach)
    SELECT g.Id, 'partners', 1, 1, 1, 0, 'Company', NULL
    FROM dbo.tblUserGroups g
    WHERE g.Id IN (1, 2) AND g.IsActive = 1
      AND NOT EXISTS (SELECT 1 FROM dbo.tblGroupModule m WHERE m.GroupId = g.Id AND m.Module = 'partners');
GO

-- ===========================================================================
-- §7 menu row (EPCRM and TestCRM only, like 164/165): Sales -> My commissions
--    (/sales/commissions, module leads) — a salesperson's own staff commission.
--    The web and phone show staff commission only where this route is reachable.
-- ===========================================================================
IF DB_NAME() IN (N'EPCRM', N'TestCRM')
BEGIN
    DECLARE @Sales168 INT = (SELECT TOP (1) Id FROM dbo.tblMenu WHERE Route = N'/sales' AND ISNULL(ParentId, 0) = 0 ORDER BY Id);
    IF @Sales168 IS NULL
        RAISERROR('168 §7: Sales menu parent not found; the My commissions menu row was not added.', 10, 1);
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.tblMenu WHERE Route = N'/sales/commissions')
        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        VALUES (@Sales168, 'My commissions', NULL, 0, 1, 0, 1, NULL, NULL, 1, N'/sales/commissions', 'leads',
                ISNULL((SELECT MAX(m.SortOrder) FROM dbo.tblMenu m WHERE m.ParentId = @Sales168), 0) + 1);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT name, is_nullable FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission')
--     AND name IN ('LeadId','PartnerId','UserId','WalkInId');                         -- 4 rows, all 1
--   SELECT name, filter_definition FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblPartnerCommission');
--     -- UX_..._Live (LeadId IS NOT NULL ...), UX_..._LiveWalkIn, IX_..._Partner, IX_..._Staff, PK
--   SELECT name FROM sys.check_constraints WHERE name = 'CK_tblPartnerCommission_Payee';   -- 1
--   Partner list unchanged: EXEC dbo.sp_FetchCommissions @CompId = <comp>;   -- same rows as before the apply
--   EPCRM backfill: SELECT COUNT(*) FROM dbo.tblPartnerCommission WHERE WalkInId IS NOT NULL;
--     -- = SELECT COUNT(*) FROM dbo.tblWalkIn WHERE Outcome='purchased' AND DeletedAt IS NULL AND IncentiveAmt > 0
--   EXEC dbo.sp_FetchCommissions @CompId = <comp>, @PayeeKind = 'staff';                   -- staff rows
--   EXEC dbo.sp_FetchCommissions @CompId = <comp>, @OwnUserId = <sp>;                      -- only <sp>'s rows
--   SELECT GroupId, Module FROM dbo.tblGroupModule WHERE Module = 'partners';              -- EPCRM: 1, 2
--   SELECT Route, Module FROM dbo.tblMenu WHERE Route = N'/sales/commissions';             -- 1 row (EPCRM / TestCRM)
--   Sale -> row -> void (rolled back). <prod> a product with Incentive 500:
--     BEGIN TRAN;
--     EXEC dbo.sp_SaveWalkIn @Id = 0, @CompId = <comp>, @UserId = <sp>, @BranchId = <store>, @Mobile = '9000001681',
--          @Name = N'V168', @Pincode = '110085', @Outcome = 'purchased', @SoldProductId = <prod>, @BillAmount = 45000;
--     SELECT UserId, WalkInId, CommType, CommValue, Amount, BaseValue, Status FROM dbo.tblPartnerCommission
--     WHERE WalkInId = <the new walk-in>;          -- <sp>, fixed, 500, 500, 45000, earned (due when CommissionDueOn = 'convert')
--     EXEC dbo.sp_SaveWalkIn @Id = <the new walk-in>, @CompId = <comp>, @UserId = <sp>, @Void = 1;
--     SELECT Status FROM dbo.tblPartnerCommission WHERE WalkInId = <the new walk-in>;     -- cancelled
--     ROLLBACK;
-- ===========================================================================
