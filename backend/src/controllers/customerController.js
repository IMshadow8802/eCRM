// Spec 2 §1/§3: the light customer record a complaint hangs off. Scoped by the
// customers module (spec 2026-10-07 §2.5): an office, owned by its creator.
// Delete is admin-only (route).
const database = require("../config/database");
const responseHelper = require("../utils/responseHelper");
const { scopeParams, canSeeRecord, canWriteBranch } = require("../middleware/permission");
const { positiveInt, pageParams } = require("../utils/controllerKit");
const { applyMobiles } = require("../utils/mobile");
const { actor } = require("../utils/actor");
const { logActivity, ACTIONS } = require("../utils/activityLogger");

// Mutating SPs return exactly one status row: Id + ResponseCode + ResponseMess.
// A non-200 code (400 validation, 409 duplicate mobile / tickets attached) is
// passed through with its message, never flattened into a 500. `after(row)`
// runs on 200 only (the audit row; it never throws).
async function runSp(res, spName, params, failMessage, after) {
  try {
    const result = await database.executeStoredProcedure(spName, params);
    const spResponse = result.recordset?.[0] ?? result.recordsets?.[0]?.[0];
    const message = spResponse.ResponseMess || spResponse.ResponseMessage;
    if (spResponse.ResponseCode === 200) {
      if (after) await after(spResponse);
      return responseHelper.success(res, message, spResponse);
    }
    return responseHelper.error(res, message, "SP_ERROR", spResponse.ResponseCode);
  } catch (err) {
    console.error(`${spName} error:`, err);
    return responseHelper.error(res, failMessage);
  }
}

// Customers have no timeline of their own, so every change lands in the audit log.
const audit = (req, id, action, description) =>
  logActivity({ entityType: "Customer", entityId: Number(id), action, description, req });

// Exactly the columns sp_SaveCustomer accepts. Anything else in the body is
// dropped — node-mssql sends every key it is given, and SQL Server rejects an
// undeclared parameter outright.
const CUSTOMER_FIELDS = [
  "Name", "ContactPerson", "Mobile", "AltMobile", "Email",
  "Address", "City", "State", "Pincode", "Remarks", "GSTIN",
];
const pick = (body, keys) => Object.fromEntries(keys.map((k) => [k, body[k] ?? null]));
const blank = (s) => !s || !String(s).trim();
const trimmed = (s) => (blank(s) ? null : String(s).trim());
// Default 1, never null: sp_FetchCustomers declares @IsActive BIT = 1 and 086
// defines no meaning for NULL. Only an explicit false / 0 / "false" / "0" is 0.
const activeBit = (v) => (v === false || v === 0 || v === "false" || v === "0" ? 0 : 1);
// The recycle bin (IsActive 0) is admin-only: everyone else sees a deleted
// customer exactly like a missing one, in lists and by id.
const binHidden = (req, row) => row && row.IsActive === false && !req.scope?.isAdmin;

// A customer's owner is whoever created it. RS1 comes back whatever the caller's
// reach (132); Node applies `scope` (default: the route's) — ticketController
// passes the customers scope. @UserId has no default since 132 (it narrows RS2).
async function assertCustomerVisible(req, res, customerId, scope = req.scope) {
  const { CompId, UserId } = actor(req);
  const r = await database.executeStoredProcedure("sp_FetchCustomerDetail", {
    CompId, CustomerId: Number(customerId) || 0, UserId,
  });
  const row = r.recordsets?.[0]?.[0] || null;
  if (row && !binHidden(req, row) && canSeeRecord({ ...req, scope }, row, "CreatedBy")) return row;
  responseHelper.error(res, "You do not have access to this customer", "FORBIDDEN", 403);
  return null;
}

const customerController = {
  async save(req, res) {
    const { CompId, UserId } = actor(req);
    const Id = positiveInt(req.body.Id) ?? 0;
    const fields = pick(req.body, CUSTOMER_FIELDS);
    // The SP enforces both rules too (spec §1); refusing here names the field
    // and saves the round-trip.
    if (blank(fields.Name)) return responseHelper.validationError(res, "Name is required");
    if (blank(fields.Mobile) && blank(fields.Email)) {
      return responseHelper.validationError(res, "Mobile or Email is required");
    }
    const mobileError = applyMobiles(fields, [["Mobile", "Mobile number"], ["AltMobile", "Alternate mobile"]]);
    if (mobileError) return responseHelper.validationError(res, mobileError);
    // Stored the way it is printed on a registration: upper case, no spaces.
    fields.GSTIN = trimmed(fields.GSTIN)?.toUpperCase().replace(/\s+/g, "") ?? null;
    // Create: the office is the body's, else the caller's home office. Edit: the
    // SP ignores @BranchId; a move goes through MoveToBranchId (null = stay).
    const requested = positiveInt(req.body.BranchId);
    const target = requested ?? (Id ? null : Number(req.scope.primaryBranchId));
    if (target && !canWriteBranch(req, target)) {
      return responseHelper.error(res, "You cannot add customers to that office", "FORBIDDEN", 403);
    }
    let BranchId = target;
    let MoveToBranchId = null;
    if (Id) {
      const existing = await assertCustomerVisible(req, res, Id);
      if (!existing) return;
      BranchId = existing.BranchId; // ignored by the SP on edit; sent as the current office for clarity
      if (target && Number(existing.BranchId) !== target) {
        if (!canWriteBranch(req, existing.BranchId)) {
          return responseHelper.error(res, "You cannot move this customer", "FORBIDDEN", 403);
        }
        MoveToBranchId = target;
      }
    }
    return runSp(
      res,
      "sp_SaveCustomer",
      { Id, CompId, BranchId, UserId, ...fields, MoveToBranchId },
      "Failed to save customer",
      (row) => audit(req, row.Id || Id, Id ? ACTIONS.UPDATED : ACTIONS.CREATED,
        `${Id ? "Edited" : "Added"} customer ${fields.Name.trim()}${MoveToBranchId ? ` (moved to office ${MoveToBranchId})` : ""}`),
    );
  },

  async fetch(req, res) {
    try {
      const { CompId } = actor(req);
      const { SearchTerm = null, BranchId = null, IsActive = 1 } = req.body;
      // Clamped, not taken raw: PageSize goes straight to the SP, which has no
      // ceiling of its own. Default 25 matches the SP's own default.
      const { PageNumber, PageSize } = pageParams(req.body, 25);

      // Scoped by the customers module (spec 2026-10-07 §2.5).
      const result = await database.executeStoredProcedure("sp_FetchCustomers", {
        CompId,
        PageNumber,
        PageSize,
        SearchTerm: trimmed(SearchTerm),
        BranchId: positiveInt(BranchId),
        IsActive: req.scope?.isAdmin ? activeBit(IsActive) : 1,
        ...scopeParams(req, "customers"),
      });

      const customers = result.recordsets?.[0] ?? [];
      const pagination = result.recordsets?.[1]?.[0] ?? {};
      return responseHelper.success(res, "Customers fetched successfully", {
        customers,
        pagination: {
          currentPage: pagination.CurrentPage ?? PageNumber,
          pageSize: pagination.PageSize ?? PageSize,
          totalRecords: pagination.TotalRecords ?? customers.length,
          totalPages: pagination.TotalPages ?? 1,
        },
      });
    } catch (err) {
      console.error("sp_FetchCustomers error:", err);
      return responseHelper.error(res, "Failed to fetch customers");
    }
  },

  async detail(req, res) {
    const CustomerId = positiveInt(req.body.CustomerId);
    if (!CustomerId) return responseHelper.validationError(res, "CustomerId is required");
    try {
      // RS1 is gated here by the customers scope (req.scope); RS2 (that customer's
      // complaints) is narrowed by the database's complaint definitions (132).
      const { CompId, UserId } = actor(req);
      const result = await database.executeStoredProcedure("sp_FetchCustomerDetail", {
        CompId, CustomerId, UserId,
      });
      const rs = result.recordsets ?? [];
      const customer = rs[0]?.[0] || null;
      // Hidden answers exactly like missing (X404): no walking ids to learn
      // which customers exist.
      if (!customer || binHidden(req, customer) || !canSeeRecord(req, customer, "CreatedBy")) {
        return responseHelper.error(res, "Customer not found", "NOT_FOUND", 404);
      }
      return responseHelper.success(res, "Customer detail fetched successfully", {
        customer,
        tickets: rs[1] || [],
      });
    } catch (err) {
      console.error("sp_FetchCustomerDetail error:", err);
      return responseHelper.error(res, "Failed to fetch customer detail");
    }
  },

  // requireAdmin sits on the route. The SP soft-deletes (IsActive = 0 is the
  // recycle bin) and answers 409 while any ticket still references the customer.
  async delete(req, res) {
    const { CompId, UserId } = actor(req);
    const Id = positiveInt(req.body.Id);
    if (!Id) return responseHelper.validationError(res, "Id is required");
    return runSp(res, "sp_DeleteCustomer", { Id, CompId, UserId }, "Failed to delete customer",
      () => audit(req, Id, ACTIONS.DELETED, "Moved customer to the recycle bin"));
  },

  // Recycle bin (170), both requireAdmin: back into its office (409 when the
  // mobile is taken there now), or gone for good (409 while records point at it).
  async restore(req, res) {
    const { CompId, UserId } = actor(req);
    const Id = positiveInt(req.body.Id);
    if (!Id) return responseHelper.validationError(res, "Id is required");
    return runSp(res, "sp_RestoreCustomer", { Id, CompId, UserId }, "Failed to restore customer",
      () => audit(req, Id, ACTIONS.RESTORED, "Restored customer from the recycle bin"));
  },

  async purge(req, res) {
    const { CompId } = actor(req);
    const Id = positiveInt(req.body.Id);
    if (!Id) return responseHelper.validationError(res, "Id is required");
    return runSp(res, "sp_PurgeCustomer", { Id, CompId }, "Failed to delete customer forever",
      (row) => audit(req, Id, ACTIONS.PURGED, `Deleted customer ${row.Name ?? `#${Id}`} forever`));
  },
};

module.exports = customerController;
module.exports.assertCustomerVisible = assertCustomerVisible;
