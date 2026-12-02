-- ===========================================================================
-- 172 — brand desk: a complaint carries its brand, the brand's complaint
--       number and when it was sent to the brand; the brand's desk email is a
--       lookup column and its promise is the lookup's TatHours (wall clock).
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §10 as amended by
--       "After the Fable review" (scratchpad p23_review.md §F8): no desk tables,
--       no desk page, the email is built on the web (mailto), brand SLA hours =
--       tblLookup.TatHours of the 'brand' row, overdue computed on read.
--       Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md §172
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I):
--   sqlcmd -I -S <server> -d EPCRM -i 172_brand_desk.sql
--   EPCRM first, then TestCRM, then every other client DB, BEFORE the backend
--   deploy (configController passes @Email to sp_SaveLookup).
--
-- Altered objects, copied from their live definitions (2026-12-02), MD5 of
-- sys.sql_modules.definition identical in all seven client databases (EPCRM,
-- TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM, SolarTest):
--   sp_SaveLookup    + @Email NVARCHAR(300) = NULL. NULL = the column is left as
--                    it is (so an older client never wipes it); '' clears it.
--                    Fix: an edit with no @Code no longer wipes the Code of a
--                    kind without a code list (lead source 'walkin', brand
--                    'samsung' were lost on any rename from Settings -> Lookups;
--                    sp_SaveWalkIn depends on 'walkin'). lead_status /
--                    ticket_status keep their old rule (NULL -> 'open').
--   sp_FetchLookups  + Email in the row (one more column; callers read by name).
-- New: tblLookup.Email; tblTicket.BrandId / BrandTicketNo / BrandSentAt /
--   BrandDueAt (NULL, read and written only by the two new procs below);
--   sp_FetchTicketBrand, sp_SetTicketBrandRef. sp_SaveTicket, sp_FetchTickets
--   and sp_FetchTicketDetail are NOT touched.
--
-- Rules:
--   * The complaint's brand = tblTicket.BrandId (override) else the model's
--     tblProduct.BrandId.
--   * sp_SetTicketBrandRef is the only writer of the four columns. "Mark sent"
--     stamps BrandSentAt once and BrandDueAt = BrandSentAt + the brand's
--     TatHours at that moment (wall clock: the brand's promise, not our shift);
--     a brand with no TatHours gives no due time. Every change is a timeline
--     row through sp_LogTicketActivity (brand_set / brand_sent / brand_ref).
--   * IsPastBrandSla = the complaint is active (open / onhold) AND BrandDueAt
--     < now. Computed on read, never stored.
--
-- EPCRM section: ticket custom fields "Serial number" (text) and "Purchase
-- date" (date). No desk email is seeded (the owner enters each brand's).
-- Idempotent: columns guarded, procs CREATE OR ALTER, seeds NOT EXISTS.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ===========================================================================
-- §1 columns
-- ===========================================================================
IF COL_LENGTH('dbo.tblLookup', 'Email') IS NULL
    ALTER TABLE dbo.tblLookup ADD Email NVARCHAR(300) NULL;      -- 'brand': the brand's complaint desk (one or more, comma separated)
IF COL_LENGTH('dbo.tblTicket', 'BrandId') IS NULL
    ALTER TABLE dbo.tblTicket ADD BrandId INT NULL;              -- override of the model's brand (tblLookup 'brand')
IF COL_LENGTH('dbo.tblTicket', 'BrandTicketNo') IS NULL
    ALTER TABLE dbo.tblTicket ADD BrandTicketNo VARCHAR(50) NULL;
IF COL_LENGTH('dbo.tblTicket', 'BrandSentAt') IS NULL
    ALTER TABLE dbo.tblTicket ADD BrandSentAt DATETIME NULL;
IF COL_LENGTH('dbo.tblTicket', 'BrandDueAt') IS NULL
    ALTER TABLE dbo.tblTicket ADD BrandDueAt DATETIME NULL;
GO

-- ===========================================================================
-- §2 altered: sp_FetchLookups (+ Email; changed line marked 172)
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_FetchLookups
    @CompId INT,
    @Kind   VARCHAR(30)
AS
BEGIN
    SET NOCOUNT ON;

    SELECT Id, CompId, Kind, Value, SortOrder, IsActive, Code, TatHours, Email,   -- 172: + Email
           200 AS ResponseCode, 'Lookups retrieved successfully' AS ResponseMess
    FROM dbo.tblLookup
    WHERE CompId = @CompId AND Kind = @Kind AND IsActive = 1
    ORDER BY SortOrder, Id;
END
GO

-- ===========================================================================
-- §3 altered: sp_SaveLookup (+ @Email; changed lines marked 172)
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 8.9 sp_SaveLookup — the Won row is ours to guard.
--     Its label and sort order are the company's; its CODE is not. Without
--     this, editing "Won" in Settings would quietly re-code it to 'open' (the
--     form's default) and sp_ConvertLead would stop finding it. And a company
--     gets exactly one converted status — a second would make "which Won?"
--     ambiguous.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveLookup
    @Id        INT,
    @CompId    INT,
    @Kind      VARCHAR(30),
    @Value     NVARCHAR(200),
    @SortOrder INT         = 0,
    @Code      VARCHAR(30) = NULL,
    @TatHours  INT         = NULL,
    @Email     NVARCHAR(300) = NULL   -- 172: NULL = leave as is; '' = clear
AS
BEGIN
    SET NOCOUNT ON;

    IF @CompId IS NULL OR @CompId <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId is required' AS ResponseMess; RETURN; END
    IF @Kind IS NULL OR LTRIM(RTRIM(@Kind)) = ''
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Kind is required' AS ResponseMess; RETURN; END
    IF @Value IS NULL OR LTRIM(RTRIM(@Value)) = ''
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Value is required' AS ResponseMess; RETURN; END

    IF (@Code IS NOT NULL AND LTRIM(RTRIM(@Code)) = '') SET @Code = NULL;
    IF @TatHours IS NOT NULL AND @TatHours <= 0 SET @TatHours = NULL;   -- no TAT = never overdue
    DECLARE @EmailGiven BIT = CASE WHEN @Email IS NULL THEN 0 ELSE 1 END;   -- 172
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');                          -- 172

    -- Whatever the form sent, an existing Won row stays Won.
    IF ISNULL(@Id, 0) > 0
       AND EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id=@Id AND CompId=@CompId AND Kind='lead_status' AND Code='converted')
    BEGIN
        SET @Kind = 'lead_status';
        SET @Code = 'converted';
    END

    -- A lead status always carries a state. Labels are the company's; codes
    -- are ours, and the app branches on them.
    IF @Kind = 'lead_status'
    BEGIN
        IF @Code IS NULL SET @Code = 'open';
        IF @Code NOT IN ('open','qualified','lost','junk','converted')
        BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Code must be one of open, qualified, lost, junk, converted' AS ResponseMess; RETURN; END
        IF @Code = 'converted'
           AND EXISTS (SELECT 1 FROM dbo.tblLookup WHERE CompId=@CompId AND Kind='lead_status' AND Code='converted' AND IsActive=1 AND Id<>ISNULL(@Id,0))
        BEGIN SELECT ISNULL(@Id,0) AS Id, 409 AS ResponseCode, 'This company already has a Won status' AS ResponseMess; RETURN; END
    END

    -- Same for a complaint status. active = open + onhold; terminal = the rest.
    IF @Kind = 'ticket_status'
    BEGIN
        IF @Code IS NULL SET @Code = 'open';
        IF @Code NOT IN ('open','onhold','resolved','closed','rejected')
        BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Code must be one of open, onhold, resolved, closed, rejected' AS ResponseMess; RETURN; END
    END

    IF @Id = 0
    BEGIN
        IF EXISTS (SELECT 1 FROM dbo.tblLookup WHERE CompId=@CompId AND Kind=@Kind AND Value=@Value AND IsActive=1)
        BEGIN SELECT 0 AS Id, 409 AS ResponseCode, 'A lookup with this value already exists' AS ResponseMess; RETURN; END

        INSERT INTO dbo.tblLookup (CompId, Kind, Value, SortOrder, Code, TatHours, Email)   -- 172: + Email
        VALUES (@CompId, @Kind, @Value, ISNULL(@SortOrder,0), @Code, @TatHours, @Email);

        SET @Id = CAST(SCOPE_IDENTITY() AS INT);
        SELECT @Id AS Id, 200 AS ResponseCode, 'Lookup created successfully' AS ResponseMess;
    END
    ELSE
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id=@Id AND CompId=@CompId)
        BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Lookup not found' AS ResponseMess; RETURN; END

        UPDATE dbo.tblLookup
        SET Kind = @Kind, Value = @Value, SortOrder = ISNULL(@SortOrder,0),
            -- 172: the web sends no Code for kinds without a code list, which used to wipe
            -- machine codes ('walkin' lead source, 'samsung' brand) on any edit. NULL keeps it there.
            Code = CASE WHEN @Code IS NULL AND @Kind NOT IN ('lead_status', 'ticket_status') THEN Code ELSE @Code END,
            TatHours = @TatHours,
            Email = CASE WHEN @EmailGiven = 1 THEN @Email ELSE Email END                 -- 172
        WHERE Id=@Id AND CompId=@CompId;

        SELECT @Id AS Id, 200 AS ResponseCode, 'Lookup updated successfully' AS ResponseMess;
    END
END
GO

-- ===========================================================================
-- §4 new: the brand facts of one complaint (the Brand card + the email text)
-- ===========================================================================
-- One row, or none when the complaint is missing / not visible to the caller.
CREATE OR ALTER PROC dbo.sp_FetchTicketBrand
    @CompId   INT,
    @UserId   INT,
    @TicketId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT t.Id AS TicketId, t.TicketNo, t.Subject, t.Description, t.CreatedAt,
           st.Code AS StatusCode, cat.Value AS Category,
           t.ProductId, p.Name AS ProductName, p.Code AS ProductCode,
           COALESCE(t.BrandId, p.BrandId) AS BrandId, t.BrandId AS BrandOverrideId,
           b.Value AS BrandName, b.Email AS DeskEmail, b.TatHours AS SlaHours,
           t.BrandTicketNo, t.BrandSentAt, t.BrandDueAt,
           CAST(CASE WHEN st.Code IN ('open', 'onhold') AND t.BrandDueAt < GETDATE() THEN 1 ELSE 0 END AS BIT) AS IsPastBrandSla,
           c.Name AS CustomerName, COALESCE(t.ContactPerson, c.ContactPerson) AS ContactPerson,
           COALESCE(t.Contact, c.Mobile) AS Mobile, c.AltMobile, c.Address, c.City, c.Pincode,
           (SELECT TOP (1) v.ValueText FROM dbo.tblCustomFieldValue v
              JOIN dbo.tblCustomFieldDef d ON d.Id = v.FieldId AND d.FieldKey = 'serial_no' AND d.Entity = 'ticket' AND d.CompId = @CompId
             WHERE v.CompId = @CompId AND v.Entity = 'ticket' AND v.EntityId = t.Id) AS SerialNo,
           (SELECT TOP (1) v.ValueDate FROM dbo.tblCustomFieldValue v
              JOIN dbo.tblCustomFieldDef d ON d.Id = v.FieldId AND d.FieldKey = 'purchase_date' AND d.Entity = 'ticket' AND d.CompId = @CompId
             WHERE v.CompId = @CompId AND v.Entity = 'ticket' AND v.EntityId = t.Id) AS PurchaseDate
    FROM dbo.fn_VisibleTickets(@CompId, @UserId) vt
    JOIN dbo.tblTicket t        ON t.Id = vt.TicketId AND t.CompId = @CompId
    LEFT JOIN dbo.tblLookup st  ON st.Id = t.StatusId
    LEFT JOIN dbo.tblLookup cat ON cat.Id = t.CategoryId
    LEFT JOIN dbo.tblProduct p  ON p.Id = t.ProductId AND p.CompId = @CompId
    LEFT JOIN dbo.tblLookup b   ON b.Id = COALESCE(t.BrandId, p.BrandId) AND b.CompId = @CompId AND b.Kind = 'brand'
    LEFT JOIN dbo.tblCustomer c ON c.Id = t.CustomerId
    WHERE vt.TicketId = @TicketId;
END
GO

-- ===========================================================================
-- §5 new: the only writer of BrandId / BrandTicketNo / BrandSentAt / BrandDueAt
-- ===========================================================================
-- @BrandId: NULL = unchanged, 0 = back to the model's brand, > 0 = override.
-- @BrandTicketNo: NULL = unchanged, '' = clear. @MarkSent 1 = stamp now (once).
-- The controller has already checked write access (assertRecordAccess);
-- visibility is checked again here.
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

-- ===========================================================================
-- §6 EPCRM only: warranty custom fields on complaints
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
BEGIN
    INSERT INTO dbo.tblCustomFieldDef (CompId, Entity, FieldKey, Label, Type, Options, IsRequired, SortOrder, IsActive)
    SELECT c.CompId, 'ticket', n.FieldKey, n.Label, n.Type, NULL, 0, n.SortOrder, 1
    FROM (SELECT DISTINCT CompId FROM dbo.tblCompanySetting) c
    CROSS JOIN (VALUES ('serial_no', N'Serial number', 'text', 1),
                       ('purchase_date', N'Purchase date', 'date', 2)) n (FieldKey, Label, Type, SortOrder)
    WHERE NOT EXISTS (SELECT 1 FROM dbo.tblCustomFieldDef d WHERE d.CompId = c.CompId AND d.Entity = 'ticket' AND d.FieldKey = n.FieldKey);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT COL_LENGTH('dbo.tblLookup','Email'), COL_LENGTH('dbo.tblTicket','BrandId'), COL_LENGTH('dbo.tblTicket','BrandTicketNo'),
--          COL_LENGTH('dbo.tblTicket','BrandSentAt'), COL_LENGTH('dbo.tblTicket','BrandDueAt');      -- 5 not NULL
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveLookup') AND name = '@Email';   -- 1 row
--   EXEC dbo.sp_FetchLookups @CompId = <comp>, @Kind = 'brand';                                     -- rows end with Email
--   SELECT FieldKey, Label, Type FROM dbo.tblCustomFieldDef WHERE Entity = 'ticket';                 -- EPCRM: serial_no, purchase_date
--   Regression (rolled back): saving a lookup WITHOUT @Email keeps the stored email:
--     BEGIN TRAN;
--     UPDATE dbo.tblLookup SET Email = N'desk@example.com', TatHours = 48 WHERE Id = <brand>;
--     EXEC dbo.sp_SaveLookup @Id = <brand>, @CompId = <comp>, @Kind = 'brand', @Value = N'<same name>', @TatHours = 48;   -- 200
--     SELECT Email FROM dbo.tblLookup WHERE Id = <brand>;                                            -- still desk@example.com
--     EXEC dbo.sp_SaveLookup @Id = <brand>, @CompId = <comp>, @Kind = 'brand', @Value = N'<same name>', @TatHours = 48, @Email = N'';
--     SELECT Email FROM dbo.tblLookup WHERE Id = <brand>;                                            -- NULL
--     -- and the code survives an edit that sends none:
--     EXEC dbo.sp_SaveLookup @Id = <walkin source>, @CompId = <comp>, @Kind = 'lead_source', @Value = N'Walk-in';
--     SELECT Code FROM dbo.tblLookup WHERE Id = <walkin source>;                                     -- still 'walkin'
--     ROLLBACK;
--   Brand scenario (rolled back; <t> an open complaint whose model has brand <brand> with TatHours 48):
--     BEGIN TRAN;
--     EXEC dbo.sp_FetchTicketBrand @CompId = <comp>, @UserId = <agent>, @TicketId = <t>;   -- BrandId = <brand>, BrandSentAt NULL
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @MarkSent = 1;   -- 200
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @MarkSent = 1;   -- 409 'Already marked sent ...'
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @BrandTicketNo = 'SS-123';   -- 200
--     UPDATE dbo.tblTicket SET BrandDueAt = DATEADD(HOUR, -1, GETDATE()) WHERE Id = <t>;
--     EXEC dbo.sp_FetchTicketBrand @CompId = <comp>, @UserId = <agent>, @TicketId = <t>;   -- IsPastBrandSla 1, BrandTicketNo SS-123
--     SELECT Type, Summary FROM dbo.tblTicketActivity WHERE TicketId = <t> AND Type LIKE 'brand%';   -- brand_sent, brand_ref
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <outsider>, @TicketId = <t>, @MarkSent = 1;   -- 404
--     ROLLBACK;
-- ===========================================================================
