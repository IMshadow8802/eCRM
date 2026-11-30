// src/pages/Reports/sales/calling.js
//
// Pure helpers of the Calling report (159): what a calling row is (its result
// or contact state, its colour from reportKey), the times on the main screen
// (Last call, Oldest waiting, idle), and what the caller page counts in the
// browser (hour strip, gaps between calls). No React, so all of it is
// testable without a DOM.
import dayjs from "dayjs";

import { CALL_RESULT, CLOSE_REASON } from "../../../api/callingQueries";

export const IDLE_MIN = 30;          // Last call goes amber after this, inside calling hours
export const OLD_WAIT_MIN = 120;     // Oldest waiting goes amber after this
// ponytail: wall-clock minutes, not working minutes; a contact given at 20:50 reads "old" at 9:00 next day.
export const DEFAULT_HOURS = { start: 540, end: 1260 }; // tblCompanySetting.CallStartMin / CallEndMin defaults

export const isCallRow = (r) => r.Metric === "dial" || r.Metric === "dial_first";

/** A call's result; an Interested tap on a number already a lead is its own result ("duplicate"). */
export const resultOf = (r) => (r.Detail1 === "interested" && r.Detail2 === "duplicate" ? "duplicate" : r.Detail1);

/** The holder has not rung since getting it. ponytail: the proc's NotCalled also checks LastCalledBy, which the rows do not carry. */
export const notCalled = (r) => r.Detail1 === "held" && (!r.LastCalledAt || (r.HeldAt && dayjs(r.LastCalledAt).isBefore(dayjs(r.HeldAt))));

/** A contact row's state: its status, with held split by "not called yet" and callback by overdue. */
export function contactState(r, now = dayjs()) {
  if (r.Detail1 === "held") return notCalled(r) ? "notcalled" : "held";
  if (r.Detail1 === "callback") return r.CallbackAt && dayjs(r.CallbackAt).isBefore(now) ? "cbover" : "callback";
  return r.Detail1;
}

/** A lead's state now, from its status code: won / lost (junk included) / open. */
export const leadState = (r) => (r.StatusCode === "converted" ? "won" : r.StatusCode === "lost" || r.StatusCode === "junk" ? "lost" : "open");

export const RESULT_LABEL = { ...CALL_RESULT, interested: "Lead", duplicate: "Already a lead" };
export const RESULT_ORDER = ["no_answer", "busy", "callback", "not_interested", "wrong_number", "dnc", "interested", "duplicate"];
export const CONTACT_LABEL = {
  notcalled: "Not called yet", held: "Called, still held", callback: "Call back", cbover: "Call back overdue",
  pool: "Not given yet", lead: "Lead", closed: "Closed",
};
export const CONTACT_ORDER = ["notcalled", "held", "callback", "cbover", "pool", "lead", "closed"];
export const LEAD_LABEL = { open: "Open", won: "Won", lost: "Lost" };
export const LEAD_ORDER = ["open", "won", "lost"];

/** The words on a row's chip. */
export function rowLabel(r, now = dayjs()) {
  if (isCallRow(r)) return RESULT_LABEL[resultOf(r)] ?? r.Detail1 ?? "—";
  const s = contactState(r, now);
  if (s === "closed") return CLOSE_REASON[r.Detail2] ?? "Closed";
  return CONTACT_LABEL[s] ?? s ?? "—";
}

/**
 * A row's colour: { k, outlined, notInt } on reportKey. The lead's status wins
 * over the result: an Interested call whose lead is won is green, not indigo.
 */
export function rowKey(r, now = dayjs()) {
  if (r.StatusCode === "converted") return { k: "won" };
  if (r.StatusCode === "lost" || r.StatusCode === "junk") return { k: "lost" };
  const call = isCallRow(r);
  const s = call ? resultOf(r) : contactState(r, now);
  const reason = call ? s : s === "closed" ? r.Detail2 : null;
  if (s === "interested" || s === "lead") return { k: "new" };
  if (reason === "wrong_number" || reason === "dnc") return { k: "lost", outlined: true };
  if (s === "cbover") return { k: "idle" };
  if (s === "callback") {
    // A booked call back whose time has passed and is not yet kept or missed is overdue.
    const over = call && r.Detail2 === "booked" && r.CallbackAt && dayjs(r.CallbackAt).isBefore(now);
    return { k: over ? "idle" : "late" };
  }
  return { k: "stock", notInt: reason === "not_interested" };
}

const pad = (n) => String(n).padStart(2, "0");

/** "45 min" · "1 h 12 min" · "3 h". */
export function durText(min) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** How long ago, short: "4 min" / "3 h" / "2 d". */
export function ageText(iso, now = dayjs()) {
  const m = Math.max(0, now.diff(dayjs(iso), "minute"));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h`;
  return `${Math.floor(m / 1440)} d`;
}

export const ageMinutes = (iso, now = dayjs()) => (iso ? now.diff(dayjs(iso), "minute") : null);

/** "17:50" for a single-day period, "28 Nov 17:50" otherwise. */
export const lastCallText = (iso, singleDay) => dayjs(iso).format(singleDay ? "HH:mm" : "D MMM HH:mm");

const minuteOfDay = (d) => d.hour() * 60 + d.minute();
export const inHours = (d, hours = DEFAULT_HOURS) => minuteOfDay(d) >= hours.start && minuteOfDay(d) < hours.end;

/**
 * Last call is amber: no calls at all, or (the period is today) over 30 min ago
 * while it is calling hours now.
 */
export function isIdle(lastCallAt, { now = dayjs(), hours = DEFAULT_HOURS, today = false } = {}) {
  if (!lastCallAt) return true;
  return today && inHours(now, hours) && now.diff(dayjs(lastCallAt), "minute") > IDLE_MIN;
}

/** Leads per 100 calls, or null with no calls. */
export const per100 = (l) => (Number(l.Dials) ? (100 * (Number(l.DialLeads) || 0)) / Number(l.Dials) : null);

/**
 * Gaps over 30 min between two calls inside calling hours, on call rows newest
 * first: { [RefId of the later call]: minutes since the call before it }.
 */
export function gapsOf(rows, hours = DEFAULT_HOURS) {
  const out = {};
  for (let i = 0; i < rows.length - 1; i += 1) {
    const a = dayjs(rows[i].EventAt);
    const b = dayjs(rows[i + 1].EventAt);
    const m = a.diff(b, "minute");
    if (m > IDLE_MIN && a.isSame(b, "day") && inHours(a, hours) && inHours(b, hours)) out[rows[i].RefId] = m;
  }
  return out;
}

/**
 * The hour strip: one block per hour of calling hours (a single day), or one
 * per day of the period (several days), each with its call count.
 */
export function hourStrip(rows, range, hours = DEFAULT_HOURS) {
  const single = range.from && range.from === range.to;
  if (single) {
    const counts = {};
    for (const r of rows) { const h = dayjs(r.EventAt).hour(); counts[h] = (counts[h] ?? 0) + 1; }
    const blocks = [];
    for (let h = Math.floor(hours.start / 60); h < Math.ceil(hours.end / 60); h += 1) blocks.push({ key: h, label: `${pad(h)}:00`, count: counts[h] ?? 0 });
    return blocks;
  }
  const days = rows.map((r) => dayjs(r.EventAt).format("YYYY-MM-DD"));
  if (!days.length) return [];
  const counts = days.reduce((m, d) => ({ ...m, [d]: (m[d] ?? 0) + 1 }), {});
  // Any time has no from/to: the span of the rows.
  const from = dayjs(range.from ?? days.reduce((a, b) => (a < b ? a : b)));
  const to = dayjs(range.to ?? days.reduce((a, b) => (a > b ? a : b)));
  const last = dayjs().startOf("day").isBefore(to) ? dayjs().startOf("day") : to; // no blocks for days to come
  const blocks = [];
  for (let d = from; !d.isAfter(last, "day"); d = d.add(1, "day")) {
    const key = d.format("YYYY-MM-DD");
    blocks.push({ key, label: d.format("D MMM"), count: counts[key] ?? 0 });
  }
  return blocks;
}
