-- ===========================================================================
-- 162 — shop-floor foundation: office kind / PIN / stock code, brand lookup,
--       product MRP / incentive / brand, unique model number, price log.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §2, §4 (as
--       amended by §16). Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I):
--   Apply to EPCRM first; other client databases only after EPCRM is signed off.
--   Order: 162 -> 163 -> 164 -> 165 (-> 166 on EPCRM only).
--   e.g.  sqlcmd -I -S <server> -d EPCRM -i 162_shop_floor_foundation.sql
--   Later (after sign-off): TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM, SolarTest.
--
-- Altered objects, each copied from its live definition (2026-12-01), which
-- was byte-identical (MD5 of sys.sql_modules.definition) in all seven client
-- databases (EPCRM, TestCRM, eCRM+, SolarCRM, OSG, MLSSCRM, SolarTest):
--   sp_SaveBranch, sp_FetchBranches, sp_SaveProduct, sp_FetchProducts.
-- Changed lines carry "-- 162". Apply before the backend deploy that sends the
-- new parameters (old callers keep working: every new parameter has a default).
--
-- Decisions:
--   * tblProductPriceLog is created HERE (not in 163) because sp_SaveProduct,
--     altered here, writes it. Writers: sp_SaveProduct and sp_ImportProducts (163).
--   * Brand = tblLookup Kind 'brand'. No schema change: no CHECK constraint and
--     no procedure restricts lookup kinds (sp_SaveLookup takes any Kind); the
--     backend's allowed-kind list is code. No brand rows are seeded here.
--   * tblBranch.Address: no index, no computed column, no schema-bound object
--     references it in any of the seven DBs, so the widen is a plain ALTER.
--   * Kind is a tag; access (fn_Access*, fn_Visible*) never reads it.
--   * sp_SaveBranch @Kind / @Pincode / @StockCode: NULL leaves the column as it
--     is (the @CommissionDueOn precedent, so an older caller never wipes them);
--     an empty string clears Pincode / StockCode. Lat/long stay out of the
--     save until PIN routing (feature 5); sp_FetchBranches returns them.
--
-- Idempotent: columns / constraints / indexes guarded, procs CREATE OR ALTER.
-- The first batch stops the whole script (nothing changed) when duplicate
-- active model numbers exist, listing them.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- §0 guard: duplicate active model numbers would make the unique index fail midway.
DECLARE @dups162 NVARCHAR(MAX) =
    (SELECT STRING_AGG(CAST(CONCAT('CompId ', CompId, ' code ', Code, ' x', n) AS NVARCHAR(MAX)), N'; ')
     FROM (SELECT CompId, Code, COUNT(*) AS n FROM dbo.tblProduct
           WHERE Code IS NOT NULL AND IsActive = 1 GROUP BY CompId, Code HAVING COUNT(*) > 1) d);
IF @dups162 IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_tblProduct_CompId_Code' AND object_id = OBJECT_ID('dbo.tblProduct'))
BEGIN
    DECLARE @msg162 NVARCHAR(1800) = LEFT(@dups162, 1500);
    RAISERROR('162: duplicate active model numbers: %s. Rename or deactivate the extra products, then re-run. Nothing was changed.', 16, 1, @msg162);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 offices
-- ===========================================================================
IF COL_LENGTH('dbo.tblBranch', 'Kind') IS NULL
    ALTER TABLE dbo.tblBranch ADD Kind VARCHAR(10) NOT NULL CONSTRAINT DF_tblBranch_Kind DEFAULT ('office') WITH VALUES;
IF COL_LENGTH('dbo.tblBranch', 'Pincode') IS NULL
    ALTER TABLE dbo.tblBranch ADD Pincode VARCHAR(6) NULL;
IF COL_LENGTH('dbo.tblBranch', 'StockCode') IS NULL
    ALTER TABLE dbo.tblBranch ADD StockCode VARCHAR(30) NULL;   -- the column header this office has in the stock sheet
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tblBranch') AND name = 'Address'
           AND (TYPE_NAME(user_type_id) <> 'nvarchar' OR max_length < 600))
    ALTER TABLE dbo.tblBranch ALTER COLUMN Address NVARCHAR(300) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tblBranch_Kind')
    ALTER TABLE dbo.tblBranch ADD CONSTRAINT CK_tblBranch_Kind CHECK (Kind IN ('office', 'store', 'godown'));
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tblBranch_Pincode')
    ALTER TABLE dbo.tblBranch ADD CONSTRAINT CK_tblBranch_Pincode
        CHECK (Pincode IS NULL OR Pincode LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_tblBranch_StockCode' AND object_id = OBJECT_ID('dbo.tblBranch'))
    CREATE UNIQUE INDEX UX_tblBranch_StockCode ON dbo.tblBranch (StockCode) WHERE StockCode IS NOT NULL;
GO

-- ---------------------------------------------------------------------------
-- 162: dbo.sp_SaveBranch from its live definition. + @Kind, @Pincode, @StockCode
--      (NULL leaves the column; '' clears Pincode / StockCode); @Address widened.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveBranch
    @Id         BIGINT       = 0,
    @BranchName VARCHAR(50),
    @ParentId   BIGINT       = NULL,
    @Address    NVARCHAR(300) = NULL,  -- 162: was VARCHAR(50)
    @IsActive   BIT          = 1,
    @CompId     BIGINT,
    @Kind       VARCHAR(10)  = NULL,   -- 162: office | store | godown; NULL leaves it ('office' on insert)
    @Pincode    VARCHAR(6)   = NULL,   -- 162: NULL leaves it, '' clears
    @StockCode  VARCHAR(30)  = NULL    -- 162: NULL leaves it, '' clears; stored trimmed + upper-case
AS
BEGIN
    SET NOCOUNT ON;
    SET @Id = ISNULL(@Id, 0);
    SET @BranchName = NULLIF(LTRIM(RTRIM(@BranchName)), '');
    IF @ParentId <= 0 SET @ParentId = NULL;
    SET @Kind      = NULLIF(LTRIM(RTRIM(@Kind)), '');                 -- 162
    SET @Pincode   = LTRIM(RTRIM(@Pincode));                          -- 162 ('' kept: it means clear)
    SET @StockCode = UPPER(LTRIM(RTRIM(@StockCode)));                 -- 162

    IF @BranchName IS NULL
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Office name is required' AS ResponseMess; RETURN; END
    IF @Kind IS NOT NULL AND @Kind NOT IN ('office', 'store', 'godown')                                   -- 162
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Office type must be office, store or godown' AS ResponseMess; RETURN; END
    IF @Pincode <> '' AND @Pincode NOT LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]'                            -- 162
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'PIN code must be 6 digits' AS ResponseMess; RETURN; END
    IF @StockCode <> '' AND EXISTS (SELECT 1 FROM dbo.tblBranch WHERE StockCode = @StockCode AND Id <> @Id)  -- 162
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Another office already has this stock code' AS ResponseMess; RETURN; END
    IF @Id > 0 AND NOT EXISTS (SELECT 1 FROM dbo.tblBranch WHERE Id = @Id)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Office not found' AS ResponseMess; RETURN; END
    IF @ParentId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.tblBranch WHERE Id = @ParentId)
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Parent office not found' AS ResponseMess; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.tblBranch WHERE BranchName = @BranchName AND Id <> @Id)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Another office already has this name' AS ResponseMess; RETURN; END

    -- No loops: walk up from the new parent; meeting @Id means it would sit under itself.
    IF @Id > 0 AND @ParentId IS NOT NULL
    BEGIN
        DECLARE @cur BIGINT = @ParentId, @hops INT = 0;
        WHILE @cur IS NOT NULL AND @hops < 32
        BEGIN
            IF @cur = @Id
            BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'An office cannot sit under itself or one of its own offices' AS ResponseMess; RETURN; END
            SET @cur = (SELECT ParentId FROM dbo.tblBranch WHERE Id = @cur);
            SET @hops += 1;
        END
    END

    IF @Id > 0 AND @IsActive = 0
       AND EXISTS (SELECT 1 FROM dbo.tblUser WHERE BranchId = @Id AND CompId = @CompId AND IsActive = 1)
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Move or deactivate the people in this office first' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRAN;
        IF @Id > 0
            UPDATE dbo.tblBranch SET BranchName = @BranchName, ParentId = @ParentId,
                   Address = @Address, IsActive = ISNULL(@IsActive, 1),
                   Kind      = ISNULL(@Kind, Kind),                                               -- 162
                   Pincode   = CASE WHEN @Pincode IS NULL THEN Pincode ELSE NULLIF(@Pincode, '') END,       -- 162
                   StockCode = CASE WHEN @StockCode IS NULL THEN StockCode ELSE NULLIF(@StockCode, '') END  -- 162
            WHERE Id = @Id;
        ELSE
        BEGIN
            -- tblBranch.Id is not an identity column.
            SELECT @Id = ISNULL(MAX(Id), 0) + 1 FROM dbo.tblBranch WITH (UPDLOCK, HOLDLOCK);
            INSERT INTO dbo.tblBranch (Id, BranchName, Address, ParentId, IsActive, Kind, Pincode, StockCode)   -- 162
            VALUES (@Id, @BranchName, @Address, @ParentId, 1, ISNULL(@Kind, 'office'), NULLIF(@Pincode, ''), NULLIF(@StockCode, ''));
        END
        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Office saved' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT @Id AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ---------------------------------------------------------------------------
-- 162: dbo.sp_FetchBranches from its live definition. + Kind, Pincode, StockCode,
--      Latitude, Longitude (appended; existing columns unchanged).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_FetchBranches
AS
BEGIN
    SET NOCOUNT ON;
    SELECT b.Id, b.BranchName, b.ParentId, b.IsActive, b.Address,
           (SELECT COUNT(*) FROM dbo.tblUser u WHERE u.BranchId = b.Id AND u.IsActive = 1) AS PeopleCount,
           b.Kind, b.Pincode, b.StockCode, b.Latitude, b.Longitude   -- 162
    FROM dbo.tblBranch b
    WHERE b.Id IS NOT NULL
    ORDER BY b.BranchName;
END
GO

-- ===========================================================================
-- §2 products
-- ===========================================================================
IF COL_LENGTH('dbo.tblProduct', 'MRP') IS NULL
    ALTER TABLE dbo.tblProduct ADD MRP DECIMAL(18,2) NULL;
IF COL_LENGTH('dbo.tblProduct', 'Incentive') IS NULL
    ALTER TABLE dbo.tblProduct ADD Incentive DECIMAL(18,2) NULL;   -- fixed payout per unit sold
IF COL_LENGTH('dbo.tblProduct', 'BrandId') IS NULL
    ALTER TABLE dbo.tblProduct ADD BrandId INT NULL;               -- tblLookup Kind 'brand' (FK by convention)
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tblProduct_Money')
    ALTER TABLE dbo.tblProduct ADD CONSTRAINT CK_tblProduct_Money
        CHECK ((UnitPrice IS NULL OR UnitPrice >= 0) AND (MRP IS NULL OR MRP >= 0) AND (Incentive IS NULL OR Incentive >= 0));
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_tblProduct_CompId_Code' AND object_id = OBJECT_ID('dbo.tblProduct'))
    CREATE UNIQUE INDEX UX_tblProduct_CompId_Code ON dbo.tblProduct (CompId, Code)
        WHERE Code IS NOT NULL AND IsActive = 1;
GO

-- One row per changed price / MRP / incentive. OldValue NULL = the first value
-- (a new model, or a field set for the first time). Written only by
-- sp_SaveProduct and sp_ImportProducts (163).
IF OBJECT_ID('dbo.tblProductPriceLog', 'U') IS NULL
CREATE TABLE dbo.tblProductPriceLog (
    Id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tblProductPriceLog PRIMARY KEY,
    CompId     INT            NOT NULL,
    ProductId  INT            NOT NULL,
    ImportId   INT            NULL,                 -- tblProductImport (163); NULL = a hand edit
    Field      VARCHAR(10)    NOT NULL CONSTRAINT CK_tblProductPriceLog_Field CHECK (Field IN ('price', 'mrp', 'incentive')),
    OldValue   DECIMAL(18,2)  NULL,
    NewValue   DECIMAL(18,2)  NOT NULL,
    ChangedBy  INT            NULL,
    ChangedAt  DATETIME       NOT NULL CONSTRAINT DF_tblProductPriceLog_ChangedAt DEFAULT (GETDATE())
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblProductPriceLog_Comp_At' AND object_id = OBJECT_ID('dbo.tblProductPriceLog'))
    CREATE INDEX IX_tblProductPriceLog_Comp_At ON dbo.tblProductPriceLog (CompId, ChangedAt) INCLUDE (ProductId, Field, OldValue, NewValue);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblProductPriceLog_Product' AND object_id = OBJECT_ID('dbo.tblProductPriceLog'))
    CREATE INDEX IX_tblProductPriceLog_Product ON dbo.tblProductPriceLog (CompId, ProductId, ChangedAt);
GO

-- ---------------------------------------------------------------------------
-- 162: dbo.sp_SaveProduct from its live definition. + @MRP, @Incentive, @BrandId
--      (plain columns: NULL stores NULL, like every other field here); model
--      number unique among active products (409); a price-log row per changed
--      price / MRP / incentive; the writes now run in one transaction.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveProduct
    @Id          INT = 0,
    @CompId      INT,
    @UserId      INT,
    @Name        NVARCHAR(200),
    @Code        VARCHAR(50)   = NULL,
    @CategoryId  INT           = NULL,
    @UnitPrice   DECIMAL(18,2) = NULL,
    @MarginPct   DECIMAL(5,2)  = NULL,
    @IsActive    BIT           = 1,
    @HSNCode     VARCHAR(10)   = NULL,
    @TaxPct      DECIMAL(5,2)  = NULL,
    @Unit        VARCHAR(20)   = NULL,
    @Description NVARCHAR(500) = NULL,
    @MRP         DECIMAL(18,2) = NULL,   -- 162
    @Incentive   DECIMAL(18,2) = NULL,   -- 162
    @BrandId     INT           = NULL    -- 162: tblLookup Kind 'brand'
AS
BEGIN
    SET NOCOUNT ON;

    IF @CompId IS NULL OR @CompId <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId is required' AS ResponseMess; RETURN; END
    IF @Name IS NULL OR LTRIM(RTRIM(@Name)) = ''
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Name is required' AS ResponseMess; RETURN; END
    IF @MarginPct IS NOT NULL AND (@MarginPct < 0 OR @MarginPct > 100)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Margin must be between 0 and 100' AS ResponseMess; RETURN; END
    IF @TaxPct IS NOT NULL AND (@TaxPct < 0 OR @TaxPct > 100)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'GST % must be between 0 and 100' AS ResponseMess; RETURN; END
    IF @UnitPrice IS NOT NULL AND @UnitPrice < 0
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Price cannot be negative' AS ResponseMess; RETURN; END
    IF (@MRP IS NOT NULL AND @MRP < 0) OR (@Incentive IS NOT NULL AND @Incentive < 0)   -- 162
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'MRP and incentive cannot be negative' AS ResponseMess; RETURN; END
    IF (@Code IS NOT NULL AND LTRIM(RTRIM(@Code)) = '') SET @Code = NULL;
    SET @HSNCode     = NULLIF(LTRIM(RTRIM(@HSNCode)), '');
    SET @Unit        = NULLIF(LTRIM(RTRIM(@Unit)), '');
    SET @Description = NULLIF(LTRIM(RTRIM(@Description)), N'');
    IF @BrandId <= 0 SET @BrandId = NULL;                                                 -- 162
    IF @CategoryId IS NOT NULL AND @CategoryId > 0
       AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id=@CategoryId AND CompId=@CompId AND Kind='product_category')
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid category' AS ResponseMess; RETURN; END
    IF @BrandId IS NOT NULL                                                                -- 162
       AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id=@BrandId AND CompId=@CompId AND Kind='brand')
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid brand' AS ResponseMess; RETURN; END

    IF EXISTS (SELECT 1 FROM dbo.tblProduct WHERE CompId=@CompId AND Name=@Name AND IsActive=1 AND Id<>ISNULL(@Id,0))
    BEGIN SELECT ISNULL(@Id,0) AS Id, 409 AS ResponseCode, 'A product with this name already exists' AS ResponseMess; RETURN; END
    IF @Code IS NOT NULL AND ISNULL(@IsActive, 1) = 1                                       -- 162
       AND EXISTS (SELECT 1 FROM dbo.tblProduct WHERE CompId=@CompId AND Code=@Code AND IsActive=1 AND Id<>ISNULL(@Id,0))
    BEGIN SELECT ISNULL(@Id,0) AS Id, 409 AS ResponseCode, 'Another product already has this model number' AS ResponseMess; RETURN; END

    IF ISNULL(@Id,0) > 0 AND NOT EXISTS (SELECT 1 FROM dbo.tblProduct WHERE Id=@Id AND CompId=@CompId)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Product not found' AS ResponseMess; RETURN; END

    BEGIN TRY                                                                               -- 162
        BEGIN TRAN;
        DECLARE @Old TABLE (UnitPrice DECIMAL(18,2), MRP DECIMAL(18,2), Incentive DECIMAL(18,2));   -- 162
        DECLARE @Msg VARCHAR(100);

        IF ISNULL(@Id,0) = 0
        BEGIN
            INSERT INTO dbo.tblProduct (CompId, Name, Code, CategoryId, UnitPrice, MarginPct, IsActive,
                                        HSNCode, TaxPct, Unit, Description, CreatedBy, EditBy,
                                        MRP, Incentive, BrandId)                                     -- 162
            VALUES (@CompId, @Name, @Code, @CategoryId, @UnitPrice, @MarginPct, ISNULL(@IsActive,1),
                    @HSNCode, @TaxPct, @Unit, @Description, @UserId, @UserId,
                    @MRP, @Incentive, @BrandId);                                                     -- 162
            SET @Id = CAST(SCOPE_IDENTITY() AS INT);
            INSERT INTO @Old VALUES (NULL, NULL, NULL);                                              -- 162
            SET @Msg = 'Product created successfully';
        END
        ELSE
        BEGIN
            INSERT INTO @Old SELECT UnitPrice, MRP, Incentive FROM dbo.tblProduct WITH (UPDLOCK) WHERE Id=@Id AND CompId=@CompId;   -- 162
            UPDATE dbo.tblProduct
            SET Name=@Name, Code=@Code, CategoryId=@CategoryId, UnitPrice=@UnitPrice,
                MarginPct=@MarginPct, IsActive=ISNULL(@IsActive,1),
                HSNCode=@HSNCode, TaxPct=@TaxPct, Unit=@Unit, Description=@Description,
                MRP=@MRP, Incentive=@Incentive, BrandId=@BrandId,                                    -- 162
                EditBy=@UserId, UpdatedAt=GETDATE()
            WHERE Id=@Id AND CompId=@CompId;
            SET @Msg = 'Product updated successfully';
        END

        -- 162: price log — a row per field whose new value is set and differs (clearing logs nothing).
        INSERT INTO dbo.tblProductPriceLog (CompId, ProductId, ImportId, Field, OldValue, NewValue, ChangedBy)
        SELECT @CompId, @Id, NULL, v.Field, v.OldValue, v.NewValue, @UserId
        FROM @Old o
        CROSS APPLY (VALUES ('price', o.UnitPrice, @UnitPrice), ('mrp', o.MRP, @MRP), ('incentive', o.Incentive, @Incentive)) v (Field, OldValue, NewValue)
        WHERE v.NewValue IS NOT NULL AND (v.OldValue IS NULL OR v.OldValue <> v.NewValue);

        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, @Msg AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        IF ERROR_NUMBER() IN (2601, 2627)
            SELECT ISNULL(@Id,0) AS Id, 409 AS ResponseCode, 'Another product already has this name or model number' AS ResponseMess;
        ELSE
            SELECT ISNULL(@Id,0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ---------------------------------------------------------------------------
-- 162: dbo.sp_FetchProducts from its live definition. + MRP, Incentive, BrandId,
--      BrandName, TotalStock (sum of tblStock.Qty; 0 before 163 / without stock rows).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_FetchProducts
    @CompId     INT,
    @PageNumber INT = 1,
    @PageSize   INT = 25,
    @SearchTerm NVARCHAR(200) = NULL,
    @CategoryId INT = NULL,
    @IsActive   BIT = 1          -- NULL = all
AS
BEGIN
    SET NOCOUNT ON;
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber,1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize,25) < 1 THEN 25 ELSE @PageSize END;
    IF @SearchTerm IS NOT NULL AND LTRIM(RTRIM(@SearchTerm)) = '' SET @SearchTerm = NULL;

    DECLARE @Page TABLE (Id INT, Total INT);
    INSERT INTO @Page (Id, Total)
    SELECT p.Id, COUNT(*) OVER ()
    FROM dbo.tblProduct p
    WHERE p.CompId = @CompId
      AND (@IsActive IS NULL OR p.IsActive = @IsActive)
      AND (@CategoryId IS NULL OR p.CategoryId = @CategoryId)
      AND (@SearchTerm IS NULL OR p.Name LIKE '%' + @SearchTerm + '%' OR p.Code LIKE '%' + @SearchTerm + '%')
    ORDER BY p.Name
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    SELECT p.Id, p.CompId, p.Name, p.Code, p.CategoryId, c.Value AS CategoryName,
           p.UnitPrice, p.MarginPct, p.IsActive,
           p.HSNCode, p.TaxPct, p.Unit, p.Description,
           p.CreatedBy, p.CreatedAt, p.EditBy, p.UpdatedAt,
           p.MRP, p.Incentive, p.BrandId, br.Value AS BrandName,                           -- 162
           ISNULL(st.TotalStock, 0) AS TotalStock,                                         -- 162
           200 AS ResponseCode, 'Products retrieved successfully' AS ResponseMess
    FROM @Page x
    JOIN dbo.tblProduct p ON p.Id = x.Id
    LEFT JOIN dbo.tblLookup c ON c.Id = p.CategoryId
    LEFT JOIN dbo.tblLookup br ON br.Id = p.BrandId AND br.CompId = p.CompId               -- 162
    OUTER APPLY (SELECT SUM(s.Qty) AS TotalStock FROM dbo.tblStock s                        -- 162
                 WHERE s.CompId = p.CompId AND s.ProductId = p.Id) st
    ORDER BY p.Name;

    DECLARE @Total INT = ISNULL((SELECT MAX(Total) FROM @Page), 0);
    IF @Total = 0
        SELECT @Total = COUNT(*) FROM dbo.tblProduct p
        WHERE p.CompId = @CompId
          AND (@IsActive IS NULL OR p.IsActive = @IsActive)
          AND (@CategoryId IS NULL OR p.CategoryId = @CategoryId)
          AND (@SearchTerm IS NULL OR p.Name LIKE '%' + @SearchTerm + '%' OR p.Code LIKE '%' + @SearchTerm + '%');

    SELECT @Total AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages,
           @PageNumber AS CurrentPage, @PageSize AS PageSize;
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT COL_LENGTH('dbo.tblBranch','Kind') k, COL_LENGTH('dbo.tblBranch','Pincode') p,
--          COL_LENGTH('dbo.tblBranch','StockCode') s, COL_LENGTH('dbo.tblBranch','Address') a,   -- a = 600
--          COL_LENGTH('dbo.tblProduct','MRP') m, COL_LENGTH('dbo.tblProduct','Incentive') i, COL_LENGTH('dbo.tblProduct','BrandId') b;
--   SELECT Kind, COUNT(*) FROM dbo.tblBranch GROUP BY Kind;                       -- every row 'office'
--   SELECT name FROM sys.indexes WHERE name IN ('UX_tblProduct_CompId_Code','UX_tblBranch_StockCode');   -- 2 rows
--   SELECT name FROM sys.check_constraints WHERE name IN ('CK_tblBranch_Kind','CK_tblBranch_Pincode','CK_tblProduct_Money');  -- 3
--   SELECT OBJECT_ID('dbo.tblProductPriceLog');                                   -- not NULL
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveBranch') AND name IN ('@Kind','@Pincode','@StockCode');   -- 3
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveProduct') AND name IN ('@MRP','@Incentive','@BrandId');   -- 3
--   EXEC dbo.sp_FetchBranches;                                                    -- ends with Kind, Pincode, StockCode, Latitude, Longitude
--   (sp_FetchProducts reads tblStock, created in 163: run it after 163.)
--   Price log scenario (rolled back):
--     BEGIN TRAN;
--     DECLARE @p INT = (SELECT TOP 1 Id FROM dbo.tblProduct WHERE CompId = <comp> AND IsActive = 1);
--     DECLARE @n NVARCHAR(200), @c VARCHAR(50), @u DECIMAL(18,2);
--     SELECT @n = Name, @c = Code, @u = ISNULL(UnitPrice, 0) + 100 FROM dbo.tblProduct WHERE Id = @p;
--     EXEC dbo.sp_SaveProduct @Id = @p, @CompId = <comp>, @UserId = <admin>, @Name = @n, @Code = @c, @UnitPrice = @u, @MRP = 999;
--     SELECT Field, OldValue, NewValue FROM dbo.tblProductPriceLog WHERE ProductId = @p;   -- price + mrp rows
--     EXEC dbo.sp_SaveProduct @Id = @p, @CompId = <comp>, @UserId = <admin>, @Name = @n, @Code = @c, @UnitPrice = @u, @MRP = 999;
--     SELECT COUNT(*) FROM dbo.tblProductPriceLog WHERE ProductId = @p;                    -- unchanged (same values log nothing)
--     ROLLBACK;
-- ===========================================================================
