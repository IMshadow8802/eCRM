import { screen, waitFor } from "@testing-library/react-native";

import { fetchMyCommissions } from "../../api/commissionQueries";
import { renderWithProviders } from "../../test/renderWithProviders";
import { CommissionCard } from "./CommissionCard";
import { monthStart } from "./commissionHelpers";

jest.mock("../../api/commissionQueries");

const row = (Id: number, Amount: number, Status: "earned" | "paid" | "cancelled" = "earned") => ({
  Id, UserId: 9, PayeeName: null, WalkInId: Id, VisitAt: null, BranchName: null, ProductCode: null, BaseValue: 1000,
  CommValue: Amount, Amount, Status, Reverted: false, EarnedAt: "2026-12-01T10:00:00", PaidAt: null,
});

beforeEach(() => jest.mocked(fetchMyCommissions).mockReset());

it("shows this month's commission, sales and paid, asking from the first of the month", async () => {
  jest.mocked(fetchMyCommissions).mockResolvedValue([row(1, 500), row(2, 1500, "paid"), row(3, 900, "cancelled")]);
  await renderWithProviders(<CommissionCard enabled />);
  expect(await screen.findByText("Commission this month")).toBeOnTheScreen();
  await waitFor(() => expect(screen.getByText("₹2,000")).toBeOnTheScreen());
  expect(screen.getByText("₹1,500")).toBeOnTheScreen();
  expect(screen.getByText("2")).toBeOnTheScreen();
  expect(fetchMyCommissions).toHaveBeenCalledWith({ FromDate: monthStart() });
});

it("renders nothing and asks nothing where the shop floor is off", async () => {
  await renderWithProviders(<CommissionCard enabled={false} />);
  expect(screen.queryByTestId("commission-card")).toBeNull();
  expect(fetchMyCommissions).not.toHaveBeenCalled();
});
