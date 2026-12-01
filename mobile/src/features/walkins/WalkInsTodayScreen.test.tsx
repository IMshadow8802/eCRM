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

const mount = (navigation = makeNavigation<"WalkIns">()) =>
  renderWithProviders(<WalkInsTodayScreen navigation={navigation} route={makeRoute("WalkIns", undefined)} />);

beforeEach(() => seedAuth({ UserId: 42 }));

it("lists my walk-ins today: outcome, product, showroom and the bill", async () => {
  jest.mocked(fetchWalkIns).mockResolvedValue(envelope({
    walkIns: [walkIn({ Id: 2, Name: "Ravi", Outcome: "purchased", BillAmount: 47990, SoldProductName: "UA55" }), walkIn({})],
    pagination: pagination(2),
  }));
  const navigation = makeNavigation<"WalkIns">();
  await mount(navigation);
  expect(await screen.findByText("Ravi")).toBeOnTheScreen();
  expect(fetchWalkIns).toHaveBeenCalledWith({ Day: localDay(0), ServedBy: 42 });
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
