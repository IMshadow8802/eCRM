import { describe, it, expect, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";

import renderWithProviders from "../../test/renderWithProviders";
import { server } from "../../test/mocks/server";
import { json, refuse } from "../../test/supportMocks";
import useAuthStore from "../../stores/useAuthStore";
import BrandCard from "./BrandCard";

const SHOP = [{ menuid: 9, parentid: 0, description: "Walk-ins", route: "/sales/walk-ins", permissions: { canView: true } }];
const brandRow = (over = {}) => ({
  TicketId: 42, TicketNo: "TKT-000042", Subject: "No cooling", StatusCode: "open", Category: "Repair",
  ProductId: 7, ProductName: "Samsung 1.5T AC", ProductCode: "AR18", BrandId: 90, BrandOverrideId: null, BrandName: "Samsung",
  DeskEmail: "care@s.test", SlaHours: 48, BrandTicketNo: null, BrandSentAt: null, BrandDueAt: null, IsPastBrandSla: false,
  CustomerName: "Harjeet Kaur", Mobile: "9810823710", ...over,
});

function mock(brand = brandRow(), { fail } = {}) {
  const cap = { calls: [] };
  server.use(
    http.post("*/api/tickets/fetchTicketBrand", async ({ request }) => { cap.fetch = await request.json(); return json({ brand }); }),
    http.post("*/api/tickets/setBrandRef", async ({ request }) => {
      const b = await request.json(); cap.calls.push(b);
      return fail ? refuse(fail, 409) : json({ Id: 42 });
    }),
    http.post("*/api/config/fetchLookups", () => json({ lookups: [{ Id: 90, Value: "Samsung" }, { Id: 91, Value: "LG" }] })),
  );
  return cap;
}

describe("BrandCard", () => {
  beforeEach(() => useAuthStore.setState({ isAuthenticated: true, token: null, UserId: 1, menuRights: SHOP }));

  it("shows the brand, desk and promise; previews the email; Mark sent posts once", async () => {
    const cap = mock();
    const user = userEvent.setup();
    renderWithProviders(<BrandCard ticketId={42} canEdit />);
    expect(await screen.findByTestId("ticket-brand-card")).toHaveTextContent("care@s.test");
    expect(screen.getByText("48 hours")).toBeInTheDocument();
    expect(cap.fetch).toEqual({ TicketId: 42 });
    await user.click(screen.getByTestId("brand-preview-btn"));
    expect(screen.getByTestId("brand-email-preview")).toHaveTextContent("Subject: Service complaint TKT-000042");
    await user.click(screen.getByTestId("brand-mark-sent"));
    await waitFor(() => expect(cap.calls).toEqual([{ TicketId: 42, MarkSent: true }]));
  });

  it("after sending: sent + past-promise chips, no Mark sent, saves the brand's number", async () => {
    const cap = mock(brandRow({ BrandSentAt: "2026-12-01T10:00:00", BrandDueAt: "2026-12-01T12:00:00", IsPastBrandSla: true }));
    const user = userEvent.setup();
    renderWithProviders(<BrandCard ticketId={42} canEdit />);
    expect(await screen.findByTestId("brand-sla-chip")).toHaveTextContent("Past the brand's promise");
    expect(screen.getByTestId("brand-sent-chip")).toBeInTheDocument();
    expect(screen.queryByTestId("brand-mark-sent")).toBeNull();
    await user.type(screen.getByTestId("brand-ref"), " SS-99 ");
    await user.click(screen.getByTestId("brand-ref-save"));
    await waitFor(() => expect(cap.calls).toEqual([{ TicketId: 42, BrandTicketNo: "SS-99" }]));
  });

  it("picks a brand when the model has none, and says when the brand has no desk email", async () => {
    const cap = mock(brandRow({ BrandId: 91, BrandName: "LG", DeskEmail: null, SlaHours: null }));
    const user = userEvent.setup();
    renderWithProviders(<BrandCard ticketId={42} canEdit />);
    expect(await screen.findByText(/No complaint desk email for this brand yet/)).toBeInTheDocument();
    expect(screen.queryByTestId("brand-mark-sent")).toBeNull();
    await user.click(screen.getByTestId("brand-pick-input"));
    await user.click(await screen.findByRole("option", { name: "Samsung" }));
    await waitFor(() => expect(cap.calls).toEqual([{ TicketId: 42, BrandId: 90 }]));
  });

  it("read-only: facts only, no actions", async () => {
    mock(brandRow({ BrandSentAt: "2026-12-01T10:00:00", BrandTicketNo: "SS-1" }));
    renderWithProviders(<BrandCard ticketId={42} canEdit={false} />);
    expect(await screen.findByText("SS-1")).toBeInTheDocument();
    expect(screen.queryByTestId("brand-pick")).toBeNull();
    expect(screen.queryByTestId("brand-ref")).toBeNull();
  });

  it("hidden where the shop floor is off: nothing fetched", async () => {
    useAuthStore.setState({ menuRights: [] });
    const cap = mock();
    renderWithProviders(<BrandCard ticketId={42} canEdit />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("ticket-brand-card")).toBeNull();
    expect(cap.fetch).toBeUndefined();
  });
});
