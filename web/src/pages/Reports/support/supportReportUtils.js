// src/pages/Reports/support/supportReportUtils.js
//
// Pure helpers behind the support report pages: filters -> POST body, the
// register address behind every number, and that address back into a
// sp_RptSupportRows body. The address-bar side (readFilters / writeFilters /
// lineView) is the sales reports' own, driven by each report's filterKeys.
import { ANY, writeRange } from "../../../utils/datePresets";
import { SUPPORT_REPORTS } from "./reports";

// The closed lists of sp_RptSupportRows (backend/src/utils/supportReport.js). Anything else in an address is dropped.
const ORIGINS = ["team", "category", "product", "priority"];
const FLAGS = ["overdue", "onhold", "ontime", "late"];
const AGE_BUCKETS = ["0_1", "1_3", "3_7", "7_15", "15p"];
export const STATUS_CODES = ["active", "open", "onhold", "resolved", "closed", "rejected"];

const idOf = (v) => (v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : null);
const oneOf = (v, list) => (list.includes(v) ? v : null);

const dates = (f) => (f.preset === ANY.value || !f.from ? {} : { FromDate: f.from, ToDate: f.to });
const ids = (f, report) => Object.fromEntries((report.filterKeys ?? []).map((k) => [k, f[k] ?? null]));

/** Summary filters -> the POST body of /api/reports/support. No dates for Any time. */
export const toBody = (f, report) => ({ GroupBy: f.line || report.groupBy, ...dates(f), NodeId: f.at ?? null, ...ids(f, report) });

// Who a line stands for, in register params.
function whoOf(report, filters, line) {
  switch (line.LineKind) {
    case "team": return { person: line.GroupKey, rollup: 1 };
    case "own":
    case "person": return { person: line.GroupKey };
    case "unassigned": return { unassigned: 1 };
    case "group": return line.GroupKey == null ? { keynull: 1 } : { key: line.GroupKey };
    case "total": return report.groupBy === "team" && filters.at ? { person: filters.at, rollup: 1 } : {};
    default: return {};
  }
}

/**
 * The register rows behind one cell, or null when the column has no drill or
 * the cell is 0. `line` is an sp_RptSupport line, or { LineKind: "total", ...totals }.
 * The dates travel in the register's terms (its default preset left out).
 */
export function drillUrl(report, filters, line, column) {
  if (!column.drill || !Number(column.value(line))) return null;
  const { metric, flag, age } = column.drill;
  const label = line.LineKind === "total" ? null : line.GroupLabel;
  const params = {
    line: metric, g: filters.line || report.groupBy, ...whoOf(report, filters, line),
    ...(flag ? { flag } : {}), ...(age ? { age } : {}), ...(label ? { lbl: label } : {}),
    // An "as of now" number (open / on hold / overdue) ignores the dates on Team and By category
    // (only Ageing reads them, as Raised in), so its register opens on Any time: showing "Raised
    // in this month" over rows raised last month would lie, and clearing the chip would change the count.
    ...writeRange(column.now && report.groupBy !== "priority" ? { preset: ANY.value } : filters,
      { defaultPreset: SUPPORT_REPORTS.register.defaultPreset }),
  };
  for (const k of report.filterKeys ?? []) if (filters[k]) params[k] = String(filters[k]);
  return `${SUPPORT_REPORTS.register.path}?${new URLSearchParams(params)}`;
}

/** Register address -> the drill half of a sp_RptSupportRows body (+ the status filter). */
export function readDrill(params) {
  return {
    GroupBy: oneOf(params.get("g"), ORIGINS) ?? "register",
    PersonId: idOf(params.get("person")),
    Rollup: params.get("rollup") === "1",
    Unassigned: params.get("unassigned") === "1",
    GroupKey: idOf(params.get("key")),
    GroupKeyIsNull: params.get("keynull") === "1",
    Flag: oneOf(params.get("flag"), FLAGS),
    AgeBucket: oneOf(params.get("age"), AGE_BUCKETS),
    StatusCode: oneOf(params.get("status"), STATUS_CODES),
  };
}

/** True when the address narrows to one summary cell (a person, a group line, a flag or an age). */
export const isDrill = (d) => Boolean(d.GroupBy !== "register" || d.PersonId || d.Unassigned || d.GroupKey || d.GroupKeyIsNull || d.Flag || d.AgeBucket);

/** The POST body of /api/reports/supportRows (useServerTable adds the page, the search and the sort). */
export const registerBody = (filters, drill, report = SUPPORT_REPORTS.register) => ({
  Metric: filters.line, ...dates(filters), ...ids(filters, report),
  ...Object.fromEntries(Object.entries(drill).filter(([, v]) => v !== null && v !== false)),
});

const FLAG_WORDS = { overdue: "overdue", onhold: "on hold", ontime: "resolved on time", late: "resolved late" };
const AGE_WORDS = { "0_1": "under 1 day old", "1_3": "1–3 days old", "3_7": "3–7 days old", "7_15": "7–15 days old", "15p": "15+ days old" };
const ORIGIN_WORDS = { team: "Team report", category: "By category", product: "By product", priority: "Ageing" };

/** "Neha Kulkarni's team · overdue" — what a drilled register is narrowed to, or null. */
export function drillWords(d, { personName, label } = {}) {
  if (!isDrill(d)) return null;
  let who = null;
  if (d.Unassigned) who = "Unassigned complaints";
  else if (d.PersonId) {
    const name = personName ?? label ?? `#${d.PersonId}`;
    who = d.Rollup ? `${name}'s team` : name;
  } else if (d.GroupKey || d.GroupKeyIsNull) who = label ?? (d.GroupKeyIsNull ? "None set" : `#${d.GroupKey}`);
  return [ORIGIN_WORDS[d.GroupBy], who, FLAG_WORDS[d.Flag], AGE_WORDS[d.AgeBucket]].filter(Boolean).join(" · ");
}

/** The address with the drill-only params removed (the register's own filters kept). */
export function clearDrill(params) {
  const next = new URLSearchParams(params);
  for (const k of ["g", "person", "rollup", "unassigned", "key", "keynull", "flag", "age", "lbl"]) next.delete(k);
  return next;
}
