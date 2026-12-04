import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { fetchWalkIns } from "../../api/walkInQueries";
import type { WalkIn } from "../../types/api";
import { envelope, localDay, pagination, serverError } from "../../test/fixtures";
import { makeNavigation, makeRoute, renderWithProviders, seedAuth } from "../../test/renderWithProviders";
import WalkInsTodayScreen from "./WalkInsTodayScreen";

jest.mock("../../api/walkInQueries");

const walkIn = (p: Partial<WalkIn>): WalkIn => ({
  Id: 1, BranchId: 4, BranchName: "EP Model Town", VisitAt: "2026-12-01T11:05:00", Mobile: "9825012345", Name: "Meera Joshi",
  Pincode: "110052", ProductName: null, BrandName: null, Budget: null, Outcome: "browsing", SoldProductName: null, BillAmount: null,
  ServedBy: 42, ServedByName: "Priya", LeadId: null, CustomerId: null, CanEdit: true, ...p,
});

const mount = (navigation = makeNavigation<"WalkIns">(), pushed = false) =>
  renderWithProviders(<WalkInsTodayScreen navigation={navigation} route={makeRoute("WalkIns", undefined)} pushed={pushed} />);

beforeEach(() => seedAuth({ UserId: 42 }));

it("lists the walk-ins I can see today: outcome, product, showroom and the bill", async () => {
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({
    walkIns: [walkIn({ Id: 2, Name: "Ravi", Outcome: "purchased", BillAmount: 47990, SoldProductName: "UA55" }), walkIn({})],
    pagination: pagination(2),
  }));
  const navigation = makeNavigation<"WalkIns">();
  await mount(navigation);
  expect(await screen.findByText("Ravi")).toBeOnTheScreen();
  expect(fetchWalkIns).toHaveBeenCalledWith({ Day: localDay(0), PageSize: 500 });
  expect(screen.getByText("₹47,990")).toBeOnTheScreen();
  expect(screen.getByText("Purchased · UA55 · EP Model Town")).toBeOnTheScreen();
  expect(screen.getByText("Just browsing · EP Model Town")).toBeOnTheScreen();
  expect(screen.getByText("2 logged")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Log" }));
  expect(navigation.navigate).toHaveBeenCalledWith("WalkInForm");
});

it("says so when there are none, and offers a retry when the load fails", async () => {
  jest.mocked(fetchWalkIns).mockRejectedValueOnce(serverError(500, "down"));
  await mount();
  expect(await screen.findByText("Could not load. Try again")).toBeOnTheScreen();
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({ walkIns: [], pagination: pagination(0) }));
  await fireEvent.press(screen.getByText("Try again"));
  expect(await screen.findByText("No walk-ins yet today")).toBeOnTheScreen();
  await waitFor(() => expect(fetchWalkIns).toHaveBeenCalledTimes(2));
});

it("regression: a manager sees the store's walk-ins, as the Home card counts them (not only the ones they served)", async () => {
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({
    walkIns: [walkIn({ Id: 3, Name: "Asha", ServedBy: 7, ServedByName: "Rohit" }), walkIn({ Id: 4, Name: "Mine" })],
    pagination: pagination(114),
  }));
  await mount();
  expect(await screen.findByText("Asha")).toBeOnTheScreen();
  // No ServedBy filter: the server's reach decides, the same reach the card's figure uses.
  expect(jest.mocked(fetchWalkIns).mock.calls[0]?.[0]).not.toHaveProperty("ServedBy");
  // Someone else's walk-in names who served it; mine does not.
  expect(screen.getByText("Just browsing · EP Model Town · Rohit")).toBeOnTheScreen();
  expect(screen.getByText("Just browsing · EP Model Town")).toBeOnTheScreen();
  // The count is the server's total, not the rows on this page.
  expect(screen.getByText("114 logged")).toBeOnTheScreen();
});

it("as the shop floor's tab it has no back button", async () => {
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({ walkIns: [], pagination: pagination(0) }));
  await mount();
  expect(await screen.findByText("No walk-ins yet today")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Go back" })).toBeNull();
});

it("pushed from Home (off the shop floor) it goes back", async () => {
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({ walkIns: [], pagination: pagination(0) }));
  const navigation = makeNavigation<"WalkIns">();
  await mount(navigation, true);
  await fireEvent.press(await screen.findByRole("button", { name: "Go back" }));
  expect(navigation.goBack).toHaveBeenCalled();
});

it("176: a browsing walk-in with no name reads 'No name given', and one with no number 'Browser (no details)'", async () => {
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({
    walkIns: [walkIn({ Id: 3, Name: null }), walkIn({ Id: 4, Name: null, Mobile: null, Pincode: null })],
    pagination: pagination(2),
  }));
  await mount();
  expect(await screen.findByText("No name given")).toBeOnTheScreen();
  expect(screen.getByText("Browser (no details)")).toBeOnTheScreen();
});
