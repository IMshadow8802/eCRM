// src/routes/auditRoutes.js — the audit log viewer (F6). Admin only.
const express = require("express");
const c = require("../controllers/auditController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, requireAdmin } = require("../middleware/permission");
const { allowEmptyPayload } = require("../middleware/payloadValidation");

const router = express.Router();
router.use(verifyToken, loadScope);
router.post("/fetch", allowEmptyPayload, requireAdmin, c.fetch);

module.exports = router;
