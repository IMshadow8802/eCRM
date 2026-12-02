-- ===========================================================================
-- 170 — customer recycle bin + the audit-log menu row.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §8 as cut down by
--       the Fable review (scratchpad p23_review.md §4) and the owner's rulings
--       of 2026-12-02:
--   * The bin is customers only. IsActive = 0 IS the bin (a soft-deleted
--     customer); no new columns. sp_FetchCustomers @IsActive = 0 lists it.
--   * Complaints keep their hard delete (Reject <-> Reopen is the "undo").
--   * Delete, restore and delete forever stay admin-only (requireAdmin).
--   * tblActivityLog, sp_SaveActivityLog, sp_FetchActivityLog are reused
--     unchanged. The only audit object here is the EPCRM menu row.
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I):
--   Apply to EPCRM first, then TestCRM, then the other client databases.
--   e.g.  sqlcmd -I -S <server> -d EPCRM -i 170_customer_bin.sql
--
-- Altered object, copied from its live definition (2026-12-02), byte-identical
-- in all seven client databases (EPCRM, TestCRM, eCRM+, SolarCRM, OSG,
-- MLSSCRM, SolarTest):
--   sp_DeleteCustomer  (+ @UserId INT = NULL, stamped into EditBy; NULL = the
--                       old behaviour, so the old backend keeps working).
-- New: sp_RestoreCustomer, sp_PurgeCustomer.
-- EPCRM only: menu Admin -> "Audit log" (/audit-log, Module 'roles' = admins).
--
-- Idempotent: CREATE OR ALTER; menu row NOT EXISTS.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ---------------------------------------------------------------------------
-- 1. sp_DeleteCustomer — soft, as before; + @UserId stamped into EditBy so the
--    bin can say who deleted it (UpdatedAt = when).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_DeleteCustomer
    @Id     INT,
    @CompId INT,
    @UserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @Id IS NULL OR @Id <= 0
    BEGIN SELECT ISNULL(@Id, 0) AS Id, 400 AS ResponseCode, 'Id is required' AS ResponseMess; RETURN; END
    IF @CompId IS NULL OR @CompId <= 0
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'CompId is required' AS ResponseMess; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.tblCustomer WHERE Id = @Id AND CompId = @CompId)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Customer not found' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.tblTicket WHERE CustomerId = @Id AND CompId = @CompId)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Customer has complaints and cannot be deleted' AS ResponseMess; RETURN; END

    UPDATE dbo.tblCustomer
       SET IsActive = 0, UpdatedAt = GETDATE(), EditBy = ISNULL(@UserId, EditBy)
     WHERE Id = @Id AND CompId = @CompId;

    SELECT @Id AS Id, 200 AS ResponseCode, 'Customer deleted successfully' AS ResponseMess;
END
GO

-- ---------------------------------------------------------------------------
-- 2. sp_RestoreCustomer — a deleted customer back into its office. 409 when
--    its mobile now belongs to another active customer in that office (the
--    filtered unique index UX_tblCustomer_Branch_Mobile would refuse anyway;
--    this names why).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_RestoreCustomer
    @Id     INT,
    @CompId INT,
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Branch BIGINT, @Mobile VARCHAR(20);

    SELECT @Branch = BranchId, @Mobile = Mobile
    FROM dbo.tblCustomer WHERE Id = @Id AND CompId = @CompId AND IsActive = 0;
    IF @@ROWCOUNT = 0
    BEGIN SELECT ISNULL(@Id, 0) AS Id, 404 AS ResponseCode, 'Deleted customer not found' AS ResponseMess; RETURN; END

    IF @Mobile IS NOT NULL AND EXISTS (
        SELECT 1 FROM dbo.tblCustomer
        WHERE CompId = @CompId AND BranchId = @Branch AND Mobile = @Mobile AND IsActive = 1 AND Id <> @Id)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Another customer in this office now has this mobile number' AS ResponseMess; RETURN; END

    UPDATE dbo.tblCustomer
       SET IsActive = 1, UpdatedAt = GETDATE(), EditBy = @UserId
     WHERE Id = @Id AND CompId = @CompId AND IsActive = 0;

    SELECT @Id AS Id, 200 AS ResponseCode, 'Customer restored' AS ResponseMess;
END
GO

-- ---------------------------------------------------------------------------
-- 3. sp_PurgeCustomer — delete forever, deleted customers only. 409 while any
--    complaint (FK), lead, quotation or walk-in still points at it: those
--    records would lose their customer's name.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_PurgeCustomer
    @Id     INT,
    @CompId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Name NVARCHAR(200);

    SELECT @Name = Name FROM dbo.tblCustomer WHERE Id = @Id AND CompId = @CompId AND IsActive = 0;
    IF @@ROWCOUNT = 0
    BEGIN SELECT ISNULL(@Id, 0) AS Id, 404 AS ResponseCode, 'Deleted customer not found' AS ResponseMess; RETURN; END

    IF EXISTS (SELECT 1 FROM dbo.tblTicket    WHERE CompId = @CompId AND CustomerId = @Id)
    OR EXISTS (SELECT 1 FROM dbo.tblLeads     WHERE CompId = @CompId AND CustomerId = @Id)
    OR EXISTS (SELECT 1 FROM dbo.tblQuotation WHERE CompId = @CompId AND CustomerId = @Id)
    OR (OBJECT_ID('dbo.tblWalkIn', 'U') IS NOT NULL
        AND EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE CompId = @CompId AND CustomerId = @Id))
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Complaints, leads, quotations or walk-ins still point at this customer' AS ResponseMess; RETURN; END

    DELETE FROM dbo.tblCustomer WHERE Id = @Id AND CompId = @CompId AND IsActive = 0;

    SELECT @Id AS Id, 200 AS ResponseCode, 'Customer deleted forever' AS ResponseMess, @Name AS Name;
END
GO

-- ---------------------------------------------------------------------------
-- 4. EPCRM only: Admin -> Audit log. Module 'roles' = shown to admins only
--    (sp_FetchUserMenus); the route is requireAdmin.
-- ---------------------------------------------------------------------------
IF DB_NAME() = N'EPCRM'
BEGIN
    DECLARE @Admin170 INT = (SELECT TOP (1) Id FROM dbo.tblMenu WHERE Route = N'/admin' AND ISNULL(ParentId, 0) = 0 ORDER BY Id);
    IF @Admin170 IS NULL
        RAISERROR('170 §4: Admin menu parent not found; the Audit log menu row was not added.', 10, 1);
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.tblMenu WHERE Route = N'/audit-log')
        INSERT INTO dbo.tblMenu (ParentId, Description, Image, FormId, MenuType, ActualId, IsAllowed, FormName, FormClass, OpenStyle, Route, Module, SortOrder)
        VALUES (@Admin170, 'Audit log', NULL, 0, 1, 0, 1, NULL, NULL, 1, N'/audit-log', 'roles',
                ISNULL((SELECT MAX(m.SortOrder) FROM dbo.tblMenu m WHERE m.ParentId = @Admin170), 0) + 1);
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_DeleteCustomer') AND name = '@UserId';  -- 1 row
--   SELECT OBJECT_ID('dbo.sp_RestoreCustomer'), OBJECT_ID('dbo.sp_PurgeCustomer');                                -- not NULL
--   SELECT Id, ParentId, Description, Route, Module FROM dbo.tblMenu WHERE Route = N'/audit-log';                -- 1 row (EPCRM)
--   Scenario (rolled back; <comp> company, <branch> an office, <admin> an admin user):
--     BEGIN TRAN;
--     EXEC dbo.sp_SaveCustomer @Id = 0, @CompId = <comp>, @BranchId = <branch>, @UserId = <admin>,
--          @Name = N'V170', @Mobile = '9000000170';                           -- 200, note the Id = <c>
--     EXEC dbo.sp_DeleteCustomer @Id = <c>, @CompId = <comp>, @UserId = <admin>;   -- 200
--     SELECT IsActive, EditBy FROM dbo.tblCustomer WHERE Id = <c>;            -- 0, <admin>
--     EXEC dbo.sp_RestoreCustomer @Id = <c>, @CompId = <comp>, @UserId = <admin>;  -- 200
--     EXEC dbo.sp_RestoreCustomer @Id = <c>, @CompId = <comp>, @UserId = <admin>;  -- 404 (not deleted)
--     EXEC dbo.sp_PurgeCustomer  @Id = <c>, @CompId = <comp>;                 -- 404 (active)
--     EXEC dbo.sp_DeleteCustomer @Id = <c>, @CompId = <comp>, @UserId = <admin>;   -- 200
--     EXEC dbo.sp_PurgeCustomer  @Id = <c>, @CompId = <comp>;                 -- 200 'Customer deleted forever'
--     ROLLBACK;
-- ===========================================================================
