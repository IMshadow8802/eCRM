// Dashboard tiles, price list import + lookup, daily summary on EPCRM (specs 6–8).
import { test, expect, USERS, api, mouseClick, stamp } from "./epcrm.js";

const TILES = ["Footfall", "WalkIns", "CapturedPct", "Bills", "Revenue", "ConversionPct"];

/** Every route in a person's menu tree. */
async function routesOf(user) {
  const r = await api(user, "/api/auth/fetchMyAccess", {});
  const out = [];
  const walk = (items = []) => items.forEach((m) => { if (m.route) out.push(m.route); walk(m.children); });
  walk(r.body?.data?.permissions?.menuItems);
  return out;
}

test("6. Dashboard: Stores today for Super and the store manager; not for a role without walk-ins", async ({ as }) => {
  for (const user of [USERS.super, USERS.mgr]) {
    const page = await as(user);
    await page.goto("dashboard");
    await expect(page.getByTestId("stores-today")).toBeVisible();
    for (const t of TILES) await expect(page.getByTestId(`today-${t}`)).toBeVisible();
  }
  const without = (await routesOf(USERS.callcentre)).includes("/sales/walk-ins") ? null : USERS.callcentre;
  if (!without) {
    test.info().annotations.push({ type: "note", description: "every EPCRM role opens walk-ins; the hidden case is not checked" });
    return;
  }
  const page = await as(without);
  await page.goto("dashboard");
  await expect(page.locator("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("stores-today")).toHaveCount(0);
});

const csv = (code, price) => `Model,Price,MRP,Incentive,ROHINI,RAJOURI\n${code},${price},12000,150,3,5\n`;

async function importSheet(page, code, price) {
  await page.getByTestId("import-btn").click();
  const modal = page.getByTestId("product-import-modal");
  await expect(modal).toBeVisible();
  await page.getByTestId("product-sheet-file").setInputFiles({ name: `e2e-${code}-${price}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv(code, price)) });
  // The headings map themselves: model, price, MRP, incentive, two stock codes.
  await expect(page.getByTestId("pmap-0-input")).toHaveValue("Model number");
  await expect(page.getByTestId("pmap-1-input")).toHaveValue("Price");
  await expect(page.getByTestId("pmap-4-input")).toHaveValue("Stock at EP Rohini");
  await expect(page.getByTestId("pmap-5-input")).toHaveValue("Stock at EP Rajouri Garden");
  await page.getByTestId("product-import-go").click();
  await expect(page.getByTestId("product-import-done")).toBeVisible();
  const count = async (k) => Number((await page.getByTestId(`pcount-${k}`).innerText()).split("\n").pop().replace(/,/g, ""));
  const counts = { rows: await count("Rows"), created: await count("NewModels"), changes: await count("PriceChanges"), stock: await count("StockRows"), skipped: await count("Skipped") };
  await page.getByTestId("product-import-close").click();
  await expect(modal).toBeHidden();
  return counts;
}

test("7. Products: a sheet imports with counts, the price change is listed, the top-bar lookup finds the model", async ({ as }) => {
  const page = await as(USERS.super);
  const code = `E2E${stamp()}`;
  await page.goto("settings/products");

  const first = await importSheet(page, code, 10000);
  expect(first).toMatchObject({ rows: 1, created: 1, skipped: 0 });
  expect(first.stock).toBe(2);
  const second = await importSheet(page, code, 9500);
  expect(second).toMatchObject({ rows: 1, created: 0, changes: 1, skipped: 0 });

  await page.getByTestId("price-changes-btn").click();
  await expect(page).toHaveURL(/\/settings\/products\/price-changes/);
  const change = page.locator("main tbody tr").filter({ hasText: code }).filter({ hasText: "Dropped" });
  await expect(change).toHaveCount(1);
  await expect(change).toContainText("10,000");
  await expect(change).toContainText("9,500");
  await expect(change).toContainText("sheet");

  await mouseClick(page, page.getByTestId("quick-model-input"));
  await page.keyboard.type(code);
  await page.getByRole("option", { name: new RegExp(code) }).click();
  const facts = page.getByTestId("quick-model-facts");
  await expect(facts).toBeVisible();
  await expect(facts).toContainText("9,500");
  await expect(facts).toContainText("MRP");
  await expect(facts).toContainText("EP Rohini 3");
  await expect(facts).toContainText("EP Rajouri Garden 5");
  await expect(facts).toContainText("Stock as of");
});

test("8. Daily summary: text and Copy; the send-time control is for Super only", async ({ as }) => {
  const page = await as(USERS.super);
  await page.goto("reports/sales/daily-summary");
  const body = page.getByTestId("summary-body");
  await expect(body).toBeVisible();
  expect((await body.innerText()).trim().length).toBeGreaterThan(20);
  await expect(page.getByTestId("summary-copy")).toBeEnabled();
  await page.getByTestId("summary-copy").click();
  await expect(page.locator("#notistack-snackbar").filter({ hasText: "Copied" })).toBeVisible();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip.length).toBeGreaterThan(20);
  await expect(page.getByTestId("summary-schedule")).toBeVisible();

  const mgr = await as(USERS.mgr);
  await mgr.goto("reports/sales/daily-summary");
  await expect(mgr.getByTestId("summary-body")).toBeVisible();
  await mgr.waitForLoadState("networkidle");
  await expect(mgr.getByTestId("summary-schedule")).toHaveCount(0);
});
