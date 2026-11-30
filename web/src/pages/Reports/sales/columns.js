// src/pages/Reports/sales/columns.js
//
// Every column the five sales reports can show or export: its heading, the
// hint under it, its colour-key hue `k` (reportKey in styles/tokens.js), how
// it formats, whether a rise is good (null = neither), how its number is read
// off an sp_RptSales line, and which sp_RptSalesRows drill lists exactly the
// rows it counted (null = a derived number with no rows of its own).

import { per100 } from "./calling";

const n = (v) => (v === null || v === undefined ? null : Number(v));
const sum = (l, ...keys) => keys.reduce((s, k) => s + (Number(l[k]) || 0), 0);
// a / b, as a percent unless `scale` is given; null when either side is missing or b is 0.
const ratio = (a, b, scale = 100) => (a == null || !Number(b) ? null : (scale * Number(a)) / Number(b));

const col = (key, header, k, format, goodUp, value, drill, hint, extra = {}) =>
  ({ key, header, hint, k, format, goodUp, value, drill, ...extra });
const field = (f) => (l) => n(l[f]);
// Calling counts: a line with nothing is a line of zeros, never blanks.
const zero = (f) => (l) => Number(l[f]) || 0;

export const COLUMNS = Object.fromEntries([
  col("new", "New leads", "new", "int", true, field("New"), { Metric: "new" },
    "Leads created in these days, credited to the lead's current owner."),
  col("calls", "Calls", "call", "int", true, field("Calls"), { Metric: "call" },
    "Calls done in these days, credited to whoever made them."),
  col("visits", "Visits & meetings", "visit", "int", true, (l) => sum(l, "Visits", "Meetings"), { Metric: "visits" },
    "Visits and meetings done in these days, credited to whoever did them."),
  col("due", "Follow-ups due", "stock", "int", null, (l) => sum(l, "FuOnTime", "FuLate", "FuSkipped", "FuMissed", "FuOpen"), { Metric: "fu_due" },
    "Follow-ups that fell due in these days (cancelled ones left out)."),
  col("missed", "Missed", "late", "int", false, field("FuMissed"), { Metric: "fu_missed" },
    "Due in these days, not done, time passed, lead still open."),
  col("won", "Won", "won", "int", true, field("Won"), { Metric: "won" }, "Leads marked won in these days."),
  col("wonValue", "Won ₹", "won", "money", true, field("WonValue"), { Metric: "won" }, "Value of those wins (before tax)."),
  col("lost", "Lost", "lost", "int", false, field("Lost"), { Metric: "lost" }, "Leads marked lost in these days."),
  col("openNow", "Open leads", "stock", "int", null, field("OpenNow"), { Metric: "open" },
    "Open right now, whatever the dates.", { now: true }),
  col("overdueNow", "Overdue", "late", "int", null, field("OverdueNow"), { Metric: "open", Flag: "overdue" },
    "Open leads whose next follow-up time has passed, right now.", { now: true }),
  // Export only.
  col("other", "Other follow-ups done", "stock", "int", null, field("Other"), { Metric: "other" },
    "Follow-ups of other kinds done in these days."),
  col("onTime", "Done on time", "won", "int", true, field("FuOnTime"), { Metric: "fu_ontime" },
    "Done within 2 hours of a timed follow-up, or on the due day for one with no time."),
  col("late", "Done late", "late", "int", false, field("FuLate"), { Metric: "fu_late" },
    "Due in these days and done, but later than that."),
  col("skipped", "Skipped", "stock", "int", null, field("FuSkipped"), { Metric: "fu_skipped" },
    "Due in these days and skipped."),
  // Lead sources: the leads that came in these days, as they stand today.
  col("cohortOpen", "Still open", "stock", "int", null, field("CohortOpen"), { Metric: "new", State: "open" },
    "Of the leads that came in these days, how many are open today."),
  col("cohortWon", "Won", "won", "int", true, field("CohortWon"), { Metric: "new", State: "won" },
    "Of those leads, how many are won today."),
  col("cohortWonValue", "Won ₹", "won", "money", true, field("CohortWonValue"), { Metric: "new", State: "won" },
    "Value of those wins (before tax)."),
  col("cohortLost", "Lost", "lost", "int", false, field("CohortLost"), { Metric: "new", State: "lost" },
    "Of those leads, how many are lost today."),
  col("cohortJunk", "Junk", "stock", "int", null, field("CohortJunk"), { Metric: "new", State: "junk" },
    "Of those leads, how many were marked junk."),
  col("conversion", "Conversion %", "stock", "pct", true, (l) => (Number(l.New) ? (100 * (Number(l.CohortWon) || 0)) / Number(l.New) : null), null,
    "Of the leads that came in, how many are won by now."),
  col("untouched", "Not contacted yet", "idle", "int", false, field("CohortUntouched"), { Metric: "new", State: "untouched" },
    "Still open with no call, visit or meeting done."),
  // Open leads.
  col("open", "Open leads", "stock", "int", null, field("OpenNow"), { Metric: "open" }, "Open or qualified right now."),
  col("age0", "0–7 days", "stock", "int", null, field("Age0_7"), { Metric: "open", AgeBucket: "0_7" }, "Created 0 to 7 days ago."),
  col("age8", "8–30", "stock", "int", null, field("Age8_30"), { Metric: "open", AgeBucket: "8_30" }, "Created 8 to 30 days ago."),
  col("age31", "31–90", "stock", "int", null, field("Age31_90"), { Metric: "open", AgeBucket: "31_90" }, "Created 31 to 90 days ago."),
  col("age90", "90+", "stock", "int", null, field("Age90Plus"), { Metric: "open", AgeBucket: "90p" }, "Created more than 90 days ago."),
  col("openValue", "Value ₹", "stock", "money", null, field("OpenValue"), { Metric: "open" }, "Estimated value of these open leads."),
  col("overdue", "Overdue", "late", "int", null, field("OverdueNow"), { Metric: "open", Flag: "overdue" }, "Next follow-up time has passed."),
  col("noNext", "No next follow-up", "idle", "int", null, field("NoNext"), { Metric: "open", Flag: "nonext" }, "Open with no follow-up planned."),
  col("stale", "Not touched 7+ days", "idle", "int", null, field("Stale"), { Metric: "open", Flag: "stale" },
    "No call, visit, note or status change in the last 7 days."),
  // Lost leads.
  col("lostN", "Lost", "lost", "int", false, field("Lost"), { Metric: "lost" }, "Leads marked lost in these days."),
  col("share", "Share %", "stock", "pct", null, (l, t) => (Number(t?.Lost) ? (100 * (Number(l.Lost) || 0)) / Number(t.Lost) : null), null,
    "This reason's part of everything lost in these days."),
  col("lostValue", "Value lost ₹", "lost", "money", false, field("LostValue"), { Metric: "lost" }, "Estimated value of those leads."),
  col("avgDays", "Avg days open", "stock", "days", null, (l) => (Number(l.DaysOpenN) ? Number(l.DaysOpenSum) / Number(l.DaysOpenN) : null), null,
    "From created to lost, on average."),
  // Calling (159). Three bands on a caller line: in hand now, calls in the period, those leads today.
  // `count` gates the drill where `value` is not a count (a time); `tab` / `chip` is where the caller page shows it.
  col("handNow", "In hand", "stock", "int", null, zero("HandNow"), { Metric: "contact", Flag: "inhand" },
    "Contacts this caller holds right now, call backs included.", { tab: "inhand" }),
  col("handNotCalled", "Not called yet", "idle", "int", false, zero("HandNotCalled"), { Metric: "contact", Flag: "notcalled" },
    "Held contacts the caller has not rung since they got them.", { tab: "inhand", chip: "notcalled" }),
  col("oldestWaiting", "Oldest waiting", "idle", "age", false, (l) => l.OldestHeldAt ?? null, { Metric: "contact", Flag: "notcalled" },
    "How long the oldest not-called contact has been with them; amber after 2 hours.",
    { count: zero("HandNotCalled"), tab: "inhand", chip: "notcalled" }),
  col("handCb", "Call backs", "late", "int", null, zero("HandCb"), { Metric: "contact", Flag: "cb" },
    "Booked call backs this caller holds right now.", { tab: "callbacks" }),
  col("handCbOver", "Overdue", "idle", "int", false, zero("HandCbOver"), { Metric: "contact", Flag: "cbover" },
    "Of those call backs, the ones whose time has passed.", { tab: "callbacks", chip: "cbover" }),
  col("given", "Given", "stock", "int", null, zero("Given"), { Metric: "given" },
    "Contacts handed to this caller in these days (counted from the day the hand-out log started)."),
  col("dialContacts", "Contacts called", "call", "int", true, zero("DialContacts"), { Metric: "dial_first" },
    "Different contacts called in these days."),
  col("dials", "Calls", "call", "int", true, zero("Dials"), { Metric: "dial" }, "Results saved in these days, credited to whoever rang.", { tab: "calls" }),
  col("dialNoAnswer", "No answer", "stock", "int", null, zero("DialNoAnswer"), { Metric: "dial", Result: "no_answer" },
    "Calls nobody picked up.", { tab: "calls", chip: "no_answer" }),
  col("dialBusy", "Busy", "stock", "int", null, zero("DialBusy"), { Metric: "dial", Result: "busy" }, "Calls that found the line busy.",
    { tab: "calls", chip: "busy" }),
  col("dialCallback", "Call back", "late", "int", null, zero("DialCallback"), { Metric: "dial", Result: "callback" },
    "Calls where the person asked to be called back later.", { tab: "calls", chip: "callback" }),
  col("dialNotInt", "Not interested", "stock", "int", null, zero("DialNotInt"), { Metric: "dial", Result: "not_interested" },
    "Calls where the person said they are not interested.", { tab: "calls", chip: "not_interested" }),
  col("dialWrong", "Wrong number", "lost", "int", false, zero("DialWrong"), { Metric: "dial", Result: "wrong_number" },
    "Calls that reached the wrong person or a dead number.", { tab: "calls", chip: "wrong_number" }),
  col("dialDnc", "Do not call", "lost", "int", false, zero("DialDnc"), { Metric: "dial", Result: "dnc" },
    "Calls where the person asked never to be called again.", { tab: "calls", chip: "dnc" }),
  col("dialLeads", "Leads made", "new", "int", true, zero("DialLeads"), { Metric: "dial", Result: "interested" },
    "Interested calls that made a new lead.", { tab: "leads" }),
  col("dialDup", "Already a lead", "stock", "int", null, zero("DialDup"), { Metric: "dial", Result: "duplicate" },
    "Interested taps on numbers that were already a lead or customer: no new lead was made.", { tab: "calls", chip: "duplicate" }),
  col("cbMissed", "Call backs missed", "late", "int", false, zero("CbMissed"), { Metric: "dial", Flag: "cbmissed" },
    "Booked call backs that were not made in time."),
  col("noDial", "Saved without calling", "idle", "int", false, zero("DialNoDial"), { Metric: "dial", Flag: "nodial" },
    "Results saved without tapping Call first."),
  col("lastCall", "Last call", "call", "time", null, (l) => l.LastCallAt ?? null, { Metric: "dial" },
    "The latest call in these days; amber when nobody has called for over 30 minutes during calling hours.",
    { count: zero("Dials"), tab: "calls" }),
  col("per100", "Leads per 100 calls", "stock", "ratio", true, (l) => per100(l), null, "Leads made for every 100 calls."),
  col("leadOpen", "Open", "new", "int", null, zero("LeadOpen"), { Metric: "dial", Result: "interested", State: "open" },
    "Of the leads made by these calls, how many are open today.", { tab: "leads", chip: "open" }),
  col("leadWon", "Won", "won", "int", true, zero("LeadWon"), { Metric: "dial", Result: "interested", State: "won" },
    "Of those leads, how many are won today.", { tab: "leads", chip: "won" }),
  col("leadWonValue", "Won ₹", "won", "money", true, zero("LeadWonValue"), { Metric: "dial", Result: "interested", State: "won" },
    "Value of those wins (before tax).", { tab: "leads", chip: "won" }),
  col("leadLost", "Lost", "lost", "int", false, zero("LeadLost"), { Metric: "dial", Result: "interested", State: "lost" },
    "Of those leads, how many are lost or junk today.", { tab: "leads", chip: "lost" }),
  // A list's line: the list as it stands now, but Calls in the period.
  col("listContacts", "Contacts", "stock", "int", null, zero("ListContacts"), { Metric: "contact" }, "Contacts on the list, as it stands now."),
  col("listPool", "Not given yet", "stock", "int", null, zero("ListPool"), { Metric: "contact", Flag: "pool" }, "Contacts nobody has been given yet."),
  col("listLeads", "Leads", "new", "int", true, zero("ListLeads"), { Metric: "contact", Flag: "lead" }, "Contacts that turned into leads."),
  col("listLeadOpen", "Open", "new", "int", null, zero("ListLeadOpen"), { Metric: "contact", Flag: "lead", State: "open" }, "Of those leads, open today."),
  col("listLeadWon", "Won", "won", "int", true, zero("ListLeadWon"), { Metric: "contact", Flag: "lead", State: "won" }, "Of those leads, won today."),
  col("listLeadWonValue", "Won ₹", "won", "money", true, zero("ListLeadWonValue"), { Metric: "contact", Flag: "lead", State: "won" },
    "Value of those wins (before tax)."),
  col("listLeadLost", "Lost", "lost", "int", false, zero("ListLeadLost"), { Metric: "contact", Flag: "lead", State: "lost" },
    "Of those leads, lost or junk today."),
  col("listClosedNotInt", "Not interested", "stock", "int", null, zero("ListClosedNotInt"), { Metric: "contact", CloseReason: "not_interested" },
    "Contacts closed as not interested."),
  col("listClosedWrong", "Wrong number", "lost", "int", false, zero("ListClosedWrong"), { Metric: "contact", CloseReason: "wrong_number" },
    "Contacts closed as a wrong number."),
  col("listClosedDnc", "Do not call", "lost", "int", false, zero("ListClosedDnc"), { Metric: "contact", CloseReason: "dnc" },
    "Contacts closed as do not call."),
  col("listClosedNoResp", "No response", "stock", "int", null, zero("ListClosedNoResp"), { Metric: "contact", CloseReason: "no_response" },
    "Contacts closed after every try went unanswered."),
  col("listClosedRemoved", "Removed", "stock", "int", null, zero("ListClosedRemoved"), { Metric: "contact", CloseReason: "removed" },
    "Contacts taken off the list by hand, or found to be already a lead or customer."),
  // Export only.
  col("reached", "Reached", "call", "int", true, field("DialReached"), { Metric: "dial", Flag: "reached" },
    "Calls that reached someone: interested, not interested, call back or do not call."),
  col("cbBooked", "Call backs booked", "stock", "int", null, field("CbBooked"), { Metric: "dial", Flag: "cbbooked" }, "Calls that booked a call back."),
  col("cbKept", "Call backs kept", "won", "int", true, field("CbKept"), { Metric: "dial", Flag: "cbkept" }, "Booked call backs that were made."),
  col("avgDialSec", "Avg seconds dial → result", "stock", "int", null, (l) => ratio(l.DialSecSum, l.DialSecN, 1), null,
    "From tapping Call to saving the result, on average."),
  col("listCost", "Cost ₹", "stock", "money", null, field("ListCost"), null, "What the list cost.", { cost: true }),
].map((c) => [c.key, c]));

// The colour-key line above every summary, in this order.
export const KEY_LEGEND = [
  { k: "new", label: "New" }, { k: "call", label: "Calls" }, { k: "visit", label: "Visits & meetings" },
  { k: "won", label: "Won" }, { k: "lost", label: "Lost" }, { k: "late", label: "Missed · overdue" },
  { k: "idle", label: "Not touched · no next follow-up" }, { k: "stock", label: "Open · due · value" },
];
