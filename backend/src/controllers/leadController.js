const database = require("../config/database");
const responseHelper = require("../utils/responseHelper");
const attachmentController = require("./attachmentController");
const { assertRecordAccess, scopeFor } = require("../middleware/permission");
const { actor } = require("../utils/actor");
const { emitToUser } = require("../realtime/events");
const { SCOPES } = require("../realtime/contract");
const { positiveInt, pageParams, optionalDateTime } = require("../utils/controllerKit");
const { applyMobiles } = require("../utils/mobile");
const { parseDay } = require("../utils/reportKit");
const { termsError } = require("../utils/commission");
const { logActivity, ACTIONS } = require("../utils/activityLogger");

// Mutating SPs log their own activity server-side and return exactly one
// status row: Id + ResponseCode + ResponseMess. `onOk(result, row)` runs on a
// 200 and may return a replacement message.
async function runSp(res, spName, params, failMessage, onOk) {
  try {
    const result = await database.executeStoredProcedure(spName, params);
    const spResponse = result.recordset?.[0] ?? result.recordsets?.[0]?.[0];
    const message = spResponse.ResponseMess || spResponse.ResponseMessage;
    if (spResponse.ResponseCode === 200) {
      const better = onOk ? await onOk(result, spResponse) : null;
      return responseHelper.success(res, better || message, spResponse);
    }
    return responseHelper.error(res, message, "SP_ERROR", spResponse.ResponseCode);
  } catch (err) {
    console.error(`${spName} error:`, err);
    return responseHelper.error(res, failMessage);
  }
}

// Exactly the columns sp_SaveLead accepts. Anything else in the body is dropped.
const LEAD_FIELDS = [
  "Name", "Company", "MobileNo", "AltMobile", "Email",
  "Address", "City", "State", "Pincode",
  "SourceId", "ProductId", "StatusId", "OwnerId", "EstValue", "Remarks",
  "FirstFollowupAt", "CustomJSON",
];
const pick = (body, keys) => Object.fromEntries(keys.map((k) => [k, body[k] ?? null]));
const bit = (v) => v === true || v === 1 || v === "1" || v === "true";
const blank = (s) => !s || !String(s).trim();

// Shared by transfer and bulkTransfer: the SP requires both, and refusing
// here saves the lookup round-trips.
const transferArgs = (body) => ({
  ToUserId: positiveInt(body.ToUserId),
  ToBranchId: positiveInt(body.ToBranchId),
  ReasonId: positiveInt(body.ReasonId),
  Remarks: body.Remarks == null ? null : String(body.Remarks).trim(),
});

// A drill-down from a report carries the range it counted. Anything that is
// not a plain ISO day is dropped rather than handed to the SP as-is. Uses
// reportKit's round-trip parse, not a bare regex: 2026-02-30 matches the shape
// but is not a date, and reaching @FromDate DATE with it is a 500 where the
// report it drilled from answers 400.
// "This person's leads changed": the previous and the new holder refetch.
// Invalidation only, no data (realtime/contract.js).
const tellHolders = (ids) => {
  for (const id of new Set(ids.map(Number).filter(Boolean))) emitToUser(id, SCOPES.RECORDS, { module: "leads" });
};

const isoDay = (s) => (typeof s === "string" && parseDay(s) ? s : null);
const LEAD_SORTS = ["created", "lastActivity", "name", "value", "nextFollowUp"];

// "Lead saved and assigned to Vinod". sp_SaveLead does not return the name, so
// it is read from the caller's own assign list (the person was just accepted
// there). Any failure keeps the procedure's plain message.
async function assignedMessage(CompId, UserId, OwnerId) {
  try {
    const result = await database.executeStoredProcedure("sp_FetchAssignableUsers", {
      CompId, UserId, Module: "leads", RecordId: null, TargetUserId: OwnerId,
    });
    const name = result.recordsets?.[0]?.[0]?.FullName;
    return name ? `Lead saved and assigned to ${name}` : null;
  } catch {
    return null;
  }
}

// 177: the inbound call of a phone enquiry. A failure keeps the saved lead and says so.
async function logInboundCall(CompId, UserId, LeadId, Remarks) {
  try {
    const result = await database.executeStoredProcedure("sp_LogCall", {
      CompId, LeadId, TicketId: null, UserId, Direction: "in", OutcomeId: null,
      Notes: Remarks ? String(Remarks).slice(0, 1000) : null, Duration: null, NextFollowupDate: null, FollowupRemarks: null,
    });
    return result.recordset?.[0]?.ResponseCode === 200;
  } catch {
    return false;
  }
}

const leadController = {
  async save(req, res) {
    const { CompId, UserId } = actor(req);
    const Id = positiveInt(req.body.Id) ?? 0;
    // A new lead starts in the caller's live home office (W6), not the one
    // frozen into the token at sign-in. sp_SaveLead ignores it on update.
    // 177: "Send to <store>" (the PIN hint) names another office on create —
    // only one the caller may write leads into.
    const sendTo = Id === 0 ? positiveInt(req.body.BranchId) : null;
    if (sendTo && !scopeFor(req, "leads").canWriteBranchIds.includes(sendTo)) {
      return responseHelper.error(res, "You cannot put a lead in that office", "FORBIDDEN", 403);
    }
    const BranchId = sendTo ?? req.access?.primaryBranchId ?? null;
    const fields = pick(req.body, LEAD_FIELDS);
    // Before anything touches the DB. sp_ConvertLead matches a customer on this
    // column, so it has to mean one thing: ten digits (utils/mobile.js).
    const mobileError = applyMobiles(fields, [["MobileNo", "Mobile number"], ["AltMobile", "Alternate mobile"]]);
    if (mobileError) return responseHelper.validationError(res, mobileError);
    // SQL datetime rejects ISO without seconds, so normalise (null when blank, 400 when invalid).
    fields.FirstFollowupAt = optionalDateTime(fields.FirstFollowupAt);
    if (fields.FirstFollowupAt === undefined) return responseHelper.validationError(res, "Follow-up date is not valid");
    // Partner rides in the same sp_SaveLead call (one transaction). Terms are
    // only honoured from a caller who can view partners.
    const partnerSent = Object.prototype.hasOwnProperty.call(req.body, "PartnerId");
    const canTerms = scopeFor(req, "partners").can.view;
    const PartnerId = positiveInt(req.body.PartnerId);
    if (partnerSent && req.body.PartnerId != null && !PartnerId) {
      return responseHelper.validationError(res, "Pick a valid partner");
    }
    const CommType = canTerms && PartnerId ? (req.body.CommType ?? null) : null;
    const rawValue = req.body.CommValue;
    const CommValue = CommType == null || rawValue == null || String(rawValue).trim() === "" ? null : Number(String(rawValue).trim());
    if (partnerSent && canTerms) {
      const bad = termsError(CommType, CommValue);
      if (bad) return responseHelper.validationError(res, bad);
    }
    if (Id > 0) {
      const record = await assertRecordAccess(req, res, "lead", Id, "write");
      if (!record) return;
      // A won lead's commission is money: re-pointing the partner (or, for a
      // viewer, the agreed terms) needs partners edit. Re-sending the same values is no change.
      if (partnerSent && record.StatusCode === "converted" && !scopeFor(req, "partners").can.edit) {
        const termsChange = canTerms && Object.prototype.hasOwnProperty.call(req.body, "CommType")
          && (CommType !== (record.CommType ?? null) || CommValue !== (record.CommValue == null ? null : Number(record.CommValue)));
        if ((PartnerId ?? null) !== (record.PartnerId ?? null) || termsChange) {
          return responseHelper.error(res, "Only someone with commission rights can change the partner on a won lead", "FORBIDDEN", 403);
        }
      }
      // Ownership moves through transfer (history), status through setStatus
      // (guards). The SP ignores these on update; not sending them keeps that
      // fact visible here rather than buried in T-SQL.
      fields.OwnerId = null;
      fields.StatusId = null;
      fields.FirstFollowupAt = null;
    }
    // Who may be named on create is sp_SaveLead's call (its 403 is relayed).
    const partner = {
      SetPartner: partnerSent ? 1 : 0, PartnerId: partnerSent ? PartnerId : null,
      CommType: partnerSent ? CommType : null, CommValue: partnerSent ? CommValue : null,
      // A missing CommType key keeps the terms (the proc's usual rule); an explicit null means "no commission".
      SetTerms: partnerSent && canTerms && Object.prototype.hasOwnProperty.call(req.body, "CommType") ? 1 : 0,
    };
    const OwnerId = Id === 0 ? positiveInt(fields.OwnerId) : null;
    // 177: a phone enquiry logs the call that brought it (sp_LogCall, the one tblCall writer), after the lead exists.
    const inbound = Id === 0 && bit(req.body.InboundCall);
    return runSp(res, "sp_SaveLead", { Id, CompId, BranchId, UserId, ...fields, ...partner }, "Failed to save lead",
      OwnerId || inbound ? async (_result, row) => {
        const said = (OwnerId && await assignedMessage(CompId, UserId, OwnerId)) || null;
        if (!inbound) return said;
        const logged = await logInboundCall(CompId, UserId, row.Id, fields.Remarks);
        return `${said || row.ResponseMess} · ${logged ? "call logged" : "the call could not be logged"}`;
      } : undefined);
  },

  async fetch(req, res) {
    try {
      const { CompId, UserId } = actor(req);
      const {
        BranchId = null, SearchTerm = null,
        StatusId = null, StatusCode = null, ProductId = null, OwnerId = null, SourceId = null,
        Overdue = false, Unassigned = false, FromDate = null, ToDate = null, PartnerId = null,
      } = req.body;
      // Whitelisted here and again in the SP (122 §6); SortDir only rides with a column.
      // No valid sort = no keys at all: a DB without 122 §6 rejects unknown params.
      const sort = LEAD_SORTS.includes(req.body.SortBy)
        ? { SortBy: req.body.SortBy, SortDir: req.body.SortDir === "asc" ? "asc" : "desc" }
        : {};
      // Clamped, not taken raw: PageSize went straight to the SP, and
      // sp_FetchLeads has no ceiling of its own.
      const { PageNumber, PageSize } = pageParams(req.body);

      const result = await database.executeStoredProcedure("sp_FetchLeads", {
        CompId, UserId, BranchId, PageNumber, PageSize, SearchTerm,
        StatusId, StatusCode, ProductId, OwnerId, SourceId, PartnerId: positiveInt(PartnerId),
        Overdue: bit(Overdue), Unassigned: bit(Unassigned),
        FromDate: isoDay(FromDate), ToDate: isoDay(ToDate), ...sort,
      });

      const leads = result.recordsets[0] || [];
      const pagination = (result.recordsets[1] && result.recordsets[1][0]) || {};
      return responseHelper.success(res, "Leads fetched successfully", {
        leads,
        pagination: {
          currentPage: pagination.CurrentPage ?? PageNumber,
          pageSize: pagination.PageSize ?? PageSize,
          totalRecords: pagination.TotalRecords ?? leads.length,
          totalPages: pagination.TotalPages ?? 1,
        },
      });
    } catch (err) {
      console.error("sp_FetchLeads error:", err);
      return responseHelper.error(res, "Failed to fetch leads");
    }
  },

  async detail(req, res) {
    try {
      const { CompId, UserId } = actor(req);
      const LeadId = positiveInt(req.body.LeadId) ?? 0;
      const result = await database.executeStoredProcedure("sp_FetchLeadDetail", { CompId, UserId, LeadId });
      const rs = result.recordsets ?? [];
      let lead = rs[0]?.[0] || null;
      // The procedure returns no row when the caller may not see the lead.
      // 404 rather than 403: they should not learn it exists.
      if (!lead) {
        return responseHelper.error(res, "Lead not found", "NOT_FOUND", 404);
      }
      // Agreed terms and commission rows (the last result set) need `partners` view.
      const canTerms = scopeFor(req, "partners").can.view;
      if (!canTerms) { const { CommType, CommValue, ...rest } = lead; lead = rest; }
      return responseHelper.success(res, "Lead detail fetched successfully", {
        lead,
        fields: rs[1] || [],
        activity: rs[2] || [],
        followups: rs[3] || [],
        assignments: rs[4] || [],
        commissions: canTerms ? rs[5] || [] : [],
      });
    } catch (err) {
      console.error("sp_FetchLeadDetail error:", err);
      return responseHelper.error(res, "Failed to fetch lead detail");
    }
  },

  async setStatus(req, res) {
    const { CompId, UserId } = actor(req);
    const { LeadId, StatusId, LostReasonId = null } = req.body;
    if (!(await assertRecordAccess(req, res, "lead", LeadId, "write"))) return;
    return runSp(
      res,
      "sp_SetLeadStatus",
      { CompId, LeadId, StatusId, LostReasonId, UserId },
      "Failed to update lead status",
    );
  },

  // The move sp_SetLeadStatus refuses ("Use convert to move a lead to
  // Converted"). One engine writes a win: an accepted quotation and "Won" in
  // the status dropdown both land here. With a QuotationId the SP takes the
  // value from the quotation and ignores WonValue; without one the agent's
  // number is the value — small leads are won with no quotation at all.
  async convert(req, res) {
    const { CompId, UserId } = actor(req);
    const LeadId = positiveInt(req.body.LeadId);
    const QuotationId = positiveInt(req.body.QuotationId);
    const raw = req.body.WonValue;
    const hasValue = !(raw === null || raw === undefined || raw === "");
    const WonValue = hasValue ? Number(raw) : null;
    if (!LeadId) return responseHelper.validationError(res, "LeadId is required");
    // A quotation supplies its own value — the SP takes it from the taxable
    // total and ignores WonValue entirely, so a stale/junk WonValue alongside
    // a real QuotationId must not block an otherwise valid win. Only without a
    // quotation must WonValue be a real amount (zero is one — a free
    // replacement is still a win).
    if (!QuotationId && (!hasValue || !Number.isFinite(WonValue) || WonValue < 0)) {
      return responseHelper.validationError(res, "Enter the value this lead was won for");
    }
    if (!(await assertRecordAccess(req, res, "lead", LeadId, "write"))) return;
    const Remarks = blank(req.body.Remarks) ? null : String(req.body.Remarks).trim();
    return runSp(
      res,
      "sp_ConvertLead",
      { CompId, LeadId, UserId, WonValue, Remarks, QuotationId },
      "Failed to mark the lead won",
    );
  },

  // Reassign, send back (SendBack: true — back to whoever gave it; remarks, no
  // reason) and unassign. sp_TransferLead decides who may go where (gates 1-8)
  // and its refusal is relayed as-is. Installed phone builds send no SendBack.
  async transfer(req, res) {
    const { CompId, UserId } = actor(req);
    const LeadId = positiveInt(req.body.LeadId);
    const SendBack = bit(req.body.SendBack) ? 1 : 0;
    const args = transferArgs(req.body);
    if (!LeadId) return responseHelper.validationError(res, "LeadId is required");
    if (SendBack && blank(args.Remarks)) {
      return responseHelper.validationError(res, "Remarks are required to send this back");
    }
    if (!SendBack && (blank(args.Remarks) || !args.ReasonId)) {
      return responseHelper.validationError(res, "A reason and remarks are required to reassign");
    }
    if (!(await assertRecordAccess(req, res, "lead", LeadId, "write"))) return;
    return runSp(res, "sp_TransferLead", { CompId, LeadId, ...args, UserId, SendBack }, "Failed to reassign lead",
      (_result, row) => { tellHolders([row.FromUserId, row.ToUserId]); });
  },

  async bulkTransfer(req, res) {
    const { CompId, UserId } = actor(req);
    const ids = Array.isArray(req.body.LeadIds)
      ? [...new Set(req.body.LeadIds.map(positiveInt).filter(Boolean))]
      : [];
    const args = transferArgs(req.body);
    if (ids.length === 0 || ids.length > 200) {
      return responseHelper.validationError(res, "Pick between 1 and 200 leads");
    }
    if (blank(args.Remarks) || !args.ReasonId) {
      return responseHelper.validationError(res, "A reason and remarks are required to reassign");
    }
    // One call: sp_BulkTransferLeads runs every gate per id and refuses the
    // whole batch on the first failure ("<gate sentence> (n of m refused)").
    // Its second result set lists every previous and new holder.
    return runSp(
      res,
      "sp_BulkTransferLeads",
      { CompId, LeadIdsJson: JSON.stringify(ids), ...args, UserId },
      "Failed to reassign leads",
      (result) => { tellHolders((result.recordsets?.[1] ?? []).map((r) => r.UserId)); },
    );
  },

  async delete(req, res) {
    const { CompId } = actor(req);
    const { Id } = req.body;
    const lead = await assertRecordAccess(req, res, "lead", Id, "write");
    if (!lead) return;
    try {
      const result = await database.executeStoredProcedure("sp_DeleteLead", { Id, CompId });
      const spResponse = result.recordset[0];
      const message = spResponse.ResponseMess || spResponse.ResponseMessage;
      if (spResponse.ResponseCode === 200) {
        await attachmentController.cascadeDelete(CompId, "lead", Id);
        // A hard delete wipes the lead's timeline; this row is the only trace left.
        await logActivity({ entityType: "Lead", entityId: Number(Id), action: ACTIONS.DELETED, req,
          description: `Deleted lead ${lead.Name ?? ""}${lead.MobileNo ? ` (${lead.MobileNo})` : ""}`.trim() });
        return responseHelper.success(res, message, spResponse);
      }
      return responseHelper.error(res, message, "SP_ERROR", spResponse.ResponseCode);
    } catch (err) {
      console.error("sp_DeleteLead error:", err);
      return responseHelper.error(res, "Failed to delete lead");
    }
  },
};

module.exports = leadController;
