// src/routes/floorRoutes.js — "Need help" on the shop floor (171).
// Raising borrows the walk-in grant (leads add: the people who log walk-ins).
// Acknowledge / resolve / the board are open(): who may see or act is the
// ReportsTo chain and the admin role, decided in SQL (fn_FloorAlertsFor).
const express = require("express");
const c = require("../controllers/floorController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, requireModule, open } = require("../middleware/permission");
const { requirePayload, allowEmptyPayload } = require("../middleware/payloadValidation");

const router = express.Router();
router.use(verifyToken, loadScope);

router.post("/raise", requirePayload, requireModule("leads", "add"), c.raise);
router.post("/fetch", allowEmptyPayload, open(), c.fetch);
router.post("/ack", requirePayload, open(), c.ack);
router.post("/resolve", requirePayload, open(), c.resolve);
router.post("/report", allowEmptyPayload, open(), c.report);

module.exports = router;
