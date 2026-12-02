// src/utils/activityLogger.js
//
// Fire-and-forget wrapper around sp_SaveActivityLog. Call this from
// any controller after a save/update/delete to record an audit row in
// tblActivityLog (Workstream D).
//
// Usage:
//   const { logActivity } = require("../utils/activityLogger");
//   await logActivity({
//     entityType: "Lead",
//     entityId: leadId,
//     action: "Updated",
//     fieldName: "Status",        // optional
//     oldValue: "New",            // optional
//     newValue: "Qualified",      // optional
//     description: "Status changed via UI",
//     req,
//   });
//
// Errors are swallowed — audit logging must never break the actual
// operation.

const database = require("../config/database");

const ACTIONS = {
  CREATED: "Created",
  UPDATED: "Updated",
  DELETED: "Deleted",
  STATUS_CHANGED: "StatusChanged",
  ASSIGNED: "Assigned",
  TRANSFERRED: "Transferred",
  COMMENTED: "Commented",
  LOGIN: "Login",
  LOGOUT: "Logout",
  PERMISSION_CHANGED: "PermissionChanged",
  PASSWORD_RESET: "PasswordReset",
  LOGIN_FAILED: "LoginFailed", // a known user, wrong password or inactive (no row for an unknown name)
  RESTORED: "Restored",
  PURGED: "Purged", // deleted forever
  IMPORTED: "Imported",
};

async function logActivity({
  entityType,
  entityId,
  action,
  fieldName = null,
  oldValue = null,
  newValue = null,
  description = null,
  req,
  // The person when there is no session yet (sign-in): { UserId, CompId, BranchId }.
  user = null,
}) {
  const who = user || req?.user;
  if (!who || !who.UserId || !who.CompId) return;
  if (!entityType || entityId == null || !action) return;

  try {
    await database.executeStoredProcedure("sp_SaveActivityLog", {
      EntityType: entityType,
      EntityId: entityId,
      Action: action,
      FieldName: fieldName,
      OldValue: oldValue != null ? String(oldValue) : null,
      NewValue: newValue != null ? String(newValue) : null,
      Description: description != null ? String(description).slice(0, 500) : null,
      UserId: who.UserId,
      CompId: who.CompId,
      BranchId: who.BranchId ?? 0, // the column is NOT NULL; 0 = no office
      IpAddress: req?.ip || null,
      UserAgent: req?.headers?.["user-agent"]?.slice(0, 500) || null,
    });
  } catch (err) {
    console.warn("activityLogger failed:", err.message);
  }
}

module.exports = { logActivity, ACTIONS };
