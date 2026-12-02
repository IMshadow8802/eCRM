// e2e/epcrm/floorbrand.spec.js — F7 "Need help" on the floor (171) and F8 the
// brand desk on a complaint (172), on the real screens against EPCRM.
// Data it creates is tagged T78. SHOTS=<dir> saves screenshots at 1440×900 and 1280×720.
import { test, expect, api, USERS, ROHINI } from "./epcrm.js";

const SHOTS = process.env.SHOTS;
async function shots(page, name) {
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 900], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${w}.png`, fullPage: false });
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
}

// Close any open ask of the salesperson so the one-per-minute guard does not bite.
async function clearOwn(user) {
  const { body } = await api(user, "/api/floor/fetch");
  for (const a of body.data?.alerts ?? []) if (a.Mine && !a.ResolvedAt) await api(user, "/api/floor/resolve", { Id: a.Id });
}

test("floor help: salesperson asks on the web, the manager's banner shows it live, acknowledge then resolve with a note", async ({ as }) => {
  await clearOwn(USERS.sales);
  const mgr = await as(USERS.mgr);
  await mgr.goto("dashboard");
  const sales = await as(USERS.sales);
  await sales.goto("sales/floor-help");
  await expect(sales.getByText("Floor help").first()).toBeVisible();
  await expect(sales.getByTestId("floor-strip")).toBeVisible();

  await sales.getByTestId("need-help-btn").click();
  await sales.getByTestId("help-send").click();
  await expect(sales.getByTestId("help-error")).toHaveText("Pick what you need help with");
  await sales.getByTestId("help-reason-other").click();
  await sales.getByTestId("help-send").click();
  await expect(sales.getByTestId("help-error")).toHaveText("Say what you need help with");
  await sales.getByTestId("help-reason-price").click();
  const note = `T78 web ${Date.now() % 100000}`;
  await sales.getByLabel("Note").fill(note);
  await shots(sales, "t78-raise-modal");
  await sales.getByTestId("help-send").click();
  await expect(sales.getByText(/your manager has been told/)).toBeVisible();
  const row = sales.getByRole("row").filter({ hasText: note });
  await expect(row).toContainText("Waiting · Manager");
  await expect(sales.getByTestId("floor-banner")).toHaveCount(0); // own ask lives on the board, not the banner

  // the manager's banner appears without a reload (realtime)
  const banner = mgr.getByTestId("floor-banner");
  await expect(banner).toContainText(note, { timeout: 10_000 });
  await expect(banner).toContainText("Help needed");
  await shots(mgr, "t78-mgr-banner");
  const { body } = await api(USERS.mgr, "/api/floor/fetch");
  const alert = body.data.alerts.find((a) => a.Note === note);
  expect(alert.BranchId).toBe(ROHINI);
  await mgr.getByTestId(`floor-banner-${alert.Id}`).getByTestId(`ack-alert-${alert.Id}`).click();
  await expect(banner).toContainText("You are helping");
  await expect(row).toContainText("on it", { timeout: 10_000 }); // raiser's board, live

  await mgr.goto("sales/floor-help");
  const mrow = mgr.getByRole("row").filter({ hasText: note });
  // Actions column first
  await expect(mgr.getByRole("columnheader").first()).toHaveText(/Actions/);
  await shots(mgr, "t78-mgr-board");
  await mrow.getByTestId(`resolve-alert-${alert.Id}`).click();
  await mgr.getByRole("dialog").locator("textarea, input").first().fill("T78 approved 5% off");
  await mgr.getByRole("dialog").getByRole("button", { name: "Resolve" }).click();
  await expect(mrow).toContainText("T78 approved 5% off");
  await expect(mrow).toContainText("Resolved");
  await expect(mgr.getByTestId("floor-banner")).toHaveCount(0);
  await expect(row).toContainText("Resolved", { timeout: 10_000 });
  await shots(sales, "t78-sales-board-resolved");
});

test("floor help: a manager of another showroom sees neither the banner nor the row", async ({ as }) => {
  await clearOwn(USERS.sales);
  await new Promise((r) => setTimeout(r, 61_000)); // one ask per person per minute
  const raised = await api(USERS.sales, "/api/floor/raise", { Reason: "stock", Note: "T78 scope" });
  expect(raised.status).toBe(200);
  const other = await as("rajouri.mgr");
  await other.goto("sales/floor-help");
  await expect(other.getByTestId("floor-strip")).toBeVisible();
  await expect(other.getByText("T78 scope")).toHaveCount(0);
  await expect(other.getByTestId("floor-banner")).toHaveCount(0);
  await api(USERS.sales, "/api/floor/resolve", { Id: raised.body.data.Id });
});

test("brand desk: the card shows brand, desk and the email; Mark sent stamps sent + promise; brand number saves", async ({ as }) => {
  // a T78 complaint on a Samsung model with serial number + purchase date
  const { body: cust } = await api(USERS.mgr, "/api/customers/fetchCustomers", { PageNumber: 1, PageSize: 1 });
  const customer = cust.data.customers[0];
  const fields = (await api(USERS.mgr, "/api/config/fetchCustomFields", { Entity: "ticket" })).body.data;
  const defs = fields?.customFields ?? [];
  const fid = (k) => defs.find((d) => d.FieldKey === k)?.Id;
  const lookups = async () => (await api(USERS.super, "/api/config/fetchLookups", { Kind: "brand" })).body.data.lookups;
  const before = (await lookups()).find((b) => b.Code === "samsung");
  // a T78 desk + promise for the run, put back as it was afterwards (no real desk email is seeded)
  const put = (b, Email, TatHours) => api(USERS.super, "/api/config/saveLookup", { Id: b.Id, Kind: "brand", Value: b.Value, SortOrder: b.SortOrder, TatHours, Email });
  await put(before, "service.t78@samsung.example", 48);
  test.info().annotations.push({ type: "restore", description: "Samsung desk" });
  const samsung = (await lookups()).find((b) => b.Code === "samsung");
  try {
  const saved = await api(USERS.mgr, "/api/tickets/saveTicket", {
    Id: 0, CustomerId: customer.Id, Subject: "T78 e2e no picture", ProductId: 9, Priority: 2,
    CustomJSON: JSON.stringify([{ fieldId: fid("serial_no"), type: "text", value: "SN-T78-E2E" }, { fieldId: fid("purchase_date"), type: "date", value: "2026-11-20" }]),
  });
  expect(saved.status).toBe(200);
  const id = saved.body.data.Id;

  const page = await as(USERS.mgr);
  await page.goto(`support/tickets/${id}`);
  const card = page.getByTestId("ticket-brand-card");
  await expect(card).toContainText("Samsung");
  await expect(card).toContainText(samsung.Email);
  await expect(card).toContainText(`${samsung.TatHours} hours`);
  await card.getByTestId("brand-preview-btn").click();
  const preview = card.getByTestId("brand-email-preview");
  await expect(preview).toContainText(`To: ${samsung.Email}`);
  await expect(preview).toContainText("Serial number: SN-T78-E2E");
  await expect(preview).toContainText(/Purchase date: 20[ -]Nov[ -]2026|20\/11\/2026|20-11-2026/);
  await expect(preview).toContainText(`Customer: ${customer.Name}`);
  await expect(preview).toContainText("UA43F5600FUXXL");
  await shots(page, "t78-brand-card-preview");

  // "Open in mail" navigates to a mailto: href with the same subject and body (seen through CDP, not followed)
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  const nav = new Promise((resolve) => cdp.on("Page.frameRequestedNavigation", (e) => resolve(e.url)));
  await card.getByTestId("brand-mailto").click();
  const href = await nav;
  expect(href.startsWith(`mailto:${samsung.Email}?subject=`)).toBe(true);
  expect(decodeURIComponent(href)).toContain("Serial number: SN-T78-E2E");
  expect(decodeURIComponent(href)).toContain("Purchase date: 20-11-2026");

  await card.getByTestId("brand-mark-sent").click();
  await expect(card.getByTestId("brand-sent-chip")).toBeVisible();
  await expect(card).toContainText("Brand promise by");
  await expect(card.getByTestId("brand-mark-sent")).toHaveCount(0);
  await expect(card.getByTestId("brand-pick")).toHaveCount(0);
  await card.getByLabel("Brand complaint number").fill("SS-T78-E2E");
  await card.getByTestId("brand-ref-save").click();
  await expect(page.getByText("Brand details saved")).toBeVisible();
  const brand = async () => (await api(USERS.mgr, "/api/tickets/fetchTicketBrand", { TicketId: id })).body.data.brand;
  await expect.poll(async () => (await brand()).BrandTicketNo).toBe("SS-T78-E2E");
  const b = await brand();
  expect(new Date(b.BrandDueAt) - new Date(b.BrandSentAt)).toBe(samsung.TatHours * 3600_000);
  await shots(page, "t78-brand-card-sent");
  } finally {
    await put(before, before.Email ?? "", before.TatHours);
  }
});

test("lookups: Brands carry desk email + promise hours; renaming a brand or the Walk-in source in Settings keeps the machine code", async ({ as }) => {
  const kinds = async (Kind) => (await api(USERS.super, "/api/config/fetchLookups", { Kind })).body.data.lookups;
  const samsung = (await kinds("brand")).find((b) => b.Code === "samsung");
  const walkin = (await kinds("lead_source")).find((b) => b.Code === "walkin");
  const restore = () => Promise.all([
    api(USERS.super, "/api/config/saveLookup", { Id: samsung.Id, Kind: "brand", Value: samsung.Value, SortOrder: samsung.SortOrder, TatHours: samsung.TatHours, Email: samsung.Email ?? "" }),
    api(USERS.super, "/api/config/saveLookup", { Id: walkin.Id, Kind: "lead_source", Value: walkin.Value, SortOrder: walkin.SortOrder }),
  ]);
  const page = await as(USERS.super);
  try {
    await page.goto("settings/lookups?kind=brand");
    await page.getByTestId(`master-grid-tile-${samsung.Id}`).locator("button").first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Brand promise (hours)")).toBeVisible();
    await dialog.getByLabel("Value").fill(`${samsung.Value} T78`);
    await dialog.getByLabel("Complaint desk email").fill("not an email");
    await dialog.getByRole("button", { name: /Update/ }).click();
    await expect(dialog.getByText("Enter email addresses separated by commas")).toBeVisible(); // in the form, no request
    await dialog.getByLabel("Complaint desk email").fill("desk.t78@samsung.example");
    await dialog.getByLabel("Brand promise (hours)").fill("36");
    await shots(page, "t78-lookup-brand-edit");
    await dialog.getByRole("button", { name: /Update/ }).click();
    await expect(dialog).toBeHidden();
    const b = (await kinds("brand")).find((x) => x.Id === samsung.Id);
    expect(b).toMatchObject({ Code: "samsung", Value: `${samsung.Value} T78`, Email: "desk.t78@samsung.example", TatHours: 36 });

    await page.goto("settings/lookups?kind=lead_source");
    await page.getByTestId(`master-grid-tile-${walkin.Id}`).locator("button").first().click();
    await page.getByRole("dialog").getByLabel("Value").fill(`${walkin.Value} T78`);
    await page.getByRole("dialog").getByRole("button", { name: /Update/ }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    const w = (await kinds("lead_source")).find((x) => x.Id === walkin.Id);
    expect(w).toMatchObject({ Code: "walkin", Value: `${walkin.Value} T78` });
  } finally {
    await restore();
  }
});
