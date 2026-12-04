jest.mock("../../../src/utils/activityLogger", () => ({
  ...jest.requireActual("../../../src/utils/activityLogger"),
  logActivity: jest.fn(),
}));
jest.mock("../../../src/config/database", () => ({
  executeStoredProcedure: jest.fn(),
}));

const database = require("../../../src/config/database");
const productController = require("../../../src/controllers/productController");
const { mockRes } = require("../../helpers/mockRes");

const baseReq = (body = {}) => ({
  user: { UserId: 7, CompId: 5, BranchId: 2 },
  body,
});

beforeEach(() => database.executeStoredProcedure.mockReset());

describe("productController.save", () => {
  it("injects CompId + UserId and coerces the numeric fields", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ Id: 3, ResponseCode: 200, ResponseMess: "Product created successfully" }]],
    });
    const res = mockRes();
    await productController.save(
      baseReq({ Id: 0, Name: "TV 43in", Code: "TV43", CategoryId: 12, UnitPrice: "45000", MarginPct: "10" }),
      res,
    );
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_SaveProduct", {
      Id: 0, CompId: 5, UserId: 7, Name: "TV 43in", Code: "TV43",
      CategoryId: 12, UnitPrice: 45000, MarginPct: 10, IsActive: true,
      HSNCode: null, TaxPct: null, Unit: null, Description: null,
      MRP: null, Incentive: null, BrandId: null,
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data.Id).toBe(3);
  });

  it("returns the SP's 409 on a duplicate name", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ Id: 0, ResponseCode: 409, ResponseMess: "A product with this name already exists" }]],
    });
    const res = mockRes();
    await productController.save(baseReq({ Name: "TV 43in" }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].success).toBe(false);
  });

  it("500s when the SP throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    await productController.save(baseReq({ Name: "X" }), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("forwards HSN, GST %, unit and description; numbers arrive as strings from the web", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 3, ResponseCode: 200, ResponseMess: "ok" }]] });
    await productController.save(
      baseReq({ Name: "5 kW Rooftop", HSNCode: " 8541 ", TaxPct: "12", Unit: "Nos", Description: "Mono PERC" }),
      mockRes(),
    );
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({
      HSNCode: "8541", TaxPct: 12, Unit: "Nos", Description: "Mono PERC",
    });
  });

  it("sends null, not 0, for a GST % that was left empty", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 3, ResponseCode: 200, ResponseMess: "ok" }]] });
    await productController.save(baseReq({ Name: "x", TaxPct: "" }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1].TaxPct).toBeNull();
  });
});

describe("productController.fetch", () => {
  it("maps rows + pagination and clamps paging", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [{ Id: 1, Name: "TV" }],
        [{ TotalRecords: 1, TotalPages: 1, CurrentPage: 1, PageSize: 25 }],
      ],
    });
    const res = mockRes();
    await productController.fetch(baseReq({ PageNumber: 0, PageSize: 99999, SearchTerm: "tv" }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchProducts", {
      CompId: 5, PageNumber: 1, PageSize: 1000, SearchTerm: "tv", CategoryId: null, IsActive: true,
    });
    const json = res.json.mock.calls[0][0];
    expect(json.data.products).toEqual([{ Id: 1, Name: "TV" }]);
    expect(json.data.pagination).toEqual({ currentPage: 1, pageSize: 25, totalRecords: 1, totalPages: 1 });
  });

  it("passes IsActive null through as 'all'", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[], [{}]] });
    await productController.fetch(baseReq({ IsActive: null }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1].IsActive).toBeNull();
  });
});

describe("productController.delete", () => {
  it("400s without an Id", async () => {
    const res = mockRes();
    await productController.delete(baseReq({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("forwards Id + CompId and returns the SP status", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 200, ResponseMess: "Product deleted successfully" }]],
    });
    const res = mockRes();
    await productController.delete(baseReq({ Id: 4 }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_DeleteProduct", { Id: 4, CompId: 5 });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("returns 404 from the SP", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [[{ ResponseCode: 404, ResponseMess: "Product not found" }]],
    });
    const res = mockRes();
    await productController.delete(baseReq({ Id: 4 }), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });
});

describe("productController.save — 162 money + brand", () => {
  it("sends MRP, Incentive and BrandId; blanks and BrandId 0 go as null", async () => {
    database.executeStoredProcedure.mockResolvedValue({ recordsets: [[{ Id: 3, ResponseCode: 200, ResponseMess: "ok" }]] });
    await productController.save(baseReq({ Name: "UA55", MRP: "52900", Incentive: "500", BrandId: "4" }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ MRP: 52900, Incentive: 500, BrandId: 4 });
    await productController.save(baseReq({ Name: "UA55", MRP: "", Incentive: null, BrandId: 0 }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[1][1]).toMatchObject({ MRP: null, Incentive: null, BrandId: null });
  });
});

describe("productController.lookup", () => {
  it("passes the caller, clamps Top and nests each model's nearest offices", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [{ ProductId: 1, Code: "UA55", HomeQty: 2 }, { ProductId: 2, Code: "UA65", HomeQty: 0 }],
        [{ ProductId: 2, BranchId: 25, Qty: 3, Rnk: 1 }],
      ],
    });
    const res = mockRes();
    await productController.lookup(baseReq({ Q: " ua5 ", Top: 999 }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_LookupModel", { CompId: 5, UserId: 7, Q: "ua5", Top: 50 });
    const { models } = res.json.mock.calls[0][0].data;
    expect(models[0].nearest).toEqual([]);
    expect(models[1].nearest).toEqual([{ ProductId: 2, BranchId: 25, Qty: 3, Rnk: 1 }]);
  });

  it("an empty query answers no models without a DB call", async () => {
    const res = mockRes();
    await productController.lookup(baseReq({ Q: "  " }), res);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].data).toEqual({ models: [] });
  });

  it("defaults Top to 8", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [] });
    const res = mockRes();
    await productController.lookup(baseReq({ Q: "x" }), res);
    expect(database.executeStoredProcedure.mock.calls[0][1].Top).toBe(8);
    expect(res.json.mock.calls[0][0].data.models).toEqual([]);
  });
});

describe("productController import", () => {
  it("startImport returns the import id", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 12, ResponseCode: 200, ResponseMess: "Import started" }]] });
    const res = mockRes();
    await productController.startImport(baseReq({ FileName: "prices.xlsx" }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_StartProductImport", { CompId: 5, UserId: 7, FileName: "prices.xlsx" });
    expect(res.json.mock.calls[0][0].data).toEqual({ importId: 12 });
  });

  it("startImport relays a failure", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 0, ResponseCode: 400, ResponseMess: "CompId and UserId are required" }]] });
    const res = mockRes();
    await productController.startImport(baseReq({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it.each([
    [{ rows: [{ Code: "A" }] }, "Pick an import"],
    [{ ImportId: 1 }, "No rows to import"],
    [{ ImportId: 1, rows: Array.from({ length: 501 }, (_, i) => ({ RowNo: i + 1, Code: "A" })) }, "At most 500 rows at once"],
    [{ ImportId: 1, rows: ["A"] }, "Every row must be an object"],
  ])("importChunk 400s before any DB call: %j", async (body, message) => {
    const res = mockRes();
    await productController.importChunk(baseReq(body), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toMatchObject({ code: "VALIDATION_ERROR", message });
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("importChunk sends cleaned rows and merges skipped rows from Node and SQL", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({
      recordsets: [
        [{ Id: 9, ResponseCode: 200, ResponseMess: "Chunk imported", Rows: 2, NewModels: 1, PriceChanges: 3, StockRows: 2, Skipped: 1 }],
        [{ RowNo: 3, Code: "UA65", Reason: "name_taken" }],
        [{ StockCode: "GODOWN9", Cells: 2 }],
        [{ Category: "Speakers", Rows: 1 }],
      ],
    });
    const res = mockRes();
    await productController.importChunk(baseReq({ ImportId: 9, rows: [
      { RowNo: 1, Code: " ua55 ", Price: "41,990", Stock: { rohini: 3 }, Brand: " LG ", Category: "Speakers" },
      { RowNo: 2, Code: "9.82E+09", Price: 1 },
      { RowNo: 3, Code: "UA65", Name: "TV" },
    ] }), res);
    const p = database.executeStoredProcedure.mock.calls[0][1];
    expect(p).toMatchObject({ CompId: 5, UserId: 7, ImportId: 9 });
    expect(JSON.parse(p.RowsJson)).toEqual([
      { RowNo: 1, Code: "UA55", Name: null, Price: 41990, Stock: { ROHINI: 3 }, Brand: "LG", Category: "Speakers" },
      { RowNo: 3, Code: "UA65", Name: "TV" },
    ]);
    expect(res.json.mock.calls[0][0].data).toEqual({
      counts: { Rows: 3, NewModels: 1, PriceChanges: 3, StockRows: 2, Skipped: 2 },
      skipped: [{ RowNo: 2, Code: "9.82E+09", Reason: "bad_code" }, { RowNo: 3, Code: "UA65", Reason: "name_taken" }],
      unknownStockCodes: [{ StockCode: "GODOWN9", Cells: 2 }],
      unknownCategories: [{ Category: "Speakers", Rows: 1 }],
    });
  });

  it("importChunk with every row refused skips the DB", async () => {
    const res = mockRes();
    await productController.importChunk(baseReq({ ImportId: 9, rows: [{ RowNo: 1, Code: "" }] }), res);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].data.counts).toEqual({ Rows: 1, NewModels: 0, PriceChanges: 0, StockRows: 0, Skipped: 1 });
    expect(res.json.mock.calls[0][0].data.unknownCategories).toEqual([]);
  });

  it("importChunk relays the SP's 409 (finished import / lock)", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 9, ResponseCode: 409, ResponseMess: "This import is already finished" }]] });
    const res = mockRes();
    await productController.importChunk(baseReq({ ImportId: 9, rows: [{ Code: "A" }] }), res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("importChunk tolerates missing counts and result sets", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 9, ResponseCode: 200 }]] });
    const res = mockRes();
    await productController.importChunk(baseReq({ ImportId: 9, rows: [{ Code: "A" }] }), res);
    expect(res.json.mock.calls[0][0].data).toEqual({
      counts: { Rows: 1, NewModels: 0, PriceChanges: 0, StockRows: 0, Skipped: 0 }, skipped: [], unknownStockCodes: [], unknownCategories: [],
    });
  });

  it("finishImport passes RowsRead only when a whole number >= 0", async () => {
    database.executeStoredProcedure.mockResolvedValue({ recordsets: [[{ Id: 9, ResponseCode: 200, ResponseMess: "Import finished", RowsRead: 40 }]] });
    const res = mockRes();
    await productController.finishImport(baseReq({ ImportId: 9, RowsRead: 40 }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FinishProductImport", { CompId: 5, UserId: 7, ImportId: 9, RowsRead: 40 });
    expect(res.json.mock.calls[0][0].data.RowsRead).toBe(40);
    await productController.finishImport(baseReq({ ImportId: 9, RowsRead: -1 }), mockRes());
    expect(database.executeStoredProcedure.mock.calls[1][1].RowsRead).toBeNull();
  });

  it("finishImport 400s without an import", async () => {
    const res = mockRes();
    await productController.finishImport(baseReq({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("productController.priceChanges", () => {
  it("passes filters, clamps the page to 500 and maps pagination", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 1 }], [{ TotalRecords: 1, TotalPages: 1, CurrentPage: 1, PageSize: 500 }]] });
    const res = mockRes();
    await productController.priceChanges(baseReq({ Kind: "drop", Field: "mrp", From: "2026-11-01", To: "2026-12-01", PageSize: 900, SearchTerm: " ua ", ImportId: "3" }), res);
    expect(database.executeStoredProcedure).toHaveBeenCalledWith("sp_FetchPriceChanges", {
      CompId: 5, PageNumber: 1, PageSize: 500, Kind: "drop", Field: "mrp", From: "2026-11-01", To: "2026-12-01", SearchTerm: "ua", ImportId: 3,
    });
    expect(res.json.mock.calls[0][0].data).toEqual({ changes: [{ Id: 1 }], pagination: { currentPage: 1, pageSize: 500, totalRecords: 1, totalPages: 1 } });
  });

  it.each([[{ Kind: "up" }], [{ Field: "cost" }], [{ From: "2026-13-01" }], [{ To: "x" }]])("400 on %j", async (body) => {
    const res = mockRes();
    await productController.priceChanges(baseReq(body), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("167: Kind 'set' (a first value on an existing model) is accepted", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [] });
    const res = mockRes();
    await productController.priceChanges(baseReq({ Kind: "set" }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ Kind: "set" });
  });

  it("all filters empty go as null", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [] });
    await productController.priceChanges({ user: { UserId: 7, CompId: 5 } }, mockRes());
    expect(database.executeStoredProcedure.mock.calls[0][1]).toMatchObject({ Kind: null, Field: null, From: null, To: null, SearchTerm: null, ImportId: null });
  });

  it("500s when the SP throws", async () => {
    database.executeStoredProcedure.mockRejectedValueOnce(new Error("boom"));
    const res = mockRes();
    jest.spyOn(console, "error").mockImplementation(() => {});
    await productController.priceChanges(baseReq({}), res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("audit trace (F6)", () => {
  const { logActivity } = require("../../../src/utils/activityLogger");
  beforeEach(() => logActivity.mockReset());
  it("a finished import leaves one Imported row; a refused finish none", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 9, ResponseCode: 200, ResponseMess: "Import finished" }]] });
    await productController.finishImport(baseReq({ ImportId: 9, RowsRead: 40 }), mockRes());
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
      entityType: "PriceImport", entityId: 9, action: "Imported", description: "Price list imported (40 rows read)" }));
    logActivity.mockReset();
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 9, ResponseCode: 404, ResponseMess: "Import not found" }]] });
    await productController.finishImport(baseReq({ ImportId: 9 }), mockRes());
    expect(logActivity).not.toHaveBeenCalled();
  });
});
