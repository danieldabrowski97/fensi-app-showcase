import { expect, test } from "@playwright/test";
import { chooseOption, expectNoHorizontalScroll, toast, watchCsp, addLead } from "./helpers";

test("the dashboard and every menu item open without errors", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const name of ["Social Media", "Leady", "Klienci", "Zadania", "Kalendarz", "Harmonogram publikacji", "Baza wiedzy", "Dokumenty", "Faktury", "Ustawienia"]) {
    await page.getByRole("navigation").getByRole("link", { name, exact: true }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/Application error|This page could not be found|Nie ma takiej strony|Coś poszło nie tak/)).toHaveCount(0);
  }
});

test("search: phrase → result list → Enter opens the client card", async ({ page }) => {
  await page.goto("/klienci");
  const first = page.locator('a[href^="/klienci/"]').first();
  const name = (await first.innerText()).replace(/^\S{1,2}\s+/, "").trim();
  const search = page.getByRole("combobox", { name: "Szukaj" });
  await search.fill(name.slice(0, 5));
  await expect(page.getByRole("option").filter({ hasText: name }).first()).toBeVisible();
  await page.getByRole("option").filter({ hasText: "Klient" }).first().hover();
  await search.press("Enter");
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  await search.fill("zzqqxx-brak");
  await expect(page.getByText("Brak wyników dla „zzqqxx-brak”.")).toBeVisible();
});

test("invoices: filters change the URL and the list", async ({ page }) => {
  await page.goto("/faktury");
  await expect(page.getByRole("link", { name: /Do opłacenia/ })).toHaveAttribute("aria-current", "page");
  for (const [label, key] of [["Po terminie", "po-terminie"], ["Opłacone", "oplacone"], ["Wszystkie", "wszystkie"]]) {
    await page.getByRole("navigation", { name: "Filtr faktur" }).getByRole("link", { name: new RegExp(label) }).click();
    await expect(page).toHaveURL(new RegExp(`filtr=${key}`));
    await expect(page.getByRole("link", { name: new RegExp(label) })).toHaveAttribute("aria-current", "page");
  }
});

test("lead: add (green toast) and delete with confirmation (blue toast)", async ({ page }) => {
  const company = `QA e2e ${Date.now()}`;
  await page.goto("/leady");
  await addLead(page, company);
  await expect(toast(page, "Dodano leada")).toBeVisible();
  await expect(page.locator(".cursor-grab").getByText(company)).toBeVisible();

  await page.getByRole("button", { name: `Usuń leada ${company}` }).click();
  await page.getByRole("alertdialog", { name: `Usunąć leada ${company}?` }).getByRole("button", { name: "Usuń" }).click();
  await expect(toast(page, `Usunięto leada ${company}`)).toBeVisible();
  await expect(page.getByText(company, { exact: true })).toHaveCount(0);
});

test(`lead: editing details on the card, "Won" creates a client with the lead's data and opens their card`, async ({ page }) => {
  const company = `QA e2e lead ${Date.now()}`;
  await page.goto("/leady");
  await addLead(page, company);
  await expect(toast(page, "Dodano leada")).toBeVisible();
  await page.locator(".cursor-grab").getByRole("link", { name: company }).click();

  const edit = page.getByTestId("lead-edit");
  await edit.getByLabel("Imię i nazwisko").fill("Ola Żółć");
  await edit.getByLabel("Cena pakietu (zł / mies.)").fill("2500.50");
  await edit.getByLabel("Rabat (%)").fill("10");
  await edit.getByLabel("Branża").fill("Gastronomia");
  await edit.getByLabel("Następny krok").fill("Zadzwonić w piątek");
  await edit.getByRole("button", { name: "Zapisz zmiany" }).click();
  await expect(toast(page, "Zapisano leada")).toBeVisible();
  await page.reload();
  await expect(page.getByText("→ Zadzwonić w piątek")).toBeVisible();
  await expect(page.getByText(/2\s500,50\s*zł\/mies\./)).toBeVisible();
  await expect(edit.getByText(/Po rabacie: 2\s250,45\s*zł/)).toBeVisible();
  const history = page.getByTestId("lead-history");
  await expect(history).toContainText("dodał(a) leada");
  await expect(history).toContainText("zmienił(a) rabat: 0% → 10%");
  await history.getByLabel(/Dodaj notatkę/).fill("QA woli kontakt po 15:00");
  await history.getByRole("button", { name: "Dodaj notatkę" }).click();
  await expect(toast(page, "Dodano notatkę")).toBeVisible();
  await expect(history).toContainText("notatka: „QA woli kontakt po 15:00”");

  await page.getByRole("button", { name: "Wygrany: utwórz klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(company);
  await expect(page.getByText("Ola Żółć").first()).toBeVisible();

  await page.goto("/leady");
  await expect(page.getByRole("link", { name: "Karta klienta →" }).first()).toBeVisible();
});

test("leads (Z6): CSV import → list under the board with search → CSV with the same filter → deletion", async ({ page }) => {
  const stamp = Date.now();
  const leadA = `QA import A ${stamp}`, leadB = `QA import B ${stamp}`;
  await page.goto("/leady");
  await page.locator("#lead-import").setInputFiles({
    name: "leady.csv", mimeType: "text/csv",
    buffer: Buffer.from(`Firma;Imię i nazwisko;E-mail;Źródło;Branża\n${leadA};Ola Nowak;delivered+qa-a@resend.dev;Instagram;Gastronomia\n${leadB};Jan;zly-mail;Polecenie;Uroda\n;bez firmy;;;`),
  });
  await expect(toast(page, `Zaimportowano leady: 2 (pominięte wiersze bez firmy: 4)`)).toBeVisible();
  const table = page.getByTestId("lead-table");
  await table.getByLabel("Szukaj").fill(`QA import A ${stamp}`);
  await table.getByRole("button", { name: "Pokaż" }).click();
  await expect(page).toHaveURL(/q=QA/);
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByRole("row").nth(1)).toContainText("Gastronomia");
  const csv = await (await page.request.get(`/leady/csv?q=${encodeURIComponent(leadA)}`)).text();
  expect(csv).toContain(`${leadA};Ola Nowak;delivered+qa-a@resend.dev;;Nowy;Instagram;Gastronomia`);
  expect(csv).not.toContain(leadB);
  for (const name of [leadA, leadB]) {
    await page.getByRole("button", { name: `Usuń leada ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
    await expect(toast(page, `Usunięto leada ${name}`)).toBeVisible();
  }
});

test("lead: a missing required field or only spaces shows a message, nothing saved (Z5)", async ({ page }) => {
  await page.goto("/leady");
  await addLead(page, "   ");
  await expect(toast(page, "Pole „Nazwa firmy” nie może być puste.", "alert")).toBeVisible();
  await page.locator("#nowy-lead").getByLabel("Nazwa firmy").fill("QA bez telefonu");
  await page.locator("#nowy-lead").getByLabel("Telefon").fill("");
  await page.getByRole("button", { name: "Dodaj leada" }).click();
  await expect(toast(page, "Pole „Telefon” nie może być puste.", "alert")).toBeVisible();
  await expect(toast(page, "Dodano leada")).toHaveCount(0);
});

test('"+" button in the header: task form with the cursor in the title field', async ({ page }) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Dodaj zadanie" }).click();
  await expect(page).toHaveURL(/\/zadania#nowe-zadanie$/);
  await expect(page.getByLabel("Tytuł zadania")).toBeFocused();
});

test("client portal preview: banner with a way back to the client card", async ({ page }) => {
  await page.goto("/klienci");
  const href = await page.locator('a[href^="/klienci/"]').first().getAttribute("href");
  await page.goto(href!.replace("/klienci/", "/portal/"));
  await expect(page.getByText("Podgląd: tak ten panel widzi klient.")).toBeVisible();
  await expect(page.getByTestId("portal-agency")).not.toBeEmpty();
  await expect(page.locator('a[href="mailto:kontakt@fensi.media"]')).toHaveCount(0);
  await page.getByRole("link", { name: "← Wróć do karty klienta" }).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
});

test("dashboard at 1280 px: the client table fits in the card (Invoice column visible)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const header = page.getByRole("columnheader", { name: "Faktura" });
  await expect(header).toBeVisible();
  const card = page.locator('[data-slot="card"]').filter({ has: header });
  const [headerBox, cardBox] = await Promise.all([header.boundingBox(), card.boundingBox()]);
  expect(headerBox!.x + headerBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
});

test('the publish button says what it does (not "Published")', async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Opublikowano", exact: true })).toHaveCount(0);
});

test("CSP: logged-in team — no violations on key pages (data, files, realtime, drag and drop)", async ({ page }) => {
  const violations = watchCsp(page);
  for (const path of ["/", "/klienci", "/kalendarz", "/kalendarz/nowy", "/dokumenty", "/faktury", "/cennik", "/szablony", "/inspiracje", "/czas", "/czas/zespol", "/zadania", "/kalendarz-pracy", "/social-media"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  const client = await page.locator("nav").getByRole("link", { name: "Klienci" }).first();
  await client.click();
  const href = (await page.locator('a[href^="/klienci/"]').first().getAttribute("href"))!;
  await page.goto(href.replace("/klienci/", "/portal/"));
  await expect(page.getByText("Podgląd: tak ten panel widzi klient.")).toBeVisible();
  expect(violations).toEqual([]);
});

test("dokumenty (paczka 14): wgrywanie pod przyciskiem, filtr rodzaju i wyszukiwanie, grupy po kliencie", async ({ page }) => {
  await page.goto("/dokumenty");
  const docs = page.getByTestId("documents");
  await expect(docs.getByText(/\d+ plików · /).first()).toBeVisible();
  await expect(page.getByText("Przeciągnij plik tutaj")).toBeHidden();
  await docs.getByText("Wgraj plik").click();
  await expect(page.getByText("Przeciągnij plik tutaj")).toBeVisible();
  await page.getByRole("navigation", { name: "Rodzaj pliku" }).getByRole("link", { name: "Umowa" }).click();
  await expect(page).toHaveURL(/rodzaj=umowa/);
  await page.getByRole("form", { name: "Filtry plików" }).getByLabel("Szukaj", { exact: true }).fill(`nie-ma-takiego-pliku-${Date.now()}`);
  await page.getByRole("form", { name: "Filtry plików" }).getByRole("button", { name: "Pokaż" }).click();
  await expect(page).toHaveURL(/q=nie-ma/);
  await expect(page).toHaveURL(/rodzaj=umowa/);
  await expect(docs.getByText("Żaden plik nie pasuje do filtrów.")).toBeVisible();
  await expect(docs.getByTestId("document-group")).toHaveCount(0);
  await page.getByRole("link", { name: "Wyczyść" }).click();
  await expect(page).toHaveURL(/\/dokumenty$/);
});

test("files: SVG/HTML rejected already in the browser with a clear message (documents and post)", async ({ page }) => {
  const svg = { name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') };
  const pick = async (file: Parameters<import("@playwright/test").Locator["setInputFiles"]>[0], message: string) =>
    expect(async () => {
      await page.locator('input[type="file"]').setInputFiles(file);
      await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15_000 });
  await page.goto("/dokumenty");
  await pick(svg, "Ten typ pliku nie jest obsługiwany");

  await page.goto("/kalendarz/nowy");
  await pick({ name: "strona.html", mimeType: "text/html", buffer: Buffer.from("<script>alert(1)</script>") }, "Do posta dodasz grafikę");
  await expect(page.getByAltText("Podgląd posta")).toHaveCount(0);
});

test('dashboard: "To do today" card with a counter or an empty state', async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("today");
  await expect(card.getByText("Do zrobienia dziś")).toBeVisible();
  await expect(card.getByRole("checkbox").or(card.getByRole("link")).or(card.getByText("Na dziś czysto")).first()).toBeVisible();
});

test("dashboard: Superadmin / Administrator / Manager see their own title", async ({ page }) => {
  await page.goto("/ustawienia");
  const isAdmin = ["Administrator", "Superadmin"].includes(await page.getByTestId("role").innerText());
  const isSuper = (await page.getByRole("navigation").getByRole("link", { name: "Superadmin" }).count()) > 0;
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(isSuper ? "Pulpit Superadmina" : isAdmin ? "Pulpit Admina" : "Pulpit Social Media Managera");
  expect(isSuper || !process.env.CI).toBe(true);
});

test("avatar: upload in Settings → visible in the menu and on calendar cards; removal → initials", async ({ page }) => {
  await page.goto("/ustawienia");
  const png = Buffer.from(await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 300 });
    const ctx = canvas.getContext("2d")!;
    const gradient = ctx.createLinearGradient(0, 0, 400, 300);
    gradient.addColorStop(0, "#7c3aed"); gradient.addColorStop(1, "#f59e0b");
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 400, 300);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  await page.getByLabel("Wybierz zdjęcie profilowe").setInputFiles({ name: "ja.png", mimeType: "image/png", buffer: png });
  await expect(page.getByRole("status").filter({ hasText: "Zapisano zdjęcie profilowe" })).toBeVisible();
  const avatarImg = 'img[src*="/storage/v1/object/public/avatars/"]';
  await expect(page.locator(avatarImg).first()).toBeVisible();
  await expect(page.locator(`aside ${avatarImg}`)).toBeVisible();

  const now = new Date();
  for (const offset of [0, 1]) {
    const month = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    await page.goto(`/kalendarz?m=${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`);
    if (await page.locator(`[data-day] ${avatarImg}`).count()) break;
  }
  await expect(page.locator(`[data-day] ${avatarImg}`).first()).toBeVisible();

  await page.goto("/ustawienia");
  await page.getByRole("button", { name: "Usuń", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Usunięto zdjęcie profilowe" })).toBeVisible();
  await expect(page.locator(`aside ${avatarImg}`)).toHaveCount(0);
});

for (const height of [560, 680, 800]) {
  test(`side menu at ${height} px height: Log out visible and clickable (team and client portal preview)`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height });
    await page.goto("/klienci");
    const href = (await page.locator('a[href^="/klienci/"]').first().getAttribute("href"))!;
    for (const path of ["/", href.replace("/klienci/", "/portal/")]) {
      await page.goto(path);
      const signOut = page.locator("aside").getByRole("button", { name: "Wyloguj" });
      await expect(signOut).toBeInViewport({ ratio: 1 });
      await signOut.click({ trial: true });
      await page.mouse.wheel(0, 2000);
      await expect(signOut).toBeInViewport({ ratio: 1 });
    }
  });
}

test("settings: an Administrator edits agency details, everyone sees e-mail change and account deletion", async ({ page }) => {
  await page.goto("/ustawienia");
  if (["Administrator", "Superadmin"].includes(await page.getByTestId("role").innerText())) {
    await expect(page.getByTestId("agency-settings").getByLabel("Numer konta do przelewów")).toBeVisible();
  }
  const account = page.getByTestId("account-actions");
  await expect(account.getByLabel("Nowy adres e-mail (login)")).toBeVisible();
  await expect(account.getByRole("button", { name: "Usuń moje konto" })).toBeVisible();
});

test("agency wizard: steps 2 and 3 can be skipped, back to the dashboard", async ({ page }) => {
  await page.goto("/onboarding?krok=2");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dane do maili");
  await expect(page.locator('[aria-current="step"]')).toHaveText("2. Dane do maili");
  await page.getByRole("link", { name: "Pomiń" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pierwszy pakiet");
  await page.getByRole("link", { name: "Pomiń" }).click();
  await expect(page).toHaveURL(/\/$/);
});


test("unknown URL and unknown client: Polish 404 page with a way back to the dashboard", async ({ page }) => {
  expect((await page.goto("/nie-ma-takiej-strony"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nie ma takiej strony" })).toBeVisible();
  for (const path of ["/klienci/00000000-0000-0000-0000-000000000000"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Nie ma takiej strony" })).toBeVisible();
  }
  await page.getByRole("link", { name: "Wróć na pulpit" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("client board: link on the card → button on the card and a tile in the client portal → deletion", async ({ page }) => {
  await page.goto("/klienci");
  const href = (await page.locator('a[href^="/klienci/"]').first().getAttribute("href"))!;
  await page.goto(href);
  const form = page.getByTestId("board-form");
  const url = `https://miro.com/app/board/QA-e2e-${Date.now()}=/`;
  await form.getByLabel("Tablica").fill(url);
  await form.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano link do tablicy")).toBeVisible();
  await expect(page.getByTestId("board-link")).toHaveAttribute("href", url);
  await page.goto(href.replace("/klienci/", "/portal/"));
  await expect(page.getByTestId("client-board")).toHaveAttribute("href", url);
  await expect(page.getByTestId("client-board")).toHaveAttribute("target", "_blank");
  await page.goto(href);
  await page.getByTestId("board-form").getByLabel("Tablica").fill("");
  await page.getByTestId("board-form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano link do tablicy")).toBeVisible();
  await expect(page.getByTestId("board-link")).toHaveCount(0);
});

test("S1 social profiles, S5 post copy, S4 feed preview: new client → profiles → post copy → grid", async ({ page }) => {
  const stamp = Date.now();
  const name = `QA e2e Feed ${stamp}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  await page.getByRole("row").filter({ hasText: name }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientUrl = page.url();
  const clientId = clientUrl.split("/").pop()!;

  await page.getByTestId("social-form").getByLabel("Instagram").fill("@qa_e2e_feed");
  await page.getByTestId("social-form").getByLabel("Facebook").fill("https://facebook.com/qa-e2e");
  await page.getByTestId("social-form").getByRole("button", { name: "Zapisz profile" }).click();
  await expect(toast(page, "Zapisano profile social")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("social-form").getByLabel("Instagram")).toHaveValue("@qa_e2e_feed");
  await page.getByTestId("social-form").getByLabel("Facebook").fill("");
  await page.getByTestId("social-form").getByRole("button", { name: "Zapisz profile" }).click();
  await expect(toast(page, "Zapisano profile social")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("social-form").getByLabel("Facebook")).toHaveValue("");

  const title = `QA e2e kopia ${stamp}`;
  const day1 = new Date(Date.now() + 5 * 86_400_000).toLocaleDateString("sv-SE");
  const day2 = new Date(Date.now() + 12 * 86_400_000).toLocaleDateString("sv-SE");
  await page.goto("/kalendarz/nowy");
  await chooseOption(page, "Klient", { value: clientId });
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="publishAt"]').fill(`${day1}T12:00`);
  await page.getByRole("button", { name: "Zapisz post" }).click();
  await expect(page).toHaveURL(/\/kalendarz\?m=/);
  await page.locator('a[href^="/kalendarz/"]').filter({ hasText: title }).first().click();
  await expect(page).toHaveURL(/\/kalendarz\/[0-9a-f-]{36}$/);
  await page.getByLabel("Data publikacji kopii").fill(`${day2}T12:00`);
  await page.getByRole("button", { name: "Dodaj kopię" }).click();
  await expect(toast(page, "Dodano kopię posta jako szkic")).toBeVisible();

  await page.goto(clientUrl);
  await page.getByRole("link", { name: "Podgląd feedu" }).click();
  await expect(page).toHaveURL(/\/feed$/);
  const grid = page.getByTestId("feed-grid");
  await expect(grid.locator("a", { hasText: title })).toHaveCount(2);
  await expect(grid).toContainText("Szkic");
  await expectNoHorizontalScroll(page);
});

test("Administration → Agency look: the brand color applies on other pages, restoring the default", async ({ page }) => {
  const addTask = page.locator("header").getByRole("link", { name: "Dodaj zadanie" });
  const background = () => addTask.evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.goto("/zadania");
  const fensi = await background();
  await page.goto("/admin");
  const restore = async () => {
    await page.goto("/admin");
    const button = page.getByRole("button", { name: "Przywróć domyślny" });
    if (await button.isDisabled()) return;
    await button.click();
    await expect(toast(page, "Przywrócono domyślny kolor")).toBeVisible();
  };
  try {
    const preview = page.getByTestId("brand-preview").locator("button").first();
    const previewBefore = await preview.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.getByRole("button", { name: "Matcha", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Kolor HEX" })).toHaveValue("#5f8a5a");
    await expect.poll(() => preview.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(previewBefore);
    await page.getByRole("button", { name: "Zapisz kolor" }).click();
    await expect(toast(page, "Zapisano kolor marki")).toBeVisible();
    await page.goto("/zadania");
    expect(await background()).not.toBe(fensi);
  } finally {
    await restore();
  }
  await page.goto("/zadania");
  expect(await background()).toBe(fensi);
});

test("My space: dark mode, collapsed menu and task list view apply only to me, back to defaults", async ({ page }) => {
  const save = async () => {
    await page.getByTestId("my-space").getByRole("button", { name: "Zapisz", exact: true }).click();
    await expect(toast(page, "Zapisano Twoją przestrzeń")).toBeVisible();
  };
  await page.goto("/ustawienia");
  const space = page.getByTestId("my-space");
  try {
    await chooseOption(space, "Tryb wyświetlania", "Ciemny");
    await chooseOption(space, "Domyślny widok zadań", "Lista");
    await space.getByLabel("Menu boczne zwinięte do ikon (na komputerze)").check();
    await save();
    await page.goto("/zadania");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.getByRole("tab", { name: "Lista" })).toHaveAttribute("data-state", "active");
    await expect(page.locator("aside")).toHaveAttribute("data-collapsed", "true");
  } finally {
    await page.goto("/ustawienia");
    await chooseOption(space, "Tryb wyświetlania", "Jasny");
    await chooseOption(space, "Domyślny widok zadań", "Tablica (Kanban)");
    await space.getByLabel("Menu boczne zwinięte do ikon (na komputerze)").uncheck();
    await save();
  }
  await page.goto("/zadania");
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});
