// src/pages/Reports/sales/footfall.js — the Footfall report's arithmetic and
// addresses (164). Pure. Every figure is defined in fn_FootfallDays /
// sp_RptFootfall; this file only rolls showrooms up to their region (summing
// numerators and denominators, never percentages) and builds drill links.
import dayjs from "dayjs";

import { readRange, writeRange } from "../../../utils/datePresets";

export const PATH = "/reports/sales/footfall";
export const ROWS_PATH = `${PATH}/rows`;
const DEFAULT_PRESET = "today";
const IDS = ["BranchId", "ParentId"];
const DRILL = ["PersonId", "Hour", "Kind", "Outcome", "Day"];
const SUMS = ["Footfall", "DoorDays", "WalkIns", "CapturedWalkIns", "Bills", "Revenue", "Considering", "Followup", "Browsing", "LeadsMade", "Incentive",
  "PrevFootfall", "PrevWalkIns", "PrevBills", "PrevRevenue"];

const int = (v) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isInteger(n) && n >= 0 ? n : null;
};

/** Address → { preset, from, to, error, BranchId, ParentId }. */
export function readFilters(params, today = dayjs()) {
  const range = readRange(params, { defaultPreset: DEFAULT_PRESET, today });
  const out = { ...range };
  for (const k of IDS) out[k] = int(params.get(k));
  return out;
}

/** Filters → address params (the default preset and empty ids left out). */
export function writeFilters(f) {
  const out = { ...writeRange(f, { defaultPreset: DEFAULT_PRESET }) };
  for (const k of IDS) if (f[k] != null) out[k] = String(f[k]);
  return out;
}

export const toBody = (f) => ({ FromDate: f.from, ToDate: f.to, BranchId: f.BranchId ?? null, ParentId: f.ParentId ?? null });

/** The drill's own keys from the address. Kind is walkin unless it says bill. */
export function readDrill(params) {
  const d = { Kind: params.get("Kind") === "bill" ? "bill" : "walkin" };
  const person = int(params.get("PersonId"));
  const hour = int(params.get("Hour"));
  if (person) d.PersonId = person;
  if (hour != null && hour <= 23) d.Hour = hour;
  const outcome = params.get("Outcome");
  if (["purchased", "considering", "followup", "browsing"].includes(outcome)) d.Outcome = outcome;
  const day = params.get("Day");
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) d.Day = day;
  return d;
}

/** The rows behind one number: the report's filters plus that number's own keys. */
export function drillHref(filters, keys = {}) {
  const q = new URLSearchParams(writeFilters({ ...filters, BranchId: keys.BranchId ?? filters.BranchId, ParentId: keys.ParentId ?? filters.ParentId }));
  for (const k of DRILL) if (keys[k] != null) q.set(k, String(keys[k]));
  return `${ROWS_PATH}?${q.toString()}`;
}

export const pct = (num, den) => (Number(den) > 0 ? Math.round((Number(num) / Number(den)) * 1000) / 10 : null);

/** One total from many store lines: sums, then the ratios from those sums. */
export function sumLines(lines) {
  const t = Object.fromEntries(SUMS.map((k) => [k, lines.reduce((a, l) => a + Number(l[k] ?? 0), 0)]));
  const doors = lines.filter((l) => l.DoorCount != null);
  t.DoorCount = doors.length ? doors.reduce((a, l) => a + Number(l.DoorCount), 0) : null;
  t.CapturedPct = t.DoorCount ? pct(t.CapturedWalkIns, t.DoorCount) : null;
  t.ConversionPct = pct(t.Bills, t.Footfall);
  t.AvgBill = t.Bills ? t.Revenue / t.Bills : null;
  return t;
}

/** Store lines grouped under their region (RS1 is ordered by ParentName, BranchName). */
export function byRegion(stores = []) {
  const groups = [];
  for (const s of stores) {
    const key = s.ParentId ?? 0;
    let g = groups.find((x) => x.ParentId === key);
    if (!g) groups.push((g = { ParentId: key, ParentName: s.ParentName ?? "No region", lines: [] }));
    g.lines.push(s);
  }
  return groups.map((g) => ({ ...g, total: sumLines(g.lines) }));
}

/** ▲ / ▼ / = against the previous period, with the percent change; null when there is nothing to compare. */
export function trend(now, before) {
  const a = Number(now ?? 0), b = Number(before ?? 0);
  if (!b && !a) return null;
  if (!b) return { dir: "none", text: "none before" };   // neutral: nothing to compare with
  const d = Math.round(((a - b) / b) * 100);
  return { dir: d > 0 ? "up" : d < 0 ? "down" : "same", text: `${d > 0 ? "+" : ""}${d}%` };
}

/**
 * The trend chart's points: exactly the 14 days ending on `to`, oldest first,
 * one category per day, zero-filled. Days are matched on their YYYY-MM-DD text
 * (never re-parsed through a time zone), so today is always the last tick.
 */
export function trendData(rows = [], to) {
  const at = new Map(rows.map((r) => [String(r.Day).slice(0, 10), r]));
  const end = dayjs(to);
  return Array.from({ length: 14 }, (_, i) => {
    const d = end.subtract(13 - i, "day");
    const key = d.format("YYYY-MM-DD");
    const r = at.get(key) ?? {};
    return { key, day: d.format("D MMM"), Footfall: Number(r.Footfall ?? 0), "Walk-ins": Number(r.WalkIns ?? 0), Bills: Number(r.Bills ?? 0) };
  });
}

/** Hours that have rows, as a continuous run (10 … 21), so a quiet hour shows as a gap. */
export function hourSpan(hours = []) {
  if (!hours.length) return [];
  const hs = hours.map((h) => Number(h.Hour));
  const lo = Math.min(...hs), hi = Math.max(...hs);
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

/** Heat step 0–3 of a count against the busiest cell (0 = none). */
export const heatStep = (n, max) => (!n || !max ? 0 : n / max > 2 / 3 ? 3 : n / max > 1 / 3 ? 2 : 1);
