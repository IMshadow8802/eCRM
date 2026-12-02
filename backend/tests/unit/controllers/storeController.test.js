jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));

const database = require("../../../src/config/database");
const c = require("../../../src/controllers/storeController");
const { mockRes } = require("../../helpers/mockRes");

const req = (body = {}) => ({ user: { UserId: 7, CompId: 1, BranchId: 25 }, body, scope: { isAdmin: false } });
const sp = () => database.executeStoredProcedure.mock.calls;
const json = (res) => res.json.mock.calls[0][0];

const store = (id, extra = {}) => ({ BranchId: id, BranchName: `S${id}`, ParentId: 2, ParentName: "Delhi", Ownership: "company", Footfall: 3, ...extra });
const dayRow = (id, d, f = 1) => ({ BranchId: id, Day: new Date(`${d}T00:00:00Z`), Footfall: f, WalkIns: f, Bills: 0, Revenue: 0 });

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => console.error.mockRestore());

describe("fetch", () => {
  it("passes the actor only (never the body's ids) and nests each store's days as YYYY-MM-DD", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[store(25), store(26)], [dayRow(25, "2026-11-26", 2), dayRow(25, "2026-11-27", 4), dayRow(26, "2026-11-26")]],
    });
    const res = mockRes();
    await c.fetch(req({ UserId: 99, CompId: 99, BranchId: 26 }), res);
    expect(sp()[0]).toEqual(["sp_FetchStores", { CompId: 1, UserId: 7, BranchId: null }]);
    expect(res.status).toHaveBeenCalledWith(200);
    const { stores } = json(res).data;
    expect(stores.map((s) => s.BranchId)).toEqual([25, 26]);
    expect(stores[0].days.map((d) => [d.Day, d.Footfall])).toEqual([["2026-11-26", 2], ["2026-11-27", 4]]);
    expect(stores[1].days).toHaveLength(1);
  });

  it("no stores in reach is an empty list, not an error", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    const res = mockRes();
    await c.fetch(req(), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(json(res).data).toEqual({ stores: [] });
  });

  it("a store with no day rows gets an empty series; a missing recordset is tolerated", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[store(25)]] });
    const res = mockRes();
    await c.fetch(req(), res);
    expect(json(res).data.stores[0].days).toEqual([]);
  });

  it("an undefined result is an empty list", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(undefined);
    const res = mockRes();
    await c.fetch(req(), res);
    expect(json(res).data).toEqual({ stores: [] });
  });

  it("500 when the procedure throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await c.fetch(req(), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("detail", () => {
  it("returns the store, its 7 days and the team", async () => {
    const team = [{ UserId: 1041, FullName: "Gaurav", Role: "Store Manager", IsManager: true }];
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[store(25)], [dayRow(25, "2026-11-26")], team] });
    const res = mockRes();
    await c.detail(req({ BranchId: "25" }), res);
    expect(sp()[0]).toEqual(["sp_FetchStores", { CompId: 1, UserId: 7, BranchId: 25 }]);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(json(res).data).toEqual({ store: store(25), days: [{ ...dayRow(25, "2026-11-26"), Day: "2026-11-26" }], team });
  });

  it("an out-of-reach (or non-store) office is 404", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    const res = mockRes();
    await c.detail(req({ BranchId: 26 }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(json(res).message).toBe("Store not found");
  });

  it("an undefined result is 404", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(undefined);
    const res = mockRes();
    await c.detail(req({ BranchId: 25 }), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("team defaults to an empty list when the set is missing", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[store(25)]] });
    const res = mockRes();
    await c.detail(req({ BranchId: 25 }), res);
    expect(json(res).data).toMatchObject({ days: [], team: [] });
  });

  it.each([[{}], [{ BranchId: 0 }], [{ BranchId: "abc" }], [{ BranchId: -3 }]])("400 before the DB on %j", async (body) => {
    const res = mockRes();
    await c.detail(req(body), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe("Pick a store");
    expect(sp()).toHaveLength(0);
  });

  it("400 when no body is sent at all", async () => {
    const res = mockRes();
    await c.detail({ user: { UserId: 7, CompId: 1 } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
