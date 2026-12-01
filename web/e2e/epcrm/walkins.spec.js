// Walk-ins on EPCRM (specs 1–3). Every record is this run's own ("E2E <stamp>",
// a random 9xxxxxxxxx mobile); seeded rows are never edited.
import dayjs from "dayjs";
import { test, expect, USERS, mobile, mouseClick, pick, stamp } from "./epcrm.js";

const MODEL = { id: 9, code: "UA43F5600FUXXL" };

async function openForm(page) {
  await page.goto("sales/walk-ins");
  await page.getByTestId("log-walkin-btn").click();
  const modal = page.getByTestId("walkin-modal");
  await expect(modal).toBeVisible();
  return modal;
}

/** Mobile, name, PIN. The showroom is left to the caller. */
async function basics(modal, { mob, name, pin = "110085" }) {
  await modal.getByLabel(/^Mobile/).fill(mob);
  await modal.getByTestId("walkin-name").fill(name);
  await modal.getByTestId("walkin-pin").fill(pin);
}

const listRow = (page, name) => page.locator("main tbody tr").filter({ hasText: name });

test("1. Super logs a purchase at EP Rohini with a looked-up model; the list shows it; the number comes back as returning", async ({ as }) => {
  const page = await as(USERS.super);
  const name = `E2E ${stamp()} Purchase`;
  const mob = mobile();
  const modal = await openForm(page);
  await pick(page, "walkin-store", /^EP Rohini$/, "Rohini");
  await expect(page.getByTestId("walkin-store-input")).toHaveValue("EP Rohini");
  await basics(modal, { mob, name });
  await mouseClick(page, page.getByTestId("walkin-model-input"));
  await page.keyboard.type("UA43F5600");
  await page.getByTestId(`model-option-${MODEL.id}`).click();
  await expect(page.getByTestId("walkin-model-input")).toHaveValue(new RegExp(MODEL.code));
  await expect(page.getByTestId("walkin-model-facts")).toContainText("MRP");
  await page.getByTestId("outcome-purchased").click();
  await page.getByTestId("walkin-bill").fill("28300");
  await page.getByTestId("walkin-billno").fill(`E2E-${stamp()}`);
  await page.getByTestId("walkin-save").click();
  await expect(modal).toBeHidden();

  const row = listRow(page, name);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("₹");
  await expect(row).toContainText("28,300");
  await expect(row).toContainText("Purchased");
  await expect(row).toContainText("EP Rohini");
  await expect(row).toContainText(MODEL.code);

  // The same number again: the returning strip names the visit, the name comes back.
  const again = await openForm(page);
  await pick(page, "walkin-store", /^EP Rohini$/, "Rohini");
  await again.getByLabel(/^Mobile/).fill(mob);
  const strip = again.getByTestId("returning-strip");
  await expect(strip).toBeVisible();
  await expect(strip).toContainText("1 earlier visit");
  await expect(strip).toContainText("(Purchased)");
  await expect(again.getByTestId("walkin-name")).toHaveValue(name);
  await again.getByRole("button", { name: "Cancel" }).click();
  await expect(again).toBeHidden();
});

test("2. A salesperson books a follow-up: the date is required, then a lead is made", async ({ as }) => {
  const page = await as(USERS.sales);
  const name = `E2E ${stamp()} Followup`;
  const modal = await openForm(page);
  await expect(page.getByTestId("walkin-store-input")).toHaveValue("EP Rohini"); // the home showroom, filled
  await basics(modal, { mob: mobile(), name });
  await page.getByTestId("outcome-followup").click();
  await page.getByTestId("walkin-save").click();
  await expect(modal.getByText("Pick when to follow up")).toBeVisible();

  const day = dayjs().add(3, "day");
  await page.getByTestId("walkin-followdate").locator("[role=spinbutton]").first().click();
  await page.keyboard.type(day.format("DDMMYYYY"));
  await expect(modal.getByText("Pick when to follow up")).toBeHidden();
  await page.getByTestId("walkin-save").click();
  await expect(modal).toBeHidden();

  const row = listRow(page, name);
  await expect(row).toContainText("Follow-up booked");
  await row.locator("[data-testid^=lead-walkin-]").click();
  await expect(page).toHaveURL(/\/sales\/leads\/\d+/);
  await expect(page.locator("main")).toContainText(name);
  await expect(page.locator("main")).toContainText(day.format("DD-MM-YYYY"));
});

test("3. A salesperson logs a browser at home only; has no footfall report", async ({ as, problems }) => {
  const page = await as(USERS.sales);
  const name = `E2E ${stamp()} Browse`;
  const modal = await openForm(page);
  await expect(page.getByTestId("walkin-store-input")).toHaveValue("EP Rohini");
  // The showroom list offers only EP Rohini.
  await mouseClick(page, page.getByTestId("walkin-store-input"));
  const options = page.getByRole("option");
  await expect(options.first()).toBeVisible();
  expect(await options.allInnerTexts()).toEqual(["EP Rohini"]);
  await page.keyboard.press("Escape");

  await basics(modal, { mob: mobile(), name });
  await page.getByTestId("outcome-browsing").click();
  await expect(page.getByTestId("link-lead")).toHaveCount(0);
  await page.getByTestId("walkin-save").click();
  await expect(modal).toBeHidden();
  const row = listRow(page, name);
  await expect(row).toContainText("Just browsing");
  await expect(row.locator("[data-testid^=lead-walkin-]")).toHaveCount(0);

  await page.goto("reports/sales/footfall");
  await expect(page.getByTestId("no-access")).toBeVisible();
  problems.allow(/403 \/api\/reports\/footfall/);
});
