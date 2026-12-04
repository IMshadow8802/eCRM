// src/services/dailySummary.js
//
// The owner's nightly summary (165). figures() reads sp_DailySummaryFigures; format()
// turns them into WhatsApp-style text (pure; a section with nothing in it is left
// out); summaryStep() is the sweep's once-a-day job per company.
const database = require("../config/database");
const { emitToUser } = require("../realtime/events");
const { SCOPES } = require("../realtime/contract");
const { dateKey, at } = require("../utils/workCalendar");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const INR = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

const n = (v) => Number(v) || 0;
const rupees = (v) => `₹${INR.format(n(v))}`;
const pct = (v) => (v == null ? "—" : `${Number(v).toFixed(1)}%`);
const plural = (k, word) => `${INR.format(k)} ${word}${k === 1 ? "" : "s"}`;
/** "2026-12-01" -> "1 Dec 2026" */
const longDay = (day) => { const [y, m, d] = day.split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** The five result sets as one object. userId null = the whole company. */
async function figures(compId, day, userId = null) {
  const rs = (await database.executeStoredProcedure("sp_DailySummaryFigures", { CompId: compId, Day: day, UserId: userId }))?.recordsets ?? [];
  return { totals: rs[0]?.[0] ?? null, stores: rs[1] ?? [], leads: rs[2] ?? [], complaints: rs[3]?.[0] ?? null, stockOut: rs[4] ?? [] };
}

function format(f, day) {
  const out = [`*Daily summary - ${longDay(day)}*`];
  const t = f?.totals;
  if (t && n(t.Stores) > 0) {
    out.push("", "*Showrooms*",
      `Footfall ${INR.format(n(t.Footfall))} · Walk-ins ${INR.format(n(t.WalkIns))} · Bills ${INR.format(n(t.Bills))}`,
      `Revenue ${rupees(t.Revenue)}${n(t.Bills) ? ` · Avg bill ${rupees(t.AvgBill)}` : ""}`,
      `Conversion ${pct(t.ConversionPct)} · Captured ${pct(t.CapturedPct)}`);
    if (n(t.StoresWithoutWalkIns)) out.push(`No walk-ins logged: ${n(t.StoresWithoutWalkIns)} of ${n(t.Stores)} showrooms`);
  }
  const top = (f?.stores ?? []).filter((s) => n(s.WalkIns) || n(s.Bills)).slice(0, 5);
  if (top.length) {
    out.push("", "*Top showrooms*",
      ...top.map((s, i) => `${i + 1}. ${s.BranchName} - ${rupees(s.Revenue)} (${plural(n(s.Bills), "bill")}, ${plural(n(s.WalkIns), "walk-in")})`));
  }
  const leads = (f?.leads ?? []).filter((l) => n(l.Leads));
  if (leads.length) {
    out.push("", `*New leads* (${INR.format(leads.reduce((a, l) => a + n(l.Leads), 0))})`,
      ...leads.map((l) => `${l.SourceName || "No source"}: ${INR.format(n(l.Leads))}`));
  }
  const c = f?.complaints;
  if (c && (n(c.OpenComplaints) || n(c.PastSla) || n(c.LiveEscalations) || n(c.OpenedTodayStillOpen))) {
    out.push("", "*Complaints*",
      `Open ${n(c.OpenComplaints)} · Past SLA ${n(c.PastSla)} · Escalated ${n(c.LiveEscalations)} · Opened today ${n(c.OpenedTodayStillOpen)}`);
  }
  const so = f?.stockOut ?? [];
  if (so.length) {
    const total = n(so[0].StockOutModels) || so.length;
    out.push("", `*Out of stock* (${plural(total, "model")})`, so.map((p) => p.Code || p.Name).join(", ") + (total > so.length ? ", …" : ""));
  }
  if (out.length === 1) out.push("", "Nothing to report today.");
  return out.join("\n");
}

/** The bell's one-line preview (167): the headline figures, never the WhatsApp markup. */
function headline(f) {
  const t = f?.totals;
  if (t && n(t.Stores) > 0) {
    return `Footfall ${INR.format(n(t.Footfall))} · Walk-ins ${INR.format(n(t.WalkIns))} · Bills ${INR.format(n(t.Bills))} · ${rupees(t.Revenue)}`;
  }
  const leads = (f?.leads ?? []).reduce((a, l) => a + n(l.Leads), 0);
  const open = n(f?.complaints?.OpenComplaints);
  const bits = [leads && `New leads ${INR.format(leads)}`, open && `Open complaints ${INR.format(open)}`].filter(Boolean);
  return bits.length ? bits.join(" · ") : "Nothing to report today";
}

/**
 * Once a day per company: at or after SummaryAtMin (IST minute of day), when today has
 * no summary yet. The unique (CompId, Day) in sp_SaveDailySummary is the double-fire guard;
 * the fetch first keeps every later tick from rebuilding the figures.
 */
async function summaryStep(compId, now, summaryAtMin) {
  if (summaryAtMin == null) return false;
  const day = dateKey(now);
  if ((now.getTime() - at(day, 0).getTime()) / 60000 < Number(summaryAtMin)) return false;
  const existing = await database.executeStoredProcedure("sp_FetchDailySummary", { CompId: compId, Day: day });
  if (existing?.recordsets?.[0]?.length) return false;
  const figs = await figures(compId, day, null);
  const saved = await database.executeStoredProcedure("sp_SaveDailySummary", {
    CompId: compId, Day: day, Body: format(figs, day), FiguresJson: JSON.stringify(figs), NotifyBody: headline(figs),   // 167
  });
  const row = saved?.recordsets?.[0]?.[0];
  if (Number(row?.ResponseCode) !== 200) throw new Error(row?.ResponseMess || "summary not saved");
  for (const id of new Set((saved.recordsets[1] ?? []).map((r) => Number(r.UserId)))) emitToUser(id, SCOPES.NOTIFICATIONS);
  return Boolean(row.Created);
}

module.exports = { figures, format, headline, summaryStep, longDay };
