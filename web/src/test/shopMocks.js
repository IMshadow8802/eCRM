// MSW handlers + fixtures for the shop-floor screens (162–166): products,
// price list import, walk-ins, footfall, the nightly summary. `cap.<name>` holds
// the last body posted to that endpoint, `cap.calls.<name>` every one.
// `fail.<name>` = a refusal message (or { message, status } / a function of the
// body and the call count returning one).
import { http } from "msw";

import { server } from "./mocks/server";
import { json, refuse } from "./supportMocks";

export const modelRow = (over = {}) => ({
  ProductId: 7, Code: "UA55DU7700", Name: "Samsung 55\" Crystal 4K", Price: 41990, MRP: 52900, Incentive: 500,
  BrandId: 90, BrandName: "Samsung", CategoryId: 31, CategoryName: "TV", HomeBranchId: 25, HomeQty: 3, TotalStock: 9,
  StockAsOf: "2026-12-01T18:05:00",
  nearest: [{ ProductId: 7, BranchId: 21, BranchName: "Pitampura", Kind: "store", Qty: 4, DistanceKm: null, Rnk: 1 }],
  ...over,
});

export const BRANCHES = [
  { Id: "1", BranchName: "Head office", ParentId: null, IsActive: true, Kind: "office" },
  { Id: "2", BranchName: "Delhi region", ParentId: "1", IsActive: true, Kind: "office" },
  { Id: "25", BranchName: "Rohini", ParentId: "2", IsActive: true, Kind: "store", StockCode: "ROHINI" },
  { Id: "21", BranchName: "Pitampura", ParentId: "2", IsActive: true, Kind: "store", StockCode: "PITAMPURA" },
  { Id: "40", BranchName: "Bawana WH", ParentId: "2", IsActive: true, Kind: "godown", StockCode: "GODOWN1" },
];

export const LOOKUP_ROWS = {
  product_category: [{ Id: 31, Kind: "product_category", Value: "TV" }, { Id: 32, Kind: "product_category", Value: "AC" }],
  brand: [{ Id: 90, Kind: "brand", Value: "Samsung" }, { Id: 91, Kind: "brand", Value: "LG" }],
};

export const USERS = [
  { Id: 1, FullName: "Me Myself", BranchId: 25, BranchName: "Rohini", GroupRank: 1 },
  { Id: 17, FullName: "Rohit Sharma", BranchId: 25, BranchName: "Rohini", GroupRank: 1 },
];

export const walkInRow = (over = {}) => ({
  Id: 501, BranchId: 25, BranchName: "Rohini", VisitAt: "2026-12-01T11:20:00", Mobile: "9810823710", Name: "Harjeet Kaur",
  Pincode: "110085", CategoryIdsJson: "[31]", ProductId: 7, ProductCode: "UA55DU7700", ProductName: "Samsung 55\" Crystal 4K",
  BrandId: 90, BrandName: "Samsung", Budget: 45000, Outcome: "considering", SoldProductId: null, SoldProductCode: null,
  SoldProductName: null, BillAmount: null, BillNo: null, IncentiveAmt: null, ServedBy: 17, ServedByName: "Rohit Sharma",
  Note: null, LeadId: 88, CustomerId: null, WaOptIn: false, CreatedBy: 17, CreatedByName: "Rohit Sharma",
  CreatedAt: "2026-12-01T11:21:00", UpdatedAt: null, CanEdit: true, ...over,
});

export const productRow = (over = {}) => ({
  Id: 7, CompId: 1, Name: "Samsung 55\" Crystal 4K", Code: "UA55DU7700", CategoryId: 31, CategoryName: "TV", UnitPrice: 41990,
  MarginPct: null, IsActive: true, HSNCode: null, TaxPct: 18, Unit: null, Description: null, MRP: 52900, Incentive: 500,
  BrandId: 90, BrandName: "Samsung", TotalStock: 9, ...over,
});

export const storeRow = (over = {}) => ({
  BranchId: 25, BranchName: "Rohini", ParentId: 2, ParentName: "Delhi region", Footfall: 40, DoorDays: 1, DoorCount: 40,
  WalkIns: 30, CapturedWalkIns: 30, CapturedPct: 75.0, Bills: 6, Revenue: 250000, AvgBill: 41666.67, ConversionPct: 15.0,
  Considering: 10, Followup: 4, Browsing: 10, LeadsMade: 14, Incentive: 3000, PrevFootfall: 32, PrevWalkIns: 25, PrevBills: 7,
  PrevRevenue: 260000, ...over,
});

const page = (rows) => ({ currentPage: 1, pageSize: 25, totalRecords: rows.length, totalPages: 1 });

export function mockShop({
  models = [modelRow()], branches = BRANCHES, lookups = LOOKUP_ROWS, users = USERS, walkIns = [walkInRow()],
  returning = null, today = null, products = [productRow()], changes = [], footfall = null, footfallRows = null,
  summary = null, settings = {}, importChunk = null, fail = {}, lead = null,
} = {}) {
  const cap = { calls: {} };
  const route = (path, name, answer) => server.use(
    http.post(`*${path}`, async ({ request }) => {
      const body = await request.json().catch(() => ({}));
      cap[name] = body;
      (cap.calls[name] ??= []).push(body);
      let f = fail[name];
      if (typeof f === "function") f = f(body, cap.calls[name].length);
      if (f) return typeof f === "string" ? refuse(f, 409) : refuse(f.message, f.status ?? 409);
      const out = answer(body);
      return out instanceof Response ? out : json(out);
    }),
  );
  route("/api/products/lookup", "lookup", (b) => ({ models: b.Q ? models : [] }));
  route("/api/products/fetchProducts", "fetchProducts", () => ({ products, pagination: page(products) }));
  route("/api/products/saveProduct", "saveProduct", (b) => ({ Id: b.Id || 99, ResponseCode: 200, ResponseMess: "Product saved" }));
  route("/api/products/deleteProduct", "deleteProduct", () => ({ ResponseCode: 200 }));
  route("/api/products/startImport", "startImport", () => ({ importId: 12 }));
  route("/api/products/importChunk", "importChunk", (b) => (importChunk ? importChunk(b, cap.calls.importChunk.length) : {
    counts: { Rows: b.rows.length, NewModels: 1, PriceChanges: 2, StockRows: 3, Skipped: 0 }, skipped: [], unknownStockCodes: [],
  }));
  route("/api/products/finishImport", "finishImport", (b) => ({ Id: b.ImportId, RowsRead: b.RowsRead, NewModels: 1, PriceChanges: 2, StockRows: 3, Skipped: 0 }));
  route("/api/products/priceChanges", "priceChanges", () => ({ changes, pagination: page(changes) }));
  route("/api/users/fetchBranches", "fetchBranches", () => ({ branches }));
  route("/api/users/fetchAssignableUsers", "fetchAssignableUsers", () => ({ users }));
  route("/api/config/fetchLookups", "fetchLookups", (b) => ({ lookups: lookups[b.Kind] ?? [] }));
  route("/api/walkins/fetch", "fetchWalkIns", () => ({ walkIns, pagination: page(walkIns) }));
  route("/api/walkins/save", "saveWalkIn", (b) => ({ Id: b.Id || 777, LeadId: null, CustomerId: null }));
  route("/api/walkins/returning", "returning", () => ({ returning }));
  route("/api/walkins/saveFootfall", "saveFootfall", (b) => ({ BranchId: b.BranchId }));
  route("/api/walkins/today", "today", () => today ?? { totals: null, stores: [] });
  route("/api/leads/convertLead", "convertLead", (b) => ({ Id: b.LeadId, ResponseCode: 200 }));
  route("/api/leads/fetchLeadDetail", "fetchLeadDetail", () => ({ lead, activity: [], followups: [], assignments: [], fields: [] }));
  route("/api/reports/footfall", "footfall", () => footfall ?? { stores: [], trend: [], hours: [], people: [], totals: {} });
  route("/api/reports/footfallRows", "footfallRows", () => footfallRows ?? { rows: [], total: 0, amountTotal: 0, truncated: false });
  route("/api/reports/dailySummary", "dailySummary", (b) => summary ?? { day: b.Day, body: "*Daily summary*", stored: false, figures: null, createdAt: null });
  route("/api/work/fetchWorkSettings", "fetchWorkSettings", () => ({ settings, calendars: [], holidays: [], tatPolicy: [] }));
  return cap;
}
