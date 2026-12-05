import { expect, type Locator, type Page } from "@playwright/test";

export async function expectNoHorizontalScroll(page: Page) {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, "szerokość treści większa niż ekran").toBeLessThanOrEqual(width);
}

export const toast = (page: Page, text: string | RegExp, kind: "status" | "alert" = "status") =>
  page.getByRole(kind).filter({ hasText: text });

export function watchCsp(page: Page) {
  const violations: string[] = [];
  page.on("console", (message) => /Content Security Policy|Content-Security-Policy/i.test(message.text()) && violations.push(message.text()));
  return violations;
}

export async function chooseOption(
  scope: Page | Locator,
  label: string | Locator,
  option: string | RegExp | { index: number } | { value: string },
) {
  const page = "page" in scope ? scope.page() : scope;
  const trigger = typeof label === "string" ? scope.getByRole("combobox", { name: label, exact: true }) : label;
  await trigger.click();
  const list = page.getByRole("listbox");
  const item =
    typeof option === "string" || option instanceof RegExp
      ? list.getByRole("option", { name: option, exact: typeof option === "string" })
      : "index" in option
        ? list.getByRole("option").nth(option.index)
        : list.locator(`[data-value="${option.value}"]`);
  await item.click();
  await expect(list).toBeHidden();
}

export async function addLead(page: Page, company: string, name = "QA Osoba") {
  const form = page.locator("#nowy-lead");
  await form.getByLabel("Imię i nazwisko").fill(name);
  await form.getByLabel("Nazwa firmy").fill(company);
  await form.getByLabel(/^E-mail/).fill("delivered+qa-lead@resend.dev");
  await form.getByLabel("Telefon").fill("+48 600 100 200");
  await page.getByRole("button", { name: "Dodaj leada" }).click();
}
