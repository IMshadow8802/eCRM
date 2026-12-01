import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { fetchLookups } from "../../api/configQueries";
import { convertLead } from "../../api/leadQueries";
import { lookupModel } from "../../api/productQueries";
import { fetchAssignableUsers, fetchBranches } from "../../api/userQueries";
import { fetchReturning, saveWalkIn } from "../../api/walkInQueries";
import type { Access, AssignableUser, Lookup, WalkInReturning } from "../../types/api";
import { envelope, localDay, modelHit, serverError } from "../../test/fixtures";
import { makeNavigation, makeRoute, renderWithProviders, seedAuth } from "../../test/renderWithProviders";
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
  Budget: null, Outcome: null, SoldProductId: null, BillAmount: null, BillNo: null, ServedBy: null, Note: null, FollowUpAt: null, LeadId: null,
};

const mount = (navigation = makeNavigation<"WalkInForm">()) =>
  renderWithProviders(<WalkInFormScreen navigation={navigation} route={makeRoute("WalkInForm", undefined)} />);

const fillBasics = async () => {
  await fireEvent.changeText(screen.getByPlaceholderText("Customer's name"), "Meera Joshi");
  await fireEvent.changeText(screen.getByPlaceholderText("6 digits"), "110052");
  await fireEvent.changeText(screen.getByPlaceholderText("10-digit mobile number"), "+91 98250 12345");
};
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
  await fillBasics();
  await fireEvent.press(await screen.findByLabelText("TV"));
  await fireEvent.changeText(screen.getByPlaceholderText("Type a model number"), "ua55");
  await fireEvent.press(await screen.findByText("UA55DU7700"));
  expect(screen.queryByText("Bill total")).toBeNull();
  await fireEvent.press(screen.getByText("Purchased"));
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

it("follow-up booked asks for the day and sends it; no bill fields", async () => {
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics();
  await fireEvent.press(screen.getByText("Follow-up booked"));
  expect(screen.queryByPlaceholderText("Bill total")).toBeNull();
  await fireEvent.press(screen.getByText("Tomorrow"));
  await fireEvent.changeText(screen.getByPlaceholderText("Their budget"), "60000");
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalled());
  expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "followup", Budget: 60000, FollowUpAt: localDay(1) });
});

it("shows the server's refusal as it comes and stays open", async () => {
  jest.mocked(saveWalkIn).mockRejectedValue(serverError(400, "PIN code must be 6 digits"));
  const navigation = makeNavigation<"WalkInForm">();
  await mount(navigation);
  await screen.findAllByText("EP Model Town");
  await save();
  expect(await screen.findAllByText("PIN code must be 6 digits")).not.toHaveLength(0);
  expect(navigation.goBack).not.toHaveBeenCalled();
});

it("a refused reply (success false) is shown too", async () => {
  jest.mocked(saveWalkIn).mockResolvedValue(envelope({ Id: 0, LeadId: null, CustomerId: null }, { success: false, message: "Pick what happened" }));
  await mount();
  await screen.findAllByText("EP Model Town");
  await save();
  expect(await screen.findByText("Pick what happened")).toBeOnTheScreen();
});

it("returning customer: the strip shows, and Purchased converts the open lead once, then logs on it", async () => {
  jest.mocked(fetchReturning).mockResolvedValue(BACK);
  jest.mocked(saveWalkIn).mockRejectedValueOnce(serverError(500, "Server busy"));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics();
  expect(await screen.findByText(/^Visited 2 times · last .* at EP Model Town · considering$/)).toBeOnTheScreen();
  expect(fetchReturning).toHaveBeenCalledWith({ Mobile: "9825012345", BranchId: 4 });
  expect(screen.getByText("Log against open lead Meera Joshi (Hot) · Priya")).toBeOnTheScreen();
  await fireEvent.press(screen.getByText("Purchased"));
  await fireEvent.changeText(screen.getByPlaceholderText("Bill total"), "48000");
  await save();
  expect(await screen.findAllByText("Server busy")).not.toHaveLength(0);
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledTimes(2));
  expect(convertLead).toHaveBeenCalledTimes(1);
  expect(convertLead).toHaveBeenCalledWith({ LeadId: 77, WonValue: 48000 });
  expect(saveWalkIn).toHaveBeenLastCalledWith({ ...BASE, Outcome: "purchased", BillAmount: 48000, LeadId: 77 });
});

it("unticking the open lead makes a new one; a failed convert stops the save", async () => {
  jest.mocked(fetchReturning).mockResolvedValue({ ...BACK, Visits: 0, LastVisitAt: null, LastOutcome: null, CustomerName: "Meera J", PhoneMark: "dnc", PhoneMarkNote: "asked" });
  jest.mocked(convertLead).mockResolvedValue(envelope(null, { success: false, message: "Lead not found" }));
  await mount();
  await screen.findAllByText("EP Model Town");
  await fillBasics();
  expect(await screen.findByText("Returning customer · customer: Meera J · marked dnc (asked)")).toBeOnTheScreen();
  await fireEvent.press(screen.getByText("Purchased"));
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
  await fillBasics();
  await fireEvent.press(screen.getByText("Just browsing"));
  await save();
  await waitFor(() => expect(saveWalkIn).toHaveBeenCalledWith({ ...BASE, Outcome: "browsing", ServedBy: 9 }));
  expect(await screen.findByText("Walk-in saved")).toBeOnTheScreen();
  await fireEvent.press(screen.getAllByText("EP Pitampura").at(-1)!);
  expect(screen.queryByText("Asha Rao")).toBeNull();
});

it("a picked model can be cleared; Product bought defaults to it", async () => {
  await mount();
  await screen.findAllByText("EP Model Town");
  await fireEvent.changeText(screen.getByPlaceholderText("Type a model number"), "ua55");
  await fireEvent.press(await screen.findByText("UA55DU7700"));
  await fireEvent.press(screen.getByText("Purchased"));
  expect(screen.getByPlaceholderText("Same as UA55DU7700")).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText("Clear model"));
  expect(screen.getAllByPlaceholderText("Type a model number")).toHaveLength(2);
});
