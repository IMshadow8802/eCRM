jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));
jest.mock("../../../src/realtime/events", () => ({ emitToUser: jest.fn() }));

const database = require("../../../src/config/database");
const { emitToUser } = require("../../../src/realtime/events");
const c = require("../../../src/controllers/floorController");
const { mockRes } = require("../../helpers/mockRes");

const req = (body = {}) => ({ user: { UserId: 7, CompId: 1, BranchId: 25 }, body });
const sp = () => database.executeStoredProcedure.mock.calls;
const json = (res) => res.json.mock.calls[0][0];
const status = (code, msg, extra = {}) => ({ Id: 0, ResponseCode: code, ResponseMess: msg, ...extra });
const told = () => emitToUser.mock.calls;

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => console.error.mockRestore());

describe("raise", () => {
  it("passes the session person only and tells the raiser + everyone notified, once each", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Help requested; your manager has been told", { Id: 41 })], [{ UserId: 9 }, { UserId: 9 }]] });
    const res = mockRes();
    await c.raise(req({ Reason: "price", Note: "  20% off? ", WalkInId: "5", UserId: 99, CompId: 99 }), res);
    expect(sp()[0]).toEqual(["sp_RaiseFloorAlert", { CompId: 1, UserId: 7, Reason: "price", Note: "20% off?", BranchId: null, WalkInId: 5 }]);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(json(res).data).toEqual({ Id: 41 });
    expect(told()).toEqual([
      [7, "notifications"], [7, "records", { module: "floor" }],
      [9, "notifications"], [9, "records", { module: "floor" }],
    ]);
  });

  it.each([
    [{ Reason: "lunch" }, "Pick what you need help with"],
    [{ Reason: "other", Note: "  " }, "Say what you need help with"],
  ])("400 before any DB call on %j", async (body, msg) => {
    const res = mockRes();
    await c.raise(req(body), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe(msg);
    expect(sp()).toHaveLength(0);
  });

  it("relays the procedure's 409 (asked a moment ago) and emits nothing", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(409, "You asked for help a moment ago; it is on its way", { Id: 41 })], []] });
    const res = mockRes();
    await c.raise(req({ Reason: "stock" }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(told()).toHaveLength(0);
  });

  it("a DB failure is a 500", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("down"));
    const res = mockRes();
    await c.raise(req({ Reason: "stock" }), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("ack / resolve", () => {
  it("ack tells the audience the procedure returns", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Acknowledged", { Id: 3 })], [{ UserId: 4 }, { UserId: 7 }]] });
    const res = mockRes();
    await c.ack(req({ Id: 3 }), res);
    expect(sp()[0]).toEqual(["sp_AckFloorAlert", { CompId: 1, UserId: 7, Id: 3 }]);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(told().filter((x) => x[1] === "records").map((x) => x[0])).toEqual([7, 4]);
  });

  it("ack relays 403 for the raiser", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(403, "Someone above you on the floor acknowledges this", { Id: 3 })], []] });
    const res = mockRes();
    await c.ack(req({ Id: 3 }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("resolve passes the trimmed note", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Resolved", { Id: 3 })], [{ UserId: 4 }]] });
    await c.resolve(req({ Id: "3", Note: " gave 5% " }), mockRes());
    expect(sp()[0]).toEqual(["sp_ResolveFloorAlert", { CompId: 1, UserId: 7, Id: 3, Note: "gave 5%" }]);
  });

  it.each(["ack", "resolve"])("%s without an id is 400", async (m) => {
    const res = mockRes();
    await c[m](req({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sp()).toHaveLength(0);
  });
});

describe("fetch / report", () => {
  it("fetch returns the board rows", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 1 }, { Id: 2 }]] });
    const res = mockRes();
    await c.fetch(req(), res);
    expect(sp()[0]).toEqual(["sp_FetchFloorAlerts", { CompId: 1, UserId: 7 }]);
    expect(json(res).data).toEqual({ alerts: [{ Id: 1 }, { Id: 2 }], canRaise: null });
  });

  it("fetch passes CanRaise from RS2 (173_c): head office false, showroom true", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], [{ CanRaise: false }]] });
    let res = mockRes();
    await c.fetch(req(), res);
    expect(json(res).data).toEqual({ alerts: [], canRaise: false });
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], [{ CanRaise: 1 }]] });
    res = mockRes();
    await c.fetch(req(), res);
    expect(json(res).data.canRaise).toBe(true);
  });

  it("report returns stores and totals", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ BranchId: 2, Alerts: 3 }], [{ Alerts: 3 }]] });
    const res = mockRes();
    await c.report(req({ FromDate: "2026-12-01", ToDate: "2026-12-02" }), res);
    expect(sp()[0]).toEqual(["sp_RptFloorAlerts", { CompId: 1, UserId: 7, FromDate: "2026-12-01", ToDate: "2026-12-02" }]);
    expect(json(res).data).toEqual({ stores: [{ BranchId: 2, Alerts: 3 }], totals: { Alerts: 3 } });
  });

  it("report: blank dates are null (today); a bad date is 400; the procedure's 400 is relayed", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    await c.report(req({}), mockRes());
    expect(sp()[0][1]).toMatchObject({ FromDate: null, ToDate: null });

    const bad = mockRes();
    await c.report(req({ FromDate: "2026-13-01" }), bad);
    expect(bad.status).toHaveBeenCalledWith(400);

    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(400, "Pick a range of up to a year, From on or before To")]] });
    const refused = mockRes();
    await c.report(req({ FromDate: "2026-12-02", ToDate: "2026-12-01" }), refused);
    expect(refused.status).toHaveBeenCalledWith(400);
    expect(json(refused).message).toMatch(/up to a year/);
  });
});

describe("sweepStep", () => {
  it("tells each returned user once; nothing returned, nothing emitted", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ UserId: 2, AlertId: 1 }, { UserId: 2, AlertId: 5 }]] });
    await c.sweepStep(1);
    expect(sp()[0]).toEqual(["sp_FloorAlertSweep", { CompId: 1 }]);
    expect(told()).toEqual([[2, "notifications"], [2, "records", { module: "floor" }]]);
    emitToUser.mockClear();
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    await c.sweepStep(1);
    expect(told()).toHaveLength(0);
  });
});
