// src/api/floorQueries.js — "Need help" on the shop floor (171). Endpoints, the
// reason list and the one rule for "which alerts belong in my banner".
export const FLOOR_ROUTE = "/sales/floor-help";
export const FLOOR_ENDPOINTS = Object.fromEntries(
  ["raise", "fetch", "ack", "resolve", "report"].map((n) => [n, `/api/floor/${n}`]),
);
export const FLOOR_QUERY_KEY = ["floor-alerts"];

// tblFloorAlert.Reason — the only branching key.
export const REASONS = [
  { value: "price", label: "Price approval" },
  { value: "stock", label: "Stock check" },
  { value: "customer", label: "Customer issue" },
  { value: "other", label: "Something else" },
];
export const reasonLabel = (v) => REASONS.find((r) => r.value === v)?.label ?? v;

// The banner: open alerts that have reached me and nobody took yet, plus the
// ones I took and have not resolved. Everything else lives on the board.
export const bannerAlerts = (alerts = [], userId) =>
  alerts.filter((a) => !a.ResolvedAt && (a.WaitingOnMe || (a.AckAt && Number(a.AckBy) === Number(userId))));

// Who has been told: 1 = the raiser's manager, 2 = one level up, 3 = the admins.
export const levelLabel = (level) => ["", "Manager", "One level up", "Admins"][level] ?? "";
