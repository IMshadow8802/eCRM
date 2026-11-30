import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router-dom";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockCallingEndpoints, spyRefresh, tipOf } from "../../../test/callingMocks";
import { server } from "../../../test/mocks/server";
import useAuthStore from "../../../stores/useAuthStore";
import { reportKey } from "../../../styles/tokens";
import CallingRows from "./CallingRows";
import { callingCsv } from "./CallingTable";

const json = (data) => HttpResponse.json({ success: true, message: "ok", responseCode: 200, data });
const k = (o) => ({
  Src: "K", Metric: "dial", RefId: 70, ContactId: 101, EventAt: "2026-11-28T17:50:00", LeadName: "R. Gupta", MobileNo: "9810000021", Company: null,
  PersonId: 17, PersonName: "Kasak", Detail1: "no_answer", Detail2: null, Amount: 12, Notes: null, AttemptsBefore: 0, CallbackAt: null,
  HeldBy: 17, HeldByName: "Kasak", HeldAt: "2026-11-28T10:00:00", Tries: 1, LastResult: "no_answer", LastCalledAt: "2026-11-28T17:50:00",
  ContactStatus: "held", StatusCode: null, StatusName: null, LeadId: null, LeadCanOpen: 0, CanOpen: 1,
  CallListId: 5, CallListName: "RATANLAL NAGAR", CallListStatus: "active", ...o,
});
const rowsData = (rows, over = {}) => ({ rows, total: rows.length, sums: {}, truncated: false, hiddenCount: 0, path: [], ...over });

const CALLS = [
  k({ RefId: 1, Detail1: "interested", LeadId: 900, LeadCanOpen: 1, StatusCode: "open", StatusName: "Open", Notes: "wants 5 kW, visit Sun" }),
  k({ RefId: 2, Detail1: "no_answer", AttemptsBefore: 1, EventAt: "2026-11-28T17:47:00" }),
  k({ RefId: 3, Detail1: "not_interested", Notes: "already has solar", EventAt: "2026-11-28T17:44:00" }),
  k({ RefId: 4, Detail1: "wrong_number", LeadName: null, EventAt: "2026-11-28T17:41:00" }),
  k({ RefId: 5, Detail1: "dnc", Amount: null, EventAt: "2026-11-28T17:38:00" }),
  k({ RefId: 6, Detail1: "interested", Detail2: "duplicate", EventAt: "2026-11-28T17:30:00" }),
  k({ RefId: 7, Detail1: "callback", Detail2: "kept", CallbackAt: "2026-11-28T12:00:00", EventAt: "2026-11-27T11:00:00" }),
  k({ RefId: 8, Detail1: "interested", LeadId: 901, LeadCanOpen: 1, StatusCode: "converted", StatusName: "Converted", EventAt: "2026-11-28T09:30:00" }),
];
const contact = (o) => k({ Metric: "contact", Detail1: "held", Detail2: null, EventAt: null, Amount: 1, Notes: null, AttemptsBefore: null, ...o });
const HAND = [
  contact({ RefId: 101, ContactId: 101, Detail1: "callback", ContactStatus: "callback", CallbackAt: "2026-11-28T18:00:00", HeldAt: "2026-11-27T17:23:00" }),
  contact({ RefId: 102, ContactId: 102, Detail1: "callback", ContactStatus: "callback", CallbackAt: "2026-11-29T12:30:00" }),
  contact({ RefId: 103, ContactId: 103, LastCalledAt: "2026-11-27T12:10:00", HeldAt: "2026-11-28T17:43:00" }),
];

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const where = () => screen.getByTestId("where").textContent;
const render = (route) => renderWithProviders(<><CallingRows /><Where /></>, { route });
const headers = () => within(screen.getByTestId("calling-rows-table")).getAllByRole("columnheader")
  .map((h) => h.querySelector(".Mui-TableHeadCell-Content-Wrapper").textContent);
const bodyRows = () => [...screen.getByTestId("calling-rows-table").querySelectorAll("tbody tr")];
const rowWith = (text) => bodyRows().find((r) => r.textContent.includes(text));
const readBlob = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob); });
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`; };

const ADMIN = { isAdmin: true, modules: {} };
const CALLER = { isAdmin: false, modules: { sales_reports: { view: true }, leads: { view: true, add: true } } };

describe("CallingRows (159)", () => {
  let cap;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 18, 5));
    useAuthStore.setState({ access: ADMIN });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useAuthStore.setState({ access: null });
  });

  describe("call rows", () => {
    beforeEach(() => { cap = mockCallingEndpoints({ reportRows: rowsData(CALLS, { total: 175 }) }); });
    const open = () => render("/reports/sales/calling/rows?metric=dial&shape=events&key=17&result=no_answer&CallListId=5");

    it("posts the drill with its result and list; Actions first, then the call columns; the title says what it is", async () => {
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      expect(cap.reportRows).toMatchObject({ GroupBy: "caller", Metric: "dial", GroupKey: 17, Result: "no_answer", CallListId: 5, FromDate: "2026-11-28", ToDate: "2026-11-28" });
      expect(cap.reportRows).not.toHaveProperty("CallerId");
      expect(headers()).toEqual(["Actions", "When", "Contact", "Mobile", "List", "Caller", "Result", "Notes", "Try no.", "Call back at", "Lead status"]);
      expect(screen.getByRole("heading", { level: 1, name: "175 calls · no answer" })).toBeInTheDocument();
      expect(screen.getByText("Kasak", { selector: "p, span, div, h2, h3" })).toBeInTheDocument();
    });

    it("chips count each result and narrow in place", async () => {
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      expect(screen.getByTestId("chip-all")).toHaveTextContent("All 8");
      expect(screen.getByTestId("chip-interested")).toHaveTextContent("Lead 2");
      expect(screen.getByTestId("chip-duplicate")).toHaveTextContent("Already a lead 1");
      expect(screen.queryByTestId("chip-busy")).toBeNull();
      await userEvent.click(screen.getByTestId("chip-interested"));
      expect(bodyRows()).toHaveLength(2);
      expect(screen.getByTestId("chip-interested")).toHaveAttribute("aria-pressed", "true");
      await userEvent.click(screen.getByTestId("chip-interested"));
      expect(bodyRows()).toHaveLength(8);
      await userEvent.click(screen.getByTestId("chip-dnc"));
      expect(bodyRows()).toHaveLength(1);
      await userEvent.click(screen.getByTestId("chip-all"));
      expect(bodyRows()).toHaveLength(8);
    });

    it("colours each row: won beats interested, open lead indigo, wrong number outlined with no edge", async () => {
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      const edge = (t) => rowWith(t).getAttribute("data-edge");
      expect(edge("wants 5 kW")).toBe(reportKey.new.text);
      expect(edge("09:30")).toBe(reportKey.won.text);
      expect(edge("17:47")).toBe(reportKey.stock.dot);
      expect(edge("17:41")).toBe("");
      expect(edge("27 Nov 11:00")).toBe(reportKey.late.text);
      expect(within(rowWith("09:30")).getByText("Lead")).toHaveStyle({ color: rgb(reportKey.won.text) });
      expect(within(rowWith("17:41")).getByText("Wrong number")).toHaveStyle({ color: rgb(reportKey.lost.text) });
      expect(within(rowWith("already has solar")).getByText("Not interested")).toHaveStyle({ color: rgb(reportKey.stock.chipText) });
    });

    it("shows not dialled, try no., kept call back, lead status; Open lead only when the lead is visible", async () => {
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      expect(rowWith("17:38")).toHaveTextContent("not dialled");
      expect(rowWith("17:47")).not.toHaveTextContent("not dialled");
      expect(within(rowWith("17:47")).getByText("2")).toBeInTheDocument();
      expect(within(rowWith("27 Nov 11:00")).getByText("kept")).toHaveStyle({ color: rgb(reportKey.won.text) });
      expect(within(rowWith("wants 5 kW")).getByText("Open")).toBeInTheDocument();
      expect(screen.getByTestId("open-lead-1")).toBeInTheDocument();
      expect(screen.queryByTestId("open-lead-2")).toBeNull();
      expect(tipOf(screen.getByTestId("open-lead-1"))).toBe("Open the lead this contact became");
      await userEvent.click(screen.getByTestId("open-lead-1"));
      expect(where()).toBe("/sales/leads/900");
    });

    it("Call history opens the contact's calls; the list name opens the list", async () => {
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      expect(tipOf(screen.getByTestId("history-2"))).toMatch(/^See every call on this contact/);
      await userEvent.click(screen.getByTestId("history-2"));
      expect(await screen.findByTestId("contact-drawer")).toBeInTheDocument();
      await waitFor(() => expect(cap.contactHistory).toEqual({ ContactId: 101 }));
      expect(within(rowWith("17:47")).getByRole("link", { name: "RATANLAL NAGAR" })).toHaveAttribute("href", "/sales/calling-lists/5");
    });

    it("Export: the call columns as CSV under the report's name", async () => {
      const create = vi.fn(() => "blob:x");
      URL.createObjectURL = create;
      URL.revokeObjectURL = vi.fn();
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      await userEvent.click(screen.getByRole("button", { name: /Export/ }));
      expect(click.mock.instances[0].download).toBe("calling_kasak_2026-11-28.csv");
      const text = await readBlob(create.mock.calls[0][0]);
      expect(text.split("\n")[0]).toBe("When,Contact,Mobile,List,Caller,Result,Notes,Try no.,Call back at,Lead status");
      expect(text).toContain("2026-11-28 17:50,R. Gupta,9810000021,RATANLAL NAGAR,Kasak,Lead,\"wants 5 kW, visit Sun\",1,,Open");
    });

    it("a filter change keeps the drill half of the address", async () => {
      open();
      await waitFor(() => expect(bodyRows().length).toBe(8));
      const user = userEvent.setup();
      await user.click(screen.getByTestId("filter-branch-input"));
      await user.click(await screen.findByRole("option", { name: "Noida" }));
      expect(where()).toContain("result=no_answer");
      expect(where()).toContain("BranchId=2");
      expect(screen.queryByTestId("filter-line-input")).toBeNull();
    });
  });

  describe("contact rows (in hand)", () => {
    const open = () => render("/reports/sales/calling/rows?metric=contact&shape=events&key=17&flag=inhand");

    it("Status / Given at / Tries / Last result columns, chips by state, overdue call back in dark amber", async () => {
      mockCallingEndpoints({ reportRows: rowsData(HAND) });
      open();
      await waitFor(() => expect(bodyRows().length).toBe(3));
      expect(headers()).toEqual(["Actions", "Contact", "Mobile", "List", "With", "Status", "Given at", "Tries", "Last result", "Last called", "Call back at", "Lead status"]);
      expect(screen.getByTestId("chip-cbover")).toHaveTextContent("Call back overdue 1");
      expect(screen.getByTestId("chip-callback")).toHaveTextContent("Call back 1");
      expect(screen.getByTestId("chip-notcalled")).toHaveTextContent("Not called yet 1");
      expect(bodyRows()[0].getAttribute("data-edge")).toBe(reportKey.idle.text);
      expect(screen.getByRole("heading", { level: 1, name: "3 contacts in hand now" })).toBeInTheDocument();
    });

    it("tick rows of one list and Pull back: the recall endpoint, then every calling screen and the report refresh", async () => {
      cap = mockCallingEndpoints({ reportRows: rowsData(HAND) });
      const refresh = spyRefresh();
      open();
      await waitFor(() => expect(bodyRows().length).toBe(3));
      fireEvent.click(screen.getByTestId("tick-101"));
      fireEvent.click(screen.getByTestId("tick-103"));
      expect(screen.getByTestId("bulk-bar")).toHaveTextContent("2 ticked");
      expect(tipOf(screen.getByTestId("bulk-recall"))).toBe("Take the ticked contacts back from their callers into the pool.");
      await userEvent.click(screen.getByTestId("bulk-recall"));
      await userEvent.click(screen.getByTestId("action-confirm"));
      await waitFor(() => expect(cap.recall).toEqual({ CallListId: 5, ContactIds: [101, 103], IncludeCallbacks: true }));
      await waitFor(() => expect(refresh.all()).toBe(true));
      refresh.restore();
    });

    it("tick all, then Give to…: the ticked contacts go to the picked person", async () => {
      cap = mockCallingEndpoints({ reportRows: rowsData(HAND) });
      open();
      await waitFor(() => expect(bodyRows().length).toBe(3));
      fireEvent.click(screen.getByTestId("tick-all"));
      expect(screen.getByTestId("bulk-bar")).toHaveTextContent("3 ticked");
      await userEvent.click(screen.getByTestId("bulk-give"));
      expect(await screen.findByTestId("give-modal")).toHaveTextContent("Give 3 contacts to…");
      const user = userEvent.setup();
      await user.click(screen.getByTestId("give-to-input"));
      await user.click(await screen.findByRole("option", { name: /Priya Verma/ }));
      await user.click(screen.getByTestId("give-submit"));
      await waitFor(() => expect(cap.assign).toEqual({ CallListId: 5, ContactIds: [101, 102, 103], ToUserId: 18 }));
      fireEvent.click(screen.getByTestId("tick-all"));
    });

    it("contacts of two lists cannot be handed over together; a paused list blocks Give", async () => {
      mockCallingEndpoints({ reportRows: rowsData([HAND[0], { ...HAND[2], CallListId: 6, CallListName: "Other" }, { ...HAND[1], CallListStatus: "paused" }]) });
      open();
      await waitFor(() => expect(bodyRows().length).toBe(3));
      fireEvent.click(screen.getByTestId("tick-101"));
      fireEvent.click(screen.getByTestId("tick-103"));
      expect(screen.getByTestId("bulk-give")).toBeDisabled();
      expect(screen.getByTestId("bulk-recall")).toBeDisabled();
      expect(tipOf(screen.getByTestId("bulk-give"))).toBe("Pick contacts of one list");
      expect(tipOf(screen.getByTestId("bulk-recall"))).toBe("Pick contacts of one list");
      fireEvent.click(screen.getByTestId("tick-101"));
      fireEvent.click(screen.getByTestId("tick-103"));
      fireEvent.click(screen.getByTestId("tick-102"));
      expect(screen.getByTestId("bulk-give")).toBeDisabled();
      expect(tipOf(screen.getByTestId("bulk-give"))).toMatch(/paused/);
      expect(screen.getByTestId("bulk-recall")).not.toBeDisabled();
    });

    it("a caller's view: no mobile, no ticking, no export", async () => {
      useAuthStore.setState({ access: CALLER });
      mockCallingEndpoints({ reportRows: rowsData(HAND.map((r) => ({ ...r, MobileNo: null, LeadName: null, CanOpen: 0 }))) });
      open();
      await waitFor(() => expect(bodyRows().length).toBe(3));
      expect(headers()).not.toContain("Mobile");
      expect(screen.queryByTestId("tick-101")).toBeNull();
      expect(screen.queryByTestId("tick-all")).toBeNull();
      expect(screen.queryByTestId("history-101")).toBeNull();
      expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
      expect(within(bodyRows()[0]).queryByRole("link")).toBeNull();
    });
  });

  it("a given drill draws contact rows; a closed contact shows its reason", async () => {
    mockCallingEndpoints({ reportRows: rowsData([contact({ Metric: "given", Detail1: "closed", Detail2: "dnc", EventAt: "2026-11-28T09:00:00", HeldAt: null })]) });
    render("/reports/sales/calling/rows?metric=given&shape=events&key=17");
    await waitFor(() => expect(bodyRows().length).toBe(1));
    expect(within(bodyRows()[0]).getByText("Do not call")).toBeInTheDocument();
    expect(within(bodyRows()[0]).getByText("09:00")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "1 contact given" })).toBeInTheDocument();
  });

  it("over the cap: says only the first rows are shown; won value shows beside the count", async () => {
    mockCallingEndpoints({ reportRows: rowsData([CALLS[7]], { total: 2400, truncated: true, sums: { WonValueTotal: 250000 } }) });
    render("/reports/sales/calling/rows?metric=dial&shape=events&result=interested&state=won");
    await waitFor(() => expect(bodyRows().length).toBe(1));
    expect(screen.getByText("Showing the first 1 of 2,400 — narrow the dates")).toHaveAttribute("role", "status");
    expect(screen.getByText(/won ₹2,50,000/)).toBeInTheDocument();
  });

  it("no rows: an empty state; a failed load says so", async () => {
    mockCallingEndpoints({ reportRows: rowsData([]) });
    render("/reports/sales/calling/rows?metric=dial&shape=events&key=17");
    expect(await screen.findByText("Nothing here in this period")).toBeInTheDocument();
  });

  it("a failed load says so", async () => {
    mockCallingEndpoints();
    server.use(http.post("*/api/reports/salesRows", () => HttpResponse.json({ success: false, message: "x" }, { status: 500 })));
    render("/reports/sales/calling/rows?metric=dial&shape=events&key=17");
    expect(await screen.findByText("Failed to load these rows.")).toBeInTheDocument();
  });

  it("an incomplete link, or a bad date range, says so", async () => {
    mockCallingEndpoints();
    render("/reports/sales/calling/rows?metric=new");
    expect(await screen.findByText("This link is not complete")).toBeInTheDocument();
  });

  it("a custom range ending before it starts is refused in place", async () => {
    mockCallingEndpoints();
    server.use(http.post("*/api/calling/fetchLists", () => json({ lists: [] })));
    render("/reports/sales/calling/rows?metric=dial&preset=custom&from=2026-11-20&to=2026-11-10");
    expect(await screen.findByRole("alert")).toHaveTextContent("To is before From");
  });

  it("callingCsv draws the contact columns too", () => {
    expect(callingCsv("contact", [HAND[2]]).split("\n")[0]).toContain("With,Status,Given at,Tries,Last result,Last called");
    expect(callingCsv("lead", [CALLS[0]]).split("\n")[0]).toContain("Lead,Made on,Status now");
  });
});
