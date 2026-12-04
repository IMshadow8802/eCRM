// src/controllers/floorController.js
//
// "Need help" on the shop floor (171). The person comes from actor(req) only;
// who may see, acknowledge or resolve an alert is the procedure's answer
// (fn_FloorAlertsFor). After a write, everyone the procedure names is told to
// refetch: the bell (NOTIFICATIONS) and the floor board (RECORDS, module "floor").
// Events carry no data.
const database = require("../config/database");
const { asyncRoute, firstRow, spStatus, spOk, spMessage, positiveInt } = require("../utils/controllerKit");
const { success, error, validationError } = require("../utils/responseHelper");
const { actor } = require("../utils/actor");
const { parseDay } = require("../utils/reportKit");
const { emitToUser } = require("../realtime/events");
const { SCOPES } = require("../realtime/contract");

const REASONS = ["price", "stock", "customer", "other"];
const text = (v, n) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, n));
const day = (v) => (v == null || v === "" ? null : parseDay(v) ? v : undefined);

// One emit pair per distinct person (RS2 of the write, RS1 of the sweep).
function tell(userIds) {
  for (const id of new Set(userIds.map(Number).filter(Boolean))) {
    emitToUser(id, SCOPES.NOTIFICATIONS);
    emitToUser(id, SCOPES.RECORDS, { module: "floor" });
  }
}

async function runSp(res, sp, params, self) {
  const result = await database.executeStoredProcedure(sp, params);
  const row = firstRow(result);
  if (!spOk(row)) return error(res, spMessage(row, "Request failed"), "SP_ERROR", spStatus(row));
  tell([self, ...(result?.recordsets?.[1] ?? []).map((r) => r.UserId)]);
  return success(res, spMessage(row, "Done"), { Id: row.Id });
}

module.exports = {
  raise: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const b = req.body;
    if (!REASONS.includes(b.Reason)) return validationError(res, "Pick what you need help with");
    const Note = text(b.Note, 300);
    if (b.Reason === "other" && !Note) return validationError(res, "Say what you need help with");
    return runSp(res, "sp_RaiseFloorAlert", {
      CompId, UserId, Reason: b.Reason, Note, BranchId: positiveInt(b.BranchId), WalkInId: positiveInt(b.WalkInId),
    }, UserId);
  }, "Failed to ask for help", "FLOOR_RAISE_ERROR"),

  ack: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const Id = positiveInt(req.body.Id);
    if (!Id) return validationError(res, "Pick an alert");
    return runSp(res, "sp_AckFloorAlert", { CompId, UserId, Id }, UserId);
  }, "Failed to acknowledge", "FLOOR_ACK_ERROR"),

  resolve: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const Id = positiveInt(req.body.Id);
    if (!Id) return validationError(res, "Pick an alert");
    return runSp(res, "sp_ResolveFloorAlert", { CompId, UserId, Id, Note: text(req.body.Note, 300) }, UserId);
  }, "Failed to resolve", "FLOOR_RESOLVE_ERROR"),

  fetch: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const result = await database.executeStoredProcedure("sp_FetchFloorAlerts", { CompId, UserId });
    // 173_c RS2: only showroom staff may raise (home office Kind 'store'). Before
    // 173_c there is no RS2: null = not known, the clients keep the button.
    const flag = result?.recordsets?.[1]?.[0]?.CanRaise;
    return success(res, "Alerts fetched", { alerts: result?.recordsets?.[0] ?? [], canRaise: flag == null ? null : Boolean(flag) });
  }, "Failed to fetch alerts", "FLOOR_FETCH_ERROR"),

  // The strip on the board: per showroom + totals, over alerts raised in the range.
  report: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const FromDate = day(req.body?.FromDate);
    const ToDate = day(req.body?.ToDate);
    if (FromDate === undefined || ToDate === undefined) return validationError(res, "Dates must be YYYY-MM-DD");
    const result = await database.executeStoredProcedure("sp_RptFloorAlerts", { CompId, UserId, FromDate, ToDate });
    const rs = result?.recordsets ?? [];
    const head = rs[0]?.[0];
    if (rs.length === 1 && head?.ResponseCode != null && !spOk(head)) {
      return error(res, spMessage(head, "Request failed"), "SP_ERROR", spStatus(head));
    }
    return success(res, "Report fetched successfully", { stores: rs[0] ?? [], totals: rs[1]?.[0] ?? null });
  }, "Failed to fetch report", "REPORT_ERROR"),

  // The sweep's step (171 §4): stamps escalations, then tells each notified person once.
  async sweepStep(compId) {
    const result = await database.executeStoredProcedure("sp_FloorAlertSweep", { CompId: compId });
    tell((result?.recordsets?.[0] ?? []).map((r) => r.UserId));
  },
};
