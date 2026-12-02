import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { fetchLookups } from "../../api/configQueries";
import { convertLead, fetchLeadDetail } from "../../api/leadQueries";
import { lookupModel } from "../../api/productQueries";
import { QueryClient } from "@tanstack/react-query";
import { fetchAssignableUsers, fetchBranches } from "../../api/userQueries";
import { fetchReturning, fetchWalkInToday, saveWalkIn } from "../../api/walkInQueries";
import type { Access, AssignableUser, Lookup, WalkInReturning } from "../../types/api";
import { envelope, lead, localDay, modelHit, serverError } from "../../test/fixtures";
import { fakeNow } from "../../test/pickers";
import { makeNavigation, makeRoute, renderWithProviders, seedAuth } from "../../test/renderWithProviders";
import { MY_COMMISSION_QUERY, monthStart } from "../commission/commissionHelpers";
import WalkInFormScreen from "./WalkInFormScreen";

jest.mock("../../api/configQueries");
jest.mock("../../api/leadQueries");
jest.mock("../../api/productQueries");
jest.mock("../../api/userQueries");
jest.mock("../../api/walkInQueries");

const lk = (Id: number, Kind: string, Value: string): Lookup => ({ Id, CompId: 1, Kind, Value, Code: null, SortOrder: Id, IsActive: true });
const person = (Id: number, FullName: string, BranchId = 4): AssignableUser => ({
  Id, FullName, Avatar: null, JobTitle: null, BranchId, BranchName: null, ReportsTo: null,
});
const grant = (add: boolean): Partial<Access> => ({ modules: { leads: { view: true, add, edit: false, delete: false, reach: "Own" } } });
const BACK: WalkInReturning = {
  Mobile: "9825012345", Visits: 2, LastVisitAt: "2026-11-28T18:00:00", LastVisitBranchName: "EP Model Town", LastOutcome: "considering",
  LastServedByName: "Priya", OpenLeadId: 77, OpenLeadName: "Meera Joshi", OpenLeadStatus: "Hot", OpenLeadOwnerName: "Priya",
  OpenLeadHidden: false, CustomerId: null, CustomerName: null, PhoneMark: null, PhoneMarkNote: null,
};

const BASE = {
  BranchId: 4, Mobile: "9825012345", Name: "Meera Joshi", Pincode: "110052", CategoryIds: [], ProductId: null, BrandId: null,
  Budget: null, Outcome: null, SoldProductId: null, BillAmount: null, BillNo: null, ServedBy: null, Note: null, WaOptIn: false, FollowUpAt: null, LeadId: null,
  ClientKey: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
};

const mount = (navigation = makeNavigation<"WalkInForm">()) =>
  renderWithProviders(<WalkInFormScreen navigation={navigation} route={makeRoute("WalkInForm", undefined)} />);

// 176: the number, then what happened; name and PIN follow only for a non-browsing outcome.
const fillBasics = async (outcome = "Purchased") => {
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "+91 98250 12345");
  await fireEvent.press(screen.getByText(outcome));
  if (outcome === "Just browsing") return;
  await fireEvent.changeText(screen.getByPlaceholderText("Customer's name"), "Meera Joshi");
  await fireEvent.changeText(screen.getByPlaceholderText("6 digits"), "110052");
};
const BROWSING = { Outcome: "browsing", Name: null, Pincode: null };
const save = () => fireEvent.press(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  seedAuth({ UserId: 42, BranchId: 4, access: grant(true) });
  jest.mocked(fetchBranches).mockResolvedValue([
    { Id: 1, BranchName: "Head office", Kind: "office" },
    { Id: 4, BranchName: "EP Model Town", Kind: "store" },
    { Id: 5, BranchName: "EP Pitampura", Kind: "store" },
  ]);
  jest.mocked(fetchLookups).mockImplementation(async ({ Kind }) =>
    Kind === "product_category" ? [lk(7, Kind, "TV"), lk(8, Kind, "AC")] : Kind === "brand" ? [lk(2, Kind, "Samsung")] : [],
  );
  jest.mocked(fetchAssignableUsers).mockResolvedValue([person(42, "Priya Shah")]);
  jest.mocked(fetchReturning).mockResolvedValue(null);
  jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: null, stores: [] });
  jest.mocked(lookupModel).mockResolvedValue([modelHit()]);
  jest.mocked(saveWalkIn).mockResolvedValue(envelope({ Id: 9, LeadId: null, CustomerId: 5 }, { message: "Walk-in saved and bill recorded" }));
  jest.mocked(convertLead).mockResolvedValue(envelope(null));
});

it("is not offered without the leads add right", async () => {
  seedAuth({ UserId: 42, access: grant(false) });
  await mount();
  expect(await screen.findByText("You can't log walk-ins")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("purchased: home showroom, chips, looked-up model and bill go out; the server's sentence toasts and the form closes", async () => {
  const navigation = makeNavigation<"WalkInForm">();
  await mount(navigation);
  expect(await screen.findAllByText("EP Model Town")).not.toHaveLength(0);
  expect(screen.queryByPlaceholderText("Customer's name")).toBeNull();   // nothing but the number until what happened
  await fillBasics();
  await fireEvent.press(await screen.findByLabelText("TV"));
  // Purchased shows Model and Product bought; the first is the model looked at.
  await fireEvent.changeText(screen.getAllByPlaceholderText("Type a model number")[0]!, "ua55");
  await fireEvent.press(await screen.findByText("UA55DU7700"));
  await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "47,990");
  await fireEvent.changeText(screen.getByPlaceholderText("Optional"), "B-118");
  await save();
  await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  expect(saveWalkIn).toHaveBeenCalledWith({
    ...BASE, CategoryIds: [7], ProductId: 1, BrandId: 2, Outcome: "purchased", BillAmount: 47990, BillNo: "B-118",
  });
  expect(convertLead).not.toHaveBeenCalled();
  expect(await screen.findByText("Walk-in saved and bill recorded")).toBeOnTheScreen();
});

it("regression: a saved walk-in marks Home's 'Commission this month' stale, so the card refetches", async () => {
  const navigation = makeNavigation<"WalkInForm">();
  const { queryClient } = await mount(navigation);
  const invalidate = jest.spyOn(queryClient, "invalidateQueries");
  await fillBasics();
  await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "47,990");
  await save();
  await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  // The prefix covers this month's key, whatever month the card asks for.
  const covers = invalidate.mock.calls.some(([f]) => JSON.stringify(MY_COMMISSION_QUERY(monthStart())).startsWith(JSON.stringify(f?.queryKey).slice(0, -1)));
  expect(covers).toBe(true);
});

afterEach(() => jest.useRealTimers());

it("[M12] follow-up booked: a quick chip carries the next half hour (10:00–20:00), never midnight; no bill fields", async () => {
  fakeNow(new Date(2026, 11, 2, 14, 10));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics("Follow-up booked");
  expect(screen.queryByPlaceholderText("Bill total")).toBeNull();
  await fireEvent.press(screen.getByText("Tomorrow"));
  await fireEvent.changeText(screen.getByPlaceholderText("Their budget"), "60000");
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalled());
  expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "followup", Budget: 60000, FollowUpAt: `${localDay(1, new Date(2026, 11, 2))}T14:30` });
});

it("[M12] 'Today' after 20:00 becomes tomorrow at 11:00", async () => {
  fakeNow(new Date(2026, 11, 2, 20, 40));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics("Follow-up booked");
  await fireEvent.press(screen.getByText("Today"));
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "followup", FollowUpAt: "2026-12-03T11:00" }));
});

it("[M9] 'OK to message on WhatsApp' goes out as WaOptIn", async () => {
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics("Just browsing");
  await fireEvent.press(screen.getByLabelText("OK to message on WhatsApp"));
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, ...BROWSING, WaOptIn: true }));
});

describe("[M10] leaving with something entered", () => {
  const leave = async (navigation: ReturnType<typeof makeNavigation<"WalkInForm">>) => {
    const action = { type: "GO_BACK" };
    const e = { preventDefault: jest.fn(), data: { action } };
    const calls = navigation.addListener.mock.calls.filter(([name]) => name === "beforeRemove");
    await act(async () => calls.at(-1)![1](e));
    return e;
  };

  it("untouched: leaves without asking", async () => {
    const navigation = makeNavigation<"WalkInForm">();
    await mount(navigation);
    await screen.findAllByText("EP Model Town");
    expect((await leave(navigation)).preventDefault).not.toHaveBeenCalled();
  });

  it("typed into: asks; Keep editing stays, Discard leaves", async () => {
    const navigation = makeNavigation<"WalkInForm">();
    await mount(navigation);
    await screen.findAllByText("EP Model Town");
    await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "98");
    const e = await leave(navigation);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(await screen.findByText("Discard this walk-in?")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("Keep editing"));
    await waitFor(() => expect(screen.queryByText("Discard this walk-in?")).toBeNull());
    expect(navigation.dispatch).not.toHaveBeenCalled();
    await leave(navigation);
    await fireEvent.press(await screen.findByText("Discard"));
    expect(navigation.dispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
  });

  it("after a successful save: leaves without asking", async () => {
    const navigation = makeNavigation<"WalkInForm">();
    await mount(navigation);
    await screen.findAllByText("EP Model Town");
    await fillBasics("Just browsing");
    await save();
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect((await leave(navigation)).preventDefault).not.toHaveBeenCalled();
  });
});

it("shows the server's refusal as it comes and stays open", async () => {
  jest.mocked(saveWalkIn).mockRejectedValue(serverError(400, "PIN code must be 6 digits"));
  const navigation = makeNavigation<"WalkInForm">();
  await mount(navigation);
  await screen.findAllByText("EP Model Town");
  await fillBasics("Considering");
  await save();
  expect(await screen.findAllByText("PIN code must be 6 digits")).not.toHaveLength(0);
  expect(navigation.goBack).not.toHaveBeenCalled();
});

it("a refused reply (success false) is shown too", async () => {
  jest.mocked(saveWalkIn).mockResolvedValue(envelope({ Id: 0, LeadId: null, CustomerId: null }, { success: false, message: "Pick what happened" }));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
  await save();
  expect(await screen.findAllByText("Pick what happened")).not.toHaveLength(0);
});

it("returning customer: the strip shows, and Purchased converts the open lead once, then logs on it", async () => {
  jest.mocked(fetchReturning).mockResolvedValue(BACK);
  jest.mocked(saveWalkIn).mockRejectedValueOnce(serverError(500, "Server busy"));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics();
  expect(await screen.findByText(/^Visited 2 times · last .* at EP Model Town · Considering$/)).toBeOnTheScreen();
  expect(fetchReturning).toHaveBeenCalledWith({ Mobile: "9825012345", BranchId: 4 });
  expect(screen.getByText("Log against open lead Meera Joshi (Hot) · Priya")).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "48000");
  await save();
  expect(await screen.findAllByText("Server busy")).not.toHaveLength(0);
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledTimes(2));
  expect(convertLead).toHaveBeenCalledTimes(1);
  expect(convertLead).toHaveBeenCalledWith({ LeadId: 77, WonValue: 48000 });
  expect(saveWalkIn).toHaveBeenLastCalledWith({ ...BASE, Outcome: "purchased", BillAmount: 48000, LeadId: 77 });
  // 167 F2: the retry carries the first try's key, so a save whose answer was lost is not logged twice.
  const keys = jest.mocked(saveWalkIn).mock.calls.map(([p]) => p.ClientKey);
  expect(keys[1]).toBe(keys[0]);
});

it("167 F2: a new form after a successful save gets a new ClientKey", async () => {
  const first = await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics("Just browsing");
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledTimes(1));
  await first.unmount();
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics("Just browsing");
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledTimes(2));
  const [a, b] = jest.mocked(saveWalkIn).mock.calls.map(([p]) => p.ClientKey);
  expect(b).not.toBe(a);
});

it("[M11] a returning number fills an empty Name with the known one, as a real value; a typed name is kept", async () => {
  jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, CustomerName: "Meera J" });
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
  await fireEvent.press(screen.getByText("Considering"));
  expect(await screen.findByDisplayValue("Meera J")).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByDisplayValue("Meera J"), "Meera Joshi");
  expect(screen.getByDisplayValue("Meera Joshi")).toBeOnTheScreen();
});

it("a returning number with only a past walk-in fills an empty Name and PIN from LastName / LastPincode; a typed PIN is kept", async () => {
  jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, OpenLeadId: null, OpenLeadName: null, LastName: "Ravi Kumar", LastPincode: "110034" });
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
  await fireEvent.press(screen.getByText("Considering"));
  expect(await screen.findByDisplayValue("Ravi Kumar")).toBeOnTheScreen();
  expect(screen.getByPlaceholderText("6 digits").props.value).toBe("110034");
  await fireEvent.changeText(screen.getByPlaceholderText("6 digits"), "110052");
  expect(screen.getByPlaceholderText("6 digits").props.value).toBe("110052");
});

it("absent LastPincode leaves PIN empty", async () => {
  jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, CustomerName: "Meera J" });
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
  await fireEvent.press(screen.getByText("Considering"));
  expect(await screen.findByDisplayValue("Meera J")).toBeOnTheScreen();
  expect(screen.getByPlaceholderText("6 digits").props.value).toBe("");
});

it("a PIN typed before the number is not replaced by LastPincode", async () => {
  jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, LastPincode: "110001" });
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.press(screen.getByText("Considering"));
  await fireEvent.changeText(screen.getByPlaceholderText("6 digits"), "110052");
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
  expect(await screen.findByDisplayValue("Meera Joshi")).toBeOnTheScreen();
  expect(screen.getByPlaceholderText("6 digits").props.value).toBe("110052");
});

it("unticking the open lead makes a new one; a failed convert stops the save", async () => {
  jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, Visits: 0, LastVisitAt: null, LastOutcome: null, CustomerName: "Meera J", PhoneMark: "dnc", PhoneMarkNote: "asked" });
  jest.mocked(convertLead).mockResolvedValue(envelope(null, { success: false, message: "Lead not found" }));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics();
  expect(await screen.findByText("Returning customer · customer: Meera J · marked dnc (asked)")).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "100");
  await save();
  expect(await screen.findAllByText("Lead not found")).not.toHaveLength(0);
  expect(saveWalkIn).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText("Log against the open lead"));
  await fireEvent.press(screen.getByText("Considering"));
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "considering" }));
});

it("a manager may credit a salesperson of the showroom, and pick another showroom", async () => {
  jest.mocked(fetchAssignableUsers).mockResolvedValue([person(42, "Priya Shah"), person(9, "Asha Rao"), person(11, "Ravi", 5)]);
  jest.mocked(saveWalkIn).mockResolvedValue(envelope({ Id: 9, LeadId: 31, CustomerId: null }, { message: "" }));
  await mount();
  expect(await screen.findByText("Served by")).toBeOnTheScreen();
  await fireEvent.press(screen.getAllByText("Asha Rao").at(-1)!);
  await fillBasics("Just browsing");
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, ...BROWSING, ServedBy: 9 }));
  expect(await screen.findByText("Walk-in saved")).toBeOnTheScreen();
  await fireEvent.press(screen.getAllByText("EP Pitampura").at(-1)!);
  expect(screen.queryByText("Asha Rao")).toBeNull();
});

it("a picked model can be cleared; Product bought defaults to it", async () => {
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.press(screen.getByText("Purchased"));
  await fireEvent.changeText(screen.getAllByPlaceholderText("Type a model number")[0]!, "ua55");
  await fireEvent.press(await screen.findByText("UA55DU7700"));
  expect(screen.getByPlaceholderText("Same as UA55DU7700")).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText("Clear model"));
  expect(screen.getAllByPlaceholderText("Type a model number")).toHaveLength(2);
});

it("offers only the showrooms this person works with (sp_WalkInToday's rows)", async () => {
  seedAuth({ UserId: 42, BranchId: 1, access: grant(true) });
  jest.mocked(fetchWalkInToday).mockResolvedValue({ totals: null, stores: [{ BranchId: 5, BranchName: "EP Pitampura", WalkIns: 0, DoorCount: null } as never] });
  await mount();
  // the only showroom of their own is picked for them; the other is not offered
  expect((await screen.findAllByText("EP Pitampura")).length).toBeGreaterThan(0);
  expect(screen.queryByText("EP Model Town")).toBeNull();
});

describe("176: fast walk-ins", () => {
  it("browsing needs only the number: no name or PIN asked, both sent as null; no number is refused before the server", async () => {
    await mount();
    await screen.findAllByText("EP Model Town");
    await fireEvent.press(screen.getByText("Just browsing"));
    expect(screen.queryByPlaceholderText("Customer's name")).toBeNull();
    expect(screen.queryByPlaceholderText("6 digits")).toBeNull();
    await fireEvent.press(screen.getByTestId("walkin-save-bottom"));
    expect(await screen.findByText("Enter a 10-digit mobile number")).toBeOnTheScreen();
    expect(saveWalkIn).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
    await fireEvent.press(screen.getByTestId("walkin-save-bottom"));
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, ...BROWSING }));
  });

  it("the PIN shows the showroom's own until typed over; a non-browsing save sends it", async () => {
    jest.mocked(fetchBranches).mockResolvedValue([{ Id: 4, BranchName: "EP Model Town", Kind: "store", Pincode: "110009" }]);
    await mount();
    await screen.findAllByText("EP Model Town");
    await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
    await fireEvent.press(screen.getByText("Considering"));
    await fireEvent.changeText(screen.getByPlaceholderText("Customer's name"), "Meera Joshi");
    expect(screen.getByPlaceholderText("6 digits").props.value).toBe("110009");
    await save();
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "considering", Pincode: "110009" }));
  });

  it("a browsing save never sends the showroom's PIN", async () => {
    jest.mocked(fetchBranches).mockResolvedValue([{ Id: 4, BranchName: "EP Model Town", Kind: "store", Pincode: "110009" }]);
    await mount();
    await screen.findAllByText("EP Model Town");
    await fillBasics("Just browsing");
    await save();
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, ...BROWSING }));
  });

  it("picking a model ticks its category", async () => {
    await mount();
    await screen.findAllByText("EP Model Town");
    await fillBasics("Considering");
    await fireEvent.changeText(screen.getByPlaceholderText("Type a model number"), "ua55");
    await fireEvent.press(await screen.findByText("UA55DU7700"));
    expect(screen.getByLabelText("TV, selected")).toBeOnTheScreen();
    await save();
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "considering", CategoryIds: [7], ProductId: 1, BrandId: 2 }));
  });

  it("opened from Price & stock with a model: model, brand and category are filled, and leaving untouched does not ask", async () => {
    const navigation = makeNavigation<"WalkInForm">();
    await renderWithProviders(<WalkInFormScreen navigation={navigation} route={makeRoute("WalkInForm", { model: modelHit() })} />);
    await screen.findAllByText("EP Model Town");
    const calls = navigation.addListener.mock.calls.filter(([name]) => name === "beforeRemove");
    const e = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
    await act(async () => calls.at(-1)![1](e));
    expect(e.preventDefault).not.toHaveBeenCalled();
    await fillBasics("Considering");
    expect(screen.getByLabelText("TV, selected")).toBeOnTheScreen();
    expect(screen.getByText("UA55DU7700")).toBeOnTheScreen();
    await save();
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "considering", CategoryIds: [7], ProductId: 1, BrandId: 2 }));
  });

  it("regression: someone else's hidden open lead alone still shows the returning strip (as the web does)", async () => {
    jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, Visits: 0, LastVisitAt: null, LastOutcome: null, OpenLeadId: null, OpenLeadHidden: true });
    await mount();
    await screen.findAllByText("EP Model Town");
    await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "9825012345");
    expect(await screen.findByText("Returning customer · has an open lead with someone else")).toBeOnTheScreen();
  });

  it("a refused reply also toasts, and shows by the bottom Save", async () => {
    jest.mocked(saveWalkIn).mockResolvedValue(envelope({ Id: 0, LeadId: null, CustomerId: null }, { success: false, message: "Name is required" }));
    await mount();
    await screen.findAllByText("EP Model Town");
    await fillBasics("Considering");
    await fireEvent.press(screen.getByTestId("walkin-save-bottom"));
    expect(await screen.findAllByText("Name is required")).toHaveLength(2);
  });
});

describe("177: Bought on a lead", () => {
  const LEAD = lead({ Id: 77, Name: "Meera Joshi", MobileNo: "9825012345", Pincode: "110052", BranchId: 5, ProductId: 31, ProductName: "Samsung 55", OwnerName: "Priya" });
  const mountBought = (navigation = makeNavigation<"WalkInForm">()) =>
    renderWithProviders(<WalkInFormScreen navigation={navigation} route={makeRoute("WalkInForm", { leadId: 77 })} />);
  beforeEach(() => {
    jest.mocked(fetchLeadDetail).mockResolvedValue({ lead: LEAD, fields: [], activity: [], followups: [], assignments: [] });
  });

  it("opens as Purchased on the lead, filled, and converts it once before logging the bill on it", async () => {
    const navigation = makeNavigation<"WalkInForm">();
    await mountBought(navigation);
    expect(await screen.findByText("Bought — log the sale")).toBeOnTheScreen();
    expect(await screen.findByText(/Lead Meera Joshi · with Priya — saving marks it won/)).toBeOnTheScreen();
    expect(screen.getByPlaceholderText("10-digit mobile number").props.editable).toBe(false);
    await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "41990");
    await save();
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(convertLead).toHaveBeenCalledWith({ LeadId: 77, WonValue: 41990 });
    expect(jest.mocked(saveWalkIn).mock.calls[0]![0]).toMatchObject({
      BranchId: 5, Mobile: "9825012345", Name: "Meera Joshi", Pincode: "110052", ProductId: 31, Outcome: "purchased", BillAmount: 41990, LeadId: 77,
    });
    expect(fetchReturning).not.toHaveBeenCalled();
  });

  it("the lead it came from refreshes after the save (device: the lead still said New, its follow-up still open)", async () => {
    const spy = jest.spyOn(QueryClient.prototype, "invalidateQueries");
    const navigation = makeNavigation<"WalkInForm">();
    await mountBought(navigation);
    expect(await screen.findByText(/Lead Meera Joshi/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "41990");
    await save();
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    const keys = spy.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    expect(keys).toEqual(expect.arrayContaining(['["lead",77]', '["leads"]', '["followups"]']));
    spy.mockRestore();
  });

  it("the lead's model shows as the price list has it (code, price, stock here) and ticks its category (device: '0 here', TV unticked)", async () => {
    jest.mocked(lookupModel).mockResolvedValue([modelHit({ ProductId: 99, Code: "OTHER" }), modelHit({ ProductId: 31, Code: "QA55QN70", Name: "Samsung 55", HomeQty: 4 })]);
    await mountBought();
    expect(await screen.findByText("QA55QN70")).toBeOnTheScreen();
    expect(screen.getByText(/Samsung 55 · ₹47,990 · 4 here/)).toBeOnTheScreen();
    expect(screen.getByLabelText("TV, selected")).toBeOnTheScreen();
    expect(lookupModel).toHaveBeenCalledWith("Samsung 55", 8);
  });

  it("before the price list answers (or if it has no such model) the model shows by name, no made-up stock", async () => {
    jest.mocked(lookupModel).mockResolvedValue([]);
    await mountBought();
    expect(await screen.findByText(/Lead Meera Joshi/)).toBeOnTheScreen();
    expect(screen.getByText("Samsung 55")).toBeOnTheScreen();
    expect(screen.queryByText(/0 here/)).toBeNull();
  });

  it("keeps the home showroom when the lead's office is not one of mine", async () => {
    jest.mocked(fetchLeadDetail).mockResolvedValue({ lead: { ...LEAD, BranchId: 1, Pincode: null, ProductId: null }, fields: [], activity: [], followups: [], assignments: [] });
    await mountBought();
    expect(await screen.findByText(/Lead Meera Joshi/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "100");
    await save();
    await waitFor(() => expect(saveWalkIn).toHaveBeenCalled());
    expect(jest.mocked(saveWalkIn).mock.calls[0]![0]).toMatchObject({ BranchId: 4, ProductId: null, LeadId: 77 });
  });
});
