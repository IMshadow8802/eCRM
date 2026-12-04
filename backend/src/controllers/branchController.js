const database = require("../config/database");
const { logActivity, ACTIONS } = require("../utils/activityLogger");
const { asyncRoute, firstRow, spStatus, spOk, spMessage, positiveInt } = require("../utils/controllerKit");

const keep = (v) => (v == null ? null : String(v).trim());

// tblBranch has no CompId: tenant isolation is per database (CLAUDE.md §8), so CompId is passed but not a row filter.
class BranchController {
  // Create/edit an office. Id 0 inserts; the SP refuses a ParentId loop with a 400.
  saveBranch = asyncRoute(
    async (req, res) => {
      const { Id, BranchName, ParentId, Address, IsActive, Kind, Pincode, StockCode, Latitude, Longitude, Ownership } = req.body;
      const result = await database.executeStoredProcedure("sp_SaveBranch", {
        Id: Number(Id) || 0,
        BranchName,
        ParentId: positiveInt(ParentId),
        Address: Address ?? null,
        IsActive: IsActive === false ? 0 : 1,
        CompId: req.user.CompId,
        // 162: NULL leaves the column; '' clears Pincode / StockCode. The SP validates.
        Kind: keep(Kind),
        Pincode: keep(Pincode),
        StockCode: keep(StockCode),
        // 169: sent only when the form sends them (absent = leave); '' clears; both or neither — the SP validates.
        ...(Latitude !== undefined || Longitude !== undefined ? { Latitude: keep(Latitude), Longitude: keep(Longitude) } : {}),
        // 175: company | franchise, sent only when the form sends it (absent = leave); the SP validates.
        ...(Ownership !== undefined ? { Ownership: keep(Ownership) } : {}),
      });
      const row = firstRow(result);
      const ok = spOk(row);
      if (ok) {
        await logActivity({
          entityType: "Branch",
          entityId: row.Id,
          action: Number(Id) ? ACTIONS.UPDATED : ACTIONS.CREATED,
          description: `Office "${BranchName}" ${Number(Id) ? "updated" : "created"}`,
          req,
        });
      }
      return res.status(spStatus(row)).json({
        success: ok,
        message: spMessage(row),
        responseCode: spStatus(row),
        data: ok ? { id: row.Id } : null,
        timestamp: new Date().toISOString(),
      });
    },
    "Failed to save office",
    "BRANCH_SAVE_ERROR",
  );
}

module.exports = new BranchController();
