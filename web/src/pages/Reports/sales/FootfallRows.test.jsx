import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockShop, walkInRow } from "../../../test/shopMocks";
import FootfallRows, { drillTitle } from "./FootfallRows";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => ({ ...(await vi.importActual("react-router-dom")), useNavigate: () => mockNavigate }));

describe("Footfall rows", () => {
  it("lists the walk-ins behind a number with the count in the title; a lead opens", async () => {
    const cap = mockShop({ footfallRows: { rows: [walkInRow({ Outcome: "purchased", BillAmount: 41990, BillNo: "R-9", SoldProductCode: "UA55" })], total: 1, amountTotal: 41990, truncated: true } });
    renderWithProviders(<FootfallRows />, { route: "/reports/sales/footfall/rows?preset=yesterday&BranchId=25&Kind=bill&PersonId=17" });
    expect(await screen.findByText("1 bill · ₹41,990")).toBeInTheDocument();
    expect(cap.footfallRows).toMatchObject({ BranchId: 25, Kind: "bill", PersonId: 17 });
    const row = screen.getByText("Harjeet Kaur").closest("tr");
    expect(within(row).getByText("₹41,990.00 · R-9 · UA55")).toBeInTheDocument();
    expect(within(row).getByText("Purchased")).toBeInTheDocument();
    expect(screen.getByText("Rohit Sharma", { selector: "p, span, div" })).toBeTruthy();
    expect(screen.getByTestId("rows-truncated")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(row).getByTestId("rows-lead-501"));
    expect(mockNavigate).toHaveBeenCalledWith("/sales/leads/88");
  });

  it("a filter change keeps the drill keys", async () => {
    const cap = mockShop({ footfallRows: { rows: [], total: 0, amountTotal: 0, truncated: false } });
    const user = userEvent.setup();
    renderWithProviders(<FootfallRows />, { route: "/reports/sales/footfall/rows?Hour=11&Outcome=browsing" });
    expect(await screen.findByText("0 just browsing · 11:00–12:00")).toBeInTheDocument();
    await user.click(screen.getByTestId("filter-store-input"));
    await user.click(await screen.findByRole("option", { name: "Pitampura" }));
    await waitFor(() => expect(cap.footfallRows).toMatchObject({ BranchId: 21, Hour: 11, Outcome: "browsing" }));
  });

  it("shows a refusal", async () => {
    mockShop({ fail: { footfallRows: { message: "Pick a range of up to a year, From on or before To", status: 400 } } });
    renderWithProviders(<FootfallRows />, { route: "/reports/sales/footfall/rows" });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Pick a range/);
  });

  it("titles every kind of number", () => {
    expect(drillTitle({ Kind: "walkin" }, 30)).toBe("30 walk-ins");
    expect(drillTitle({ Kind: "walkin" }, 1)).toBe("1 walk-in");
    expect(drillTitle({ Kind: "bill" }, 2, 80000)).toBe("2 bills · ₹80,000");
    expect(drillTitle({ Kind: "walkin", Outcome: "followup", Hour: 9 }, 3)).toBe("3 follow-up booked · 9:00–10:00");
  });
});
