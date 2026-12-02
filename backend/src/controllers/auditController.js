// src/controllers/auditController.js — the audit log viewer (EPCRM phase 2, F6).
// Reads tblActivityLog through the existing sp_FetchActivityLog (filters + paging,
// the total on every row). Admin only (route); the company comes from the session.
const database = require("../config/database");
const { success, error, validationError } = require("../utils/responseHelper");
const { actor } = require("../utils/actor");
const { positiveInt, pageParams } = require("../utils/controllerKit");
const { parseDay } = require("../utils/reportKit");

const text = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

async function fetch(req, res) {
  const b = req.body || {};
  const from = b.FromDate ? parseDay(b.FromDate) : null;
  const to = b.ToDate ? parseDay(b.ToDate) : null;
  if ((b.FromDate && !from) || (b.ToDate && !to)) return validationError(res, "Dates must be YYYY-MM-DD");
  if (b.FromDate && b.ToDate && b.FromDate > b.ToDate) return validationError(res, "From must be on or before To");
  const { PageNumber, PageSize } = pageParams(b, 25);
  try {
    const { CompId } = actor(req);
    const result = await database.executeStoredProcedure("sp_FetchActivityLog", {
      CompId,
      UserId: positiveInt(b.PersonId), // the person filtered on, never the caller
      Action: text(b.Action, 50),
      EntityType: text(b.EntityType, 50),
      // ISO with a T: unambiguous under any DATEFORMAT. The SP compares To with <=.
      FromDate: from ? `${b.FromDate}T00:00:00` : null,
      ToDate: to ? `${b.ToDate}T23:59:59` : null,
      SearchTerm: text(b.SearchTerm, 200),
      PageNumber,
      PageSize,
    });
    const rows = result.recordsets?.[0] ?? [];
    const total = Number(rows[0]?.TotalRecords ?? 0);
    const entries = rows.map(({ ResponseCode, ResponseMess, TotalRecords, TotalPages, CurrentPage, PageSize: _ps, ...r }) => r);
    return success(res, "Audit log fetched", {
      entries,
      pagination: { currentPage: PageNumber, pageSize: PageSize, totalRecords: total, totalPages: Math.ceil(total / PageSize) },
    });
  } catch (err) {
    console.error("sp_FetchActivityLog error:", err);
    return error(res, "Failed to fetch the audit log");
  }
}

module.exports = { fetch };
