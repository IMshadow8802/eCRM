// Audit log + customer recycle bin on EPCRM (F6, 170). Records are this run's own
// ("E2E <stamp> Bin", a random mobile), made through the API; the screens are checked.
import { test, expect, USERS, ROHINI, api, mobile, stamp } from "./epcrm.js";

const search = async (page, term) => {
  const box = page.locator("main").getByRole("textbox", { name: "Search" }); // the table search, open by default
  await box.fill(term);
};

test("9. Customers bin: Super deletes, finds it under Show deleted, a mobile clash refuses restore in plain words, then deletes forever", async ({ as, problems }) => {
  problems.allow(/409 \/api\/customers\/restoreCustomer/);
  problems.allow(/status of 409/);
  const name = `E2E ${stamp()} Bin`;
  const mob = mobile();
  const a = (await api(USERS.super, "/api/customers/saveCustomer", { Id: 0, Name: name, Mobile: mob, BranchId: ROHINI })).body.data.Id;

  const page = await as(USERS.super);
  await page.goto("support/customers");
  await search(page, name);
  await page.getByTestId(`delete-customer-${a}`).click();
  await page.getByRole("button", { name: /^Delete$/ }).click();
  await expect(page.getByText("Customer moved to the recycle bin")).toBeVisible();
  await expect(page.getByTestId(`delete-customer-${a}`)).toHaveCount(0);

  // Someone else now holds the number in that office: restore must say so.
  const b = (await api(USERS.super, "/api/customers/saveCustomer", { Id: 0, Name: `${name} B`, Mobile: mob, BranchId: ROHINI })).body.data.Id;
  await page.getByText("Show deleted", { exact: true }).click();
  await page.getByTestId(`restore-customer-${a}`).click();
  await expect(page.getByText("Another customer in this office now has this mobile number")).toBeVisible();

  await page.getByTestId(`purge-customer-${a}`).click();
  await expect(page.getByRole("dialog")).toContainText("cannot be undone");
  await page.getByRole("button", { name: /^Delete forever$/ }).click();
  await expect(page.getByText("Customer deleted forever")).toBeVisible();
  await expect(page.getByTestId(`purge-customer-${a}`)).toHaveCount(0);

  await api(USERS.super, "/api/customers/deleteCustomer", { Id: b });
  await api(USERS.super, "/api/customers/purgeCustomer", { Id: b });
});

test("10. Audit log: Super filters to sign-ins; a store manager has no bin controls and no Audit log", async ({ as }) => {
  const page = await as(USERS.super);
  await page.goto("audit-log");
  await expect(page.locator("main tbody tr td:nth-child(3)").first()).toBeVisible();
  await page.getByTestId("audit-action-input").click();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/audit/fetch")),
    page.getByRole("option", { name: "Signed in", exact: true }).click(),
  ]);
  await expect(page.locator("main tbody tr td:nth-child(3)").first()).toHaveText("Signed in");
  const whats = await page.locator("main tbody tr td:nth-child(3)").allInnerTexts();
  expect(new Set(whats.map((w) => w.trim()))).toEqual(new Set(["Signed in"]));

  const mgr = await as(USERS.mgr);
  await mgr.goto("support/customers");
  await expect(mgr.locator("main tbody tr").first()).toBeVisible();
  await expect(mgr.getByText("Show deleted", { exact: true })).toHaveCount(0);
  await expect(mgr.locator("[data-testid^=delete-customer-]")).toHaveCount(0);
  await expect(mgr.getByText("Audit log", { exact: true })).toHaveCount(0);
});
