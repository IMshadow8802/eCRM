import { useQuery } from "@tanstack/react-query";
import { Store, type LucideIcon } from "lucide-react-native";

import { fetchWalkInToday } from "../api/walkInQueries";
import { useAccess } from "../features/auth/useAccess";
import { WALKIN_TODAY_QUERY } from "../features/walkins/walkInHelpers";
import { moduleIcons, type UiModule } from "../theme";
import type { TabParamList } from "./RootNavigator";

export type TabName = keyof TabParamList;
/** A rail item: every tab, plus Inbox, which the rail carries and the bar does not. */
export type RailItem = TabName | "Inbox";

/** `walkIns`: the caller works the shop floor (Home's walk-in card shows for them). */
export interface Can { tasks: boolean; complaints: boolean; leads: boolean; walkIns?: boolean }

/** What the bar can hold: Home + up to three modules + More. */
const MAX_TABS = 5;

/** The shop floor's bar (walkthrough F17): the two floor jobs first. */
const FLOOR_TABS: TabName[] = ["Home", "WalkIns", "FollowUps", "Leads", "More"];

/**
 * The bottom tabs for a role, in a fixed order: Today · Tasks · Complaints ·
 * Leads · Follow-ups · More. Follow-ups rides with Leads while the bar has
 * room for it; once Tasks and Complaints are both there it would make six,
 * so it moves under More. Someone on the shop floor gets Today · Walk-ins ·
 * Follow-ups · Leads · More instead; Tasks and Complaints open from More.
 */
export function tabsFor(can: Can): TabName[] {
  if (can.walkIns && can.leads) return FLOOR_TABS;
  const modules: TabName[] = [
    ...(can.tasks ? (["Tasks"] as const) : []),
    ...(can.complaints ? (["Complaints"] as const) : []),
    ...(can.leads ? (["Leads"] as const) : []),
  ];
  if (can.leads && modules.length + 3 <= MAX_TABS) modules.push("FollowUps");
  return ["Home", ...modules, "More"];
}

/**
 * The rail (T1–T4) has room for everything: Today · Tasks · Complaints ·
 * Leads · Follow-ups (with leads) · Inbox, then More at the foot (spec §2.2).
 * More is returned last; the Rail draws a spacer before it.
 */
export function railTabsFor(can: Can): RailItem[] {
  if (can.walkIns && can.leads) {
    return [
      "Home", "WalkIns", "FollowUps", "Leads",
      ...(can.tasks ? (["Tasks"] as const) : []),
      ...(can.complaints ? (["Complaints"] as const) : []),
      "Inbox",
      "More",
    ];
  }
  return [
    "Home",
    ...(can.tasks ? (["Tasks"] as const) : []),
    ...(can.complaints ? (["Complaints"] as const) : []),
    ...(can.leads ? (["Leads", "FollowUps"] as const) : []),
    "Inbox",
    "More",
  ];
}

/**
 * The tab screens that mount: the bar's, plus Tasks and Complaints when the
 * role has them but the floor bar left them out (More opens them, and Home's
 * own links still land), in the navigator's fixed order.
 */
export function screensFor(can: Can): TabName[] {
  const bar = tabsFor(can);
  const order: TabName[] = ["Home", "WalkIns", "Tasks", "Complaints", "Leads", "FollowUps", "More"];
  return order.filter((t) => bar.includes(t) || (t === "Tasks" && can.tasks) || (t === "Complaints" && can.complaints));
}

/** Bar / rail label, icon and module tone per item (E: "Today", not "Home"). */
export const NAV_ITEMS: Record<RailItem, { label: string; module: UiModule; icon: LucideIcon }> = {
  Home: { label: "Today", module: "home", icon: moduleIcons.home.bar },
  Tasks: { label: "Tasks", module: "tasks", icon: moduleIcons.tasks.bar },
  Complaints: { label: "Complaints", module: "complaints", icon: moduleIcons.complaints.bar },
  WalkIns: { label: "Walk-ins", module: "leads", icon: Store },
  Leads: { label: "Leads", module: "leads", icon: moduleIcons.leads.bar },
  FollowUps: { label: "Follow-ups", module: "followups", icon: moduleIcons.followups.bar },
  Inbox: { label: "Inbox", module: "inbox", icon: moduleIcons.inbox.bar },
  More: { label: "More", module: "more", icon: moduleIcons.more.bar },
};

/**
 * The role's module VIEW grants — the same grant each list's endpoint checks —
 * and whether the caller is on the shop floor: the same gate as Home's
 * walk-in card (leads view and showrooms in reach), on the same cached query.
 */
export function useCan(): Can {
  const leads = useAccess("leads").view;
  const shop = useQuery({ queryKey: WALKIN_TODAY_QUERY, queryFn: fetchWalkInToday, enabled: leads });
  return {
    tasks: useAccess("tasks").view,
    complaints: useAccess("complaints").view,
    leads,
    walkIns: leads && (shop.data?.totals?.Stores ?? 0) > 0,
  };
}

/** The signed-in role's bottom tabs. Hiding is a courtesy; the server decides. */
export function useTabs(): TabName[] {
  return tabsFor(useCan());
}
