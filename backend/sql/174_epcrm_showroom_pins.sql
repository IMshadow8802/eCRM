-- ===========================================================================
-- 174 — EPCRM showroom map pins from the owner's list (2026-12-02)
--
-- Replaces 169's approximate (OpenStreetMap) coordinates with Electronic
-- Paradise's own Google pins, matched code → showroom by name and location.
-- EPCRM only; data only (tblBranch.Latitude / Longitude). Safe to re-run.
--
-- Not changed: EP Preet Vihar 2 (Id 23) — no pin in the list (the old system
-- also marks it "Pin to check"); it keeps 169's approximate point.
-- Codes in the list that match none of the 29 showrooms (not applied):
--   BVR 28.705080,77.085815 · DLW 28.684813,77.004738 · HRW 29.670412,77.000137
--   SEC65 28.678568,77.431244 · UN 28.681215,77.085358
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF DB_NAME() = N'EPCRM'
BEGIN
    UPDATE b SET b.Latitude = v.Lat, b.Longitude = v.Lng
    FROM dbo.tblBranch b
    JOIN (VALUES
        (30, 'ARD', 28.662046, 77.435112),   -- EP Ghaziabad - Ambedkar Road
        (11, 'AVR', 28.691471, 77.176567),   -- EP Ashok Vihar
        (13, 'DWK', 28.603733, 77.056381),   -- EP Dwarka
        (31, 'IPM', 28.639261, 77.362389),   -- EP Indirapuram - Orange County
        (14, 'JPR', 28.628548, 77.091064),   -- EP Janakpuri - B-1/2
        (15, 'JRD', 28.628651, 77.099571),   -- EP Hari Nagar - Jail Road
        (16, 'KNR', 28.671480, 77.280228),   -- EP Kanti Nagar Extension
        (35, 'KRL', 29.691225, 76.992699),   -- EP Karnal
        (17, 'LNR', 28.567411, 77.244446),   -- EP Lajpat Nagar
        (18, 'NDC', 28.633844, 77.089401),   -- EP Janakpuri - DDA Complex
        (32, 'NEX', 28.607813, 77.436890),   -- EP Greater Noida West - Galaxy Plaza
        (19, 'NJF', 28.614897, 76.984627),   -- EP Najafgarh
        (20, 'NRL', 28.851151, 77.087883),   -- EP Narela
        (36, 'PNP', 29.396738, 76.969093),   -- EP Panipat
        (21, 'PPR', 28.699478, 77.138222),   -- EP Pitampura - Vaishali
        (22, 'PRT', 28.639189, 77.292442),   -- EP Preet Vihar
        (24, 'PVR', 28.671021, 77.110786),   -- EP Paschim Vihar
        (33, 'RDC', 28.673529, 77.443367),   -- EP Raj Nagar - District Centre
        (25, 'RHN', 28.699110, 77.118660),   -- EP Rohini
        (27, 'RPC', 28.589531, 77.071571),   -- EP Ramphal Chowk - Dwarka Sec 7
        (28, 'UTN', 28.623587, 77.062622),   -- EP Uttam Nagar
        (29, 'VMG', 28.633518, 77.281601),   -- EP Laxmi Nagar - Vikas Marg
        (39, 'YMN', 30.132864, 77.294022),   -- EP Yamunanagar
        (12, 'YSR', 28.558634, 77.207115),   -- EP Green Park - Yusuf Sarai
        (38, 'SNP', 28.991917, 77.019997),   -- EP Sonipat
        (34, 'SPR', 29.964535, 77.555412),   -- EP Saharanpur
        (26, 'RJG', 28.644808, 77.127571),   -- EP Rajouri Garden
        (37, 'RTK', 28.894108, 76.597870)    -- EP Rohtak
    ) v (Id, EpCode, Lat, Lng) ON v.Id = b.Id AND b.Kind = 'store';
    PRINT CONCAT('174: showroom pins set: ', @@ROWCOUNT);   -- expect 28
END
GO

-- Verify after apply (EPCRM):
--   SELECT Id, BranchName, Latitude, Longitude FROM dbo.tblBranch WHERE Kind = 'store' ORDER BY Id;
--   -- 28 rows match the list above; Id 23 keeps its 169 value.
