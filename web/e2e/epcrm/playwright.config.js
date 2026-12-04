// Playwright against the demo client EPCRM: the local web (Vite dev, already
// running with VITE_API_BASE_URL=http://localhost:5002) and the local backend on
// :5002 (DB EPCRM). No webServer: the run reuses what is up and never starts or
// stops it. The guard in epcrm.js refuses any other target before a password is
// typed. No traces: a trace records what was typed into the password field.
//   pnpm exec playwright test -c e2e/epcrm/playwright.config.js --workers=1
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  outputDir: "../../test-results/epcrm",
  use: { baseURL: "http://localhost:8080/prdcrm/", screenshot: "only-on-failure", trace: "off", viewport: { width: 1600, height: 1000 } },
});
