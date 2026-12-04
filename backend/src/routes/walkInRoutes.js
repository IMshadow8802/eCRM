// src/routes/walkInRoutes.js — walk-ins and door counts (164).
// No module of their own: walk-ins borrow the leads grant, the way calling lists do.
// Which stores and rows are allowed is decided in SQL (fn_WalkInOffices / fn_VisibleWalkIns).
const express = require("express");
const c = require("../controllers/walkInController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, requireModule } = require("../middleware/permission");
const { requirePayload, allowEmptyPayload } = require("../middleware/payloadValidation");

const router = express.Router();
router.use(verifyToken, loadScope);

// leads add, also for an edit or void: the procedure lets the person who logged a walk-in
// fix it the same day, and asks for leads edit + wide reach for anything else (164 §4.4).
router.post("/save", requirePayload, requireModule("leads", "add"), c.save);
router.post("/fetch", allowEmptyPayload, requireModule("leads", "view"), c.fetch);
router.post("/returning", requirePayload, requireModule("leads", "view"), c.returning);
router.post("/saveFootfall", requirePayload, requireModule("leads", "edit"), c.saveFootfall);
router.post("/today", allowEmptyPayload, requireModule("leads", "view"), c.today);

module.exports = router;
