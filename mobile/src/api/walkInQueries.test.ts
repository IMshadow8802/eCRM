// Walk-in, summary and model-lookup fetchers against walkInController / productController
// (docs/superpowers/specs/2026-12-01-epcrm-shop-floor/api-contract.md). Only the wire is fake.
import { lastRequest, respond } from "../test/transport";
import { fetchMyCommissions } from "./commissionQueries";
import { lookupModel } from "./productQueries";
import { fetchDailySummary } from "./reportQueries";
import { fetchReturning, fetchWalkIns, fetchWalkInToday, saveFootfall, saveWalkIn, type SaveWalkInParams } from "./walkInQueries";

const SAVE: SaveWalkInParams = {
  BranchId: 4, Mobile: "9825012345", Name: "Meera", Pincode: "110052", CategoryIds: [7], ProductId: 3, BrandId: null,
  Budget: 50000, Outcome: "purchased", SoldProductId: null, BillAmount: 48000, BillNo: null, ServedBy: null, Note: null,
  FollowUpAt: null, LeadId: null, ClientKey: "3f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e6f",
};

it("saveWalkIn creates (Id 0) with the whole body and resolves the envelope", async () => {
  const reply = { success: true, message: "Walk-in saved and bill recorded", data: { Id: 9, LeadId: null, CustomerId: 5 } };
  respond(reply);
  await expect(saveWalkIn(SAVE)).resolves.toEqual(reply);
  expect(lastRequest()).toMatchObject({ url: "/api/walkins/save", body: { Id: 0, ...SAVE } });
});

it("fetchWalkIns pages from 1 and passes the day and the person", async () => {
  respond({ success: true, data: { walkIns: [], pagination: {} } });
  await fetchWalkIns({ Day: "2026-12-01", ServedBy: 42 });
  expect(lastRequest()).toMatchObject({ url: "/api/walkins/fetch" });
  expect(lastRequest().body).toStrictEqual({ PageNumber: 1, PageSize: 100, Day: "2026-12-01", ServedBy: 42 });
});

it("fetchReturning returns the row, or null for an unknown number", async () => {
  respond({ success: true, data: { returning: { Mobile: "9825012345", Visits: 2 } } });
  await expect(fetchReturning({ Mobile: "9825012345", BranchId: 4 })).resolves.toEqual({ Mobile: "9825012345", Visits: 2 });
  expect(lastRequest()).toMatchObject({ url: "/api/walkins/returning", body: { Mobile: "9825012345", BranchId: 4 } });
  respond({ success: true, data: { returning: null } });
  await expect(fetchReturning({ Mobile: "9825012345", BranchId: 4 })).resolves.toBeNull();
  respond({ success: true, data: null });
  await expect(fetchReturning({ Mobile: "9825012345", BranchId: 4 })).resolves.toBeNull();
});

it("saveFootfall posts the store and the count", async () => {
  respond({ success: true, message: "Door count saved", data: { BranchId: 4 } });
  await saveFootfall({ BranchId: 4, DoorCount: 120 });
  expect(lastRequest()).toMatchObject({ url: "/api/walkins/saveFootfall", body: { BranchId: 4, DoorCount: 120 } });
});

it("fetchWalkInToday returns totals + stores, and fills an empty reply", async () => {
  respond({ success: true, data: { totals: { WalkIns: 3 }, stores: [{ BranchId: 4 }] } });
  await expect(fetchWalkInToday()).resolves.toEqual({ totals: { WalkIns: 3 }, stores: [{ BranchId: 4 }] });
  expect(lastRequest()).toMatchObject({ url: "/api/walkins/today", body: {} });
  respond({ success: true, data: null });
  await expect(fetchWalkInToday()).resolves.toEqual({ totals: null, stores: [] });
});

it("fetchDailySummary asks for the day and returns data (null when absent)", async () => {
  respond({ success: true, data: { day: "2026-12-01", body: "*EP*", stored: true, createdAt: null } });
  await expect(fetchDailySummary({ Day: "2026-12-01" })).resolves.toMatchObject({ body: "*EP*" });
  expect(lastRequest()).toMatchObject({ url: "/api/reports/dailySummary", body: { Day: "2026-12-01" } });
  respond({ success: true, data: null });
  await expect(fetchDailySummary({ Day: "2026-12-01" })).resolves.toBeNull();
});

it("lookupModel posts Q and Top and unwraps models", async () => {
  respond({ success: true, data: { models: [{ ProductId: 1 }] } });
  await expect(lookupModel("UA55")).resolves.toEqual([{ ProductId: 1 }]);
  expect(lastRequest()).toMatchObject({ url: "/api/products/lookup" });
  expect(lastRequest().body).toStrictEqual({ Q: "UA55", Top: 8 });
  respond({ success: true, data: {} });
  await expect(lookupModel("UA55", 3)).resolves.toEqual([]);
  expect(lastRequest().body).toStrictEqual({ Q: "UA55", Top: 3 });
});

// 168: the caller's own staff commission — the person is never sent.

it("fetchMyCommissions posts only the dates and returns the rows (empty on a bare reply)", async () => {
  respond({ success: true, data: { commissions: [{ Id: 1, Amount: 500 }] } });
  await expect(fetchMyCommissions({ FromDate: "2026-12-01" })).resolves.toEqual([{ Id: 1, Amount: 500 }]);
  expect(lastRequest()).toMatchObject({ url: "/api/partners/fetchMyCommissions" });
  expect(lastRequest().body).toStrictEqual({ FromDate: "2026-12-01" });
  respond({ success: true, data: null });
  await expect(fetchMyCommissions()).resolves.toEqual([]);
  expect(lastRequest().body).toStrictEqual({});
});
