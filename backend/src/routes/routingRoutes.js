// src/routes/routingRoutes.js — PIN routing (169). Showroom names and PINs are
// not sensitive and the answer is only a suggestion, so it is open to every
// signed-in user; the forms that show it are gated by their own menus.
const express = require("express");
const c = require("../controllers/routingController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, open } = require("../middleware/permission");
const { requirePayload } = require("../middleware/payloadValidation");

const router = express.Router();
router.use(verifyToken, loadScope);

router.post("/nearest", requirePayload, open(), c.nearest);

module.exports = router;
