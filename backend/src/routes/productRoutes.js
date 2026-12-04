const express = require("express");
const productController = require("../controllers/productController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, requireModule, open, saveAction } = require("../middleware/permission");
const { requirePayload, allowEmptyPayload } = require("../middleware/payloadValidation");

const router = express.Router();
router.use(verifyToken, loadScope);

// The master is company config: writes need the settings module; everyone reads
// it for pick-lists.
router.post("/saveProduct", requirePayload, requireModule("settings", saveAction), productController.save);
router.post("/fetchProducts", allowEmptyPayload, open(), productController.fetch);
router.post("/deleteProduct", requirePayload, requireModule("settings", "delete"), productController.delete);

// 163 price list + stock. The lookup and the price-change log are company-scoped
// reads for every signed-in user; the import is settings work, and it both adds models
// and rewrites existing prices, so it needs settings add AND edit. No export (owner ruling 4).
const importGuard = [requireModule("settings", "add"), requireModule("settings", "edit")];
router.post("/lookup", allowEmptyPayload, open(), productController.lookup);
router.post("/priceChanges", allowEmptyPayload, open(), productController.priceChanges);
router.post("/startImport", allowEmptyPayload, ...importGuard, productController.startImport);
router.post("/importChunk", requirePayload, ...importGuard, productController.importChunk);
router.post("/finishImport", requirePayload, ...importGuard, productController.finishImport);

module.exports = router;
