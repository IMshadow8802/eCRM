jest.mock("../../../src/config/database", () => ({
  executeStoredProcedure: jest.fn(),
}));
jest.mock("../../../src/utils/activityLogger", () => ({
  ...jest.requireActual("../../../src/utils/activityLogger"),
  logActivity: jest.fn(),
}));
const { logActivity } = require("../../../src/utils/activityLogger");

const database = require("../../../src/config/database");
const customerController = require("../../../src/controllers/customerController");
const { mockRes } = require("../../helpers/mockRes");
const { accessForScope, mockAccess } = require("../../helpers/mockAccess");
const { scopeFor } = require("../../../src/middleware/access");

// Routes always run loadScope, so req.scope is present on every real request.
function baseReq(overrides = {}) {
  const req = rawReq(overrides);
  if (!req.access) req.access = accessForScope(req.scope, req.user.UserId);
  return req;
}
// A request whose req.access is built from modules, req.scope = customers scope.
function accessReq(modules, body = {}) {
  const access = mockAccess({ modules }, 7);
  return { user: { UserId: 7, CompId: 5, BranchId: 2 }, access, scope: scopeFor(access, "customers", 7), body };
}
function rawReq(overrides = {}) {
  return {
    user: { UserId: 7, CompId: 5, BranchId: 2, IsAdmin: false },
    scope: {
      reach: "Office",
      primaryBranchId: 2,
      branchIds: [2],
      ownerIds: null,
      canWriteBranchIds: [2],
      isAdmin: false,
    },
    body: {},
    ...overrides,
  };
}

const okRow = (extra = {}) => ({
  recordset: [{ Id: 31, ResponseCode: 200, ResponseMess: "Customer saved successfully", ...extra }],
});

beforeEach(() => {
  database.executeStoredProcedure.mockReset();
  logActivity.mockReset();
});

const FULL = {
  Name: "Sharma Traders", ContactPerson: "Rakesh Sharma", Mobile: "98765 43210", AltMobile: null,
  Email: "rakesh@sharma.in", Address: "12 MG Road", City: "Ghaziabad", State: "UP", Pincode: "201010",
  Remarks: "Walk-in regular",
};

// assertCustomerVisible's lookup (sp_FetchCustomerDetail RS1).
const mockExisting = (row = {}) => database.executeStoredProcedure.mockResolvedValueOnce({
  recordsets: [[{ Id: 31, BranchId: 2, CreatedBy: 7, ...row }], []],
});

describe("customerController.save", () => {
  it("creates: injects Id=0, CompId, the caller's BranchId and UserId, and forwards exactly the SP's columns", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(okRow());
    const res = mockRes();
    await customerController.save(baseReq({ body: { ...FULL, CompId: 999, IsActive: 0, Junk: "x" } }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_SaveCustomer", {
      Id: 0, CompId: 5, BranchId: 2, UserId: 7, MoveToBranchId: null,
      Name: "Sharma Traders", ContactPerson: "Rakesh Sharma", Mobile: "9876543210", AltMobile: null,
      Email: "rakesh@sharma.in", Address: "12 MG Road", City: "Ghaziabad", State: "UP", Pincode: "201010",
      Remarks: "Walk-in regular", GSTIN: null,
    });
    const params = database.executeStoredProcedure.mock.calls[0][1];
    expect(params).not.toHaveProperty("IsActive");
    expect(params).not.toHaveProperty("Junk");
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data.Id).toBe(31);
  });

  it("updates when Id > 0 after the visibility check, keeping the current office", async () => {
    mockExisting();
    database.executeStoredProcedure.mockResolvedValueOnce(okRow({ Id: 31 }));
    await customerController.save(baseReq({ body: { ...FULL, Id: "31" } }), mockRes());
    expect(database.executeStoredProcedure).toHaveBeenCalledTimes(2);
    // 132 gave @UserId no default: the visibility lookup must send the session person.
    expect(database.executeStoredProcedure.mock.calls[0]).toEqual(["sp_FetchCustomerDetail", { CompId: 5, CustomerId: 31, UserId: 7 }]);
    expect(database.executeStoredProcedure.mock.calls[1][1]).toMatchObject({ Id: 31, CompId: 5, BranchId: 2, MoveToBranchId: null });
  });

  it("moves a customer: passes MoveToBranchId when both offices are writable", async () => {
    mockExisting();
    database.executeStoredProcedure.mockResolvedValueOnce(okRow({ Id: 31 }));
    const req = baseReq({ body: { ...FULL, Id: 31, BranchId: 4 }, scope: { ...rawReq().scope, branchIds: [2, 4], canWriteBranchIds: [2, 4] } });
    await customerController.save(req, mockRes());
    expect(database.executeStoredProcedure.mock.calls[1][1]).toMatchObject({ BranchId: 2, MoveToBranchId: 4 });
  });

  it("editing a customer into another office needs write over both", async () => {
    mockExisting({ BranchId: 3 }); // visible, but current office 3 is not writable
    const res = mockRes();
    const req = baseReq({ body: { ...FULL, Id: 31, BranchId: 2 }, scope: { ...rawReq().scope, branchIds: [2, 3], canWriteBranchIds: [2] } });
    await customerController.save(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(database.executeStoredProcedure).not.toHaveBeenCalledWith("sp_SaveCustomer", expect.anything());
  });

  it("403s an edit of a customer outside customers reach", async () => {
    mockExisting({ BranchId: 9, CreatedBy: 3 });
    const res = mockRes();
    await customerController.save(baseReq({ body: { ...FULL, Id: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(database.executeStoredProcedure).toHaveBeenCalledTimes(1);
  });

  it("refuses an office the caller cannot write", async () => {
    const res = mockRes();
    await customerController.save(baseReq({ body: { ...FULL, BranchId: 4 } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("defaults the office to the caller's home office", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(okRow());
    await customerController.save(baseReq({ body: FULL }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ BranchId: 2 });
  });

  it("400s without a Name before touching the DB", async () => {
    const res = mockRes();
    await customerController.save(baseReq({ body: { ...FULL, Name: "   " } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toMatchObject({ code: "VALIDATION_ERROR", message: "Name is required" });
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  // Spec §1: sp_SaveCustomer requires mobile OR email. Refusing here names the
  // rule; the SP enforces it too.
  it("400s when neither Mobile nor Email is given", async () => {
    const res = mockRes();
    await customerController.save(baseReq({ body: { Name: "Nobody", Mobile: "", Email: null } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].message).toBe("Mobile or Email is required");
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("accepts email-only and mobile-only customers", async () => {
    database.executeStoredProcedure.mockResolvedValue(okRow());
    await customerController.save(baseReq({ body: { Name: "A", Email: "a@x.in" } }), mockRes());
    await customerController.save(baseReq({ body: { Name: "B", Mobile: "9876500000" } }), mockRes());
    expect(database.executeStoredProcedure).toHaveBeenCalledTimes(2);
  });

  it("400s a mobile that cannot be ten digits, before touching the DB", async () => {
    const res = mockRes();
    await customerController.save(baseReq({ body: { Name: "B", Mobile: "111" } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].message).toBe("Mobile number must be 10 digits");
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("forwards the GSTIN, upper-cased and unspaced", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(okRow());
    await customerController.save(baseReq({ body: { ...FULL, GSTIN: " 24abcde1234f1z5 " } }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1].GSTIN).toBe("24ABCDE1234F1Z5");
  });

  // Spec §1: unique filtered index on (CompId, Mobile) WHERE IsActive = 1 —
  // the SP answers 409 and the controller must not flatten it into a 500.
  it("surfaces the SP's 409 on a duplicate mobile", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordset: [{ Id: 0, ResponseCode: 409, ResponseMess: "A customer with this mobile already exists" }],
    });
    const res = mockRes();
    await customerController.save(baseReq({ body: FULL }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0]).toMatchObject({ success: false, code: "SP_ERROR", message: "A customer with this mobile already exists" });
  });

  it("handles DB error as 500", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await customerController.save(baseReq({ body: FULL }), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("customerController.fetch", () => {
  it("forwards CompId + filters, defaults paging to 1/25 and IsActive to 1, maps two recordsets", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [{ Id: 31, Name: "Sharma Traders", OpenTickets: 2, TotalTickets: 5 }],
        [{ CurrentPage: 1, PageSize: 25, TotalRecords: 1, TotalPages: 1 }],
      ],
    });
    const res = mockRes();
    await customerController.fetch(baseReq({ body: { SearchTerm: "  sharma ", BranchId: "3" } }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchCustomers", {
      CompId: 5, PageNumber: 1, PageSize: 25, SearchTerm: "sharma", BranchId: 3, IsActive: 1,
      UserId: 7, AccessibleBranchIdsJson: "[2]", OwnerIdsJson: null,
    });
    const { data } = res.json.mock.calls[0][0];
    expect(data.customers).toHaveLength(1);
    expect(data.pagination).toEqual({ currentPage: 1, pageSize: 25, totalRecords: 1, totalPages: 1 });
  });

  // REGRESSION guard (controllerKit): PageSize must never reach SQL Server raw.
  it("clamps PageSize to 1000 and echoes the clamped value when the SP returns no pagination row", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    const res = mockRes();
    await customerController.fetch(baseReq({ body: { PageNumber: 3, PageSize: 99999 } }), res);
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ PageNumber: 3, PageSize: 1000 });
    expect(res.json.mock.calls[0][0].data.pagination).toEqual({ currentPage: 3, pageSize: 1000, totalRecords: 0, totalPages: 1 });
  });

  const adminScope = { reach: "Company", primaryBranchId: 2, branchIds: null, ownerIds: null, canWriteBranchIds: null, isAdmin: true };

  it("sends IsActive 0 for an admin's explicit false and nulls a junk BranchId / blank search", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    await customerController.fetch(baseReq({ scope: adminScope, body: { IsActive: false, BranchId: "abc", SearchTerm: "  " } }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ IsActive: 0, BranchId: null, SearchTerm: null });
  });

  // REGRESSION (T6 live test): a non-admin posting IsActive 0 read the recycle bin.
  it("T6 regression: a non-admin always gets live customers, whatever IsActive says", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    await customerController.fetch(baseReq({ body: { IsActive: 0 } }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ IsActive: 1 });
  });

  it("passes the customers scope (office + CreatedBy owner)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    await customerController.fetch(accessReq([["customers", "v", "Office"]]), mockRes());
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchCustomers",
      expect.objectContaining({ UserId: 7, AccessibleBranchIdsJson: "[2]", OwnerIdsJson: null }));
  });

  it("handles DB error as 500", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await customerController.fetch(baseReq(), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("customerController.detail", () => {
  const COMPLAINTS_OWN = [["customers", "v", "Office"], ["complaints", "v", "Own"]];

  it("gates RS1 by customers in Node; the database narrows the complaints (CompId, CustomerId, UserId only)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [{ Id: 31, Name: "Sharma Traders", BranchId: 2, CreatedBy: 3 }],
        [{ Id: 4, TicketNo: "TKT-000004", StatusCode: "open", IsOverdue: true }],
      ],
    });
    const res = mockRes();
    const req = accessReq(COMPLAINTS_OWN, { CustomerId: "31" });
    await customerController.detail(req, res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchCustomerDetail", {
      CompId: 5, CustomerId: 31, UserId: 7,
    });
    const { data } = res.json.mock.calls[0][0];
    expect(data.customer.Id).toBe(31);
    expect(data.tickets).toHaveLength(1);
  });

  // REGRESSION F4: the old call sent the complaints lists (Node-judged RS2).
  it("F4 regression: customer detail no longer passes complaint lists", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 31, BranchId: 2, CreatedBy: 3 }], []] });
    await customerController.detail(accessReq([["customers", "v", "Office"]], { CustomerId: 31 }), mockRes());
    const params = database.executeStoredProcedure.mock.calls[0][1];
    expect(params).not.toHaveProperty("AccessibleBranchIdsJson");
    expect(params).not.toHaveProperty("OwnerIdsJson");
  });

  it("takes the person from the session, never the body", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 31, BranchId: 2, CreatedBy: 7 }], []] });
    await customerController.detail(baseReq({ body: { CustomerId: 31, UserId: 99, CompId: 98 } }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toEqual({ CompId: 5, CustomerId: 31, UserId: 7 });
  });

  it("500s without a session person (NO_ACTOR), before touching the DB", async () => {
    const res = mockRes();
    await customerController.detail(baseReq({ user: { CompId: 5 }, body: { CustomerId: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  // REGRESSION (final review m5, X404): a hidden customer used to answer 403
  // while a missing one answered 404, so an Own agent could walk ids and learn
  // which customers exist. Both now read the same.
  it("answers a customer outside customers reach exactly like a missing one", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 31, BranchId: 9, CreatedBy: 3 }], []] });
    const hidden = mockRes();
    await customerController.detail(accessReq(COMPLAINTS_OWN, { CustomerId: 31 }), hidden);
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    const missing = mockRes();
    await customerController.detail(accessReq(COMPLAINTS_OWN, { CustomerId: 32 }), missing);
    expect(hidden.status).toHaveBeenCalledWith(404);
    const strip = ({ timestamp, ...rest }) => rest;
    expect(strip(hidden.json.mock.calls[0][0])).toEqual(strip(missing.json.mock.calls[0][0]));
  });

  // REGRESSION (T6 live test): a non-admin could open a binned customer by id.
  it("T6 regression: a deleted customer reads as missing to a non-admin, opens for an admin", async () => {
    const binned = { recordsets: [[{ Id: 31, BranchId: 2, CreatedBy: 7, IsActive: false }], []] };
    database.executeStoredProcedure.mockResolvedValueOnce(binned);
    const res = mockRes();
    await customerController.detail(baseReq({ body: { CustomerId: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    database.executeStoredProcedure.mockResolvedValueOnce(binned);
    const admin = mockRes();
    const scope = { reach: "Company", primaryBranchId: 2, branchIds: null, ownerIds: null, canWriteBranchIds: null, isAdmin: true };
    await customerController.detail(baseReq({ scope, body: { CustomerId: 31 } }), admin);
    expect(admin.json.mock.calls[0][0].data.customer.Id).toBe(31);
  });

  it("T6 regression: a non-admin cannot edit a deleted customer (403 before the save)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 31, BranchId: 2, CreatedBy: 7, IsActive: false }]] });
    const res = mockRes();
    await customerController.save(baseReq({ body: { Id: 31, Name: "X", Mobile: "9811111111" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(database.executeStoredProcedure).toHaveBeenCalledTimes(1);
  });

  it("400s without a CustomerId before touching the DB", async () => {
    const res = mockRes();
    await customerController.detail(baseReq({ body: { CustomerId: "x" } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].message).toBe("CustomerId is required");
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("404s when the customer does not exist in this company", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], []] });
    const res = mockRes();
    await customerController.detail(baseReq({ body: { CustomerId: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json.mock.calls[0][0]).toMatchObject({ code: "NOT_FOUND" });
  });

  it("tolerates a missing recordsets array (404, not a TypeError)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({});
    const res = mockRes();
    await customerController.detail(baseReq({ body: { CustomerId: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("handles DB error as 500", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await customerController.detail(baseReq({ body: { CustomerId: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("customerController.delete", () => {
  it("calls sp_DeleteCustomer with Id, CompId and the deleter, and logs it", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordset: [{ Id: 31, ResponseCode: 200, ResponseMess: "Customer deleted successfully" }],
    });
    const res = mockRes();
    const req = baseReq({ body: { Id: 31 } });
    await customerController.delete(req, res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_DeleteCustomer", { Id: 31, CompId: 5, UserId: 7 });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ entityType: "Customer", entityId: 31, action: "Deleted", req }));
  });

  // Spec §3: soft delete, 409 while any ticket references the customer.
  it("surfaces the SP's 409 when tickets still reference the customer", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordset: [{ Id: 31, ResponseCode: 409, ResponseMess: "Customer has 3 complaint(s) and cannot be deleted" }],
    });
    const res = mockRes();
    await customerController.delete(baseReq({ body: { Id: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].message).toMatch(/cannot be deleted/);
    expect(logActivity).not.toHaveBeenCalled();
  });

  it("400s without an Id", async () => {
    const res = mockRes();
    await customerController.delete(baseReq({ body: {} }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("falls back to ResponseMessage when ResponseMess is absent", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordset: [{ ResponseCode: 200, ResponseMessage: "Deleted via ResponseMessage" }],
    });
    const res = mockRes();
    await customerController.delete(baseReq({ body: { Id: 31 } }), res);
    expect(res.json.mock.calls[0][0].message).toBe("Deleted via ResponseMessage");
  });

  it("handles DB error as 500", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await customerController.delete(baseReq({ body: { Id: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("customer audit rows on save", () => {
  it("a create logs Created with the new id", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(okRow({ Id: 44 }));
    await customerController.save(baseReq({ body: FULL }), mockRes());
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
      entityType: "Customer", entityId: 44, action: "Created", description: "Added customer Sharma Traders" }));
  });

  it("an edit logs Updated", async () => {
    mockExisting();
    database.executeStoredProcedure.mockResolvedValueOnce(okRow());
    await customerController.save(baseReq({ body: { ...FULL, Id: 31 } }), mockRes());
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ entityId: 31, action: "Updated" }));
  });

  it("a refused save logs nothing", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordset: [{ ResponseCode: 409, ResponseMess: "Mobile taken" }] });
    const res = mockRes();
    await customerController.save(baseReq({ body: FULL }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(logActivity).not.toHaveBeenCalled();
  });
});

describe("customer recycle bin (170)", () => {
  const ok = (extra = {}) => ({ recordset: [{ Id: 31, ResponseCode: 200, ResponseMess: "Done", ...extra }] });

  it("restore calls sp_RestoreCustomer with the restorer and logs Restored", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(ok());
    const res = mockRes();
    await customerController.restore(baseReq({ body: { Id: "31" } }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_RestoreCustomer", { Id: 31, CompId: 5, UserId: 7 });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ entityId: 31, action: "Restored" }));
  });

  it("restore relays the 409 when the mobile is taken again, and logs nothing", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordset: [{ Id: 31, ResponseCode: 409, ResponseMess: "Another customer in this office now has this mobile number" }] });
    const res = mockRes();
    await customerController.restore(baseReq({ body: { Id: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(logActivity).not.toHaveBeenCalled();
  });

  it("purge calls sp_PurgeCustomer and logs Purged with the name", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce(ok({ Name: "Sharma Traders" }));
    const res = mockRes();
    await customerController.purge(baseReq({ body: { Id: 31 } }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_PurgeCustomer", { Id: 31, CompId: 5 });
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "Purged", description: "Deleted customer Sharma Traders forever" }));
  });

  it("purge relays the 409 while records point at the customer", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordset: [{ Id: 31, ResponseCode: 409, ResponseMess: "Complaints, leads, quotations or walk-ins still point at this customer" }] });
    const res = mockRes();
    await customerController.purge(baseReq({ body: { Id: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(logActivity).not.toHaveBeenCalled();
  });

  it.each(["restore", "purge"])("%s 400s without an Id", async (fn) => {
    const res = mockRes();
    await customerController[fn](baseReq({ body: { Id: "x" } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("purge 500s on a DB error", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await customerController.purge(baseReq({ body: { Id: 31 } }), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});
