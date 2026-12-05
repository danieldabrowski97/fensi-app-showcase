import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

export const STAFF_STATE = "e2e/.auth/staff.json";
const ciLogin = !!process.env.E2E_EMAIL;
const hasStaff = ciLogin || existsSync(STAFF_STATE);
const staffDeps = ciLogin ? ["setup"] : [];

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    channel: "chrome",
    locale: "pl-PL",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "public", testMatch: /public\.spec\.ts/, use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    ...(ciLogin ? [{ name: "setup", testMatch: /auth\.setup\.ts/, use: { channel: "chrome" } }] : []),
    ...(hasStaff
      ? [
          { name: "staff", testMatch: /(staff|features|portal)\.spec\.ts/, dependencies: staffDeps, use: { ...devices["Desktop Chrome"], channel: "chrome", storageState: STAFF_STATE } },
          { name: "staff-mobile", testMatch: /mobile\.spec\.ts/, dependencies: staffDeps, use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, channel: "chrome", storageState: STAFF_STATE } },
          { name: "superadmin", testMatch: /superadmin\.spec\.ts/, dependencies: ["staff", "staff-mobile"], fullyParallel: false, use: { ...devices["Desktop Chrome"], channel: "chrome", storageState: STAFF_STATE } },
        ]
      : []),
  ],
  webServer: {
    command: process.env.CI ? "pnpm --filter web start" : "pnpm --filter web dev", // CI runs the production build: faster and more stable
    url: "http://localhost:3000/login",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
