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
