// Staff commission (168) and PIN routing (169) on EPCRM. Sales are this run's own
// ("T45 <stamp>", random mobile and bill); seeded rows are never edited.
import { randomUUID } from "node:crypto";
import { test, expect, USERS, ROHINI, api, mobile, mouseClick, pick, stamp } from "./epcrm.js";

const MODEL = { id: 9, incentive: 200 }; // UA43F5600FUXXL, Incentive ₹200
const inr = (n) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2 }).format(n);

async function sale(bill) {
  const r = await api(USERS.sales, "/api/walkins/save", {
    Id: 0, BranchId: ROHINI, Mobile: mobile(), Name: `T45 ${stamp()} Sale`, Pincode: "110085",
    Outcome: "purchased", ProductId: MODEL.id, BillAmount: bill, BillNo: `T45-${stamp()}`, ClientKey: randomUUID(),
  });
  expect(r.status, r.body?.message).toBe(200);
  return r.body.data.Id;
}
const staffRow = async (walkInId) =>
  (await api(USERS.super, "/api/partners/fetchCommissions", { PayeeKind: "staff" })).body.data.commissions.find((c) => c.WalkInId === walkInId);

test("F4. A showroom sale earns the salesperson one staff row; Super pays it from Commissions > Staff", async ({ as }) => {
  const bill = 300000 + Math.floor(Math.random() * 99999);
  const walkInId = await sale(bill);
  const row = await staffRow(walkInId);
  expect(row).toMatchObject({ Status: "earned", Amount: MODEL.incentive, CommValue: MODEL.incentive, BaseValue: bill, PayeeName: "Rohini Sales 1" });

  const page = await as(USERS.super);
  await page.goto("sales/partners?tab=commissions");
  await page.getByTestId("commission-payee").getByRole("tab", { name: "Staff" }).click();
  const heads = await page.locator("main thead th").allInnerTexts();
  expect(heads.map((h) => h.replace(/\d+$/, "").trim().toLowerCase()).filter(Boolean).slice(0, 2)).toEqual(["salesperson", "sold on"]);
  await page.getByTestId("commission-tabs").getByRole("tab", { name: "Earned" }).click();
  await pick(page, "commission-person", /^Rohini Sales 1$/, "Rohini Sales 1");
  const tr = page.locator("main tbody tr").filter({ hasText: `₹${inr(bill)}` });
  await expect(tr).toHaveCount(1);
  await expect(tr).toContainText("EP Rohini");
  await tr.getByRole("checkbox").check();
  await page.getByTestId("bulk-due-btn").click();
  await expect.poll(async () => (await staffRow(walkInId)).Status).toBe("due");

  await page.getByTestId("commission-tabs").getByRole("tab", { name: "Ready to pay" }).click();
  const dueTr = page.locator("main tbody tr").filter({ hasText: `₹${inr(bill)}` });
  await dueTr.getByRole("checkbox").check();
  await page.getByTestId("bulk-paid-btn").click();
  await page.getByTestId("paid-ref").locator("input").or(page.locator("input[data-testid=paid-ref]")).first().fill(`T45-${stamp()}`);
  await page.getByTestId("mark-paid-submit").click();
  await expect.poll(async () => (await staffRow(walkInId)).Status).toBe("paid");
});

test("F4. A salesperson sees only their own commission at My commissions; no Commissions tab on Partners", async ({ as }) => {
  await sale(250000 + Math.floor(Math.random() * 9999));
  const mine = (await api(USERS.sales, "/api/partners/fetchMyCommissions", {})).body.data.commissions;
  expect(mine.length).toBeGreaterThan(0);
  expect(mine.every((c) => c.PayeeName === "Rohini Sales 1")).toBe(true);
  const total = mine.filter((c) => c.Status !== "cancelled" && !c.Reverted).reduce((s, c) => s + Number(c.Amount), 0);
  expect((await api(USERS.sales, "/api/partners/fetchCommissions", { PayeeKind: "staff" })).status).toBe(403);

  const page = await as(USERS.sales);
  await page.goto("sales/commissions");
  await expect(page.getByTestId("mine-total")).toHaveText(`Total: ₹${inr(total)}`);
  await expect(page.locator("main tbody").getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByTestId("bulk-paid-btn")).toHaveCount(0);
  await page.goto("sales/partners?tab=commissions");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("tab", { name: "Commissions" })).toHaveCount(0);
  // the problems fixture fails the test on any 403 from a tab they cannot use
});

test("F5. The PIN suggests the nearest showroom on the customer form (Use sets the office) and the lead form (Send to <store>, 177)", async ({ as }) => {
  const page = await as(USERS.super);
  await page.goto("support/customers");
  await page.getByTestId("new-customer-btn").click();
  await page.getByTestId("customer-Pincode").fill("110034");
  const hint = page.getByTestId("customer-pin-hint");
  await expect(hint).toContainText("Nearest showroom: EP Pitampura - Vaishali (same PIN)");
  await expect(hint).toContainText("km from it");
  await page.getByTestId("customer-pin-hint-use").click();
  await expect(page.getByTestId("customer-BranchId-input")).toHaveValue("EP Pitampura - Vaishali");
  await expect(page.getByTestId("customer-pin-hint-use")).toHaveCount(0);
  await page.keyboard.press("Escape");

  const sales = await as(USERS.sales);
  await sales.goto("sales/leads");
  await sales.getByTestId("new-lead-btn").click();
  await sales.getByTestId("lead-pincode").fill("110085");
  await expect(sales.getByTestId("lead-pin-hint")).toContainText("Nearest showroom: EP Rohini (same PIN)");
  // 177: one click sends the lead to that showroom (nothing is routed by itself); Undo puts it back.
  await expect(sales.getByTestId("lead-pin-hint-use")).toHaveText("Send to EP Rohini");
  await sales.getByTestId("lead-pin-hint-use").click();
  await expect(sales.getByTestId("lead-send-to")).toContainText("Goes to EP Rohini");
  await expect(sales.getByTestId("lead-pin-hint-use")).toHaveCount(0);
  await sales.getByTestId("lead-send-to-undo").click();
  await expect(sales.getByTestId("lead-send-to")).toHaveCount(0);
  await expect(sales.getByTestId("lead-pin-hint-use")).toHaveText("Send to EP Rohini");
});

test("F5b. Send to <store> with an owner from another office leaves the lead unassigned at that store; Assign to lists only its people (open-items fix)", async ({ as }) => {
  const page = await as(USERS.super);
  await page.goto("sales/leads");
  await page.getByTestId("new-lead-btn").click();
  const m = mobile();
  await page.getByTestId("lead-name").fill(`OF ${stamp()} Send`);
  await page.getByTestId("lead-mobile").fill(m);
  await pick(page, "lead-owner", /^Super/, "Super");
  await page.getByTestId("lead-pincode").fill("110085");
  await page.getByTestId("lead-pin-hint-use").click();
  await expect(page.getByTestId("lead-send-to")).toContainText("Goes to EP Rohini · unassigned there");
  await expect(page.getByTestId("lead-owner-input")).toHaveValue("");
  await mouseClick(page, page.getByTestId("lead-owner-input"));
  const offices = await page.locator('[data-testid^="assignee-option-"]').allInnerTexts();
  expect(offices.length).toBeGreaterThan(0);
  for (const o of offices) expect(o).toContain("EP Rohini");
  await page.keyboard.press("Escape");
  await page.getByTestId("lead-create-submit").click();
  const find = async () => (await api(USERS.super, "/api/leads/fetchLeads", { SearchTerm: m, PageSize: 5 })).body.data.leads.find((l) => l.MobileNo === m);
  await expect.poll(find, { timeout: 10000 }).toBeTruthy();
  const lead = await find();
  expect(Number(lead.BranchId)).toBe(ROHINI);
  expect(lead.OwnerId ?? null).toBeNull();
});
