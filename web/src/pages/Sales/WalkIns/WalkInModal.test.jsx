import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../../../test/renderWithProviders";
import { BRANCHES, mockShop, modelRow, walkInRow } from "../../../test/shopMocks";
import useAuthStore from "../../../stores/useAuthStore";
import WalkInModal, { storesOf, newClientKey, fromLead } from "./WalkInModal";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

vi.mock("../../../components/ui/DateField", () => import("../../../test/DateFieldStub"));

const RETURNING = {
  Mobile: "9810823710", Visits: 2, LastVisitAt: "2026-11-28T17:00:00", LastVisitBranchId: 25, LastVisitBranchName: "Rohini",
  LastOutcome: "considering", LastServedByName: "Rohit Sharma", OpenLeadId: 88, OpenLeadName: "Harjeet Kaur", OpenLeadStatus: "Open",
  OpenLeadOwnerId: 17, OpenLeadOwnerName: "Rohit Sharma", OpenLeadHidden: 0, CustomerId: null, CustomerName: null, PhoneMark: "caution", PhoneMarkNote: "Speaks Punjabi",
};

// 176: the number, then what happened; name and PIN only show (and are needed) for a non-browsing outcome.
const fillBasics = async (user, { mobile = "9810823710", outcome = "considering", name = "Harjeet Kaur", pin = "110085" } = {}) => {
  await user.type(screen.getByLabelText(/^Mobile/), mobile);
  await user.click(screen.getByTestId(`outcome-${outcome}`));
  if (outcome === "browsing") return;
  if (name) await user.type(screen.getByLabelText(/^Name/), name);
  if (pin) await user.type(screen.getByLabelText(/^PIN code/), pin);
};

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true, token: null, user: { UserId: 1, BranchId: 25 }, access: { isAdmin: false, modules: { leads: { view: true, add: true } } } });
});

describe("WalkInModal", () => {
  it("logs a considering walk-in at the home showroom with categories, model, brand and budget", async () => {
    const cap = mockShop();
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user);
    await user.click(await screen.findByTestId("cat-31"));
    await user.type(screen.getByTestId("walkin-model-input"), "ua55");
    await user.click(await screen.findByTestId("model-option-7"));
    expect(screen.getByTestId("walkin-brand-input")).toHaveValue("Samsung");
    await user.type(screen.getByLabelText(/^Budget/), "45000");
    await user.click(screen.getByTestId("outcome-considering"));
    expect(screen.queryByLabelText(/^Bill amount/)).toBeNull();
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.saveWalkIn).toEqual({
      Id: 0, BranchId: 25, Mobile: "9810823710", Name: "Harjeet Kaur", Pincode: "110085", CategoryIds: [31], ProductId: 7, BrandId: 90,
      Budget: 45000, Outcome: "considering", SoldProductId: null, BillAmount: null, BillNo: null, ServedBy: null, Note: null,
      WaOptIn: false, FollowUpAt: null, LeadId: null, ClientKey: expect.stringMatching(UUID),
    });
  });

  it("167 F2: a retried save sends the same ClientKey; a new form gets a new one", async () => {
    const cap = mockShop({ fail: { saveWalkIn: (b, n) => (n === 1 ? { message: "Network Error", status: 503 } : null) } });
    const onClose = vi.fn();
    const user = userEvent.setup();
    const first = renderWithProviders(<WalkInModal open onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { outcome: "browsing" });
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByTestId("walkin-error")).toBeInTheDocument();
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [a, b] = cap.calls.saveWalkIn.map((x) => x.ClientKey);
    expect(a).toMatch(UUID);
    expect(b).toBe(a);
    first.unmount();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { outcome: "browsing" });
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.calls.saveWalkIn).toHaveLength(3));
    expect(cap.calls.saveWalkIn[2].ClientKey).toMatch(UUID);
    expect(cap.calls.saveWalkIn[2].ClientKey).not.toBe(a);
  });

  it("newClientKey falls back to getRandomValues outside a secure context", () => {
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const k = newClientKey();
      expect(k).toMatch(UUID);
      expect(newClientKey()).not.toBe(k);
    } finally {
      delete globalThis.crypto.randomUUID;
    }
    expect(typeof globalThis.crypto.randomUUID).toBe("function");
  });

  it("bill fields appear only on Purchased, and the bill amount is required", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await fillBasics(user, { outcome: "browsing" });
    expect(screen.queryByLabelText(/^Bill amount/)).toBeNull();
    expect(screen.queryByLabelText(/^Name/)).toBeNull();   // browsing asks for nothing more
    await user.click(screen.getByTestId("outcome-purchased"));
    await user.type(screen.getByLabelText(/^Name/), "Harjeet Kaur");
    await user.type(screen.getByLabelText(/^PIN code/), "110085");
    expect(screen.getByLabelText(/^Bill amount/)).toBeInTheDocument();
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByText("Enter the bill amount")).toBeInTheDocument();
    expect(cap.saveWalkIn).toBeUndefined();
    await user.type(screen.getByLabelText(/^Bill amount/), "41990");
    await user.type(screen.getByLabelText(/^Bill no/), "R-1021");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Outcome: "purchased", BillAmount: 41990, BillNo: "R-1021", SoldProductId: null }));
  });

  it("a follow-up needs a date and sends it with the time", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await fillBasics(user);
    expect(screen.queryByTestId("walkin-followdate")).toBeNull();
    await user.click(screen.getByTestId("outcome-followup"));
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByText("Pick when to follow up")).toBeInTheDocument();
    await user.type(screen.getByTestId("walkin-followdate"), "2026-12-05");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Outcome: "followup", FollowUpAt: "2026-12-05T00:00" }));
  });

  it("checks mobile, name, PIN and outcome before saving", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await user.type(screen.getByLabelText(/^Mobile/), "98108");
    await user.click(screen.getByTestId("walkin-save"));
    for (const t of ["Enter a 10-digit mobile number", "Pick what happened"]) expect(await screen.findByText(t)).toBeInTheDocument();
    await user.click(screen.getByTestId("outcome-considering"));
    await user.type(screen.getByLabelText(/^PIN code/), "0123");
    await user.type(screen.getByLabelText(/^Budget/), "-5");
    await user.click(screen.getByTestId("walkin-save"));
    for (const t of ["Enter a 10-digit mobile number", "Name is required", "PIN code must be 6 digits", "Budget cannot be negative"]) {
      expect(await screen.findByText(t)).toBeInTheDocument();
    }
    expect(cap.saveWalkIn).toBeUndefined();
  });

  it("returning strip offers the open lead; linking it and buying converts the lead first", async () => {
    const cap = mockShop({ returning: RETURNING });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.type(screen.getByLabelText(/^Mobile/), "9810823710");
    const strip = await screen.findByTestId("returning-strip");
    expect(cap.returning).toEqual({ Mobile: "9810823710", BranchId: 25 });
    expect(strip).toHaveTextContent("2 earlier visits · last 28-11-2026 17:00 at Rohini (Considering) with Rohit Sharma");
    expect(strip).toHaveTextContent("Open lead: Harjeet Kaur · Open · with Rohit Sharma");
    expect(within(strip).getByText("Call with caution")).toBeInTheDocument();
    await user.click(screen.getByTestId("outcome-purchased"));
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Harjeet Kaur");
    await user.click(screen.getByTestId("link-lead"));
    expect(screen.getByTestId("link-lead")).toHaveTextContent("Linked to this lead");
    await user.type(screen.getByLabelText(/^PIN code/), "110085");
    await user.type(screen.getByLabelText(/^Bill amount/), "41990");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ LeadId: 88, Outcome: "purchased" }));
    expect(cap.convertLead).toEqual({ LeadId: 88, WonValue: 41990, Remarks: "Bought at the showroom", QuotationId: null });
  });

  it("regression: a brand-new number (server row with no history) shows no returning strip", async () => {
    const cap = mockShop({ returning: { ...RETURNING, Visits: 0, LastVisitAt: null, OpenLeadId: null, OpenLeadHidden: 0, CustomerId: null, CustomerName: null, PhoneMark: null, LastName: null } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.type(screen.getByLabelText(/^Mobile/), "9300000001");
    await waitFor(() => expect(cap.returning).toEqual({ Mobile: "9300000001", BranchId: 25 }));
    expect(screen.queryByTestId("returning-strip")).toBeNull();
  });

  it("a number whose only history is someone else's hidden open lead still shows the strip", async () => {
    mockShop({ returning: { ...RETURNING, Visits: 0, OpenLeadId: null, OpenLeadHidden: 1, CustomerId: null, CustomerName: null, PhoneMark: null } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.type(screen.getByLabelText(/^Mobile/), "9300000002");
    expect(await screen.findByTestId("returning-strip")).toHaveTextContent("Someone else at this showroom has an open lead");
  });

  it("regression: a save that fails after the convert does not convert the lead again on retry", async () => {
    const cap = mockShop({ returning: RETURNING, fail: { saveWalkIn: (b, n) => (n === 1 ? { message: "Network Error", status: 503 } : null) } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { name: "", outcome: "purchased" });
    await user.click(await screen.findByTestId("link-lead"));
    await user.type(screen.getByLabelText(/^Bill amount/), "41990");
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByTestId("walkin-error")).toBeInTheDocument();
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.calls.saveWalkIn).toHaveLength(2));
    expect(cap.calls.convertLead).toHaveLength(1);
  });

  it("a refused convert stops before the walk-in is saved", async () => {
    const cap = mockShop({ returning: RETURNING, fail: { convertLead: "Lead not found" } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { name: "", outcome: "purchased" });
    await user.click(await screen.findByTestId("link-lead"));
    await user.type(screen.getByLabelText(/^Bill amount/), "100");
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByTestId("walkin-error")).toHaveTextContent("Lead not found");
    expect(cap.saveWalkIn).toBeUndefined();
  });

  it("a hidden open lead and a customer are named; browsing cannot link", async () => {
    mockShop({ returning: { ...RETURNING, Visits: 0, OpenLeadId: null, OpenLeadName: null, OpenLeadOwnerName: null, OpenLeadHidden: 1, CustomerName: "H. Kaur", PhoneMark: "dnc", PhoneMarkNote: null } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.type(screen.getByLabelText(/^Mobile/), "9810823710");
    const strip = await screen.findByTestId("returning-strip");
    expect(strip).toHaveTextContent("Customer: H. Kaur");
    expect(strip).toHaveTextContent("Someone else at this showroom has an open lead");
    expect(within(strip).getByText("Do not call")).toBeInTheDocument();
    await user.click(screen.getByTestId("outcome-considering"));
    expect(screen.getByLabelText(/^Name/)).toHaveValue("H. Kaur");
    // absent LastPincode (167 not applied) leaves PIN empty
    expect(screen.getByLabelText(/^PIN code/)).toHaveValue("");
  });

  it("a returning number with only a past walk-in fills an empty Name and PIN from LastName / LastPincode, editable", async () => {
    const cap = mockShop({ returning: { ...RETURNING, OpenLeadId: null, OpenLeadName: null, OpenLeadOwnerName: null, LastName: "Gurpreet Singh", LastPincode: "110085" } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.type(screen.getByLabelText(/^Mobile/), "9810823710");
    await screen.findByTestId("returning-strip");
    await user.click(screen.getByTestId("outcome-considering"));
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Gurpreet Singh");
    expect(screen.getByLabelText(/^PIN code/)).toHaveValue("110085");
    await user.clear(screen.getByLabelText(/^PIN code/));
    await user.type(screen.getByLabelText(/^PIN code/), "110034");
    await user.click(screen.getByTestId("outcome-browsing"));
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Name: "Gurpreet Singh", Pincode: "110034" }));
  });

  it("a typed PIN is kept when the returning record brings another", async () => {
    mockShop({ returning: { ...RETURNING, LastName: "Someone Else", LastPincode: "110001" } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.click(screen.getByTestId("outcome-considering"));
    await user.type(screen.getByLabelText(/^PIN code/), "110085");
    await user.type(screen.getByLabelText(/^Mobile/), "9810823710");
    await screen.findByTestId("returning-strip");
    expect(screen.getByLabelText(/^PIN code/)).toHaveValue("110085");
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Harjeet Kaur");
  });

  it("offers only the showrooms the caller works with (sp_WalkInToday's rows); an edit keeps its own", async () => {
    mockShop({ today: { totals: null, stores: [{ BranchId: 25, BranchName: "Rohini" }] } });
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await user.click(screen.getByTestId("walkin-store-input"));
    await waitFor(async () => expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Rohini"]));
    unmount();
    renderWithProviders(<WalkInModal open onClose={() => {}} walkIn={walkInRow({ BranchId: 21, BranchName: "Pitampura" })} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Pitampura"));
  });

  it("shows the server's sentence in the form", async () => {
    mockShop({ fail: { saveWalkIn: { message: "You cannot log walk-ins for this showroom", status: 403 } } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { outcome: "browsing" });
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByTestId("walkin-error")).toHaveTextContent("You cannot log walk-ins for this showroom");
  });

  it("edits: the store is fixed, a walk-in that made a lead keeps its outcome, and it can be voided", async () => {
    const cap = mockShop();
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={onClose} walkIn={walkInRow({ ServedBy: 17 })} />);
    expect(screen.getByTestId("walkin-store-input")).toBeDisabled();
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Harjeet Kaur");
    expect(screen.getByTestId("walkin-model-input")).toHaveValue('UA55DU7700 — Samsung 55" Crystal 4K');
    expect(screen.getByTestId("outcome-purchased")).toBeDisabled();
    expect(screen.getByText(/already made a lead or a bill/)).toBeInTheDocument();
    expect(await screen.findByTestId("walkin-servedby-input")).toHaveValue("Rohit Sharma");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Id: 501, Outcome: "considering", CategoryIds: [31], ServedBy: 17, LeadId: null, ClientKey: null }));
    expect(cap.returning).toBeUndefined();
    await user.click(screen.getByTestId("walkin-void"));
    await user.click(screen.getByTestId("walkin-void-confirm"));
    await waitFor(() => expect(cap.saveWalkIn).toEqual({ Id: 501, Void: true }));
  });

  it("a refused void stays in the form", async () => {
    mockShop({ fail: { saveWalkIn: { message: "You can change only today's walk-ins you logged", status: 403 } } });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} walkIn={walkInRow({ LeadId: null, Outcome: "browsing" })} />);
    expect(screen.getByTestId("outcome-purchased")).not.toBeDisabled();
    await user.click(screen.getByTestId("walkin-void"));
    await user.click(screen.getByTestId("walkin-void-confirm"));
    expect(await screen.findByTestId("walkin-error")).toHaveTextContent("You can change only today's walk-ins you logged");
  });

  it("an edit that turns browsing into a follow-up asks for the date", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} walkIn={walkInRow({ LeadId: null, Outcome: "browsing" })} />);
    await user.click(screen.getByTestId("outcome-followup"));
    await user.click(screen.getByTestId("walkin-save"));
    expect(await screen.findByText("Pick when to follow up")).toBeInTheDocument();
    await user.type(screen.getByTestId("walkin-followdate"), "2026-12-09");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Id: 501, Outcome: "followup", FollowUpAt: "2026-12-09T00:00" }));
  });

  it("picks a salesperson of the showroom", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await fillBasics(user);
    await user.click(await screen.findByTestId("walkin-servedby-input"));
    await user.click(await screen.findByRole("option", { name: "Rohit Sharma" }));
    await user.click(screen.getByTestId("outcome-browsing"));
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ ServedBy: 17 }));
  });

  it("176: browsing needs only the number: no name or PIN asked for, both sent as null", async () => {
    const cap = mockShop({ branches: BRANCHES.map((b) => (b.Id === "25" ? { ...b, Pincode: "110085" } : b)) });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { outcome: "browsing" });
    expect(screen.queryByLabelText(/^PIN code/)).toBeNull();
    expect(screen.queryByTestId("walkin-model-input")).toBeNull();
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Outcome: "browsing", Mobile: "9810823710", Name: null, Pincode: null }));
  });

  it("176: the PIN shows the showroom's own until typed over, and is sent", async () => {
    const cap = mockShop({ branches: BRANCHES.map((b) => (b.Id === "25" ? { ...b, Pincode: "110085" } : b)) });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { pin: "" });
    expect(screen.getByLabelText(/^PIN code/)).toHaveValue("110085");
    expect(screen.getByText("The showroom's PIN; type the customer's if different")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^PIN code/));
    await user.type(screen.getByLabelText(/^PIN code/), "110034");
    expect(screen.queryByText("The showroom's PIN; type the customer's if different")).toBeNull();
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Pincode: "110034" }));
  });

  it("176: the showroom's PIN is what a non-browsing walk-in sends when nobody types one", async () => {
    const cap = mockShop({ branches: BRANCHES.map((b) => (b.Id === "25" ? { ...b, Pincode: "110085" } : b)) });
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("walkin-store-input")).toHaveValue("Rohini"));
    await fillBasics(user, { pin: "" });
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Pincode: "110085", Name: "Harjeet Kaur" }));
  });

  it("176: picking a model ticks its category; opening with a model (Price & stock) fills model, brand and category", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<WalkInModal open onClose={() => {}} />);
    await fillBasics(user);
    await user.type(screen.getByTestId("walkin-model-input"), "ua55");
    await user.click(await screen.findByTestId("model-option-7"));
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ CategoryIds: [31], ProductId: 7 }));
    unmount();
    renderWithProviders(<WalkInModal open onClose={() => {}} model={modelRow()} />);
    await user.click(screen.getByTestId("outcome-considering"));
    expect(screen.getByTestId("walkin-model-input")).toHaveValue('UA55DU7700 — Samsung 55" Crystal 4K');
    expect(screen.getByTestId("walkin-brand-input")).toHaveValue("Samsung");
    await user.type(screen.getByLabelText(/^Mobile/), "9810823711");
    await user.type(screen.getByLabelText(/^Name/), "Asha");
    await user.type(screen.getByLabelText(/^PIN code/), "110085");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.calls.saveWalkIn).toHaveLength(2));
    expect(cap.calls.saveWalkIn[1]).toMatchObject({ CategoryIds: [31], ProductId: 7, BrandId: 90 });
  });

  it("176: an anonymous browser (+1 browser) edits without a number and reads as such", async () => {
    const cap = mockShop();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={() => {}} walkIn={walkInRow({ Mobile: null, Name: null, Pincode: null, Outcome: "browsing", LeadId: null, CategoryIdsJson: null })} />);
    expect(screen.getByText(/Browser \(no details\)/)).toBeInTheDocument();
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(cap.saveWalkIn).toMatchObject({ Id: 501, Mobile: null, Name: null, Pincode: null, Outcome: "browsing" }));
  });

  it("storesOf keeps active showrooms only", () => {
    expect(storesOf([{ Id: "1", Kind: "office", BranchName: "HO" }, { Id: "25", Kind: "store", BranchName: "Rohini" }, { Id: "26", Kind: "store", BranchName: "Old", IsActive: false }]))
      .toEqual([{ value: 25, label: "Rohini", ParentId: undefined, Pincode: null }]);
    expect(storesOf()).toEqual([]);
  });
});

describe("WalkInModal — Bought from a lead (177)", () => {
  const LEAD = { Id: 88, Name: "Harjeet Kaur", MobileNo: "9810823710", Pincode: "110085", BranchId: 21, ProductId: 7, ProductName: "Samsung 55\" Crystal 4K", OwnerName: "Rohit Sharma" };

  it("opens as Purchased on the lead, filled, and saving converts the lead then logs the bill on it", async () => {
    const cap = mockShop({ lead: LEAD, returning: RETURNING });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={onClose} fromLeadId={88} />);
    expect(await screen.findByText("Bought — log the sale")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Mobile/)).toHaveValue("9810823710"));
    expect(screen.getByLabelText(/^Mobile/)).toBeDisabled();
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Harjeet Kaur");
    expect(screen.getByTestId("walkin-store-input")).toHaveValue("Pitampura");
    expect(screen.getByTestId("outcome-purchased")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("bought-lead")).toHaveTextContent("Lead: Harjeet Kaur · with Rohit Sharma");
    expect(screen.queryByTestId("returning-strip")).toBeNull();
    await user.type(screen.getByLabelText(/^Bill amount/), "41990");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.convertLead).toEqual({ LeadId: 88, WonValue: 41990, Remarks: "Bought at the showroom", QuotationId: null });
    expect(cap.saveWalkIn).toMatchObject({ BranchId: 21, Mobile: "9810823710", Name: "Harjeet Kaur", Pincode: "110085", ProductId: 7, Outcome: "purchased", SoldProductId: 7, BillAmount: 41990, LeadId: 88 });
    expect(cap.calls.returning).toBeUndefined();
  });

  it("the lead's model comes from the price list and ticks its category (final pass: TV stayed unticked)", async () => {
    const cap = mockShop({ lead: LEAD, models: [modelRow({ ProductId: 99, Code: "OTHER", CategoryId: 32 }), modelRow()] });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WalkInModal open onClose={onClose} fromLeadId={88} />);
    await waitFor(() => expect(screen.getByTestId("walkin-brand-input")).toHaveValue("Samsung"));
    expect(cap.lookup).toMatchObject({ Q: LEAD.ProductName });
    await user.type(screen.getByLabelText(/^Bill amount/), "41990");
    await user.click(screen.getByTestId("walkin-save"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cap.saveWalkIn).toMatchObject({ CategoryIds: [31], ProductId: 7, BrandId: 90 });
  });

  it("fromLead keeps the home showroom when the lead's office is not a store, and drops a bad PIN", () => {
    const stores = [{ value: 25, label: "Rohini" }];
    expect(fromLead({ ...LEAD, BranchId: 1, Pincode: "12", ProductId: null }, stores)).toEqual({
      Mobile: "9810823710", Name: "Harjeet Kaur", Pincode: null, product: null, Outcome: "purchased", LeadId: 88,
    });
    expect(fromLead({ Id: 5, BranchId: "25" }, stores)).toMatchObject({ Mobile: "", Name: "", BranchId: 25 });
  });
});
