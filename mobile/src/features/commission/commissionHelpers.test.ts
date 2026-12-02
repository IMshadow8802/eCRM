import type { StaffCommission } from "../../types/api";
import { monthFigures, monthStart } from "./commissionHelpers";

const row = (o: Partial<StaffCommission> = {}): StaffCommission => ({
  Id: 1, UserId: 9, PayeeName: null, WalkInId: 1, VisitAt: null, BranchName: null, ProductCode: null, BaseValue: 1000,
  CommValue: 500, Amount: 500, Status: "earned", Reverted: false, EarnedAt: "2026-12-01T10:00:00", PaidAt: null, ...o,
});

it("monthStart is the local first of the month", () => {
  expect(monthStart(new Date(2026, 11, 31, 23, 50))).toBe("2026-12-01");
  expect(monthStart(new Date(2026, 0, 1, 0, 5))).toBe("2026-01-01");
});

it("monthFigures counts live rows only: cancelled and reverted (voided) sales are out", () => {
  const f = monthFigures([
    row(), row({ Id: 2, Amount: 300, Status: "paid" }), row({ Id: 3, Status: "cancelled", Amount: 900 }),
    row({ Id: 4, Status: "paid", Reverted: true, Amount: 700 }), row({ Id: 5, Amount: 0 }),
  ]);
  expect(f).toEqual({ earned: 800, sales: 3, paid: 300 });
  expect(monthFigures([])).toEqual({ earned: 0, sales: 0, paid: 0 });
});
