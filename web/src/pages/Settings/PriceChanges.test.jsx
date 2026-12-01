import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../../test/renderWithProviders";
import { mockShop } from "../../test/shopMocks";
import PriceChanges from "./PriceChanges";

const change = (over = {}) => ({
  Id: 1, ProductId: 7, Code: "UA55DU7700", Name: "Crystal 55", BrandId: 90, BrandName: "Samsung", Field: "price",
  OldValue: 43990, NewValue: 41990, Change: -2000, ChangePct: -4.5, Kind: "drop", ImportId: 12, ChangedBy: 1,
  ChangedByName: "Ayush", ChangedAt: "2026-12-01T18:05:00", ...over,
});

describe("Price changes", () => {
  it("lists the log with what moved, by how much, when and how", async () => {
    mockShop({ changes: [change(), change({ Id: 2, Code: "QA65", Name: "QA65", Field: "mrp", OldValue: null, NewValue: 60000, Change: null, ChangePct: null, Kind: "new", ImportId: null, ChangedByName: null })] });
    renderWithProviders(<PriceChanges />);
    const row = (await screen.findByText("UA55DU7700")).closest("tr");
    for (const t of ["Samsung", "Price", "Dropped", "-₹2,000.00 (-4.5%)", "₹43,990.00", "₹41,990.00"]) expect(within(row).getByText(t)).toBeInTheDocument();
    expect(within(row).getByText(/sheet · Ayush/)).toBeInTheDocument();
    const other = screen.getByText("QA65").closest("tr");
    expect(within(other).getByText("New")).toBeInTheDocument();
    expect(within(other).getByText("MRP")).toBeInTheDocument();
    expect(within(other).getByText(/by hand/)).toBeInTheDocument();
  });

  it("167: heads the amount column Change, shows the name under the code without a dash, and a first value as Set", async () => {
    mockShop({ changes: [change(), change({ Id: 3, Code: "QA75", Name: "Samsung TV QA75", Field: "mrp", OldValue: null, NewValue: 90000, Change: null, ChangePct: null, Kind: "set" })] });
    renderWithProviders(<PriceChanges />);
    const row = (await screen.findByText("UA55DU7700")).closest("tr");
    expect(within(row).getByText("Crystal 55")).toBeInTheDocument();
    expect(row.textContent).not.toMatch(/UA55DU7700\s*—/);
    expect(screen.queryByRole("columnheader", { name: /^By$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /^Change/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /^Type/ })).toBeInTheDocument();
    expect(within(screen.getByText("QA75").closest("tr")).getByText("Set")).toBeInTheDocument();
  });

  it("filters by kind and field", async () => {
    const cap = mockShop({ changes: [change({ Kind: "increase", Change: 500, ChangePct: 1.2 })] });
    renderWithProviders(<PriceChanges />);
    expect(await screen.findByText("+₹500.00 (+1.2%)")).toBeInTheDocument();
    expect(screen.getByText("Rose")).toBeInTheDocument();
    expect(cap.priceChanges).toMatchObject({ Kind: null, Field: null });
    const user = userEvent.setup();
    await user.click(screen.getByTestId("price-kind-tabs-drop"));
    await waitFor(() => expect(cap.priceChanges).toMatchObject({ Kind: "drop" }));
    await user.click(screen.getByTestId("price-field-input"));
    await user.click(await screen.findByRole("option", { name: "Incentive" }));
    await waitFor(() => expect(cap.priceChanges).toMatchObject({ Kind: "drop", Field: "incentive" }));
  });

  it("shows an empty table when the log fails to load", async () => {
    mockShop({ fail: { priceChanges: { message: "Failed", status: 500 } } });
    renderWithProviders(<PriceChanges />);
    expect(await screen.findByText("Price changes")).toBeInTheDocument();
  });
});
