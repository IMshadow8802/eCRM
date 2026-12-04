import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router-dom";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockReportEndpoints } from "../../../test/reportMocks";
import { server } from "../../../test/mocks/server";
import ComplaintsRegister from "./ComplaintsRegister";

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const where = () => screen.getByTestId("where").textContent;

const ROW = {
  Metric: "open", TicketId: 11, TicketNo: "CMP-0011", Subject: "AC not cooling", CreatedAt: "2026-12-01T10:00:00",
  BranchName: "HEAD OFFICE", CustomerName: "Ravi Kumar", CustomerMobile: "9825012345", ProductName: "Split AC", ModelNo: "X1",
  BrandName: "Voltas", CategoryName: "Service", PriorityName: "High", ChannelName: "Phone", StatusName: "Open", StatusCode: "open",
  AssigneeName: "Neha", DueAt: "2026-12-02T10:00:00", IsOverdue: 1, OverdueMins: 1500, ResolvedAt: null, ResolveMins: null,
  OnTime: null, ReopenCount: 2, EscalatedToName: "Boss", EscalatedAt: "2026-12-03T09:00:00", BrandTicketNo: "VT-9",
};
const RESOLVED = { ...ROW, TicketId: 12, TicketNo: "CMP-0012", StatusName: "Resolved", StatusCode: "resolved", IsOverdue: 0, OverdueMins: null,
  ResolvedAt: "2026-12-02T12:00:00", ResolveMins: 1560, OnTime: 0, ReopenCount: 0, EscalatedToName: null, ResolutionName: "Repaired",
  CustomerMobile: null, AssigneeName: null, BrandName: null, ModelNo: null };
const reply = (over = {}) => ({
  rows: [ROW, RESOLVED],
  pagination: { currentPage: 1, pageSize: 25, totalRecords: 2, totalPages: 1 },
  sums: { OpenNow: 1, OverdueNow: 1, ResolvedN: 1, ResolveMinsSum: 1560, OnTime: 0, Late: 1 },
  person: null,
  ...over,
});

const setup = (route, data = reply()) => {
  const cap = mockReportEndpoints("/api/reports/supportRows", data);
  server.use(http.post("*/api/users/directory", () => HttpResponse.json({ success: true, data: { users: [{ Id: 9, FullName: "Neha" }, { Id: 4, FullName: "Arun" }] } })));
  renderWithProviders(<><ComplaintsRegister /><Where /></>, { route });
  return cap;
};

describe("ComplaintsRegister", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0));
  });
  afterEach(() => vi.useRealTimers());

  it("opens on complaints raised this month: body, columns, strip and actions first", async () => {
    const cap = setup("/reports/support/register");
    await waitFor(() => expect(cap.body).toMatchObject({
      Metric: "raised", FromDate: "2026-12-01", ToDate: "2026-12-31", GroupBy: "register", PageNumber: 1, PageSize: 25,
      BranchId: null, CategoryId: null, PriorityId: null,
    }));
    expect(cap.body).not.toHaveProperty("PersonId");
    expect(screen.getByTestId("date-range-button")).toHaveTextContent("Raised in");

    const first = await screen.findByRole("link", { name: "CMP-0011" });
    expect(first.getAttribute("href")).toBe("/support/tickets/11");
    const row = first.closest("tr");
    for (const text of ["Ravi Kumar", "9825012345", "Voltas · Split AC · X1", "Service", "High", "Phone", "HEAD OFFICE", "Neha", "Open", "1d 1h", "2×", "Boss · 03-12-2026", "VT-9"]) {
      expect(row).toHaveTextContent(text);
    }
    expect(within(row).getByRole("button", { name: "Open complaint" })).toBeInTheDocument();
    const resolved = screen.getByRole("link", { name: "CMP-0012" }).closest("tr");
    expect(resolved).toHaveTextContent("1d 2h · late");
    expect(resolved).toHaveTextContent("Repaired");
    expect(resolved).toHaveTextContent("Unassigned");

    // Regression (2026-12-04): MRT's 180px default cut "Brand complaint no." at 2560.
    expect(Number(first.closest("table").style.getPropertyValue("--header-brandNo-size"))).toBeGreaterThanOrEqual(240);

    const strip = screen.getByTestId("register-strip");
    expect(strip).toHaveTextContent("Complaints · raised in2");
    expect(strip).toHaveTextContent("Overdue now1");
    expect(strip).toHaveTextContent("Avg time to resolve1d 2h");
    expect(strip).toHaveTextContent("Resolved on time0.0%");
    expect(screen.queryByTestId("drill-chip")).toBeNull();
  });

  it("a drilled address posts exactly the cell's rows and names them; × clears the drill only", async () => {
    const cap = setup("/reports/support/register?line=open&g=team&person=9&rollup=1&flag=overdue&lbl=Neha&preset=any&BranchId=2",
      reply({ person: { Id: 9, Name: "Neha Kulkarni" } }));
    await waitFor(() => expect(cap.body).toMatchObject({ Metric: "open", GroupBy: "team", PersonId: 9, Rollup: true, Flag: "overdue", BranchId: 2 }));
    expect(cap.body).not.toHaveProperty("FromDate");
    const chip = await screen.findByTestId("drill-chip");
    await waitFor(() => expect(chip).toHaveTextContent("Team report · Neha Kulkarni's team · overdue"));
    expect(screen.getByRole("link", { name: "Team report" })).toBeInTheDocument();

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(chip.querySelector("svg"));
    await waitFor(() => expect(where()).toBe("/reports/support/register?line=open&preset=any&BranchId=2"));
  });

  it("status and assigned-to filters go in the address; a filter change keeps the drill", async () => {
    const cap = setup("/reports/support/register?g=category&key=5&lbl=AC");
    await screen.findByRole("link", { name: "CMP-0011" });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await user.click(within(screen.getByTestId("filter-status")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Open + on hold" }));
    await waitFor(() => expect(where()).toContain("status=active"));
    await waitFor(() => expect(cap.body).toMatchObject({ StatusCode: "active", GroupBy: "category", GroupKey: 5 }));

    await user.click(within(screen.getByTestId("filter-assignee")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Neha" }));
    await waitFor(() => expect(cap.body).toMatchObject({ PersonId: 9 }));
    expect(cap.body).not.toHaveProperty("Rollup");

    await user.click(within(screen.getByTestId("filter-line")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Resolved in" }));
    await waitFor(() => expect(cap.body).toMatchObject({ Metric: "resolved", GroupKey: 5, PersonId: 9, StatusCode: "active" }));
    expect(screen.getByTestId("date-range-button")).toHaveTextContent("Resolved in");
  });

  it("an empty set shows dashes, not NaN; a bad range is an alert", async () => {
    const cap = setup("/reports/support/register?preset=custom&from=2026-12-05&to=2026-12-01",
      reply({ rows: [], pagination: { totalRecords: 0 }, sums: {} }));
    expect(await screen.findByRole("alert")).toHaveTextContent("To is before From");
    expect(cap.body).toBeUndefined();
  });

  it("an empty set draws a zero strip", async () => {
    setup("/reports/support/register", reply({ rows: [], pagination: { totalRecords: 0 }, sums: {} }));
    const strip = await screen.findByTestId("register-strip");
    await waitFor(() => expect(strip).toHaveTextContent("Avg time to resolve—"));
    expect(strip).toHaveTextContent("Resolved on time—");
  });
});
