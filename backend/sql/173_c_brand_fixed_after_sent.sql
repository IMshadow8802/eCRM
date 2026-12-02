-- ===========================================================================
-- 173_c — the brand of a complaint is fixed once "Mark sent" is stamped.
-- ---------------------------------------------------------------------------
-- Found in the live F8 test (2026-12-02): sp_SetTicketBrandRef accepted a
-- brand override after BrandSentAt was stamped (the web hides the picker then,
-- but the API took it), leaving BrandSentAt / BrandDueAt computed for brand A
-- on a complaint now showing brand B. Now 409 'Already sent to the brand; the
-- brand cannot change now'. The brand complaint number stays editable.
--
-- Altered: sp_SetTicketBrandRef only (172 text + the one guard marked 173_c).
-- Apply by hand (CLAUDE.md §0.2) with -I, after 172, on every DB that has 172:
--   sqlcmd -I -S <server> -d EPCRM -i 173_c_brand_fixed_after_sent.sql
-- Idempotent (CREATE OR ALTER).
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.sp_SetTicketBrandRef') IS NULL
BEGIN
    RAISERROR('173_c: apply 172 first. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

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

        -- 173_c: once sent, the brand is fixed: BrandSentAt / BrandDueAt belong to it.
        IF @SentAt IS NOT NULL AND @BrandId IS NOT NULL AND ISNULL(@NewOverride, 0) <> ISNULL(@OldOverride, 0)
        BEGIN
            COMMIT;
            SELECT @TicketId AS Id, 409 AS ResponseCode, 'Already sent to the brand; the brand cannot change now' AS ResponseMess;
            RETURN;
        END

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
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT CHARINDEX('173_c', OBJECT_DEFINITION(OBJECT_ID('dbo.sp_SetTicketBrandRef')));   -- > 0
--   Rolled back, <t> a complaint whose model has a brand and <agent> who may edit it:
--     BEGIN TRAN;
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @MarkSent = 1;        -- 200
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @BrandId = <other>;   -- 409 'Already sent ...'
--     EXEC dbo.sp_SetTicketBrandRef @CompId = <comp>, @UserId = <agent>, @TicketId = <t>, @BrandTicketNo = 'X1'; -- 200 (number still editable)
--     ROLLBACK;
-- ===========================================================================
