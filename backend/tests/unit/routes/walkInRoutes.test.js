// Walk-ins borrow the leads grant (164): save = leads add (edit rules in SQL),
// fetch/returning/today = leads view, door count = leads edit.
let mockAcc;

jest.mock("../../../src/middleware/auth", () => ({
  verifyToken: (req, res, next) => { req.user = { UserId: 7, CompId: 1, BranchId: 25 }; next(); },
}));
jest.mock("../../../src/middleware/permission", () => {
  const actual = jest.requireActual("../../../src/middleware/permission");
  return { ...actual, loadScope: (req, res, next) => require("../../helpers/mockAccess").loadScopeWith(() => mockAcc)(req, res, next) };
});
const hit = (name) => jest.fn((req, res) => res.status(200).json({ success: true, hit: name }));
jest.mock("../../../src/controllers/walkInController", () => ({
  save: hit("save"), fetch: hit("fetch"), returning: hit("returning"), saveFootfall: hit("saveFootfall"), today: hit("today"),
}));

const { mockAccess } = require("../../helpers/mockAccess");
const express = require("express");
const request = require("supertest");
const routes = require("../../../src/routes/walkInRoutes");

const app = express();
app.use(express.json());
app.use("/api/walkins", routes);
const post = (p, body = { x: 1 }) => request(app).post(`/api/walkins/${p}`).send(body);

it.each([
  ["save", "a", "v"],
  ["fetch", "v", null],
  ["returning", "v", null],
  ["today", "v", null],
  ["saveFootfall", "e", "va"],
])("%s opens with leads %s and not with leads %s (null = no leads module)", async (path, yes, no) => {
  mockAcc = mockAccess({ modules: no ? [["leads", no]] : [["calling", "vaed"]] });
  expect((await post(path)).status).toBe(403);
  mockAcc = mockAccess({ modules: [["leads", yes]] });
  const r = await post(path);
  expect(r.status).toBe(200);
  expect(r.body.hit).toBe(path);
});

it("an edit (Id > 0) still needs only leads add at the route; SQL decides the rest", async () => {
  mockAcc = mockAccess({ modules: [["leads", "a"]] });
  expect((await post("save", { Id: 5, Void: true })).status).toBe(200);
});
