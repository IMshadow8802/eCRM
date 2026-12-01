-- ===========================================================================
-- 167 — shop-floor fixes after the Phase 1 browser review (2026-12-02):
--       price changes say "new" only for a model that save/import created,
--       and the price-list import takes Brand and Category columns.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md (review fixes W4, W5).
--       Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 162-166:
--   Apply to EPCRM first; other client databases only after EPCRM is signed off.
--   e.g.  sqlcmd -I -S <server> -d EPCRM -i 167_shop_floor_fixes.sql
--
-- Changed objects:
--   tblProductPriceLog  + IsNew BIT NOT NULL DEFAULT 0, backfilled once (§1)
--   sp_ImportProducts   + Brand / Category per row, RS4 unknown categories, IsNew
--   sp_SaveProduct      IsNew on the log row of a created product
--   sp_FetchPriceChanges Kind new = IsNew 1; new Kind 'set' = OldValue NULL, IsNew 0
-- The three procedures are copied from their live EPCRM definitions
-- (sys.sql_modules, 2026-12-02); changed lines carry "-- 167".
--
-- Rules carried here:
--   * Kind is derived on read: new (IsNew = 1) · set (first value, OldValue NULL)
--     · drop · increase. A new model has exactly ONE new row (price, else MRP,
--     else incentive); its other first values are 'set' and show under All only.
--   * IsNew is written only by sp_ImportProducts and sp_SaveProduct, and only
--     when the same call created the product.
--   * Import: a blank Brand / Category cell leaves the stored value. A brand
--     name not yet a lookup becomes one (Kind 'brand', one per name whatever its
--     case); a category is never created: unknown names come back in RS4 and the
--     row's prices and stock still save. Replaying a chunk creates nothing twice.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.tblProductPriceLog', 'U') IS NULL OR OBJECT_ID('dbo.sp_ImportProducts') IS NULL
BEGIN
    RAISERROR('167: apply 162-163 first (tblProductPriceLog / sp_ImportProducts missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 tblProductPriceLog.IsNew + one-time backfill
-- ===========================================================================
IF COL_LENGTH('dbo.tblProductPriceLog', 'IsNew') IS NULL
    ALTER TABLE dbo.tblProductPriceLog ADD IsNew BIT NOT NULL CONSTRAINT DF_tblProductPriceLog_IsNew DEFAULT (0);
GO

-- Backfill: a product created by an import or a save logged its first values in
-- the same transaction, so within seconds of its CreatedAt. One row per such
-- product (price, else MRP, else incentive). Products that already have an
-- IsNew row are left alone, so a second run changes nothing.
;WITH c AS (
    SELECT l.Id,
           ROW_NUMBER() OVER (PARTITION BY l.ProductId
                              ORDER BY CASE l.Field WHEN 'price' THEN 1 WHEN 'mrp' THEN 2 ELSE 3 END, l.Id) AS rn
    FROM dbo.tblProductPriceLog l
    JOIN dbo.tblProduct p ON p.Id = l.ProductId AND p.CompId = l.CompId
    WHERE l.OldValue IS NULL
      AND ABS(DATEDIFF(SECOND, p.CreatedAt, l.ChangedAt)) <= 5
      AND NOT EXISTS (SELECT 1 FROM dbo.tblProductPriceLog x WHERE x.ProductId = l.ProductId AND x.IsNew = 1)
)
UPDATE l SET IsNew = 1
FROM dbo.tblProductPriceLog l JOIN c ON c.Id = l.Id
WHERE c.rn = 1;
GO

-- ===========================================================================
-- §2 sp_ImportProducts
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_ImportProducts: one chunk (<= 500 rows) of the sheet, one transaction.
--   @RowsJson = [{"RowNo":1,"Code":"UA55DU7700","Name":"...","Price":41990,
--                 "MRP":52900,"Incentive":500,"Stock":{"ROHINI":3,"GODOWN1":40}}, ...]
--   167: + "Brand", "Category" (names, optional). Brand matches an active
--   tblLookup Kind 'brand' by name (case-insensitive) and is created when
--   missing; Category matches Kind 'product_category' the same way and is never
--   created: an unknown one leaves the column and is listed in RS4. A blank
--   cell leaves the stored brand / category. The one log row of a new model
--   (price, else MRP, else incentive) carries IsNew = 1.
--   Code required (trimmed, upper-cased). Name/Price/MRP/Incentive/Stock optional;
--   a missing or null value leaves the stored one. Existing model = active
--   product with that Code; its Name is never changed by an import. New model:
--   Name = sheet name, else the Code.
--   RS1 status row (+ chunk counts), RS2 skipped rows, RS3 unknown stock codes,
--   RS4 unknown categories (167: Category, Rows).
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_ImportProducts
    @CompId   INT,
    @UserId   INT,
    @ImportId INT,
    @RowsJson NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Rows INT;

    IF ISNULL(@CompId, 0) <= 0 OR ISNULL(@UserId, 0) <= 0
    BEGIN SELECT ISNULL(@ImportId, 0) AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess,
                 0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.tblProductImport WHERE Id = @ImportId AND CompId = @CompId)
    BEGIN SELECT ISNULL(@ImportId, 0) AS Id, 404 AS ResponseCode, 'Import not found' AS ResponseMess,
                 0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.tblProductImport WHERE Id = @ImportId AND CompId = @CompId AND FinishedAt IS NOT NULL)
    BEGIN SELECT @ImportId AS Id, 409 AS ResponseCode, 'This import is already finished' AS ResponseMess,
                 0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped; RETURN; END
    IF @RowsJson IS NULL OR ISJSON(@RowsJson) = 0 OR LEFT(LTRIM(@RowsJson), 1) <> N'['
    BEGIN SELECT @ImportId AS Id, 400 AS ResponseCode, 'Rows must be a JSON array' AS ResponseMess,
                 0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped; RETURN; END
    SELECT @Rows = COUNT(*) FROM OPENJSON(@RowsJson);
    IF @Rows > 500
    BEGIN SELECT @ImportId AS Id, 400 AS ResponseCode, 'At most 500 rows per chunk' AS ResponseMess,
                 0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped; RETURN; END

    -- Typed rows. Numbers are read as text and converted, so a bad cell skips its row, not the chunk.
    DECLARE @R TABLE (
        RowNo INT NOT NULL, Code VARCHAR(50) NULL, Name NVARCHAR(200) NULL,
        Price DECIMAL(18,2) NULL, MRP DECIMAL(18,2) NULL, Incentive DECIMAL(18,2) NULL,
        Stock NVARCHAR(MAX) NULL, Reason VARCHAR(20) NULL, ProductId INT NULL, IsNew BIT NOT NULL DEFAULT 0,
        BrandName NVARCHAR(200) NULL, CategoryName NVARCHAR(200) NULL, BrandId INT NULL, CategoryId INT NULL);   -- 167
    INSERT INTO @R (RowNo, Code, Name, Price, MRP, Incentive, Stock, Reason, BrandName, CategoryName)   -- 167
    SELECT ISNULL(TRY_CONVERT(INT, j.RowNo), CAST(o.[key] AS INT) + 1),
           NULLIF(UPPER(LTRIM(RTRIM(j.Code))), ''),
           NULLIF(LTRIM(RTRIM(j.Name)), N''),
           TRY_CONVERT(DECIMAL(18,2), j.Price), TRY_CONVERT(DECIMAL(18,2), j.MRP), TRY_CONVERT(DECIMAL(18,2), j.Incentive),
           CASE WHEN ISJSON(j.Stock) = 1 THEN j.Stock END,
           CASE WHEN NULLIF(LTRIM(RTRIM(j.Code)), '') IS NULL THEN 'no_code'
                WHEN LEN(LTRIM(RTRIM(j.Code))) > 50 THEN 'bad_code'
                WHEN (j.Price IS NOT NULL AND (TRY_CONVERT(DECIMAL(18,2), j.Price) IS NULL OR TRY_CONVERT(DECIMAL(18,2), j.Price) < 0))
                  OR (j.MRP IS NOT NULL AND (TRY_CONVERT(DECIMAL(18,2), j.MRP) IS NULL OR TRY_CONVERT(DECIMAL(18,2), j.MRP) < 0))
                  OR (j.Incentive IS NOT NULL AND (TRY_CONVERT(DECIMAL(18,2), j.Incentive) IS NULL OR TRY_CONVERT(DECIMAL(18,2), j.Incentive) < 0))
                     THEN 'bad_number' END,
           LEFT(NULLIF(LTRIM(RTRIM(j.Brand)), N''), 200), LEFT(NULLIF(LTRIM(RTRIM(j.Category)), N''), 200)   -- 167
    FROM OPENJSON(@RowsJson) o
    CROSS APPLY OPENJSON(o.[value]) WITH (
        RowNo     NVARCHAR(20)   '$.RowNo',
        Code      NVARCHAR(200)  '$.Code',
        Name      NVARCHAR(400)  '$.Name',
        Price     NVARCHAR(50)   '$.Price',
        MRP       NVARCHAR(50)   '$.MRP',
        Incentive NVARCHAR(50)   '$.Incentive',
        Stock     NVARCHAR(MAX)  '$.Stock' AS JSON,
        Brand     NVARCHAR(400)  '$.Brand',      -- 167
        Category  NVARCHAR(400)  '$.Category') j; -- 167

    -- The same code twice in one chunk: the last row wins, earlier ones are 'repeated'.
    ;WITH d AS (SELECT Reason, ROW_NUMBER() OVER (PARTITION BY Code ORDER BY RowNo DESC) AS rn FROM @R WHERE Reason IS NULL)
    UPDATE d SET Reason = 'repeated' WHERE rn > 1;

    BEGIN TRY
        BEGIN TRAN;
        DECLARE @lock INT, @res NVARCHAR(100) = CONCAT(N'productImport:', @CompId);
        EXEC @lock = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
        IF @lock < 0
        BEGIN
            ROLLBACK;
            SELECT @ImportId AS Id, 409 AS ResponseCode, 'Another import is running — try again in a moment' AS ResponseMess,
                   0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped;
            RETURN;
        END

        UPDATE r SET ProductId = p.Id
        FROM @R r JOIN dbo.tblProduct p WITH (UPDLOCK) ON p.CompId = @CompId AND p.Code = r.Code AND p.IsActive = 1
        WHERE r.Reason IS NULL;

        UPDATE @R SET IsNew = 1, Name = ISNULL(Name, CAST(Code AS NVARCHAR(200))) WHERE Reason IS NULL AND ProductId IS NULL;
        -- a new model may not take the name of another active product (UX_tblProduct_CompId_Name), nor of another new row
        UPDATE r SET Reason = 'name_taken'
        FROM @R r
        WHERE r.IsNew = 1 AND r.Reason IS NULL
          AND (   EXISTS (SELECT 1 FROM dbo.tblProduct p WHERE p.CompId = @CompId AND p.IsActive = 1 AND p.Name = r.Name)
               OR EXISTS (SELECT 1 FROM @R r2 WHERE r2.IsNew = 1 AND r2.Reason IS NULL AND r2.Name = r.Name AND r2.RowNo < r.RowNo));

        -- 167: brands by name, created when missing (one per name, whatever its case); categories by name, never created
        INSERT INTO dbo.tblLookup (CompId, Kind, Value, SortOrder)
        SELECT @CompId, 'brand', n.BrandName,
               ISNULL((SELECT MAX(SortOrder) FROM dbo.tblLookup WHERE CompId = @CompId AND Kind = 'brand'), 0) + ROW_NUMBER() OVER (ORDER BY n.BrandName)
        FROM (SELECT MIN(BrandName) AS BrandName FROM @R WHERE Reason IS NULL AND BrandName IS NOT NULL GROUP BY UPPER(BrandName)) n
        WHERE NOT EXISTS (SELECT 1 FROM dbo.tblLookup l WHERE l.CompId = @CompId AND l.Kind = 'brand' AND l.IsActive = 1 AND UPPER(l.Value) = UPPER(n.BrandName));
        UPDATE r SET BrandId = (SELECT TOP (1) l.Id FROM dbo.tblLookup l
                                WHERE l.CompId = @CompId AND l.Kind = 'brand' AND l.IsActive = 1 AND UPPER(l.Value) = UPPER(r.BrandName) ORDER BY l.Id),
                     CategoryId = (SELECT TOP (1) l.Id FROM dbo.tblLookup l
                                   WHERE l.CompId = @CompId AND l.Kind = 'product_category' AND l.IsActive = 1 AND UPPER(l.Value) = UPPER(r.CategoryName) ORDER BY l.Id)
        FROM @R r WHERE r.Reason IS NULL;

        DECLARE @Log INT = 0, @New INT = 0, @Stk INT = 0;

        -- existing models: log, then update the changed fields
        INSERT INTO dbo.tblProductPriceLog (CompId, ProductId, ImportId, Field, OldValue, NewValue, ChangedBy)
        SELECT @CompId, p.Id, @ImportId, v.Field, v.OldValue, v.NewValue, @UserId
        FROM @R r
        JOIN dbo.tblProduct p ON p.Id = r.ProductId
        CROSS APPLY (VALUES ('price', p.UnitPrice, r.Price), ('mrp', p.MRP, r.MRP), ('incentive', p.Incentive, r.Incentive)) v (Field, OldValue, NewValue)
        WHERE r.Reason IS NULL AND r.IsNew = 0
          AND v.NewValue IS NOT NULL AND (v.OldValue IS NULL OR v.OldValue <> v.NewValue);
        SET @Log += @@ROWCOUNT;

        UPDATE p SET UnitPrice = ISNULL(r.Price, p.UnitPrice), MRP = ISNULL(r.MRP, p.MRP),
                     Incentive = ISNULL(r.Incentive, p.Incentive),
                     BrandId = ISNULL(r.BrandId, p.BrandId), CategoryId = ISNULL(r.CategoryId, p.CategoryId),   -- 167
                     EditBy = @UserId, UpdatedAt = GETDATE()
        FROM dbo.tblProduct p JOIN @R r ON r.ProductId = p.Id
        WHERE r.Reason IS NULL AND r.IsNew = 0
          AND (   (r.Price IS NOT NULL AND (p.UnitPrice IS NULL OR p.UnitPrice <> r.Price))
               OR (r.MRP IS NOT NULL AND (p.MRP IS NULL OR p.MRP <> r.MRP))
               OR (r.Incentive IS NOT NULL AND (p.Incentive IS NULL OR p.Incentive <> r.Incentive))
               OR (r.BrandId IS NOT NULL AND (p.BrandId IS NULL OR p.BrandId <> r.BrandId))               -- 167
               OR (r.CategoryId IS NOT NULL AND (p.CategoryId IS NULL OR p.CategoryId <> r.CategoryId)));  -- 167

        -- new models
        DECLARE @Ins TABLE (Id INT NOT NULL, Code VARCHAR(50) NOT NULL);
        INSERT INTO dbo.tblProduct (CompId, Name, Code, UnitPrice, MRP, Incentive, IsActive, CreatedBy, EditBy, BrandId, CategoryId)   -- 167
        OUTPUT inserted.Id, inserted.Code INTO @Ins (Id, Code)
        SELECT @CompId, r.Name, r.Code, r.Price, r.MRP, r.Incentive, 1, @UserId, @UserId, r.BrandId, r.CategoryId
        FROM @R r WHERE r.Reason IS NULL AND r.IsNew = 1;
        SET @New = @@ROWCOUNT;
        UPDATE r SET ProductId = i.Id FROM @R r JOIN @Ins i ON i.Code = r.Code WHERE r.Reason IS NULL AND r.IsNew = 1;

        INSERT INTO dbo.tblProductPriceLog (CompId, ProductId, ImportId, Field, OldValue, NewValue, ChangedBy, IsNew)   -- 167
        SELECT @CompId, r.ProductId, @ImportId, v.Field, NULL, v.NewValue, @UserId,
               CASE WHEN ROW_NUMBER() OVER (PARTITION BY r.ProductId ORDER BY v.Ord) = 1 THEN 1 ELSE 0 END   -- 167: one New row per model
        FROM @R r
        CROSS APPLY (VALUES ('price', r.Price, 1), ('mrp', r.MRP, 2), ('incentive', r.Incentive, 3)) v (Field, NewValue, Ord)
        WHERE r.Reason IS NULL AND r.IsNew = 1 AND v.NewValue IS NOT NULL;
        SET @Log += @@ROWCOUNT;

        -- stock: one cell per (row, stock code); an unknown code or a bad quantity is reported, not fatal
        DECLARE @S TABLE (RowNo INT NOT NULL, ProductId INT NULL, StockCode NVARCHAR(200) NOT NULL, Qty DECIMAL(18,3) NULL, BranchId INT NULL);
        INSERT INTO @S (RowNo, ProductId, StockCode, Qty, BranchId)
        SELECT r.RowNo, r.ProductId, UPPER(LTRIM(RTRIM(s.[key] COLLATE DATABASE_DEFAULT))), TRY_CONVERT(DECIMAL(18,3), s.[value]),
               (SELECT CAST(b.Id AS INT) FROM dbo.tblBranch b
                WHERE b.StockCode = UPPER(LTRIM(RTRIM(s.[key] COLLATE DATABASE_DEFAULT))) AND b.IsActive = 1)   -- OPENJSON keys are BIN2
        FROM @R r CROSS APPLY OPENJSON(r.Stock) s
        WHERE r.Reason IS NULL AND r.Stock IS NOT NULL AND s.[type] IN (1, 2) AND NULLIF(LTRIM(RTRIM(s.[key])), N'') IS NOT NULL;

        UPDATE r SET Reason = 'bad_stock'      -- the row's prices were saved; its bad stock cells were not
        FROM @R r
        WHERE r.Reason IS NULL AND EXISTS (SELECT 1 FROM @S s WHERE s.RowNo = r.RowNo AND s.BranchId IS NOT NULL
                                          AND (s.Qty IS NULL OR s.Qty < 0 OR s.Qty <> FLOOR(s.Qty) OR s.Qty > 2147483647));

        MERGE dbo.tblStock WITH (HOLDLOCK) AS t
        USING (SELECT ProductId, BranchId, CAST(MAX(Qty) AS INT) AS Qty
               FROM @S
               WHERE BranchId IS NOT NULL AND ProductId IS NOT NULL
                 AND Qty IS NOT NULL AND Qty >= 0 AND Qty = FLOOR(Qty) AND Qty <= 2147483647
               GROUP BY ProductId, BranchId) s
           ON t.CompId = @CompId AND t.ProductId = s.ProductId AND t.BranchId = s.BranchId
        WHEN MATCHED AND t.Qty <> s.Qty THEN
            UPDATE SET Qty = s.Qty, UpdatedAt = GETDATE(), ImportId = @ImportId
        WHEN NOT MATCHED THEN
            INSERT (CompId, ProductId, BranchId, Qty, UpdatedAt, ImportId)
            VALUES (@CompId, s.ProductId, s.BranchId, s.Qty, GETDATE(), @ImportId);
        SET @Stk = @@ROWCOUNT;

        DECLARE @Skip INT = (SELECT COUNT(*) FROM @R WHERE Reason IS NOT NULL AND Reason <> 'bad_stock');
        UPDATE dbo.tblProductImport
           SET NewModels = NewModels + @New, PriceChanges = PriceChanges + @Log,
               StockRows = StockRows + @Stk, Skipped = Skipped + @Skip
         WHERE Id = @ImportId AND CompId = @CompId;

        COMMIT;

        SELECT @ImportId AS Id, 200 AS ResponseCode, 'Chunk imported' AS ResponseMess,
               @Rows AS Rows, @New AS NewModels, @Log AS PriceChanges, @Stk AS StockRows, @Skip AS Skipped;
        SELECT RowNo, Code, Reason FROM @R WHERE Reason IS NOT NULL ORDER BY RowNo;                 -- RS2
        SELECT StockCode, COUNT(*) AS Cells FROM @S WHERE BranchId IS NULL GROUP BY StockCode ORDER BY StockCode;   -- RS3
        SELECT MIN(CategoryName) AS Category, COUNT(*) AS Rows                                                       -- RS4 (167)
        FROM @R WHERE (Reason IS NULL OR Reason = 'bad_stock') AND CategoryName IS NOT NULL AND CategoryId IS NULL
        GROUP BY UPPER(CategoryName) ORDER BY MIN(CategoryName);
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT ISNULL(@ImportId, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess,
               0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped;
    END CATCH
END
GO

-- ===========================================================================
-- §3 sp_SaveProduct
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 162: dbo.sp_SaveProduct from its live definition. + @MRP, @Incentive, @BrandId
--      (plain columns: NULL stores NULL, like every other field here); model
--      number unique among active products (409); a price-log row per changed
--      price / MRP / incentive; the writes now run in one transaction.
-- ---------------------------------------------------------------------------
-- 167: the log row of a newly created product (price, else MRP, else incentive) carries IsNew = 1.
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
        DECLARE @Created BIT = 0;   -- 167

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
            SET @Created = 1;                                                                        -- 167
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
        INSERT INTO dbo.tblProductPriceLog (CompId, ProductId, ImportId, Field, OldValue, NewValue, ChangedBy, IsNew)   -- 167
        SELECT @CompId, @Id, NULL, v.Field, v.OldValue, v.NewValue, @UserId,
               CASE WHEN @Created = 1 AND ROW_NUMBER() OVER (ORDER BY v.Ord) = 1 THEN 1 ELSE 0 END                 -- 167
        FROM @Old o
        CROSS APPLY (VALUES ('price', o.UnitPrice, @UnitPrice, 1), ('mrp', o.MRP, @MRP, 2), ('incentive', o.Incentive, @Incentive, 3)) v (Field, OldValue, NewValue, Ord)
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

-- ===========================================================================
-- §4 sp_FetchPriceChanges
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_FetchPriceChanges: the price log, paged. @Kind drop | increase | new | set
--   (167: new = the one row of a model created by that save/import, IsNew = 1;
--   set = a first MRP / incentive / price on an existing model, or the other
--   fields of a new model: OldValue NULL, IsNew 0); NULL = all. @From / @To are days
--   (inclusive). @Field price | mrp | incentive narrows.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_FetchPriceChanges
    @CompId     INT,
    @PageNumber INT = 1,
    @PageSize   INT = 25,
    @Kind       VARCHAR(10) = NULL,
    @Field      VARCHAR(10) = NULL,
    @From       DATE = NULL,
    @To         DATE = NULL,
    @SearchTerm NVARCHAR(100) = NULL,
    @ImportId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber,1) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize,25) < 1 THEN 25 WHEN @PageSize > 500 THEN 500 ELSE @PageSize END;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), N'');
    SET @Kind  = NULLIF(@Kind, '');
    SET @Field = NULLIF(@Field, '');

    DECLARE @Page TABLE (Id INT NOT NULL, Total INT NOT NULL, Rn INT NOT NULL);
    INSERT INTO @Page (Id, Total, Rn)
    SELECT l.Id, COUNT(*) OVER (), ROW_NUMBER() OVER (ORDER BY l.ChangedAt DESC, l.Id DESC)
    FROM dbo.tblProductPriceLog l
    JOIN dbo.tblProduct p ON p.Id = l.ProductId AND p.CompId = l.CompId
    WHERE l.CompId = @CompId
      AND (@From IS NULL OR l.ChangedAt >= @From)
      AND (@To   IS NULL OR l.ChangedAt <  DATEADD(DAY, 1, CAST(@To AS DATETIME)))
      AND (@Field IS NULL OR l.Field = @Field)
      AND (@ImportId IS NULL OR l.ImportId = @ImportId)
      AND (   @Kind IS NULL
           OR (@Kind = 'new'      AND l.IsNew = 1)                          -- 167
           OR (@Kind = 'set'      AND l.IsNew = 0 AND l.OldValue IS NULL)   -- 167
           OR (@Kind = 'drop'     AND l.OldValue IS NOT NULL AND l.NewValue < l.OldValue)
           OR (@Kind = 'increase' AND l.OldValue IS NOT NULL AND l.NewValue > l.OldValue))
      AND (@SearchTerm IS NULL OR p.Code LIKE N'%' + @SearchTerm + N'%' OR p.Name LIKE N'%' + @SearchTerm + N'%')
    ORDER BY l.ChangedAt DESC, l.Id DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    SELECT l.Id, l.ProductId, p.Code, p.Name, p.BrandId, br.Value AS BrandName,
           l.Field, l.OldValue, l.NewValue,
           CAST(l.NewValue - l.OldValue AS DECIMAL(18,2)) AS Change,
           CAST(CASE WHEN l.OldValue > 0 THEN (l.NewValue - l.OldValue) * 100.0 / l.OldValue END AS DECIMAL(9,1)) AS ChangePct,
           CAST(CASE WHEN l.IsNew = 1 THEN 'new' WHEN l.OldValue IS NULL THEN 'set' WHEN l.NewValue < l.OldValue THEN 'drop' ELSE 'increase' END AS VARCHAR(10)) AS Kind,
           l.ImportId, l.ChangedBy,
           CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS ChangedByName,
           l.ChangedAt
    FROM @Page x
    JOIN dbo.tblProductPriceLog l ON l.Id = x.Id
    JOIN dbo.tblProduct p ON p.Id = l.ProductId
    LEFT JOIN dbo.tblLookup br ON br.Id = p.BrandId AND br.CompId = p.CompId
    LEFT JOIN dbo.tblUser u ON u.Id = l.ChangedBy
    ORDER BY x.Rn;

    DECLARE @Total INT = ISNULL((SELECT MAX(Total) FROM @Page), 0);
    IF @Total = 0 AND @PageNumber > 1
        SELECT @Total = COUNT(*)
        FROM dbo.tblProductPriceLog l
        JOIN dbo.tblProduct p ON p.Id = l.ProductId AND p.CompId = l.CompId
        WHERE l.CompId = @CompId
          AND (@From IS NULL OR l.ChangedAt >= @From)
          AND (@To   IS NULL OR l.ChangedAt <  DATEADD(DAY, 1, CAST(@To AS DATETIME)))
          AND (@Field IS NULL OR l.Field = @Field)
          AND (@ImportId IS NULL OR l.ImportId = @ImportId)
          AND (   @Kind IS NULL
               OR (@Kind = 'new'      AND l.IsNew = 1)                          -- 167
               OR (@Kind = 'set'      AND l.IsNew = 0 AND l.OldValue IS NULL)   -- 167
               OR (@Kind = 'drop'     AND l.OldValue IS NOT NULL AND l.NewValue < l.OldValue)
               OR (@Kind = 'increase' AND l.OldValue IS NOT NULL AND l.NewValue > l.OldValue))
          AND (@SearchTerm IS NULL OR p.Code LIKE N'%' + @SearchTerm + N'%' OR p.Name LIKE N'%' + @SearchTerm + N'%');

    SELECT @Total AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages,
           @PageNumber AS CurrentPage, @PageSize AS PageSize;
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT COL_LENGTH('dbo.tblProductPriceLog', 'IsNew');                       -- 1
--   SELECT COUNT(*) FROM dbo.tblProductPriceLog WHERE IsNew = 1;                -- 6 on EPCRM (2026-12-02)
--   SELECT ProductId FROM dbo.tblProductPriceLog WHERE IsNew = 1 GROUP BY ProductId HAVING COUNT(*) > 1;   -- none
--   EXEC dbo.sp_FetchPriceChanges @CompId = <comp>, @Kind = 'new';    -- one row per created model
--   EXEC dbo.sp_FetchPriceChanges @CompId = <comp>, @Kind = 'set';    -- first MRP / incentive rows
--   Import scenario (rolled back):
--     BEGIN TRAN;
--     DECLARE @Imp INT;
--     INSERT INTO dbo.tblProductImport (CompId, FileName, ImportedBy) VALUES (<comp>, N'V167', <user>);
--     SET @Imp = SCOPE_IDENTITY();
--     EXEC dbo.sp_ImportProducts @CompId = <comp>, @UserId = <user>, @ImportId = @Imp,
--          @RowsJson = N'[{"RowNo":1,"Code":"V167A","Price":100,"MRP":120,"Brand":"lg","Category":"tv"},
--                         {"RowNo":2,"Code":"V167B","Price":200,"Brand":"LG","Category":"Speakers"}]';
--          -- RS1 NewModels 2; RS4 one row: Speakers, 1
--     SELECT Value FROM dbo.tblLookup WHERE CompId = <comp> AND Kind = 'brand' AND Value = N'lg';   -- 1 row (created once)
--     SELECT p.Code, p.BrandId, p.CategoryId FROM dbo.tblProduct p WHERE p.Code IN ('V167A','V167B');   -- A: brand + TV; B: brand, NULL
--     SELECT Field, IsNew FROM dbo.tblProductPriceLog WHERE ImportId = @Imp ORDER BY ProductId, Field;   -- one IsNew = 1 per product (price)
--     ROLLBACK;
-- ===========================================================================
