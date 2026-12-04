// src/pages/Reports/support/reports.js
//
// The four support reports, in menu order (sql/183 §5). `groupBy` is what
// sp_RptSupport groups on; `dateMeans` is the wording inside the date field;
// `columns` are the SUPPORT_COLUMNS shown. Every number drills into the
// Complaints register, which is itself the fourth entry: its `lines` are the
// fn_SupportReportRows families (which date the register's dates mean).

export const SUPPORT_LEGEND = [
  { k: "new", label: "Raised" }, { k: "won", label: "Resolved · on time" }, { k: "lost", label: "Rejected" },
  { k: "late", label: "Overdue · late · reopened · escalated" }, { k: "idle", label: "Waiting a week or more" },
  { k: "stock", label: "Open · closed · time" },
];

const SUMMARY = ["raised", "openNow", "overdueNow", "resolved", "onTime", "late", "onTimePct", "avgResolve", "closed", "rejected", "reopened", "escalated"];

export const SUPPORT_REPORTS = {
  register: {
    slug: "register", title: "Complaints register", subtitle: "every complaint, one line each", path: "/reports/support/register",
    groupBy: "register", defaultPreset: "month", allowAny: true, legend: false,
    filterKeys: ["BranchId", "CategoryId", "PriorityId"],
    // The family = which date the dates mean. Open now is undated: the dates narrow by Raised on.
    lines: [
      { value: "raised", label: "Raised in", dateMeans: "Raised in" },
      { value: "resolved", label: "Resolved in", dateMeans: "Resolved in" },
      { value: "closed", label: "Closed in", dateMeans: "Closed in" },
      { value: "rejected", label: "Rejected in", dateMeans: "Rejected in" },
      { value: "reopened", label: "Reopened in", dateMeans: "Reopened in" },
      { value: "escalated", label: "Escalated in", dateMeans: "Escalated in" },
      { value: "open", label: "Open now", dateMeans: "Raised in" },
    ],
    guide: "supportRegister",
  },
  team: {
    slug: "team", title: "Team report", subtitle: "your support people, added up per team", path: "/reports/support/team",
    groupBy: "team", dateMeans: "Happened in", defaultPreset: "month", allowAny: true,
    firstHeader: "Person", columns: SUMMARY, legend: SUPPORT_LEGEND,
    filterKeys: ["BranchId", "CategoryId", "PriorityId"],
    periodNote: "Open, on hold and overdue are as of this minute · every other number happened in these days",
    guide: "supportTeam",
  },
  category: {
    slug: "category", title: "By category", subtitle: "the same numbers per category or product", path: "/reports/support/category",
    groupBy: "category", dateMeans: "Happened in", defaultPreset: "month", allowAny: true,
    firstHeader: "Category", columns: SUMMARY, legend: SUPPORT_LEGEND,
    filterKeys: ["BranchId", "PriorityId"],
    periodNote: "Open, on hold and overdue are as of this minute · every other number happened in these days",
    lines: [
      { value: "category", label: "Category", firstHeader: "Category", columns: SUMMARY },
      { value: "product", label: "Product", firstHeader: "Product · model", columns: SUMMARY },
    ],
    guide: "supportCategory",
  },
  ageing: {
    slug: "ageing", title: "Ageing", subtitle: "open complaints by how long they have waited", path: "/reports/support/ageing",
    groupBy: "priority", dateMeans: "Raised in", defaultPreset: "any", allowAny: true,
    firstHeader: "Priority", legend: SUPPORT_LEGEND,
    columns: ["openNow", "age0_1", "age1_3", "age3_7", "age7_15", "age15p", "onHoldNow", "overdueNow"],
    filterKeys: ["BranchId", "CategoryId"],
    periodNote: "As of this minute · age counts from the Raised date, wall-clock",
    guide: "supportAgeing",
  },
};
