// saveProduct/deleteProduct are gated requireMinLevel(HIERARCHY.ADMIN) — Owner,
// Admin and the level-2 department heads maintain the product master; everyone
// below that (Manager/Employee) must not. fetchProducts stays open: every
// screen with a product picker needs the read.


let mockAcc;

jest.mock("../../../src/middleware/auth", () => ({
  verifyToken: (req, res, next) => {
    req.user = { UserId: 7, CompId: 1, BranchId: 2 };
    next();
  },
}));

jest.mock("../../../src/middleware/permission", () => {
  const actual = jest.requireActual("../../../src/middleware/permission");
  return {
    ...actual,
    loadScope: (req, res, next) => require("../../helpers/mockAccess").loadScopeWith(() => mockAcc)(req, res, next),
  };
});

jest.mock("../../../src/controllers/productController", () => ({
  save: jest.fn((req, res) => res.status(201).json({ success: true, hit: "save" })),
  fetch: jest.fn((req, res) => res.status(200).json({ success: true, hit: "fetch" })),
  delete: jest.fn((req, res) => res.status(200).json({ success: true, hit: "delete" })),
  lookup: jest.fn((req, res) => res.status(200).json({ success: true, hit: "lookup" })),
  priceChanges: jest.fn((req, res) => res.status(200).json({ success: true, hit: "priceChanges" })),
  startImport: jest.fn((req, res) => res.status(200).json({ success: true, hit: "startImport" })),
  importChunk: jest.fn((req, res) => res.status(200).json({ success: true, hit: "importChunk" })),
  finishImport: jest.fn((req, res) => res.status(200).json({ success: true, hit: "finishImport" })),
}));

const { mockAccess } = require("../../helpers/mockAccess");
mockAcc = mockAccess({ modules: [] });

const express = require("express");
const request = require("supertest");
const productRoutes = require("../../../src/routes/productRoutes");
const productController = require("../../../src/controllers/productController");

const app = express();
app.use(express.json());
app.use("/api/products", productRoutes);

const asAdmin = () => {
  mockAcc = mockAccess({ admin: true });
};
const asManager = () => {
  mockAcc = mockAccess({ modules: [["leads", "vaed"]] }); // no settings grant
};

beforeEach(() => {
  jest.clearAllMocks();
  asAdmin();
});

describe("productRoutes admin gate", () => {
  it.each([
    ["/api/products/saveProduct", { Name: "TV" }],
    ["/api/products/deleteProduct", { Id: 3 }],
  ])("403s a non-admin on %s", async (path, body) => {
    asManager();
    const r = await request(app).post(path).send(body);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("INSUFFICIENT_ROLE");
    expect(productController.save).not.toHaveBeenCalled();
    expect(productController.delete).not.toHaveBeenCalled();
  });

  it("lets a non-admin with the settings module save and delete, but not delete without the d right", async () => {
    mockAcc = mockAccess({ modules: [["settings", "ae"]] });
    expect((await request(app).post("/api/products/saveProduct").send({ Name: "TV" })).status).toBe(201);
    expect((await request(app).post("/api/products/deleteProduct").send({ Id: 3 })).status).toBe(403);
    mockAcc = mockAccess({ modules: [["settings", "d"]] });
    expect((await request(app).post("/api/products/deleteProduct").send({ Id: 3 })).status).toBe(200);
  });

  it("lets an admin through to saveProduct", async () => {
    const r = await request(app).post("/api/products/saveProduct").send({ Name: "TV" });
    expect(r.status).toBe(201);
    expect(productController.save).toHaveBeenCalledTimes(1);
  });

  it("lets an admin through to deleteProduct", async () => {
    const r = await request(app).post("/api/products/deleteProduct").send({ Id: 3 });
    expect(r.status).toBe(200);
    expect(productController.delete).toHaveBeenCalledTimes(1);
  });

  // Read path is not gated — pick-lists need it from every hierarchy level.
  it("does NOT gate fetchProducts", async () => {
    asManager();
    const r = await request(app).post("/api/products/fetchProducts").send({});
    expect(r.status).toBe(200);
    expect(productController.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("productRoutes — 163 price list + stock", () => {
  it.each(["lookup", "priceChanges"])("%s is open to a role with no settings grant", async (name) => {
    asManager();
    const r = await request(app).post(`/api/products/${name}`).send({});
    expect(r.status).toBe(200);
    expect(r.body.hit).toBe(name);
  });

  it.each([["startImport", {}], ["importChunk", { ImportId: 1, rows: [] }], ["finishImport", { ImportId: 1 }]])(
    "%s needs settings add and edit (it rewrites existing prices)", async (name, body) => {
      asManager();
      expect((await request(app).post(`/api/products/${name}`).send(body)).status).toBe(403);
      mockAcc = mockAccess({ modules: [["settings", "a"]] });
      expect((await request(app).post(`/api/products/${name}`).send(body)).status).toBe(403);
      mockAcc = mockAccess({ modules: [["settings", "e"]] });
      expect((await request(app).post(`/api/products/${name}`).send(body)).status).toBe(403);
      mockAcc = mockAccess({ modules: [["settings", "ae"]] });
      const r = await request(app).post(`/api/products/${name}`).send(body);
      expect(r.status).toBe(200);
      expect(r.body.hit).toBe(name);
    });

  it("there is no export route (owner ruling 4)", async () => {
    expect((await request(app).post("/api/products/export").send({})).status).toBe(404);
  });
});
