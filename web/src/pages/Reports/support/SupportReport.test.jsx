import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockReportEndpoints } from "../../../test/reportMocks";
import SupportReport from "./SupportReport";
import { SUPPORT_REPORTS } from "./reports";

const line = (o) => ({ GroupKey: 1, GroupLabel: "A", LineKind: "person", TeamSize: 1, IsActive: 1, NoManager: 0, Ord: 1, ...o });
const data = (over = {}) => ({ rows: [], totals: {}, path: [], nodeOk: true, range: {}, asOf: "2026-12-04 10:00:00", ...over });

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const renderReport = (report, route = SUPPORT_REPORTS[report].path) =>
  renderWithProviders(<><SupportReport report={report} /><Where /></>, { route });

const TEAM = data({
  rows: [
    line({ GroupKey: 9, GroupLabel: "Neha Kulkarni", LineKind: "team", TeamSize: 4, Raised: 3, Resolved: 2, ResolveMinsSum: 600, OnTime: 1, Late: 1, OverdueNow: 1 }),
    line({ GroupKey: 3, GroupLabel: "Rajesh Mehta", LineKind: "own", Raised: 0 }),
    line({ GroupKey: 5, GroupLabel: "Old Hand", IsActive: 0 }),
    line({ GroupKey: 22, GroupLabel: "Aman", NoManager: 1 }),
    line({ GroupKey: null, GroupLabel: "Unassigned complaints", LineKind: "unassigned", Raised: 2 }),
  ],
  totals: { Raised: 5, Resolved: 2, ResolveMinsSum: 600, OnTime: 1, Late: 1, OverdueNow: 1 },
});

describe("SupportReport", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0));
  });
  afterEach(() => vi.useRealTimers());

  it("Team report: this month, its filters, and every line kind", async () => {
    const cap = mockReportEndpoints("/api/reports/support", TEAM);
    renderReport("team");
    await waitFor(() => expect(cap.body).toEqual({ GroupBy: "team", FromDate: "2026-12-01", ToDate: "2026-12-31", NodeId: null, BranchId: null, CategoryId: null, PriorityId: null }));
    expect(screen.getByTestId("date-range-button")).toHaveTextContent("Happened in");
    expect(screen.getByTestId("filter-category")).toBeInTheDocument();
    expect(screen.getByTestId("filter-priority")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-source")).toBeNull();
    expect(screen.getByTestId("report-legend")).toHaveTextContent("Resolved · on time");
    // no previous period on a support report: no ▲ better ▼ worse in the key
    expect(screen.getByTestId("report-legend")).not.toHaveTextContent("worse than before");
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();

    const neha = await screen.findByRole("link", { name: /Neha Kulkarni/ });
    expect(neha.getAttribute("href")).toMatch(/\/reports\/support\/team\?at=9$/);
    expect(neha.closest("tr")).toHaveTextContent("· team of 4");
    expect(screen.getByText(/own complaints/)).toBeInTheDocument();
    expect(screen.getByText("inactive")).toBeInTheDocument();
    expect(screen.getByText("No manager set")).toBeInTheDocument();
    expect(screen.getByText(/Not under anyone/)).toBeInTheDocument();
    expect(screen.getByText(/Starts at you/)).toBeInTheDocument();

    // a number opens the register on exactly its rows; a duration and a percent are drawn
    const row = neha.closest("tr");
    const raised = within(row).getByRole("link", { name: "3" });
    expect(raised.getAttribute("href")).toContain("/reports/support/register?line=raised&g=team&person=9&rollup=1");
    expect(row).toHaveTextContent("5h");
    expect(row).toHaveTextContent("50.0%");
    const unassigned = screen.getByText("Unassigned complaints").closest("tr");
    expect(within(unassigned).getByRole("link", { name: "2" }).getAttribute("href")).toContain("unassigned=1");
  });

  it("walking into a team shows the path and the person's name", async () => {
    mockReportEndpoints("/api/reports/support", data({ rows: [line({ Raised: 1 })], totals: { Raised: 1 }, path: [{ Id: 2, Name: "Boss" }, { Id: 9, Name: "Neha Kulkarni" }] }));
    renderReport("team", "/reports/support/team?at=9");
    expect(await screen.findByRole("heading", { level: 1, name: "Neha Kulkarni" })).toBeInTheDocument();
    expect(screen.getByText("their team, added up per person")).toBeInTheDocument();
  });

  it("a team out of view, an empty period and a failure each say so", async () => {
    mockReportEndpoints("/api/reports/support", data({ nodeOk: false }));
    const { unmount } = renderReport("team", "/reports/support/team?at=99");
    expect(await screen.findByText("You cannot see this person's team")).toBeInTheDocument();
    unmount();

    mockReportEndpoints("/api/reports/support", data());
    const second = renderReport("category");
    expect(await screen.findByText("Nothing in this period")).toBeInTheDocument();
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole("button", { name: "Try Any time" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toContain("preset=any"));
    second.unmount();
  });

  it("By category switches to products from Lines", async () => {
    const cap = mockReportEndpoints("/api/reports/support", data({ rows: [line({ LineKind: "group", GroupKey: 4, GroupLabel: "AC · X1", Raised: 1 })], totals: { Raised: 1 } }));
    renderReport("category", "/reports/support/category?line=product");
    await waitFor(() => expect(cap.body?.GroupBy).toBe("product"));
    expect(await screen.findByText("1 product")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Product · model/ })).toBeInTheDocument();
  });

  it("Ageing opens on Any time with the age columns and its own count line", async () => {
    const cap = mockReportEndpoints("/api/reports/support", data({
      rows: [line({ LineKind: "group", GroupKey: 2, GroupLabel: "High", OpenNow: 3, Age15p: 2, Age0_1: 1 })], totals: { OpenNow: 3, Age15p: 2, Age0_1: 1 },
    }));
    renderReport("ageing");
    await waitFor(() => expect(cap.body).toEqual({ GroupBy: "priority", NodeId: null, BranchId: null, CategoryId: null }));
    expect(await screen.findByText(/3 open complaints · as of 04-12-2026 10:00/)).toBeInTheDocument();
    const high = screen.getByText("High").closest("tr");
    expect(within(high).getByRole("link", { name: "2" }).getAttribute("href")).toContain("line=open&g=priority&key=2&age=15p");
  });

  it("an unreadable custom range is an alert, not a request", async () => {
    const cap = mockReportEndpoints("/api/reports/support", data());
    renderReport("team", "/reports/support/team?preset=custom&from=2026-12-05&to=2026-12-01");
    expect(await screen.findByRole("alert")).toHaveTextContent("To is before From");
    expect(cap.body).toBeUndefined();
  });
});
