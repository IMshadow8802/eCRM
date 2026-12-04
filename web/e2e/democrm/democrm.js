// e2e/democrm/democrm.js — helpers for runs against the local DemoCRM copy.
//
// Guard: the web must be localhost:8080 and, after the company code step, the
// stored API base must be exactly http://localhost:5002 (the dev override) —
// checked before a password is typed. Central has no DemoCRM code, so the code
// step uses TestCRM only to pass Central; the dev override replaces its BaseURL.
// The password is DEMOCRM_PASSWORD (environment, or the git-ignored
// backend/.env.live), typed into the form, never printed; without it the tests skip.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
export const API = "http://localhost:5002";
export const WEB_URL = "http://localhost:8080/prdcrm/";
const COMPANY_CODE = "TestCRM";

export function password() {
  if (process.env.DEMOCRM_PASSWORD) return process.env.DEMOCRM_PASSWORD;
  const file = path.join(here, "..", "..", "..", "backend", ".env.live");
  if (!fs.existsSync(file)) return null;
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith("DEMOCRM_PASSWORD="));
  return line?.slice("DEMOCRM_PASSWORD=".length).trim().replace(/^(['"])(.*)\1$/, "$2") || null;
}

async function signIn(page, user) {
  await page.goto("login");
  const code = page.locator("input[name=compCode]");
  await code.or(page.locator("input[name=password]")).first().waitFor();
  if (await code.isVisible()) {
    await code.fill(COMPANY_CODE);
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await expect(page.locator("input[name=password]")).toBeVisible();
  const web = new URL(page.url());
  if (!["localhost", "127.0.0.1"].includes(web.hostname) || web.port !== "8080") throw new Error(`E2E refused: the web is at ${web.origin}.`);
  const apiBase = await page.evaluate(() => JSON.parse(localStorage.getItem("auth-storage-eCRM") ?? "{}")?.state?.API_BASE_URL);
  if (String(apiBase ?? "").replace(/\/+$/, "") !== API) throw new Error(`E2E refused: the API base is ${apiBase ?? "unset"}, not ${API}.`);
  await page.locator("input[name=identifier]").fill(user);
  await page.locator("input[name=password]").fill(password());
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
  const notice = page.getByTestId("presence-notice");
  if (await notice.waitFor({ timeout: 2500 }).then(() => true, () => false)) await page.getByRole("button", { name: "OK" }).click();
}

/** "1,234" → 1234; "—" → 0. */
export const num = (text) => {
  const m = String(text).replace(/,/g, "").match(/^-?\d+/);
  return m ? Number(m[0]) : 0;
};

export const test = base.extend({
  // Console errors and failed /api calls fail the test unless allowed.
  // eslint-disable-next-line no-empty-pattern
  problems: async ({}, use) => {
    const list = [];
    const allowed = [];
    list.allow = (re) => allowed.push(re);
    await use(list);
    expect(list.filter((p) => !allowed.some((re) => re.test(p))), "console errors / failed /api calls").toEqual([]);
  },
  as: async ({ browser, problems }, use) => {
    test.skip(!password(), "DEMOCRM_PASSWORD is not set");
    const contexts = [];
    await use(async (user) => {
      const ctx = await browser.newContext({ baseURL: WEB_URL, viewport: { width: 1440, height: 900 } });
      contexts.push(ctx);
      const page = await ctx.newPage();
      page.on("console", (m) => { if (m.type() === "error") problems.push(`[${user}] console: ${m.text()}`); });
      page.on("pageerror", (e) => problems.push(`[${user}] pageerror: ${e.message}`));
      page.on("response", (r) => {
        if (r.url().startsWith(`${API}/api/`) && r.status() >= 400) problems.push(`[${user}] ${r.status()} ${new URL(r.url()).pathname}`);
      });
      await signIn(page, user);
      return page;
    });
    for (const c of contexts) await c.close();
  },
});
export { expect };
