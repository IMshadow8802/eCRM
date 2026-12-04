// src/pages/Stores/storeUtils.js — pure helpers for the Stores page (175).

export const ALL = "all";
const NO_REGION = "No region";
const regionOf = (s) => s.ParentName || NO_REGION;

/** Region tabs (by parent office) with counts, "All" first, then by name. */
export function regionTabs(stores) {
  const counts = new Map();
  for (const s of stores) counts.set(regionOf(s), (counts.get(regionOf(s)) ?? 0) + 1);
  return [
    { value: ALL, label: "All", badge: stores.length },
    ...[...counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => ({ value: name, label: name, badge: n })),
  ];
}

/** Search on name, address and PIN (case-insensitive), then the region tab. */
export function filterStores(stores, { q = "", region = ALL } = {}) {
  const needle = q.trim().toLowerCase();
  return stores.filter((s) => (region === ALL || regionOf(s) === region)
    && (!needle || [s.BranchName, s.Address, s.Pincode].some((v) => String(v ?? "").toLowerCase().includes(needle))));
}

/** A Google Maps link for a pin, or null without one. */
export function mapsUrl(lat, lon) {
  if (lat == null || lon == null || lat === "" || lon === "") return null;
  return `https://www.google.com/maps/search/?api=1&query=${Number(lat)},${Number(lon)}`;
}

/** "28.69911, 77.11866" or null. */
export const pinText = (lat, lon) => (mapsUrl(lat, lon) ? `${Number(lat)}, ${Number(lon)}` : null);
