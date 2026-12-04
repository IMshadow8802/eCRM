// Playwright against the local demo copy DemoCRM: the local web (Vite dev, already
// running with VITE_API_BASE_URL=http://localhost:5002) and the local backend on
// :5002 (DB DemoCRM). No webServer: the run reuses what is up and never starts or
// stops it. The guard in democrm.js refuses any other target before a password is
// typed. No traces: a trace records what was typed into the password field.
//   DEMOCRM_PASSWORD=… pnpm exec playwright test -c e2e/democrm/playwright.config.js --workers=1
// (or DEMOCRM_PASSWORD= in the git-ignored backend/.env.live; without it every test skips)
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  outputDir: "../../test-results/democrm",
  use: { baseURL: "http://localhost:8080/prdcrm/", screenshot: "only-on-failure", trace: "off", viewport: { width: 1440, height: 900 } },
});
