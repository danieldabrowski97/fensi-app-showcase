import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, addLead } from "./helpers";

for (const path of ["/", "/klienci", "/zadania", "/leady", "/faktury", "/kalendarz", "/dokumenty", "/ustawienia"]) {
  test(`${path} fits on a mobile screen`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
}

test("the magnifier opens search and you can type right away", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Szukaj" }).click();
  await page.keyboard.type("ab");
  await expect(page.getByRole("combobox", { name: "Szukaj" })).toHaveValue("ab");
  await expect(page.getByRole("listbox")).toBeVisible();
});

test("kanban cards do not block touch scrolling (drag after a long press)", async ({ page }) => {
  await page.goto("/zadania");
  const card = page.locator(".cursor-grab").first();
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS("touch-action", "manipulation");
});

test("a very long name without spaces wraps on the lead card", async ({ page }) => {
  const company = `QA_e2e_${Date.now()}_BardzoDlugaNazwaFirmyBezSpacjiKtoraRozjezdzaUklad`;
  await page.goto("/leady");
  await addLead(page, company);
  const card = page.locator(".cursor-grab").filter({ hasText: company });
  const title = card.getByText(company, { exact: true });
  await expect(title).toBeVisible();
  const [titleBox, cardBox] = await Promise.all([title.boundingBox(), card.boundingBox()]);
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
  await page.getByRole("button", { name: `Usuń leada ${company}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(title).toHaveCount(0);
});

test("notifications: the panel fits on a mobile screen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Powiadomienia/ }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
});

test("menu: closes after tapping outside", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Otwórz menu" }).click();
  await expect(page.getByRole("button", { name: "Zamknij menu" })).toBeVisible();
  await page.mouse.click(200, 780);
  await expect(page.getByRole("button", { name: "Otwórz menu" })).toBeVisible();
});

test("nowy post: na telefonie najpierw media, potem „Zapisz post”", async ({ page }) => {
  await page.goto("/kalendarz/nowy");
  await expect(page.getByRole("button", { name: "Zapisz post" })).toBeVisible();
  await expect(page.getByText("Grafika lub wideo")).toBeVisible();
  const media = await page.getByText("Grafika lub wideo").boundingBox();
  const save = await page.getByRole("button", { name: "Zapisz post" }).boundingBox();
  expect(save!.y).toBeGreaterThan(media!.y);
});

test("calendar on mobile: month names in lower case (13 listopada, not 13 Listopada)", async ({ page }) => {
  await page.goto("/kalendarz");
  const days = await page.locator("p.first-letter\\:uppercase").allInnerTexts();
  test.skip(days.length === 0, "brak postów w tym miesiącu");
  for (const day of days) expect(day).toMatch(/^\S+, \d{1,2} [a-ząćęłńóśźż]+$/);
});
