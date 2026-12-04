// src/controllers/walkInController.js
//
// Walk-ins and footfall (164), plus the footfall report and the daily summary (165).
// Every call passes the person from actor(req) and nothing else about them: which
// stores and walk-ins are allowed is the procedure's answer (fn_WalkInOffices,
// fn_VisibleWalkIns), relayed with its sentence. Calling lists set the pattern.
const database = require("../config/database");
const { asyncRoute, firstRow, spStatus, spOk, spMessage, pageParams, positiveInt, optionalDateTime } = require("../utils/controllerKit");
const { success, error, validationError } = require("../utils/responseHelper");
const { actor } = require("../utils/actor");
const { parseDay } = require("../utils/reportKit");
const { normalizeMobile } = require("../utils/mobile");
const { dayKey, dateKey } = require("../utils/workCalendar");
const { pagination } = require("../services/callingService");
const dailySummary = require("../services/dailySummary");
const { logActivity, ACTIONS } = require("../utils/activityLogger");

const OUTCOMES = ["purchased", "considering", "followup", "browsing"];
const MAX_ROWS = 2000;
const LEAD_FAILED = "The lead could not be created; nothing was saved";
const MOBILE = "Enter a 10-digit mobile number";

const text = (v, n) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, n));
const bit = (v) => (v === true || v === 1 || v === "1" || v === "true" ? 1 : 0);
// undefined = present but not a number (400); null = blank.
const money = (v) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : undefined);
// A YYYY-MM-DD filter: null when blank, undefined when bad.
const day = (v) => (v == null || v === "" ? null : parseDay(v) ? v : undefined);
// 167 F2: the form's idempotency key. null when absent, undefined when not a UUID.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v) => (v == null || v === "" ? null : UUID.test(String(v)) ? String(v).toLowerCase() : undefined);
// The status row is always the LAST set; a nested procedure's row (sp_SaveLead, sp_SetLeadStatus) may come first.
const lastRow = (result) => result?.recordsets?.at(-1)?.[0] ?? null;

const relay = (res, row, data = (r) => r) => (spOk(row)
  ? success(res, spMessage(row, "Done"), data(row), spStatus(row))
  : error(res, spMessage(row, "Request failed"), "SP_ERROR", spStatus(row)));

// A report proc answers a bad range with one 400 status row instead of its sets.
const refused = (result) => {
  const row = firstRow(result);
  return row?.ResponseCode != null && !spOk(row) ? row : null;
};

// Shared by footfall + footfallRows: the 400 message is the procedure's own.
function reportArgs(b) {
  const FromDate = day(b.FromDate);
  const ToDate = day(b.ToDate);
  if (FromDate === undefined || ToDate === undefined) return { error: "Pick a range of up to a year, From on or before To" };
  return { args: { FromDate, ToDate, BranchId: positiveInt(b.BranchId), ParentId: positiveInt(b.ParentId) } };
}

const DAY_COLS = ["Day", "PrevDay", "FromDate", "ToDate", "PrevFromDate", "PrevToDate"];
const days = (row) => (row ? Object.fromEntries(Object.entries(row).map(([k, v]) => [k, DAY_COLS.includes(k) ? dayKey(v) : v])) : row);

module.exports = {
  save: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const b = req.body;
    const Id = positiveInt(b.Id) ?? 0;
    const Void = bit(b.Void);
    if (Void) {
      if (!Id) return validationError(res, "Pick a walk-in to void");
      const row = lastRow(await database.executeStoredProcedure("sp_SaveWalkIn", { CompId, UserId, Id, Void: 1 }));
      if (spOk(row)) await logActivity({ entityType: "WalkIn", entityId: Id, action: ACTIONS.DELETED, req, description: "Voided walk-in" });
      return relay(res, row, (r) => ({ Id: r.Id, LeadId: r.LeadId ?? null, CustomerId: r.CustomerId ?? null }));
    }
    if (!OUTCOMES.includes(b.Outcome)) return validationError(res, "Pick what happened");
    // 176: a browsing walk-in may come with no number at all (the floor's "+1 browser").
    const noNumber = b.Outcome === "browsing" && (b.Mobile == null || String(b.Mobile).trim() === "");
    const Mobile = noNumber ? null : normalizeMobile(b.Mobile);
    if (!Mobile && !noNumber) return validationError(res, MOBILE);
    if (b.CategoryIds != null && !Array.isArray(b.CategoryIds)) return validationError(res, "Categories must be a list");
    const cats = [...new Set((b.CategoryIds ?? []).map(positiveInt).filter(Boolean))];
    const Budget = money(b.Budget);
    const BillAmount = money(b.BillAmount);
    if (Budget === undefined || BillAmount === undefined) return validationError(res, "Amounts must be numbers");
    const VisitAt = optionalDateTime(b.VisitAt);
    const FollowUpAt = optionalDateTime(b.FollowUpAt);
    if (VisitAt === undefined) return validationError(res, "Visit time must be a date and time");
    if (FollowUpAt === undefined) return validationError(res, "Pick when to follow up");
    const ClientKey = uuid(b.ClientKey);
    if (ClientKey === undefined) return validationError(res, "Invalid form key — reopen the form");
    const result = await database.executeStoredProcedure("sp_SaveWalkIn", {
      Id, CompId, UserId, BranchId: positiveInt(b.BranchId), VisitAt, Mobile, Name: text(b.Name, 200),
      Pincode: text(b.Pincode, 10), CategoryIdsJson: cats.length ? JSON.stringify(cats) : null,
      ProductId: positiveInt(b.ProductId), BrandId: positiveInt(b.BrandId), Budget, Outcome: b.Outcome,
      SoldProductId: positiveInt(b.SoldProductId), BillAmount, BillNo: text(b.BillNo, 30),
      ServedBy: positiveInt(b.ServedBy), Note: text(b.Note, 500), WaOptIn: bit(b.WaOptIn), FollowUpAt,
      LeadId: positiveInt(b.LeadId), Void: 0, ClientKey,
    });
    // sp_SaveLead's own row may come first (164 §4.4).
    const sets = result?.recordsets ?? [];
    let row = lastRow(result);
    if (row && spStatus(row) === 400 && spMessage(row) === LEAD_FAILED && sets.length >= 2 && sets[0]?.[0]?.ResponseMess) {
      row = { ...row, ResponseMess: sets[0][0].ResponseMess };
    }
    return relay(res, row, (r) => ({ Id: r.Id, LeadId: r.LeadId ?? null, CustomerId: r.CustomerId ?? null }));
  }, "Failed to save the walk-in", "WALKIN_SAVE_ERROR"),

  fetch: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const b = req.body || {};
    const Day = day(b.Day);
    const From = day(b.From);
    const To = day(b.To);
    if ([Day, From, To].includes(undefined)) return validationError(res, "Dates must be YYYY-MM-DD");
    if (b.Outcome != null && b.Outcome !== "" && !OUTCOMES.includes(b.Outcome)) return validationError(res, "Unknown outcome");
    const { PageNumber } = pageParams(b, 25);
    const PageSize = Math.min(pageParams(b, 25).PageSize, 500);
    const result = await database.executeStoredProcedure("sp_FetchWalkIns", {
      CompId, UserId, PageNumber, PageSize, SearchTerm: text(b.SearchTerm, 100), BranchId: positiveInt(b.BranchId),
      Day, From, To, Outcome: b.Outcome || null, ServedBy: positiveInt(b.ServedBy),
    });
    const walkIns = result?.recordsets?.[0] ?? [];
    return success(res, "Walk-ins fetched", { walkIns, pagination: pagination(result, PageNumber, PageSize, walkIns.length) });
  }, "Failed to fetch walk-ins", "WALKIN_FETCH_ERROR"),

  returning: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const Mobile = normalizeMobile(req.body.Mobile);
    const BranchId = positiveInt(req.body.BranchId);
    if (!Mobile) return validationError(res, MOBILE);
    if (!BranchId) return validationError(res, "Pick a showroom");
    const result = await database.executeStoredProcedure("sp_WalkInReturning", { CompId, UserId, Mobile, BranchId });
    return success(res, "Returning customer checked", { returning: firstRow(result) });
  }, "Failed to check the number", "WALKIN_RETURNING_ERROR"),

  saveFootfall: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const b = req.body;
    const BranchId = positiveInt(b.BranchId);
    if (!BranchId) return validationError(res, "Pick a showroom");
    const Day = day(b.Day);
    if (Day === undefined) return validationError(res, "Day must be YYYY-MM-DD");
    const given = b.DoorCount != null && b.DoorCount !== "";
    const DoorCount = given ? Number(b.DoorCount) : null;
    if (given && !(Number.isInteger(DoorCount) && DoorCount >= 0 && DoorCount <= 100000)) {
      return validationError(res, "Door count must be 0 to 100000");
    }
    const result = await database.executeStoredProcedure("sp_SaveFootfall", { CompId, UserId, BranchId, Day, DoorCount });
    return relay(res, firstRow(result), (r) => ({ BranchId: r.Id }));
  }, "Failed to save the door count", "FOOTFALL_SAVE_ERROR"),

  today: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const rs = (await database.executeStoredProcedure("sp_WalkInToday", { CompId, UserId }))?.recordsets ?? [];
    return success(res, "Today fetched", { totals: days(rs[0]?.[0] ?? null), stores: rs[1] ?? [] });
  }, "Failed to fetch today's walk-ins", "WALKIN_TODAY_ERROR"),

  footfall: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const parsed = reportArgs(req.body || {});
    if (parsed.error) return validationError(res, parsed.error);
    const result = await database.executeStoredProcedure("sp_RptFootfall", { CompId, UserId, ...parsed.args });
    const bad = refused(result);
    if (bad) return relay(res, bad);
    const rs = result?.recordsets ?? [];
    return success(res, "Report fetched successfully", {
      stores: rs[0] ?? [], trend: (rs[1] ?? []).map(days), hours: rs[2] ?? [], people: rs[3] ?? [], totals: days(rs[4]?.[0] ?? null),
    });
  }, "Failed to fetch report", "REPORT_ERROR"),

  footfallRows: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const b = req.body || {};
    const parsed = reportArgs(b);
    if (parsed.error) return validationError(res, parsed.error);
    const Day = day(b.Day);
    if (Day === undefined) return validationError(res, "Day must be YYYY-MM-DD");
    const hourGiven = b.Hour != null && b.Hour !== "";
    const Hour = hourGiven ? Number(b.Hour) : null;
    if (hourGiven && !(Number.isInteger(Hour) && Hour >= 0 && Hour <= 23)) return validationError(res, "Hour must be 0 to 23");
    if (b.Outcome != null && b.Outcome !== "" && !OUTCOMES.includes(b.Outcome)) return validationError(res, "Unknown outcome");
    const MaxRows = Math.min(positiveInt(b.MaxRows) ?? MAX_ROWS, MAX_ROWS);
    const result = await database.executeStoredProcedure("sp_RptFootfallRows", {
      CompId, UserId, ...parsed.args, PersonId: positiveInt(b.PersonId), Day, Hour,
      Kind: b.Kind === "bill" ? "bill" : "walkin", Outcome: b.Outcome || null, MaxRows,
    });
    const bad = refused(result);
    if (bad) return relay(res, bad);
    const rows = result?.recordsets?.[0] ?? [];
    const { Total = 0, AmountTotal = 0 } = result?.recordsets?.[1]?.[0] ?? {};
    return success(res, "Report fetched successfully", {
      rows, total: Number(Total), amountTotal: Number(AmountTotal ?? 0), truncated: Number(Total) > rows.length,
    });
  }, "Failed to fetch report", "REPORT_ERROR"),

  // Admins read the stored nightly text (it is company-wide and was sent to them);
  // everyone else, or a day not stored yet, gets it built now, scoped to the caller.
  dailySummary: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const given = req.body?.Day;
    if (given != null && given !== "" && !parseDay(given)) return validationError(res, "Day must be YYYY-MM-DD");
    const Day = given || dateKey(new Date());
    if (req.scope?.isAdmin) {
      const stored = firstRow(await database.executeStoredProcedure("sp_FetchDailySummary", { CompId, Day }));
      if (stored) {
        let figures = null;
        try { figures = stored.FiguresJson ? JSON.parse(stored.FiguresJson) : null; } catch { /* text still stands */ }
        return success(res, "Summary fetched", { day: Day, body: stored.Body, stored: true, figures, createdAt: stored.CreatedAt });
      }
    }
    const figures = await dailySummary.figures(CompId, Day, UserId);
    return success(res, "Summary built", { day: Day, body: dailySummary.format(figures, Day), stored: false, figures, createdAt: null });
  }, "Failed to fetch the summary", "DAILY_SUMMARY_ERROR"),
};
