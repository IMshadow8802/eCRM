-- ===========================================================================
-- 163 — price list + stock by model number: stock per office, the import
--       header, the chunked importer, model lookup, price changes.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §4 (+ §16: no
--       export proc — ruling 4). Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 162:
--   Apply to EPCRM first; other client databases only after EPCRM is signed off.
--   e.g.  sqlcmd -I -S <server> -d EPCRM -i 163_price_list_stock.sql
--
-- No existing object is altered here (all new). tblProductPriceLog is in 162.
--
-- Rules carried here:
--   * tblStock is written only by sp_ImportProducts. tblProductImport only by
--     sp_StartProductImport / sp_ImportProducts (counters) / sp_FinishProductImport.
--   * A sheet's stock columns map to tblBranch.StockCode on ANY active office
--     (store, godown or office); tblBranch has no CompId and a godown has no
--     staff, so the import never calls fn_CompanyOffice.
--   * Replaying a chunk changes nothing: same values write no price-log row and
--     no stock update; a new model inserted by the first run is matched by the
--     replay. Chunks of one company are serialised by an app lock.
--   * Stock is a snapshot: "as of" = the company's latest import start time.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.tblBranch', 'StockCode') IS NULL OR OBJECT_ID('dbo.tblProductPriceLog', 'U') IS NULL
BEGIN
    RAISERROR('163: apply 162 first (tblBranch.StockCode / tblProductPriceLog missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 tables
-- ===========================================================================
IF OBJECT_ID('dbo.tblProductImport', 'U') IS NULL
CREATE TABLE dbo.tblProductImport (
    Id            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tblProductImport PRIMARY KEY,
    CompId        INT            NOT NULL,
    FileName      NVARCHAR(260)  NULL,
    RowsRead      INT            NOT NULL CONSTRAINT DF_tblProductImport_RowsRead     DEFAULT (0),  -- set by sp_FinishProductImport
    NewModels     INT            NOT NULL CONSTRAINT DF_tblProductImport_NewModels    DEFAULT (0),
    PriceChanges  INT            NOT NULL CONSTRAINT DF_tblProductImport_PriceChanges DEFAULT (0),  -- price-log rows
    StockRows     INT            NOT NULL CONSTRAINT DF_tblProductImport_StockRows    DEFAULT (0),  -- tblStock rows inserted or changed
    Skipped       INT            NOT NULL CONSTRAINT DF_tblProductImport_Skipped      DEFAULT (0),
    ImportedBy    INT            NOT NULL,
    ImportedAt    DATETIME       NOT NULL CONSTRAINT DF_tblProductImport_ImportedAt   DEFAULT (GETDATE()),
    FinishedAt    DATETIME       NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblProductImport_Comp' AND object_id = OBJECT_ID('dbo.tblProductImport'))
    CREATE INDEX IX_tblProductImport_Comp ON dbo.tblProductImport (CompId, ImportedAt);
GO

IF OBJECT_ID('dbo.tblStock', 'U') IS NULL
CREATE TABLE dbo.tblStock (
    CompId     INT       NOT NULL,
    ProductId  INT       NOT NULL,
    BranchId   INT       NOT NULL,            -- tblBranch.Id (any Kind)
    Qty        INT       NOT NULL CONSTRAINT CK_tblStock_Qty CHECK (Qty >= 0),
    UpdatedAt  DATETIME  NOT NULL CONSTRAINT DF_tblStock_UpdatedAt DEFAULT (GETDATE()),
    ImportId   INT       NULL,                -- the import that last changed Qty
    CONSTRAINT PK_tblStock PRIMARY KEY (CompId, ProductId, BranchId)
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tblStock_Branch' AND object_id = OBJECT_ID('dbo.tblStock'))
    CREATE INDEX IX_tblStock_Branch ON dbo.tblStock (CompId, BranchId) INCLUDE (ProductId, Qty);
GO

-- ===========================================================================
-- §2 import
-- ===========================================================================
CREATE OR ALTER PROC dbo.sp_StartProductImport
    @CompId   INT,
    @UserId   INT,
    @FileName NVARCHAR(260) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF ISNULL(@CompId, 0) <= 0 OR ISNULL(@UserId, 0) <= 0
    BEGIN SELECT 0 AS Id, 400 AS ResponseCode, 'CompId and UserId are required' AS ResponseMess; RETURN; END
    BEGIN TRY
        INSERT INTO dbo.tblProductImport (CompId, FileName, ImportedBy)
        VALUES (@CompId, NULLIF(LTRIM(RTRIM(@FileName)), N''), @UserId);
        SELECT CAST(SCOPE_IDENTITY() AS INT) AS Id, 200 AS ResponseCode, 'Import started' AS ResponseMess;
    END TRY
    BEGIN CATCH
        SELECT 0 AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess;
    END CATCH
END
GO

-- ---------------------------------------------------------------------------
-- sp_ImportProducts: one chunk (<= 500 rows) of the sheet, one transaction.
--   @RowsJson = [{"RowNo":1,"Code":"UA55DU7700","Name":"...","Price":41990,
--                 "MRP":52900,"Incentive":500,"Stock":{"ROHINI":3,"GODOWN1":40}}, ...]
--   Code required (trimmed, upper-cased). Name/Price/MRP/Incentive/Stock optional;
--   a missing or null value leaves the stored one. Existing model = active
--   product with that Code; its Name is never changed by an import. New model:
--   Name = sheet name, else the Code.
--   RS1 status row (+ chunk counts), RS2 skipped rows, RS3 unknown stock codes.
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
        Stock NVARCHAR(MAX) NULL, Reason VARCHAR(20) NULL, ProductId INT NULL, IsNew BIT NOT NULL DEFAULT 0);
    INSERT INTO @R (RowNo, Code, Name, Price, MRP, Incentive, Stock, Reason)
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
                     THEN 'bad_number' END
    FROM OPENJSON(@RowsJson) o
    CROSS APPLY OPENJSON(o.[value]) WITH (
        RowNo     NVARCHAR(20)   '$.RowNo',
        Code      NVARCHAR(200)  '$.Code',
        Name      NVARCHAR(400)  '$.Name',
        Price     NVARCHAR(50)   '$.Price',
        MRP       NVARCHAR(50)   '$.MRP',
        Incentive NVARCHAR(50)   '$.Incentive',
        Stock     NVARCHAR(MAX)  '$.Stock' AS JSON) j;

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
                     Incentive = ISNULL(r.Incentive, p.Incentive), EditBy = @UserId, UpdatedAt = GETDATE()
        FROM dbo.tblProduct p JOIN @R r ON r.ProductId = p.Id
        WHERE r.Reason IS NULL AND r.IsNew = 0
          AND (   (r.Price IS NOT NULL AND (p.UnitPrice IS NULL OR p.UnitPrice <> r.Price))
               OR (r.MRP IS NOT NULL AND (p.MRP IS NULL OR p.MRP <> r.MRP))
               OR (r.Incentive IS NOT NULL AND (p.Incentive IS NULL OR p.Incentive <> r.Incentive)));

        -- new models
        DECLARE @Ins TABLE (Id INT NOT NULL, Code VARCHAR(50) NOT NULL);
        INSERT INTO dbo.tblProduct (CompId, Name, Code, UnitPrice, MRP, Incentive, IsActive, CreatedBy, EditBy)
        OUTPUT inserted.Id, inserted.Code INTO @Ins (Id, Code)
        SELECT @CompId, r.Name, r.Code, r.Price, r.MRP, r.Incentive, 1, @UserId, @UserId
        FROM @R r WHERE r.Reason IS NULL AND r.IsNew = 1;
        SET @New = @@ROWCOUNT;
        UPDATE r SET ProductId = i.Id FROM @R r JOIN @Ins i ON i.Code = r.Code WHERE r.Reason IS NULL AND r.IsNew = 1;

        INSERT INTO dbo.tblProductPriceLog (CompId, ProductId, ImportId, Field, OldValue, NewValue, ChangedBy)
        SELECT @CompId, r.ProductId, @ImportId, v.Field, NULL, v.NewValue, @UserId
        FROM @R r
        CROSS APPLY (VALUES ('price', r.Price), ('mrp', r.MRP), ('incentive', r.Incentive)) v (Field, NewValue)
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
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        SELECT ISNULL(@ImportId, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess,
               0 AS Rows, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped;
    END CATCH
END
GO

CREATE OR ALTER PROC dbo.sp_FinishProductImport
    @CompId   INT,
    @UserId   INT,
    @ImportId INT,
    @RowsRead INT = NULL     -- the sheet's data rows, as the browser counted them
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.tblProductImport WHERE Id = @ImportId AND CompId = @CompId)
    BEGIN SELECT ISNULL(@ImportId, 0) AS Id, 404 AS ResponseCode, 'Import not found' AS ResponseMess,
                 0 AS RowsRead, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped,
                 CAST(NULL AS DATETIME) AS ImportedAt, CAST(NULL AS DATETIME) AS FinishedAt; RETURN; END
    BEGIN TRY
        UPDATE dbo.tblProductImport
           SET RowsRead = CASE WHEN @RowsRead >= 0 THEN @RowsRead ELSE RowsRead END, FinishedAt = GETDATE()
         WHERE Id = @ImportId AND CompId = @CompId AND FinishedAt IS NULL;     -- a second finish changes nothing
        SELECT Id, 200 AS ResponseCode, 'Import finished' AS ResponseMess,
               RowsRead, NewModels, PriceChanges, StockRows, Skipped, ImportedAt, FinishedAt
        FROM dbo.tblProductImport WHERE Id = @ImportId AND CompId = @CompId;
    END TRY
    BEGIN CATCH
        SELECT ISNULL(@ImportId, 0) AS Id, 500 AS ResponseCode, ERROR_MESSAGE() AS ResponseMess,
               0 AS RowsRead, 0 AS NewModels, 0 AS PriceChanges, 0 AS StockRows, 0 AS Skipped,
               CAST(NULL AS DATETIME) AS ImportedAt, CAST(NULL AS DATETIME) AS FinishedAt;
    END CATCH
END
GO

-- ===========================================================================
-- §3 reads
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- sp_LookupModel: "type a model number". Active products of the company whose
--   Code starts with @Q (first), then whose Code or Name contains it.
--   RS1 one row per model (<= @Top); RS2 up to 3 OTHER offices with stock per
--   model: distance (km) when both offices have coordinates, else offices with
--   the same parent as the caller's home office first, then by name.
--   Open to every signed-in user; company-scoped by @CompId.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_LookupModel
    @CompId INT,
    @UserId INT,
    @Q      NVARCHAR(100),
    @Top    INT = 8
AS
BEGIN
    SET NOCOUNT ON;
    SET @Q = NULLIF(LTRIM(RTRIM(@Q)), N'');
    SET @Top = CASE WHEN @Top IS NULL OR @Top < 1 THEN 8 WHEN @Top > 50 THEN 50 ELSE @Top END;

    DECLARE @Home INT, @HomeParent BIGINT, @HLat DECIMAL(10,8), @HLon DECIMAL(11,8);
    SELECT @Home = CAST(u.BranchId AS INT), @HomeParent = b.ParentId, @HLat = b.Latitude, @HLon = b.Longitude
    FROM dbo.tblUser u LEFT JOIN dbo.tblBranch b ON b.Id = u.BranchId
    WHERE u.Id = @UserId AND u.CompId = @CompId;
    DECLARE @AsOf DATETIME = (SELECT MAX(ImportedAt) FROM dbo.tblProductImport WHERE CompId = @CompId);

    DECLARE @M TABLE (ProductId INT NOT NULL PRIMARY KEY, Rnk INT NOT NULL);
    IF @Q IS NOT NULL
    BEGIN
        DECLARE @Like NVARCHAR(400) = REPLACE(REPLACE(REPLACE(@Q, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]');
        INSERT INTO @M (ProductId, Rnk)
        SELECT TOP (@Top) p.Id, ROW_NUMBER() OVER (ORDER BY CASE WHEN p.Code LIKE @Like + N'%' THEN 0 ELSE 1 END, p.Code, p.Name)
        FROM dbo.tblProduct p
        WHERE p.CompId = @CompId AND p.IsActive = 1
          AND (p.Code LIKE N'%' + @Like + N'%' OR p.Name LIKE N'%' + @Like + N'%')
        ORDER BY CASE WHEN p.Code LIKE @Like + N'%' THEN 0 ELSE 1 END, p.Code, p.Name;
    END

    -- RS1
    SELECT p.Id AS ProductId, p.Code, p.Name, p.UnitPrice AS Price, p.MRP, p.Incentive,
           p.BrandId, br.Value AS BrandName, p.CategoryId, c.Value AS CategoryName,
           @Home AS HomeBranchId, ISNULL(hs.Qty, 0) AS HomeQty,
           ISNULL(ts.TotalStock, 0) AS TotalStock, @AsOf AS StockAsOf
    FROM @M m
    JOIN dbo.tblProduct p ON p.Id = m.ProductId
    LEFT JOIN dbo.tblLookup br ON br.Id = p.BrandId AND br.CompId = p.CompId
    LEFT JOIN dbo.tblLookup c  ON c.Id = p.CategoryId AND c.CompId = p.CompId
    LEFT JOIN dbo.tblStock hs  ON hs.CompId = @CompId AND hs.ProductId = p.Id AND hs.BranchId = @Home
    OUTER APPLY (SELECT SUM(s.Qty) AS TotalStock FROM dbo.tblStock s WHERE s.CompId = @CompId AND s.ProductId = p.Id) ts
    ORDER BY m.Rnk;

    -- RS2
    SELECT x.ProductId, x.BranchId, x.BranchName, x.Kind, x.Qty, x.DistanceKm, x.Rnk
    FROM (
        SELECT s.ProductId, s.BranchId, b.BranchName, b.Kind, s.Qty,
               CAST(d.Km AS DECIMAL(9,1)) AS DistanceKm,
               ROW_NUMBER() OVER (PARTITION BY s.ProductId
                                  ORDER BY CASE WHEN d.Km IS NULL THEN 1 ELSE 0 END, d.Km,
                                           CASE WHEN b.ParentId = @HomeParent THEN 0 ELSE 1 END, b.BranchName) AS Rnk
        FROM @M m
        JOIN dbo.tblStock s ON s.CompId = @CompId AND s.ProductId = m.ProductId AND s.Qty > 0
        JOIN dbo.tblBranch b ON b.Id = s.BranchId AND b.IsActive = 1
        CROSS APPLY (SELECT CASE WHEN @HLat IS NOT NULL AND @HLon IS NOT NULL AND b.Latitude IS NOT NULL AND b.Longitude IS NOT NULL
                                 THEN geography::Point(CAST(@HLat AS FLOAT), CAST(@HLon AS FLOAT), 4326)
                                        .STDistance(geography::Point(CAST(b.Latitude AS FLOAT), CAST(b.Longitude AS FLOAT), 4326)) / 1000.0
                            END AS Km) d
        WHERE s.BranchId <> ISNULL(@Home, -1)
    ) x
    WHERE x.Rnk <= 3
    ORDER BY x.ProductId, x.Rnk;
END
GO

-- ---------------------------------------------------------------------------
-- sp_FetchPriceChanges: the price log, paged. @Kind drop | increase | new
--   (new = first value, OldValue NULL); NULL = all. @From / @To are days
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
           OR (@Kind = 'new'      AND l.OldValue IS NULL)
           OR (@Kind = 'drop'     AND l.OldValue IS NOT NULL AND l.NewValue < l.OldValue)
           OR (@Kind = 'increase' AND l.OldValue IS NOT NULL AND l.NewValue > l.OldValue))
      AND (@SearchTerm IS NULL OR p.Code LIKE N'%' + @SearchTerm + N'%' OR p.Name LIKE N'%' + @SearchTerm + N'%')
    ORDER BY l.ChangedAt DESC, l.Id DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    SELECT l.Id, l.ProductId, p.Code, p.Name, p.BrandId, br.Value AS BrandName,
           l.Field, l.OldValue, l.NewValue,
           CAST(l.NewValue - l.OldValue AS DECIMAL(18,2)) AS Change,
           CAST(CASE WHEN l.OldValue > 0 THEN (l.NewValue - l.OldValue) * 100.0 / l.OldValue END AS DECIMAL(9,1)) AS ChangePct,
           CAST(CASE WHEN l.OldValue IS NULL THEN 'new' WHEN l.NewValue < l.OldValue THEN 'drop' ELSE 'increase' END AS VARCHAR(10)) AS Kind,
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
               OR (@Kind = 'new'      AND l.OldValue IS NULL)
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
--   SELECT OBJECT_ID('dbo.tblStock'), OBJECT_ID('dbo.tblProductImport');          -- both not NULL
--   SELECT name FROM sys.procedures WHERE name IN ('sp_StartProductImport','sp_ImportProducts',
--     'sp_FinishProductImport','sp_LookupModel','sp_FetchPriceChanges');           -- 5 rows
--   EXEC dbo.sp_FetchProducts @CompId = <comp>;                                   -- TotalStock column, 0s
--   Import scenario (rolled back). <code> = an existing active product code, <sc> = an office StockCode
--   (on EPCRM after 166, e.g. ROHINI):
--     BEGIN TRAN;
--     DECLARE @r TABLE (Id INT, ResponseCode INT, ResponseMess NVARCHAR(400));
--     INSERT INTO @r EXEC dbo.sp_StartProductImport @CompId = <comp>, @UserId = <admin>, @FileName = N'v.xlsx';
--     DECLARE @i INT = (SELECT Id FROM @r);
--     DECLARE @j NVARCHAR(MAX) = N'[{"RowNo":1,"Code":"<code>","Price":1,"Stock":{"<sc>":4,"NOPE":1}},
--                                   {"RowNo":2,"Code":"V163-NEW","Price":10,"MRP":12},
--                                   {"RowNo":3,"Code":"","Price":5},{"RowNo":4,"Code":"V163-BAD","Price":"-3"}]';
--     EXEC dbo.sp_ImportProducts @CompId = <comp>, @UserId = <admin>, @ImportId = @i, @RowsJson = @j;
--       -- RS1 NewModels 1, PriceChanges 3 (price of row 1, price + mrp of row 2), StockRows 1, Skipped 2
--       -- RS2 rows 3 no_code, 4 bad_number; RS3 NOPE
--     EXEC dbo.sp_ImportProducts @CompId = <comp>, @UserId = <admin>, @ImportId = @i, @RowsJson = @j;
--       -- replay: NewModels 0, PriceChanges 0, StockRows 0
--     EXEC dbo.sp_FinishProductImport @CompId = <comp>, @UserId = <admin>, @ImportId = @i, @RowsRead = 4;
--     EXEC dbo.sp_LookupModel @CompId = <comp>, @UserId = <admin>, @Q = N'V163';   -- V163-NEW first
--     EXEC dbo.sp_FetchPriceChanges @CompId = <comp>, @Kind = 'new';               -- the two V163-NEW rows
--     ROLLBACK;
-- ===========================================================================
