import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";

import { fetchMyCallList } from "../../api/callingQueries";
import { fetchLookups } from "../../api/configQueries";
import { fetchFollowUps } from "../../api/followupQueries";
import { fetchLeads } from "../../api/leadQueries";
import { fetchNotifications } from "../../api/notificationQueries";
import { fetchTasks } from "../../api/taskQueries";
import { fetchTickets, type FetchTicketsParams } from "../../api/ticketQueries";
import { fetchMyDay } from "../../api/todayQueries";
import { fetchMyCommissions } from "../../api/commissionQueries";
import { fetchWalkInToday, saveFootfall, saveWalkIn } from "../../api/walkInQueries";
import { overdueFollowUpsCountQuery, overdueTicketsCountQuery } from "../../navigation/badges";
import { colors } from "../../theme";
import type { AppNotification, DayTask, Lookup, ModuleKey } from "../../types/api";
import { callContact, envelope, serverError, followUp, lead, makeTask, myCallList, pagination, ticket } from "../../test/fixtures";
import { makeNavigation, renderWithProviders, seedAuth } from "../../test/renderWithProviders";
import { flat } from "../../test/style";
import { PHONE, setWindow, TABLET } from "../../test/window";
import { followUpViewParams, leadQueueParams } from "../sales/leadHelpers";
import { complaintQueueParams } from "../support/ticketHelpers";
import HomeScreen, { resolvedWindow } from "./HomeScreen";

jest.mock("../../api/callingQueries");
jest.mock("../../api/configQueries");
jest.mock("../../api/followupQueries");
jest.mock("../../api/leadQueries");
jest.mock("../../api/notificationQueries");
jest.mock("../../api/taskQueries");
jest.mock("../../api/ticketQueries");
jest.mock("../../api/todayQueries");
jest.mock("../../api/walkInQueries");
jest.mock("../../api/floorQueries");
jest.mock("../../api/commissionQueries", () => ({ fetchMyCommissions: jest.fn(async () => []) }));   // 168

const mockNav = makeNavigation<"Tabs">();
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => mockNav,
  useIsFocused: () => true,
}));

const mockCreate = { open: jest.fn(), label: "New", can: true };
jest.mock("../../navigation/Shell", () => ({
  ...jest.requireActual("../../navigation/Shell"),
  useCreate: () => mockCreate,
}));

// The bell re-reads every minute; fake timers keep that inside the test.
jest.useFakeTimers();
// Mon 2 Nov 2026, 2:41 pm IST — E's clock.
const NOW = new Date("2026-11-02T14:41:00+05:30");

const ME = 7;
const VIEW = { view: true, add: false, edit: false, delete: false, reach: "Own" as const };
const signInWith = (...modules: ModuleKey[]) =>
  seedAuth({ UserId: ME, user: { FullName: "Ayush Mishra" }, access: { modules: Object.fromEntries(modules.map((m) => [m, VIEW])) } });

const NO_FLAGS = {
  given: false, done: false, doneLate: false, open: true, working: false, notStarted: false, dueToday: false,
  overdue: false, atRisk: false, onHold: false, reasonOwed: false, toRule: false,
};
const day = ({ flags, ...patch }: Omit<Partial<DayTask>, "flags"> & { flags: Partial<DayTask["flags"]> }) =>
  ({
    TaskId: 1, TatId: 5, Title: "Verify GST numbers", WorkspaceId: 3, WorkspaceName: "Sales Ops", StepsTotal: 5, StepsDone: 2,
    ...patch, flags: { ...NO_FLAGS, ...flags },
  }) as DayTask;
const reasonOwed = day({ flags: { overdue: true, reasonOwed: true } });
const unread = (n: number, notifications: Partial<AppNotification>[] = []) =>
  envelope({ notifications: notifications as AppNotification[], unreadCount: n, pagination: pagination(n) });
const isResolved = (p: FetchTicketsParams = {}) => p.ResolvedFrom != null;

beforeEach(() => {
  jest.setSystemTime(NOW);
  setWindow(...PHONE);
  mockCreate.label = "New";
  mockCreate.can = true;
  jest.mocked(fetchTasks).mockResolvedValue(
    envelope({ tasks: [makeTask({ Id: 1 }), makeTask({ Id: 2 }), makeTask({ Id: 3 })], pagination: pagination(3) }),
  );
  jest.mocked(fetchMyDay).mockResolvedValue(
    envelope({
      day: { key: "2026-11-02", live: true },
      me: { UserId: ME, FullName: "Ayush Mishra", ShiftEnd: "2026-11-02T18:30:00+05:30", tasks: [reasonOwed] },
    }),
  );
  jest.mocked(fetchTickets).mockImplementation(async (p = {}) => {
    if (isResolved(p)) return envelope({ tickets: [], pagination: pagination(11) });
    if (p.Overdue) return envelope({ tickets: [], pagination: pagination(2) });
    return envelope({
      tickets: [
        ticket({ Id: 1042, TicketNo: "C-1042", Subject: "AC not cooling after service", CustomerName: "Sharma Electronics", IsOverdue: true, EscalatedTo: 9, DueAt: "2026-11-02 12:41:00" }),
        ticket({ Id: 1043, Subject: "Fan noise", IsOverdue: false, EscalatedTo: null }),
        ticket({ Id: 1044, Subject: "Remote missing", IsOverdue: false, EscalatedTo: null }),
      ],
      pagination: pagination(7),
    });
  });
  jest.mocked(fetchLeads).mockImplementation(async (p = {}) => {
    if (p.PageSize === 1) return envelope({ leads: [], pagination: pagination(p.Overdue ? 3 : p.StatusCode ? 2 : 5) });
    return envelope({
      leads: [
        lead({ Id: 1, StatusCode: "open", EstValue: 1_000_000 }),
        lead({ Id: 2, StatusCode: "qualified", EstValue: 430_000 }),
        lead({ Id: 3, StatusCode: "lost", EstValue: 999_999 }),
      ],
      pagination: pagination(12),
    });
  });
  jest.mocked(fetchFollowUps).mockImplementation(async (p = {}) =>
    p.Overdue
      ? envelope({ followups: [followUp({ Id: 90, LeadId: 4, LeadName: "Harpreet Singh", LeadCompany: "Bhatia Auto", DueAt: "2026-11-01 17:41:00", IsOverdue: true })], pagination: pagination(6) })
      : envelope({ followups: [followUp({ Id: 91, LeadId: 5, LeadName: "Anil Khanna", LeadCompany: "Khanna Packaging", DueAt: "2026-11-02 15:00:00" })], pagination: pagination(4) }),
  );
  jest.mocked(fetchLookups).mockResolvedValue([
    { Id: 31, Code: "open", Value: "New" },
    { Id: 32, Code: "open", Value: "Contacted" },
  ] as Lookup[]);
  jest.mocked(fetchNotifications).mockResolvedValue(
    unread(63, [{ Id: 1, Type: "ticket_escalated", IsRead: false }, { Id: 2, Type: "ticket_escalated", IsRead: true }]),
  );
  jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: null, stores: [] });
});

interface Node { props: Record<string, unknown>; parent: Node | null }
/** The nearest ancestor (or self) that matches. */
const ancestor = (from: unknown, match: (n: Node) => boolean) => {
  let at = from as Node | null;
  while (at && !match(at)) at = at.parent;
  return at;
};
/** The ScrollView that carries the pull-to-refresh. */
const scroller = () =>
  ancestor(screen.getByTestId("home-list"), (n) => !!n.props.refreshControl)!.props.refreshControl as {
    props: { onRefresh: () => void; refreshing: boolean };
  };

describe("date-only follow-ups", () => {
  it("a follow-up with no time gives no 'Next at 12:00 am' (device)", async () => {
    jest.mocked(fetchFollowUps).mockImplementation(async (p = {}) =>
      envelope({ followups: p.Overdue ? [] : [followUp({ Id: 91, LeadId: 5, DueAt: "2026-11-02 00:00:00" })], pagination: pagination(p.Overdue ? 0 : 4) }),
    );
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Follow-ups, 4 due today" })).toBeOnTheScreen();
    expect(screen.queryByText(/12:00 am/)).toBeNull();
  });
});

describe("04 · complaints, tasks and leads", () => {
  it("band → shift row + New → hero → tiles → Needs you, in E's order and copy", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("Good afternoon, Ayush")).toBeOnTheScreen();
    expect(screen.getByText("Monday, 2 November")).toBeOnTheScreen();
    expect(await screen.findByText("On shift until 6:30 pm")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Create" })).toBeOnTheScreen();
    expect(await screen.findByText("This week · 2 past their TAT")).toBeOnTheScreen();
    const order = ["Good afternoon, Ayush", "On shift until 6:30 pm", "My complaints", "Tasks", "Follow-ups", "Leads", "Inbox", "Needs you"];
    const all = screen.getAllByText(/./).map((n) => n.props.children);
    const at = order.map((t) => all.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("E 04 band is the shared Band: row 56 gap 10 led by the avatar + date/greeting; shift row 2 below", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    await screen.findByText("Good afternoon, Ayush");
    const lead = screen.getByTestId("home-lead");
    const row = lead.parent!;
    expect(flat(row)).toMatchObject({ height: 56, gap: 10, alignItems: "center" });
    // avatar, the date/greeting stack, then search and the bell.
    expect(row.children.indexOf(lead)).toBe(1);
    expect(flat(row.parent!)).toMatchObject({ backgroundColor: colors.band, paddingBottom: 28, paddingHorizontal: 16 });
    expect(flat(screen.getByTestId("shift-row")).marginTop).toBe(2);
  });

  it("hero stats Open · Overdue · Escalated · Resolved; Overdue is the warm figure", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Open 7" })).toBeOnTheScreen();
    // §7.9: mine and overdue — no list shows exactly that set, so it is not tappable.
    await waitFor(() => expect(flat(screen.getByText("2")).color).toBe(colors.onBrandWarn));
    expect(screen.queryByRole("button", { name: /^Overdue/ })).toBeNull();
    // G12: one of my active complaints carries EscalatedTo. G11: the 118 count.
    expect(await screen.findByText("Escalated")).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByText("11")).toBeOnTheScreen());
    expect(screen.queryByRole("button", { name: /^Escalated/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Resolved/ })).toBeNull();
  });

  it("asks each number with its list's own filter; the overdue counts share the bar badge's entries", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    await screen.findByText("Needs you");
    expect(fetchTasks).toHaveBeenCalledWith({ WorkspaceId: null, AssigneeUserId: ME, OnlyOpen: true, PageSize: 200 });
    expect(fetchTickets).toHaveBeenCalledWith({ ...complaintQueueParams("mine", "active", ME, ""), PageSize: 200 });
    expect(fetchTickets).toHaveBeenCalledWith({ ...complaintQueueParams("overdue", "active", ME, ""), AssignedTo: ME, PageSize: 1 });
    expect(fetchTickets).toHaveBeenCalledWith({ AssignedTo: ME, ...resolvedWindow(NOW), PageSize: 1 });
    expect(fetchLeads).toHaveBeenCalledWith({ ...leadQueueParams("mine", "all", ME, ""), PageSize: 200 });
    // Home is mine (§7.9 ruling): every follow-up figure is AssignedTo me.
    expect(fetchFollowUps).toHaveBeenCalledWith({ ...followUpViewParams("today"), AssignedTo: ME, PageSize: 3 });
    expect(fetchFollowUps).toHaveBeenCalledWith({ ...followUpViewParams("overdue"), AssignedTo: ME, PageSize: 1 });
    expect(overdueTicketsCountQuery(ME).queryKey).toEqual(["tickets", "count", { ...complaintQueueParams("overdue", "active", ME, ""), AssignedTo: ME }]);
    expect(overdueFollowUpsCountQuery(ME).queryKey).toEqual(["followups", "count", { ...followUpViewParams("overdue"), AssignedTo: ME }]);
    // The queue's own Overdue count stays reach-wide: it labels the reach-wide list.
    expect(overdueFollowUpsCountQuery().queryKey).toEqual(["followups", "count", followUpViewParams("overdue")]);
  });

  it("G11: Resolved is a rolling 7 days — six days back through tonight", () => {
    expect(resolvedWindow(NOW)).toEqual({ ResolvedFrom: "2026-10-27", ResolvedTo: "2026-11-03" });
  });

  it("G11: before SQL 118 the Resolved count fails — it reads '—', the rest of Home stands", async () => {
    jest.mocked(fetchTickets).mockImplementation(async (p = {}) => {
      if (isResolved(p)) throw new Error("Procedure has no parameter named @ResolvedFrom");
      return envelope({ tickets: [], pagination: pagination(p.Overdue ? 2 : 7) });
    });
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Open 7" })).toBeOnTheScreen();
    await waitFor(() => expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText("11")).toBeNull();
  });

  it("G12: past one 200-row page the escalated count is '—', never a guess", async () => {
    jest.mocked(fetchTickets).mockImplementation(async (p = {}) =>
      envelope({ tickets: [ticket({ EscalatedTo: 9 })], pagination: pagination(isResolved(p) ? 12 : p.Overdue ? 2 : 201) }),
    );
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Open 201" })).toBeOnTheScreen();
    expect(screen.getByText("—")).toBeOnTheScreen();
  });

  it("tiles: Tasks · Follow-ups · Leads · Inbox, with E's subtitles (G3, G27)", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Tasks, 3 assigned to you" })).toBeOnTheScreen();
    expect(await screen.findByText("1 needs you")).toBeOnTheScreen();
    expect(await screen.findByText("Next at 3:00 pm")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Follow-ups, 4 due today" })).toBeOnTheScreen();
    // open 10,00,000 + qualified 4,30,000; the lost lead is not in play.
    expect(await screen.findByText("₹14,30,000 in play")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Leads, 12 yours" })).toBeOnTheScreen();
    expect(await screen.findByText("1 escalation")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Inbox, 63 unread" })).toBeOnTheScreen();
  });

  it("G3: past one 200-row page the value is hidden", async () => {
    jest.mocked(fetchLeads).mockResolvedValue(envelope({ leads: [lead({ StatusCode: "open", EstValue: 5 })], pagination: pagination(201) }));
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Leads, 201 yours" })).toBeOnTheScreen();
    expect(screen.queryByText(/in play/)).toBeNull();
  });

  it("every tappable figure opens exactly the list it counted", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Inbox, 63 unread" });
    for (const [name, ...target] of [
      ["Open 7", "Complaints", { queue: "mine" }],
      ["Open My complaints", "Complaints", { queue: "mine" }],
      ["Tasks, 3 assigned to you", "Tabs", { screen: "Tasks", params: { filter: "mine" } }],
      ["Follow-ups, 4 due today", "FollowUps", { view: "today", mine: true }],
      ["Leads, 12 yours", "Leads", { queue: "mine" }],
      ["Inbox, 63 unread", "Inbox"],
      ["Search", "Search"],
    ] as const) {
      await fireEvent.press(screen.getByRole(name === "Open My complaints" ? "link" : "button", { name }));
      expect(mockNav.navigate).toHaveBeenLastCalledWith(...target);
    }
  });

  it("the bell carries the unread count, capped at 99+", async () => {
    jest.mocked(fetchNotifications).mockResolvedValue(unread(150));
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("99+")).toBeOnTheScreen();
  });

  it("Needs you: my overdue complaints, then tasks owed, then overdue calls — at most 3; See all opens Mine", async () => {
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    const group = await screen.findByTestId("needs-you");
    await within(group).findByText("Harpreet Singh");
    const titles = within(group).getAllByText(/AC not cooling|Verify GST|Harpreet/).map((n) => n.props.children);
    expect(titles).toEqual(["AC not cooling after service", "Verify GST numbers", "Harpreet Singh"]);
    expect(within(group).getByText("Overdue 2 h")).toBeOnTheScreen();
    expect(within(group).getByText("Explain")).toBeOnTheScreen();
    expect(within(group).getByText("Missed")).toBeOnTheScreen();
    expect(within(group).getByText("Overdue 21 h")).toBeOnTheScreen();
    expect(within(group).getByTestId("escalated-dot")).toBeOnTheScreen();
    // 1 complaint + 1 task + 6 overdue follow-ups (the rows stop at 3).
    expect(screen.getByText("8")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("link", { name: "See all" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("Tabs", { screen: "Tasks", params: { filter: "mine" } });
    await fireEvent.press(within(group).getByText("AC not cooling after service"));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("ComplaintDetail", { ticketId: 1042 });
    await fireEvent.press(within(group).getByText("Verify GST numbers"));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("TaskDetail", { taskId: 1, workspaceId: 3, tab: "tat", explainTatId: 5 });
    await fireEvent.press(within(group).getByText("Harpreet Singh"));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("LeadDetail", { leadId: 4 });
  });

  it("a task near its deadline (not missed) is 'At risk' and owes no Explain", async () => {
    jest.mocked(fetchMyDay).mockResolvedValue(
      envelope({ day: { key: "x", live: true }, me: { UserId: ME, FullName: null, tasks: [day({ TaskId: 2, StepsTotal: 0, flags: { atRisk: true } })] } }),
    );
    signInWith("tasks");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("At risk")).toBeOnTheScreen();
    expect(screen.queryByText("Explain")).toBeNull();
    await fireEvent.press(screen.getByText("Verify GST numbers"));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("TaskDetail", { taskId: 2, workspaceId: 3, tab: "tat" });
  });

  it("[M2] a presence-exempt person (not_tracked) gets no shift line and no 'Working late'", async () => {
    jest.setSystemTime(new Date("2026-11-02T03:00:00+05:30"));
    jest.mocked(fetchMyDay).mockResolvedValue(
      envelope({
        day: { key: "x", live: true },
        me: { UserId: ME, FullName: null, ShiftEnd: "2026-11-02T18:30:00+05:30", status: { code: "not_tracked", label: "Not tracked" }, tasks: [] },
      }),
    );
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Open 7" });
    await waitFor(() => expect(screen.queryByText(/On shift until/)).toBeNull());
    expect(screen.queryByText(/Working late/)).toBeNull();
    expect(screen.getByText(/^Good night, /)).toBeOnTheScreen();
  });

  it("no shift today (ShiftEnd null): the row keeps only + New", async () => {
    jest.mocked(fetchMyDay).mockResolvedValue(envelope({ day: { key: "x", live: true }, me: null }));
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Open 7" });
    expect(screen.queryByText(/On shift until/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Create" }));
    expect(mockCreate.open).toHaveBeenCalled();
  });

  it("complaints + leads: three tiles would leave a hole, so Inbox gives way", async () => {
    signInWith("complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Leads, 12 yours" });
    expect(screen.getByRole("button", { name: "Follow-ups, 4 due today" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Inbox,/ })).toBeNull();
    // Without tasks, See all opens the overdue complaints.
    await fireEvent.press(screen.getByRole("link", { name: "See all" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("Complaints", { queue: "overdue" });
  });

  it("pull to refresh re-asks every query that ran", async () => {
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Open 7" });
    const before = jest.mocked(fetchTickets).mock.calls.length;
    await act(async () => scroller().props.onRefresh());
    await waitFor(() => expect(jest.mocked(fetchTickets).mock.calls.length).toBeGreaterThan(before));
    expect(scroller().props.refreshing).toBe(false);
  });
});

describe("27 · leads only", () => {
  it("'My leads' hero (Yours · Overdue · New · Won), two tiles, follow-ups need you; + Lead", async () => {
    mockCreate.label = "Lead";
    signInWith("leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("My leads")).toBeOnTheScreen();
    expect(await screen.findByText("₹14,30,000 open value")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Yours 12" })).toBeOnTheScreen();
    expect(await screen.findByText("Overdue")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Overdue/ })).toBeNull();
    expect(screen.getByText("New")).toBeOnTheScreen();
    expect(screen.getByText("Won")).toBeOnTheScreen();
    await waitFor(() => expect(screen.getAllByText("5").length).toBeGreaterThan(0));
    expect(fetchLeads).toHaveBeenCalledWith({ OwnerId: ME, StatusId: 31, PageSize: 1 });
    expect(fetchLeads).toHaveBeenCalledWith({ OwnerId: ME, StatusCode: "converted", PageSize: 1 });
    expect(await screen.findByText("6 overdue calls")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Leads, 12 yours" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Follow-ups, 4 due today" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Inbox,/ })).toBeNull();
    const group = screen.getByTestId("needs-you");
    expect(await within(group).findByText("Anil Khanna")).toBeOnTheScreen();
    expect(within(group).getByText("3:00 pm")).toBeOnTheScreen();
    expect(within(group).getByText("Call · Khanna Packaging")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "New lead" })).toBeOnTheScreen();
    // §7.9: my overdue leads, asked server-side.
    expect(fetchLeads).toHaveBeenCalledWith({ ...leadQueueParams("overdue", "all", ME, ""), OwnerId: ME, PageSize: 1 });
    // Reach Own: no team card.
    expect(screen.queryByText("My team")).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: "See all" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("FollowUps", { view: "today", mine: true });
    expect(fetchTickets).not.toHaveBeenCalled();
    expect(fetchTasks).not.toHaveBeenCalled();
  });
});

describe("other roles", () => {
  it("tasks only: 'My tasks' hero and Tasks + Inbox tiles", async () => {
    jest.mocked(fetchTasks).mockImplementation(async (p = {}) =>
      p.OnlyOpen === false
        ? envelope({ tasks: [makeTask({ Id: 9, IsCompleted: true, CompletedDate: "2026-11-02T10:00:00" })], pagination: pagination(1) })
        : envelope({ tasks: [makeTask({ Id: 1, DueDate: "2026-10-01" }), makeTask({ Id: 2 })], pagination: pagination(2) }),
    );
    signInWith("tasks");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("My tasks")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Assigned 2" })).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Needs you 1" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Tasks, 2 assigned to you" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Inbox, 63 unread" })).toBeOnTheScreen();
    await waitFor(() => expect(within(screen.getByText("Done").parent!).getByText("1")).toBeOnTheScreen());
    expect(fetchTasks).toHaveBeenCalledWith({ WorkspaceId: null, AssigneeUserId: ME, OnlyOpen: false, PageSize: 200 });
    for (const fn of [fetchTickets, fetchLeads, fetchFollowUps]) expect(fn).not.toHaveBeenCalled();
  });

  it("G10: past one full 200-row page, Done reads '—'", async () => {
    jest.mocked(fetchTasks).mockImplementation(async (p = {}) =>
      p.OnlyOpen === false
        ? envelope({ tasks: [makeTask({ Id: 9, IsCompleted: true, CompletedDate: "2026-11-02T10:00:00" })], pagination: pagination(201) })
        : envelope({ tasks: [], pagination: pagination(0) }),
    );
    signInWith("tasks");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Assigned 0" });
    await waitFor(() => expect(fetchTasks).toHaveBeenCalledTimes(2));
    expect(within(screen.getByText("Done").parent!).getByText("—")).toBeOnTheScreen();
  });

  it("complaints only: the hero and one Inbox tile", async () => {
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Inbox, 63 unread" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Tasks,/ })).toBeNull();
    for (const fn of [fetchTasks, fetchLeads, fetchFollowUps]) expect(fn).not.toHaveBeenCalled();
  });

  it("no modules: the empty state, and no module requests", async () => {
    signInWith();
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("Nothing here yet")).toBeOnTheScreen();
    for (const fn of [fetchTasks, fetchTickets, fetchLeads, fetchFollowUps]) expect(fn).not.toHaveBeenCalled();
  });
});

describe("T1 · tablet", () => {
  it("search field, hero beside Tasks, then three tiles, Needs you | Follow-ups today", async () => {
    setWindow(...TABLET);
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("Monday, 2 November · On shift until 6:30 pm")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("search", { name: "Search complaints, leads, tasks" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("Search");
    expect(await screen.findByText("Next at 3:00 pm · 6 overdue")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Inbox, 63 unread" })).toBeOnTheScreen();
    expect(screen.getByText("Follow-ups today")).toBeOnTheScreen();
    expect(await screen.findByText("Explain delay")).toBeOnTheScreen();
    expect(screen.getByText("Missed deadline")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("link", { name: "Queue" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("FollowUps", { view: "today", mine: true });
    // The hero spans two of three columns.
    expect(ancestor(screen.getByText("My complaints"), (n) => flat(n).flex === 2)).not.toBeNull();
  });

  it("no follow-ups today: says so", async () => {
    setWindow(...TABLET);
    jest.mocked(fetchFollowUps).mockResolvedValue(envelope({ followups: [], pagination: pagination(0) }));
    signInWith("leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("Nothing due today.")).toBeOnTheScreen();
  });
});

describe("§7.9 · mine and team kept apart", () => {
  const TEAM = { ...VIEW, reach: "Team" as const };
  const signInTeam = (...modules: ModuleKey[]) =>
    seedAuth({ UserId: ME, user: { FullName: "Ayush Mishra" }, access: { modules: Object.fromEntries(modules.map((m) => [m, TEAM])) } });

  beforeEach(() => {
    // Mine: 7 active, 2 of them overdue. Team (reach-wide): 30 active, 43 overdue, 4 escalated.
    jest.mocked(fetchTickets).mockImplementation(async (p = {}) => {
      if (isResolved(p)) return envelope({ tickets: [], pagination: pagination(11) });
      if (p.Escalated) return envelope({ tickets: [], pagination: pagination(4) });
      if (p.Overdue) return envelope({ tickets: [], pagination: pagination(p.AssignedTo === ME ? 2 : 43) });
      if (p.AssignedTo === ME) return envelope({ tickets: [ticket({ Id: 1, EscalatedTo: 9 })], pagination: pagination(7) });
      return envelope({ tickets: [], pagination: pagination(30) });
    });
  });

  it("the complaints hero counts only mine; the team figures are a separate plain card under it", async () => {
    signInTeam("complaints");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("This week · 2 past their TAT")).toBeOnTheScreen();
    expect(await screen.findByRole("button", { name: "Open 7" })).toBeOnTheScreen();
    expect(await screen.findByText("My team")).toBeOnTheScreen();
    const team = screen.getByTestId("team-card");
    expect(await within(team).findByRole("button", { name: "Open 30" })).toBeOnTheScreen();
    expect(await within(team).findByRole("button", { name: "Overdue 43" })).toBeOnTheScreen();
    expect(await within(team).findByRole("button", { name: "Escalated 4" })).toBeOnTheScreen();
    expect(flat(within(team).getByText("43")).color).toBe(colors.danger);
    // Directly under the hero.
    const all = screen.getAllByText(/./).map((n) => n.props.children);
    expect(all.indexOf("My team")).toBe(all.indexOf("Resolved") + 2);
  });

  it("each team figure is its preset's own count query, so it equals the list it opens", async () => {
    signInTeam("complaints");
    await renderWithProviders(<HomeScreen />);
    const team = await screen.findByTestId("team-card");
    for (const [name, queue] of [["Open 30", "team"], ["Overdue 43", "overdue"], ["Escalated 4", "escalated"]] as const) {
      await fireEvent.press(await within(team).findByRole("button", { name }));
      expect(mockNav.navigate).toHaveBeenLastCalledWith("Complaints", { queue });
      // The exact request ComplaintsScreen makes for that preset's count.
      expect(fetchTickets).toHaveBeenCalledWith({ ...complaintQueueParams(queue, "active", ME, ""), PageSize: 1 });
    }
    await fireEvent.press(within(team).getByRole("link", { name: "Open My team" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("Complaints", { queue: "team" });
  });

  // T1 decision (2026-11-03): with a team, the first row is hero (2 of 3) |
  // My team (1 of 3), so the row has no hole; the tiles follow in threes.
  it("T1 tablet: My team fills the third column beside the hero; the first tile drops to the next row", async () => {
    setWindow(...TABLET);
    signInTeam("tasks", "complaints");
    await renderWithProviders(<HomeScreen />);
    const team = await screen.findByTestId("team-card");
    const heroCell = ancestor(screen.getByText("My complaints"), (n) => flat(n).flex === 2)!;
    const teamCell = ancestor(team, (n) => flat(n).flex === 1)!;
    expect(heroCell).not.toBeNull();
    expect(teamCell).not.toBeNull();
    // Same row: the hero's cell and the team's cell share a parent.
    expect(teamCell.parent === heroCell.parent).toBe(true);
    // The hero cell holds the hero alone.
    expect(ancestor(team, (n) => n === heroCell) === null).toBe(true);
    // Tasks is not in that row.
    expect(ancestor(screen.getByText("Tasks"), (n) => n === heroCell.parent) === null).toBe(true);
  });

  it("T1 tablet with a team: a tile that would sit alone on its row gives way (Inbox; the bell carries it)", async () => {
    setWindow(...TABLET);
    signInTeam("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    await screen.findByTestId("team-card");
    expect(await screen.findByText("Leads")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Inbox/ })).toBeNull();
  });

  it("reach Own: no team card, and no team requests", async () => {
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    await screen.findByRole("button", { name: "Open 7" });
    expect(screen.queryByText("My team")).toBeNull();
    expect(fetchTickets).not.toHaveBeenCalledWith(expect.objectContaining({ Escalated: true }));
  });

  it("leads: the hero is mine (Overdue = my overdue); a team card counts All · Overdue · New from the presets", async () => {
    mockCreate.label = "Lead";
    jest.mocked(fetchLeads).mockImplementation(async (p = {}) => {
      if (p.PageSize !== 1) return envelope({ leads: [], pagination: pagination(12) });
      if (p.Overdue) return envelope({ leads: [], pagination: pagination(p.OwnerId === ME ? 3 : 9) });
      if (p.StatusId === 31 && p.OwnerId == null) return envelope({ leads: [], pagination: pagination(6) });
      if (p.OwnerId == null && !p.StatusCode) return envelope({ leads: [], pagination: pagination(40) });
      return envelope({ leads: [], pagination: pagination(1) });
    });
    signInTeam("leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("My leads")).toBeOnTheScreen();
    await waitFor(() => expect(flat(screen.getByText("3")).color).toBe(colors.onBrandWarn));
    const team = await screen.findByTestId("team-card");
    for (const [name, queue] of [["All 40", "all"], ["Overdue 9", "overdue"], ["New 6", "new"]] as const) {
      await fireEvent.press(await within(team).findByRole("button", { name }));
      expect(mockNav.navigate).toHaveBeenLastCalledWith("Leads", { queue });
      expect(fetchLeads).toHaveBeenCalledWith({ ...leadQueueParams(queue, "all", ME, "", 31), PageSize: 1, PageNumber: 1 });
    }
  });

  // Review B-I1 (ruling §7.9): with a wide leads reach, the follow-up figures were the team's.
  it("leads with a team reach: Needs you, its count and the overdue-calls subtitle are my follow-ups only", async () => {
    jest.mocked(fetchFollowUps).mockImplementation(async (p = {}) => {
      const mine = p.AssignedTo === ME;
      if (p.Overdue) {
        return envelope({
          followups: mine ? [followUp({ Id: 90, LeadName: "Mine Overdue", IsOverdue: true })] : [followUp({ Id: 80, LeadName: "Team Overdue", IsOverdue: true })],
          pagination: pagination(mine ? 1 : 25),
        });
      }
      return envelope({
        followups: mine ? [followUp({ Id: 91, LeadName: "Mine Today" })] : [followUp({ Id: 81, LeadName: "Team Today" })],
        pagination: pagination(mine ? 1 : 30),
      });
    });
    signInTeam("leads");
    await renderWithProviders(<HomeScreen />);
    const group = await screen.findByTestId("needs-you");
    expect(await within(group).findByText("Mine Overdue")).toBeOnTheScreen();
    expect(within(group).getByText("Mine Today")).toBeOnTheScreen();
    expect(screen.queryByText(/^Team /)).toBeNull();
    expect(await screen.findByText("1 overdue call")).toBeOnTheScreen();
    for (const [p] of jest.mocked(fetchFollowUps).mock.calls) expect(p?.AssignedTo).toBe(ME);
  });
});

describe("B-M2 · nothing to add", () => {
  it("a role that can add to no module gets no + New (the Create sheet would be empty)", async () => {
    mockCreate.can = false;
    signInWith("complaints");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("My complaints")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^(Create|New)/ })).toBeNull();
  });
});

describe("B-I2 · Home follows layout.columns", () => {
  it("medium (700 × 1000, the rail): the phone body — hero full width, tiles in twos, no inline search", async () => {
    setWindow(700, 1000);
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("My complaints")).toBeOnTheScreen();
    expect(ancestor(screen.getByText("My complaints"), (n) => flat(n).flex === 2)).toBeNull();
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.getByRole("button", { name: "Search" })).toBeOnTheScreen();
    expect(screen.queryByText("Follow-ups today")).toBeNull();
    // Rows of two: Tasks and Follow-ups share a row.
    const first = within(screen.getByTestId("tile-row-0"));
    expect(first.getByText("Tasks")).toBeOnTheScreen();
    expect(first.getByText("Follow-ups")).toBeOnTheScreen();
    expect(first.queryByText("Leads")).toBeNull();
  });

  it("medium: the rail carries +, so Home has no New of its own", async () => {
    setWindow(700, 1000);
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("My complaints")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
  });

  it("expanded (T1): Home keeps New beside the rail's +", async () => {
    setWindow(...TABLET);
    signInWith("tasks", "complaints", "leads");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Create" })).toBeOnTheScreen();
  });
});

describe("149 · calling", () => {
  const ADD = { ...VIEW, add: true };
  const signInCaller = (...extra: ModuleKey[]) =>
    seedAuth({ UserId: ME, user: { FullName: "Ayush Mishra" }, access: { modules: { leads: ADD, ...Object.fromEntries(extra.map((m) => [m, VIEW])) } } });

  it("shows the Calling tile only for someone who can add leads and is on a list (head.Active)", async () => {
    jest.mocked(fetchMyCallList).mockResolvedValue(envelope(myCallList({ head: { ToCall: 5, Callbacks: 2 } })));
    signInCaller();
    await renderWithProviders(<HomeScreen />);
    const tile = await screen.findByRole("button", { name: "Calling, 5 to call" });
    expect(screen.getByText("2 callbacks")).toBeOnTheScreen();
    // First in the bento, and the leads-only pair grows to two rows with Inbox.
    expect(within(screen.getByTestId("tile-row-0")).getByText("Calling")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: /^Inbox,/ })).toBeOnTheScreen();
    await fireEvent.press(tile);
    expect(mockNav.navigate).toHaveBeenLastCalledWith("Calling");
    // Home only reads: opening the calling screen is what hands out contacts.
    expect(fetchMyCallList).toHaveBeenCalledWith(0);
    expect(fetchMyCallList).not.toHaveBeenCalledWith(1);
  });

  it("with tasks too, Calling leads and the odd tile out (Inbox) still gives way", async () => {
    jest.mocked(fetchMyCallList).mockResolvedValue(envelope(myCallList()));
    signInCaller("tasks");
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByRole("button", { name: "Calling, 2 to call" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Inbox,/ })).toBeNull();
  });

  it("a salesperson never given contacts (head.Active false) sees no tile", async () => {
    jest.mocked(fetchMyCallList).mockResolvedValue(envelope(myCallList({ toCall: [], head: { ToCall: 0, Active: false } })));
    signInCaller();
    await renderWithProviders(<HomeScreen />);
    await waitFor(() => expect(fetchMyCallList).toHaveBeenCalled());
    await screen.findByText("My leads");
    expect(screen.queryByText("Calling")).toBeNull();
  });

  it("without leads add the calling list is never asked for", async () => {
    signInWith("leads");
    await renderWithProviders(<HomeScreen />);
    await screen.findByText("My leads");
    expect(fetchMyCallList).not.toHaveBeenCalled();
  });

  it("lists today's callbacks beside follow-ups and opens the Callbacks tab", async () => {
    jest.mocked(fetchMyCallList).mockResolvedValue(envelope(myCallList({
      callbacks: [
        // Instants, as the API sends them: 10:30Z is 4:00 pm IST today; 20:00Z on the 2nd is already the 3rd.
        callContact({ Id: 22, Name: "Anita Malhotra", CallbackAt: "2026-11-02T10:30:00.000Z" }),
        callContact({ Id: 23, Name: "Rohan Duggal", CallbackAt: "2026-11-02T20:00:00.000Z" }),
      ],
      head: { Callbacks: 2 },
    })));
    signInCaller();
    await renderWithProviders(<HomeScreen />);
    const group = screen.getByTestId("needs-you");
    const row = await within(group).findByText("Call back Anita Malhotra");
    expect(within(group).getByText("4:00 pm")).toBeOnTheScreen();
    expect(screen.queryByText("Call back Rohan Duggal")).toBeNull();
    await fireEvent.press(row);
    expect(mockNav.navigate).toHaveBeenLastCalledWith("Calling", { tab: "callbacks" });
  });

  it("a callback missed on an earlier day still needs you, marked overdue", async () => {
    jest.mocked(fetchMyCallList).mockResolvedValue(envelope(myCallList({
      callbacks: [callContact({ Id: 24, Name: "Vikram Chopra", CallbackAt: "2026-10-31T10:30:00.000Z" })],
    })));
    signInCaller();
    await renderWithProviders(<HomeScreen />);
    const group = screen.getByTestId("needs-you");
    expect(await within(group).findByText("Call back Vikram Chopra")).toBeOnTheScreen();
    expect(within(group).getAllByText("Overdue").length).toBeGreaterThan(0);
  });

  it("T1 tablet: today's callbacks join the Follow-ups today column", async () => {
    setWindow(...TABLET);
    jest.mocked(fetchMyCallList).mockResolvedValue(envelope(myCallList({ callbacks: [callContact({ Id: 22, Name: "Anita Malhotra", CallbackAt: "2026-11-02T10:30:00.000Z" })] })));
    signInCaller();
    await renderWithProviders(<HomeScreen />);
    expect((await screen.findAllByText("Call back Anita Malhotra")).length).toBeGreaterThan(0);
  });
});

describe("164 · shop floor", () => {
  const TOTALS = { Day: "2026-11-02", Footfall: 40, WalkIns: 12, CapturedPct: null, Bills: 3, Revenue: 143970, ConversionPct: 7.5, Stores: 1 };
  const STORE = { BranchId: 4, BranchName: "EP Model Town", WalkIns: 12, DoorCount: null, Bills: 3, Revenue: 143970 };
  const signInShop = (reach: "Own" | "Office", edit = false) =>
    seedAuth({ UserId: ME, BranchId: 4, user: { FullName: "Ayush Mishra" }, access: { modules: { leads: { ...VIEW, add: true, edit, reach } } } });

  it("a showroom's salesperson gets the walk-in card and the Price & stock tile; no door count", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [STORE] });
    signInShop("Own");
    await renderWithProviders(<HomeScreen />);
    const card = await screen.findByTestId("walkin-card");
    // [M4] Own reach: the figures are theirs, not the showroom's.
    expect(within(card).getByText("Logged by you")).toBeOnTheScreen();
    expect(within(card).getByText("12")).toBeOnTheScreen();
    expect(within(card).getByText("₹1,43,970")).toBeOnTheScreen();
    expect(screen.queryByText("Enter today's door count")).toBeNull();
    await fireEvent.press(within(card).getByLabelText("Open Walk-ins today"));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("WalkIns");
    await fireEvent.press(screen.getByRole("button", { name: "Price & stock" }));
    expect(mockNav.navigate).toHaveBeenLastCalledWith("ModelLookup");
  });

  it("176: +1 browser counts a no-details browsing walk-in at the home showroom in one tap, and refreshes the card", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [STORE] });
    jest.mocked(saveWalkIn).mockResolvedValue(envelope({ Id: 9, LeadId: null, CustomerId: null }, { message: "Walk-in saved" }));
    signInShop("Own");
    await renderWithProviders(<HomeScreen />);
    const card = await screen.findByTestId("walkin-card");
    const before = jest.mocked(fetchWalkInToday).mock.calls.length;
    await fireEvent.press(within(card).getByLabelText("Count one browser with no details"));
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith(expect.objectContaining({
      BranchId: 4, Outcome: "browsing", Mobile: null, Name: null, Pincode: null, ClientKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })));
    expect(await screen.findByText("Browser counted")).toBeOnTheScreen();
    await waitFor(() => expect(jest.mocked(fetchWalkInToday).mock.calls.length).toBeGreaterThan(before));
  });

  it("176: +1 browser shows the server's refusal, and a dropped connection", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [STORE] });
    jest.mocked(saveWalkIn)
      .mockResolvedValueOnce(envelope({ Id: 0, LeadId: null, CustomerId: null }, { success: false, message: "You cannot log walk-ins for this showroom" }))
      .mockRejectedValueOnce(serverError(500, "down"));
    signInShop("Own");
    await renderWithProviders(<HomeScreen />);
    const button = within(await screen.findByTestId("walkin-card")).getByLabelText("Count one browser with no details");
    await fireEvent.press(button);
    expect(await screen.findByText("You cannot log walk-ins for this showroom")).toBeOnTheScreen();
    await fireEvent.press(button);
    expect(await screen.findByText("down")).toBeOnTheScreen();
  });

  it("176: no +1 browser without leads add", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [STORE] });
    seedAuth({ UserId: ME, BranchId: 4, user: { FullName: "Ayush Mishra" }, access: { modules: { leads: { ...VIEW, reach: "Own" } } } });
    await renderWithProviders(<HomeScreen />);
    await screen.findByTestId("walkin-card");
    expect(screen.queryByLabelText("Count one browser with no details")).toBeNull();
  });

  it("[M3] a manager of one showroom sees its name; of several, a counted noun", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [STORE] });
    signInShop("Office", true);
    await renderWithProviders(<HomeScreen />);
    expect(within(await screen.findByTestId("walkin-card")).getByText("EP Model Town")).toBeOnTheScreen();
    expect(screen.getByText("Enter today's door count")).toBeOnTheScreen();
  });

  it("[M3] a showroom that is not the caller's home: '1 showroom', singular", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [{ ...STORE, BranchId: 9 }] });
    signInShop("Office", true);
    await renderWithProviders(<HomeScreen />);
    expect(within(await screen.findByTestId("walkin-card")).getByText("1 showroom")).toBeOnTheScreen();
  });

  it("regression: pull to refresh re-asks 'Commission this month' too (it stayed stale before)", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: TOTALS, stores: [STORE] });
    signInShop("Own");
    await renderWithProviders(<HomeScreen />);
    await screen.findByTestId("commission-card");
    await waitFor(() => expect(fetchMyCommissions).toHaveBeenCalled());
    const before = jest.mocked(fetchMyCommissions).mock.calls.length;
    await act(async () => scroller().props.onRefresh());
    await waitFor(() => expect(jest.mocked(fetchMyCommissions).mock.calls.length).toBeGreaterThan(before));
  });

  it("no showrooms in reach: no card, no tile", async () => {
    signInShop("Own");
    await renderWithProviders(<HomeScreen />);
    await screen.findByText("My leads");
    await waitFor(() => expect(fetchWalkInToday).toHaveBeenCalled());
    expect(screen.queryByTestId("walkin-card")).toBeNull();
    expect(screen.queryByText("Price & stock")).toBeNull();
  });

  it("a showroom manager enters the door count from the card; a refusal stays in the sheet", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: { ...TOTALS, Stores: 3 }, stores: [{ ...STORE, DoorCount: 80 }] });
    jest.mocked(saveFootfall).mockRejectedValueOnce(serverError(403, "Only a showroom manager can enter the door count"));
    jest.mocked(saveFootfall).mockResolvedValue(envelope({ BranchId: 4 }, { message: "Door count saved" }));
    signInShop("Office", true);
    await renderWithProviders(<HomeScreen />);
    expect(await screen.findByText("3 showrooms")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("Door count 80 · Edit"));
    const field = screen.getByDisplayValue("80");
    await fireEvent.changeText(field, "120");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Only a showroom manager can enter the door count")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveFootfall).toHaveBeenLastCalledWith({ BranchId: 4, DoorCount: 120 }));
    expect(await screen.findByText("Door count saved")).toBeOnTheScreen();
  });

  it("regression (25 → 25,140): the door-count field selects the old count, so typing replaces it", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: { ...TOTALS, Stores: 3 }, stores: [{ ...STORE, DoorCount: 25 }] });
    signInShop("Office", true);
    await renderWithProviders(<HomeScreen />);
    await fireEvent.press(await screen.findByText("Door count 25 · Edit"));
    expect(screen.getByDisplayValue("25").props.selectTextOnFocus).toBe(true);
  });

  it("a door count below today's walk-ins, or an absurd jump, is refused in the sheet and not sent", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: { ...TOTALS, Stores: 3 }, stores: [{ ...STORE, WalkIns: 114, DoorCount: 114, DoorEntered: 25 }] });
    signInShop("Office", true);
    await renderWithProviders(<HomeScreen />);
    await fireEvent.press(await screen.findByText("Door count 25 · Edit"));
    const field = screen.getByDisplayValue("25");
    await fireEvent.changeText(field, "100");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("114 walk-ins are already logged today, so the door count cannot be lower. Check the number.")).toBeOnTheScreen();
    await fireEvent.changeText(field, "25140");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("25,140 is far more than this showroom sees (over 1,140). Check the number.")).toBeOnTheScreen();
    expect(saveFootfall).not.toHaveBeenCalled();
  });

  it("the door-count edit shows the count as typed, not the corrected one (173_c: a count below the walk-ins counts as the walk-ins)", async () => {
    jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: { ...TOTALS, Stores: 3 }, stores: [{ ...STORE, DoorCount: 36, DoorEntered: 25 }] });
    signInShop("Office", true);
    await renderWithProviders(<HomeScreen />);
    await fireEvent.press(await screen.findByText("Door count 25 · Edit"));
    expect(screen.getByDisplayValue("25")).toBeOnTheScreen();
  });
});
