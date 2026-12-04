import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockShop, storeRow } from "../../../test/shopMocks";
import FootfallReport from "./FootfallReport";

const REPORT = {
  stores: [
    storeRow(),
    storeRow({ BranchId: 21, BranchName: "Pitampura", DoorCount: null, DoorDays: 0, CapturedWalkIns: 0, CapturedPct: null, Footfall: 10, WalkIns: 10, Bills: 0, Revenue: 0, AvgBill: null, ConversionPct: 0, Considering: 0, Followup: 0, Browsing: 10, LeadsMade: 0, PrevFootfall: 0, PrevWalkIns: 0, PrevBills: 0, PrevRevenue: 0 }),
    storeRow({ BranchId: 35, BranchName: "Karnal", ParentId: 3, ParentName: "Haryana", Footfall: 5, DoorCount: null, CapturedPct: null, WalkIns: 5, CapturedWalkIns: 0, Bills: 1, Revenue: 30000 }),
  ],
  trend: Array.from({ length: 14 }, (_, i) => ({ Day: dayjs("2026-11-18").add(i, "day").format("YYYY-MM-DD"), Footfall: i, WalkIns: i, Bills: 1, Revenue: 1000 })),
  hours: [{ BranchId: 25, Hour: 11, WalkIns: 9, Bills: 2, Revenue: 80000 }, { BranchId: 25, Hour: 13, WalkIns: 2, Bills: 0, Revenue: 0 }, { BranchId: 21, Hour: 12, WalkIns: 5, Bills: 0, Revenue: 0 }],
  people: [{ PersonId: 17, PersonName: "Rohit Sharma", HomeBranchId: 25, HomeBranchName: "Rohini", WalkIns: 30, Bills: 6, Revenue: 250000, AvgBill: 41666.67, ConversionPct: 20, Considering: 10, Followup: 4, Browsing: 10, LeadsMade: 14, Incentive: 3000 }],
  totals: { Footfall: 55, DoorDays: 1, DoorCount: 40, WalkIns: 45, CapturedWalkIns: 30, CapturedPct: 75, Bills: 7, Revenue: 280000, AvgBill: 40000, ConversionPct: 12.7, Considering: 10, Followup: 4, Browsing: 20, LeadsMade: 14, Incentive: 3000, PrevFootfall: 50, PrevWalkIns: 40, PrevBills: 8, PrevRevenue: 290000, FromDate: "2026-12-01", ToDate: "2026-12-01", PrevFromDate: "2026-11-24", PrevToDate: "2026-11-24" },
};

describe("Footfall report", () => {
  it("draws a line per showroom under its region, region totals and the grand total; numbers open their drills", async () => {
    const cap = mockShop({ footfall: REPORT });
    renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall" });
    const rohini = await screen.findByTestId("store-25");
    expect(cap.footfall).toMatchObject({ BranchId: null, ParentId: null });
    expect(within(rohini).getByText("75.0%")).toBeInTheDocument();
    expect(within(rohini).getByText("30").closest("a")).toHaveAttribute("href", "/reports/sales/footfall/rows?BranchId=25");
    expect(within(rohini).getByText("6").closest("a")).toHaveAttribute("href", "/reports/sales/footfall/rows?BranchId=25&Kind=bill");
    expect(within(rohini).getByText("₹2,50,000").closest("a")).toHaveAttribute("href", "/reports/sales/footfall/rows?BranchId=25&Kind=bill");
    expect(within(rohini).getAllByText("10", { selector: "a" }).map((a) => a.getAttribute("href"))).toEqual([
      "/reports/sales/footfall/rows?BranchId=25&Outcome=considering", "/reports/sales/footfall/rows?BranchId=25&Outcome=browsing"]);
    expect(within(rohini).getByText(/▲ \+25%/)).toBeInTheDocument();
    expect(within(rohini).getByText(/▼ -14%/)).toBeInTheDocument();
    // captured shows a dash without a door count
    const pitam = screen.getByTestId("store-21");
    expect(within(pitam).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(within(pitam).getAllByText("0", { selector: "span" }).length).toBeGreaterThan(0); // a zero is grey, not a link
    const region = screen.getByTestId("region-2");
    expect(region).toHaveTextContent("Delhi region total");
    expect(within(region).getByText("40", { selector: "a" })).toHaveAttribute("href", "/reports/sales/footfall/rows?ParentId=2");
    expect(within(region).getByText("75.0%")).toBeInTheDocument(); // 30 captured ÷ 40 doors, not an average of 75 and —
    expect(screen.getByTestId("footfall-total")).toHaveTextContent("All showrooms");
    expect(screen.getByText(/against 24 Nov/)).toBeInTheDocument();
  });

  it("the hour grid links each busy cell; salespeople link to their walk-ins", async () => {
    mockShop({ footfall: REPORT });
    renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall?preset=yesterday" });
    const cell = await screen.findByTestId("hour-25-11");
    expect(cell).toHaveAttribute("href", "/reports/sales/footfall/rows?preset=yesterday&BranchId=25&Hour=11");
    expect(cell.closest("td").dataset.step).toBe("3");
    expect(screen.getByTestId("hour-21-12").closest("td").dataset.step).toBe("2");
    expect(within(screen.getByTestId("footfall-hours")).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Showroom", "11:00", "12:00", "13:00"]);
    const person = screen.getByTestId("person-17");
    expect(within(person).getByText("30").closest("a")).toHaveAttribute("href", "/reports/sales/footfall/rows?preset=yesterday&PersonId=17");
    expect(within(person).getByText("₹3,000")).toBeInTheDocument();
  });

  it("filters by region, which clears the showroom", async () => {
    const cap = mockShop({ footfall: REPORT, branches: [
      { Id: "2", BranchName: "Delhi region", ParentId: "1", Kind: "office" },
      { Id: "3", BranchName: "Haryana", ParentId: "1", Kind: "office" },
      { Id: "25", BranchName: "Rohini", ParentId: "2", Kind: "store" },
      { Id: "35", BranchName: "Karnal", ParentId: "3", Kind: "store" },
    ] });
    const user = userEvent.setup();
    renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall?BranchId=25" });
    await screen.findByTestId("store-25");
    await user.click(screen.getByTestId("filter-region-input"));
    await user.click(await screen.findByRole("option", { name: "Haryana" }));
    await waitFor(() => expect(cap.footfall).toMatchObject({ ParentId: 3, BranchId: null }));
    await user.click(screen.getByTestId("filter-store-input"));
    expect(await screen.findAllByRole("option")).toHaveLength(1);
  });

  it("says when there is nothing, and shows a refusal", async () => {
    mockShop({ footfall: { stores: [], trend: [], hours: [], people: [], totals: {} } });
    const { unmount } = renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall" });
    expect(await screen.findByText("No showrooms in your reach")).toBeInTheDocument();
    unmount();
    mockShop({ fail: { footfall: { message: "Pick a range of up to a year, From on or before To", status: 400 } } });
    renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall" });
    expect(await screen.findByText(/Pick a range of up to a year/)).toBeInTheDocument();
  });

  it("a single store with no trend or hours draws the empty notes", async () => {
    mockShop({ footfall: { ...REPORT, stores: [storeRow()], trend: [{ Day: "2026-12-01", Footfall: 0, WalkIns: 0, Bills: 0 }], hours: [], people: [] } });
    renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall" });
    expect(await screen.findByText("No walk-ins in these 14 days.")).toBeInTheDocument();
    expect(screen.getByText("No walk-ins in this range.")).toBeInTheDocument();
    expect(screen.getByText("Nobody logged a walk-in in this range.")).toBeInTheDocument();
    expect(screen.queryByTestId("region-2")).toBeNull();
  });

  it("a backwards custom range is refused on the page", async () => {
    mockShop();
    renderWithProviders(<FootfallReport />, { route: "/reports/sales/footfall?preset=custom&from=2026-11-10&to=2026-11-01" });
    expect(await screen.findByText("To is before From")).toBeInTheDocument();
  });
});
