import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";

import renderWithProviders from "../../test/renderWithProviders";
import { mockShop } from "../../test/shopMocks";
import DailySummary, { waLink } from "./DailySummary";

vi.mock("../../components/ui/DateField", () => import("../../test/DateFieldStub"));

const BODY = "*Daily summary - 1 Dec 2026*\nFootfall 40 · Bills 6 · ₹2.5 L";

describe("Daily summary", () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it("shows the stored text for the day in the address; Copy and Share on WhatsApp", async () => {
    const cap = mockShop({ summary: { day: "2026-11-30", body: BODY, stored: true, figures: {}, createdAt: "2026-11-30T21:30:00" } });
    const writeText = vi.fn().mockResolvedValue();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const user = userEvent.setup();
    // After setup: user-event installs its own clipboard stub.
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderWithProviders(<DailySummary />, { route: "/reports/sales/daily-summary?day=2026-11-30" });
    expect(await screen.findByTestId("summary-body")).toHaveTextContent("Footfall 40 · Bills 6");
    expect(cap.dailySummary).toEqual({ Day: "2026-11-30" });
    expect(screen.getByTestId("summary-source")).toHaveTextContent("Sent 30-11-2026 21:30");
    await user.click(screen.getByTestId("summary-copy"));
    expect(writeText).toHaveBeenCalledWith(BODY);
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    await user.click(screen.getByTestId("summary-whatsapp"));
    expect(open).toHaveBeenCalledWith(waLink(BODY), "_blank", "noopener");
    expect(waLink("a b*")).toBe("https://wa.me/?text=a%20b*");
  });

  it("defaults to today, builds on demand, changes day, and says when copying fails", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    renderWithProviders(<DailySummary />, { route: "/reports/sales/daily-summary?day=2026-13-40" });
    expect(await screen.findByText("Built now from the figures you can see")).toBeInTheDocument();
    expect(cap.dailySummary).toEqual({ Day: dayjs().format("YYYY-MM-DD") });
    await user.click(screen.getByTestId("summary-copy"));
    expect(await screen.findByText(/Could not copy/)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("summary-day"), { target: { value: "2026-11-28" } });
    await waitFor(() => expect(cap.dailySummary).toEqual({ Day: "2026-11-28" }));
  });

  it("an empty day says so and a refusal shows", async () => {
    mockShop({ summary: { day: "2026-11-29", body: "", stored: false } });
    const { unmount } = renderWithProviders(<DailySummary />, { route: "/reports/sales/daily-summary?day=2026-11-29" });
    expect(await screen.findByText("Nothing to report for this day.")).toBeInTheDocument();
    expect(screen.getByTestId("summary-copy")).toBeDisabled();
    unmount();
    mockShop({ fail: { dailySummary: { message: "You do not have access to sales reports", status: 403 } } });
    renderWithProviders(<DailySummary />, { route: "/reports/sales/daily-summary" });
    expect(await screen.findByRole("alert")).toHaveTextContent("You do not have access to sales reports");
  });
});
