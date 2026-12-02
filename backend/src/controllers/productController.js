// src/controllers/productController.js
const database = require("../config/database");
const { success, error, validationError } = require("../utils/responseHelper");
const {
  asyncRoute,
  firstRow,
  spStatus,
  spOk,
  spMessage,
  pageParams,
  positiveInt,
} = require("../utils/controllerKit");
const { actor } = require("../utils/actor");
const { parseDay } = require("../utils/reportKit");
const { cleanRows, MAX_CHUNK } = require("../utils/productImport");
const { pagination } = require("../services/callingService");
const { logActivity, ACTIONS } = require("../utils/activityLogger");

// Numeric form fields arrive as strings from the web; the SP wants decimals.
const num = (v) => (v === "" || v == null ? null : Number(v));
const text = (v, n = 200) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, n));
const KINDS = ["drop", "increase", "new", "set"];
const FIELDS = ["price", "mrp", "incentive"];

// Status row -> the reply; `data` shapes a success.
const relay = (res, row, data = (r) => r) => (spOk(row)
  ? success(res, spMessage(row, "Done"), data(row), spStatus(row))
  : error(res, spMessage(row, "Request failed"), "SP_ERROR", spStatus(row)));

class ProductController {
  save = asyncRoute(
    async (req, res) => {
      const {
        Id = 0, Name, Code = null, CategoryId = null, UnitPrice = null, MarginPct = null, IsActive = true,
        HSNCode = null, TaxPct = null, Unit = null, Description = null, MRP = null, Incentive = null, BrandId = null,
      } = req.body;
      const { CompId, UserId } = actor(req);
      const result = await database.executeStoredProcedure("sp_SaveProduct", {
        Id: positiveInt(Id) ?? 0,
        CompId,
        UserId,
        Name,
        Code: Code || null,
        CategoryId: positiveInt(CategoryId),
        UnitPrice: num(UnitPrice),
        MarginPct: num(MarginPct),
        IsActive: Boolean(IsActive),
        HSNCode: HSNCode == null || String(HSNCode).trim() === "" ? null : String(HSNCode).trim(),
        TaxPct: num(TaxPct),
        Unit: Unit == null || String(Unit).trim() === "" ? null : String(Unit).trim(),
        Description: Description == null || String(Description).trim() === "" ? null : String(Description).trim(),
        // 162: plain columns, a NULL is stored (the form always sends them).
        MRP: num(MRP),
        Incentive: num(Incentive),
        BrandId: positiveInt(BrandId),
      });
      const row = firstRow(result);
      if (!spOk(row)) return error(res, spMessage(row, "Failed to save product"), "SP_ERROR", spStatus(row));
      return success(res, spMessage(row), row);
    },
    "Failed to save product",
    "PRODUCT_SAVE_ERROR",
  );

  fetch = asyncRoute(
    async (req, res) => {
      const { SearchTerm = null, CategoryId = null, IsActive = true } = req.body;
      const { PageNumber, PageSize } = pageParams(req.body, 25);
      const result = await database.executeStoredProcedure("sp_FetchProducts", {
        CompId: actor(req).CompId,
        PageNumber,
        PageSize,
        SearchTerm,
        CategoryId: positiveInt(CategoryId),
        // null = every product, active or not (the admin list); default = pick-lists.
        IsActive: IsActive === null ? null : Boolean(IsActive),
      });
      const products = result.recordsets?.[0] ?? [];
      const p = result.recordsets?.[1]?.[0] ?? {};
      return success(res, "Products fetched successfully", {
        products,
        pagination: {
          currentPage: p.CurrentPage ?? PageNumber,
          pageSize: p.PageSize ?? PageSize,
          totalRecords: p.TotalRecords ?? products.length,
          totalPages: p.TotalPages ?? 1,
        },
      });
    },
    "Failed to fetch products",
    "PRODUCT_FETCH_ERROR",
  );

  delete = asyncRoute(
    async (req, res) => {
      const Id = positiveInt(req.body.Id);
      if (!Id) return validationError(res, "Product ID is required");
      const result = await database.executeStoredProcedure("sp_DeleteProduct", { Id, CompId: actor(req).CompId });
      const row = firstRow(result);
      if (!spOk(row)) return error(res, spMessage(row, "Failed to delete product"), "SP_ERROR", spStatus(row));
      return success(res, spMessage(row));
    },
    "Failed to delete product",
    "PRODUCT_DELETE_ERROR",
  );

  // "Type a model number" (163): price, incentive, stock here, and up to three other
  // offices holding it. Each model carries its own `nearest` list.
  lookup = asyncRoute(
    async (req, res) => {
      const { CompId, UserId } = actor(req);
      const Q = text(req.body?.Q, 100);
      if (!Q) return success(res, "Models fetched", { models: [] });
      const Top = Math.min(positiveInt(req.body?.Top) ?? 8, 50);
      const result = await database.executeStoredProcedure("sp_LookupModel", { CompId, UserId, Q, Top });
      const near = result?.recordsets?.[1] ?? [];
      const models = (result?.recordsets?.[0] ?? []).map((m) => ({
        ...m, nearest: near.filter((n) => n.ProductId === m.ProductId),
      }));
      return success(res, "Models fetched", { models });
    },
    "Failed to look up the model",
    "PRODUCT_LOOKUP_ERROR",
  );

  startImport = asyncRoute(
    async (req, res) => {
      const { CompId, UserId } = actor(req);
      const result = await database.executeStoredProcedure("sp_StartProductImport", {
        CompId, UserId, FileName: text(req.body?.FileName, 260),
      });
      return relay(res, firstRow(result), (r) => ({ importId: r.Id }));
    },
    "Failed to start the import",
    "PRODUCT_IMPORT_START_ERROR",
  );

  // One chunk of at most 500 rows, one transaction. Rows refused here join the
  // procedure's own skipped list, with the same Reason words.
  importChunk = asyncRoute(
    async (req, res) => {
      const { CompId, UserId } = actor(req);
      const ImportId = positiveInt(req.body.ImportId);
      const input = req.body.rows;
      if (!ImportId) return validationError(res, "Pick an import");
      if (!Array.isArray(input) || !input.length) return validationError(res, "No rows to import");
      if (input.length > MAX_CHUNK) return validationError(res, `At most ${MAX_CHUNK} rows at once`);
      if (!input.every((r) => r && typeof r === "object" && !Array.isArray(r))) return validationError(res, "Every row must be an object");
      const { rows, skipped } = cleanRows(input);
      const counts = { Rows: input.length, NewModels: 0, PriceChanges: 0, StockRows: 0, Skipped: skipped.length };
      if (!rows.length) return success(res, "Chunk imported", { counts, skipped, unknownStockCodes: [], unknownCategories: [] });
      const result = await database.executeStoredProcedure("sp_ImportProducts", {
        CompId, UserId, ImportId, RowsJson: JSON.stringify(rows),
      });
      const row = firstRow(result);
      if (!spOk(row)) return relay(res, row);
      return success(res, spMessage(row, "Chunk imported"), {
        counts: {
          Rows: input.length,
          NewModels: row.NewModels ?? 0,
          PriceChanges: row.PriceChanges ?? 0,
          StockRows: row.StockRows ?? 0,
          Skipped: (row.Skipped ?? 0) + skipped.length,
        },
        skipped: [...skipped, ...(result.recordsets[1] ?? [])].sort((a, b) => a.RowNo - b.RowNo),
        unknownStockCodes: result.recordsets[2] ?? [],
        unknownCategories: result.recordsets[3] ?? [],   // 167: category names that match no product category
      });
    },
    "Failed to import the price list",
    "PRODUCT_IMPORT_ERROR",
  );

  finishImport = asyncRoute(
    async (req, res) => {
      const { CompId, UserId } = actor(req);
      const ImportId = positiveInt(req.body.ImportId);
      if (!ImportId) return validationError(res, "Pick an import");
      const n = Number(req.body.RowsRead);
      const result = await database.executeStoredProcedure("sp_FinishProductImport", {
        CompId, UserId, ImportId, RowsRead: Number.isInteger(n) && n >= 0 ? n : null,
      });
      const row = firstRow(result);
      // One row per import; per-product changes live in tblProductPriceLog.
      if (spOk(row)) await logActivity({ entityType: "PriceImport", entityId: ImportId, action: ACTIONS.IMPORTED, req,
        description: `Price list imported${Number.isInteger(n) ? ` (${n} rows read)` : ""}` });
      return relay(res, row);
    },
    "Failed to finish the import",
    "PRODUCT_IMPORT_FINISH_ERROR",
  );

  priceChanges = asyncRoute(
    async (req, res) => {
      const { CompId } = actor(req);
      const b = req.body || {};
      if (b.Kind != null && b.Kind !== "" && !KINDS.includes(b.Kind)) return validationError(res, `Kind must be one of ${KINDS.join(", ")}`);
      if (b.Field != null && b.Field !== "" && !FIELDS.includes(b.Field)) return validationError(res, `Field must be one of ${FIELDS.join(", ")}`);
      const From = text(b.From, 10);
      const To = text(b.To, 10);
      if ((From && !parseDay(From)) || (To && !parseDay(To))) return validationError(res, "From and To must be YYYY-MM-DD");
      const { PageNumber } = pageParams(b, 25);
      const PageSize = Math.min(pageParams(b, 25).PageSize, 500);
      const result = await database.executeStoredProcedure("sp_FetchPriceChanges", {
        CompId, PageNumber, PageSize,
        Kind: b.Kind || null, Field: b.Field || null, From, To,
        SearchTerm: text(b.SearchTerm, 100), ImportId: positiveInt(b.ImportId),
      });
      const changes = result?.recordsets?.[0] ?? [];
      return success(res, "Price changes fetched", { changes, pagination: pagination(result, PageNumber, PageSize, changes.length) });
    },
    "Failed to fetch price changes",
    "PRICE_CHANGES_FETCH_ERROR",
  );
}

module.exports = new ProductController();
