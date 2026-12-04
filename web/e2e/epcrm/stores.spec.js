// The Stores page on EPCRM (175): who sees which stores, the cards agree with the
// API and with the Walk-ins "Stores today" figures, the detail view, the links out.
import { test, expect, USERS, ROHINI, api, num } from "./epcrm.js";

test("Stores: the owner sees every showroom; region tabs, search and the detail agree with the API", async ({ as }) => {
  const { body } = await api(USERS.super, "/api/stores/fetch");
  const stores = body.data.stores;
  expect(stores.length).toBe(29);
  const page = await as(USERS.super);
  await page.goto("stores");
  await expect(page.getByTestId("stores-count")).toHaveText(String(stores.length));
  await expect(page.getByTestId(/^store-\d+$/)).toHaveCount(stores.length);

  const delhi = stores.filter((s) => s.ParentName === "Delhi").length;
  await expect(page.getByTestId("stores-region-Delhi")).toContainText(String(delhi));
  await page.getByTestId("stores-region-Delhi").click();
  await expect(page.getByTestId(/^store-\d+$/)).toHaveCount(delhi);
  await page.getByTestId("stores-region-all").click();
  await page.getByPlaceholder("Search name, address or PIN").fill("110085");
  await expect(page.getByTestId(/^store-\d+$/)).toHaveCount(stores.filter((s) => [s.BranchName, s.Address, s.Pincode].some((v) => String(v ?? "").includes("110085"))).length);

  const rohini = stores.find((s) => s.BranchId === ROHINI);
  const card = page.getByTestId(`store-${ROHINI}`);
  expect(num(await page.getByTestId(`store-${ROHINI}-footfall`).innerText().then((t) => t.split("\n").pop()))).toBe(rohini.Footfall);
  expect(num(await page.getByTestId(`store-${ROHINI}-complaints`).innerText().then((t) => t.split("\n").pop()))).toBe(rohini.OpenComplaints);
  await card.click();
  const detail = page.getByTestId("store-detail");
  await expect(detail).toContainText(rohini.Managers);
  await expect(page.getByTestId("store-team").locator("li")).toHaveCount(rohini.StaffCount);
  await expect(page.getByTestId("store-map")).toHaveAttribute("href", new RegExp(`query=${Number(rohini.Latitude)},${Number(rohini.Longitude)}$`));
  await page.getByTestId("store-footfall").click();
  await expect(page).toHaveURL(new RegExp(`/reports/sales/footfall\\?BranchId=${ROHINI}`));
  await expect(page.getByTestId(`store-${ROHINI}`)).toBeVisible();   // the report's row for the store
});

test("Stores: a store manager sees only their own store, with today's walk-ins figures; a salesperson sees the same store totals", async ({ as }) => {
  const { body } = await api(USERS.mgr, "/api/stores/fetch");
  expect(body.data.stores.map((s) => s.BranchId)).toEqual([ROHINI]);
  const today = (await api(USERS.mgr, "/api/walkins/today")).body.data.stores.find((s) => s.BranchId === ROHINI);
  expect(body.data.stores[0].Footfall).toBe(today.Footfall);
  // Ruling 2026-12-02: store totals for anyone who can see the store — the salesperson sees the manager's numbers.
  const mine = (await api(USERS.sales, "/api/stores/fetch")).body.data.stores;
  expect(mine.map((s) => s.BranchId)).toEqual([ROHINI]);
  for (const k of ["Footfall", "WalkIns", "Bills", "Revenue", "Footfall7", "Revenue7", "OpenComplaints"]) expect(mine[0][k]).toBe(body.data.stores[0][k]);
  const other = await api(USERS.mgr, "/api/stores/detail", { BranchId: 26 });
  expect(other.status).toBe(404);

  const page = await as(USERS.mgr);
  await page.goto("stores");
  await expect(page.getByTestId(/^store-\d+$/)).toHaveCount(1);
  await expect(page.getByTestId("stores-region")).toHaveCount(0);   // one region: no tabs
  await page.getByTestId(`store-${ROHINI}`).click();
  await expect(page.getByTestId("store-detail")).toBeVisible();
  await expect(page.getByTestId("store-edit")).toHaveCount(0);       // the office form is admin-only
});
