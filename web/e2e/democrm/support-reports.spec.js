// Support reports (sql/183) on DemoCRM: every number on Team / By category / Ageing
// opens the complaints register on exactly that many rows; a role without
// support_reports sees no Support Reports menu and no report data.
import { test, expect, num } from "./democrm.js";

const REPORTS = [
  ["team", "reports/support/team?preset=any"],
  ["category", "reports/support/category?preset=any"],
  ["category", "reports/support/category?preset=any&line=product"],
  ["ageing", "reports/support/ageing"],
];

test("every summary number opens the register on that many complaints, and the breadcrumb leads back", async ({ as }) => {
  const page = await as("Amit");
  for (const [slug, path] of REPORTS) {
    await page.goto(path);
    const table = page.getByTestId(`support-${slug}-table`);
    await expect(table.locator("a[href*='/reports/support/register']").first()).toBeVisible();
    const links = await table.locator("a[href*='/reports/support/register']").evaluateAll((as) =>
      as.map((a) => ({ href: a.getAttribute("href"), text: a.innerText.trim() })));
    expect(links.length, `${path} has numbers to open`).toBeGreaterThan(0);
    for (const { href, text } of links) {
      await page.goto(href.replace(/^\/prdcrm\//, "").replace(/^\//, ""));
      const strip = page.getByTestId("register-strip");
      await expect(strip.locator("span").nth(1), `${path} → ${href}`).toHaveText(String(num(text)));
      if (href.includes("g=")) await expect(page.getByTestId("drill-chip")).toBeVisible();
    }
    // the last register came from this report: its breadcrumb returns there
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: { team: "Team report", category: "By category", ageing: "Ageing" }[slug] }).click();
    await expect(page).toHaveURL(new RegExp(`/reports/support/${slug}`));
  }
});

test("a support agent without support_reports has no Support Reports menu and gets no report data", async ({ as, problems }) => {
  problems.allow(/403 \/api\/reports\/support/);
  const page = await as("Vivek");
  await page.goto("dashboard");
  await expect(page.getByText("Dashboard").first()).toBeVisible();
  await expect(page.getByText("Support Reports", { exact: true })).toHaveCount(0);
  await page.goto("reports/support/team");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("support-team-table").locator("a[href*='/reports/support/register']")).toHaveCount(0);
});
