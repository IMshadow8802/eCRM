jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));

const database = require("../../../src/config/database");
const branchController = require("../../../src/controllers/branchController");
const { mockRes } = require("../../helpers/mockRes");

const req = (body) => ({ user: { UserId: 7, CompId: 5, BranchId: 2 }, body, ip: "1.1.1.1", headers: {} });
beforeEach(() => database.executeStoredProcedure.mockReset());

describe("branchController.saveBranch", () => {
  it("162: passes Kind / Pincode / StockCode trimmed; '' clears, absent leaves (null)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 11, ResponseCode: 200, ResponseMess: "Office saved" }]] });
    await branchController.saveBranch(req({ Id: 11, BranchName: "Rohini", Kind: "store", Pincode: " 110085 ", StockCode: "" }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ Kind: "store", Pincode: "110085", StockCode: "" });
  });

  it("169: passes Latitude / Longitude trimmed when the form sends them; '' clears", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 25, ResponseCode: 200, ResponseMess: "Office saved" }]] });
    await branchController.saveBranch(req({ Id: 25, BranchName: "Rohini", Latitude: " 28.7063 ", Longitude: 77.1088 }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ Latitude: "28.7063", Longitude: "77.1088" });
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 25, ResponseCode: 200, ResponseMess: "Office saved" }]] });
    await branchController.saveBranch(req({ Id: 25, BranchName: "Rohini", Latitude: "", Longitude: "" }), mockRes());
    const saves = database.executeStoredProcedure.mock.calls.filter(([n]) => n === "sp_SaveBranch");
    expect(saves[1][1]).toMatchObject({ Latitude: "", Longitude: "" });
  });

  it("175: passes Ownership only when the form sends it (absent leaves it)", async () => {
    database.executeStoredProcedure.mockResolvedValue({ recordsets: [[{ Id: 25, ResponseCode: 200, ResponseMess: "Office saved" }]] });
    await branchController.saveBranch(req({ Id: 25, BranchName: "Rohini", Ownership: " franchise " }), mockRes());
    await branchController.saveBranch(req({ Id: 25, BranchName: "Rohini" }), mockRes());
    const saves = database.executeStoredProcedure.mock.calls;
    expect(saves[0][1]).toMatchObject({ Ownership: "franchise" });
    expect(saves[1][1]).not.toHaveProperty("Ownership");
  });

  it("175: relays the SP's 400 on an unknown ownership", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 25, ResponseCode: 400, ResponseMess: "Ownership must be company or franchise" }]] });
    const res = mockRes();
    await branchController.saveBranch(req({ Id: 25, BranchName: "Rohini", Ownership: "leased" }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].message).toBe("Ownership must be company or franchise");
  });

  it("169: relays the SP's 400 when only one coordinate is given", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 25, ResponseCode: 400, ResponseMess: "Give both latitude and longitude, or neither" }]] });
    const res = mockRes();
    await branchController.saveBranch(req({ Id: 25, BranchName: "Rohini", Latitude: "28.7" }), res);
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ Latitude: "28.7", Longitude: null });
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("162: relays the SP's 409 on a taken stock code", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 0, ResponseCode: 409, ResponseMess: "Another office already has this stock code" }]] });
    const res = mockRes();
    await branchController.saveBranch(req({ BranchName: "X", StockCode: "rohini" }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].message).toBe("Another office already has this stock code");
  });

  it("passes fields and CompId, returns the id, logs a create", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 9, ResponseCode: 201, ResponseMess: "Created" }]] });
    const res = mockRes();
    await branchController.saveBranch(req({ BranchName: "Pune", ParentId: "1", Address: "MG Rd" }), res);
    expect(database.executeStoredProcedure.mock.calls[0]).toEqual(["sp_SaveBranch",
      { Id: 0, BranchName: "Pune", ParentId: 1, Address: "MG Rd", IsActive: 1, CompId: 5, Kind: null, Pincode: null, StockCode: null }]);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0]).toMatchObject({ success: true, data: { id: 9 } });
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_SaveActivityLog",
      expect.objectContaining({ EntityType: "Branch", EntityId: 9, Action: "Created" }));
  });

  it("edit: keeps Id, null parent/address, IsActive false -> 0, logs an update", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 4, ResponseCode: 200, ResponseMess: "Saved" }]] });
    await branchController.saveBranch(req({ Id: 4, BranchName: "Old", IsActive: false }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toEqual(
      { Id: 4, BranchName: "Old", ParentId: null, Address: null, IsActive: 0, CompId: 5, Kind: null, Pincode: null, StockCode: null });
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_SaveActivityLog",
      expect.objectContaining({ Action: "Updated" }));
  });

  it("surfaces the SP's 400 for a loop, with no audit row", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 400, ResponseMess: "Office tree would loop" }]] });
    const res = mockRes();
    await branchController.saveBranch(req({ Id: 4, BranchName: "A", ParentId: 4 }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toMatchObject({ success: false, data: null, message: "Office tree would loop" });
    expect(database.executeStoredProcedure).toHaveBeenCalledTimes(1);
  });

  it("500s when the SP throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await branchController.saveBranch(req({ BranchName: "A" }), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].code).toBe("BRANCH_SAVE_ERROR");
  });
});
