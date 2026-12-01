// Door count and the footfall report on EPCRM (specs 4–5).
import dayjs from "dayjs";
import { test, expect, USERS, ROHINI, mouseClick, num, tableRows } from "./epcrm.js";

// Column order of the Showrooms table (FootfallReport STORE_HEADS).
const C = { label: 0, footfall: 1, door: 2, walkins: 3, bills: 5 };
const storesTable = (page) => page.getByTestId("footfall-stores").locator("table");

async function typeDay(page, testId, day) {
  await page.getByTestId(testId).locator("[role=spinbutton]").first().click();
  await page.keyboard.type(dayjs(day).format("DDMMYYYY"));
}

test("4. A store manager's door count is that store's footfall in the report", async ({ as }) => {
  const page = await as(USERS.mgr);
  // A past day well before the demo data's door counts: this run's own store-day.
  const day = dayjs().subtract(40 + Math.floor(Math.random() * 20), "day").format("YYYY-MM-DD");
  const count = 300 + Math.floor(Math.random() * 600);

  await page.goto("sales/walk-ins");
  await page.getByTestId("door-count-btn").click();
  const modal = page.getByTestId("door-count-modal");
  await expect(page.getByTestId("door-store-input")).toHaveValue("EP Rohini");
  await typeDay(page, "door-day", day);
  await page.getByTestId("door-count").fill(String(count));
  await page.getByTestId("door-save").click();
  await expect(modal).toBeHidden();

  await page.goto(`reports/sales/footfall?preset=custom&from=${day}&to=${day}&BranchId=${ROHINI}`);
  const row = page.getByTestId(`store-${ROHINI}`);
  await expect(row).toBeVisible();
  const cells = (await tableRows(storesTable(page))).find((r) => r.id === `store-${ROHINI}`).cells;
  expect(num(cells[C.footfall])).toBe(count);
  expect(num(cells[C.door])).toBe(count);
});

test("5. Footfall report: totals are the sums, a walk-ins cell drills to as many rows, regions show, the range changes", async ({ as }) => {
  const page = await as(USERS.super);
  await page.goto("reports/sales/footfall?preset=month");
  await expect(page.getByTestId("footfall-total")).toBeVisible();
  const rows = await tableRows(storesTable(page));
  const stores = rows.filter((r) => r.id?.startsWith("store-"));
  const regions = rows.filter((r) => r.id?.startsWith("region-"));
  const total = rows.find((r) => r.id === "footfall-total").cells;
  expect(stores.length).toBe(29);
  expect(regions.map((r) => r.cells[C.label]).sort()).toEqual(["Delhi total", "Haryana total", "Uttar Pradesh total"]);

  for (const c of [C.footfall, C.walkins, C.bills]) {
    const sum = stores.reduce((s, r) => s + num(r.cells[c]), 0);
    expect(num(total[c]), `column ${c}`).toBe(sum);
    expect(regions.reduce((s, r) => s + num(r.cells[c]), 0), `regions column ${c}`).toBe(sum);
  }

  // The busiest store's walk-ins cell opens the drill; its title count equals the cell.
  const busiest = [...stores].sort((a, b) => num(b.cells[C.walkins]) - num(a.cells[C.walkins]))[0];
  const cell = num(busiest.cells[C.walkins]);
  expect(cell).toBeGreaterThan(0);
  await page.getByTestId(busiest.id).locator("td").nth(C.walkins).getByRole("link").click();
  await expect(page).toHaveURL(/\/reports\/sales\/footfall\/rows\?/);
  await expect(page.getByRole("heading", { name: new RegExp(`^${cell.toLocaleString("en-IN")} walk-ins?$`) })).toBeVisible();
  await expect(page.locator("main tbody tr").first()).toBeVisible();
  expect(await page.locator("main tbody tr").count()).toBeLessThanOrEqual(cell);

  // Back on the report, the range moves through the date-range control.
  await page.goto("reports/sales/footfall?preset=month");
  await expect(page.getByTestId("footfall-total")).toBeVisible();
  await mouseClick(page, page.getByTestId("date-range-button"));
  await page.getByTestId("date-range-option-yesterday").click();
  await expect(page).toHaveURL(/preset=yesterday/);
  await expect(page.getByTestId("footfall-trend")).toContainText(dayjs().subtract(1, "day").format("D MMM YYYY"));
  await expect(page.getByTestId(`store-${ROHINI}`)).toBeVisible();
});
