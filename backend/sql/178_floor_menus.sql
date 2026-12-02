-- ===========================================================================
-- 178 — Floor-first menus for EPCRM (2026-12-02)
--
-- Walkthrough F17: a salesperson's sidebar was a generic CRM (Dashboard ·
-- Today · Tasks · Stores · Sales[5th item: Walk-ins] · Support · Work
-- Reports) and the call centre saw Tasks and Stores. Menus are DB-driven
-- (tblMenu.Module ⋈ tblGroupModule, sp_FetchUserMenus), so this is role grants
-- and menu data only; no web code decides it.
--
-- EPCRM only (every statement is under IF DB_NAME() = N'EPCRM'):
--   §1 Salesperson loses the grants it never uses on the floor:
--        tasks     → hides Tasks, Today, Work Reports › Task deadlines
--        cards     → hides Visiting Cards
--        dashboard → hides the generic Dashboard, so sign-in lands on
--                    Sales › Walk-ins (first allowed path in sidebar order)
--      Call Centre loses tasks (Tasks, Today, Task deadlines).
--      (No EPCRM salesperson or call-centre user owns a task or a shared
--       workspace: checked 2026-12-02.)
--   §2 Stores (/stores) moves from module leads to sales_reports: it is the
--      store's numbers page; the store manager and admins keep it, the
--      salesperson and call centre (no sales_reports grant) stop seeing it.
--      The /api/stores endpoints are unchanged (still leads view).
--   §3 Sidebar order: Dashboard · Sales · Stores · Today · Tasks · …; inside
--      Sales: Walk-ins · Follow-ups · Leads · My commissions · Floor help ·
--      Quotations · Visiting Cards · Partners · Calling Lists · Do not call.
--
-- Deliberately kept (all on the leads grant, which every floor role needs):
--   Quotations — the quotation builder opens from a lead at
--     /sales/quotations/:id and route access IS menu access, so hiding the menu
--     would break quoting from a lead.
--   Walk-ins for the call centre — the same menu row gates the top-bar
--     Price & stock lookup and the brand card on complaints, both call-centre
--     tools.
--   Floor help / My commissions for the call centre — no existing module
--     separates the call centre from a salesperson (same four grants), and a
--     new module key would be a new concept.
--
-- Access reaches signed-in users on their next load / focus (≤ 1 min).
-- Idempotent: re-running changes nothing.
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- ===========================================================================
-- §1 Role grants
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
BEGIN
    DELETE gm
    FROM dbo.tblGroupModule gm
    JOIN dbo.tblUserGroups g ON g.Id = gm.GroupId
    WHERE (g.Name = N'Salesperson' AND gm.Module IN ('tasks', 'cards', 'dashboard'))
       OR (g.Name = N'Call Centre' AND gm.Module = 'tasks');
END
GO

-- ===========================================================================
-- §2 Stores menu row → sales_reports
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
BEGIN
    UPDATE dbo.tblMenu SET Module = 'sales_reports'
    WHERE Route = N'/stores' AND ISNULL(Module, '') <> 'sales_reports';
END
GO

-- ===========================================================================
-- §3 Sidebar order
-- ===========================================================================
IF DB_NAME() = N'EPCRM'
BEGIN
    UPDATE m SET SortOrder = v.SortOrder
    FROM dbo.tblMenu m
    JOIN (VALUES
        (N'/sales',                15),   -- top level: right after Dashboard (10)
        (N'/stores',               16),
        (N'/sales/walk-ins',        1),
        (N'/sales/follow-ups',      2),
        (N'/sales/leads',           3),
        (N'/sales/commissions',     4),
        (N'/sales/floor-help',      5),
        (N'/sales/quotations',      6),
        (N'/sales/visiting-cards',  7),
        (N'/sales/partners',        8),
        (N'/sales/calling-lists',   9),
        (N'/sales/do-not-call',    10)
    ) v (Route, SortOrder) ON v.Route = m.Route
    WHERE ISNULL(m.SortOrder, -1) <> v.SortOrder;
END
GO

-- ===========================================================================
-- VERIFY AFTER APPLY (comments only; run on EPCRM)
-- ---------------------------------------------------------------------------
--   SELECT g.Name, gm.Module FROM dbo.tblGroupModule gm JOIN dbo.tblUserGroups g ON g.Id = gm.GroupId
--   WHERE g.Name IN (N'Salesperson', N'Call Centre') ORDER BY g.Name, gm.Module;
--     -- Salesperson: complaints, customers, leads
--     -- Call Centre: complaints, customers, dashboard, leads
--   SELECT Route, Module, SortOrder FROM dbo.tblMenu WHERE Route IN (N'/stores', N'/sales', N'/sales/walk-ins');
--     -- /stores sales_reports 16 · /sales NULL 15 · /sales/walk-ins leads 1
--   EXEC dbo.sp_FetchUserMenus @UserId = <rohini.sales1>;
--     -- Sales (Walk-ins, Follow-ups, Leads, My commissions, Floor help, Quotations) · Support (Tickets, Customers)
--   EXEC dbo.sp_FetchUserMenus @UserId = <callcentre>;
--     -- Dashboard · Sales (same six) · Support (Tickets, Customers); no Stores, Today, Tasks
--   EXEC dbo.sp_FetchUserMenus @UserId = <rohini.mgr>;
--     -- unchanged items (Stores kept), Sales now second
-- ===========================================================================
