-- 180_democrm_client.sql — demo client DemoCRM = a full copy of SolarCRM (all data), for showing the CRM to prospects.
--
-- * [SolarCRM] is only read (BACKUP ... COPY_ONLY — its normal backup chain is untouched).
-- * Restores as [DemoCRM] (own files DemoCRM.mdf / DemoCRM_log.ldf), every row of SolarCRM included:
--   users, roles, leads, complaints, customers, menus. Same logins and passwords as SolarCRM.
-- * Central: company code DEMO -> https://shadowcodes.in/DemoCRM (web + phone app).
-- * Backend container crm_demo, port 5007, env .env.democrm, uploads ./DemoCRMUploads.
--
-- Run ONCE, against master:
--   sqlcmd ... -d master -C -b -I -i sql/180_democrm_client.sql
-- Re-running is safe: the restore is skipped if DemoCRM exists, the Central rows only if missing.
-- To start over: DROP DATABASE [DemoCRM], then run again.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF DB_ID(N'DemoCRM') IS NOT NULL
BEGIN
    RAISERROR(N'DemoCRM already exists - nothing restored.', 10, 1);
END
ELSE
BEGIN
    BACKUP DATABASE [SolarCRM] TO DISK = N'SolarCRM_for_DemoCRM.bak'
        WITH COPY_ONLY, INIT, FORMAT, CHECKSUM;

    RESTORE DATABASE [DemoCRM] FROM DISK = N'SolarCRM_for_DemoCRM.bak'
        WITH MOVE N'SolarCRM'     TO N'C:\Program Files\Microsoft SQL Server\MSSQL15.MSSQLSERVER\MSSQL\DATA\DemoCRM.mdf',
             MOVE N'SolarCRM_log' TO N'C:\Program Files\Microsoft SQL Server\MSSQL15.MSSQLSERVER\MSSQL\DATA\DemoCRM_log.ldf',
             RECOVERY, CHECKSUM;

    ALTER DATABASE [DemoCRM] MODIFY FILE (NAME = N'SolarCRM',     NEWNAME = N'DemoCRM');
    ALTER DATABASE [DemoCRM] MODIFY FILE (NAME = N'SolarCRM_log', NEWNAME = N'DemoCRM_log');
END
GO

-- Central: company code DEMO -> the DemoCRM backend.
IF NOT EXISTS (SELECT 1 FROM PRDInfotech.dbo.tblCompURL WHERE CompCode = 'DEMO' AND AppType IN ('ECRM_ADMIN', 'ECRM_EMP'))
    INSERT INTO PRDInfotech.dbo.tblCompURL
        (Company, Location, ActivationDate, IsActive, Ref, CompCode, AppType, BaseURL, LogoURL, PrimaryColor)
    VALUES
        ('PRD Infotech CRM Demo', 'Delhi', GETDATE(), 1, '', 'DEMO', 'ECRM_ADMIN', 'https://shadowcodes.in/DemoCRM', '', ''),
        ('PRD Infotech CRM Demo', 'Delhi', GETDATE(), 1, '', 'DEMO', 'ECRM_EMP',   'https://shadowcodes.in/DemoCRM', '', '');
GO

-- VERIFY AFTER APPLY:
-- SELECT name, state_desc FROM sys.databases WHERE name = 'DemoCRM';                           -- ONLINE
-- SELECT (SELECT COUNT(*) FROM [DemoCRM].dbo.tblLeads) demo, (SELECT COUNT(*) FROM [SolarCRM].dbo.tblLeads) solar;  -- equal
-- SELECT CompCode, AppType, BaseURL FROM PRDInfotech.dbo.tblCompURL WHERE CompCode = 'DEMO';   -- 2 rows
