// src/pages/Reports/sales/reports.js
//
// The five sales reports, in menu order. `groupBy` is what sp_RptSales groups
// on; `dateMeans` is the wording inside the date field; `columns` are shown,
// `exportOnly` are added to the CSV. Won deals is a list, not a summary: it is
// drilled with no person and no key, so it has no columns here.

const SOURCE_COLUMNS = ["new", "cohortOpen", "cohortWon", "cohortWonValue", "cohortLost", "cohortJunk", "conversion", "untouched"];

export const REPORTS = {
  team: {
    slug: "team", title: "Team report", subtitle: "your people, added up per team", path: "/reports/sales/team",
    groupBy: "team", dateMeans: "Work done in", defaultPreset: "yesterday", allowAny: false, previous: true,
    firstHeader: "Person",
    columns: ["new", "calls", "visits", "due", "missed", "won", "wonValue", "lost", "openNow", "overdueNow"],
    exportOnly: ["other", "onTime", "late", "skipped"],
    fileKey: "team-report", guide: "salesTeam",
  },
  sources: {
    slug: "sources", title: "Lead sources", subtitle: "where leads came from, and what became of them", path: "/reports/sales/sources",
    groupBy: "source", dateMeans: "Leads created in", defaultPreset: "month", allowAny: false, previous: true,
    firstHeader: "Source",
    columns: SOURCE_COLUMNS,
    exportOnly: [],
    fileKey: "lead-sources", guide: "salesSources",
    // 149: the same columns, one line per calling list.
    lines: ["source", "calllist"].map((value) => ({ value, label: value === "source" ? "Source" : "Calling list", firstHeader: value === "source" ? "Source" : "Calling list",
      columns: SOURCE_COLUMNS })),
  },
  open: {
    slug: "open", title: "Open leads", subtitle: "What is open right now, per person", path: "/reports/sales/open",
    groupBy: "person", dateMeans: "Leads created in", defaultPreset: "any", allowAny: true, previous: false,
    firstHeader: "Person",
    columns: ["open", "age0", "age8", "age31", "age90", "openValue", "overdue", "noNext", "stale"],
    exportOnly: [],
    fileKey: "open-leads", guide: "salesOpen",
  },
  lost: {
    slug: "lost", title: "Lost leads", subtitle: "why leads were lost", path: "/reports/sales/lost",
    groupBy: "reason", dateMeans: "Lost in", defaultPreset: "month", allowAny: false, previous: true,
    firstHeader: "Reason",
    columns: ["lostN", "share", "lostValue", "avgDays"],
    exportOnly: [],
    fileKey: "lost-leads", guide: "salesLost",
  },
  won: {
    slug: "won", title: "Won deals", subtitle: "Every lead won in these days", path: "/reports/sales/won",
    groupBy: "source", dateMeans: "Won in", defaultPreset: "month", allowAny: false, previous: true,
    firstHeader: null, columns: null, exportOnly: null,
    fileKey: "won-deals", guide: "salesWon",
  },
  // 159: a work sheet. Lines = Caller (three bands) or Calling list; Today by default; no previous period,
  // no colour-key line (the band headings and row chips are the key); filters list / office / caller.
  calling: {
    slug: "calling", title: "Calling", subtitle: "who is calling, what they hold, what the calls came to", path: "/reports/sales/calling",
    groupBy: "caller", dateMeans: "Calls made in", defaultPreset: "today", allowAny: true, previous: false,
    firstHeader: "Caller", exportOnly: [],
    fileKey: "calling", guide: "salesCalling",
    filterKeys: ["CallListId", "BranchId", "CallerId"], legend: false,
    periodNote: "In hand now is as of this minute · Calls are the ones made in these days · Leads as they stand today",
    lines: [
      { value: "caller", label: "Caller", firstHeader: "Caller",
        bands: [
          { label: "In hand now", columns: ["handNow", "handNotCalled", "oldestWaiting", "handCb", "handCbOver"] },
          { label: "Calls in period", columns: ["given", "dialContacts", "dials", "dialNoAnswer", "dialBusy", "dialCallback", "dialNotInt",
            "dialWrong", "dialDnc", "dialLeads", "dialDup", "cbMissed", "noDial", "lastCall", "per100"] },
          { label: "Those leads today", columns: ["leadOpen", "leadWon", "leadWonValue", "leadLost"] },
        ],
        exportOnly: ["reached", "cbBooked", "cbKept", "avgDialSec"] },
      { value: "calllist", label: "Calling list", firstHeader: "Calling list",
        bands: [
          { label: "The list now", columns: ["listContacts", "listPool", "handNow", "handCb"] },
          { label: "Calls in period", columns: ["dials"] },
          { label: "Its leads today", columns: ["listLeads", "listLeadOpen", "listLeadWon", "listLeadWonValue", "listLeadLost"] },
          { label: "Closed", columns: ["listClosedNotInt", "listClosedWrong", "listClosedDnc", "listClosedNoResp", "listClosedRemoved"] },
        ],
        exportOnly: ["reached", "cbBooked", "cbKept", "avgDialSec", "listCost"] },
    ].map((l) => ({ ...l, columns: l.bands.flatMap((b) => b.columns) })),
  },
};
