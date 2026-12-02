import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../../test/renderWithProviders";
import { mockShop, modelRow } from "../../test/shopMocks";
import ModelLookup, { ModelFacts, QuickModelLookup, modelLabel, modelLines } from "./ModelLookup";

function Host({ initial = null, onPick = () => {} }) {
  const [v, setV] = useState(initial);
  return <ModelLookup label="Model" value={v} onChange={(m) => { setV(m); onPick(m); }} />;
}

describe("ModelLookup", () => {
  it("looks a model up as you type and shows price, stock here, nearest and as-of in the option", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<Host />);
    await user.type(screen.getByTestId("model-lookup-input"), "ua55");
    const opt = await screen.findByTestId("model-option-7");
    expect(cap.lookup).toEqual({ Q: "ua55", Top: 8 });
    expect(within(opt).getByText("₹41,990 · MRP ₹52,900")).toBeInTheDocument();
    // 176: the commission never sits in the list a customer can read.
    expect(within(opt).queryByText(/Incentive|Commission/)).toBeNull();
    expect(within(opt).getByText("Here 3 · Other showrooms with stock: Pitampura 4")).toBeInTheDocument();
    expect(within(opt).getByText("Stock as of 01-12-2026 18:05")).toBeInTheDocument();
    await user.click(opt);
    expect(screen.getByTestId("model-lookup-input")).toHaveValue('UA55DU7700 — Samsung 55" Crystal 4K');
    expect(within(screen.getByTestId("model-lookup-facts")).getByText(/Here 3/)).toBeInTheDocument();
    // 176: hidden until asked for, then the figure.
    expect(screen.queryByTestId("model-lookup-facts-commission")).toBeNull();
    await user.click(screen.getByTestId("model-lookup-facts-show-commission"));
    expect(screen.getByTestId("model-lookup-facts-commission")).toHaveTextContent("Commission ₹500 per unit");
  });

  it("waits for two characters and says so; an unknown model says no match", async () => {
    const cap = mockShop({ models: [] });
    const user = userEvent.setup();
    renderWithProviders(<Host />);
    await user.type(screen.getByTestId("model-lookup-input"), "u");
    expect(await screen.findByText("Type at least 2 characters")).toBeInTheDocument();
    expect(cap.lookup).toBeUndefined();
    await user.type(screen.getByTestId("model-lookup-input"), "zz");
    expect(await screen.findByText("No model matches")).toBeInTheDocument();
  });

  it("shows a model picked elsewhere by code and name only, without facts", () => {
    mockShop();
    renderWithProviders(<Host initial={{ ProductId: 7, Code: "UA55", Name: "TV" }} />);
    expect(screen.getByTestId("model-lookup-input")).toHaveValue("UA55 — TV");
    expect(screen.queryByTestId("model-lookup-facts")).toBeNull();
  });

  it("clearing hands back null", async () => {
    mockShop();
    let last = "unset";
    const user = userEvent.setup();
    renderWithProviders(<Host initial={modelRow()} onPick={(m) => { last = m; }} />);
    await user.click(screen.getByTitle("Clear"));
    await waitFor(() => expect(last).toBeNull());
  });

  it("writes the lines for a model with nothing anywhere and no sheet yet", () => {
    const m = modelRow({ MRP: null, Incentive: 0, HomeQty: 0, TotalStock: 0, nearest: [], StockAsOf: null });
    expect(modelLines(m)).toEqual({ price: "₹41,990", stock: "Here 0 · None in stock anywhere", asOf: "No stock sheet uploaded yet", commission: null });
    expect(modelLines(modelRow()).commission).toBe("Commission ₹500 per unit");
    expect(modelLines(modelRow({ nearest: [{ BranchName: "Karnal", Qty: 2, DistanceKm: 12.34 }], HomeQty: null })).stock).toBe("Here 0 · Nearest: Karnal 2 (12.3 km)");
    expect(modelLines(modelRow({ nearest: [], TotalStock: 5 })).stock).toBe("Here 3");
    // S2 regression: with no office coordinates the list is not "nearest" (Rohini showed Lajpat Nagar as nearest)
    expect(modelLines(modelRow({ nearest: [{ BranchName: "Lajpat Nagar", Qty: 1, DistanceKm: null }, { BranchName: "Karnal", Qty: 2, DistanceKm: null }] })).stock)
      .toBe("Here 3 · Other showrooms with stock: Lajpat Nagar 1 · Karnal 2");
    expect(modelLines(modelRow({ nearest: [{ BranchName: "Karnal", Qty: 2, DistanceKm: 12.34 }, { BranchName: "Narela", Qty: 1, DistanceKm: null }] })).stock)
      .toBe("Here 3 · Nearest: Karnal 2 (12.3 km) · Narela 1");
    expect(modelLabel(null)).toBe("");
    expect(modelLabel({ Code: "X" })).toBe("X");
  });

  it("ModelFacts renders nothing without a full model", () => {
    renderWithProviders(<ModelFacts model={null} />);
    expect(screen.queryByTestId("model-facts")).toBeNull();
  });

  it("the top bar's lookup opens the picked model's facts in a popover", async () => {
    mockShop();
    const user = userEvent.setup();
    renderWithProviders(<QuickModelLookup />);
    await user.type(screen.getByTestId("quick-model-input"), "ua55");
    await user.click(await screen.findByTestId("model-option-7"));
    const facts = await screen.findByTestId("quick-model-facts");
    expect(within(facts).getByText(/Other showrooms with stock: Pitampura 4/)).toBeInTheDocument();
    expect(screen.queryByTestId("quick-model-log-walkin")).toBeNull();   // no handler, no button
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("quick-model-facts")).toBeNull());
  });

  it("176: Log walk-in with this model hands the picked model over and closes the popover", async () => {
    mockShop();
    const onLog = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<QuickModelLookup onLogWalkIn={onLog} />);
    await user.type(screen.getByTestId("quick-model-input"), "ua55");
    await user.click(await screen.findByTestId("model-option-7"));
    await user.click(await screen.findByTestId("quick-model-log-walkin"));
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({ ProductId: 7, Code: "UA55DU7700" }));
    await waitFor(() => expect(screen.queryByTestId("quick-model-facts")).toBeNull());
  });
});
