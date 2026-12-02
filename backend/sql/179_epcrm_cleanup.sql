-- ===========================================================================
-- 179 — EPCRM: remove the test artefacts before the demo (2026-12-02)
--
-- EPCRM ONLY. On any other database the batch prints a line and returns.
--
-- HOW TO RUN
--   1. Run the file as it is: @DryRun = 1 → it only SELECTs how many rows of
--      each kind would go (and a sample of the names). Nothing changes.
--   2. Read the counts. If they look right, set @DryRun = 0 below and run the
--      file again: everything is deleted inside ONE transaction (any error
--      rolls all of it back), children before parents.
--   Run it before EPCRM is used for real: anything typed into the shop-floor
--   screens after the seed (floor alerts, door counts) counts as testing.
--
-- WHAT IS A TEST ARTEFACT (found by reading [EPCRM] on 2026-12-02)
--   The demo seed finished at 2026-12-01 23:05:11 (450 walk-ins Id 1–450,
--   211 leads, 119 customers, 69 products, import 1 "EP price list v3
--   (seed).xlsx", 7 days of door counts, 159 staff commissions). Every
--   test row was written after it and carries a tag:
--     walk-ins / leads / customers  Name starts E2E · T45 · T6 · T78 · V167 ·
--                                   UX (incl. UXFIX) · UI Test · or is
--                                   "Phone Buyer" — and created after the seed
--     tickets                       Subject starts T78 (or another tag), or the
--                                   customer / linked lead is a test one
--     products                      Code E2E…, V167-…, UI-TEST-…
--     price imports                 FileName e2e-… · v167… · pl.csv
--     partners                      Name starts T45 Partner (or another tag)
--     brand                         lookup "V167Brand"
--     floor alerts                  every alert (none were seeded)
--     door counts                   rows typed after the seed (incl. the
--                                   October days a test filled in)
--     user                          t78.nomgr (deactivated test login)
--   Plus everything that hangs off those: follow-ups, lead activity /
--   assignment / status history, calls, quotations, ticket activity / status
--   history / assignment, custom-field values, attachments rows,
--   commissions, notifications, audit-log rows.
--   One REAL product was edited by a test import (import 2, pl.csv):
--   QA55QN70HAULXL price 73300→76000, MRP 95300→99000, incentive 500→600.
--   Those three values are put back from the price log. Its stock rows at EP
--   Rohini / EP Rajouri (from the same import) keep their quantities; their
--   ImportId is cleared because the import row goes.
--
-- KEPT: the seeded 7-day history (walk-ins, leads, customers, follow-ups,
--   commissions), the 29 stores and offices, real users, roles, lookups,
--   products, stock, the daily summary of 2026-12-01, sign-in sessions and
--   the login / settings rows of the audit log.
--
-- At the end: an OPTIONAL, commented-out block that wipes ALL transactional
-- data before go-live.
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

DECLARE @DryRun BIT = 1;            -- 1 = counts only. Set to 0 to delete.

IF DB_NAME() <> N'EPCRM'
BEGIN
    PRINT '179 is for EPCRM only; nothing done on ' + DB_NAME() + '.';
    RETURN;
END

DECLARE @SeedEnd DATETIME = '2026-12-01T23:10:00';   -- the seed finished 23:05:11
DECLARE @TestUser INT = (SELECT Id FROM dbo.tblUser WHERE Username = 't78.nomgr');

-- ---------------------------------------------------------------------------
-- §0 The sets (temp tables; nothing is changed here)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #w, #l, #c, #t, #p, #i, #pt, #fa, #br;
CREATE TABLE #w  (Id BIGINT PRIMARY KEY);   -- walk-ins
CREATE TABLE #l  (Id BIGINT PRIMARY KEY);   -- leads
CREATE TABLE #c  (Id BIGINT PRIMARY KEY);   -- customers
CREATE TABLE #t  (Id BIGINT PRIMARY KEY);   -- tickets
CREATE TABLE #p  (Id BIGINT PRIMARY KEY);   -- products
CREATE TABLE #i  (Id BIGINT PRIMARY KEY);   -- price imports
CREATE TABLE #pt (Id BIGINT PRIMARY KEY);   -- partners
CREATE TABLE #fa (Id BIGINT PRIMARY KEY);   -- floor alerts
CREATE TABLE #br (Id BIGINT PRIMARY KEY);   -- brand lookups

-- A name is a test name when it starts with one of the tags.
INSERT INTO #w (Id)
SELECT Id FROM dbo.tblWalkIn
WHERE CreatedAt > @SeedEnd
  AND (Name LIKE 'E2E %' OR Name LIKE 'T45 %' OR Name LIKE 'T6 %' OR Name LIKE 'T78%' OR Name LIKE 'V167%'
       OR Name LIKE 'UX%' OR Name LIKE 'UI Test%' OR Name LIKE 'Phone Buyer%');

INSERT INTO #pt (Id)
SELECT Id FROM dbo.tblPartner
WHERE CreatedAt > @SeedEnd
  AND (Name LIKE 'T45 %' OR Name LIKE 'E2E %' OR Name LIKE 'V167%' OR Name LIKE 'UX%' OR Name LIKE 'T78%');

INSERT INTO #l (Id)
SELECT Id FROM dbo.tblLeads
WHERE CreatedAt > @SeedEnd
  AND (Name LIKE 'E2E %' OR Name LIKE 'T45 %' OR Name LIKE 'T6 %' OR Name LIKE 'T78%' OR Name LIKE 'V167%'
       OR Name LIKE 'UX%' OR Name LIKE 'UI Test%' OR Name LIKE 'Phone Buyer%'
       OR PartnerId IN (SELECT Id FROM #pt)
       OR Id IN (SELECT w.LeadId FROM dbo.tblWalkIn w JOIN #w ON #w.Id = w.Id WHERE w.LeadId IS NOT NULL));

INSERT INTO #c (Id)
SELECT Id FROM dbo.tblCustomer
WHERE CreatedAt > @SeedEnd
  AND (Name LIKE 'E2E %' OR Name LIKE 'T45 %' OR Name LIKE 'T6 %' OR Name LIKE 'T78%' OR Name LIKE 'V167%'
       OR Name LIKE 'UX%' OR Name LIKE 'UI Test%' OR Name LIKE 'Phone Buyer%'
       OR Id IN (SELECT w.CustomerId FROM dbo.tblWalkIn w JOIN #w ON #w.Id = w.Id WHERE w.CustomerId IS NOT NULL));

INSERT INTO #t (Id)
SELECT Id FROM dbo.tblTicket
WHERE CreatedAt > @SeedEnd
  AND (Subject LIKE 'T78%' OR Subject LIKE 'E2E%' OR Subject LIKE 'T45%' OR Subject LIKE 'T6 %' OR Subject LIKE 'V167%'
       OR Subject LIKE 'UX%' OR Subject LIKE 'UI Test%'
       OR CustomerId IN (SELECT Id FROM #c) OR LinkedLeadId IN (SELECT Id FROM #l));

INSERT INTO #p (Id)
SELECT Id FROM dbo.tblProduct
WHERE CreatedAt > @SeedEnd AND (Code LIKE 'E2E%' OR Code LIKE 'V167%' OR Code LIKE 'UI-TEST%');

INSERT INTO #i (Id)
SELECT Id FROM dbo.tblProductImport
WHERE ImportedAt > @SeedEnd AND (FileName LIKE 'e2e-%' OR FileName LIKE 'v167%' OR FileName = 'pl.csv');

INSERT INTO #fa (Id)
SELECT Id FROM dbo.tblFloorAlert WHERE RaisedAt > @SeedEnd OR WalkInId IN (SELECT Id FROM #w);

INSERT INTO #br (Id)
SELECT Id FROM dbo.tblLookup WHERE Kind = 'brand' AND (Value LIKE 'V167%' OR Value LIKE 'E2E%');

-- ---------------------------------------------------------------------------
-- DRY RUN: what would go
-- ---------------------------------------------------------------------------
SELECT x.Item, x.Rows FROM (VALUES
    (1,  'walk-ins',                     (SELECT COUNT(*) FROM #w)),
    (2,  'leads',                        (SELECT COUNT(*) FROM #l)),
    (3,  'customers',                    (SELECT COUNT(*) FROM #c)),
    (4,  'tickets',                      (SELECT COUNT(*) FROM #t)),
    (5,  'products',                     (SELECT COUNT(*) FROM #p)),
    (6,  'price imports',                (SELECT COUNT(*) FROM #i)),
    (7,  'partners',                     (SELECT COUNT(*) FROM #pt)),
    (8,  'floor alerts',                 (SELECT COUNT(*) FROM #fa)),
    (9,  'brand lookups',                (SELECT COUNT(*) FROM #br)),
    (10, 'follow-ups',                   (SELECT COUNT(*) FROM dbo.tblFollowUp WHERE LeadId IN (SELECT Id FROM #l))),
    (11, 'lead activity',                (SELECT COUNT(*) FROM dbo.tblLeadActivity WHERE LeadId IN (SELECT Id FROM #l))),
    (12, 'lead assignments',             (SELECT COUNT(*) FROM dbo.tblLeadAssignment WHERE LeadId IN (SELECT Id FROM #l))),
    (13, 'lead status history',          (SELECT COUNT(*) FROM dbo.tblLeadStatusHistory WHERE LeadId IN (SELECT Id FROM #l))),
    (14, 'calls',                        (SELECT COUNT(*) FROM dbo.tblCall WHERE LeadId IN (SELECT Id FROM #l) OR TicketId IN (SELECT Id FROM #t))),
    (15, 'quotations',                   (SELECT COUNT(*) FROM dbo.tblQuotation WHERE LeadId IN (SELECT Id FROM #l) OR CustomerId IN (SELECT Id FROM #c))),
    (16, 'ticket activity',              (SELECT COUNT(*) FROM dbo.tblTicketActivity WHERE TicketId IN (SELECT Id FROM #t))),
    (17, 'ticket status history',        (SELECT COUNT(*) FROM dbo.tblTicketStatusHistory WHERE TicketId IN (SELECT Id FROM #t))),
    (18, 'ticket assignments',           (SELECT COUNT(*) FROM dbo.tblTicketAssignment WHERE TicketId IN (SELECT Id FROM #t))),
    (19, 'custom-field values',          (SELECT COUNT(*) FROM dbo.tblCustomFieldValue WHERE (Entity = 'ticket' AND EntityId IN (SELECT Id FROM #t)) OR (Entity = 'lead' AND EntityId IN (SELECT Id FROM #l)))),
    (20, 'attachment rows',              (SELECT COUNT(*) FROM dbo.tblAttachment WHERE (Entity = 'ticket' AND EntityId IN (SELECT Id FROM #t)) OR (Entity = 'lead' AND EntityId IN (SELECT Id FROM #l)))),
    (21, 'commissions',                  (SELECT COUNT(*) FROM dbo.tblPartnerCommission WHERE WalkInId IN (SELECT Id FROM #w) OR LeadId IN (SELECT Id FROM #l) OR PartnerId IN (SELECT Id FROM #pt))),
    (22, 'notifications',                (SELECT COUNT(*) FROM dbo.tblNotifications WHERE (EntityType = 'floor_alert' AND EntityId IN (SELECT Id FROM #fa)) OR (EntityType = 'lead' AND EntityId IN (SELECT Id FROM #l)) OR (EntityType IN ('ticket', 'complaint') AND EntityId IN (SELECT Id FROM #t)) OR UserId = @TestUser OR ActorUserId = @TestUser)),
    (23, 'audit-log rows',               (SELECT COUNT(*) FROM dbo.tblActivityLog a WHERE a.CreatedDate > @SeedEnd AND (
                                              (a.EntityType = 'WalkIn' AND (a.EntityId IN (SELECT Id FROM #w) OR NOT EXISTS (SELECT 1 FROM dbo.tblWalkIn x WHERE x.Id = a.EntityId)))
                                           OR (a.EntityType = 'Lead' AND (a.EntityId IN (SELECT Id FROM #l) OR NOT EXISTS (SELECT 1 FROM dbo.tblLeads x WHERE x.Id = a.EntityId)))
                                           OR (a.EntityType = 'Customer' AND (a.EntityId IN (SELECT Id FROM #c) OR NOT EXISTS (SELECT 1 FROM dbo.tblCustomer x WHERE x.Id = a.EntityId)))
                                           OR (a.EntityType = 'Complaint' AND (a.EntityId IN (SELECT Id FROM #t) OR NOT EXISTS (SELECT 1 FROM dbo.tblTicket x WHERE x.Id = a.EntityId)))
                                           OR (a.EntityType = 'PriceImport' AND a.EntityId IN (SELECT Id FROM #i))
                                           OR (a.EntityType = 'Lookup' AND a.EntityId IN (SELECT Id FROM #br))
                                           OR (a.EntityType = 'User' AND a.EntityId = @TestUser) OR a.UserId = @TestUser))),
    (24, 'price-log rows',               (SELECT COUNT(*) FROM dbo.tblProductPriceLog WHERE ProductId IN (SELECT Id FROM #p) OR ImportId IN (SELECT Id FROM #i))),
    (25, 'stock rows (test products)',   (SELECT COUNT(*) FROM dbo.tblStock WHERE ProductId IN (SELECT Id FROM #p))),
    (26, 'real products price restored', (SELECT COUNT(DISTINCT ProductId) FROM dbo.tblProductPriceLog WHERE ImportId IN (SELECT Id FROM #i) AND ProductId NOT IN (SELECT Id FROM #p))),
    (27, 'door counts typed by tests',   (SELECT COUNT(*) FROM dbo.tblFootfall WHERE EnteredAt > @SeedEnd)),
    (28, 'test user t78.nomgr',          (SELECT COUNT(*) FROM dbo.tblUser WHERE Id = @TestUser)),
    -- Kept rows that point at something going: they are unlinked, never deleted.
    (29, 'KEPT rows unlinked',           (SELECT COUNT(*) FROM dbo.tblLeads WHERE Id NOT IN (SELECT Id FROM #l) AND (CustomerId IN (SELECT Id FROM #c) OR ProductId IN (SELECT Id FROM #p)))
                                       + (SELECT COUNT(*) FROM dbo.tblWalkIn WHERE Id NOT IN (SELECT Id FROM #w) AND (LeadId IN (SELECT Id FROM #l) OR CustomerId IN (SELECT Id FROM #c) OR ProductId IN (SELECT Id FROM #p) OR SoldProductId IN (SELECT Id FROM #p) OR BrandId IN (SELECT Id FROM #br)))
                                       + (SELECT COUNT(*) FROM dbo.tblTicket WHERE Id NOT IN (SELECT Id FROM #t) AND (ProductId IN (SELECT Id FROM #p) OR BrandId IN (SELECT Id FROM #br)))),
    (30, 'KEPT: walk-ins after seed',    (SELECT COUNT(*) FROM dbo.tblWalkIn WHERE CreatedAt > @SeedEnd AND Id NOT IN (SELECT Id FROM #w))),
    (31, 'KEPT: leads after seed',       (SELECT COUNT(*) FROM dbo.tblLeads WHERE CreatedAt > @SeedEnd AND Id NOT IN (SELECT Id FROM #l))),
    (32, 'KEPT: walk-ins (total)',       (SELECT COUNT(*) FROM dbo.tblWalkIn WHERE Id NOT IN (SELECT Id FROM #w)))
) x (Ord, Item, Rows)
ORDER BY x.Ord;
-- Rows 30–31 should be 0: anything there was typed after the seed WITHOUT a
-- tag. Look at it (SELECT … WHERE CreatedAt > '2026-12-01T23:10') before
-- deleting; this script leaves it alone.

SELECT TOP 40 'walk-in' Kind, w.Name FROM dbo.tblWalkIn w JOIN #w ON #w.Id = w.Id GROUP BY w.Name
UNION ALL SELECT TOP 40 'product', p.Code FROM dbo.tblProduct p JOIN #p ON #p.Id = p.Id
ORDER BY 1, 2;

IF @DryRun = 1
BEGIN
    PRINT 'Dry run: nothing deleted. Set @DryRun = 0 and run again to delete.';
    RETURN;
END

-- ---------------------------------------------------------------------------
-- §1 Delete — one transaction, children before parents
-- ---------------------------------------------------------------------------
BEGIN TRY
    BEGIN TRAN;

    -- Notifications and audit rows that point at the test records.
    DELETE FROM dbo.tblNotifications
    WHERE (EntityType = 'floor_alert' AND EntityId IN (SELECT Id FROM #fa))
       OR (EntityType = 'lead' AND EntityId IN (SELECT Id FROM #l))
       OR (EntityType IN ('ticket', 'complaint') AND EntityId IN (SELECT Id FROM #t))
       OR UserId = @TestUser OR ActorUserId = @TestUser;

    DELETE a FROM dbo.tblActivityLog a
    WHERE a.CreatedDate > @SeedEnd AND (
           (a.EntityType = 'WalkIn' AND (a.EntityId IN (SELECT Id FROM #w) OR NOT EXISTS (SELECT 1 FROM dbo.tblWalkIn x WHERE x.Id = a.EntityId)))
        OR (a.EntityType = 'Lead' AND (a.EntityId IN (SELECT Id FROM #l) OR NOT EXISTS (SELECT 1 FROM dbo.tblLeads x WHERE x.Id = a.EntityId)))
        OR (a.EntityType = 'Customer' AND (a.EntityId IN (SELECT Id FROM #c) OR NOT EXISTS (SELECT 1 FROM dbo.tblCustomer x WHERE x.Id = a.EntityId)))
        OR (a.EntityType = 'Complaint' AND (a.EntityId IN (SELECT Id FROM #t) OR NOT EXISTS (SELECT 1 FROM dbo.tblTicket x WHERE x.Id = a.EntityId)))
        OR (a.EntityType = 'PriceImport' AND a.EntityId IN (SELECT Id FROM #i))
        OR (a.EntityType = 'Lookup' AND a.EntityId IN (SELECT Id FROM #br))
        OR (a.EntityType = 'User' AND a.EntityId = @TestUser) OR a.UserId = @TestUser);

    -- Ticket children, then tickets.
    DELETE FROM dbo.tblCustomFieldValue
    WHERE (Entity = 'ticket' AND EntityId IN (SELECT Id FROM #t)) OR (Entity = 'lead' AND EntityId IN (SELECT Id FROM #l));
    DELETE FROM dbo.tblAttachment
    WHERE (Entity = 'ticket' AND EntityId IN (SELECT Id FROM #t)) OR (Entity = 'lead' AND EntityId IN (SELECT Id FROM #l));
    DELETE FROM dbo.tblCall WHERE LeadId IN (SELECT Id FROM #l) OR TicketId IN (SELECT Id FROM #t);
    DELETE FROM dbo.tblTicketActivity      WHERE TicketId IN (SELECT Id FROM #t);
    DELETE FROM dbo.tblTicketStatusHistory WHERE TicketId IN (SELECT Id FROM #t);
    DELETE FROM dbo.tblTicketAssignment    WHERE TicketId IN (SELECT Id FROM #t);
    DELETE FROM dbo.tblTicket              WHERE Id IN (SELECT Id FROM #t);

    -- Commissions (FK → walk-in, lead, partner), floor alerts (→ walk-in), then walk-ins.
    DELETE FROM dbo.tblPartnerCommission
    WHERE WalkInId IN (SELECT Id FROM #w) OR LeadId IN (SELECT Id FROM #l) OR PartnerId IN (SELECT Id FROM #pt);
    DELETE FROM dbo.tblFloorAlert WHERE Id IN (SELECT Id FROM #fa);
    UPDATE dbo.tblWalkIn SET LeadId = NULL     WHERE Id NOT IN (SELECT Id FROM #w) AND LeadId IN (SELECT Id FROM #l);
    UPDATE dbo.tblWalkIn SET CustomerId = NULL WHERE Id NOT IN (SELECT Id FROM #w) AND CustomerId IN (SELECT Id FROM #c);
    DELETE FROM dbo.tblWalkIn WHERE Id IN (SELECT Id FROM #w);

    -- Lead children, then leads (FK → partner), customers (FK ← ticket, gone), partners.
    DELETE FROM dbo.tblFollowUp          WHERE LeadId IN (SELECT Id FROM #l);
    DELETE FROM dbo.tblLeadActivity      WHERE LeadId IN (SELECT Id FROM #l);
    DELETE FROM dbo.tblLeadAssignment    WHERE LeadId IN (SELECT Id FROM #l);
    DELETE FROM dbo.tblLeadStatusHistory WHERE LeadId IN (SELECT Id FROM #l);
    DELETE FROM dbo.tblQuotation         WHERE LeadId IN (SELECT Id FROM #l) OR CustomerId IN (SELECT Id FROM #c);   -- lines cascade
    UPDATE dbo.tblLeads SET CustomerId = NULL WHERE Id NOT IN (SELECT Id FROM #l) AND CustomerId IN (SELECT Id FROM #c);
    DELETE FROM dbo.tblLeads    WHERE Id IN (SELECT Id FROM #l);
    DELETE FROM dbo.tblCustomer WHERE Id IN (SELECT Id FROM #c);
    DELETE FROM dbo.tblPartner  WHERE Id IN (SELECT Id FROM #pt);

    -- Price list: put back what a test import changed on a real product
    -- (the OldValue of its earliest test-import log row per field), then drop
    -- the test products, their stock, logs and the test imports.
    ;WITH firstLog AS (
        SELECT l.ProductId, l.Field, l.OldValue,
               ROW_NUMBER() OVER (PARTITION BY l.ProductId, l.Field ORDER BY l.ChangedAt, l.Id) AS rn
        FROM dbo.tblProductPriceLog l
        WHERE l.ImportId IN (SELECT Id FROM #i) AND l.ProductId NOT IN (SELECT Id FROM #p) AND l.IsNew = 0
    )
    UPDATE p SET
        UnitPrice = COALESCE((SELECT f.OldValue FROM firstLog f WHERE f.ProductId = p.Id AND f.Field = 'price'     AND f.rn = 1), p.UnitPrice),
        MRP       = COALESCE((SELECT f.OldValue FROM firstLog f WHERE f.ProductId = p.Id AND f.Field = 'mrp'       AND f.rn = 1), p.MRP),
        Incentive = COALESCE((SELECT f.OldValue FROM firstLog f WHERE f.ProductId = p.Id AND f.Field = 'incentive' AND f.rn = 1), p.Incentive)
    FROM dbo.tblProduct p
    WHERE p.Id IN (SELECT ProductId FROM firstLog);

    UPDATE dbo.tblLeads   SET ProductId = NULL     WHERE ProductId IN (SELECT Id FROM #p);
    UPDATE dbo.tblTicket  SET ProductId = NULL     WHERE ProductId IN (SELECT Id FROM #p);
    UPDATE dbo.tblWalkIn  SET ProductId = NULL     WHERE ProductId IN (SELECT Id FROM #p);
    UPDATE dbo.tblWalkIn  SET SoldProductId = NULL WHERE SoldProductId IN (SELECT Id FROM #p);
    UPDATE dbo.tblCallList SET ProductId = NULL    WHERE ProductId IN (SELECT Id FROM #p);
    DELETE FROM dbo.tblQuotationLine   WHERE ProductId IN (SELECT Id FROM #p);
    DELETE FROM dbo.tblStock           WHERE ProductId IN (SELECT Id FROM #p);
    UPDATE dbo.tblStock SET ImportId = NULL WHERE ImportId IN (SELECT Id FROM #i);
    DELETE FROM dbo.tblProductPriceLog WHERE ProductId IN (SELECT Id FROM #p) OR ImportId IN (SELECT Id FROM #i);
    DELETE FROM dbo.tblProductImport   WHERE Id IN (SELECT Id FROM #i);
    DELETE FROM dbo.tblProduct         WHERE Id IN (SELECT Id FROM #p);

    -- The test brand (no real product, walk-in or ticket uses it once the test products are gone).
    UPDATE dbo.tblProduct SET BrandId = NULL WHERE BrandId IN (SELECT Id FROM #br);
    UPDATE dbo.tblWalkIn  SET BrandId = NULL WHERE BrandId IN (SELECT Id FROM #br);
    UPDATE dbo.tblTicket  SET BrandId = NULL WHERE BrandId IN (SELECT Id FROM #br);
    DELETE FROM dbo.tblLookup WHERE Id IN (SELECT Id FROM #br);

    -- Door counts typed during testing (the seed's 7 days stay).
    DELETE FROM dbo.tblFootfall WHERE EnteredAt > @SeedEnd;

    -- The deactivated test login. Its own rows go; the user row goes only when
    -- nothing else still names it, else it stays deactivated.
    IF @TestUser IS NOT NULL
    BEGIN
        DELETE FROM dbo.tblUserSession             WHERE UserId = @TestUser;
        DELETE FROM dbo.tblPresenceDay             WHERE UserId = @TestUser;
        DELETE FROM dbo.tblUserDayMark             WHERE UserId = @TestUser;
        DELETE FROM dbo.tblUserBranchAccess        WHERE UserId = @TestUser;
        DELETE FROM dbo.tblNotificationPreferences WHERE UserId = @TestUser;
        DELETE FROM dbo.tblUserPushTokens          WHERE UserId = @TestUser;
        IF NOT EXISTS (SELECT 1 FROM dbo.tblWalkIn WHERE ServedBy = @TestUser OR CreatedBy = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblLeads WHERE OwnerId = @TestUser OR CreatedBy = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblTicket WHERE AssignedTo = @TestUser OR CreatedBy = @TestUser OR EscalatedTo = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblFollowUp WHERE AssignedTo = @TestUser OR CreatedBy = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblFloorAlert WHERE RaisedBy = @TestUser OR L1UserId = @TestUser OR L2UserId = @TestUser OR AckBy = @TestUser OR ResolvedBy = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblPartnerCommission WHERE UserId = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblUser WHERE ReportsTo = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblWorkspaces WHERE OwnerUserId = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblWorkspaceMembers WHERE UserId = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblTasks WHERE AssignedToUserId = @TestUser OR CreatedByUserId = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblLeadActivity WHERE UserId = @TestUser OR CreatedBy = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblTicketActivity WHERE UserId = @TestUser OR CreatedBy = @TestUser)
           AND NOT EXISTS (SELECT 1 FROM dbo.tblFootfall WHERE EnteredBy = @TestUser)
        BEGIN
            DELETE FROM dbo.tblUserGroupMap WHERE UserId = @TestUser;
            DELETE FROM dbo.tblUser WHERE Id = @TestUser;
            PRINT 'Removed the test user t78.nomgr.';
        END
        ELSE
            PRINT 't78.nomgr is still referenced: left in place, deactivated.';
    END

    COMMIT;
    PRINT '179 done: test artefacts removed.';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    THROW;
END CATCH
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only; run on EPCRM)
-- ---------------------------------------------------------------------------
--   SELECT COUNT(*) FROM dbo.tblWalkIn;                         -- 450 (the seed)
--   SELECT COUNT(*) FROM dbo.tblLeads;                          -- 211
--   SELECT COUNT(*) FROM dbo.tblCustomer;                       -- 119
--   SELECT COUNT(*) FROM dbo.tblTicket;                         -- 0
--   SELECT COUNT(*) FROM dbo.tblProduct;                        -- 69
--   SELECT COUNT(*) FROM dbo.tblFloorAlert;                     -- 0
--   SELECT COUNT(*) FROM dbo.tblPartnerCommission;              -- 122 (the seed's walk-in commissions)
--   SELECT UnitPrice, MRP, Incentive FROM dbo.tblProduct WHERE Code = 'QA55QN70HAULXL';   -- 73300, 95300, 500
--   SELECT * FROM dbo.tblLookup WHERE Kind = 'brand';           -- Samsung only
--   SELECT * FROM dbo.tblUser WHERE Username = 't78.nomgr';     -- 0 rows
--   Running the file again with @DryRun = 1 shows 0 in every row.
-- ===========================================================================

-- ===========================================================================
-- OPTIONAL — WIPE ALL TRANSACTIONAL DATA BEFORE GO-LIVE (NOT RUN; commented)
-- ---------------------------------------------------------------------------
-- Leaves: stores/offices, users, roles and grants, menus, lookups, custom-
-- field definitions, products, stock, price list, partners, company settings,
-- work calendars, PINs. Removes every walk-in, lead, customer, follow-up,
-- call, quotation, complaint, commission, floor alert, door count, daily
-- summary, notification and audit row. Identity counters are not reset.
-- To use: remove the leading "-- " from every line of the block, then run it
-- on EPCRM only.
-- ---------------------------------------------------------------------------
-- IF DB_NAME() = N'EPCRM'
-- BEGIN
--     SET XACT_ABORT ON;
--     BEGIN TRAN;
--     DELETE FROM dbo.tblNotifications;
--     DELETE FROM dbo.tblActivityLog;
--     DELETE FROM dbo.tblCustomFieldValue;
--     DELETE FROM dbo.tblAttachment WHERE Entity IN ('ticket', 'lead');
--     DELETE FROM dbo.tblCall;
--     DELETE FROM dbo.tblTicketActivity;
--     DELETE FROM dbo.tblTicketStatusHistory;
--     DELETE FROM dbo.tblTicketAssignment;
--     DELETE FROM dbo.tblTicket;
--     DELETE FROM dbo.tblPartnerCommission;
--     DELETE FROM dbo.tblFloorAlert;
--     DELETE FROM dbo.tblWalkIn;
--     DELETE FROM dbo.tblFollowUp;
--     DELETE FROM dbo.tblLeadActivity;
--     DELETE FROM dbo.tblLeadAssignment;
--     DELETE FROM dbo.tblLeadStatusHistory;
--     DELETE FROM dbo.tblQuotation;              -- lines cascade
--     DELETE FROM dbo.tblLeads;
--     DELETE FROM dbo.tblCustomer;
--     DELETE FROM dbo.tblFootfall;
--     DELETE FROM dbo.tblDailySummary;
--     COMMIT;
-- END
-- ===========================================================================
