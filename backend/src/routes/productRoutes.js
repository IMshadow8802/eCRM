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
// reads for every signed-in user; the import is settings work. No export (owner ruling 4).
router.post("/lookup", allowEmptyPayload, open(), productController.lookup);
router.post("/priceChanges", allowEmptyPayload, open(), productController.priceChanges);
router.post("/startImport", allowEmptyPayload, requireModule("settings", "add"), productController.startImport);
router.post("/importChunk", requirePayload, requireModule("settings", "add"), productController.importChunk);
router.post("/finishImport", requirePayload, requireModule("settings", "add"), productController.finishImport);

module.exports = router;
