-- ===========================================================================
-- 166 — EPCRM ONLY: Electronic Paradise shop-floor data. Showrooms 11-39 become
--       Kind 'store' with their PIN and stock-sheet code, a Samsung brand on
--       the 58 TVs, the nightly summary at 21:30.
-- ---------------------------------------------------------------------------
-- Plan: docs/superpowers/plans/2026-12-01-epcrm-shop-floor.md §2 / §12 (+ §16).
-- Apply by hand (CLAUDE.md §0.2) with QUOTED_IDENTIFIER ON (-I), on EPCRM only,
-- after 162-165:
--   sqlcmd -I -S <server> -d EPCRM -i 166_epcrm_shop_data.sql
-- The first batch refuses any other database.
--
-- Not here: the lead_source Code 'walkin' (164 sets it in every database);
-- godowns (EP's warehouse names are unknown; add them as offices with
-- Kind 'godown' + a StockCode when known); latitude / longitude (feature 5).
-- Offices 1-4 (head office + three regions) stay 'office'.
-- Idempotent: every statement re-runs to the same result.
-- ===========================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

DECLARE @db166 NVARCHAR(128) = DB_NAME();
IF @db166 <> N'EPCRM'
BEGIN
    RAISERROR('166 is for EPCRM only (this database is %s). Nothing was changed.', 16, 1, @db166);
    SET NOEXEC ON;
END
GO
IF COL_LENGTH('dbo.tblBranch', 'StockCode') IS NULL OR COL_LENGTH('dbo.tblCompanySetting', 'SummaryAtMin') IS NULL
BEGIN
    RAISERROR('166: apply 162-165 first. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

-- §1 showrooms: kind, PIN (the last 6 characters of Address when they are a PIN), stock code
UPDATE b
   SET Kind      = 'store',
       Pincode   = CASE WHEN RIGHT(b.Address, 6) LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]' THEN RIGHT(b.Address, 6) ELSE b.Pincode END,
       StockCode = v.StockCode
FROM dbo.tblBranch b
JOIN (VALUES (11, 'ASHOKVIHAR'),  (12, 'GREENPARK'),   (13, 'DWARKA'),      (14, 'JANAKPURI1'),
             (15, 'HARINAGAR'),   (16, 'KANTINAGAR'),  (17, 'LAJPATNAGAR'), (18, 'JANAKPURI2'),
             (19, 'NAJAFGARH'),   (20, 'NARELA'),      (21, 'PITAMPURA'),   (22, 'PREETVIHAR1'),
             (23, 'PREETVIHAR2'), (24, 'PASCHIMVIHAR'),(25, 'ROHINI'),      (26, 'RAJOURI'),
             (27, 'RAMPHAL'),     (28, 'UTTAMNAGAR'),  (29, 'LAXMINAGAR'),  (30, 'GHAZIABAD'),
             (31, 'INDIRAPURAM'), (32, 'GRNOIDAWEST'), (33, 'RAJNAGAR'),    (34, 'SAHARANPUR'),
             (35, 'KARNAL'),      (36, 'PANIPAT'),     (37, 'ROHTAK'),      (38, 'SONIPAT'),
             (39, 'YAMUNANAGAR')) v (Id, StockCode) ON v.Id = b.Id;
GO

-- §2 brand: Samsung, on every product of every company in this database
INSERT INTO dbo.tblLookup (CompId, Kind, Value, SortOrder, Code)
SELECT c.CompId, 'brand', N'Samsung', 1, 'samsung'
FROM (SELECT DISTINCT CompId FROM dbo.tblProduct) c
WHERE NOT EXISTS (SELECT 1 FROM dbo.tblLookup l WHERE l.CompId = c.CompId AND l.Kind = 'brand' AND l.Value = N'Samsung' AND l.IsActive = 1);

UPDATE p SET BrandId = l.Id
FROM dbo.tblProduct p
JOIN dbo.tblLookup l ON l.CompId = p.CompId AND l.Kind = 'brand' AND l.Value = N'Samsung' AND l.IsActive = 1
WHERE p.BrandId IS NULL;
GO

-- §3 nightly summary at 21:30
UPDATE dbo.tblCompanySetting SET SummaryAtMin = 1290, UpdatedAt = GETDATE()
WHERE ISNULL(SummaryAtMin, -1) <> 1290;
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only)
-- ---------------------------------------------------------------------------
--   SELECT Id, BranchName, Kind, Pincode, StockCode FROM dbo.tblBranch ORDER BY Id;
--     -- 1-4 office, NULL PIN / code; 11-39 store, a 6-digit PIN each, the codes above
--   SELECT COUNT(*) FROM dbo.tblBranch WHERE Kind = 'store' AND Pincode IS NOT NULL AND StockCode IS NOT NULL;   -- 29
--   SELECT Id, Value, Code FROM dbo.tblLookup WHERE Kind = 'brand';                       -- Samsung
--   SELECT COUNT(*) FROM dbo.tblProduct WHERE BrandId IS NULL;                            -- 0
--   SELECT CompId, SummaryAtMin FROM dbo.tblCompanySetting;                               -- 1290
--   SELECT Id, Value, Code FROM dbo.tblLookup WHERE Kind = 'lead_source' AND Code = 'walkin';   -- 1 row (from 164)
-- ===========================================================================
