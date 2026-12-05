-- ===========================================================================
-- 185 — trim spaces around user names (2026-12-05)
--
-- SolarCRM (and its copy DemoCRM) had 10 users saved as "Kasak ", "Ashish ", ...
-- which showed as "Ashish 's numbers" on the calling screens. The user form trims
-- from now on (userController.save / updateMyProfile); this cleans the old rows.
-- Sign-in is unaffected: SQL Server already ignores trailing spaces when comparing.
-- Safe on every client DB (0 rows where nothing needs trimming); safe to re-run.
-- A username whose trimmed form already belongs to someone else is left alone.
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOCOUNT ON;
GO

UPDATE u SET u.Username = LTRIM(RTRIM(u.Username))
FROM dbo.tblUser u
WHERE DATALENGTH(u.Username) <> DATALENGTH(LTRIM(RTRIM(u.Username)))
  AND NOT EXISTS (SELECT 1 FROM dbo.tblUser o
                  WHERE o.Id <> u.Id AND o.CompId = u.CompId AND o.Username = LTRIM(RTRIM(u.Username)));
PRINT CONCAT('185: usernames trimmed: ', @@ROWCOUNT);

UPDATE dbo.tblUser SET FullName = LTRIM(RTRIM(FullName))
WHERE DATALENGTH(FullName) <> DATALENGTH(LTRIM(RTRIM(FullName)));
PRINT CONCAT('185: full names trimmed: ', @@ROWCOUNT);
GO

-- Verify after apply (0 rows):
--   SELECT Id, '[' + Username + ']', '[' + FullName + ']' FROM dbo.tblUser
--   WHERE DATALENGTH(Username) <> DATALENGTH(LTRIM(RTRIM(Username))) OR DATALENGTH(FullName) <> DATALENGTH(LTRIM(RTRIM(FullName)));
