import type { StaffCommission } from "../../types/api";

/** "yyyy-MM-01" of the local month — never toISOString (UTC rolls IST back a day). */
export const monthStart = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;

/** What counts: every row still owed or paid — not cancelled, not a reverted (voided) sale. */
export function monthFigures(rows: StaffCommission[]): { earned: number; sales: number; paid: number } {
  const live = rows.filter((r) => r.Status !== "cancelled" && !r.Reverted);
  const sum = (list: StaffCommission[]) => list.reduce((s, r) => s + Number(r.Amount || 0), 0);
  return { earned: sum(live), sales: live.length, paid: sum(live.filter((r) => r.Status === "paid")) };
}

export const MY_COMMISSION_QUERY = (from: string) => ["my-commissions", from] as const;
