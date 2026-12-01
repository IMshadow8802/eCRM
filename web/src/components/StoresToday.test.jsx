import { describe, it, expect, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";

import renderWithProviders from "../test/renderWithProviders";
import { mockShop } from "../test/shopMocks";
import useAuthStore from "../stores/useAuthStore";
import StoresToday, { versus } from "./StoresToday";

const TOTALS = {
  Day: "2026-12-01", PrevDay: "2026-11-24", Footfall: 40, WalkIns: 30, CapturedPct: 75, Bills: 6, Revenue: 250000, ConversionPct: 15,
  PrevFootfall: 32, PrevWalkIns: 30, PrevCapturedPct: 70.5, PrevBills: 7, PrevRevenue: 0, PrevConversionPct: null, Stores: 1,
};

describe("StoresToday", () => {
  beforeEach(() => useAuthStore.setState({ menuRights: [] }));

  it("shows today's six figures against the same day last week; walk-ins open the list", async () => {
    mockShop({ today: { totals: TOTALS, stores: [] } });
    renderWithProviders(<StoresToday />);
    const walk = await screen.findByTestId("today-WalkIns");
    expect(walk).toHaveTextContent("30");
    expect(walk).toHaveTextContent("same as last week");
    expect(within(walk).getByRole("link")).toHaveAttribute("href", "/sales/walk-ins");
    expect(screen.getByTestId("today-Footfall")).toHaveTextContent("▲ 25% vs last week");
    expect(screen.getByTestId("today-Bills")).toHaveTextContent("▼ 14% vs last week");
    expect(screen.getByTestId("today-CapturedPct")).toHaveTextContent("75.0%▲ 4.5 pts vs last week");
    expect(screen.getByTestId("today-Revenue")).toHaveTextContent("none last week");
    expect(screen.getByTestId("today-Revenue")).not.toHaveTextContent("▲");   // regression: was "▲ none last week"
    expect(screen.getByTestId("today-ConversionPct")).toHaveTextContent("15.0%");
    expect(screen.getByText(/1 showroom · against/)).toBeInTheDocument();
    expect(screen.queryByText("Footfall report")).toBeNull();
  });

  it("draws zeros and dashes with no figures, and links the report when it is on the menu", async () => {
    useAuthStore.setState({ menuRights: [{ route: "/reports/sales/footfall", permissions: { canView: true } }] });
    mockShop({ today: { totals: null, stores: [] } });
    renderWithProviders(<StoresToday />);
    expect(await screen.findByText("Footfall report")).toHaveAttribute("href", "/reports/sales/footfall");
    expect(await screen.findByTestId("today-CapturedPct")).toHaveTextContent("—");
    expect(screen.getByText(/Your showrooms/)).toBeInTheDocument();
  });

  it("versus compares counts in percent and ratios in points", () => {
    expect(versus(null, 3)).toBeNull();
    expect(versus(5, 5)).toEqual({ up: null, text: "same as last week" });
    expect(versus(80, 75.5, true)).toEqual({ up: true, text: "4.5 pts vs last week" });
    expect(versus(2, 0)).toEqual({ up: null, text: "none last week" });
    expect(versus(5, 10)).toEqual({ up: false, text: "50% vs last week" });
  });
});
