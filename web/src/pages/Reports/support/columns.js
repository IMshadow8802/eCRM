// src/pages/Reports/support/columns.js
//
// Every column the support summaries can show: heading, hint, colour-key hue
// `k` (reportKey in styles/tokens.js), format, whether a rise is good, how
// the number is read off an sp_RptSupport line, and which register drill
// lists exactly the rows it counted (null = derived, no rows of its own).

const zero = (f) => (l) => Number(l[f]) || 0;
const col = (key, header, k, format, goodUp, value, drill, hint, extra = {}) =>
  ({ key, header, hint, k, format, goodUp, value, drill, ...extra });

export const SUPPORT_COLUMNS = Object.fromEntries([
  col("raised", "Raised", "new", "int", null, zero("Raised"), { metric: "raised" },
    "Complaints raised in these days, credited to whoever holds them now."),
  col("openNow", "Open", "stock", "int", null, zero("OpenNow"), { metric: "open" },
    "Open or on hold right now, whatever the dates.", { now: true }),
  col("onHoldNow", "On hold", "stock", "int", null, zero("OnHoldNow"), { metric: "open", flag: "onhold" },
    "Of the open ones, on hold right now.", { now: true }),
  col("overdueNow", "Overdue", "late", "int", false, zero("OverdueNow"), { metric: "open", flag: "overdue" },
    "Open complaints past their due time right now.", { now: true }),
  col("resolved", "Resolved", "won", "int", true, zero("Resolved"), { metric: "resolved" },
    "Resolved in these days (a closed complaint counts: it was resolved first)."),
  col("onTime", "On time", "won", "int", true, zero("OnTime"), { metric: "resolved", flag: "ontime" },
    "Of those, resolved by their due time."),
  col("late", "Late", "late", "int", false, zero("Late"), { metric: "resolved", flag: "late" },
    "Of those, resolved after their due time."),
  col("onTimePct", "On time %", "won", "pct", true,
    (l) => { const n = (Number(l.OnTime) || 0) + (Number(l.Late) || 0); return n ? (100 * (Number(l.OnTime) || 0)) / n : null; }, null,
    "On time out of on time + late (a complaint with no due time is in neither)."),
  col("avgResolve", "Avg time to resolve", "stock", "dur", false,
    (l) => (Number(l.Resolved) ? Number(l.ResolveMinsSum) / Number(l.Resolved) : null), null,
    "From raised to resolved, on average, wall-clock (nights and holidays included)."),
  col("closed", "Closed", "stock", "int", null, zero("Closed"), { metric: "closed" }, "Closed in these days (the customer confirmed)."),
  col("rejected", "Rejected", "lost", "int", null, zero("Rejected"), { metric: "rejected" }, "Rejected in these days."),
  col("reopened", "Reopened", "late", "int", false, zero("Reopened"), { metric: "reopened" },
    "Complaints reopened in these days, each counted once however often."),
  col("escalated", "Escalated", "late", "int", null, zero("Escalated"), { metric: "escalated" },
    "Escalated to a senior in these days and still flagged (a reopen clears the flag)."),
  // Ageing: open complaints by how long since they were raised.
  col("age0_1", "Under 1 day", "stock", "int", null, zero("Age0_1"), { metric: "open", age: "0_1" }, "Raised less than 24 hours ago.", { now: true }),
  col("age1_3", "1–3 days", "stock", "int", null, zero("Age1_3"), { metric: "open", age: "1_3" }, "Raised 1 to 3 days ago.", { now: true }),
  col("age3_7", "3–7 days", "late", "int", null, zero("Age3_7"), { metric: "open", age: "3_7" }, "Raised 3 to 7 days ago.", { now: true }),
  col("age7_15", "7–15 days", "idle", "int", null, zero("Age7_15"), { metric: "open", age: "7_15" }, "Raised 7 to 15 days ago.", { now: true }),
  col("age15p", "15+ days", "idle", "int", null, zero("Age15p"), { metric: "open", age: "15p" }, "Raised more than 15 days ago.", { now: true }),
].map((c) => [c.key, c]));

/** Minutes as "3d 4h", "5h 20m", "40m"; "—" for none. */
export function formatMins(mins) {
  if (mins === null || mins === undefined || Number.isNaN(Number(mins))) return "—";
  const m = Math.round(Number(mins));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
  const h = Math.floor((m % 1440) / 60);
  return `${Math.floor(m / 1440)}d${h ? ` ${h}h` : ""}`;
}
