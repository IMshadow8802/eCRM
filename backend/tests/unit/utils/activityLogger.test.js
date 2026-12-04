jest.mock("../../../src/config/database", () => ({
  executeStoredProcedure: jest.fn(),
}));

const database = require("../../../src/config/database");
const { logActivity, ACTIONS } = require("../../../src/utils/activityLogger");

describe("activityLogger", () => {
  beforeEach(() => {
    database.executeStoredProcedure.mockReset();
    database.executeStoredProcedure.mockResolvedValue({ recordsets: [[{}]] });
  });

  const baseReq = {
    user: { UserId: 5, CompId: 1, BranchId: 2 },
    ip: "10.0.0.1",
    headers: { "user-agent": "jest" },
  };

  it("calls sp_SaveActivityLog with the canonical envelope", async () => {
    await logActivity({
      entityType: "Lead",
      entityId: 42,
      action: ACTIONS.CREATED,
      description: "Lead created for ACME",
      req: baseReq,
    });

    expect(database.executeStoredProcedure).toHaveBeenCalledWith(
      "sp_SaveActivityLog",
      expect.objectContaining({
        EntityType: "Lead",
        EntityId: 42,
        Action: "Created",
        Description: "Lead created for ACME",
        UserId: 5,
        CompId: 1,
        BranchId: 2,
        IpAddress: "10.0.0.1",
        UserAgent: "jest",
      })
    );
  });

  it("stringifies oldValue/newValue when provided", async () => {
    await logActivity({
      entityType: "Lead",
      entityId: 7,
      action: ACTIONS.TRANSFERRED,
      fieldName: "BranchId",
      oldValue: 2,
      newValue: 5,
      req: baseReq,
    });
    expect(database.executeStoredProcedure).toHaveBeenCalledWith(
      "sp_SaveActivityLog",
      expect.objectContaining({
        FieldName: "BranchId",
        OldValue: "2",
        NewValue: "5",
      })
    );
  });

  it("no-ops when req.user is missing", async () => {
    await logActivity({
      entityType: "Lead",
      entityId: 1,
      action: ACTIONS.CREATED,
      req: {},
    });
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("no-ops when required fields are missing", async () => {
    await logActivity({ entityType: "Lead", action: ACTIONS.CREATED, req: baseReq });
    await logActivity({ entityId: 1, action: ACTIONS.CREATED, req: baseReq });
    await logActivity({ entityType: "Lead", entityId: 1, req: baseReq });
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("swallows SP failures (audit must never break the operation)", async () => {
    database.executeStoredProcedure.mockRejectedValue(new Error("DB down"));
    await expect(
      logActivity({
        entityType: "Lead",
        entityId: 1,
        action: ACTIONS.CREATED,
        req: baseReq,
      })
    ).resolves.toBeUndefined();
  });

  it("takes the person from `user` when there is no session (sign-in)", async () => {
    await logActivity({
      entityType: "User", entityId: 9, action: ACTIONS.LOGIN_FAILED,
      req: { ip: "1.2.3.4", headers: {} }, user: { UserId: 9, CompId: 1, BranchId: null },
    });
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_SaveActivityLog",
      expect.objectContaining({ UserId: 9, CompId: 1, BranchId: 0, Action: "LoginFailed", IpAddress: "1.2.3.4", UserAgent: null }));
  });

  it("no-ops without a user id (an unknown username is never logged)", async () => {
    await logActivity({ entityType: "User", entityId: 0, action: ACTIONS.LOGIN_FAILED, req: {}, user: { CompId: 1 } });
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("cuts the description to the column size", async () => {
    await logActivity({ entityType: "Lead", entityId: 1, action: ACTIONS.DELETED, description: "x".repeat(900), req: baseReq });
    expect(database.executeStoredProcedure.mock.calls[0][1].Description).toHaveLength(500);
  });

  it("warns, does not throw, when the write fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    database.executeStoredProcedure.mockRejectedValue(new Error("DB down"));
    await logActivity({ entityType: "Lead", entityId: 1, action: ACTIONS.DELETED, req: baseReq });
    expect(warn).toHaveBeenCalledWith("activityLogger failed:", "DB down");
    warn.mockRestore();
  });

  it("ACTIONS exposes a stable set of action names", () => {
    expect(ACTIONS.CREATED).toBe("Created");
    expect(ACTIONS.UPDATED).toBe("Updated");
    expect(ACTIONS.DELETED).toBe("Deleted");
    expect(ACTIONS.TRANSFERRED).toBe("Transferred");
    expect(ACTIONS.STATUS_CHANGED).toBe("StatusChanged");
    expect(ACTIONS.RESTORED).toBe("Restored");
    expect(ACTIONS.PURGED).toBe("Purged");
  });
});
