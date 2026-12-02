import { CalendarClock, Eye, Lightbulb, ShoppingBag, type LucideIcon } from "lucide-react-native";

import type { BadgeTone, ChipTone } from "../../theme";
import type { WalkInOutcome } from "../../types/api";

/** The four things that can happen at the counter, in the form's order. */
export const OUTCOMES: { value: WalkInOutcome; label: string; note: string; tone: BadgeTone & ChipTone; icon: LucideIcon }[] = [
  { value: "purchased", label: "Purchased", note: "Bill made today", tone: "green", icon: ShoppingBag },
  { value: "considering", label: "Considering", note: "Becomes a lead, call today", tone: "sky", icon: Lightbulb },
  { value: "followup", label: "Follow-up booked", note: "Becomes a lead on the day you pick", tone: "butter", icon: CalendarClock },
  { value: "browsing", label: "Just browsing", note: "Counted, nothing to chase", tone: "slate", icon: Eye },
];

export const outcomeOf = (o: WalkInOutcome | null | undefined) => OUTCOMES.find((x) => x.value === o) ?? null;

/** The query every walk-in screen shares, so a save refreshes Home and the list together. */
export const WALKIN_TODAY_QUERY = ["walkins", "today"] as const;

/** "1,20,000" → 120000; blank → null; not a number → NaN (the server's 400 then says so). */
export const amount = (s: string): number | null => (s.trim() ? Number(s.replace(/,/g, "")) : null);

const grouped = (n: number) => n.toLocaleString("en-IN");

/**
 * Why a typed door count cannot be right, or null. The web's DoorCountModal
 * holds the same rule. Below the walk-ins already logged is impossible; past
 * ten times the busiest known figure (today's walk-ins, the count being
 * replaced, the same weekday last week, or a floor of 50) is a typo such as
 * 25 → 25,140.
 */
export function doorCountProblem(
  n: number,
  { walkIns = 0, previous = null, lastWeek = null }: { walkIns?: number; previous?: number | null; lastWeek?: number | null },
): string | null {
  if (n < walkIns) return `${grouped(walkIns)} walk-ins are already logged today, so the door count cannot be lower. Check the number.`;
  const limit = 10 * Math.max(walkIns, previous ?? 0, lastWeek ?? 0, 50);
  if (n > limit) return `${grouped(n)} is far more than this showroom sees (over ${grouped(limit)}). Check the number.`;
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const OPEN = 10 * 60;
const CLOSE = 20 * 60;

/**
 * A quick follow-up chip's time (a bare day would be due at midnight, overdue
 * by morning): now rounded up to the next half hour, kept within 10:00–20:00.
 * "Today" after 20:00 becomes tomorrow at 11:00.
 */
export function quickWhen(chip: "today" | "tomorrow" | "3days", now: Date = new Date()): { chip: "today" | "tomorrow" | "3days"; time: string } {
  const next = Math.floor((now.getHours() * 60 + now.getMinutes()) / 30) * 30 + 30;
  if (chip === "today" && next > CLOSE) return { chip: "tomorrow", time: "11:00" };
  const t = Math.min(Math.max(next, OPEN), CLOSE);
  return { chip, time: `${pad(Math.floor(t / 60))}:${pad(t % 60)}` };
}
