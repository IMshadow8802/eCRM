import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockCallingEndpoints } from "../../../test/callingMocks";
import { server } from "../../../test/mocks/server";
import useAuthStore from "../../../stores/useAuthStore";
import CallerPage from "./CallerPage";

const json = (data) => HttpResponse.json({ success: true, message: "ok", responseCode: 200, data });
const k = (o) => ({
  Src: "K", Metric: "dial", RefId: 1, ContactId: 101, EventAt: "2026-11-28T17:50:00", LeadName: "R. Gupta", MobileNo: null, PersonId: 17, PersonName: "Kasak",
  Detail1: "no_answer", Detail2: null, Amount: 10, Notes: null, AttemptsBefore: 0, CallbackAt: null, HeldAt: "2026-11-28T10:00:00", Tries: 1,
  StatusCode: null, StatusName: null, LeadId: null, LeadCanOpen: 0, CanOpen: 1, CallListId: 5, CallListName: "RATANLAL NAGAR", CallListStatus: "active", ...o,
});
const CALLS = [
  k({ RefId: 1, EventAt: "2026-11-28T17:50:00" }),
  k({ RefId: 2, EventAt: "2026-11-28T17:45:00", Detail1: "busy" }),
  k({ RefId: 3, EventAt: "2026-11-28T16:00:00", Detail1: "no_answer" }),
  k({ RefId: 4, EventAt: "2026-11-28T10:11:00", Detail1: "interested", StatusCode: "open", StatusName: "Open", LeadId: 900, LeadCanOpen: 1 }),
];
const HAND = [k({ Metric: "contact", RefId: 201, ContactId: 201, Detail1: "held", EventAt: null, CallListId: 6, CallListName: "Old list", CallListStatus: "paused" })];
const CBS = [
  k({ Metric: "contact", RefId: 301, ContactId: 301, LeadName: "Later", Detail1: "callback", CallbackAt: "2026-11-29T12:00:00" }),
  k({ Metric: "contact", RefId: 302, ContactId: 302, LeadName: "Overdue one", Detail1: "callback", CallbackAt: "2026-11-28T11:00:00" }),
];
const BOOKED = [k({ RefId: 401, Detail1: "callback", Detail2: "missed", CallbackAt: "2026-11-28T12:00:00" })];
const LEADS = [k({ RefId: 4, Detail1: "interested", StatusCode: "converted", StatusName: "Converted", LeadId: 900, LeadCanOpen: 1, LeadName: "R. Gupta" })];
const LINE = { GroupKey: 17, GroupLabel: "Kasak", LineKind: "group", HandNow: 1, HandNotCalled: 1, OldestHeldAt: "2026-11-28T10:00:00", HandCb: 2, HandCbOver: 1,
  Given: 4, DialContacts: 4, Dials: 4, DialNoAnswer: 2, DialBusy: 1, DialLeads: 1, LeadOpen: 1, LastCallAt: "2026-11-28T17:50:00" };

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const where = () => screen.getByTestId("where").textContent;

function mock({ calls = CALLS, truncated = false, line = LINE } = {}) {
  const bodies = [];
  mockCallingEndpoints();
  server.use(
    http.post("*/api/reports/sales", () => json({ rows: line ? [line] : [], totals: {}, previous: null })),
    http.post("*/api/reports/salesRows", async ({ request }) => {
      const b = await request.json();
      bodies.push(b);
      const rows = b.Metric === "contact" ? (b.Flag === "cb" ? CBS : HAND) : b.Result === "interested" ? LEADS : b.Flag === "cbbooked" ? BOOKED : calls;
      return json({ rows, total: truncated ? 3000 : rows.length, truncated, sums: {} });
    }),
    http.post("*/api/work/fetchWorkSettings", () => json({ settings: { CallStartMin: 540, CallEndMin: 1260 } })),
  );
  return bodies;
}
const render = (route = "/reports/sales/calling/caller/17") => renderWithProviders(
  <><Routes><Route path="/reports/sales/calling/caller/:userId" element={<CallerPage />} /><Route path="*" element={null} /></Routes><Where /></>, { route },
);
const bodyRows = (id) => [...screen.getByTestId(id).querySelectorAll("tbody tr")];

describe("CallerPage (159)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 18, 5));
    useAuthStore.setState({ access: { isAdmin: true, modules: {} } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useAuthStore.setState({ access: null });
  });

  it("header: name, first and last call, the lists they work on; every drill is GroupBy caller + GroupKey, never PersonId", async () => {
    const bodies = mock();
    render();
    expect(await screen.findByRole("heading", { level: 1, name: "Kasak" })).toBeInTheDocument();
    expect(await screen.findByText("First call 10:11 · Last call 17:50")).toBeInTheDocument();
    const lists = await screen.findByTestId("caller-lists");
    expect(lists).toHaveTextContent("RATANLAL NAGAR");
    expect(lists).toHaveTextContent("Old list · Paused");
    await waitFor(() => expect(bodies.length).toBeGreaterThanOrEqual(2));
    for (const b of bodies) {
      expect(b).toMatchObject({ GroupBy: "caller", GroupKey: 17, FromDate: "2026-11-28", ToDate: "2026-11-28" });
      expect(b).not.toHaveProperty("PersonId");
    }
    expect(bodies.map((b) => [b.Metric, b.Flag ?? null])).toEqual(expect.arrayContaining([["dial", null], ["contact", "inhand"]]));
    expect(screen.getByRole("link", { name: "Calling" }).getAttribute("href")).toBe("/reports/sales/calling");
  });

  it("the hour strip counts the Calls rows per hour; a gap over 30 min is marked on the call after it", async () => {
    mock();
    render();
    const strip = await screen.findByTestId("hour-strip");
    await waitFor(() => expect(within(strip).getByTestId("hour-17")).toHaveAttribute("data-count", "2"));
    expect(within(strip).getByTestId("hour-12")).toHaveAttribute("data-count", "0");
    expect(within(strip).getByTestId("hour-10")).toHaveAttribute("data-count", "1");
    const gaps = await screen.findAllByTestId("call-gap");
    expect(gaps.map((g) => g.textContent)).toEqual(["no calls for 1 h 45 min before this", "no calls for 5 h 49 min before this"]);
  });

  it("no hour strip when the rows hit the cap", async () => {
    mock({ truncated: true });
    render();
    await screen.findByText("First call 10:11 · Last call 17:50");
    expect(screen.queryByTestId("hour-strip")).toBeNull();
  });

  it("a number in the strip picks its tab and chip; one without a tab opens its rows", async () => {
    mock();
    render();
    const strip = await screen.findByTestId("number-strip");
    await userEvent.click(within(strip).getByTestId("strip-dialBusy"));
    await waitFor(() => expect(screen.getByTestId("chip-busy")).toHaveAttribute("aria-pressed", "true"));
    expect(bodyRows("caller-calls")).toHaveLength(1);
    await userEvent.click(within(strip).getByTestId("strip-handCbOver"));
    expect(await screen.findByTestId("caller-callbacks")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId("chip-cbover")[0]).toHaveAttribute("aria-pressed", "true"));
    expect(within(strip).getByTestId("strip-given").getAttribute("href")).toBe("/reports/sales/calling/rows?metric=given&shape=events&key=17");
  });

  it("In hand now: contact rows to tick; Call backs: waiting by time (overdue first) then the booked ones; Leads: their status today", async () => {
    const bodies = mock();
    render();
    await screen.findByTestId("caller-calls");
    await userEvent.click(screen.getByTestId("caller-tabs-inhand"));
    expect(await screen.findByTestId("tick-201")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("caller-tabs-callbacks"));
    await waitFor(() => expect(bodyRows("caller-callbacks")).toHaveLength(2));
    expect(bodyRows("caller-callbacks")[0]).toHaveTextContent("Overdue one");
    await waitFor(() => expect(bodyRows("caller-booked")).toHaveLength(1));
    expect(bodyRows("caller-booked")[0]).toHaveTextContent("missed");
    expect(bodies.some((b) => b.Metric === "contact" && b.Flag === "cb")).toBe(true);
    expect(bodies.some((b) => b.Metric === "dial" && b.Flag === "cbbooked")).toBe(true);

    await userEvent.click(screen.getByTestId("caller-tabs-leads"));
    await waitFor(() => expect(bodyRows("caller-leads")).toHaveLength(1));
    expect(within(bodyRows("caller-leads")[0]).getByText("Converted")).toBeInTheDocument();
    expect(screen.getByTestId("chip-won")).toHaveTextContent("Won 1");
    expect(bodies.some((b) => b.Metric === "dial" && b.Result === "interested")).toBe(true);
  });

  // 2026-12-04: the tabs and the table were a card inside a card, and Actions was a 180px lane for one icon.
  it("tabs and table are one surface; the Actions column is sized to its icons", async () => {
    mock();
    render();
    const calls = await screen.findByTestId("caller-calls");
    await waitFor(() => expect(bodyRows("caller-calls")).toHaveLength(4));
    const k = parseFloat(getComputedStyle(document.documentElement).fontSize) / 15 || 1;
    const lane = (t) => screen.getByTestId(t).querySelector("table").style.getPropertyValue("--header-actions-size");
    expect(getComputedStyle(calls).boxShadow).toBe("none"); // the page's Card is the only card
    expect(lane("caller-calls")).toBe(String(Math.round(92 * k))); // history + open lead: 2 x 34 + 24
    await userEvent.click(screen.getByTestId("caller-tabs-inhand"));
    expect(await screen.findByTestId("tick-201")).toBeInTheDocument();
    expect(lane("caller-inhand")).toBe(String(Math.round(110 * k))); // the tick-all header sets the floor
  });

  // 2026-12-04: at 1440 the 80 px embedded floor cut "Call back at" / "Lead status" to "CALL BAC…" / "LEAD STA…",
  // and while loading the Actions header carried sort arrows that cut it to "ACT…".
  it("Call back at and Lead status get room for their headers; Actions is never sortable", async () => {
    mock();
    render();
    await screen.findByTestId("caller-calls");
    await waitFor(() => expect(bodyRows("caller-calls")).toHaveLength(4));
    const table = screen.getByTestId("caller-calls").querySelector("table");
    for (const id of ["callbackAt", "leadStatus"]) expect(Number(table.style.getPropertyValue(`--header-${id}-size`))).toBeGreaterThanOrEqual(120);
    expect(within(screen.getByTestId("caller-calls")).queryByLabelText(/Sort by Actions/)).toBeNull();
  });

  it("several days: one block per day, times with dates; a date change stays on the caller page", async () => {
    mock({ calls: [k({ EventAt: "2026-11-27T11:00:00" }), k({ RefId: 2, EventAt: "2026-11-25T11:00:00" })] });
    render("/reports/sales/calling/caller/17?preset=week");
    const strip = await screen.findByTestId("hour-strip");
    await waitFor(() => expect(within(strip).getByTestId("hour-2026-11-27")).toHaveAttribute("data-count", "1"));
    expect(within(strip).getAllByTestId(/^hour-/)).toHaveLength(6); // Mon 23 .. today, Sat 28
    expect(screen.getByText("First call 25 Nov 11:00 · Last call 27 Nov 11:00")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("filter-branch-input"));
    await user.click(await screen.findByRole("option", { name: "Noida" }));
    expect(where()).toBe("/reports/sales/calling/caller/17?preset=week&BranchId=2");
  });

  it("no calls and no line: the name falls back, the subtitle says so", async () => {
    mock({ calls: [], line: null });
    render();
    expect(await screen.findByText("No calls in these days")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Caller #17" })).toBeInTheDocument();
  });
});
