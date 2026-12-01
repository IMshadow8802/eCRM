-- ===========================================================================
-- 167 — shop-floor fixes after the Phase 1 browser review (2026-12-02):
--       price changes say "new" only for a model that save/import created,
--       and the price-list import takes Brand and Category columns; walk-ins
--       store the sold model and never book a follow-up at midnight.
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
--   sp_SaveWalkIn       purchased: SoldProductId = ISNULL(@SoldProductId, @ProductId);
--                       first follow-up never at midnight (see rules)
--   sp_SaveDailySummary + @NotifyBody: the bell preview is the headline figures,
--                       not the start of the WhatsApp text (§7)
--   data (§6)           open follow-ups of walk-in leads due at exactly 00:00 moved
--                       to the same rule (EPCRM's seeded walk-ins)
--   tblWalkIn (§5a)     + ClientKey UNIQUEIDENTIFIER NULL, unique per (CompId, ClientKey)
--                       when set; + LeadMade BIT NOT NULL DEFAULT 0, backfilled once
--   sp_SaveWalkIn       + @ClientKey: a retried create answers the first save (F2);
--                       a void closes the lead the walk-in made while unworked (F5)
--   sp_SaveLead (§9)    Rule 3 re-homing skipped for a walk-in's lead (F6)
-- The five procedures are copied from their live EPCRM definitions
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
--   * Deploy: apply 167 before the backend that sends @NotifyBody (only
--     companies with SummaryAtMin set, i.e. EPCRM, run the nightly summary).
--   * Walk-in follow-up time: 'followup' with a date but no time (00:00) takes
--     the visit's time of day, or 11:00 when the visit was outside 10:00-21:00;
--     'considering' is due at the visit time itself (call back today).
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
-- §5a tblWalkIn + ClientKey (F2: idempotent create) and LeadMade (F5: the lead
--     this walk-in created). Before §5, which reads both.
-- ===========================================================================
IF COL_LENGTH('dbo.tblWalkIn', 'ClientKey') IS NULL
    ALTER TABLE dbo.tblWalkIn ADD ClientKey UNIQUEIDENTIFIER NULL;
IF COL_LENGTH('dbo.tblWalkIn', 'LeadMade') IS NULL
    ALTER TABLE dbo.tblWalkIn ADD LeadMade BIT NOT NULL CONSTRAINT DF_tblWalkIn_LeadMade DEFAULT (0);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.tblWalkIn') AND name = 'UX_tblWalkIn_ClientKey')
    CREATE UNIQUE INDEX UX_tblWalkIn_ClientKey ON dbo.tblWalkIn (CompId, ClientKey) WHERE ClientKey IS NOT NULL;
GO
-- Backfill LeadMade once: sp_SaveLead @WalkInId inserted a walk-in source lead in
-- the walk-in's own save (create, or the edit that moved it off browsing), so
-- within seconds of the walk-in's CreatedAt / UpdatedAt. A linked older lead is
-- not matched. Only rows still 0 are touched, so a second run changes nothing.
UPDATE w SET LeadMade = 1
FROM dbo.tblWalkIn w
JOIN dbo.tblLeads l ON l.Id = w.LeadId AND l.CompId = w.CompId
JOIN dbo.tblLookup src ON src.Id = l.SourceId AND src.Kind = 'lead_source' AND src.Code = 'walkin'
WHERE w.LeadMade = 0
  AND (ABS(DATEDIFF(SECOND, w.CreatedAt, l.CreatedAt)) <= 5
       OR (w.UpdatedAt IS NOT NULL AND ABS(DATEDIFF(SECOND, w.UpdatedAt, l.CreatedAt)) <= 5));
PRINT CONCAT('167 §5a: walk-ins marked LeadMade: ', @@ROWCOUNT);
GO

-- ===========================================================================
-- §5 sp_SaveWalkIn
-- ===========================================================================
-- ===========================================================================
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
-- §6 data: open follow-ups of walk-in leads booked at midnight (seeded rows,
--    phone saves before this script). Same rule as §5; only rows still at
--    exactly 00:00:00, so a second run changes nothing.
-- ===========================================================================
DECLARE @Fix167 TABLE (FollowUpId INT NOT NULL PRIMARY KEY, LeadId INT NOT NULL, OldDue DATETIME NOT NULL, NewDue DATETIME NOT NULL);
INSERT INTO @Fix167 (FollowUpId, LeadId, OldDue, NewDue)
SELECT f.Id, f.LeadId, f.DueAt,
       CASE WHEN w.Outcome = 'considering' AND CAST(f.DueAt AS DATE) = CAST(w.VisitAt AS DATE) THEN w.VisitAt
            ELSE DATEADD(MINUTE, CASE WHEN m.VisitMin BETWEEN 600 AND 1260 THEN m.VisitMin ELSE 660 END, f.DueAt) END
FROM dbo.tblFollowUp f
JOIN dbo.tblWalkIn w ON w.LeadId = f.LeadId AND w.CompId = f.CompId
CROSS APPLY (SELECT DATEDIFF(MINUTE, CAST(CAST(w.VisitAt AS DATE) AS DATETIME), w.VisitAt) AS VisitMin) m
WHERE f.Status = 'open' AND CAST(f.DueAt AS TIME) = '00:00'
  AND f.Id = (SELECT MIN(f2.Id) FROM dbo.tblFollowUp f2 WHERE f2.LeadId = f.LeadId);   -- the lead's first follow-up only
UPDATE f SET DueAt = x.NewDue FROM dbo.tblFollowUp f JOIN @Fix167 x ON x.FollowUpId = f.Id;
UPDATE l SET NextFollowupDate = x.NewDue FROM dbo.tblLeads l JOIN @Fix167 x ON x.LeadId = l.Id WHERE l.NextFollowupDate = x.OldDue;
DECLARE @Moved167 INT = (SELECT COUNT(*) FROM @Fix167);
PRINT CONCAT('167 §6: walk-in follow-ups moved off midnight: ', @Moved167);
GO

-- ===========================================================================
-- §7 sp_SaveDailySummary
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_SaveDailySummary: the only writer of tblDailySummary. Inserts the day's
--   text once; on that insert, one 'daily_summary' notification per active
--   admin-role member. A second call for the same day changes nothing.
--   RS1 status (+ Created, Notified), RS2 the notified users.
--   167: + @NotifyBody, the bell's one-line preview (the headline figures); when
--   absent the notification body is the start of the text, as before.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_SaveDailySummary
    @CompId      INT,
    @Day         DATE,
    @Body        NVARCHAR(MAX),
    @FiguresJson NVARCHAR(MAX) = NULL,
    @NotifyBody  NVARCHAR(1000) = NULL   -- 167
AS
BEGIN
    SET NOCOUNT ON;
    SET @Body = NULLIF(LTRIM(RTRIM(@Body)), N'');
    IF ISNULL(@CompId, 0) <= 0 OR @Day IS NULL OR @Body IS NULL
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId, Day and Body are required' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified; RETURN; END
    IF @FiguresJson IS NOT NULL AND ISJSON(@FiguresJson) = 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Figures must be JSON' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified; RETURN; END

    DECLARE @Id INT;
    DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
    BEGIN TRY
        BEGIN TRAN;
        SELECT @Id = Id FROM dbo.tblDailySummary WITH (UPDLOCK, HOLDLOCK) WHERE CompId = @CompId AND Day = @Day;
        IF @Id IS NOT NULL
        BEGIN
            COMMIT;
            SELECT @Id AS Id, 200 AS ResponseCode, 'Summary already saved for this day' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified;
            SELECT CAST(NULL AS INT) AS UserId, CAST(NULL AS BIGINT) AS NotificationId WHERE 1 = 0;
            RETURN;
        END

        INSERT INTO dbo.tblDailySummary (CompId, Day, Body, FiguresJson) VALUES (@CompId, @Day, @Body, @FiguresJson);
        SET @Id = CAST(SCOPE_IDENTITY() AS INT);

        DECLARE @Title VARCHAR(200) = 'Daily summary - ' + FORMAT(@Day, 'd MMM yyyy');
        DECLARE @NBody NVARCHAR(1000) = ISNULL(NULLIF(LTRIM(RTRIM(@NotifyBody)), N''), LEFT(@Body, 1000));   -- 167
        DECLARE @u INT, @ub BIGINT;
        DECLARE r CURSOR LOCAL FAST_FORWARD FOR
            SELECT DISTINCT u.Id, ISNULL(u.BranchId, 0)
            FROM dbo.tblUser u
            JOIN dbo.tblUserGroupMap m ON m.UserId = u.Id
            JOIN dbo.tblUserGroups g   ON g.Id = m.GroupId AND g.IsActive = 1 AND g.IsAdmin = 1 AND g.CompId = @CompId
            WHERE u.CompId = @CompId AND u.IsActive = 1;
        OPEN r;
        FETCH NEXT FROM r INTO @u, @ub;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @u, @Type = 'daily_summary', @EntityType = 'summary', @EntityId = @Id,
                @ActorUserId = NULL, @Title = @Title, @Body = @NBody,
                @CompId = @CompId, @BranchId = @ub, @SkipSelf = 0;
            FETCH NEXT FROM r INTO @u, @ub;
        END
        CLOSE r; DEALLOCATE r;

        COMMIT;
        SELECT @Id AS Id, 200 AS ResponseCode, 'Summary saved' AS ResponseMess, CAST(1 AS BIT) AS Created,
               (SELECT COUNT(*) FROM @ntf WHERE NotificationId IS NOT NULL) AS Notified;
        SELECT UserId, NotificationId FROM @ntf WHERE NotificationId IS NOT NULL ORDER BY UserId;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        IF ERROR_NUMBER() IN (2601, 2627)      -- another container saved it a moment ago
        BEGIN
            SELECT (SELECT Id FROM dbo.tblDailySummary WHERE CompId = @CompId AND Day = @Day) AS Id, 200 AS ResponseCode,
                   'Summary already saved for this day' AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified;
            SELECT CAST(NULL AS INT) AS UserId, CAST(NULL AS BIGINT) AS NotificationId WHERE 1 = 0;
        END
        ELSE
            SELECT ISNULL(@Id, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess, CAST(0 AS BIT) AS Created, 0 AS Notified;
    END CATCH
END
GO

-- ===========================================================================
-- §8 sp_WalkInReturning + LastName, LastPincode (from the number's latest visible
--    walk-in) so the counter form can prefill the name and PIN of a returning
--    customer. From the live definition (162-166); only the lv apply and the
--    select list change.
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_WalkInReturning
    @CompId   INT,
    @UserId   INT,
    @Mobile   VARCHAR(20),
    @BranchId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET @Mobile = LTRIM(RTRIM(@Mobile));
    IF @Mobile IS NULL OR @Mobile NOT LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
       OR NOT EXISTS (SELECT 1 FROM dbo.fn_WalkInOffices(@CompId, @UserId) WHERE BranchId = @BranchId AND CanWrite = 1)
        RETURN;

    DECLARE @VL TABLE (LeadId INT NOT NULL PRIMARY KEY);
    INSERT INTO @VL SELECT LeadId FROM dbo.fn_VisibleLeads(@CompId, @UserId);

    SELECT @Mobile AS Mobile,
           ISNULL(v.Visits, 0) AS Visits, lv.VisitAt AS LastVisitAt, lv.BranchId AS LastVisitBranchId,
           lv.BranchName AS LastVisitBranchName, lv.Outcome AS LastOutcome, lv.ServedByName AS LastServedByName,
           CASE WHEN ol.Visible = 1 THEN ol.Id END AS OpenLeadId,
           CASE WHEN ol.Visible = 1 THEN ol.Name END AS OpenLeadName,
           CASE WHEN ol.Visible = 1 THEN ol.StatusName END AS OpenLeadStatus,
           CASE WHEN ol.Visible = 1 THEN ol.OwnerId END AS OpenLeadOwnerId,
           CASE WHEN ol.Visible = 1 THEN ol.OwnerName END AS OpenLeadOwnerName,
           CAST(CASE WHEN ol.Id IS NOT NULL AND ol.Visible = 0 THEN 1 ELSE 0 END AS BIT) AS OpenLeadHidden,
           cu.Id AS CustomerId, cu.Name AS CustomerName,
           mk.Mark AS PhoneMark, mk.Note AS PhoneMarkNote,
           lv.Name AS LastName, lv.Pincode AS LastPincode          -- 167
    FROM (SELECT 1 AS x) d
    OUTER APPLY (SELECT COUNT(*) AS Visits FROM dbo.tblWalkIn w
                 JOIN dbo.fn_VisibleWalkIns(@CompId, @UserId) vw ON vw.WalkInId = w.Id
                 WHERE w.CompId = @CompId AND w.Mobile = @Mobile AND w.DeletedAt IS NULL) v
    OUTER APPLY (SELECT TOP (1) w.VisitAt, w.BranchId, b.BranchName, w.Outcome, w.Name, w.Pincode,
                        CAST(COALESCE(NULLIF(u.FullName, ''), u.Username) AS NVARCHAR(200)) AS ServedByName
                 FROM dbo.tblWalkIn w
                 JOIN dbo.fn_VisibleWalkIns(@CompId, @UserId) vw ON vw.WalkInId = w.Id
                 LEFT JOIN dbo.tblBranch b ON b.Id = w.BranchId
                 LEFT JOIN dbo.tblUser u ON u.Id = w.ServedBy
                 WHERE w.CompId = @CompId AND w.Mobile = @Mobile AND w.DeletedAt IS NULL
                 ORDER BY w.VisitAt DESC, w.Id DESC) lv
    OUTER APPLY (SELECT TOP (1) l.Id, l.Name, st.Value AS StatusName, l.OwnerId,
                        CAST(COALESCE(NULLIF(o.FullName, ''), o.Username) AS NVARCHAR(200)) AS OwnerName,
                        CAST(CASE WHEN EXISTS (SELECT 1 FROM @VL x WHERE x.LeadId = l.Id) THEN 1 ELSE 0 END AS BIT) AS Visible
                 FROM dbo.tblLeads l
                 JOIN dbo.tblLookup st ON st.Id = l.StatusId
                 LEFT JOIN dbo.tblUser o ON o.Id = l.OwnerId
                 WHERE l.CompId = @CompId AND l.BranchId = @BranchId AND st.Code IN ('open', 'qualified')
                   AND (l.MobileNo = @Mobile OR l.AltMobile = @Mobile)
                 ORDER BY CASE WHEN EXISTS (SELECT 1 FROM @VL x WHERE x.LeadId = l.Id) THEN 0 ELSE 1 END, l.CreatedAt DESC, l.Id DESC) ol
    OUTER APPLY (SELECT TOP (1) c.Id, c.Name FROM dbo.tblCustomer c
                 WHERE c.CompId = @CompId AND c.BranchId = @BranchId AND c.Mobile = @Mobile AND c.IsActive = 1 ORDER BY c.Id) cu
    OUTER APPLY (SELECT TOP (1) pm.Mark, pm.Note FROM dbo.fn_PhoneMark(@CompId) pm
                 WHERE pm.Mobile = @Mobile
                 ORDER BY CASE pm.Mark WHEN 'dnc' THEN 0 ELSE 1 END, pm.SetAt DESC) mk;
END
GO
-- VERIFY §8: EXEC dbo.sp_WalkInReturning @CompId = 1, @UserId = <a store user>, @Mobile = '<a logged number>', @BranchId = <store>;
--            -- last two columns LastName, LastPincode filled

-- ===========================================================================
-- §9 sp_SaveLead (F6): a walk-in's lead keeps the walk-in's showroom.
-- ---------------------------------------------------------------------------
-- From the 164 definition (= live EPCRM text, 2026-12-02); 167 changes no other
-- line. Rule 3 (133) re-homed a new lead to its owner's home office when the
-- owner has no Level-3 grant on @BranchId. sp_SaveWalkIn passes OwnerId =
-- ServedBy; a ServedBy other than the caller must already be Level 3 at the
-- store, but the caller themself need not be (fn_WalkInOffices gives a
-- Company-reach admin every office, while fn_AccessOffices Level 3 is only
-- home + extra offices) — so an admin at head office logging a walk-in at a
-- store made a lead that moved to head office. With @WalkInId set the rule is
-- skipped; every other caller (@WalkInId NULL) behaves exactly as before.
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_SaveLead
    @Id               INT            = 0,
    @CompId           INT,
    @BranchId         INT,
    @UserId           INT,
    @Name             NVARCHAR(200),
    @Company          NVARCHAR(200)  = NULL,
    @MobileNo         VARCHAR(20)    = NULL,
    @AltMobile        VARCHAR(20)    = NULL,
    @Email            VARCHAR(150)   = NULL,
    @Address          NVARCHAR(500)  = NULL,
    @City             NVARCHAR(100)  = NULL,
    @State            NVARCHAR(100)  = NULL,
    @Pincode          VARCHAR(10)    = NULL,
    @SourceId         INT            = NULL,
    @ProductId        INT            = NULL,
    @StatusId         INT            = NULL,
    @OwnerId          INT            = NULL,
    @EstValue         DECIMAL(18,2)  = NULL,
    @Remarks          NVARCHAR(MAX)  = NULL,
    @FirstFollowupAt  DATETIME       = NULL,
    @CustomJSON       NVARCHAR(MAX)  = NULL,
    @SetPartner       BIT            = 0,      -- 107
    @PartnerId        INT            = NULL,   -- 107
    @CommType         VARCHAR(5)     = NULL,   -- 107
    @CommValue        DECIMAL(12,2)  = NULL,   -- 107
    @SetTerms         BIT            = 0,      -- 107
    @CallContactId    INT            = NULL,   -- 149: convert this calling-list contact
    @CallDialedAt     DATETIME       = NULL,   -- 149: when the caller tapped Call
    @WalkInId         INT            = NULL    -- 164: the walk-in this new lead is born from (sp_SaveWalkIn only); 167: keeps @BranchId
AS
BEGIN
    SET NOCOUNT ON;

    IF @CompId IS NULL OR @CompId <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId is required' AS ResponseMess; RETURN; END
    IF @UserId IS NULL OR @UserId <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'UserId is required' AS ResponseMess; RETURN; END
    -- 149 BEGIN calling-list conversion (spec 12): @CallContactId set and @Id = 0.
    --   The contact, never the client, supplies the lead: number, company, address,
    --   product (the list's), source (Code 'calling'), owner (the caller, U1) and
    --   office (the caller's own, as a hand-made lead). @Remarks = the caller's note
    --   then one "Label: value" line per extra sheet column. A contact the caller
    --   does not hold: 404 when never theirs, 409 when it has left them.
    DECLARE @CcStatus VARCHAR(10), @CcHeldBy INT, @CcListId INT, @CcAttempts INT,
            @CcNote NVARCHAR(MAX), @CcListName NVARCHAR(200);
    IF ISNULL(@Id, 0) > 0 SET @CallContactId = NULL;
    IF @CallDialedAt > GETDATE() SET @CallDialedAt = NULL;
    IF @CallContactId IS NOT NULL
    BEGIN
        SELECT @CcStatus = c.Status, @CcHeldBy = c.HeldBy, @CcListId = c.CallListId, @CcAttempts = c.Attempts
        FROM dbo.tblCallContact c WHERE c.Id = @CallContactId AND c.CompId = @CompId;
        IF NOT (ISNULL(@CcStatus, '') IN ('held','callback') AND @CcHeldBy = @UserId)
        BEGIN
            IF @CcStatus IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.tblCallAttempt
                                                 WHERE ContactId = @CallContactId AND CompId = @CompId AND UserId = @UserId)
                SELECT 0 AS Id, 409 AS ResponseCode, 'This contact is no longer on your list' AS ResponseMess;
            ELSE
                SELECT 0 AS Id, 404 AS ResponseCode, 'Contact not found' AS ResponseMess;
            RETURN;
        END
        SET @CcNote = NULLIF(LTRIM(RTRIM(@Remarks)), N'');
        SELECT @Name       = LEFT(COALESCE(NULLIF(LTRIM(RTRIM(@Name)), N''), c.Name, c.Mobile), 200),
               @Company    = c.Company, @MobileNo = c.Mobile, @AltMobile = c.AltMobile, @Email = c.Email,
               @Address    = c.Address, @City = c.City, @State = c.State, @Pincode = c.Pincode,
               @ProductId  = l.ProductId, @CcListName = l.Name,
               @Remarks    = NULLIF(CONCAT(@CcNote, CASE WHEN @CcNote IS NOT NULL AND x.Lines IS NOT NULL THEN NCHAR(10) END, x.Lines), N'')
        FROM dbo.tblCallContact c
        JOIN dbo.tblCallList l ON l.Id = c.CallListId
        OUTER APPLY (SELECT STRING_AGG(CAST(j.[key] + N': ' + ISNULL(j.[value], N'') AS NVARCHAR(MAX)), NCHAR(10)) AS Lines
                     FROM OPENJSON(c.Extra) j) x
        WHERE c.Id = @CallContactId;
        SET @OwnerId    = @UserId;
        SET @BranchId   = (SELECT CAST(BranchId AS INT) FROM dbo.tblUser WHERE Id = @UserId AND CompId = @CompId);
        SET @StatusId   = NULL;
        SET @SourceId   = (SELECT TOP (1) Id FROM dbo.tblLookup
                           WHERE CompId = @CompId AND Kind = 'lead_source' AND Code = 'calling' AND IsActive = 1 ORDER BY Id);
        SET @SetPartner = 0;
    END
    -- 149 END
    -- 164 BEGIN: @WalkInId (create only) must name a live walk-in of the company with no lead yet.
    IF ISNULL(@Id, 0) > 0 SET @WalkInId = NULL;
    IF @WalkInId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE Id = @WalkInId AND CompId = @CompId
                       AND LeadId IS NULL AND DeletedAt IS NULL)
    BEGIN SELECT 0 AS Id, 404 AS ResponseCode, 'Walk-in not found' AS ResponseMess; RETURN; END
    -- 164 END
    IF @Name IS NULL OR LTRIM(RTRIM(@Name)) = ''
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Name is required' AS ResponseMess; RETURN; END
    IF @Id > 0 AND NOT EXISTS (SELECT 1 FROM dbo.tblLeads WHERE Id=@Id AND CompId=@CompId)
    BEGIN SELECT @Id AS Id, 404 AS ResponseCode, 'Lead not found' AS ResponseMess; RETURN; END
    IF @ProductId IS NOT NULL AND @ProductId > 0
       AND NOT EXISTS (SELECT 1 FROM dbo.tblProduct WHERE Id=@ProductId AND CompId=@CompId)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid product' AS ResponseMess; RETURN; END
    IF @OwnerId IS NOT NULL AND @OwnerId <= 0 SET @OwnerId = NULL;
    IF @OwnerId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.tblUser WHERE Id=@OwnerId AND CompId=@CompId)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid owner' AS ResponseMess; RETURN; END
    -- 133: Rule 2 on create — the named person must be in the creator's "Can assign to" list.
    IF ISNULL(@Id, 0) <= 0 AND @OwnerId IS NOT NULL
       AND NOT (@CallContactId IS NOT NULL AND @OwnerId = @UserId)   -- 149: a caller converting their own contact
       AND NOT EXISTS (SELECT 1 FROM dbo.fn_AssignableUsers(@CompId, @UserId, 'leads', NULL) WHERE Id = @OwnerId)
    BEGIN SELECT 0 AS Id, 403 AS ResponseCode, 'You cannot assign records to that person' AS ResponseMess; RETURN; END
    -- 133: Rule 3 on create — the lead sits in an office its person works in.
    -- 167 (F6): not for a walk-in's lead — it stays in the showroom it walked into
    --           (sp_SaveWalkIn already checked the store and the person).
    IF ISNULL(@Id, 0) <= 0 AND @OwnerId IS NOT NULL AND @WalkInId IS NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.fn_AccessOffices(@CompId, @OwnerId) WHERE BranchId = @BranchId AND Level = 3)
        SET @BranchId = ISNULL((SELECT u.BranchId FROM dbo.tblUser u
                                CROSS APPLY dbo.fn_CompanyOffice(@CompId, u.BranchId) co
                                WHERE u.Id = @OwnerId AND u.CompId = @CompId), @BranchId);
    -- 133: the office must be an active office of this company (review fix 1).
    IF ISNULL(@Id, 0) <= 0 AND NOT EXISTS (SELECT 1 FROM dbo.fn_CompanyOffice(@CompId, @BranchId))
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'Invalid branch' AS ResponseMess; RETURN; END
    -- 107: partner inputs that can be refused without reading the lead
    IF @SetPartner = 1 AND @PartnerId IS NOT NULL AND @PartnerId <= 0 SET @PartnerId = NULL;
    IF @SetPartner = 1 AND @PartnerId IS NOT NULL AND @SetTerms = 1 AND @CommType IS NOT NULL
       AND (@CommType NOT IN ('pct','fixed') OR @CommValue IS NULL OR @CommValue < 0
            OR (@CommType = 'pct' AND @CommValue > 100))
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Commission must be a percent from 0 to 100 or an amount of 0 or more' AS ResponseMess; RETURN; END
    IF @SetPartner = 1 AND @PartnerId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.tblPartner WHERE Id = @PartnerId AND CompId = @CompId)
    BEGIN SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Invalid partner' AS ResponseMess; RETURN; END

    BEGIN TRY
        BEGIN TRANSACTION;

        DECLARE @actLog TABLE (Id INT, ResponseCode INT, ResponseMess NVARCHAR(200));
        DECLARE @LeadId INT = @Id;

        -- 149 BEGIN: lock the contact; refuse when it has left the caller. A number that is
        -- already an open lead or an active customer closes the contact as 'duplicate'
        -- and COMMITS that close before the 409 (the close must survive the refusal).
        IF @CallContactId IS NOT NULL
        BEGIN
            SELECT @CcStatus = Status, @CcHeldBy = HeldBy, @CcAttempts = Attempts
            FROM dbo.tblCallContact WITH (UPDLOCK, HOLDLOCK) WHERE Id = @CallContactId AND CompId = @CompId;
            IF NOT (ISNULL(@CcStatus, '') IN ('held','callback') AND @CcHeldBy = @UserId)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Id, 409 AS ResponseCode, 'This contact is no longer on your list' AS ResponseMess;
                RETURN;
            END
            DECLARE @CcDup NVARCHAR(400) = NULL;
            SELECT TOP (1) @CcDup = N'Already a lead with '
                                  + ISNULL(CAST(COALESCE(NULLIF(o.FullName, ''), o.Username) AS NVARCHAR(200)), N'nobody')
                                  + N' — opened ' + FORMAT(dl.CreatedAt, 'd MMM')
            FROM dbo.tblLeads dl
            JOIN dbo.tblLookup dst ON dst.Id = dl.StatusId
            LEFT JOIN dbo.tblUser o ON o.Id = dl.OwnerId
            WHERE dl.CompId = @CompId AND dst.Code NOT IN ('lost','junk','converted')
              AND (dl.MobileNo IN (@MobileNo, @AltMobile) OR dl.AltMobile IN (@MobileNo, @AltMobile))
            ORDER BY dl.CreatedAt DESC, dl.Id DESC;
            IF @CcDup IS NULL
                SELECT TOP (1) @CcDup = N'Already a customer: ' + cu.Name
                FROM dbo.tblCustomer cu
                WHERE cu.CompId = @CompId AND cu.IsActive = 1
                  AND (cu.Mobile IN (@MobileNo, @AltMobile) OR cu.AltMobile IN (@MobileNo, @AltMobile))
                ORDER BY cu.Id DESC;
            IF @CcDup IS NOT NULL
            BEGIN
                IF @CcStatus = 'callback'
                    UPDATE dbo.tblCallAttempt SET CallbackOutcome = 'kept'
                    WHERE Id = (SELECT MAX(Id) FROM dbo.tblCallAttempt
                                WHERE ContactId = @CallContactId AND Result = 'callback' AND CallbackAt IS NOT NULL AND UndoneAt IS NULL);
                UPDATE dbo.tblCallContact
                   SET Status = 'closed', CloseReason = 'duplicate', HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                       CallbackAt = NULL, CallbackReleaseAt = NULL,
                       LastResult = 'interested', LastCalledAt = GETDATE(), LastCalledBy = @UserId, Priority = 0
                 WHERE Id = @CallContactId;
                INSERT INTO dbo.tblCallAttempt (CompId, ContactId, CallListId, UserId, Result, Notes, DialedAt, AttemptsBefore)
                VALUES (@CompId, @CallContactId, @CcListId, @UserId, 'interested', LEFT(@CcNote, 1000), @CallDialedAt, @CcAttempts);
                COMMIT TRANSACTION;
                SELECT 0 AS Id, 409 AS ResponseCode, @CcDup AS ResponseMess;
                RETURN;
            END
        END
        -- 149 END

        IF @Id > 0
        BEGIN
            UPDATE dbo.tblLeads
            SET Name = @Name, Company = @Company, MobileNo = @MobileNo, AltMobile = @AltMobile,
                Email = @Email, Address = @Address, City = @City, State = @State, Pincode = @Pincode,
                SourceId = @SourceId, ProductId = @ProductId, EstValue = @EstValue, Remarks = @Remarks,
                EditBy = @UserId, UpdatedAt = GETDATE()
            WHERE Id = @Id AND CompId = @CompId;
        END
        ELSE
        BEGIN
            IF @StatusId IS NULL OR @StatusId <= 0
                SET @StatusId = (SELECT TOP 1 Id FROM dbo.tblLookup
                                 WHERE CompId=@CompId AND Kind='lead_status' AND Code='open' AND IsActive=1
                                 ORDER BY SortOrder, Id);
            IF @StatusId IS NULL
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Id, 500 AS ResponseCode, 'No lead_status lookups configured for this company' AS ResponseMess;
                RETURN;
            END
            IF NOT EXISTS (SELECT 1 FROM dbo.tblLookup WHERE Id=@StatusId AND CompId=@CompId AND Kind='lead_status')
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Id, 400 AS ResponseCode, 'Invalid status' AS ResponseMess;
                RETURN;
            END

            INSERT INTO dbo.tblLeads
                (CompId, BranchId, Name, Company, MobileNo, AltMobile, Email,
                 Address, City, State, Pincode, SourceId, ProductId, StatusId, OwnerId,
                 EstValue, Remarks, AssignedAt, CreatedBy, EditBy, CreatedAt, LoggerHolds)
            VALUES
                (@CompId, @BranchId, @Name, @Company, @MobileNo, @AltMobile, @Email,
                 @Address, @City, @State, @Pincode, @SourceId, @ProductId, @StatusId, @OwnerId,
                 @EstValue, @Remarks, CASE WHEN @OwnerId IS NULL THEN NULL ELSE GETDATE() END,
                 @UserId, @UserId, GETDATE(),
                 CASE WHEN @OwnerId IS NULL THEN 1 ELSE 0 END);   -- 133: Ruling 12

            SET @LeadId = CAST(SCOPE_IDENTITY() AS INT);

            -- 075: opening row of the status history (NULL -> first status).
            INSERT INTO dbo.tblLeadStatusHistory (CompId, LeadId, FromStatusId, ToStatusId, ChangedBy)
            VALUES (@CompId, @LeadId, NULL, @StatusId, @UserId);

            -- The first follow-up: today unless the form said otherwise.
            DECLARE @DueAt DATETIME = ISNULL(@FirstFollowupAt, CAST(CAST(GETDATE() AS DATE) AS DATETIME));
            INSERT INTO dbo.tblFollowUp (CompId, BranchId, LeadId, Type, DueAt, AssignedTo, Status, CreatedBy)
            VALUES (@CompId, @BranchId, @LeadId, 'call', @DueAt, @OwnerId, 'open', @UserId);

            UPDATE dbo.tblLeads SET NextFollowupDate = @DueAt WHERE Id = @LeadId;

            -- Opening record on the timeline; carries the assignment too, so a
            -- lead created straight onto someone shows who and when, and so
            -- "Send back" can find the creator (Ruling 13).
            IF @OwnerId IS NOT NULL
                INSERT INTO dbo.tblLeadAssignment (CompId, LeadId, FromUserId, ToUserId, FromBranchId, ToBranchId, ReasonId, Remarks, AssignedBy)
                VALUES (@CompId, @LeadId, NULL, @OwnerId, NULL, @BranchId, NULL, N'Assigned on creation', @UserId);

            -- 149 BEGIN: a pool contact with this number is now spoken for (spec 15); on the
            -- conversion path the contact becomes this lead and the call is recorded.
            UPDATE dbo.tblCallContact SET Status = 'closed', CloseReason = 'duplicate', Priority = 0
            WHERE CompId = @CompId AND Status = 'pool' AND Id <> ISNULL(@CallContactId, -1)
              AND (Mobile IN (@MobileNo, @AltMobile) OR AltMobile IN (@MobileNo, @AltMobile));
            IF @CallContactId IS NOT NULL
            BEGIN
                UPDATE dbo.tblLeads SET CallListId = @CcListId WHERE Id = @LeadId;
                IF @CcStatus = 'callback'
                    UPDATE dbo.tblCallAttempt SET CallbackOutcome = 'kept'
                    WHERE Id = (SELECT MAX(Id) FROM dbo.tblCallAttempt
                                WHERE ContactId = @CallContactId AND Result = 'callback' AND CallbackAt IS NOT NULL AND UndoneAt IS NULL);
                UPDATE dbo.tblCallContact
                   SET Status = 'lead', LeadId = @LeadId, HeldBy = NULL, HeldAt = NULL, HeldVia = NULL,
                       CallbackAt = NULL, CallbackReleaseAt = NULL,
                       LastResult = 'interested', LastCalledAt = GETDATE(), LastCalledBy = @UserId, Priority = 0
                 WHERE Id = @CallContactId;
                INSERT INTO dbo.tblCallAttempt (CompId, ContactId, CallListId, UserId, Result, Notes, DialedAt, LeadId, AttemptsBefore)
                VALUES (@CompId, @CallContactId, @CcListId, @UserId, 'interested', LEFT(@CcNote, 1000), @CallDialedAt, @LeadId, @CcAttempts);
            END
            -- 149 END
            -- 164: stamp the walk-in with its lead, in this transaction.
            IF @WalkInId IS NOT NULL
            BEGIN
                UPDATE dbo.tblWalkIn SET LeadId = @LeadId
                WHERE Id = @WalkInId AND CompId = @CompId AND LeadId IS NULL AND DeletedAt IS NULL;
                IF @@ROWCOUNT = 0
                BEGIN
                    ROLLBACK TRANSACTION;
                    SELECT 0 AS Id, 409 AS ResponseCode, 'This walk-in already has a lead' AS ResponseMess;
                    RETURN;
                END
            END
        END

        -- Custom-field values. JSON: [{fieldId,type,value}].
        IF @CustomJSON IS NOT NULL AND LTRIM(RTRIM(@CustomJSON)) NOT IN ('', '[]')
        BEGIN
            ;WITH src AS (
                SELECT j.fieldId,
                       CASE WHEN j.type IN ('dropdown','text') THEN j.val END AS ValueText,
                       CASE WHEN j.type = 'number'   THEN TRY_CONVERT(DECIMAL(18,2), j.val)
                            WHEN j.type = 'checkbox'  THEN CASE WHEN j.val = 'true' THEN 1 ELSE 0 END
                       END AS ValueNumber,
                       CASE WHEN j.type = 'date' THEN TRY_CONVERT(DATETIME, j.val) END AS ValueDate
                FROM OPENJSON(@CustomJSON)
                     WITH (fieldId INT '$.fieldId',
                           type    VARCHAR(20) '$.type',
                           val     NVARCHAR(MAX) '$.value') j
                WHERE j.fieldId IS NOT NULL
            )
            MERGE dbo.tblCustomFieldValue AS tgt
            USING src
               ON tgt.CompId = @CompId AND tgt.Entity = 'lead'
              AND tgt.EntityId = @LeadId AND tgt.FieldId = src.fieldId
            WHEN MATCHED THEN
                UPDATE SET ValueText = src.ValueText, ValueNumber = src.ValueNumber, ValueDate = src.ValueDate
            WHEN NOT MATCHED THEN
                INSERT (CompId, Entity, EntityId, FieldId, ValueText, ValueNumber, ValueDate)
                VALUES (@CompId, 'lead', @LeadId, src.fieldId, src.ValueText, src.ValueNumber, src.ValueDate);
        END

        DECLARE @ActType VARCHAR(30) = CASE WHEN @Id > 0 THEN 'updated' ELSE 'created' END;
        DECLARE @ActSummary NVARCHAR(500) = CASE WHEN @Id > 0 THEN N'Lead details updated' ELSE N'Lead created' END;
        INSERT INTO @actLog
        EXEC dbo.sp_LogLeadActivity
            @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId,
            @Type = @ActType, @Summary = @ActSummary, @MetaJSON = NULL;

        -- 149: the purchase on the timeline ("From calling list Surat traders, Nov · 3rd call")
        IF @CallContactId IS NOT NULL
        BEGIN
            DECLARE @CcN INT = (SELECT COUNT(*) FROM dbo.tblCallAttempt WHERE ContactId = @CallContactId AND UndoneAt IS NULL);
            DECLARE @CcSummary NVARCHAR(500) = LEFT(N'From calling list ' + ISNULL(@CcListName, N'') + N' · '
                + CAST(@CcN AS NVARCHAR(10))
                + CASE WHEN @CcN % 100 IN (11, 12, 13) THEN N'th' WHEN @CcN % 10 = 1 THEN N'st'
                       WHEN @CcN % 10 = 2 THEN N'nd' WHEN @CcN % 10 = 3 THEN N'rd' ELSE N'th' END + N' call', 500);
            DECLARE @CcMeta NVARCHAR(MAX) = (SELECT @CcListId AS callListId, @CallContactId AS callContactId
                                             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
            INSERT INTO @actLog
            EXEC dbo.sp_LogLeadActivity
                @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId,
                @Type = 'calling', @Summary = @CcSummary, @MetaJSON = @CcMeta;
        END

        -- 133: W5 — tell the person a lead was assigned to them at creation
        -- (sp_CreateNotification skips the creator assigning to themself).
        IF ISNULL(@Id, 0) <= 0 AND @OwnerId IS NOT NULL
        BEGIN
            DECLARE @ntf TABLE (ResponseCode INT, ResponseMess VARCHAR(400), NotificationId BIGINT, UserId INT, Type VARCHAR(40));
            DECLARE @NtfBody NVARCHAR(1000) = LEFT(@Name, 1000);
            INSERT INTO @ntf EXEC dbo.sp_CreateNotification
                @UserId = @OwnerId, @Type = 'lead_assigned', @EntityType = 'lead', @EntityId = @LeadId,
                @ActorUserId = @UserId, @Title = 'Lead assigned to you', @Body = @NtfBody,
                @CompId = @CompId, @BranchId = @BranchId;
        END

        -- 107 BEGIN partner block (amendment A1): set or clear the lead's partner and terms.
        --   @SetTerms = 1: take @CommType/@CommValue.  @SetTerms = 0: the partner's usual rule when
        --   the partner changes, the lead's current terms when it does not.
        --   Refused (409) when the live commission is already paid and partner/terms would change.
        IF @SetPartner = 1
        BEGIN
            DECLARE @OldPartner INT, @OldType VARCHAR(5), @OldValue DECIMAL(12,2),
                    @NewType VARCHAR(5), @NewValue DECIMAL(12,2);
            SELECT @OldPartner = PartnerId, @OldType = CommType, @OldValue = CommValue
            FROM dbo.tblLeads WITH (UPDLOCK, HOLDLOCK) WHERE Id = @LeadId AND CompId = @CompId;

            IF @PartnerId IS NOT NULL AND ISNULL(@OldPartner, 0) <> @PartnerId AND NOT EXISTS (
                SELECT 1 FROM dbo.tblPartner WHERE Id = @PartnerId AND CompId = @CompId AND IsActive = 1)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT ISNULL(@Id,0) AS Id, 400 AS ResponseCode, 'Pick an active partner' AS ResponseMess;
                RETURN;
            END

            IF @PartnerId IS NULL
                SELECT @NewType = NULL, @NewValue = NULL;
            ELSE IF @SetTerms = 1
                SELECT @NewType = @CommType, @NewValue = CASE WHEN @CommType IS NULL THEN NULL ELSE @CommValue END;
            ELSE IF ISNULL(@OldPartner, 0) <> @PartnerId
                SELECT @NewType = CommType, @NewValue = CommValue FROM dbo.tblPartner WHERE Id = @PartnerId;
            ELSE
                SELECT @NewType = @OldType, @NewValue = @OldValue;

            IF NOT (ISNULL(@OldPartner, 0) = ISNULL(@PartnerId, 0) AND ISNULL(@OldType, '') = ISNULL(@NewType, '')
                    AND ISNULL(@OldValue, -1) = ISNULL(@NewValue, -1))
            BEGIN
                IF EXISTS (SELECT 1 FROM dbo.tblPartnerCommission WITH (UPDLOCK, HOLDLOCK)
                           WHERE LeadId = @LeadId AND CompId = @CompId AND Status = 'paid')  -- 107: a Reverted paid row freezes too
                BEGIN
                    ROLLBACK TRANSACTION;
                    SELECT ISNULL(@Id,0) AS Id, 409 AS ResponseCode, 'The commission for this lead is already paid, so its partner and commission cannot change' AS ResponseMess;
                    RETURN;
                END

                DECLARE @PartnerSource INT = (SELECT TOP 1 Id FROM dbo.tblLookup
                                              WHERE CompId = @CompId AND Kind = 'lead_source' AND Code = 'partner' AND IsActive = 1);
                UPDATE dbo.tblLeads
                SET PartnerId = @PartnerId, CommType = @NewType, CommValue = @NewValue,
                    SourceId = CASE WHEN @PartnerId IS NOT NULL AND @PartnerSource IS NOT NULL THEN @PartnerSource ELSE SourceId END
                WHERE Id = @LeadId AND CompId = @CompId;

                DECLARE @PartnerName NVARCHAR(200) = (SELECT Name FROM dbo.tblPartner WHERE Id = @PartnerId);
                DECLARE @PartnerSummary NVARCHAR(500) = CASE WHEN @PartnerId IS NULL THEN N'Partner removed' ELSE N'Partner: ' + @PartnerName END;
                INSERT INTO @actLog
                EXEC dbo.sp_LogLeadActivity
                    @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId,
                    @Type = 'partner', @Summary = @PartnerSummary, @MetaJSON = NULL;

                EXEC dbo.sp_SyncPartnerCommission @CompId = @CompId, @LeadId = @LeadId, @UserId = @UserId;
            END
        END
        -- 107 END partner block

        COMMIT TRANSACTION;

        SELECT @LeadId AS Id, 200 AS ResponseCode, 'Lead saved successfully' AS ResponseMess;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        SELECT ISNULL(@Id,0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO
-- VERIFY §9 (rolled back; <admin> a Company-reach user whose home office is not <store>):
--   BEGIN TRAN;
--   EXEC dbo.sp_SaveWalkIn @Id = 0, @CompId = <comp>, @UserId = <admin>, @BranchId = <store>, @Mobile = '9810000169',
--        @Name = N'V167 F6', @Pincode = '110085', @Outcome = 'considering';
--   SELECT l.BranchId, f.BranchId FROM dbo.tblWalkIn w JOIN dbo.tblLeads l ON l.Id = w.LeadId
--   JOIN dbo.tblFollowUp f ON f.LeadId = l.Id WHERE w.Name = N'V167 F6';   -- both = <store>
--   ROLLBACK;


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
--   Walk-in scenarios (rolled back; <store> a showroom, <model> a product id, <user> its salesperson):
--     BEGIN TRAN;
--     EXEC dbo.sp_SaveWalkIn @Id = 0, @CompId = <comp>, @UserId = <user>, @BranchId = <store>, @Mobile = '9810000167',
--          @Name = N'V167 buy', @Pincode = '110085', @ProductId = <model>, @Outcome = 'purchased', @BillAmount = 1000,
--          @ServedBy = <user>;                          -- SoldProductId = <model> (was NULL)
--     EXEC dbo.sp_SaveWalkIn @Id = 0, @CompId = <comp>, @UserId = <user>, @BranchId = <store>, @Mobile = '9810000168',
--          @Name = N'V167 later', @Pincode = '110085', @Outcome = 'followup', @FollowUpAt = '<tomorrow>',
--          @VisitAt = '<today> 14:20', @ServedBy = <user>;   -- tblFollowUp.DueAt = <tomorrow> 14:20, not 00:00
--     EXEC dbo.sp_SaveWalkIn ... @Outcome = 'considering', @VisitAt = '<today> 08:15' ...;  -- DueAt = <today> 08:15
--     SELECT TOP (3) w.Name, w.SoldProductId, f.DueAt FROM dbo.tblWalkIn w LEFT JOIN dbo.tblFollowUp f ON f.LeadId = w.LeadId
--     WHERE w.Name LIKE N'V167%';
--     ROLLBACK;
--   Idempotent create + void (rolled back):
--     BEGIN TRAN;
--     DECLARE @K UNIQUEIDENTIFIER = NEWID();
--     EXEC dbo.sp_SaveWalkIn @Id = 0, @CompId = <comp>, @UserId = <user>, @BranchId = <store>, @Mobile = '9810000170',
--          @Name = N'V167 key', @Pincode = '110085', @Outcome = 'considering', @ClientKey = @K;   -- 'Walk-in saved and lead created'
--     EXEC dbo.sp_SaveWalkIn @Id = 0, @CompId = <comp>, @UserId = <user>, @BranchId = <store>, @Mobile = '9810000170',
--          @Name = N'V167 key', @Pincode = '110085', @Outcome = 'considering', @ClientKey = @K;   -- 200 'Walk-in already saved', same Id/LeadId
--     SELECT COUNT(*), MAX(CAST(LeadMade AS INT)) FROM dbo.tblWalkIn WHERE ClientKey = @K;      -- 1, 1
--     DECLARE @W INT = (SELECT Id FROM dbo.tblWalkIn WHERE ClientKey = @K);
--     EXEC dbo.sp_SaveWalkIn @Id = @W, @CompId = <comp>, @UserId = <user>, @Void = 1;            -- last set: 'Walk-in voided and its lead closed'
--     SELECT st.Code FROM dbo.tblWalkIn w JOIN dbo.tblLeads l ON l.Id = w.LeadId JOIN dbo.tblLookup st ON st.Id = l.StatusId
--     WHERE w.Id = @W;                                                                           -- junk (follow-up cancelled, note "Walk-in voided")
--     ROLLBACK;
--   SELECT COUNT(*) FROM dbo.tblWalkIn WHERE LeadId IS NOT NULL AND LeadMade = 0;   -- 0 on EPCRM after §5a (218 marked, 2026-12-02)
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveDailySummary') AND name = '@NotifyBody';   -- 1
--   SELECT COUNT(*) FROM dbo.tblFollowUp f JOIN dbo.tblWalkIn w ON w.LeadId = f.LeadId
--   WHERE f.Status = 'open' AND CAST(f.DueAt AS TIME) = '00:00';      -- 0 after §6
-- ===========================================================================
