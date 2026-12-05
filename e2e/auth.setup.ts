import { expect, test as setup } from "@playwright/test";
import { STAFF_STATE } from "../playwright.config";

setup("logowanie konta testowego", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(process.env.E2E_EMAIL!);
  await page.getByLabel("Hasło").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Zaloguj" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.context().storageState({ path: STAFF_STATE });
});
