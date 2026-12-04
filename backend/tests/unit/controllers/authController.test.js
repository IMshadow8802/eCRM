jest.mock("../../../src/config/database", () => ({
  executeStoredProcedure: jest.fn(),
}));
jest.mock("../../../src/utils/encryption", () => ({
  comparePassword: jest.fn(),
}));
jest.mock("../../../src/services/sessionService", () => ({ start: jest.fn(), end: jest.fn() }));
jest.mock("../../../src/utils/activityLogger", () => ({
  ...jest.requireActual("../../../src/utils/activityLogger"),
  logActivity: jest.fn(),
}));
const { logActivity } = require("../../../src/utils/activityLogger");
jest.mock("jsonwebtoken", () => ({
  sign: jest.fn(() => "fake.jwt.token"),
}));

const jwt = require("jsonwebtoken");
const sessionService = require("../../../src/services/sessionService");
const database = require("../../../src/config/database");
const { comparePassword } = require("../../../src/utils/encryption");
const { buildAccess, publicAccess } = require("../../../src/middleware/access");
const authController = require("../../../src/controllers/authController");
const { mockRes } = require("../../helpers/mockRes");

// sp_FetchUserAccess: head, modules, office lists, team owners
const ACCESS_RS = {
  recordsets: [
    [{ PrimaryBranchId: 2, IsActive: 1, IsAdmin: 0, CanSeeSensitive: 1 }],
    [{ Module: "leads", CanView: 1, CanAdd: 1, CanEdit: 0, CanDelete: 0, Reach: "Office" }],
    [{ Reach: "Office", BranchId: 2, CanWrite: 1 }],
    [],
  ],
};

beforeEach(() => {
  database.executeStoredProcedure.mockReset();
  comparePassword.mockReset();
  process.env.JWT_SECRET = "test-secret";
  sessionService.start.mockReset().mockResolvedValue({ sessionId: "sid-1", expiresAt: new Date("2026-10-07T14:30:00Z"), showNotice: false });
  sessionService.end.mockReset().mockResolvedValue({ Ended: 1 });
  jwt.sign.mockClear();
  logActivity.mockReset();
});

describe("authController.login response shape", () => {
  it("returns user + company keyed PascalCase matching tblUser/tblCompany", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [
          {
            ResponseCode: 200,
            ResponseMess: "Login successful",
            UserId: 42,
            UserName: "alice",
            FullName: "Alice Nguyen",
            Email: "alice@example.com",
            JobTitle: "Engineer",
            HourlyRate: 55,
            BranchId: 2,
            CompId: 1,
            IsAdmin: true,
            UserActive: true,
            Password: "bcrypt-hash",
            CompName: "Acme",
            CompAddress: "123 Main",
            CompPhone: "555",
            CompState: "CA",
            CompStateCode: "CA",
            CompEmail: "ops@acme.example",
            CompWebSite: "acme.example",
            CompGSTIN: "GSTIN",
          },
        ],
        [],
      ],
    });
    comparePassword.mockResolvedValueOnce(true);
    database.executeStoredProcedure.mockResolvedValueOnce(ACCESS_RS);

    const res = mockRes();
    await authController.login(
      { body: { username: "alice", password: "pw" } },
      res,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const payload = res.json.mock.calls[0][0];
    expect(payload.success).toBe(true);
    expect(payload.data.user).toEqual({
      Id: 42,
      Username: "alice",
      FullName: "Alice Nguyen",
      Email: "alice@example.com",
      JobTitle: "Engineer",
      HourlyRate: 55,
      BranchId: 2,
      CompId: 1,
      IsAdmin: true,
      IsActive: true,
    });
    expect(payload.data.company).toEqual({
      CompId: 1,
      CompName: "Acme",
      CompAddress: "123 Main",
      CompPhone: "555",
      CompState: "CA",
      CompStateCode: "CA",
      CompEmail: "ops@acme.example",
      CompWebSite: "acme.example",
      CompGSTIN: "GSTIN",
    });
    // Regression guard: no legacy camelCase leaks into the wire payload.
    expect(payload.data.user).not.toHaveProperty("userid");
    expect(payload.data.user).not.toHaveProperty("fullName");
    expect(payload.data.company).not.toHaveProperty("compId");
  });

  it("threads a menu row's Route through to the permissions payload", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [
          {
            ResponseCode: 200,
            ResponseMess: "Login successful",
            UserId: 42,
            UserName: "alice",
            UserActive: true,
            Password: "bcrypt-hash",
            CompId: 1,
            BranchId: 2,
          },
        ],
        [
          {
            MenuId: 30,
            ParentId: 0,
            Description: "Support",
            Route: "/support",
            CanView: 1,
          },
          {
            MenuId: 31,
            ParentId: 30,
            Description: "Ticket Board",
            Route: "/support/board",
            CanView: 1,
          },
        ],
      ],
    });
    comparePassword.mockResolvedValueOnce(true);
    database.executeStoredProcedure.mockResolvedValueOnce(ACCESS_RS);

    const res = mockRes();
    await authController.login({ body: { username: "alice", password: "pw" } }, res);

    const payload = res.json.mock.calls[0][0];
    const raw = payload.data.permissions.rawPermissions;
    expect(raw.find((m) => m.menuid === 31).route).toBe("/support/board");
    expect(raw.find((m) => m.menuid === 30).route).toBe("/support");
  });

  // Audit 2026-10-12 (A2): an unknown username and a wrong password get the SAME
  // answer, or the login form tells an outsider which accounts exist.
  const BAD_LOGIN = { code: "INVALID_CREDENTIALS", message: "Incorrect username or password", success: false };

  it("rejects a wrong password with 401 and the shared wording", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 200, ResponseMess: "ok", UserId: 1, Password: "bcrypt-hash" }], []],
    });
    comparePassword.mockResolvedValueOnce(false);

    const res = mockRes();
    await authController.login({ body: { username: "x", password: "wrong" } }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json.mock.calls[0][0]).toMatchObject(BAD_LOGIN);
  });

  it("answers an unknown username exactly like a wrong password", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 404, ResponseMess: "Username does not exist" }], []],
    });

    const res = mockRes();
    await authController.login({ body: { username: "ghost", password: "anything" } }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json.mock.calls[0][0]).toMatchObject(BAD_LOGIN);
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toMatch(/exist|USER_NOT_FOUND/);
  });

  // Timing: bcrypt costs ~300 ms, so skipping it for an unknown name would
  // still tell the two cases apart by response time.
  it("still runs a password check for an unknown username, against a real bcrypt hash", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 404, ResponseMess: "Username does not exist" }], []],
    });
    await authController.login({ body: { username: "ghost", password: "anything" } }, mockRes());
    expect(comparePassword).toHaveBeenCalledTimes(1);
    expect(comparePassword).toHaveBeenCalledWith("anything", expect.stringMatching(/^\$2[aby]\$12\$.{53}$/));
  });

  it("returns 403 + USER_INACTIVE when sp_ValidateUser reports the account is disabled", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [
          {
            ResponseCode: 403,
            ResponseMess: "Account is inactive",
          },
        ],
        [],
      ],
    });

    const res = mockRes();
    await authController.login(
      { body: { username: "disabled", password: "anything" } },
      res,
    );

    expect(res.status).toHaveBeenCalledWith(403);
    const payload = res.json.mock.calls[0][0];
    expect(payload.code).toBe("USER_INACTIVE");
    expect(payload.message).toBe("Account is inactive");
    expect(comparePassword).not.toHaveBeenCalled();
  });

  it("rejects missing credentials with 400", async () => {
    const res = mockRes();
    await authController.login({ body: {} }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].code).toBe("VALIDATION_ERROR");
  });

  it("falls back to INVALID_CREDENTIALS for unmapped SP response codes", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 401, ResponseMess: "Nope" }], []],
    });
    const res = mockRes();
    await authController.login({ body: { username: "x", password: "y" } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json.mock.calls[0][0].code).toBe("INVALID_CREDENTIALS");
  });

  it("500s with LOGIN_ERROR when the DB throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await authController.login({ body: { username: "x", password: "y" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].code).toBe("LOGIN_ERROR");
  });
});

describe("authController.login multi-identifier + profile fields", () => {
  const userRow = (over = {}) => ({
    ResponseCode: 200,
    ResponseMess: "ok",
    UserId: 5,
    UserName: "alice",
    Password: "bcrypt-hash",
    UserActive: true,
    CompId: 1,
    BranchId: 2,
    ...over,
  });

  it("accepts an email/mobile identifier and passes it to sp_ValidateUser", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[userRow()], []],
    });
    comparePassword.mockResolvedValueOnce(true);
    database.executeStoredProcedure.mockResolvedValueOnce(ACCESS_RS);

    const res = mockRes();
    await authController.login(
      { body: { identifier: "alice@example.com", password: "pw" } },
      res,
    );

    expect(database.executeStoredProcedure).toHaveBeenCalledWith(
      "sp_ValidateUser",
      { identifier: "alice@example.com" },
    );
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("still accepts the legacy `username` field as the identifier", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[userRow()], []],
    });
    comparePassword.mockResolvedValueOnce(true);
    database.executeStoredProcedure.mockResolvedValueOnce(ACCESS_RS);

    const res = mockRes();
    await authController.login({ body: { username: "alice", password: "pw" } }, res);

    expect(database.executeStoredProcedure).toHaveBeenCalledWith(
      "sp_ValidateUser",
      { identifier: "alice" },
    );
  });

  it("threads Mobile + Avatar into the user payload", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [userRow({ Mobile: "9998887777", Avatar: "emoji:🚀" })],
        [],
      ],
    });
    comparePassword.mockResolvedValueOnce(true);
    database.executeStoredProcedure.mockResolvedValueOnce(ACCESS_RS);

    const res = mockRes();
    await authController.login({ body: { identifier: "alice", password: "pw" } }, res);

    const user = res.json.mock.calls[0][0].data.user;
    expect(user.Mobile).toBe("9998887777");
    expect(user.Avatar).toBe("emoji:🚀");
  });
});

// The public hashPassword endpoint (bcrypt oracle + SQL snippet echo) is gone.
describe("authController hashPassword removal", () => {
  it("no longer exposes a hashPassword handler", () => {
    expect(authController.hashPassword).toBeUndefined();
  });
});

describe("authController.getUserPermissions", () => {
  const baseReq = (overrides = {}) => ({
    params: { userId: "7" },
    user: { UserId: 7, IsAdmin: false },
    ...overrides,
  });

  it("400s without a userId param", async () => {
    const res = mockRes();
    await authController.getUserPermissions(baseReq({ params: {} }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("403s a non-admin asking for someone else's permissions", async () => {
    const res = mockRes();
    await authController.getUserPermissions(
      baseReq({ params: { userId: "9" } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].code).toBe("ACCESS_DENIED");
  });

  it("returns the mapped menu tree for the caller's own permissions", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [
          { ResponseCode: 200, MenuId: 1, ParentId: 0, Description: "Sales", Route: "/sales", CanView: 1 },
          { ResponseCode: 200, MenuId: 2, ParentId: 1, Description: "Leads", Route: "/sales/leads", CanView: 1 },
        ],
      ],
    });
    const res = mockRes();
    await authController.getUserPermissions(baseReq(), res);
    expect(res.status).toHaveBeenCalledWith(200);
    const data = res.json.mock.calls[0][0].data;
    expect(data.userId).toBe(7);
    expect(data.totalItems).toBe(2);
    expect(data.menuItems[0].children).toHaveLength(1);
  });

  it("404s when the SP reports no permissions", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 404, MenuId: null }]],
    });
    const res = mockRes();
    await authController.getUserPermissions(baseReq(), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("500s when the DB throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await authController.getUserPermissions(baseReq(), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].code).toBe("PERMISSIONS_ERROR");
  });
});

describe("authController login access block", () => {
  it("login returns data.access built from sp_FetchUserAccess, without the office lists", async () => {
    database.executeStoredProcedure
      .mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, ResponseMess: "ok", UserId: 5, UserName: "a", Password: "h", UserActive: true, CompId: 1, BranchId: 2, IsAdmin: 0 }], []] })
      .mockResolvedValueOnce(ACCESS_RS);
    comparePassword.mockResolvedValueOnce(true);
    const res = mockRes();
    await authController.login({ body: { username: "a", password: "pw" } }, res);

    expect(database.executeStoredProcedure).toHaveBeenNthCalledWith(2, "sp_FetchUserAccess", { UserId: 5, CompId: 1 });
    const { access, permissions } = res.json.mock.calls[0][0].data;
    expect(access).toEqual({
      isAdmin: false, canSeeSensitive: true, primaryBranchId: 2,
      modules: { leads: { view: true, add: true, edit: false, delete: false, reach: "Office", assignReach: null } },
    });
    expect(permissions).toMatchObject({ menuItems: [], rawPermissions: [], totalMenuItems: 0, hasAdminAccess: false });
  });

  it("does not return 200 when sp_FetchUserAccess throws after a valid password", async () => {
    database.executeStoredProcedure
      .mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, UserId: 5, CompId: 1, Password: "h" }], []] })
      .mockRejectedValueOnce(new Error("access down"));
    comparePassword.mockResolvedValueOnce(true);
    const res = mockRes();
    await authController.login({ body: { username: "a", password: "pw" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0]).toMatchObject({ success: false, code: "LOGIN_ERROR" });
    expect(res.json.mock.calls[0][0].data).toBeUndefined();
  });

  it("does not fetch access for a failed password", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, UserId: 5, Password: "h" }], []] });
    comparePassword.mockResolvedValueOnce(false);
    await authController.login({ body: { username: "a", password: "pw" } }, mockRes());
    expect(database.executeStoredProcedure).toHaveBeenCalledTimes(1);
  });
});

describe("authController access carries Can assign to (Task 15)", () => {
  const RS = { recordsets: [ACCESS_RS.recordsets[0],
    [{ Module: "leads", CanView: 1, CanAdd: 1, CanEdit: 1, CanDelete: 0, Reach: "Office", AssignReach: "OfficeTree" },
     { Module: "people", CanView: 1, CanAdd: 0, CanEdit: 0, CanDelete: 0, Reach: "Own", AssignReach: "Company" }],
    ACCESS_RS.recordsets[2], []] };

  it("login payload carries assignReach", async () => {
    database.executeStoredProcedure
      .mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, ResponseMess: "ok", UserId: 5, UserName: "a", Password: "h", UserActive: true, CompId: 1, BranchId: 2, IsAdmin: 0 }], []] })
      .mockResolvedValueOnce(RS);
    comparePassword.mockResolvedValueOnce(true);
    const res = mockRes();
    await authController.login({ body: { username: "a", password: "pw" } }, res);
    const { modules } = res.json.mock.calls[0][0].data.access;
    expect(modules.leads.assignReach).toBe("OfficeTree");
    expect(modules.people.assignReach).toBeNull(); // only leads/complaints have one
  });

  it("fetchMyAccess carries assignReach", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[]] });
    const res = mockRes();
    await authController.fetchMyAccess({ user: { UserId: 5 }, access: buildAccess(RS.recordsets, 5) }, res);
    expect(res.json.mock.calls[0][0].data.access.modules.leads.assignReach).toBe("OfficeTree");
  });
});

describe("authController.fetchMyAccess", () => {
  it("returns access + menu rights for the token's user", async () => {
    const access = buildAccess(ACCESS_RS.recordsets, 5);
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[
        { MenuId: 1, ParentId: 0, Description: "Sales", Route: "/sales", CanView: 1 },
        { MenuId: 2, ParentId: 1, Description: "Leads", Route: "/sales/leads", CanView: 1 },
        { MenuId: null },
      ]],
    });
    const res = mockRes();
    await authController.fetchMyAccess({ user: { UserId: 5 }, access }, res);

    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchUserMenus", { UserId: 5 });
    expect(res.status).toHaveBeenCalledWith(200);
    const data = res.json.mock.calls[0][0].data;
    expect(data.access).toEqual(publicAccess(access));
    expect(data.access).not.toHaveProperty("lists");
    expect(data.permissions.rawPermissions).toHaveLength(2);
    expect(data.permissions.menuItems[0].children).toHaveLength(1);
  });

  it("threads tblMenu.SortOrder (110) through as sortOrder; null before 110 is applied", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[
        { MenuId: 1, ParentId: 0, Description: "Sales", Route: "/sales", CanView: 1, SortOrder: 50 },
        { MenuId: 2, ParentId: 1, Description: "Leads", Route: "/sales/leads", CanView: 1 },
      ]],
    });
    const res = mockRes();
    await authController.fetchMyAccess({ user: { UserId: 5 }, access: buildAccess(ACCESS_RS.recordsets, 5) }, res);
    const raw = res.json.mock.calls[0][0].data.permissions.rawPermissions;
    expect(raw.find((m) => m.menuid === 1).sortOrder).toBe(50);
    expect(raw.find((m) => m.menuid === 2).sortOrder).toBeNull();
  });

  it("500s when the DB throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await authController.fetchMyAccess({ user: { UserId: 5 }, access: buildAccess([], 5) }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].code).toBe("ACCESS_ERROR");
  });
});

describe("authController.login session (spec D7)", () => {
  const validUser = () => database.executeStoredProcedure
    .mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, ResponseMess: "ok", UserId: 5, UserName: "a", Password: "h", CompId: 1, BranchId: 2 }], []] })
    .mockResolvedValueOnce(ACCESS_RS);

  it("starts a session, puts its id in the token and returns its expiry + notice flag", async () => {
    validUser();
    comparePassword.mockResolvedValueOnce(true);
    sessionService.start.mockResolvedValue({ sessionId: "sid-9", expiresAt: new Date("2026-10-07T14:30:00Z"), showNotice: true });
    const req = { body: { username: "a", password: "pw", Device: "mobile" } };
    const res = mockRes();
    await authController.login(req, res);
    expect(sessionService.start).toHaveBeenCalledWith({ req, user: expect.objectContaining({ UserId: 5, CompId: 1, BranchId: 2 }) });
    expect(jwt.sign.mock.calls[0][0]).toMatchObject({ UserId: 5, CompId: 1, Sid: "sid-9" });
    const { data } = res.json.mock.calls[0][0];
    expect(data.sessionExpiresAt).toBe("2026-10-07T14:30:00.000Z");
    expect(data.presenceNotice).toBe(true);
  });

  it("fails the login with 500 LOGIN_ERROR when the session cannot start, and mints no token", async () => {
    validUser();
    comparePassword.mockResolvedValueOnce(true);
    sessionService.start.mockRejectedValue(new Error("no session"));
    const res = mockRes();
    await authController.login({ body: { username: "a", password: "pw" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].code).toBe("LOGIN_ERROR");
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("starts no session for a wrong password", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, UserId: 5, Password: "h" }], []] });
    comparePassword.mockResolvedValueOnce(false);
    await authController.login({ body: { username: "a", password: "pw" } }, mockRes());
    expect(sessionService.start).not.toHaveBeenCalled();
  });
});

describe("authController.logout", () => {
  it("ends the caller's session server-side", async () => {
    const res = mockRes();
    await authController.logout({ user: { UserId: 5, CompId: 1, Sid: "sid-1" } }, res);
    expect(sessionService.end).toHaveBeenCalledWith("sid-1", "logout", 1);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].success).toBe(true);
  });

  it("500s LOGOUT_ERROR when the session cannot be ended", async () => {
    sessionService.end.mockRejectedValue(new Error("db"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    const res = mockRes();
    await authController.logout({ user: { UserId: 5, CompId: 1, Sid: "sid-1" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].code).toBe("LOGOUT_ERROR");
  });
});

describe("authController audit rows (F6)", () => {
  it("a sign-in logs Login as that user", async () => {
    database.executeStoredProcedure
      .mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, ResponseMess: "ok", UserId: 5, Password: "h", CompId: 1, BranchId: 2 }], []] })
      .mockResolvedValueOnce(ACCESS_RS);
    comparePassword.mockResolvedValueOnce(true);
    const req = { body: { username: "a", password: "pw" } };
    await authController.login(req, mockRes());
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
      entityType: "User", entityId: 5, action: "Login", req, user: { UserId: 5, CompId: 1, BranchId: 2 } }));
  });

  it("a wrong password for a known user logs LoginFailed with that user's id", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 200, UserId: 5, CompId: 1, BranchId: 2, Password: "h" }], []] });
    comparePassword.mockResolvedValueOnce(false);
    const res = mockRes();
    await authController.login({ body: { username: "a", password: "bad" } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
      entityId: 5, action: "LoginFailed", description: "Sign-in refused: wrong password", user: { UserId: 5, CompId: 1, BranchId: 2 } }));
  });

  it("an unknown username logs nothing (no person, no company)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ ResponseCode: 404, ResponseMess: "Username does not exist" }], []] });
    await authController.login({ body: { username: "ghost", password: "x" } }, mockRes());
    expect(logActivity).not.toHaveBeenCalled();
  });

  it("a sign-out logs Logout", async () => {
    const req = { user: { UserId: 5, CompId: 1, Sid: "sid-1" } };
    await authController.logout(req, mockRes());
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ entityId: 5, action: "Logout", req }));
  });
});
