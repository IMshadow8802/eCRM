jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));
const database = require("../../../src/config/database");
const c = require("../../../src/controllers/routingController");
const { mockRes } = require("../../helpers/mockRes");

const req = (body) => ({ user: { UserId: 7, CompId: 5 }, body });
beforeEach(() => database.executeStoredProcedure.mockReset());

describe("routingController.nearest", () => {
  it("passes the caller's company and the trimmed PIN; returns the stores", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ BranchId: 25, BranchName: "EP Rohini", MatchLen: 6, Rnk: 1 }]] });
    const res = mockRes();
    await c.nearest(req({ Pincode: " 110085 ", CompId: 99 }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_RoutePin", { CompId: 5, Pincode: "110085", Top: 3 });
    expect(res.json.mock.calls[0][0].data).toEqual({ stores: [{ BranchId: 25, BranchName: "EP Rohini", MatchLen: 6, Rnk: 1 }] });
  });

  it.each([["11008"], ["011008"], ["1100855"], ["abcdef"], [null]])("a bad PIN (%s) is 400 before the DB", async (Pincode) => {
    const res = mockRes();
    await c.nearest(req({ Pincode }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("no showroom shares the PIN area: an empty list, not an error", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    const res = mockRes();
    await c.nearest(req({ Pincode: "560001" }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data).toEqual({ stores: [] });
  });
});
