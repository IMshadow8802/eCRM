// "Need help" (171): the reason list and which alerts belong on Home.
import type { FloorAlert, FloorReason } from "../../types/api";

export const FLOOR_QUERY = ["floor-alerts"] as const;
/** Home polls this often while it is the screen on show (no push: the app must be open). */
export const FLOOR_POLL_MS = 15_000;

export const REASONS: { value: FloorReason; label: string }[] = [
  { value: "price", label: "Price approval" },
  { value: "stock", label: "Stock check" },
  { value: "customer", label: "Customer issue" },
  { value: "other", label: "Something else" },
];
export const reasonLabel = (v: FloorReason) => REASONS.find((r) => r.value === v)?.label ?? v;

/** Open alerts that reached me and nobody took, the ones I took, and my own open asks. */
export const homeAlerts = (alerts: FloorAlert[] = [], userId: number | null) =>
  alerts.filter((a) => !a.ResolvedAt && (a.WaitingOnMe || a.Mine || (a.AckAt != null && a.AckBy === userId)));

/** One line under the alert's title. */
export function alertLine(a: FloorAlert, userId: number | null): string {
  if (a.Mine) return a.AckAt ? `${a.AckByName ?? "Someone"} is coming` : `Waiting · ${a.AgeMin} min`;
  if (a.AckAt && a.AckBy === userId) return "You are helping";
  return `${a.RaisedByName ?? ""} · ${a.AgeMin} min`;
}
