// e2e/epcrm/epcrm.js — helpers for the EPCRM shop-floor run.
//
// Guard: the web must be localhost:8080 and the sign-in screen must name
// localhost:5002 (the brand panel shows the API host the company code bound to)
// with the stored API base exactly http://localhost:5002 — checked before a
// password is typed. The shared password is EPCRM_PASSWORD in the git-ignored
// backend/.env.live, read here at run time, typed into the form, never printed.
//
// Every test signs people in with `as(user)`; console errors and failed /api
// calls on those pages fail the test unless the test allowed them (`allow`).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
export const API = "http://localhost:5002";
export const WEB_URL = "http://localhost:8080/prdcrm/";
export const COMPANY_CODE = "EPCRM";
export const USERS = { super: "Super", mgr: "rohini.mgr", sales: "rohini.sales1", callcentre: "callcentre" };
export const ROHINI = 25;

/** EPCRM_PASSWORD from backend/.env.live. Returned, never logged. */
export function password() {
  const file = path.join(here, "..", "..", "..", "backend", ".env.live");
  if (!fs.existsSync(file)) throw new Error("E2E refused: backend/.env.live is missing.");
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith("EPCRM_PASSWORD="));
  const value = line?.slice("EPCRM_PASSWORD=".length).trim().replace(/^(['"])(.*)\1$/, "$2");
  if (!value) throw new Error("E2E refused: EPCRM_PASSWORD is not set in backend/.env.live.");
  return value;
}

/** Throws unless the page is the local web bound to the local :5002 backend. */
export async function checkTarget(page) {
  const web = new URL(page.url());
  if (!["localhost", "127.0.0.1"].includes(web.hostname) || web.port !== "8080") throw new Error(`E2E refused: the web is at ${web.origin}.`);
  await expect(page.locator("body")).toContainText("localhost:5002", { timeout: 10_000 }).catch(() => {
    throw new Error("E2E refused: the sign-in screen does not name localhost:5002.");
  });
  const apiBase = await page.evaluate(() => JSON.parse(localStorage.getItem("auth-storage-eCRM") ?? "{}")?.state?.API_BASE_URL);
  if (String(apiBase ?? "").replace(/\/+$/, "") !== API) throw new Error(`E2E refused: the API base is ${apiBase ?? "unset"}, not ${API}.`);
}

/** Sign in through the real screen: company code (or the stored one), then the user. */
export async function signInPage(page, user) {
  await page.goto("login");
  const code = page.locator("input[name=compCode]");
  await code.or(page.locator("input[name=password]")).first().waitFor();
  if (await code.isVisible()) {
    await code.fill(COMPANY_CODE);
    await page.getByRole("button", { name: "Continue" }).click();
  } else {
    await expect(page.getByRole("button", { name: /Switch company/ })).toBeVisible();
  }
  await expect(page.locator("input[name=password]")).toBeVisible();
  await checkTarget(page); // throws: no password is typed for a wrong target
  await page.locator("input[name=identifier]").fill(user);
  await page.locator("input[name=password]").fill(password());
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
  const notice = page.getByTestId("presence-notice");
  if (await notice.waitFor({ timeout: 2500 }).then(() => true, () => false)) await page.getByRole("button", { name: "OK" }).click();
}

/** API sign-in, only for reading what the screens are checked against. */
const tokens = {};
export async function api(user, route, body = {}) {
  if (!tokens[user]) {
    const r = await fetch(`${API}/api/auth/loginUser`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: password() }) });
    const j = await r.json().catch(() => ({}));
    if (!j?.data?.token) throw new Error(`API sign-in failed for ${user}: ${r.status}`);
    tokens[user] = j.data.token;
  }
  const r = await fetch(API + route, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens[user]}` }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  problems: async ({}, use) => {
    const list = [];
    const allowed = [];
    list.allow = (re) => allowed.push(re);
    await use(list);
    const left = list.filter((p) => !allowed.some((re) => re.test(p)));
    expect(left, "console errors / failed /api calls").toEqual([]);
  },
  as: async ({ browser, problems }, use) => {
    const contexts = [];
    await use(async (user) => {
      const ctx = await browser.newContext({ baseURL: WEB_URL, viewport: { width: 1600, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] });
      contexts.push(ctx);
      const page = await ctx.newPage();
      page.on("console", (m) => { if (m.type() === "error") problems.push(`[${user}] console: ${m.text()}`); });
      page.on("pageerror", (e) => problems.push(`[${user}] pageerror: ${e.message}`));
      page.on("response", (r) => {
        if (r.url().startsWith(`${API}/api/`) && r.status() >= 400) problems.push(`[${user}] ${r.status()} ${new URL(r.url()).pathname}`);
      });
      page.on("requestfailed", (r) => {
        // net::ERR_ABORTED = the browser cancelled an in-flight call because the page navigated away — not a failure.
        if (r.url().startsWith(`${API}/api/`) && r.failure()?.errorText !== "net::ERR_ABORTED") problems.push(`[${user}] failed ${new URL(r.url()).pathname}: ${r.failure()?.errorText}`);
      });
      await signInPage(page, user);
      return page;
    });
    for (const c of contexts) await c.close();
  },
});
export { expect };

export const stamp = () => new Date().toISOString().slice(5, 19).replace(/[-:T]/g, "");
export const mobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

/** A real mouse click in the middle of an element (MUI Autocomplete swallows locator.click). */
export async function mouseClick(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  if (!b) throw new Error("no box to click");
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

/** Pick an option in a ui/Combobox (data-testid `<id>-input`), typing `type` first if given. */
export async function pick(page, testId, name, type) {
  const input = page.getByTestId(`${testId}-input`);
  await mouseClick(page, input);
  if (type) await page.keyboard.type(type);
  await page.getByRole("option", { name }).first().click();
}

/** The cell texts of every body row of a plain <table> under `scope`. */
export const tableRows = (scope) => scope.locator("tbody tr").evaluateAll((trs) =>
  trs.map((tr) => ({ id: tr.dataset.testid, cells: [...tr.querySelectorAll("td")].map((td) => td.innerText.trim()) })));

/** "1,234" / "₹1,234" / "3 ▲ 10%" → 1234; "—" → 0. */
export const num = (text) => {
  const m = String(text).replace(/[₹,]/g, "").match(/^-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : 0;
};
