jest.mock("../../../src/utils/activityLogger", () => ({
  ...jest.requireActual("../../../src/utils/activityLogger"),
  logActivity: jest.fn(),
}));
jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));
jest.mock("../../../src/services/dailySummary", () => ({ figures: jest.fn(), format: jest.fn() }));

const database = require("../../../src/config/database");
const ds = require("../../../src/services/dailySummary");
const c = require("../../../src/controllers/walkInController");
const { mockRes } = require("../../helpers/mockRes");

const req = (body = {}, scope = { isAdmin: false }) => ({ user: { UserId: 7, CompId: 1, BranchId: 25 }, body, scope });
const sp = () => database.executeStoredProcedure.mock.calls;
const status = (code, msg, extra = {}) => ({ Id: 0, ResponseCode: code, ResponseMess: msg, ...extra });
const json = (res) => res.json.mock.calls[0][0];

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => console.error.mockRestore());

const purchase = { BranchId: 25, Mobile: "+91 98250 12345", Name: " Asha ", Pincode: "110085", Outcome: "purchased",
  BillAmount: "41990", BillNo: "B-1", SoldProductId: 3, CategoryIds: [4, "4", 0, 9], Budget: "45000" };

describe("save", () => {
  it("saves a purchased walk-in with actor only, normalised mobile and categories as JSON", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Walk-in saved and bill recorded", { Id: 50, LeadId: null, CustomerId: 8 })]] });
    const res = mockRes();
    await c.save(req({ ...purchase, UserId: 99, CompId: 99 }), res);
    expect(sp()[0]).toEqual(["sp_SaveWalkIn", {
      Id: 0, CompId: 1, UserId: 7, BranchId: 25, VisitAt: null, Mobile: "9825012345", Name: "Asha", Pincode: "110085",
      CategoryIdsJson: "[4,9]", ProductId: null, BrandId: null, Budget: 45000, Outcome: "purchased", SoldProductId: 3,
      BillAmount: 41990, BillNo: "B-1", ServedBy: null, Note: null, WaOptIn: 0, FollowUpAt: null, LeadId: null, Void: 0, ClientKey: null,
    }]);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(json(res).data).toEqual({ Id: 50, LeadId: null, CustomerId: 8 });
  });

  it("400 on a nine-digit mobile before any DB call", async () => {
    const res = mockRes();
    await c.save(req({ ...purchase, Mobile: "982501234" }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe("Enter a 10-digit mobile number");
    expect(sp()).toHaveLength(0);
  });

  it("176: a browsing walk-in with no number reaches the procedure with Mobile null (the +1 browser)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Walk-in saved", { Id: 51 })]] });
    const res = mockRes();
    await c.save(req({ BranchId: 25, Outcome: "browsing", Mobile: " ", ClientKey: null }), res);
    expect(sp()[0][1]).toMatchObject({ Mobile: null, Name: null, Pincode: null, Outcome: "browsing" });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("176: no number is still 400 for every other outcome, and a bad number is 400 even when browsing", async () => {
    for (const body of [{ ...purchase, Mobile: "" }, { ...purchase, Outcome: "considering", Mobile: null }, { BranchId: 25, Outcome: "browsing", Mobile: "12345" }]) {
      const res = mockRes();
      await c.save(req(body), res);
      expect(json(res).message).toBe("Enter a 10-digit mobile number");
    }
    expect(sp()).toHaveLength(0);
  });

  it.each([
    [{ Outcome: "maybe" }, "Pick what happened"],
    [{ CategoryIds: "4" }, "Categories must be a list"],
    [{ Budget: "lots" }, "Amounts must be numbers"],
    [{ VisitAt: "yesterday" }, "Visit time must be a date and time"],
    [{ Outcome: "followup", FollowUpAt: "2026-02-30" }, "Pick when to follow up"],
  ])("400 before the DB on %j", async (over, msg) => {
    const res = mockRes();
    await c.save(req({ ...purchase, ...over }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe(msg);
    expect(sp()).toHaveLength(0);
  });

  it("followup without a date is 400 (the procedure's sentence is relayed)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(400, "Pick when to follow up")]] });
    const res = mockRes();
    await c.save(req({ ...purchase, Outcome: "followup", BillAmount: null }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe("Pick when to follow up");
  });

  it("reads the LAST result set when sp_SaveLead's row comes first", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [
      [{ Id: 70, ResponseCode: 200, ResponseMess: "Lead saved successfully" }],
      [status(200, "Walk-in saved and lead created", { Id: 51, LeadId: 70, CustomerId: null })],
    ] });
    const res = mockRes();
    await c.save(req({ ...purchase, Outcome: "considering", FollowUpAt: "2026-12-02T11:00", ServedBy: "12" }), res);
    expect(sp()[0][1]).toMatchObject({ FollowUpAt: "2026-12-02T11:00:00", ServedBy: 12 });
    expect(json(res)).toMatchObject({ success: true, message: "Walk-in saved and lead created", data: { Id: 51, LeadId: 70 } });
  });

  it("surfaces sp_SaveLead's reason when the lead could not be created", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [
      [{ Id: 0, ResponseCode: 409, ResponseMess: "A lead with this mobile already exists" }],
      [status(400, "The lead could not be created; nothing was saved")],
    ] });
    const res = mockRes();
    await c.save(req({ ...purchase, Outcome: "considering" }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe("A lead with this mobile already exists");
  });

  it("keeps the generic sentence when there is no earlier set (rollback path)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(400, "The lead could not be created; nothing was saved")]] });
    const res = mockRes();
    await c.save(req({ ...purchase, Outcome: "considering" }), res);
    expect(json(res).message).toBe("The lead could not be created; nothing was saved");
  });

  it("167 F2: passes the form's ClientKey (lower-cased); a malformed one is 400 before the DB", async () => {
    const key = "3F2B8C1E-9D4A-4C6B-8E2F-1A2B3C4D5E6F";
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Walk-in already saved", { Id: 50, LeadId: 9, CustomerId: null })]] });
    const res = mockRes();
    await c.save(req({ ...purchase, ClientKey: key }), res);
    expect(sp()[0][1].ClientKey).toBe(key.toLowerCase());
    expect(res.status).toHaveBeenCalledWith(200);
    expect(json(res).data).toEqual({ Id: 50, LeadId: 9, CustomerId: null });
    const bad = mockRes();
    await c.save(req({ ...purchase, ClientKey: "not-a-uuid" }), bad);
    expect(bad.status).toHaveBeenCalledWith(400);
    expect(sp()).toHaveLength(1);
  });

  it("167 F5: void reads the LAST set (sp_SetLeadStatus's row comes first when the lead is closed)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [
      [{ Id: 9, ResponseCode: 200, ResponseMess: "Lead status updated successfully" }],
      [status(200, "Walk-in voided and its lead closed", { Id: 50, LeadId: 9, CustomerId: null })],
    ] });
    const res = mockRes();
    await c.save(req({ Id: 50, Void: 1 }), res);
    expect(json(res).message).toBe("Walk-in voided and its lead closed");
    expect(json(res).data).toEqual({ Id: 50, LeadId: 9, CustomerId: null });
  });

  it("void needs only the id; without one it is 400", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Walk-in voided", { Id: 50 })]] });
    const res = mockRes();
    await c.save(req({ Id: 50, Void: true }), res);
    expect(sp()[0]).toEqual(["sp_SaveWalkIn", { CompId: 1, UserId: 7, Id: 50, Void: 1 }]);
    expect(json(res).data).toEqual({ Id: 50, LeadId: null, CustomerId: null });
    const bad = mockRes();
    await c.save(req({ Void: "true" }), bad);
    expect(bad.status).toHaveBeenCalledWith(400);
    expect(json(bad).message).toBe("Pick a walk-in to void");
  });

  it("relays a 403 from the procedure and 500s on a throw", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(403, "You cannot log walk-ins for this showroom")]] });
    const res = mockRes();
    await c.save(req(purchase), res);
    expect(res.status).toHaveBeenCalledWith(403);
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res2 = mockRes();
    await c.save(req(purchase), res2);
    expect(res2.status).toHaveBeenCalledWith(500);
  });

  it("no status row at all is a 500, not a success", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [] });
    const res = mockRes();
    await c.save(req(purchase), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("fetch", () => {
  it("passes actor + filters, clamps to 500 and maps pagination", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 1 }], [{ TotalRecords: 1, TotalPages: 1, CurrentPage: 1, PageSize: 500 }]] });
    const res = mockRes();
    await c.fetch(req({ PageSize: 999, Day: "2026-12-01", Outcome: "browsing", BranchId: "25", ServedBy: 12, SearchTerm: " 98 " }), res);
    expect(sp()[0]).toEqual(["sp_FetchWalkIns", { CompId: 1, UserId: 7, PageNumber: 1, PageSize: 500, SearchTerm: "98",
      BranchId: 25, Day: "2026-12-01", From: null, To: null, Outcome: "browsing", ServedBy: 12 }]);
    expect(json(res).data).toEqual({ walkIns: [{ Id: 1 }], pagination: { currentPage: 1, pageSize: 500, totalRecords: 1, totalPages: 1 } });
  });

  it.each([[{ Day: "01-12-2026" }], [{ From: "2026-02-30" }], [{ Outcome: "sold" }]])("400 on %j", async (b) => {
    const res = mockRes();
    await c.fetch(req(b), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sp()).toHaveLength(0);
  });

  it("an empty body works", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [] });
    const res = mockRes();
    await c.fetch({ user: { UserId: 7, CompId: 1 } }, res);
    expect(json(res).data.walkIns).toEqual([]);
  });
});

describe("returning", () => {
  it("normalises the mobile and returns the row or null", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Mobile: "9825012345", Visits: 2, OpenLeadId: 70 }]] });
    const res = mockRes();
    await c.returning(req({ Mobile: "098250 12345", BranchId: 25 }), res);
    expect(sp()[0]).toEqual(["sp_WalkInReturning", { CompId: 1, UserId: 7, Mobile: "9825012345", BranchId: 25 }]);
    expect(json(res).data.returning.OpenLeadId).toBe(70);
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    const res2 = mockRes();
    await c.returning(req({ Mobile: "9825012345", BranchId: 25 }), res2);
    expect(json(res2).data).toEqual({ returning: null });
  });

  it("400 on a bad mobile or no store", async () => {
    const a = mockRes();
    await c.returning(req({ Mobile: "12", BranchId: 25 }), a);
    expect(json(a).message).toBe("Enter a 10-digit mobile number");
    const b = mockRes();
    await c.returning(req({ Mobile: "9825012345" }), b);
    expect(json(b).message).toBe("Pick a showroom");
    expect(sp()).toHaveLength(0);
  });
});

describe("saveFootfall", () => {
  it("saves a count; null DoorCount removes it", async () => {
    database.executeStoredProcedure.mockResolvedValue({ recordsets: [[status(200, "Door count saved", { Id: 25 })]] });
    const res = mockRes();
    await c.saveFootfall(req({ BranchId: 25, Day: "2026-12-01", DoorCount: "140" }), res);
    expect(sp()[0]).toEqual(["sp_SaveFootfall", { CompId: 1, UserId: 7, BranchId: 25, Day: "2026-12-01", DoorCount: 140 }]);
    expect(json(res).data).toEqual({ BranchId: 25 });
    await c.saveFootfall(req({ BranchId: 25, DoorCount: null }), mockRes());
    expect(sp()[1][1]).toMatchObject({ Day: null, DoorCount: null });
  });

  it.each([
    [{ DoorCount: 5 }, "Pick a showroom"],
    [{ BranchId: 25, Day: "x" }, "Day must be YYYY-MM-DD"],
    [{ BranchId: 25, DoorCount: -1 }, "Door count must be 0 to 100000"],
    [{ BranchId: 25, DoorCount: 2.5 }, "Door count must be 0 to 100000"],
  ])("400 on %j", async (b, msg) => {
    const res = mockRes();
    await c.saveFootfall(req(b), res);
    expect(json(res).message).toBe(msg);
    expect(sp()).toHaveLength(0);
  });

  it("176: relays the procedure's 400 for an impossible count in its own words", async () => {
    const msg = "114 walk-ins are already logged today, so the door count cannot be lower. Check the number.";
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(400, msg, { Id: 25 })]] });
    const res = mockRes();
    await c.saveFootfall(req({ BranchId: 25, DoorCount: 3 }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(json(res).message).toBe(msg);
  });

  it("relays the manager-only 403", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(403, "Only a showroom manager can enter the door count")]] });
    const res = mockRes();
    await c.saveFootfall(req({ BranchId: 25, DoorCount: 3 }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});

describe("today", () => {
  it("returns totals (dates as days) and stores", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Day: new Date(2026, 11, 1), WalkIns: 4 }], [{ BranchId: 25 }]] });
    const res = mockRes();
    await c.today(req(), res);
    expect(sp()[0]).toEqual(["sp_WalkInToday", { CompId: 1, UserId: 7 }]);
    expect(json(res).data).toEqual({ totals: { Day: "2026-12-01", WalkIns: 4 }, stores: [{ BranchId: 25 }] });
  });

  it("no sets is null totals", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({});
    const res = mockRes();
    await c.today(req(), res);
    expect(json(res).data).toEqual({ totals: null, stores: [] });
  });
});

describe("footfall report", () => {
  it("maps the five sets", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ BranchId: 25 }], [{ Day: "2026-12-01", Footfall: 3 }], [{ Hour: 11 }], [{ PersonId: 7 }], [{ Footfall: 3, FromDate: "2026-12-01" }]] });
    const res = mockRes();
    await c.footfall(req({ FromDate: "2026-12-01", ToDate: "2026-12-01", ParentId: 2 }), res);
    expect(sp()[0]).toEqual(["sp_RptFootfall", { CompId: 1, UserId: 7, FromDate: "2026-12-01", ToDate: "2026-12-01", BranchId: null, ParentId: 2 }]);
    expect(json(res).data).toEqual({ stores: [{ BranchId: 25 }], trend: [{ Day: "2026-12-01", Footfall: 3 }], hours: [{ Hour: 11 }],
      people: [{ PersonId: 7 }], totals: { Footfall: 3, FromDate: "2026-12-01" } });
  });

  it("relays the procedure's 400 row for a bad range; a malformed date is 400 here", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 400, ResponseMess: "Pick a range of up to a year, From on or before To" }]] });
    const res = mockRes();
    await c.footfall(req({ FromDate: "2026-12-02", ToDate: "2026-12-01" }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = mockRes();
    await c.footfall(req({ ToDate: "tomorrow" }), res2);
    expect(res2.status).toHaveBeenCalledWith(400);
    expect(sp()).toHaveLength(1);
  });

  it("empty result is empty data", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({});
    const res = mockRes();
    await c.footfall({ user: { UserId: 7, CompId: 1 } }, res);
    expect(json(res).data).toEqual({ stores: [], trend: [], hours: [], people: [], totals: null });
  });
});

describe("footfallRows", () => {
  it("passes the drill filters, caps MaxRows, Kind defaults to walkin", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 1 }], [{ Total: 3, AmountTotal: 900 }]] });
    const res = mockRes();
    await c.footfallRows(req({ BranchId: 25, PersonId: "7", Day: "2026-12-01", Hour: "11", Kind: "bill", Outcome: "purchased", MaxRows: 99999 }), res);
    expect(sp()[0]).toEqual(["sp_RptFootfallRows", { CompId: 1, UserId: 7, FromDate: null, ToDate: null, BranchId: 25, ParentId: null,
      PersonId: 7, Day: "2026-12-01", Hour: 11, Kind: "bill", Outcome: "purchased", MaxRows: 2000 }]);
    expect(json(res).data).toEqual({ rows: [{ Id: 1 }], total: 3, amountTotal: 900, truncated: true });
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], [{ Total: 0, AmountTotal: null }]] });
    const res2 = mockRes();
    await c.footfallRows(req({ Kind: "door" }), res2);
    expect(sp()[1][1]).toMatchObject({ Kind: "walkin", Hour: null, Day: null, MaxRows: 2000 });
    expect(json(res2).data).toEqual({ rows: [], total: 0, amountTotal: 0, truncated: false });
  });

  it.each([[{ Hour: 24 }], [{ Hour: "x" }], [{ Day: "1 Dec" }], [{ Outcome: "x" }], [{ FromDate: "x" }]])("400 on %j", async (b) => {
    const res = mockRes();
    await c.footfallRows(req(b), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sp()).toHaveLength(0);
  });

  it("relays the 400 row and copes with no sets", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 400, ResponseMess: "Pick a range" }]] });
    const res = mockRes();
    await c.footfallRows(req({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
    database.executeStoredProcedure.mockResolvedValueOnce({});
    const res2 = mockRes();
    await c.footfallRows({ user: { UserId: 7, CompId: 1 } }, res2);
    expect(json(res2).data.total).toBe(0);
  });
});

describe("dailySummary", () => {
  it("an admin gets the stored text and figures", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 3, Body: "stored", FiguresJson: '{"a":1}', CreatedAt: "t" }]] });
    const res = mockRes();
    await c.dailySummary(req({ Day: "2026-12-01" }, { isAdmin: true }), res);
    expect(sp()[0]).toEqual(["sp_FetchDailySummary", { CompId: 1, Day: "2026-12-01" }]);
    expect(json(res).data).toEqual({ day: "2026-12-01", body: "stored", stored: true, figures: { a: 1 }, createdAt: "t" });
    expect(ds.figures).not.toHaveBeenCalled();
  });

  it("stored figures that do not parse still return the text", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Body: "stored", FiguresJson: "{bad" }]] });
    const res = mockRes();
    await c.dailySummary(req({ Day: "2026-12-01" }, { isAdmin: true }), res);
    expect(json(res).data).toMatchObject({ body: "stored", figures: null });
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Body: "s", FiguresJson: null }]] });
    const res2 = mockRes();
    await c.dailySummary(req({ Day: "2026-12-01" }, { isAdmin: true }), res2);
    expect(json(res2).data.figures).toBeNull();
  });

  it("an admin with no stored row, and a non-admin, get it built for themselves", async () => {
    ds.figures.mockResolvedValue({ totals: null });
    ds.format.mockReturnValue("built");
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    const res = mockRes();
    await c.dailySummary(req({ Day: "2026-11-30" }, { isAdmin: true }), res);
    expect(ds.figures).toHaveBeenCalledWith(1, "2026-11-30", 7);
    expect(json(res).data).toEqual({ day: "2026-11-30", body: "built", stored: false, figures: { totals: null }, createdAt: null });
    const res2 = mockRes();
    await c.dailySummary(req({}), res2);
    expect(sp()).toHaveLength(1); // the non-admin never reads the stored company text
    expect(json(res2).data.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("400 on a bad day", async () => {
    const res = mockRes();
    await c.dailySummary(req({ Day: "2026-13-01" }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("audit trace (F6)", () => {
  const { logActivity } = require("../../../src/utils/activityLogger");
  beforeEach(() => logActivity.mockReset());
  it("a void leaves one Deleted row; a refused void none", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(200, "Walk-in voided", { Id: 50 })]] });
    await c.save(req({ Id: 50, Void: 1 }), mockRes());
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ entityType: "WalkIn", entityId: 50, action: "Deleted", description: "Voided walk-in" }));
    logActivity.mockReset();
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[status(403, "Not yours to void", { Id: 50 })]] });
    await c.save(req({ Id: 50, Void: 1 }), mockRes());
    expect(logActivity).not.toHaveBeenCalled();
  });
});
