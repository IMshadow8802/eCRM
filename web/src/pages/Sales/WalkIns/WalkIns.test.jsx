import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";

import renderWithProviders from "../../../test/renderWithProviders";
import { mockShop, walkInRow } from "../../../test/shopMocks";
import useAuthStore from "../../../stores/useAuthStore";
import WalkIns from "./WalkIns";
import DoorCountModal from "./DoorCountModal";

vi.mock("../../../components/ui/DateField", () => import("../../../test/DateFieldStub"));

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => ({ ...(await vi.importActual("react-router-dom")), useNavigate: () => mockNavigate }));

const as = (leads) => useAuthStore.setState({ isAuthenticated: true, token: null, user: { UserId: 1, BranchId: 25 }, access: { isAdmin: false, modules: { leads } } });
const TODAY = dayjs().format("YYYY-MM-DD");

describe("Walk-ins page", () => {
  beforeEach(() => { mockNavigate.mockReset(); as({ view: true, add: true, edit: true, reach: "Office" }); });

  it("lists today's walk-ins with the actions first: edit and open lead", async () => {
    const cap = mockShop({ walkIns: [walkInRow(), walkInRow({ Id: 502, Name: "Ravi", Outcome: "purchased", BillAmount: 41990, BillNo: "R-9", LeadId: null, CanEdit: false })] });
    renderWithProviders(<WalkIns />);
    const row = (await screen.findByText("Harjeet Kaur")).closest("tr");
    expect(cap.fetchWalkIns).toMatchObject({ Day: TODAY, BranchId: null, Outcome: null, ServedBy: null });
    expect(row.querySelector("td")).toContainElement(within(row).getByTestId("edit-walkin-501"));
    for (const t of ["11:20", "9810823710 · 110085", "Rohini", "Considering", "Rohit Sharma"]) expect(within(row).getByText(t)).toBeInTheDocument();
    expect(within(row).getByText(/TV · UA55DU7700 · Samsung · budget ₹45,000/)).toBeInTheDocument();
    const bought = screen.getByText("Ravi").closest("tr");
    expect(within(bought).getByText("₹41,990 · R-9")).toBeInTheDocument();
    expect(within(bought).queryByTestId("edit-walkin-502")).toBeNull();
    expect(within(bought).queryByTestId("lead-walkin-502")).toBeNull();
    const user = userEvent.setup();
    await user.click(within(row).getByTestId("lead-walkin-501"));
    expect(mockNavigate).toHaveBeenCalledWith("/sales/leads/88");
    await user.click(within(row).getByTestId("edit-walkin-501"));
    expect(await screen.findByText("Edit walk-in")).toBeInTheDocument();
  });

  it("filters by day, showroom, outcome and salesperson; a cleared day lists every day with dates", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkIns />);
    await screen.findByText("Harjeet Kaur");
    await user.click(screen.getByTestId("walkins-store-input"));
    await user.click(await screen.findByRole("option", { name: "Pitampura" }));
    await waitFor(() => expect(cap.fetchWalkIns).toMatchObject({ BranchId: 21 }));
    await user.click(screen.getByTestId("walkins-outcome-input"));
    await user.click(await screen.findByRole("option", { name: "Purchased" }));
    await waitFor(() => expect(cap.fetchWalkIns).toMatchObject({ Outcome: "purchased" }));
    await user.click(screen.getByTestId("walkins-servedby-input"));
    await user.click(await screen.findByRole("option", { name: "Rohit Sharma" }));
    await waitFor(() => expect(cap.fetchWalkIns).toMatchObject({ ServedBy: 17 }));
    await user.clear(screen.getByTestId("walkins-day"));
    await waitFor(() => expect(cap.fetchWalkIns).toMatchObject({ Day: null }));
    expect(await screen.findByText("01-12-2026 11:20")).toBeInTheDocument();
  });

  it("opens the log form and the door count; hides them without the rights", async () => {
    mockShop({ walkIns: [] });
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<WalkIns />);
    await user.click(screen.getByTestId("log-walkin-btn"));
    expect(await screen.findByTestId("walkin-modal")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByTestId("door-count-btn"));
    expect(await screen.findByTestId("door-count-modal")).toBeInTheDocument();
    unmount();
    as({ view: true });
    renderWithProviders(<WalkIns />);
    expect(screen.queryByTestId("log-walkin-btn")).toBeNull();
    expect(screen.queryByTestId("door-count-btn")).toBeNull();
  });
});

describe("Walk-ins page: showrooms of my own", () => {
  beforeEach(() => as({ view: true, add: true, edit: true, reach: "Office" }));

  it("door count opens on the only showroom the caller works with and offers no other", async () => {
    mockShop({ walkIns: [], today: { totals: null, stores: [{ BranchId: 25, BranchName: "Rohini" }] } });
    const user = userEvent.setup();
    renderWithProviders(<WalkIns />);
    await user.click(screen.getByTestId("door-count-btn"));
    await waitFor(() => expect(screen.getByTestId("door-store-input")).toHaveValue("Rohini"));
    await user.click(screen.getByTestId("door-store-input"));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Rohini"]);
  });

  it("no door count for an own-reach salesperson (the server asks for wide reach)", async () => {
    as({ view: true, add: true, edit: true, reach: "Own" });
    mockShop({ walkIns: [] });
    renderWithProviders(<WalkIns />);
    expect(await screen.findByTestId("log-walkin-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("door-count-btn")).toBeNull();
  });
});

describe("DoorCountModal", () => {
  const STORES = [{ value: 25, label: "Rohini" }, { value: 21, label: "Pitampura" }];

  it("saves a showroom-day count; empty removes it", async () => {
    const cap = mockShop();
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={onClose} />);
    await user.type(screen.getByLabelText(/^Door count/), "1a20");
    await user.click(screen.getByTestId("door-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.saveFootfall).toEqual({ BranchId: 25, Day: TODAY, DoorCount: 120 });
  });

  it("takes the default showroom when it arrives after opening (regression)", async () => {
    mockShop();
    let arrive;
    function Late() {
      const [loaded, setLoaded] = useState(false);
      arrive = () => setLoaded(true);
      return <DoorCountModal open stores={loaded ? STORES : []} defaultStore={loaded ? 25 : null} onClose={() => {}} />;
    }
    renderWithProviders(<Late />);
    expect(screen.getByTestId("door-store-input")).toHaveValue("");
    act(() => arrive());
    await waitFor(() => expect(screen.getByTestId("door-store-input")).toHaveValue("Rohini"));
  });

  it("asks for a showroom and shows the server's refusal", async () => {
    const cap = mockShop({ fail: { saveFootfall: { message: "Only a showroom manager can enter the door count", status: 403 } } });
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} onClose={() => {}} />);
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByText("Pick a showroom")).toBeInTheDocument();
    await user.click(screen.getByTestId("door-store-input"));
    await user.click(await screen.findByRole("option", { name: "Pitampura" }));
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByTestId("door-error")).toHaveTextContent("Only a showroom manager can enter the door count");
    expect(cap.saveFootfall).toEqual({ BranchId: 21, Day: TODAY, DoorCount: null });
    await user.clear(screen.getByTestId("door-day"));
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByText("Pick the day")).toBeInTheDocument();
  });
});
