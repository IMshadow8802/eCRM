// src/routes/storeRoutes.js — the Stores page (175). Borrows the leads grant like walk-ins;
// which stores are visible is decided in SQL (fn_WalkInOffices).
const express = require("express");
const c = require("../controllers/storeController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, requireModule } = require("../middleware/permission");
const { requirePayload, allowEmptyPayload } = require("../middleware/payloadValidation");

const router = express.Router();
router.use(verifyToken, loadScope);

router.post("/fetch", allowEmptyPayload, requireModule("leads", "view"), c.fetch);
router.post("/detail", requirePayload, requireModule("leads", "view"), c.detail);

module.exports = router;
