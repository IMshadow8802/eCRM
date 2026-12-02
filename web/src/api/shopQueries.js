// src/api/shopQueries.js — shop-floor phase 1 (162–166): price list + stock,
// walk-ins, footfall, the nightly summary. Endpoints only; pages call them
// through useApiQuery / useApiMutation / useServerTable, or `call` (callingQueries)
// where a modal shows the server's sentence in place.
const names = (base, list) => Object.fromEntries(list.map((n) => [n, `${base}/${n}`]));

export const PRODUCT_ENDPOINTS = names("/api/products", ["lookup", "startImport", "importChunk", "finishImport", "priceChanges"]);
export const WALKIN_ENDPOINTS = names("/api/walkins", ["save", "fetch", "returning", "saveFootfall", "today"]);
export const SHOP_REPORT_ENDPOINTS = names("/api/reports", ["footfall", "footfallRows", "dailySummary"]);
export const ROUTING_ENDPOINTS = names("/api/routing", ["nearest"]);   // 169
export const STORE_ENDPOINTS = names("/api/stores", ["fetch", "detail"]);  // 175

// 175: tblBranch.Ownership — who runs the office. A tag; access never reads it.
export const OWNERSHIP = [
  { value: "company", label: "Company-owned" },
  { value: "franchise", label: "Franchise" },
];
export const ownershipLabel = (v) => (OWNERSHIP.find((o) => o.value === v) ?? OWNERSHIP[0]).label;

// tblBranch.Kind. Access never reads it; it tells a showroom from a region node and a godown.
export const OFFICE_KINDS = [
  { value: "office", label: "Office" },
  { value: "store", label: "Showroom" },
  { value: "godown", label: "Godown" },
];

// tblWalkIn.Outcome — the only branching key on a walk-in. Colours are reportKey keys.
export const OUTCOMES = [
  { value: "purchased", label: "Purchased", hint: "Bill made", key: "won" },
  { value: "considering", label: "Considering", hint: "Becomes a lead", key: "new" },
  { value: "followup", label: "Follow-up booked", hint: "Lead + a follow-up date", key: "call" },
  { value: "browsing", label: "Just browsing", hint: "Counted, nothing else", key: "stock" },
];
export const outcomeOf = (v) => OUTCOMES.find((o) => o.value === v);

// 176: a browsing walk-in may have no name, PIN or even number (the "+1 browser"). How a row reads in a list.
export const walkInWho = (w) => ({
  name: w?.Name || (w?.Mobile ? "No name given" : "Browser (no details)"),
  sub: [w?.Mobile, w?.Pincode].filter(Boolean).join(" · "),
});

// Every query a walk-in or door count can change.
export const WALKIN_QUERY_KEYS = [["walk-ins"], ["walkins-today"], ["footfall"], ["footfall-rows"], ["leads"]];
export const refreshWalkIns = (qc) => WALKIN_QUERY_KEYS.forEach((queryKey) => qc.invalidateQueries({ queryKey }));

const grouped = (n) => Number(n).toLocaleString("en-IN");
// Why a typed door count cannot be right, or null — the phone's walkInHelpers.doorCountProblem is the same rule.
// Below the walk-ins already logged is impossible; past ten times the busiest known figure (today's walk-ins, the
// count being replaced, the same weekday last week, or a floor of 50) is a typo such as 25 → 25,140.
export function doorCountProblem(n, { walkIns = 0, previous = null, lastWeek = null } = {}) {
  if (n < walkIns) return `${grouped(walkIns)} walk-ins are already logged today, so the door count cannot be lower. Check the number.`;
  const limit = 10 * Math.max(walkIns, previous ?? 0, lastWeek ?? 0, 50);
  if (n > limit) return `${grouped(n)} is far more than this showroom sees (over ${grouped(limit)}). Check the number.`;
  return null;
}

export const PIN_RE = /^[1-9]\d{5}$/;
