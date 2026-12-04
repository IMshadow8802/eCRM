// src/controllers/routingController.js
//
// PIN routing (169): the showrooms nearest a customer PIN, as a suggestion for
// the office picker. Nothing is assigned here. Matching and ranking are
// sp_RoutePin's (showroom PINs first, then km from the best-matching showroom).
const database = require("../config/database");
const { asyncRoute } = require("../utils/controllerKit");
const { success, validationError } = require("../utils/responseHelper");
const { actor } = require("../utils/actor");

const PIN = /^[1-9][0-9]{5}$/;

module.exports = {
  nearest: asyncRoute(async (req, res) => {
    const { CompId } = actor(req);
    const Pincode = String(req.body?.Pincode ?? "").trim();
    if (!PIN.test(Pincode)) return validationError(res, "PIN code must be 6 digits");
    const result = await database.executeStoredProcedure("sp_RoutePin", { CompId, Pincode, Top: 3 });
    return success(res, "Nearest showrooms", { stores: result?.recordsets?.[0] ?? [] });
  }, "Failed to find the nearest showroom", "ROUTING_ERROR"),
};
