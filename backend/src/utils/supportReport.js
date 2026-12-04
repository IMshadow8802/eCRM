// src/utils/supportReport.js
//
// Argument parsing for the support report endpoints, which run sp_RptSupport
// (summary lines) and sp_RptSupportRows (the complaints register: the rows
// behind one number, or the register itself). The closed lists mirror the
// RAISERROR guards in those procs (sql/183 §3, §4): the proc rejects anything
// else too, but that is a 500. The 400 comes from here.

const { parseRange } = require("./reportKit");
const { positiveInt, pageParams } = require("./controllerKit");

const GROUP_BYS = ["team", "category", "product", "priority"];
const ROW_GROUP_BYS = [...GROUP_BYS, "register"];
// fn_SupportReportRows families (183 R3).
const METRICS = ["raised", "resolved", "closed", "rejected", "reopened", "escalated", "open"];
const FLAGS = ["overdue", "onhold", "ontime", "late"];
const AGE_BUCKETS = ["0_1", "1_3", "3_7", "7_15", "15p"];
const STATUS_CODES = ["open", "onhold", "resolved", "closed", "rejected", "active"];
const SORTS = ["raised", "due", "resolved", "closed", "escalated", "overdue", "resolveTime", "age", "priority",
  "reopened", "ticketNo", "customer", "status", "assignee", "category", "office"];

// Every count column of sp_RptSupport RS1 (not GroupKey/TeamSize/IsActive/NoManager/Ord).
const SUM_KEYS = ["Raised", "Resolved", "Closed", "Rejected", "Reopened", "Escalated", "OnTime", "Late",
  "ResolveMinsSum", "OpenNow", "OnHoldNow", "OverdueNow", "Age0_1", "Age1_3", "Age3_7", "Age7_15", "Age15p"];

const bit = (v) => (v === true || v === 1 || v === "1" || v === "true" ? 1 : 0);
const oneOf = (name, value, list) =>
  value == null || list.includes(value) ? null : `${name} must be one of ${list.join(", ")}`;

/**
 * Body -> { args } for sp_RptSupport (or sp_RptSupportRows with rows: true), or { error } for a 400.
 * Dates: both or neither; neither = any time (NULL), the procs' own meaning.
 */
function parseSupportArgs(body, { rows = false, today = new Date() } = {}) {
  const b = body ?? {};
  const GroupBy = b.GroupBy ?? (rows ? "register" : "team");
  const groupErr = oneOf("GroupBy", GroupBy, rows ? ROW_GROUP_BYS : GROUP_BYS);
  if (groupErr) return { error: groupErr };

  let FromDate = null;
  let ToDate = null;
  if ((b.FromDate != null) !== (b.ToDate != null)) return { error: "FromDate and ToDate go together" };
  if (b.FromDate != null) {
    const range = parseRange(b, today);
    if (range.error) return range;
    ({ from: FromDate, to: ToDate } = range);
  }

  const filters = {
    BranchId: positiveInt(b.BranchId),
    CategoryId: positiveInt(b.CategoryId),
    ProductId: positiveInt(b.ProductId),
    PriorityId: positiveInt(b.PriorityId),
  };
  if (!rows) return { args: { FromDate, ToDate, GroupBy, NodeId: positiveInt(b.NodeId), ...filters } };

  const listErr = (b.Metric == null ? `Metric must be one of ${METRICS.join(", ")}` : oneOf("Metric", b.Metric, METRICS))
    ?? oneOf("Flag", b.Flag ?? null, FLAGS)
    ?? oneOf("AgeBucket", b.AgeBucket ?? null, AGE_BUCKETS)
    ?? oneOf("StatusCode", b.StatusCode ?? null, STATUS_CODES)
    ?? oneOf("SortBy", b.SortBy ?? null, SORTS)
    ?? oneOf("SortDir", b.SortDir ?? null, ["asc", "desc"]);
  if (listErr) return { error: listErr };

  const search = typeof b.SearchTerm === "string" ? b.SearchTerm.trim().slice(0, 200) : "";
  return {
    args: {
      FromDate, ToDate, GroupBy, ...filters,
      Metric: b.Metric,
      PersonId: positiveInt(b.PersonId),
      Rollup: bit(b.Rollup),
      Unassigned: bit(b.Unassigned),
      GroupKey: positiveInt(b.GroupKey),
      GroupKeyIsNull: bit(b.GroupKeyIsNull),
      Flag: b.Flag ?? null,
      AgeBucket: b.AgeBucket ?? null,
      StatusCode: b.StatusCode ?? null,
      SearchTerm: search || null,
      SortBy: b.SortBy ?? null,
      SortDir: b.SortDir ?? null,
      ...pageParams(b, 25),
    },
  };
}

/** Sum of every SUM_KEYS column over the lines (mssql may hand BIGINT back as a string; null = 0). */
const sumSupportRows = (lines) =>
  Object.fromEntries(SUM_KEYS.map((k) => [k, lines.reduce((s, r) => s + (Number(r[k]) || 0), 0)]));

module.exports = {
  GROUP_BYS, ROW_GROUP_BYS, METRICS, FLAGS, AGE_BUCKETS, STATUS_CODES, SORTS, SUM_KEYS,
  parseSupportArgs, sumSupportRows,
};
