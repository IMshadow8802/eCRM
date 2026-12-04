// src/controllers/storeController.js
//
// The Stores page (175). A store is an office with Kind = 'store'. Which stores a
// person sees is the procedure's answer (fn_WalkInOffices, the leads grant), so
// only actor(req) is passed; every figure comes from fn_FootfallDays /
// fn_VisibleTickets inside sp_FetchStores.
const database = require("../config/database");
const { asyncRoute, positiveInt } = require("../utils/controllerKit");
const { success, error, validationError } = require("../utils/responseHelper");
const { actor } = require("../utils/actor");
const { dayKey } = require("../utils/workCalendar");

const day = (r) => ({ ...r, Day: dayKey(r.Day) });

module.exports = {
  // { stores: [{ ...RS1, days: [7 × { Day, Footfall, WalkIns, Bills, Revenue }] }] }
  fetch: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const rs = (await database.executeStoredProcedure("sp_FetchStores", { CompId, UserId, BranchId: null }))?.recordsets ?? [];
    const byStore = new Map();
    for (const r of rs[1] ?? []) {
      if (!byStore.has(r.BranchId)) byStore.set(r.BranchId, []);
      byStore.get(r.BranchId).push(day(r));
    }
    const stores = (rs[0] ?? []).map((s) => ({ ...s, days: byStore.get(s.BranchId) ?? [] }));
    return success(res, "Stores fetched", { stores });
  }, "Failed to fetch stores", "STORE_FETCH_ERROR"),

  // { store, days, team } — 404 when the store is not a store or not in reach.
  detail: asyncRoute(async (req, res) => {
    const { CompId, UserId } = actor(req);
    const BranchId = positiveInt(req.body?.BranchId);
    if (!BranchId) return validationError(res, "Pick a store");
    const rs = (await database.executeStoredProcedure("sp_FetchStores", { CompId, UserId, BranchId }))?.recordsets ?? [];
    const store = rs[0]?.[0];
    if (!store) return error(res, "Store not found", "NOT_FOUND", 404);
    return success(res, "Store fetched", { store, days: (rs[1] ?? []).map(day), team: rs[2] ?? [] });
  }, "Failed to fetch the store", "STORE_DETAIL_ERROR"),
};
