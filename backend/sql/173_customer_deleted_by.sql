-- ===========================================================================
-- 173 — customer recycle bin shows WHO deleted a customer
--
-- sp_FetchCustomers RS1 gains EditBy + EditByName (the last person to change
-- the row; 170's sp_DeleteCustomer stamps EditBy on delete, so on a deleted
-- customer it is the person who deleted it). Nothing else changes: same params,
-- same filters, same order, existing columns untouched — safe on every client DB.
-- Base text = live EPCRM definition (149 + earlier), 2026-12-02.
--
-- Apply to EPCRM first, then every client DB that has 170.
-- ===========================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

CREATE OR ALTER PROC dbo.sp_FetchCustomers
    @CompId                  INT,
    @PageNumber              INT           = 1,
    @PageSize                INT           = 25,
    @SearchTerm              NVARCHAR(200) = NULL,
    @BranchId                INT           = NULL,
    @IsActive                BIT           = 1,
    @UserId                  INT,
    @AccessibleBranchIdsJson NVARCHAR(MAX) = NULL,
    @OwnerIdsJson            NVARCHAR(MAX) = NULL
AS
BEGIN
    -- Scoped by the customers module (office + CreatedBy as owner), paged, newest first.
    -- Search: Name / ContactPerson / Mobile / AltMobile / Email / City. A
    -- digits-only term also matches a mobile typed with spaces or dashes.
    -- @IsActive NULL = both live and soft-deleted rows.
    SET NOCOUNT ON;

    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 1)  < 1 THEN 1  ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize,  25)  < 1 THEN 25 ELSE @PageSize   END;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), N'');
    DECLARE @Digits VARCHAR(50) = CASE WHEN @SearchTerm IS NOT NULL
                                        AND REPLACE(REPLACE(@SearchTerm, ' ', ''), '-', '') NOT LIKE '%[^0-9+]%'
                                       THEN REPLACE(REPLACE(@SearchTerm, ' ', ''), '-', '') END;

    DECLARE @BranchIds TABLE (BranchId INT PRIMARY KEY);
    DECLARE @OwnerIds  TABLE (OwnerId  INT PRIMARY KEY);
    DECLARE @UseBranchScope BIT = 0, @UseOwnerScope BIT = 0;
    IF (@AccessibleBranchIdsJson IS NOT NULL AND @AccessibleBranchIdsJson <> '')
    BEGIN
        INSERT INTO @BranchIds (BranchId) SELECT DISTINCT CAST(value AS INT) FROM OPENJSON(@AccessibleBranchIdsJson);
        SET @UseBranchScope = 1;
    END
    IF (@OwnerIdsJson IS NOT NULL AND @OwnerIdsJson <> '')
    BEGIN
        INSERT INTO @OwnerIds (OwnerId) SELECT DISTINCT CAST(value AS INT) FROM OPENJSON(@OwnerIdsJson);
        SET @UseOwnerScope = 1;
    END

    -- One predicate, one scan: the matching ids, then count and page from them.
    DECLARE @F TABLE (Id INT PRIMARY KEY, CreatedAt DATETIME);
    INSERT INTO @F (Id, CreatedAt)
    SELECT c.Id, c.CreatedAt
    FROM dbo.tblCustomer c
    WHERE c.CompId = @CompId
      AND (@IsActive IS NULL OR c.IsActive = @IsActive)
      AND (@BranchId IS NULL OR c.BranchId = @BranchId)
      AND (
            (    (@UseBranchScope = 0 OR c.BranchId  IN (SELECT BranchId FROM @BranchIds))
             AND (@UseOwnerScope  = 0 OR c.CreatedBy IN (SELECT OwnerId  FROM @OwnerIds)) )
         OR (@UserId IS NOT NULL AND c.CreatedBy = @UserId)
          )
      AND (@SearchTerm IS NULL
           OR c.Name          LIKE '%' + @SearchTerm + '%'
           OR c.ContactPerson LIKE '%' + @SearchTerm + '%'
           OR c.Mobile        LIKE '%' + ISNULL(@Digits, @SearchTerm) + '%'
           OR c.AltMobile     LIKE '%' + ISNULL(@Digits, @SearchTerm) + '%'
           OR c.Email         LIKE '%' + @SearchTerm + '%'
           OR c.City          LIKE '%' + @SearchTerm + '%');

    DECLARE @Total INT = (SELECT COUNT(*) FROM @F);

    -- Complaints the viewer can open (F4), once per call.
    CREATE TABLE #VT (TicketId INT PRIMARY KEY);
    INSERT INTO #VT (TicketId) SELECT TicketId FROM dbo.fn_VisibleTickets(@CompId, @UserId);

    -- RS1: the page, with the viewer's complaint counts
    SELECT c.Id, c.CompId, c.BranchId, b.BranchName,
           c.Name, c.ContactPerson, c.Mobile, c.AltMobile, c.Email,
           c.Address, c.City, c.State, c.Pincode, c.GSTIN, c.Remarks, c.IsActive,
           ISNULL(tk.OpenTickets, 0) AS OpenTickets,
           ISNULL(tk.TotalTickets, 0) AS TotalTickets,
           tk.LastTicketAt,
           c.CreatedAt, c.UpdatedAt,
           mk149.Mark AS PhoneMark, mk149.Note AS PhoneMarkNote,   -- 149
           c.EditBy, eb.FullName AS EditByName,                    -- 173: on a deleted customer = who deleted it
           200 AS ResponseCode, 'Customers retrieved successfully' AS ResponseMess
    FROM @F f
    JOIN dbo.tblCustomer c ON c.Id = f.Id
    LEFT JOIN dbo.tblBranch b ON b.Id = c.BranchId
    LEFT JOIN dbo.tblUser eb ON eb.Id = c.EditBy                   -- 173
    OUTER APPLY (
        SELECT COUNT(*) AS TotalTickets,
               SUM(CASE WHEN st.Code IN ('open', 'onhold') THEN 1 ELSE 0 END) AS OpenTickets,
               MAX(t.CreatedAt) AS LastTicketAt
        FROM dbo.tblTicket t
        JOIN #VT v ON v.TicketId = t.Id
        JOIN dbo.tblLookup st ON st.Id = t.StatusId
        WHERE t.CompId = c.CompId AND t.CustomerId = c.Id
    ) tk
    OUTER APPLY (SELECT TOP (1) pm.Mark, pm.Note, pm.SetByName, pm.SetAt FROM dbo.fn_PhoneMark(@CompId) pm
                 WHERE pm.Mobile IN (c.Mobile, c.AltMobile)
                 ORDER BY CASE pm.Mark WHEN 'dnc' THEN 0 ELSE 1 END, pm.SetAt DESC) mk149   -- 149
    ORDER BY f.CreatedAt DESC, f.Id DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    -- RS2: pagination
    SELECT @PageNumber AS CurrentPage,
           @PageSize   AS PageSize,
           @Total      AS TotalRecords,
           CASE WHEN @Total = 0 THEN 0 ELSE CEILING(CAST(@Total AS FLOAT) / @PageSize) END AS TotalPages;
END
GO

-- ===========================================================================
-- Verify after apply
--   EXEC dbo.sp_FetchCustomers @CompId = <comp>, @UserId = <admin>, @IsActive = 0, @PageSize = 5;
--   -- RS1 has EditBy + EditByName; on a customer deleted after 170 = the admin who deleted it.
-- ===========================================================================
