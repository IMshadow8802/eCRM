import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";

import renderWithProviders from "../../../test/renderWithProviders";
import OutcomeChip from "./OutcomeChip";

describe("OutcomeChip", () => {
  it("names each outcome and draws nothing for an unknown one", () => {
    const { container } = renderWithProviders(<><OutcomeChip value="browsing" /><OutcomeChip value="purchased" /><OutcomeChip value="nope" /></>);
    expect(screen.getByText("Just browsing")).toBeInTheDocument();
    expect(screen.getByText("Purchased")).toBeInTheDocument();
    expect(container.textContent).toBe("Just browsingPurchased");
  });
});
