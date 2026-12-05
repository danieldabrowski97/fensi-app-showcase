import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, watchCsp } from "./helpers";

test.describe("without login", () => {
  for (const path of ["/", "/klienci", "/faktury", "/zadania", "/admin", "/ustawienia", "/portal/00000000-0000-0000-0000-000000000000"]) {
    test(`${path} redirects to login`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("heading", { name: "Zaloguj się" })).toBeVisible();
    });
  }

  test("login: fields, links to password reset and sign-up, going back", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("E-mail")).toBeVisible();
    await expect(page.getByLabel("Hasło")).toHaveAttribute("type", "password");
    await page.getByRole("link", { name: "Nie pamiętasz hasła?" }).click();
    await expect(page.getByRole("heading", { name: "Nie pamiętasz hasła?" })).toBeVisible();
    await page.getByRole("link", { name: "Wróć do logowania" }).click();
    await page.getByRole("link", { name: "Załóż konto" }).click();
    await expect(page.getByRole("heading", { name: "Załóż konto" })).toBeVisible();
    await expect(page.getByLabel("Hasło", { exact: true })).toHaveAttribute("type", "password");
    await expect(page.getByLabel("Powtórz hasło")).toHaveAttribute("type", "password");
  });

  test("sign-up: live password requirements, red messages under the fields", async ({ page }) => {
    await page.goto("/login?mode=signup");
    const passwordInput = page.getByLabel("Hasło", { exact: true });
    const pw2 = page.getByLabel("Powtórz hasło");
    await expect(page.getByText("Min. 8 znaków, duża i mała litera, cyfra oraz znak specjalny.")).toBeVisible();
    await passwordInput.fill("abc");
    await expect(page.getByRole("alert").filter({ hasText: "Hasło musi zawierać: co najmniej 8 znaków, dużą literę, cyfrę, znak specjalny" })).toBeVisible();
    await expect(passwordInput).toHaveAttribute("aria-invalid", "true");
    await passwordInput.fill("Bezpieczne1!");
    await expect(passwordInput).toHaveAttribute("aria-invalid", "false");
    await pw2.fill("bezpieczne");
    await expect(page.getByRole("alert").filter({ hasText: "Hasło musi zawierać: dużą literę, cyfrę" })).toBeVisible();
    await pw2.fill("Bezpieczne1?");
    await expect(page.getByRole("alert").filter({ hasText: "Hasła nie są takie same." })).toBeVisible();
    await pw2.fill("Bezpieczne1!");
    await expect(page.getByRole("alert").filter({ hasText: /Hasło musi|Hasła nie są/ })).toHaveCount(0);
  });

  test("sign-up: accepting the Terms and Privacy Policy is required, the documents open without login", async ({ page }) => {
    await page.goto("/login?mode=signup");
    const consent = page.getByRole("checkbox", { name: /Akceptuję Regulamin/ });
    await expect(consent).toHaveAttribute("aria-required", "true");
    await expect(page.getByRole("link", { name: "Regulamin" })).toHaveAttribute("href", "/regulamin");
    await page.goto("/regulamin");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Regulamin Fensi Dashboard");
    await page.goto("/prywatnosc");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Polityka prywatności Fensi Dashboard");
    await expect(page.getByTestId("legal-draft")).toContainText("do weryfikacji przez prawnika");
  });

  test("wrong credentials: message in Polish, without revealing whether the account exists", async ({ page }) => {
    // shortcut: every attempt counts toward the rate limit (5 per e-mail, 20 per IP in 15 min); one attempt per run with a unique e-mail
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(`e2e-${Date.now()}@example.invalid`);
    await page.getByLabel("Hasło").fill("niepoprawne-haslo");
    await page.getByRole("button", { name: "Zaloguj" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Błędne hasło albo e-mail. Sprawdź i spróbuj ponownie." })).toBeVisible();
    await expect(page.getByLabel("Hasło")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("E-mail")).toHaveValue(/^e2e-\d+@example\.invalid$/);
    await expect(page).toHaveURL(/\/login$/);
  });

  test("empty fields: the browser does not submit the form", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Zaloguj" }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.getByLabel("E-mail").evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
  });

  test("mobile 390 px: the login screen fits without horizontal scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    await expectNoHorizontalScroll(page);
  });
});

test("security headers: CSP with nonce, no framing, nosniff, no X-Powered-By", async ({ page }) => {
  const res = (await page.goto("/login"))!;
  const headers = res.headers();
  expect(headers["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["x-powered-by"]).toBeUndefined();
  const again = (await page.request.get("/login")).headers()["content-security-policy"];
  expect(again).not.toBe(headers["content-security-policy"]);
});

test("CSP does not break the login page (scripts run, no violations in the console)", async ({ page }) => {
  const violations = watchCsp(page);
  await page.goto("/login");
  await page.getByRole("link", { name: "Nie pamiętasz hasła?" }).click();
  await expect(page.getByRole("heading", { name: "Nie pamiętasz hasła?" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("CSP does not block the invitation link page (page starts, no violations)", async ({ page }) => {
  const violations = watchCsp(page);
  await page.goto("/auth/accept");
  await expect(page.getByRole("heading", { name: "Coś poszło nie tak" })).toBeVisible();
  await expect(page.getByText("Link jest nieprawidłowy albo wygasł. Poproś o nowy.")).toBeVisible();
  expect(violations).toEqual([]);
});

test('login: "Who we are" panel with a carousel — dots switch the screenshot, links open fensimedia.pl in a new tab', async ({ page }) => {
  await page.goto("/login");
  const panel = page.getByTestId("agency-showcase");
  await expect(panel.getByRole("heading", { name: /Prowadzisz firmę/ })).toBeVisible();
  for (const link of await panel.getByRole("link").all()) {
    await expect(link).toHaveAttribute("href", /^https:\/\/fensimedia\.pl/);
    await expect(link).toHaveAttribute("target", "_blank");
  }
  const dots = panel.getByTestId("carousel-dot");
  await expect(dots).toHaveCount(4);
  await dots.nth(2).click();
  await expect(dots.nth(2)).toHaveAttribute("aria-current", "true");
  await expect(panel.getByText(/Twój zespół od social mediów/)).toBeVisible();
  await page.mouse.move(5, 5);
  await expect(dots.nth(3)).toHaveAttribute("aria-current", "true", { timeout: 6000 });
});
