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
