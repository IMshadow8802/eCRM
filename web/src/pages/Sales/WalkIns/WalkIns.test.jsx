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

describe("Walk-ins page: +1 browser (176)", () => {
  beforeEach(() => as({ view: true, add: true, reach: "Own" }));

  it("counts a no-details browser at the home showroom in one click and refreshes the list", async () => {
    const cap = mockShop({ walkIns: [walkInRow({ Id: 503, Mobile: null, Name: null, Pincode: null, Outcome: "browsing", LeadId: null })] });
    const user = userEvent.setup();
    renderWithProviders(<WalkIns />);
    const row = (await screen.findByText("Browser (no details)")).closest("tr");
    expect(within(row).getByText("Just browsing")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("plus-browser-btn")).toBeEnabled());
    await user.click(screen.getByTestId("plus-browser-btn"));
    await waitFor(() => expect(cap.saveWalkIn).toEqual({ Id: 0, BranchId: 25, Outcome: "browsing", ClientKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }));
    expect(await screen.findByText("Browser counted at Rohini")).toBeInTheDocument();
    await waitFor(() => expect(cap.calls.fetchWalkIns.length).toBeGreaterThan(1));
  });

  it("shows the server's refusal; no button without leads add or with no showroom to count at", async () => {
    mockShop({ walkIns: [], fail: { saveWalkIn: { message: "You cannot log walk-ins for this showroom", status: 403 } } });
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<WalkIns />);
    await user.click(await screen.findByTestId("plus-browser-btn"));
    expect(await screen.findByText("You cannot log walk-ins for this showroom")).toBeInTheDocument();
    unmount();
    as({ view: true });
    renderWithProviders(<WalkIns />);
    await screen.findByText("Walk-ins");
    expect(screen.queryByTestId("plus-browser-btn")).toBeNull();
  });

  it("no showroom to count at (not home, several) hides it", async () => {
    useAuthStore.setState({ user: { UserId: 1, BranchId: 1 } });
    mockShop({ walkIns: [], today: { totals: null, stores: [{ BranchId: 25 }, { BranchId: 21 }] } });
    renderWithProviders(<WalkIns />);
    expect(await screen.findByTestId("log-walkin-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("plus-browser-btn")).toBeNull();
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

  const ROHINI = { BranchId: 25, BranchName: "Rohini", WalkIns: 114, DoorCount: 114, DoorEntered: 25, PrevDoorCount: 90, Bills: 0, Revenue: 0 };

  it("saves a showroom-day count", async () => {
    const cap = mockShop();
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={onClose} />);
    await user.type(screen.getByLabelText(/^Door count/), "1a20");
    await user.click(screen.getByTestId("door-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.saveFootfall).toEqual({ BranchId: 25, Day: TODAY, DoorCount: 120 });
  });

  it("regression: opens on today's count as typed, so a look-and-Save keeps it", async () => {
    const cap = mockShop({ today: { totals: null, stores: [ROHINI] } });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={onClose} />);
    await waitFor(() => expect(screen.getByLabelText(/^Door count/)).toHaveValue("25"));
    await user.clear(screen.getByLabelText(/^Door count/));
    await user.type(screen.getByLabelText(/^Door count/), "140");
    await user.click(screen.getByTestId("door-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.saveFootfall).toEqual({ BranchId: 25, Day: TODAY, DoorCount: 140 });
  });

  it("regression: Save with the field emptied asks for a count and removes nothing", async () => {
    const cap = mockShop({ today: { totals: null, stores: [ROHINI] } });
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByLabelText(/^Door count/)).toHaveValue("25"));
    await user.clear(screen.getByLabelText(/^Door count/));
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByTestId("door-error")).toHaveTextContent("Enter the door count");
    expect(cap.saveFootfall).toBeUndefined();
  });

  it("removing a count is its own action, behind a confirm", async () => {
    const cap = mockShop({ today: { totals: null, stores: [ROHINI] } });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={onClose} />);
    await user.click(await screen.findByTestId("door-remove"));
    expect(await screen.findByText(/Remove the door count for Rohini/)).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1));
    expect(cap.saveFootfall).toBeUndefined();
    await user.click(screen.getByTestId("door-remove"));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.saveFootfall).toEqual({ BranchId: 25, Day: TODAY, DoorCount: null });
  });

  it("no Remove for a showroom with no count today", async () => {
    mockShop({ today: { totals: null, stores: [{ ...ROHINI, DoorCount: null, DoorEntered: null }] } });
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("door-save")).toBeInTheDocument());
    expect(screen.queryByTestId("door-remove")).toBeNull();
  });

  it("a count below today's walk-ins, or an absurd jump, is refused and not sent", async () => {
    const cap = mockShop({ today: { totals: null, stores: [ROHINI] } });
    const user = userEvent.setup();
    renderWithProviders(<DoorCountModal open stores={STORES} defaultStore={25} onClose={() => {}} />);
    const field = screen.getByLabelText(/^Door count/);
    await waitFor(() => expect(field).toHaveValue("25"));
    await user.clear(field);
    await user.type(field, "100");
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByTestId("door-error")).toHaveTextContent("114 walk-ins are already logged today, so the door count cannot be lower. Check the number.");
    await user.clear(field);
    await user.type(field, "25140");
    await user.click(screen.getByTestId("door-save"));
    await waitFor(() => expect(screen.getByTestId("door-error")).toHaveTextContent("25,140 is far more than this showroom sees (over 1,140). Check the number."));
    expect(cap.saveFootfall).toBeUndefined();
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
    await user.type(screen.getByLabelText(/^Door count/), "60");
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByTestId("door-error")).toHaveTextContent("Only a showroom manager can enter the door count");
    expect(cap.saveFootfall).toEqual({ BranchId: 21, Day: TODAY, DoorCount: 60 });
    await user.clear(screen.getByTestId("door-day"));
    await user.click(screen.getByTestId("door-save"));
    expect(await screen.findByText("Pick the day")).toBeInTheDocument();
  });
});
