/* =============================================================================
   181_epcrm_video_demo_cleanup.sql — removes the DEMO records made for the
   PRD Infotech CRM training videos (2026-12-04) from the EPCRM database only.

   Default @DryRun = 1: prints how many rows each step WOULD delete, changes nothing.
   Set @DryRun = 0 to delete (one transaction; any error rolls everything back).
   Every delete is by recorded Id (video/created_ids.json) and, where a table has
   no Id, by the DEMO record it hangs off. Compile-checked (NOEXEC) on EPCRM 2026-12-04.

   Kept on purpose (decide separately):
     - tblProductImport 60 header row and stock "as of" time it set (harmless log).
     - tblNotifications rows created by the demo actions (no clean key; the
       DELETE below removes those for demo.mgr / demo.sales only).
     - Audit log rows (history of who did what; never deleted).

   Verify after apply: the SELECT at the bottom returns 0 in every column.
   ========================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
DECLARE @db SYSNAME = DB_NAME();
IF @db <> N'EPCRM' BEGIN RAISERROR(N'Refused: run this only on EPCRM (current: %s).', 16, 1, @db); RETURN; END;

DECLARE @DryRun BIT = 1;
DECLARE @CompId BIGINT = 1;

DECLARE @WalkIns   TABLE (Id INT PRIMARY KEY); INSERT @WalkIns   VALUES (650),(651),(652),(653),(654),(655),(656),(657),(658),(659);
DECLARE @Leads     TABLE (Id INT PRIMARY KEY); INSERT @Leads     VALUES (912),(913),(914),(915);
DECLARE @Products  TABLE (Id INT PRIMARY KEY); INSERT @Products  VALUES (108),(109),(110),(111),(112);
DECLARE @Users     TABLE (Id INT PRIMARY KEY); INSERT @Users     VALUES (1070),(1071);
DECLARE @Branches  TABLE (Id INT PRIMARY KEY); INSERT @Branches  VALUES (40),(41),(42);
DECLARE @Lookups   TABLE (Id INT PRIMARY KEY); INSERT @Lookups   VALUES (83),(84),(85);
DECLARE @Alerts    TABLE (Id INT PRIMARY KEY); INSERT @Alerts    VALUES (63),(64),(65);
DECLARE @Comms     TABLE (Id INT PRIMARY KEY); INSERT @Comms     VALUES (234),(235);
-- Customers: the one made in the Owner video, plus store customers the demo sales created.
DECLARE @Customers TABLE (Id INT PRIMARY KEY);
INSERT @Customers SELECT Id FROM tblCustomer WHERE CompId = @CompId AND Id = 311
  UNION SELECT c.Id FROM tblCustomer c JOIN tblWalkIn w ON w.CustomerId = c.Id
        WHERE w.Id IN (SELECT Id FROM @WalkIns) AND c.Name LIKE N'DEMO%'
  UNION SELECT c.Id FROM tblCustomer c JOIN tblLeads l ON l.CustomerId = c.Id
        WHERE l.Id IN (SELECT Id FROM @Leads) AND c.Name LIKE N'DEMO%';

-- Safety: every listed lead / walk-in / product / customer / user must still look like a DEMO record.
IF EXISTS (SELECT 1 FROM tblLeads    WHERE Id IN (SELECT Id FROM @Leads)    AND Name NOT LIKE N'DEMO%')
OR EXISTS (SELECT 1 FROM tblProduct  WHERE Id IN (SELECT Id FROM @Products) AND Code NOT LIKE N'DEMO-%')
OR EXISTS (SELECT 1 FROM tblUser     WHERE Id IN (SELECT Id FROM @Users)    AND Username NOT LIKE N'demo.%')
OR EXISTS (SELECT 1 FROM tblBranch   WHERE Id IN (SELECT Id FROM @Branches) AND BranchName NOT LIKE N'DEMO%')
OR EXISTS (SELECT 1 FROM tblLookup   WHERE Id IN (SELECT Id FROM @Lookups)  AND Value NOT LIKE N'DEMO%')
OR EXISTS (SELECT 1 FROM tblWalkIn   WHERE Id IN (SELECT Id FROM @WalkIns)  AND Name IS NOT NULL AND Name NOT LIKE N'DEMO%')
BEGIN RAISERROR(N'Refused: an Id no longer points at a DEMO record. Re-check created_ids.json.', 16, 1); RETURN; END;

-- What would go, per table.
SELECT step, n FROM (VALUES
 ('tblPartnerCommission', (SELECT COUNT(*) FROM tblPartnerCommission WHERE Id IN (SELECT Id FROM @Comms) OR WalkInId IN (SELECT Id FROM @WalkIns) OR LeadId IN (SELECT Id FROM @Leads))),
 ('tblFloorAlert',        (SELECT COUNT(*) FROM tblFloorAlert WHERE Id IN (SELECT Id FROM @Alerts) OR WalkInId IN (SELECT Id FROM @WalkIns))),
 ('tblWalkIn',            (SELECT COUNT(*) FROM tblWalkIn WHERE Id IN (SELECT Id FROM @WalkIns))),
 ('tblCall',              (SELECT COUNT(*) FROM tblCall WHERE LeadId IN (SELECT Id FROM @Leads))),
 ('tblFollowUp',          (SELECT COUNT(*) FROM tblFollowUp WHERE LeadId IN (SELECT Id FROM @Leads))),
 ('tblLeadActivity',      (SELECT COUNT(*) FROM tblLeadActivity WHERE LeadId IN (SELECT Id FROM @Leads))),
 ('tblLeadAssignment',    (SELECT COUNT(*) FROM tblLeadAssignment WHERE LeadId IN (SELECT Id FROM @Leads))),
 ('tblLeadStatusHistory', (SELECT COUNT(*) FROM tblLeadStatusHistory WHERE LeadId IN (SELECT Id FROM @Leads))),
 ('tblQuotation',         (SELECT COUNT(*) FROM tblQuotation WHERE LeadId IN (SELECT Id FROM @Leads))),
 ('tblLeads',             (SELECT COUNT(*) FROM tblLeads WHERE Id IN (SELECT Id FROM @Leads))),
 ('tblCustomer',          (SELECT COUNT(*) FROM tblCustomer WHERE Id IN (SELECT Id FROM @Customers))),
 ('tblStock',             (SELECT COUNT(*) FROM tblStock WHERE ProductId IN (SELECT Id FROM @Products) OR BranchId IN (SELECT Id FROM @Branches))),
 ('tblProductPriceLog',   (SELECT COUNT(*) FROM tblProductPriceLog WHERE ProductId IN (SELECT Id FROM @Products))),
 ('tblProduct',           (SELECT COUNT(*) FROM tblProduct WHERE Id IN (SELECT Id FROM @Products))),
 ('tblFootfall',          (SELECT COUNT(*) FROM tblFootfall WHERE CompId = @CompId AND BranchId = 25 AND Day = '2026-12-04' AND DoorCount = 24)),
 ('tblNotifications',     (SELECT COUNT(*) FROM tblNotifications WHERE UserId IN (SELECT Id FROM @Users))),
 ('tblUserSession',       (SELECT COUNT(*) FROM tblUserSession WHERE UserId IN (SELECT Id FROM @Users))),
 ('tblUserGroupMap',      (SELECT COUNT(*) FROM tblUserGroupMap WHERE UserId IN (SELECT Id FROM @Users))),
 ('tblUserBranchAccess',  (SELECT COUNT(*) FROM tblUserBranchAccess WHERE UserId IN (SELECT Id FROM @Users) OR BranchId IN (SELECT Id FROM @Branches))),
 ('tblUser',              (SELECT COUNT(*) FROM tblUser WHERE Id IN (SELECT Id FROM @Users))),
 ('tblBranch',            (SELECT COUNT(*) FROM tblBranch WHERE Id IN (SELECT Id FROM @Branches))),
 ('tblLookup',            (SELECT COUNT(*) FROM tblLookup WHERE Id IN (SELECT Id FROM @Lookups)))
) v(step, n);

IF @DryRun = 1 BEGIN PRINT N'Dry run: nothing deleted. Set @DryRun = 0 to delete.'; RETURN; END;

BEGIN TRAN;
  DELETE FROM tblPartnerCommission WHERE Id IN (SELECT Id FROM @Comms) OR WalkInId IN (SELECT Id FROM @WalkIns) OR LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblFloorAlert        WHERE Id IN (SELECT Id FROM @Alerts) OR WalkInId IN (SELECT Id FROM @WalkIns);
  DELETE FROM tblWalkIn            WHERE Id IN (SELECT Id FROM @WalkIns);
  DELETE FROM tblCall              WHERE LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblFollowUp          WHERE LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblLeadActivity      WHERE LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblLeadAssignment    WHERE LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblLeadStatusHistory WHERE LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblQuotation         WHERE LeadId IN (SELECT Id FROM @Leads);
  DELETE FROM tblLeads             WHERE Id IN (SELECT Id FROM @Leads);
  DELETE FROM tblCustomer          WHERE Id IN (SELECT Id FROM @Customers);
  DELETE FROM tblStock             WHERE ProductId IN (SELECT Id FROM @Products) OR BranchId IN (SELECT Id FROM @Branches);
  DELETE FROM tblProductPriceLog   WHERE ProductId IN (SELECT Id FROM @Products);
  DELETE FROM tblProduct           WHERE Id IN (SELECT Id FROM @Products);
  DELETE FROM tblFootfall          WHERE CompId = @CompId AND BranchId = 25 AND Day = '2026-12-04' AND DoorCount = 24;
  DELETE FROM tblNotifications     WHERE UserId IN (SELECT Id FROM @Users);
  DELETE FROM tblUserSession       WHERE UserId IN (SELECT Id FROM @Users);
  DELETE FROM tblUserGroupMap      WHERE UserId IN (SELECT Id FROM @Users);
  DELETE FROM tblUserBranchAccess  WHERE UserId IN (SELECT Id FROM @Users) OR BranchId IN (SELECT Id FROM @Branches);
  DELETE FROM tblUser              WHERE Id IN (SELECT Id FROM @Users);
  DELETE FROM tblBranch            WHERE Id IN (SELECT Id FROM @Branches);
  DELETE FROM tblLookup            WHERE Id IN (SELECT Id FROM @Lookups);
COMMIT;
PRINT N'Deleted.';

/* Verify after apply (all zero):
SELECT (SELECT COUNT(*) FROM tblWalkIn WHERE Id BETWEEN 650 AND 659) walkins,
       (SELECT COUNT(*) FROM tblLeads WHERE Id IN (912,913,914,915)) leads,
       (SELECT COUNT(*) FROM tblProduct WHERE Code LIKE 'DEMO-%') products,
       (SELECT COUNT(*) FROM tblUser WHERE Username LIKE 'demo.%') users,
       (SELECT COUNT(*) FROM tblBranch WHERE BranchName LIKE 'DEMO%') branches,
       (SELECT COUNT(*) FROM tblLookup WHERE Value LIKE 'DEMO%') lookups,
       (SELECT COUNT(*) FROM tblCustomer WHERE Name LIKE 'DEMO%') customers;
*/
