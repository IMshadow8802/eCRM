const express = require("express");
const customerController = require("../controllers/customerController");
const { verifyToken } = require("../middleware/auth");
const { loadScope, requireModule, saveAction, requireAdmin } = require("../middleware/permission");
const { requirePayload, allowEmptyPayload } = require("../middleware/payloadValidation");

const router = express.Router();

// Governed by the customers module (delete is admin-only). loadScope populates
// req.scope (customers keep Node-fed lists); fetchCustomerDetail's RS2 (the
// customer's complaints) is narrowed by the database's complaint definitions.
router.use(verifyToken, loadScope);

router.post("/saveCustomer", requirePayload, requireModule("customers", saveAction), customerController.save);
router.post("/fetchCustomers", allowEmptyPayload, requireModule("customers", "view"), customerController.fetch);
router.post("/fetchCustomerDetail", requirePayload, requireModule("customers", "view"), customerController.detail);
// Delete is an admin act — it soft-deletes a row other agents' complaints hang off.
router.post("/deleteCustomer", requirePayload, requireAdmin, customerController.delete);
// Recycle bin (170): the deleted list is fetchCustomers with IsActive 0.
router.post("/restoreCustomer", requirePayload, requireAdmin, customerController.restore);
router.post("/purgeCustomer", requirePayload, requireAdmin, customerController.purge);

module.exports = router;
