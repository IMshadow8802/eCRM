-- ===========================================================================
-- 177 — Phone enquiry lead form: machine codes on the Phone and WhatsApp
--       lead sources (2026-12-02)
--
-- The phone-enquiry lead form (web + phone, shop floor only) starts Source on
-- the source whose Code is 'phone'. Code is the only key a client may branch on
-- (never a label, CLAUDE.md), and EPCRM's Phone / WhatsApp rows were seeded
-- without one. Nothing else changes: no proc, no table, no menu.
--   §1 EPCRM only: tblLookup lead_source 'Phone' -> Code 'phone',
--      'WhatsApp' -> Code 'whatsapp' (only while the row has no Code yet).
-- Other client DBs: no-op (their forms simply start with no source, as today).
-- Idempotent; tblLookup has no CHECK on Code and no unique index over it.
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF DB_NAME() = N'EPCRM'
BEGIN
    UPDATE dbo.tblLookup SET Code = 'phone'
    WHERE Kind = 'lead_source' AND Value = N'Phone' AND Code IS NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup x WHERE x.CompId = tblLookup.CompId AND x.Kind = 'lead_source' AND x.Code = 'phone');
    UPDATE dbo.tblLookup SET Code = 'whatsapp'
    WHERE Kind = 'lead_source' AND Value = N'WhatsApp' AND Code IS NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.tblLookup x WHERE x.CompId = tblLookup.CompId AND x.Kind = 'lead_source' AND x.Code = 'whatsapp');
END
GO

-- ===========================================================================
-- VERIFY after apply (EPCRM): one row each, Code filled.
--   SELECT Id, Value, Code FROM dbo.tblLookup
--   WHERE Kind = 'lead_source' AND Code IN ('phone', 'whatsapp');
-- ===========================================================================
