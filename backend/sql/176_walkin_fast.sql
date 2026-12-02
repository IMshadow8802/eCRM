-- ===========================================================================
-- 176 — Faster walk-ins for the festive rush (2026-12-02)
--
-- Nothing new is invented: a "just browsing" customer is still a walk-in row.
--   §1 tblWalkIn.Mobile / Name / Pincode allow NULL, only on a 'browsing' row
--      (CK_tblWalkIn_Details). The other CHECKs already pass NULL.
--   §2 sp_SaveWalkIn: browsing needs no name and no PIN; with no mobile either
--      it is the one-tap "+1 browser". Every other outcome is unchanged.
--      Such a row is counted by fn_FootfallRows like any walk-in, so footfall
--      cell = drill still holds; it makes no lead and no customer, and with no
--      number it never matches sp_WalkInReturning (w.Mobile = @Mobile).
--   §3 sp_SaveFootfall: refuses a door count below the day's walk-ins or past
--      ten times the busiest known figure (plain 400; the web and phone rule).
-- Additive and idempotent; safe on every client DB (needs 164 + 167 + 168).
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- ===========================================================================
-- §1 tblWalkIn: no number / name / PIN on a browsing row
-- ===========================================================================
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblWalkIn') AND name = 'Mobile' AND is_nullable = 0)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblWalkIn') AND name = 'IX_tblWalkIn_Mobile')
        DROP INDEX IX_tblWalkIn_Mobile ON dbo.tblWalkIn;
    ALTER TABLE dbo.tblWalkIn ALTER COLUMN Mobile VARCHAR(10) NULL;
    CREATE NONCLUSTERED INDEX IX_tblWalkIn_Mobile ON dbo.tblWalkIn (CompId, Mobile);
END
GO
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblWalkIn') AND name = 'Name' AND is_nullable = 0)
    ALTER TABLE dbo.tblWalkIn ALTER COLUMN Name NVARCHAR(200) NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblWalkIn') AND name = 'Pincode' AND is_nullable = 0)
    ALTER TABLE dbo.tblWalkIn ALTER COLUMN Pincode VARCHAR(6) NULL;
GO
IF OBJECT_ID('dbo.CK_tblWalkIn_Details', 'C') IS NULL
    ALTER TABLE dbo.tblWalkIn WITH CHECK ADD CONSTRAINT CK_tblWalkIn_Details
        CHECK (Outcome = 'browsing' OR (Mobile IS NOT NULL AND Name IS NOT NULL AND Pincode IS NOT NULL));
GO

-- ===========================================================================
-- §2 sp_SaveWalkIn — from its live (167 + 168) definition; only the
--    normalising of @Mobile / @Pincode and the first three checks change.
-- ===========================================================================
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
-- 176: 'browsing' needs no name and no PIN (either may still be given, and is
--      checked when it is); and no mobile either: a browsing walk-in with no
--      number is the floor's one-tap "+1 browser". Every other outcome still
--      needs all three. Nothing else changes: such a row is a walk-in like any
--      other (fn_FootfallRows counts it, so cell = drill holds), it never makes
--      a lead or a customer, and no number means it never matches a returning check.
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
    SET @Mobile          = NULLIF(LTRIM(RTRIM(@Mobile)), '');            -- 176: blank = no number
    SET @Name            = NULLIF(LTRIM(RTRIM(@Name)), N'');
    SET @Pincode         = NULLIF(LTRIM(RTRIM(@Pincode)), '');           -- 176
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
        -- 176: browsing may leave mobile, name and PIN out; whatever is given must be right.
        CASE WHEN @Mobile NOT LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
                  OR (@Mobile IS NULL AND ISNULL(@Outcome, '') <> 'browsing') THEN N'Enter a 10-digit mobile number'
             WHEN @Name IS NULL AND ISNULL(@Outcome, '') <> 'browsing' THEN N'Name is required'
             WHEN @Pincode NOT LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]'
                  OR (@Pincode IS NULL AND ISNULL(@Outcome, '') <> 'browsing') THEN N'PIN code must be 6 digits'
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
-- §3 sp_SaveFootfall — from its live (164) definition + the sanity rule.
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_SaveFootfall: the only writer of tblFootfall. One door count per
--   showroom-day; @DoorCount NULL removes it (footfall falls back to walk-ins).
--   Needs leads Edit and Wide write reach over the showroom; day not in the
--   future and not older than 60 days.
-- 176: a count that cannot be right is refused with a plain 400 (the rule the
--   web DoorCountModal and the phone's doorCountProblem already apply): below
--   the walk-ins logged at the showroom that day, or above ten times the
--   busiest known figure (those walk-ins, the count being replaced, the same
--   weekday last week, or a floor of 50) -- a typo such as 25 -> 25,140.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveFootfall
    @CompId    INT,
    @UserId    INT,
    @BranchId  INT,
    @Day       DATE = NULL,
    @DoorCount INT  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Day = ISNULL(@Day, CAST(GETDATE() AS DATE));
    IF ISNULL(@CompId, 0) <= 0 OR ISNULL(@UserId, 0) <= 0
    BEGIN SELECT ISNULL(@BranchId, 0) AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess; RETURN; END
    IF @Day > CAST(GETDATE() AS DATE)
    BEGIN SELECT @BranchId AS Id, 400 AS ResponseCode, 'The day cannot be in the future' AS ResponseMess; RETURN; END
    IF @Day < DATEADD(DAY, -60, CAST(GETDATE() AS DATE))
    BEGIN SELECT @BranchId AS Id, 400 AS ResponseCode, 'The day must be within the last 60 days' AS ResponseMess; RETURN; END
    IF @DoorCount < 0 OR @DoorCount > 100000
    BEGIN SELECT @BranchId AS Id, 400 AS ResponseCode, 'Door count must be 0 to 100000' AS ResponseMess; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.tblBranch b CROSS APPLY dbo.fn_CompanyOffice(@CompId, b.Id) co
                   WHERE b.Id = @BranchId AND b.Kind = 'store')
    BEGIN SELECT ISNULL(@BranchId, 0) AS Id, 400 AS ResponseCode, 'Pick a showroom' AS ResponseMess; RETURN; END
    IF ISNULL((SELECT CanEdit FROM dbo.fn_AccessScope(@CompId, @UserId, 'leads')), 0) = 0
       OR NOT EXISTS (SELECT 1 FROM dbo.fn_WalkInOffices(@CompId, @UserId) WHERE BranchId = @BranchId AND Wide = 1 AND CanWrite = 1)
    BEGIN SELECT @BranchId AS Id, 403 AS ResponseCode, 'Only a showroom manager can enter the door count' AS ResponseMess; RETURN; END

    -- 176: the sanity rule (removing a count is never refused).
    IF @DoorCount IS NOT NULL
    BEGIN
        DECLARE @From DATETIME = CAST(@Day AS DATETIME);
        DECLARE @Logged INT = (SELECT COUNT(*) FROM dbo.tblWalkIn
                               WHERE CompId = @CompId AND BranchId = @BranchId AND DeletedAt IS NULL
                                 AND VisitAt >= @From AND VisitAt < DATEADD(DAY, 1, @From));
        DECLARE @Prev INT = (SELECT DoorCount FROM dbo.tblFootfall WHERE CompId = @CompId AND BranchId = @BranchId AND Day = @Day);
        DECLARE @LastWeek INT = (SELECT DoorCount FROM dbo.tblFootfall WHERE CompId = @CompId AND BranchId = @BranchId AND Day = DATEADD(DAY, -7, @Day));
        DECLARE @Limit INT = 10 * (SELECT MAX(v) FROM (VALUES (@Logged), (ISNULL(@Prev, 0)), (ISNULL(@LastWeek, 0)), (50)) x (v));
        IF @DoorCount < @Logged
        BEGIN
            SELECT @BranchId AS Id, 400 AS ResponseCode,
                   CAST(FORMAT(@Logged, 'N0', 'en-IN') + ' walk-ins are already logged '
                        + CASE WHEN @Day = CAST(GETDATE() AS DATE) THEN 'today' ELSE 'that day' END
                        + ', so the door count cannot be lower. Check the number.' AS VARCHAR(200)) AS ResponseMess;
            RETURN;
        END
        IF @DoorCount > @Limit
        BEGIN
            SELECT @BranchId AS Id, 400 AS ResponseCode,
                   CAST(FORMAT(@DoorCount, 'N0', 'en-IN') + ' is far more than this showroom sees (over '
                        + FORMAT(@Limit, 'N0', 'en-IN') + '). Check the number.' AS VARCHAR(200)) AS ResponseMess;
            RETURN;
        END
    END

    BEGIN TRY
        BEGIN TRAN;
        IF @DoorCount IS NULL
            DELETE FROM dbo.tblFootfall WHERE CompId = @CompId AND BranchId = @BranchId AND Day = @Day;
        ELSE
            MERGE dbo.tblFootfall WITH (HOLDLOCK) AS t
            USING (SELECT @CompId AS CompId, @BranchId AS BranchId, @Day AS Day) s
               ON t.CompId = s.CompId AND t.BranchId = s.BranchId AND t.Day = s.Day
            WHEN MATCHED THEN UPDATE SET DoorCount = @DoorCount, EnteredBy = @UserId, EnteredAt = GETDATE()
            WHEN NOT MATCHED THEN INSERT (CompId, BranchId, Day, DoorCount, EnteredBy, EnteredAt)
                                  VALUES (@CompId, @BranchId, @Day, @DoorCount, @UserId, GETDATE());
        COMMIT;
        SELECT @BranchId AS Id, 200 AS ResponseCode,
               CAST(CASE WHEN @DoorCount IS NULL THEN 'Door count removed' ELSE 'Door count saved' END AS VARCHAR(50)) AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @BranchId AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT name, is_nullable FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblWalkIn')
--     AND name IN ('Mobile', 'Name', 'Pincode');                                     -- all 1
--   SELECT name FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblWalkIn') AND name = 'IX_tblWalkIn_Mobile';   -- 1 row
--   SELECT definition FROM sys.check_constraints WHERE name = 'CK_tblWalkIn_Details';  -- 1 row
--   BEGIN TRAN;
--   EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <rohini.sales1>, @BranchId = 25, @Outcome = 'browsing';
--        -- 200 'Walk-in saved' (the +1 browser: no mobile, name or PIN)
--   EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <rohini.sales1>, @BranchId = 25, @Outcome = 'browsing', @Mobile = '9300000001';
--        -- 200 (mobile only)
--   EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <rohini.sales1>, @BranchId = 25, @Outcome = 'browsing', @Mobile = '12';         -- 400 mobile
--   EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <rohini.sales1>, @BranchId = 25, @Outcome = 'considering', @Mobile = '9300000001';
--        -- 400 'Name is required'
--   EXEC dbo.sp_SaveWalkIn @CompId = <comp>, @UserId = <rohini.sales1>, @BranchId = 25, @Outcome = 'purchased', @Name = N'X', @Pincode = '110085', @BillAmount = 1;
--        -- 400 mobile
--   EXEC dbo.sp_SaveFootfall @CompId = <comp>, @UserId = <rohini.mgr>, @BranchId = 25, @DoorCount = 1;       -- 400 '... walk-ins are already logged today ...'
--   EXEC dbo.sp_SaveFootfall @CompId = <comp>, @UserId = <rohini.mgr>, @BranchId = 25, @DoorCount = 99999;   -- 400 '... is far more than this showroom sees ...'
--   ROLLBACK;
-- ===========================================================================
