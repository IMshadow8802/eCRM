-- ===========================================================================
-- 169 — PIN routing (EPCRM Phase 2, feature 5): "nearest showroom" for a
--       customer PIN, showroom coordinates, and the office form saving them.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §7 + "After the
--       Fable review" (owner, 2026-12-02): suggest, never auto-assign; no
--       invented PIN centroids (no tblPincode until a real directory file is
--       supplied); a customer PIN is matched against the showrooms' own PINs
--       and ranked by straight-line distance where coordinates exist.
--       Contract: docs/superpowers/specs/2026-12-01-epcrm-shop-floor/sql-contract.md §169.
--
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), after 162,
-- to EVERY client database (sp_SaveBranch is shared) BEFORE the backend that
-- sends @Latitude / @Longitude:
--   sqlcmd -I -S <server> -d EPCRM -i 169_pin_routing.sql
--
-- Altered: sp_SaveBranch (copied from its live EPCRM definition, 2026-12-02,
--   as left by 162) + @Latitude, @Longitude VARCHAR(20) = NULL — NULL leaves
--   the column, '' clears, both or neither. Existing callers: no change.
-- New: sp_RoutePin. Store coordinates also switch sp_LookupModel's "other
--   showrooms with stock" from same-region order to nearest-first, with no
--   change to that procedure (it already uses them when both offices have them).
-- EPCRM section: Latitude / Longitude of the 29 showrooms, one replaceable block.
--
-- Idempotent: procs CREATE OR ALTER, the coordinate block re-runs to the same result.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.tblBranch', 'Kind') IS NULL OR COL_LENGTH('dbo.tblBranch', 'Latitude') IS NULL
BEGIN
    RAISERROR('169: apply 162 first (tblBranch.Kind / Latitude missing). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- ===========================================================================
-- §1 sp_SaveBranch + @Latitude / @Longitude
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- 162: dbo.sp_SaveBranch from its live definition. + @Kind, @Pincode, @StockCode
--      (NULL leaves the column; '' clears Pincode / StockCode); @Address widened.
-- 169: + @Latitude, @Longitude (same rule: NULL leaves, '' clears; both or neither).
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
    @StockCode  VARCHAR(30)  = NULL,   -- 162: NULL leaves it, '' clears; stored trimmed + upper-case
    @Latitude   VARCHAR(20)  = NULL,   -- 169: NULL leaves it, '' clears; decimal degrees
    @Longitude  VARCHAR(20)  = NULL    -- 169: NULL leaves it, '' clears; give both or neither
AS
BEGIN
    SET NOCOUNT ON;
    SET @Id = ISNULL(@Id, 0);
    SET @BranchName = NULLIF(LTRIM(RTRIM(@BranchName)), '');
    IF @ParentId <= 0 SET @ParentId = NULL;
    SET @Kind      = NULLIF(LTRIM(RTRIM(@Kind)), '');                 -- 162
    SET @Pincode   = LTRIM(RTRIM(@Pincode));                          -- 162 ('' kept: it means clear)
    SET @StockCode = UPPER(LTRIM(RTRIM(@StockCode)));                 -- 162
    SET @Latitude  = LTRIM(RTRIM(@Latitude));                         -- 169 ('' kept: it means clear)
    SET @Longitude = LTRIM(RTRIM(@Longitude));                        -- 169
    DECLARE @Lat DECIMAL(10,8) = TRY_CONVERT(DECIMAL(10,8), NULLIF(@Latitude, '')),
            @Lon DECIMAL(11,8) = TRY_CONVERT(DECIMAL(11,8), NULLIF(@Longitude, ''));   -- 169

    IF @BranchName IS NULL
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Office name is required' AS ResponseMess; RETURN; END
    IF @Kind IS NOT NULL AND @Kind NOT IN ('office', 'store', 'godown')                                   -- 162
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Office type must be office, store or godown' AS ResponseMess; RETURN; END
    IF @Pincode <> '' AND @Pincode NOT LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]'                            -- 162
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'PIN code must be 6 digits' AS ResponseMess; RETURN; END
    IF @StockCode <> '' AND EXISTS (SELECT 1 FROM dbo.tblBranch WHERE StockCode = @StockCode AND Id <> @Id)  -- 162
    BEGIN SELECT @Id AS Id, 409 AS ResponseCode, 'Another office already has this stock code' AS ResponseMess; RETURN; END
    IF (@Latitude IS NULL AND @Longitude IS NOT NULL) OR (@Latitude IS NOT NULL AND @Longitude IS NULL)
       OR (@Latitude = '' AND @Longitude <> '') OR (@Latitude <> '' AND @Longitude = '')                  -- 169
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Give both latitude and longitude, or neither' AS ResponseMess; RETURN; END
    IF (@Latitude <> '' AND (@Lat IS NULL OR @Lat NOT BETWEEN -90 AND 90))
       OR (@Longitude <> '' AND (@Lon IS NULL OR @Lon NOT BETWEEN -180 AND 180))                          -- 169
    BEGIN SELECT @Id AS Id, 400 AS ResponseCode, 'Latitude must be -90 to 90 and longitude -180 to 180' AS ResponseMess; RETURN; END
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
                   StockCode = CASE WHEN @StockCode IS NULL THEN StockCode ELSE NULLIF(@StockCode, '') END, -- 162
                   Latitude  = CASE WHEN @Latitude IS NULL THEN Latitude ELSE @Lat END,                    -- 169
                   Longitude = CASE WHEN @Longitude IS NULL THEN Longitude ELSE @Lon END                   -- 169
            WHERE Id = @Id;
        ELSE
        BEGIN
            -- tblBranch.Id is not an identity column.
            SELECT @Id = ISNULL(MAX(Id), 0) + 1 FROM dbo.tblBranch WITH (UPDLOCK, HOLDLOCK);
            INSERT INTO dbo.tblBranch (Id, BranchName, Address, ParentId, IsActive, Kind, Pincode, StockCode, Latitude, Longitude)   -- 162, 169
            VALUES (@Id, @BranchName, @Address, @ParentId, 1, ISNULL(@Kind, 'office'), NULLIF(@Pincode, ''), NULLIF(@StockCode, ''), @Lat, @Lon);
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

-- ===========================================================================
-- §2 sp_RoutePin — the showrooms nearest a customer PIN (suggestion only)
-- ---------------------------------------------------------------------------
-- Active Kind 'store' offices. MatchLen = how many leading digits the store's
-- own PIN shares with @Pincode (6 exact, 5, 4, 3; fewer = 0: a 3-digit prefix
-- is the postal sorting district). Best = the highest MatchLen; below 3 there
-- is no suggestion (empty set). Anchor = the first best-matching store (by
-- name) that has coordinates. Order: best-matching stores first, then by
-- straight-line km from the anchor (geography STDistance, as sp_LookupModel),
-- stores without coordinates after, then name. DistanceKm is from the anchor
-- showroom, NOT from the customer (we do not know where the customer is).
-- RS1: BranchId, BranchName, ParentName, Address, Pincode, MatchLen, IsBest,
--      DistanceKm, AnchorId, Rnk (TOP @Top, 1-10, default 3).
-- tblBranch has no CompId (one database per client); @CompId is the caller's.
-- ---------------------------------------------------------------------------
CREATE OR ALTER PROC dbo.sp_RoutePin
    @CompId  INT,
    @Pincode VARCHAR(10),
    @Top     INT = 3
AS
BEGIN
    SET NOCOUNT ON;
    SET @Pincode = LTRIM(RTRIM(@Pincode));
    SET @Top = CASE WHEN @Top IS NULL OR @Top < 1 THEN 3 WHEN @Top > 10 THEN 10 ELSE @Top END;
    IF @Pincode IS NULL OR @Pincode NOT LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]' SET @Pincode = NULL;

    CREATE TABLE #S (BranchId INT NOT NULL PRIMARY KEY, BranchName VARCHAR(50) NULL, ParentName VARCHAR(50) NULL,
                     Address NVARCHAR(300) NULL, Pincode VARCHAR(6) NULL, Lat DECIMAL(10,8) NULL, Lon DECIMAL(11,8) NULL,
                     MatchLen INT NOT NULL);
    INSERT INTO #S
    SELECT CAST(b.Id AS INT), b.BranchName, pb.BranchName, b.Address, b.Pincode, b.Latitude, b.Longitude,
           CASE WHEN @Pincode IS NULL OR b.Pincode IS NULL THEN 0
                WHEN b.Pincode = @Pincode THEN 6
                WHEN LEFT(b.Pincode, 5) = LEFT(@Pincode, 5) THEN 5
                WHEN LEFT(b.Pincode, 4) = LEFT(@Pincode, 4) THEN 4
                WHEN LEFT(b.Pincode, 3) = LEFT(@Pincode, 3) THEN 3
                ELSE 0 END
    FROM dbo.tblBranch b
    LEFT JOIN dbo.tblBranch pb ON pb.Id = b.ParentId
    WHERE b.Kind = 'store' AND b.IsActive = 1;

    DECLARE @Best INT = (SELECT MAX(MatchLen) FROM #S);
    IF ISNULL(@Best, 0) < 3 DELETE FROM #S;          -- no suggestion: nothing shares even the district prefix

    DECLARE @AnchorId INT, @ALat DECIMAL(10,8), @ALon DECIMAL(11,8);
    SELECT TOP (1) @AnchorId = BranchId, @ALat = Lat, @ALon = Lon
    FROM #S WHERE MatchLen = @Best AND Lat IS NOT NULL AND Lon IS NOT NULL ORDER BY BranchName, BranchId;

    SELECT TOP (@Top) x.BranchId, x.BranchName, x.ParentName, x.Address, x.Pincode, x.MatchLen, x.IsBest,
           x.DistanceKm, @AnchorId AS AnchorId,
           ROW_NUMBER() OVER (ORDER BY x.IsBest DESC, CASE WHEN x.DistanceKm IS NULL THEN 1 ELSE 0 END, x.DistanceKm,
                                       x.MatchLen DESC, x.BranchName) AS Rnk
    FROM (
        SELECT s.BranchId, s.BranchName, s.ParentName, s.Address, s.Pincode, s.MatchLen,
               CAST(CASE WHEN s.MatchLen = @Best THEN 1 ELSE 0 END AS BIT) AS IsBest,
               CAST(CASE WHEN @AnchorId IS NOT NULL AND s.Lat IS NOT NULL AND s.Lon IS NOT NULL
                         THEN geography::Point(CAST(@ALat AS FLOAT), CAST(@ALon AS FLOAT), 4326)
                                .STDistance(geography::Point(CAST(s.Lat AS FLOAT), CAST(s.Lon AS FLOAT), 4326)) / 1000.0
                    END AS DECIMAL(9,1)) AS DistanceKm
        FROM #S s
        WHERE s.MatchLen >= 3 OR @AnchorId IS NOT NULL
    ) x
    ORDER BY x.IsBest DESC, CASE WHEN x.DistanceKm IS NULL THEN 1 ELSE 0 END, x.DistanceKm, x.MatchLen DESC, x.BranchName;
END
GO

-- ===========================================================================
-- §3 EPCRM ONLY — showroom coordinates. ONE REPLACEABLE BLOCK.
-- ---------------------------------------------------------------------------
-- Source: OpenStreetMap (Nominatim search, 2026-12-02, data (c) OpenStreetMap
-- contributors, ODbL) for each showroom's locality / road as written in its
-- tblBranch.Address — LOCALITY-LEVEL, not the shop door (EP's own store list
-- with map pins was not found on the web: no official locator; third-party
-- listings give addresses without coordinates). The owner will send the final
-- list: replace the VALUES rows below (Id, Latitude, Longitude) and re-run
-- this batch; nothing else depends on these numbers.
-- Shared localities (same point): 22/23 Preet Vihar; 14/18 Janakpuri.
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
    UPDATE b SET Latitude = v.Lat, Longitude = v.Lon
    FROM dbo.tblBranch b
    JOIN (VALUES
        (11, 28.6957193, 77.1755050),   -- Ashok Vihar Phase-2               OSM way/970819626
        (12, 28.5624092, 77.2072685),   -- Yusuf Sarai Market                OSM node/5569852610
        (13, 28.5911287, 77.0694234),   -- Dwarka Sector 6 & 7 crossing      OSM node/1667599196
        (14, 28.6219272, 77.0874757),   -- Janakpuri (locality)              OSM relation/3448436
        (15, 28.6296489, 77.1119344),   -- Hari Nagar (locality)             OSM relation/3585338
        (16, 28.6703769, 77.2782957),   -- Kanti Nagar Extension             OSM node/3837776888
        (17, 28.5677711, 77.2416461),   -- Lajpat Nagar (post office)        OSM way/352723657
        (18, 28.6219272, 77.0874757),   -- Janakpuri (locality; DDA complex not in OSM search)  OSM relation/3448436
        (19, 28.6160023, 76.9846732),   -- Maksudabad, Najafgarh             OSM relation/3715230
        (20, 28.8501613, 77.0874733),   -- Railway Road, Narela              OSM way/1426345052
        (21, 28.7032676, 77.1322497),   -- Pitampura (Madhuban Chowk)        OSM node/663765153
        (22, 28.6414409, 77.2952594),   -- Preet Vihar                       OSM node/663793549
        (23, 28.6414409, 77.2952594),   -- Preet Vihar                       OSM node/663793549
        (24, 28.6695782, 77.0959560),   -- Paschim Vihar (locality)          OSM relation/3529298
        (25, 28.7063083, 77.1087892),   -- Rohini (locality)                 OSM relation/21182288
        (26, 28.6511896, 77.1242597),   -- Rajouri Garden metro              OSM node/6453992648
        (27, 28.5859569, 77.0713332),   -- Shaheed Ramphal Chowk Road        OSM way/1425310869
        (28, 28.6215226, 77.0611064),   -- Uttam Nagar                       OSM node/7840142234
        (29, 28.6282348, 77.2714549),   -- Vikas Marg, Laxmi Nagar           OSM way/81061277
        (30, 28.6631540, 77.4304870),   -- Ambedkar Road, Ghaziabad          OSM way/292483751
        (31, 28.6380466, 77.3644168),   -- Indirapuram (locality)            OSM way/113685210
        (32, 28.6054205, 77.4274445),   -- Gaur City, Greater Noida West     OSM node/11054398266
        (33, 28.6818623, 77.4461161),   -- Raj Nagar, Ghaziabad              OSM way/1273840742
        (34, 29.9856799, 77.5040646),   -- Saharanpur (city)                 OSM relation/1958012
        (35, 29.7109490, 77.0132470),   -- Kunjpura Road, Karnal             OSM way/169269236
        (36, 29.3912720, 76.9771681),   -- Panipat (city)                    OSM node/245768111
        (37, 28.9010899, 76.5801935),   -- Rohtak (city)                     OSM node/1397139972
        (38, 28.9953758, 77.0233627),   -- Sonipat (city)                    OSM node/245767308
        (39, 30.1173220, 77.2876637)    -- Jagadhri Road, Yamunanagar        OSM node/1191194121
    ) v (Id, Lat, Lon) ON v.Id = b.Id
    WHERE b.Kind = 'store'
      AND (b.Latitude IS NULL OR b.Latitude <> v.Lat OR b.Longitude IS NULL OR b.Longitude <> v.Lon);
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT name FROM sys.parameters WHERE object_id = OBJECT_ID('dbo.sp_SaveBranch') AND name IN ('@Latitude','@Longitude');  -- 2
--   SELECT OBJECT_ID('dbo.sp_RoutePin');                                                    -- not NULL
--   EPCRM: SELECT COUNT(*) FROM dbo.tblBranch WHERE Kind = 'store' AND Latitude IS NOT NULL;   -- 29
--   EXEC dbo.sp_RoutePin @CompId = <comp>, @Pincode = '110085';
--     -- Rnk 1 EP Rohini, MatchLen 6, IsBest 1, DistanceKm 0.0; then the nearest by km (Pitampura ~2.3)
--   EXEC dbo.sp_RoutePin @CompId = <comp>, @Pincode = '110086';   -- no exact store: best MatchLen 5 (110085 Rohini) first
--   EXEC dbo.sp_RoutePin @CompId = <comp>, @Pincode = '560001';   -- empty (no showroom shares 560)
--   EXEC dbo.sp_LookupModel @CompId = <comp>, @UserId = <a Rohini salesperson>, @Q = N'<model>';
--     -- RS2 DistanceKm filled for stores holding stock, nearest first
--   Office form (rolled back):
--     BEGIN TRAN;
--     EXEC dbo.sp_SaveBranch @Id = 25, @BranchName = 'EP Rohini', @ParentId = 2, @Address = N'Rohini, Delhi 110085', @CompId = <comp>,
--          @Latitude = '28.7', @Longitude = '';                 -- 400 'Give both latitude and longitude, or neither'
--     EXEC dbo.sp_SaveBranch ... @Latitude = '', @Longitude = '';   -- 200; Latitude / Longitude NULL
--     ROLLBACK;
-- ===========================================================================
