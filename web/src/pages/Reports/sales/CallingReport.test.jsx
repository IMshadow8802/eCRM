import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router-dom";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockReportEndpoints } from "../../../test/reportMocks";
import { server } from "../../../test/mocks/server";
import useAuthStore from "../../../stores/useAuthStore";
import { reportKey } from "../../../styles/tokens";
import CallingReport, { callerUrl } from "./CallingReport";
import { COLUMNS } from "./columns";
import { REPORTS } from "./reports";

const json = (data) => HttpResponse.json({ success: true, message: "ok", responseCode: 200, data });
const caller = (o) => ({ GroupKey: 1, GroupLabel: "A", LineKind: "group", IsActive: 1, ...o });
const data = (over = {}) => ({ rows: [], totals: {}, previous: null, path: [], nodeOk: true, range: { from: "2026-11-28", to: "2026-11-28" }, ...over });

const KASAK = caller({
  GroupKey: 17, GroupLabel: "Kasak", HandNow: 9, HandNotCalled: 8, OldestHeldAt: "2026-11-28T18:01:00", HandCb: 1, HandCbOver: 0,
  Given: 169, DialContacts: 161, Dials: 175, DialNoAnswer: 107, DialBusy: 14, DialCallback: 0, DialNotInt: 50, DialWrong: 2, DialDnc: 1,
  DialLeads: 1, DialDup: 0, CbMissed: 0, DialNoDial: 19, LastCallAt: "2026-11-28T17:50:00", LeadOpen: 1, LeadWon: 0, LeadWonValue: 0, LeadLost: 0,
  DialReached: 54, CbBooked: 0, CbKept: 0, DialSecSum: 300, DialSecN: 10,
});
const TANU = caller({
  GroupKey: 18, GroupLabel: "Tanu", HandNow: 8, HandNotCalled: 6, OldestHeldAt: "2026-11-28T15:00:00", HandCb: 2, HandCbOver: 1,
  Dials: 164, DialBusy: 24, DialLeads: 0, DialDup: 2, LastCallAt: "2026-11-28T17:22:00",
});
const ROSHAN = caller({ GroupKey: 19, GroupLabel: "Roshan" }); // on a list, no calls at all
const TOTALS = { HandNow: 17, Dials: 339, DialLeads: 1, DialDup: 2, LastCallAt: "2026-11-28T17:50:00", OldestHeldAt: "2026-11-28T15:00:00" };

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const where = () => screen.getByTestId("where").textContent;
const readBlob = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob); });

const render = (route = "/reports/sales/calling") => renderWithProviders(<><CallingReport /><Where /></>, { route });
const rowOf = async (name) => (await screen.findByRole("link", { name })).closest("tr");
const hrefIn = (row, text) => within(row).getByRole("link", { name: text }).getAttribute("href");

function mockAll(report, { settings = { CallStartMin: 540, CallEndMin: 1260 } } = {}) {
  const cap = mockReportEndpoints("/api/reports/sales", report);
  server.use(
    http.post("*/api/calling/fetchLists", () => json({ lists: [{ Id: 5, Name: "RATANLAL NAGAR" }], pagination: {} })),
    http.post("*/api/work/fetchWorkSettings", () => json({ settings })),
  );
  return cap;
}

describe("CallingReport (159)", () => {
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

  it("opens on Today by caller: the body has no caller filter; bands and the period note, no colour key", async () => {
    const cap = mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render();
    await waitFor(() => expect(cap.body).toEqual({ GroupBy: "caller", FromDate: "2026-11-28", ToDate: "2026-11-28", NodeId: null, CallListId: null, BranchId: null }));
    expect(screen.getByTestId("date-range-button")).toHaveTextContent("Today");
    const bands = await screen.findByTestId("summary-bands");
    expect(bands).toHaveTextContent("In hand now");
    expect(bands).toHaveTextContent("Calls in period");
    expect(bands).toHaveTextContent("Those leads today");
    expect(screen.getByTestId("period-note")).toHaveTextContent("In hand now is as of this minute");
    expect(screen.queryByTestId("report-legend")).toBeNull();
    expect(screen.getByText("2 callers")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Calling" })).toBeInTheDocument();
  });

  it("every non-zero number opens its drill with the same Metric / Result / Flag / State the column reads", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render();
    const row = await rowOf("Kasak");
    expect(hrefIn(row, "107")).toBe("/reports/sales/calling/rows?metric=dial&shape=events&key=17&result=no_answer");
    expect(hrefIn(row, "9")).toBe("/reports/sales/calling/rows?metric=contact&shape=events&key=17&flag=inhand");
    expect(hrefIn(row, "169")).toBe("/reports/sales/calling/rows?metric=given&shape=events&key=17");
    expect(hrefIn(row, "19")).toBe("/reports/sales/calling/rows?metric=dial&shape=events&key=17&flag=nodial");
    expect(hrefIn(row, "4 min")).toBe("/reports/sales/calling/rows?metric=contact&shape=events&key=17&flag=notcalled");
    expect(hrefIn(row, "17:50")).toBe("/reports/sales/calling/rows?metric=dial&shape=events&key=17");
    // Leads made 1, Open 1: same drill but for the state.
    const ones = within(row).getAllByRole("link", { name: "1" }).map((a) => a.getAttribute("href"));
    expect(ones).toContain("/reports/sales/calling/rows?metric=dial&shape=events&key=17&result=interested");
    expect(ones).toContain("/reports/sales/calling/rows?metric=dial&shape=events&key=17&state=open&result=interested");
    // Already a lead is its own drill, on Tanu's line.
    const tanu = await rowOf("Tanu");
    expect(within(tanu).getAllByRole("link", { name: "2" }).map((a) => a.getAttribute("href")))
      .toContain("/reports/sales/calling/rows?metric=dial&shape=events&key=18&result=duplicate");
    // The guard: every count column of both lines drills; the one ratio does not.
    for (const l of REPORTS.calling.lines) for (const k of l.columns) if (k !== "per100") expect(COLUMNS[k].drill, k).toBeTruthy();
  });

  it("a caller with no calls still has a line of grey zeros, and No calls in amber", async () => {
    mockAll(data({ rows: [KASAK, ROSHAN], totals: TOTALS }));
    render();
    const row = await rowOf("Roshan");
    expect(within(row).queryAllByRole("link").map((a) => a.textContent)).toEqual(["Roshan"]);
    const noCalls = within(row).getByText("No calls");
    expect(noCalls.closest("[data-idle]")).toHaveAttribute("data-idle", "1");
    expect(noCalls).toHaveStyle({ color: reportKey.late.text });
    expect(within(row).getAllByText("0").length).toBeGreaterThan(10);
    expect(within(row).getAllByText("—").length).toBe(2); // oldest waiting, leads per 100 calls
  });

  it("Last call goes amber after 30 min quiet in calling hours; Oldest waiting after 2 hours; the ratio is grey", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render();
    const kasak = await rowOf("Kasak");
    const tanu = await rowOf("Tanu");
    expect(within(kasak).getByText("17:50").closest("[data-idle]")).toHaveAttribute("data-idle", "0");
    expect(within(tanu).getByText("17:22").closest("[data-idle]")).toHaveAttribute("data-idle", "1");
    expect(within(kasak).getByText("4 min").closest("[data-old]")).toHaveAttribute("data-old", "0");
    expect(within(tanu).getByText("3 h").closest("[data-old]")).toHaveAttribute("data-old", "1");
    expect(within(kasak).getByText("0.6")).toHaveStyle({ color: reportKey.zero });
    expect(within(kasak).queryByRole("link", { name: "0.6" })).toBeNull();
  });

  it("outside calling hours a quiet caller is not amber", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }), { settings: { CallStartMin: 540, CallEndMin: 1080 } });
    render();
    const tanu = await rowOf("Tanu");
    await waitFor(() => expect(within(tanu).getByText("17:22").closest("[data-idle]")).toHaveAttribute("data-idle", "0"));
  });

  it("a longer period shows the date on Last call and never goes amber for a recent one", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render("/reports/sales/calling?preset=week");
    const tanu = await rowOf("Tanu");
    expect(within(tanu).getByText("28 Nov 17:22").closest("[data-idle]")).toHaveAttribute("data-idle", "0");
  });

  it("sorts by Calls high to low; a heading click sorts by it, a second click flips it", async () => {
    mockAll(data({ rows: [TANU, ROSHAN, KASAK], totals: TOTALS }));
    render();
    await rowOf("Kasak");
    const names = () => [...screen.getByTestId("sales-calling-table").querySelectorAll("tbody tr td:first-child")].map((td) => td.textContent);
    expect(names()).toEqual(["Kasak", "Tanu", "Roshan"]);
    const busy = screen.getAllByText("Busy")[0].closest("th");
    await userEvent.click(busy);
    expect(names()).toEqual(["Tanu", "Kasak", "Roshan"]);
    expect(busy).toHaveAttribute("aria-sort", "descending");
    await userEvent.click(busy);
    expect(names()).toEqual(["Roshan", "Kasak", "Tanu"]);
    expect(busy).toHaveAttribute("aria-sort", "ascending");
    await userEvent.click(screen.getAllByText("Last call")[0].closest("th"));
    expect(names()).toEqual(["Kasak", "Tanu", "Roshan"]);
  });

  it("a total line under two or more lines; the caller filter narrows to one line and drops it; the name opens the caller page", async () => {
    const cap = mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render("/reports/sales/calling?CallerId=18");
    const tanu = await rowOf("Tanu");
    expect(screen.queryByRole("link", { name: "Kasak" })).toBeNull();
    expect(screen.queryByText("Total")).toBeNull();
    expect(cap.body).not.toHaveProperty("CallerId");
    expect(within(tanu).getByRole("link", { name: "Tanu" }).getAttribute("href")).toBe("/reports/sales/calling/caller/18");
    expect(callerUrl({ preset: "week", line: "caller", CallListId: 5, CallerId: 18 }, 18)).toBe("/reports/sales/calling/caller/18?preset=week&CallListId=5");
  });

  it("two lines: the Total line sums, Last call is the latest", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render();
    await rowOf("Kasak");
    const total = screen.getByText("Total").closest("tr");
    expect(hrefIn(total, "339")).toBe("/reports/sales/calling/rows?metric=dial&shape=events");
    expect(within(total).getByText("17:50")).toBeInTheDocument();
  });

  it("the caller picker lists the lines; picking one writes it to the address", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    render();
    await rowOf("Kasak");
    const user = userEvent.setup();
    await user.click(screen.getByTestId("filter-caller-input"));
    await user.click(await screen.findByRole("option", { name: "Tanu" }));
    expect(where()).toContain("CallerId=18");
    await user.click(screen.getByTestId("filter-list-input"));
    await user.click(await screen.findByRole("option", { name: "RATANLAL NAGAR" }));
    expect(where()).toContain("CallListId=5");
  });

  it("Calling list lines: list name opens the list, a paused list says so, closed columns drill by reason", async () => {
    const LIST = { GroupKey: 5, GroupLabel: "RATANLAL NAGAR", LineKind: "group", ListStatus: "paused", ListContacts: 26650, ListPool: 20000, HandNow: 22, HandCb: 8,
      Dials: 762, ListLeads: 8, ListLeadOpen: 8, ListClosedWrong: 56, ListClosedRemoved: 3, ListCost: 42000 };
    const cap = mockAll((b) => data({ rows: b.GroupBy === "calllist" ? [LIST] : [KASAK] }));
    render("/reports/sales/calling?line=calllist");
    await waitFor(() => expect(cap.body.GroupBy).toBe("calllist"));
    const row = await rowOf("RATANLAL NAGAR");
    expect(within(row).getByRole("link", { name: "RATANLAL NAGAR" }).getAttribute("href")).toBe("/sales/calling-lists/5");
    expect(within(row).getByText("Paused")).toBeInTheDocument();
    expect(hrefIn(row, "56")).toBe("/reports/sales/calling/rows?metric=contact&shape=events&key=5&close=wrong_number&line=calllist");
    expect(hrefIn(row, "20,000")).toBe("/reports/sales/calling/rows?metric=contact&shape=events&key=5&flag=pool&line=calllist");
    expect(screen.queryByText("Cost ₹")).toBeNull();
    expect(screen.queryByTestId("filter-caller-input")).toBeNull();
    expect(screen.getByText("1 calling list")).toBeInTheDocument();
  });

  it("Export: every column plus the export-only ones; cost only when a line carries it", async () => {
    mockAll(data({ rows: [KASAK, TANU], totals: TOTALS }));
    const create = vi.fn(() => "blob:x");
    URL.createObjectURL = create;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render();
    await rowOf("Kasak");
    await userEvent.click(screen.getByRole("button", { name: /Export/ }));
    expect(click.mock.instances[0].download).toBe("calling_2026-11-28.csv");
    const text = await readBlob(create.mock.calls[0][0]);
    const [head, first] = text.split("\n");
    expect(head).toContain("Already a lead");
    expect(head).toContain("Reached");
    expect(head).toContain("Avg seconds dial → result");
    expect(head).not.toContain("Cost");
    expect(first).toContain("Kasak");
    expect(first).toContain("2026-11-28 17:50");
  });

  it("someone without calling view has no Export, and the list picker never asks for lists (no 403)", async () => {
    useAuthStore.setState({ access: { isAdmin: false, modules: { sales_reports: { view: true } } } });
    mockAll(data({ rows: [KASAK] }));
    let listCalls = 0;
    server.use(http.post("*/api/calling/fetchLists", () => { listCalls += 1; return HttpResponse.json({ success: false }, { status: 403 }); }));
    render();
    await rowOf("Kasak");
    expect(listCalls).toBe(0);
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
    expect(screen.queryByText("Total")).toBeNull();
  });

  it("no lines: an empty state; a failed load says so", async () => {
    mockAll(data({ rows: [] }));
    render();
    expect(await screen.findByText("No callers on your lists")).toBeInTheDocument();
  });

  it("a failed load says so", async () => {
    mockAll(data());
    server.use(http.post("*/api/reports/sales", () => HttpResponse.json({ success: false, message: "x" }, { status: 500 })));
    render();
    expect(await screen.findByText("Failed to load this report.")).toBeInTheDocument();
  });

  it("a custom range ending before it starts is refused in place", async () => {
    mockAll(data());
    render("/reports/sales/calling?preset=custom&from=2026-11-20&to=2026-11-10");
    expect(await screen.findByRole("alert")).toHaveTextContent("To is before From");
  });
});
