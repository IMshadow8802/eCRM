// src/controllers/authController.js
const database = require("../config/database");
const jwt = require("jsonwebtoken");
const { comparePassword } = require("../utils/encryption");
const { buildAccess, publicAccess } = require("../middleware/access");
const sessionService = require("../services/sessionService");
const { logActivity, ACTIONS } = require("../utils/activityLogger");

// Audit rows for sign-in (one viewer for everything; tblUserSession stays the
// sign-in history). A failure is logged only for a KNOWN user (wrong password;
// sp_ValidateUser returns no UserId for an inactive account) — the name typed
// for an unknown one is not a person and has no company to file it under.
const signInUser = (r) => ({ UserId: r.UserId, CompId: r.CompId, BranchId: r.BranchId });
const failedSignIn = (req, r, why) => logActivity({
  entityType: "User", entityId: r.UserId, action: ACTIONS.LOGIN_FAILED,
  description: `Sign-in refused: ${why}`, req, user: signInUser(r),
});

// SP returns menu rows in PascalCase (MenuId, ParentId, CanAdd, ...).
// We re-map to the camelCase shape the frontend already expects.
function mapMenuRow(item) {
  return {
    menuid: item.MenuId,
    parentid: item.ParentId,
    description: item.Description,
    image: item.Image,
    route: item.Route,
    sortOrder: item.SortOrder ?? null, // 110; null = unranked (sorts last, by Id)
    formname: item.FormName,
    formclass: item.FormClass,
    openStyle: item.OpenStyle,
    permissions: {
      canAdd: item.CanAdd === 1 || item.CanAdd === true,
      canEdit: item.CanEdit === 1 || item.CanEdit === true,
      canDelete: item.CanDelete === 1 || item.CanDelete === true,
      canView: item.CanView === 1 || item.CanView === true,
    },
    groupName: item.GroupName,
  };
}

function organizeMenuHierarchy(menuItems) {
  const menuMap = {};
  const rootItems = [];

  menuItems.forEach((item) => {
    menuMap[item.menuid] = { ...item, children: [] };
  });

  menuItems.forEach((item) => {
    if (item.parentid === 0) {
      rootItems.push(menuMap[item.menuid]);
    } else if (menuMap[item.parentid]) {
      menuMap[item.parentid].children.push(menuMap[item.menuid]);
    }
  });

  return rootItems;
}

// Menu rows (sp_ValidateUser RS2 / sp_FetchUserMenus) -> the permissions payload.
function menuPayload(rows) {
  const items = rows.filter((item) => item.MenuId !== null).map(mapMenuRow);
  return {
    menuItems: organizeMenuHierarchy(items),
    rawPermissions: items,
    totalMenuItems: items.length,
  };
}

// Unknown username and wrong password give one answer, or the form tells an
// outsider which accounts exist (audit 2026-10-12). An unknown name is checked
// against this throwaway hash so both cases also take the same ~300 ms.
const BAD_LOGIN_MESSAGE = "Incorrect username or password";
const TIMING_HASH = "$2b$12$12MHWOd5Bogp8QZd05Z2D.pPoALlI6wn5cNMBz9JS4YuonzRjyEHa";
const badLogin = (res) => res.status(401).json({
  success: false,
  message: BAD_LOGIN_MESSAGE,
  code: "INVALID_CREDENTIALS",
  responseCode: 401,
  timestamp: new Date().toISOString(),
});

class AuthController {
  async login(req, res) {
    try {
      // Accept `identifier` (username / email / mobile); keep `username` for
      // back-compat with older clients.
      const { identifier, username, password } = req.body;
      const loginId = identifier ?? username;

      if (!loginId || !password) {
        return res.status(400).json({
          success: false,
          message: "Username and password are required",
          code: "VALIDATION_ERROR",
          responseCode: 400,
          timestamp: new Date().toISOString(),
        });
      }

      console.log(`🔐 Login attempt for: ${loginId}`);

      const result = await database.executeStoredProcedure("sp_ValidateUser", {
        identifier: loginId,
      });

      const spResponse = result.recordsets[0][0];
      const userPermissions = result.recordsets[1] || [];

      if (spResponse.ResponseCode === 200) {
        const isPasswordValid = await comparePassword(password, spResponse.Password);

        if (!isPasswordValid) {
          await failedSignIn(req, spResponse, "wrong password");
          return badLogin(res);
        }

        const accessResult = await database.executeStoredProcedure("sp_FetchUserAccess", {
          UserId: spResponse.UserId,
          CompId: spResponse.CompId,
        });
        const access = publicAccess(buildAccess(accessResult.recordsets, spResponse.UserId));

        // No session = no access: a failure here throws into the LOGIN_ERROR
        // 500 below, and no token is minted. The sign-in is also the check-in.
        const session = await sessionService.start({ req, user: spResponse });

        const tokenPayload = {
          UserId: spResponse.UserId,
          UserName: spResponse.UserName,
          BranchId: spResponse.BranchId,
          CompId: spResponse.CompId,
          IsAdmin: spResponse.IsAdmin,
          FullName: spResponse.FullName,
          Email: spResponse.Email,
          JobTitle: spResponse.JobTitle,
          Sid: session.sessionId,
        };

        const token = jwt.sign(tokenPayload, process.env.JWT_SECRET, {
          expiresIn: process.env.JWT_EXPIRE || "24h",
        });
        await logActivity({ entityType: "User", entityId: spResponse.UserId, action: ACTIONS.LOGIN,
          description: "Signed in", req, user: signInUser(spResponse) });

        return res.status(200).json({
          success: true,
          message: spResponse.ResponseMess,
          responseCode: spResponse.ResponseCode,
          data: {
            token,
            // Canonical PascalCase shape — matches tblUser columns and the
            // payload returned by /api/users/fetchUsers. Single shape everywhere.
            user: {
              Id: spResponse.UserId,
              Username: spResponse.UserName,
              FullName: spResponse.FullName,
              Email: spResponse.Email,
              Mobile: spResponse.Mobile,
              Avatar: spResponse.Avatar,
              JobTitle: spResponse.JobTitle,
              HourlyRate: spResponse.HourlyRate,
              BranchId: spResponse.BranchId,
              CompId: spResponse.CompId,
              IsAdmin: spResponse.IsAdmin,
              IsActive: spResponse.UserActive,
            },
            // Canonical PascalCase matching tblCompany columns.
            company: {
              CompId: spResponse.CompId,
              CompName: spResponse.CompName,
              CompAddress: spResponse.CompAddress,
              CompPhone: spResponse.CompPhone,
              CompState: spResponse.CompState,
              CompStateCode: spResponse.CompStateCode,
              CompEmail: spResponse.CompEmail,
              CompWebSite: spResponse.CompWebSite,
              CompGSTIN: spResponse.CompGSTIN,
            },
            access,
            sessionExpiresAt: session.expiresAt.toISOString(),
            presenceNotice: session.showNotice,
            permissions: {
              ...menuPayload(userPermissions),
              hasAdminAccess:
                spResponse.IsAdmin === 1 || spResponse.IsAdmin === true,
            },
          },
          timestamp: new Date().toISOString(),
        });
      } else if (spResponse.ResponseCode === 404) {
        await comparePassword(password, TIMING_HASH);
        return badLogin(res);
      } else {
        // An inactive account still says so: it cannot be signed into, so
        // naming it gives an attacker nothing to try a password against.
        const codeByResponse = { 403: "USER_INACTIVE" };
        return res.status(spResponse.ResponseCode).json({
          success: false,
          message: spResponse.ResponseMess,
          code: codeByResponse[spResponse.ResponseCode] || "INVALID_CREDENTIALS",
          responseCode: spResponse.ResponseCode,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error("Login error:", err);
      return res.status(500).json({
        success: false,
        message: "Login failed due to server error",
        code: "LOGIN_ERROR",
        responseCode: 500,
        error: process.env.NODE_ENV === "development" ? err.message : undefined,
        timestamp: new Date().toISOString(),
      });
    }
  }

  async getUserPermissions(req, res) {
    try {
      const { userId } = req.params;

      if (!userId) {
        return res.status(400).json({
          success: false,
          message: "User ID is required",
          code: "VALIDATION_ERROR",
          responseCode: 400,
          timestamp: new Date().toISOString(),
        });
      }

      const tokenUser = req.user;

      if (!tokenUser.IsAdmin && tokenUser.UserId !== parseInt(userId)) {
        return res.status(403).json({
          success: false,
          message: "Access denied - can only view own permissions",
          code: "ACCESS_DENIED",
          responseCode: 403,
          timestamp: new Date().toISOString(),
        });
      }

      const result = await database.executeStoredProcedure("sp_FetchMenu", {
        Id: 0,
        UserId: userId,
        ParentId: null,
      });

      const spResponse = result.recordsets[0][0];

      if (spResponse.ResponseCode === 200) {
        const menuItems = result.recordsets[0]
          .filter((item) => item.MenuId !== null)
          .map(mapMenuRow);

        return res.status(200).json({
          success: true,
          message: "Permissions retrieved successfully",
          responseCode: 200,
          data: {
            userId: parseInt(userId),
            menuItems: organizeMenuHierarchy(menuItems),
            totalItems: menuItems.length,
          },
          timestamp: new Date().toISOString(),
        });
      } else {
        return res.status(404).json({
          success: false,
          message: "User permissions not found",
          code: "NOT_FOUND",
          responseCode: 404,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error("Get permissions error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to retrieve permissions",
        code: "PERMISSIONS_ERROR",
        responseCode: 500,
        timestamp: new Date().toISOString(),
      });
    }
  }

  // Caller's modules + menu rights, same shapes as login. req.access comes from loadScope.
  async fetchMyAccess(req, res) {
    try {
      const result = await database.executeStoredProcedure("sp_FetchUserMenus", { UserId: req.user.UserId });
      return res.status(200).json({
        success: true,
        message: "Access retrieved",
        responseCode: 200,
        data: { access: publicAccess(req.access), permissions: menuPayload(result.recordsets[0] || []) },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error("Fetch access error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to retrieve access",
        code: "ACCESS_ERROR",
        responseCode: 500,
        timestamp: new Date().toISOString(),
      });
    }
  }

  // Ends the caller's session server-side (and stamps SignedOutAt). The route
  // runs verifyToken, so req.user.Sid is the session this token belongs to.
  async logout(req, res) {
    try {
      await sessionService.end(req.user.Sid, "logout", req.user.CompId);
      await logActivity({ entityType: "User", entityId: req.user.UserId, action: ACTIONS.LOGOUT, description: "Signed out", req });
      return res.status(200).json({
        success: true,
        message: "Logout successful",
        responseCode: 200,
        data: {
          message: "Session ended",
          logoutTime: new Date().toISOString(),
        },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error("Logout error:", err);
      return res.status(500).json({
        success: false,
        message: "Logout failed",
        code: "LOGOUT_ERROR",
        responseCode: 500,
        timestamp: new Date().toISOString(),
      });
    }
  }

  async refreshToken(req, res) {
    try {
      const tokenUser = req.user;

      const newTokenPayload = {
        UserId: tokenUser.UserId,
        UserName: tokenUser.UserName,
        BranchId: tokenUser.BranchId,
        CompId: tokenUser.CompId,
        IsAdmin: tokenUser.IsAdmin,
        FullName: tokenUser.FullName,
        Email: tokenUser.Email,
        JobTitle: tokenUser.JobTitle,
        Sid: tokenUser.Sid, // same session; a token without one is refused
      };

      const newToken = jwt.sign(newTokenPayload, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRE || "24h",
      });

      return res.status(200).json({
        success: true,
        message: "Token refreshed successfully",
        responseCode: 200,
        data: {
          token: newToken,
          expiresIn: process.env.JWT_EXPIRE || "24h",
        },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error("Refresh token error:", err);
      return res.status(500).json({
        success: false,
        message: "Token refresh failed",
        code: "TOKEN_REFRESH_ERROR",
        responseCode: 500,
        timestamp: new Date().toISOString(),
      });
    }
  }
}

module.exports = new AuthController();
