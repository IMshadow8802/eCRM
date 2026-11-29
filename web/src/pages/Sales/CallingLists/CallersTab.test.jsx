import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import CallersTab from "./CallersTab";
import useAuthStore from "../../../stores/useAuthStore";
import renderWithProviders from "../../../test/renderWithProviders";
import { callerRow, listRow, mockCallingEndpoints, spyRefresh, tipOf } from "../../../test/callingMocks";

const CALLERS = [callerRow(), callerRow({ UserId: 18, FullName: "Priya Verma", HoldSize: 5, IsPaused: true, Holding: 7, Callbacks: 3 })];
const render = (canEdit = true, callers = CALLERS) => renderWithProviders(<CallersTab list={listRow()} callers={callers} canEdit={canEdit} />);

describe("CallersTab", () => {
  let inv;
  beforeEach(() => {
    useAuthStore.setState({ isAuthenticated: true, token: null, user: { UserId: 1 }, access: { isAdmin: true, modules: {} } });
    inv = spyRefresh();
  });
  afterEach(() => inv.restore());

  it("shows one row per caller with holding, callbacks, called today, leads and paused", () => {
    mockCallingEndpoints();
    render();
    const rohit = screen.getByTestId("caller-row-17");
    for (const t of ["Rohit Sharma", "10 / 10", "4", "34", "3"]) expect(within(rohit).getByText(t)).toBeInTheDocument();
    expect(within(screen.getByTestId("caller-row-18")).getByText("7 / 5")).toBeInTheDocument();
    expect(screen.getByTestId("pause-18")).toBeChecked();
    expect(screen.getByText("Turned lead")).toBeInTheDocument();
  });

  it("gives N to a caller", async () => {
    const cap = mockCallingEndpoints();
    render();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("give-caller-17"));
    await user.type(screen.getByTestId("give-count"), "15");
    await user.click(screen.getByTestId("give-submit"));
    await waitFor(() => expect(cap.assign).toEqual({ CallListId: 5, Assign: [{ UserId: 17, Count: 15 }] }));
  });

  it("pulls back all, with their callbacks when ticked", async () => {
    const cap = mockCallingEndpoints();
    render();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("recall-18"));
    fireEvent.click(screen.getByTestId("recall-callbacks"));
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(cap.recall).toEqual({ CallListId: 5, FromUserId: 18, IncludeCallbacks: true }));
  });

  it("pauses and changes the hold size through saveCallers, and refuses a bad size", async () => {
    const cap = mockCallingEndpoints();
    render();
    const user = userEvent.setup();
    fireEvent.click(screen.getByTestId("pause-17"));
    await waitFor(() => expect(cap.saveCallers).toEqual({ CallListId: 5, Callers: [{ UserId: 17, HoldSize: null, IsPaused: true }] }));
    await user.clear(screen.getByTestId("hold-18"));
    await user.type(screen.getByTestId("hold-18"), "300");
    fireEvent.blur(screen.getByTestId("hold-18"));
    expect(await screen.findByTestId("callers-tab-error")).toHaveTextContent("Hold size must be 1 to 200");
    await user.clear(screen.getByTestId("hold-18"));
    await user.type(screen.getByTestId("hold-18"), "8");
    fireEvent.blur(screen.getByTestId("hold-18"));
    await waitFor(() => expect(cap.saveCallers).toEqual({ CallListId: 5, Callers: [{ UserId: 18, HoldSize: 8, IsPaused: true }] }));
  });

  it("removes a caller after a confirmation naming how many go back", async () => {
    const cap = mockCallingEndpoints({ fail: { saveCallers: (b) => (b.Callers[0].Remove ? null : "x") } });
    render();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("remove-18"));
    expect(screen.getByText("10 contacts they hold, callbacks included, go back to the pool.")).toBeInTheDocument();
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(cap.saveCallers).toEqual({ CallListId: 5, Callers: [{ UserId: 18, Remove: true }] }));
  });

  it("adds a caller and shows a refusal", async () => {
    const cap = mockCallingEndpoints({ fail: { saveCallers: { message: "You cannot give contacts to that person", status: 403 } } });
    render();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("add-caller-btn"));
    await user.click(screen.getByTestId("give-to-input"));
    await user.click(await screen.findByRole("option", { name: /Arjun Mehta/ }));
    await user.click(screen.getByTestId("give-submit"));
    expect(await screen.findByTestId("give-error")).toHaveTextContent("You cannot give contacts to that person");
    expect(cap.saveCallers).toEqual({ CallListId: 5, Callers: [{ UserId: 20, IsPaused: false }] });
  });

  it("is read-only without edit, and says so when nobody works the list", () => {
    mockCallingEndpoints();
    render(false);
    expect(screen.queryByTestId("give-caller-17")).toBeNull();
    expect(screen.getByTestId("pause-17")).toBeDisabled();
    render(true, []);
    expect(screen.getByText(/Nobody works this list yet/)).toBeInTheDocument();
  });

  it("the actions come first, coloured, each saying what it does to that caller", () => {
    mockCallingEndpoints();
    render();
    const row = screen.getByTestId("caller-row-17");
    const first = row.children[0];
    expect(within(first).getByTestId("give-caller-17")).toHaveAttribute("data-tone", "primary");
    expect(within(first).getByTestId("recall-17")).toHaveAttribute("data-tone", "warning");
    expect(within(first).getByTestId("remove-17")).toHaveAttribute("data-tone", "error");
    expect(tipOf(screen.getByTestId("give-caller-17"))).toBe("Give Rohit Sharma more contacts now");
    expect(tipOf(screen.getByTestId("recall-17"))).toBe("Pull back everything Rohit Sharma holds to the pool");
    expect(tipOf(screen.getByTestId("remove-17"))).toMatch(/^Take Rohit Sharma off this list/);
    expect(tipOf(screen.getByTestId("pause-18"))).toBe("Start handing out to Priya Verma again");
    expect(tipOf(screen.getByTestId("add-caller-btn"))).toMatch(/^Put a person on this list/);
    // The header lines up: the actions column is first there too.
    expect(screen.getAllByRole("columnheader")[1]).toHaveTextContent("Caller");
  });

  // Regression: changes here refreshed only the list page, so the lists table and the Contacts tab stayed stale.
  it("pause, give, pull back and remove refresh every calling screen", async () => {
    mockCallingEndpoints();
    render();
    const user = userEvent.setup();
    fireEvent.click(screen.getByTestId("pause-17"));
    await waitFor(() => expect(inv.all()).toBe(true));
    inv.clear();
    await user.click(screen.getByTestId("recall-17"));
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(inv.all()).toBe(true));
    inv.clear();
    await user.click(screen.getByTestId("remove-17"));
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(inv.all()).toBe(true));
    inv.clear();
    await user.click(screen.getByTestId("give-caller-17"));
    await user.type(screen.getByTestId("give-count"), "3");
    await user.click(screen.getByTestId("give-submit"));
    await waitFor(() => expect(inv.all()).toBe(true));
  });

  // Owner rule 2026-11-29: on a paused list nothing can be handed out until Resume.
  it("on a paused list Give and Add caller are disabled and say why; pull back stays", () => {
    renderWithProviders(<CallersTab list={listRow({ Status: "paused" })} callers={CALLERS} canEdit />);
    expect(screen.getByTestId("add-caller-btn")).toBeDisabled();
    expect(tipOf(screen.getByTestId("add-caller-btn"))).toMatch(/paused\. Resume it/);
    expect(screen.getByTestId("give-caller-17")).toBeDisabled();
    expect(screen.getByTestId("recall-17")).not.toBeDisabled();
  });

  it("on an archived list Give, Add caller, holds and the Paused switch are locked, with the reason", () => {
    renderWithProviders(<CallersTab list={listRow({ Status: "archived" })} callers={CALLERS} canEdit />);
    expect(screen.getByTestId("add-caller-btn")).toBeDisabled();
    expect(tipOf(screen.getByTestId("add-caller-btn"))).toMatch(/archived\. Nothing more is handed out/);
    expect(screen.getByTestId("give-caller-17")).toBeDisabled();
    expect(screen.getByTestId("hold-17")).toBeDisabled();
    expect(screen.getByTestId("recall-17")).not.toBeDisabled();
  });
});
