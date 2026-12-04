jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));

const database = require("../../../src/config/database");
const c = require("../../../src/controllers/auditController");
const { mockRes } = require("../../helpers/mockRes");

const req = (body = {}) => ({ user: { UserId: 7, CompId: 5, BranchId: 2 }, body });
const json = (res) => res.json.mock.calls[0][0];
const row = (extra = {}) => ({
  ResponseCode: 200, ResponseMess: "OK", TotalRecords: 51, TotalPages: 3, CurrentPage: 1, PageSize: 25,
  Id: 1, EntityType: "Customer", EntityId: 31, Action: "Deleted", UserId: 3, UserName: "Asha", CreatedDate: "2026-12-02T10:00:00Z", ...extra,
});

beforeEach(() => database.executeStoredProcedure.mockReset());

describe("auditController.fetch", () => {
  it("passes the filters to sp_FetchActivityLog: the company from the session, the person from PersonId, whole days", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[row()]] });
    const res = mockRes();
    await c.fetch(req({ PersonId: "3", Action: "Deleted", EntityType: "Customer", FromDate: "2026-12-01", ToDate: "2026-12-02",
      SearchTerm: "  asha ", PageNumber: 2, PageSize: 25, CompId: 99, UserId: 1 }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchActivityLog", {
      CompId: 5, UserId: 3, Action: "Deleted", EntityType: "Customer",
      FromDate: "2026-12-01T00:00:00", ToDate: "2026-12-02T23:59:59", SearchTerm: "asha", PageNumber: 2, PageSize: 25,
    });
    expect(json(res).data.entries).toEqual([{ Id: 1, EntityType: "Customer", EntityId: 31, Action: "Deleted", UserId: 3, UserName: "Asha", CreatedDate: "2026-12-02T10:00:00Z" }]);
    expect(json(res).data.pagination).toEqual({ currentPage: 2, pageSize: 25, totalRecords: 51, totalPages: 3 });
  });

  it("no filters = nulls; an empty page has a zero total", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    const res = mockRes();
    await c.fetch({ user: { UserId: 7, CompId: 5 } }, res);
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ UserId: null, Action: null, EntityType: null, FromDate: null, ToDate: null, SearchTerm: null, PageNumber: 1 });
    expect(json(res).data).toEqual({ entries: [], pagination: { currentPage: 1, pageSize: 25, totalRecords: 0, totalPages: 0 } });
  });

  it.each([[{ FromDate: "01-12-2026" }], [{ ToDate: "2026-13-40" }], [{ FromDate: "2026-12-03", ToDate: "2026-12-01" }]])("400s bad dates %j", async (body) => {
    const res = mockRes();
    await c.fetch(req(body), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("500s when the DB throws", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await c.fetch(req(), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});
