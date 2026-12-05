import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const browser = await chromium.launch({ channel: "chrome", headless: false });
const page = await (await browser.newContext()).newPage();
await page.goto("http://localhost:3000/login");
console.log("Sign in with a team account (Administrator or Manager) in the opened window…");
await page.waitForURL((url) => url.pathname === "/", { timeout: 5 * 60_000 });
mkdirSync("e2e/.auth", { recursive: true });
await page.context().storageState({ path: "e2e/.auth/staff.json" });
console.log("Session saved: e2e/.auth/staff.json");
await browser.close();
