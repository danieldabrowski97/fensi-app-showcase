import { expect, test } from "@playwright/test";
import { chooseOption, toast } from "./helpers";

const firstClientHref = async (page: import("@playwright/test").Page) => {
  await page.goto("/klienci");
  return (await page.locator('a[href^="/klienci/"]').first().getAttribute("href"))!;
};

test("superadmin: editing a mail template (visible on the client card) and restoring the default; trash with restore; audit log; agency details", async ({ page }) => {
  const stamp = Date.now();
  await page.goto("/admin");
  await page.getByRole("link", { name: /Wzory maili do klientów/ }).click();
  await page.getByTestId("templates").getByRole("link", { name: /Przypomnienie o uwagach/ }).click();
  await expect(page).toHaveURL(/\/admin\/maile\/15$/);
  const editor = page.getByTestId("template-editor");
  await editor.getByLabel("Temat").fill(`QA e2e temat ${stamp} [marka]`);
  await editor.getByRole("button", { name: "Zapisz wzór" }).click();
  await expect(toast(page, "Zapisano wzór maila 15")).toBeVisible();
  const href = await firstClientHref(page);
  await page.goto(`${href}?mail=15#mail`);
  const clientName = (await page.locator("h1").first().textContent())!.trim();
  await expect(page.getByTestId("mail-composer").getByLabel("Temat")).toHaveValue(`QA e2e temat ${stamp} ${clientName}`);
  await page.goto("/admin/maile/15");
  await page.getByRole("button", { name: "Przywróć wersję domyślną" }).click();
  await page.getByRole("alertdialog").getByRole("button").first().click();
  await expect(toast(page, "Przywrócono wersję domyślną")).toBeVisible();
  await expect(page.getByTestId("template-editor").getByLabel("Temat")).toHaveValue("Re: [marka] – materiały do akceptacji do [data]");

  const own = `QA własny ${stamp}`;
  await page.goto("/admin/maile");
  await page.getByRole("link", { name: "Dodaj własny wzór" }).click();
  const custom = page.getByTestId("custom-template");
  await custom.getByLabel(/Nazwa wzoru/).fill(own);
  await custom.getByLabel("Temat").fill("QA dla [marka]");
  await custom.getByLabel("Treść").fill("Cześć,\n\nQA treść własnego wzoru.");
  await custom.getByRole("button", { name: "Zapisz wzór" }).click();
  await expect(page).toHaveURL(/\/admin\/maile\/\d{3}$/);
  const ownN = page.url().split("/").pop()!;
  await page.goto(`${href}?mail=${ownN}#mail`);
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByLabel("Temat")).toHaveValue(`QA dla ${clientName}`);
  await expect(composer.getByRole("link", { name: "Dodaj własny wzór" })).toBeVisible();
  await expect(composer.getByRole("combobox", { name: "Nadawca" })).toContainText("Fensi Media (biuro)");
  await composer.getByText("DW / UDW").click();
  await expect(composer.getByLabel("DW (do wiadomości)")).toBeVisible();
  await page.goto(`/admin/maile/${ownN}`);
  await page.getByRole("button", { name: "Usuń wzór" }).click();
  await page.getByRole("alertdialog").getByRole("button").first().click();
  await expect(toast(page, "Usunięto wzór")).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/maile$/);
  await expect(page.getByTestId("templates")).not.toContainText(own);

  const number = `QA/KOSZ/${stamp}`;
  await page.goto(href);
  await page.getByText("Dodaj fakturę", { exact: true }).first().click();
  await page.locator('input[name="number"]').fill(number);
  await page.getByRole("spinbutton", { name: "Kwota (PLN)" }).fill("123");
  await page.getByRole("button", { name: "Dodaj fakturę", exact: true }).click();
  await expect(page.getByText(number)).toBeVisible();
  await chooseOption(page, `Status faktury ${number}`, "Opłacona");
  await expect(toast(page, "Oznaczono fakturę jako opłaconą")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: `Status faktury ${number}`, exact: true })).toContainText("Opłacona");
  await page.getByRole("button", { name: `Usuń fakturę ${number}` }).click();
  await page.getByRole("alertdialog").getByRole("button").first().click();
  await expect(toast(page, "Usunięto fakturę")).toBeVisible();
  await page.goto("/superadmin?t=kosz");
  const row = page.getByTestId("trash").getByRole("listitem").filter({ hasText: number });
  await expect(row).toContainText("zostało 30 dni");
  await row.getByRole("button", { name: "Przywróć" }).click();
  await expect(toast(page, `Przywrócono: Faktura ${number}`)).toBeVisible();
  await page.goto("/faktury?filtr=wszystkie");
  await expect(page.getByText(number)).toBeVisible();
  await page.goto("/superadmin?t=dziennik");
  await expect(page.getByTestId("audit")).toContainText(`przywrócono · faktura: Faktura ${number}`);

  await page.goto("/superadmin?t=ustawienia");
  const settings = page.getByTestId("agency-settings");
  await settings.getByLabel("Numer konta do przelewów").fill("12 3456 7890");
  await settings.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Numer konta musi mieć 26 cyfr", "alert")).toBeVisible();
  const account = String(stamp).padStart(26, "0");
  await settings.getByLabel("Numer konta do przelewów").fill(account);
  await settings.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano dane agencji")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("agency-settings").getByLabel("Numer konta do przelewów")).toHaveValue(account);

  await page.goto("/admin");
  await page.getByRole("combobox", { name: "Rola", exact: true }).click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Administrator", exact: true })).toHaveCount(1);
  await page.keyboard.press("Escape");
});

test("superadmin: work rules (payment term in a new invoice), dashboard announcement, system status", async ({ page }) => {
  await page.goto("/superadmin?t=reguly");
  const rules = page.getByTestId("rules");
  await rules.getByLabel(/Termin płatności faktury/).fill("21");
  await rules.getByRole("button", { name: "Zapisz reguły" }).click();
  await expect(toast(page, "Zapisano reguły pracy")).toBeVisible();
  const href = await firstClientHref(page);
  await page.goto(href);
  await page.getByText("Dodaj fakturę", { exact: true }).first().click();
  const plus21 = new Date(Date.now() + 21 * 86_400_000).toLocaleDateString("sv-SE");
  await expect(page.locator('input[name="dueOn"]')).toHaveValue(plus21);
  await page.goto("/superadmin?t=reguly");
  await page.getByTestId("rules").getByLabel(/Termin płatności faktury/).fill("7");
  await page.getByTestId("rules").getByRole("button", { name: "Zapisz reguły" }).click();
  await expect(toast(page, "Zapisano reguły pracy")).toBeVisible();

  const text = `QA e2e ogłoszenie ${Date.now()}`;
  await page.goto("/superadmin?t=ogloszenie");
  const editor = page.getByTestId("announcement-editor");
  await editor.getByLabel("Treść").fill(text);
  await chooseOption(editor, "Dla kogo", "Zespół");
  await editor.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano ogłoszenie")).toBeVisible();
  await page.goto("/");
  await expect(page.getByTestId("announcement")).toHaveText(text);
  await page.goto("/superadmin?t=ogloszenie");
  await page.getByTestId("announcement-editor").getByLabel("Treść").fill("");
  await page.getByTestId("announcement-editor").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano ogłoszenie")).toBeVisible();
  await page.goto("/");
  await expect(page.getByTestId("announcement")).toHaveCount(0);

  await page.goto("/superadmin?t=stan");
  await expect(page.getByTestId("status")).toContainText("Maile, 24 h (Resend");
  await expect(page.getByTestId("status")).toContainText(/\/ \d+ GB/);
});

test("superadmin: content (questionnaire, checklist), system mail, modules, client data export", async ({ page }) => {
  const stamp = Date.now();
  await page.goto("/superadmin?t=tresci");
  const questionnaire = page.getByLabel("Kwestionariusz startowy", { exact: true });
  const defaultQuestions = await questionnaire.inputValue();
  await questionnaire.fill(`* QA e2e pytanie ${stamp}\nCo jeszcze?`);
  await questionnaire.locator("xpath=ancestor::form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano: Kwestionariusz startowy")).toBeVisible();
  const list = page.getByLabel("Checklista startowa klienta", { exact: true });
  await list.fill(`QA e2e punkt ${stamp}`);
  await list.locator("xpath=ancestor::form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano: Checklista startowa klienta")).toBeVisible();
  const onb = page.getByLabel("Szablon zadań onboardingu", { exact: true });
  await onb.fill("D+2 | Copy | OK\nzła linia");
  await onb.locator("xpath=ancestor::form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, /Linia 2: oczekiwano/, "alert")).toBeVisible();

  const name = `QA e2e Treści ${stamp}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  await page.getByRole("row").filter({ hasText: name }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientId = page.url().split("/").pop()!;
  await page.getByTestId("client-journey").getByRole("button", { name: "Rozpocznij onboarding" }).click();
  await expect(toast(page, /Uruchomiono onboarding/)).toBeVisible();
  await expect(page.getByText(`QA e2e punkt ${stamp}`)).toBeVisible();
  await page.goto(`/portal/${clientId}/kwestionariusz`);
  await expect(page.getByTestId("questionnaire").getByLabel(new RegExp(`QA e2e pytanie ${stamp}`))).toBeVisible();

  await page.goto(`/klienci/${clientId}`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Eksport danych" }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const json = JSON.parse(await (await import("node:fs/promises")).readFile((await download.path())!, "utf8"));
  expect(json.client.name).toBe(name);
  expect(json.tasks.length).toBeGreaterThan(5);

  await page.goto("/superadmin?t=systemowe");
  const reset = page.getByTestId("system-mails").locator("form").nth(2);
  await reset.getByLabel("Temat").fill("QA nowe hasło");
  await reset.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, /Uzupełnij temat i treść/, "alert")).toBeVisible();
  await reset.getByLabel("Treść").fill("Cześć! Kliknij poniżej.");
  await reset.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano: Link do zmiany hasła")).toBeVisible();

  await page.goto("/superadmin?t=reguly");
  await page.getByTestId("rules").getByLabel("Leady (sprzedaż)").uncheck();
  await page.getByTestId("rules").getByRole("button", { name: "Zapisz reguły" }).click();
  await expect(toast(page, "Zapisano reguły pracy")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("navigation").getByRole("link", { name: "Leady" })).toHaveCount(0);
  await page.goto("/leady");
  await expect(page.getByRole("heading", { name: "Nie ma takiej strony" })).toBeVisible();
  await page.goto("/superadmin?t=reguly");
  await page.getByTestId("rules").getByLabel("Leady (sprzedaż)").check();
  await page.getByTestId("rules").getByRole("button", { name: "Zapisz reguły" }).click();
  await expect(toast(page, "Zapisano reguły pracy")).toBeVisible();

  await page.goto("/superadmin?t=tresci");
  await page.getByLabel("Kwestionariusz startowy", { exact: true }).fill(defaultQuestions);
  await page.getByLabel("Kwestionariusz startowy", { exact: true }).locator("xpath=ancestor::form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano: Kwestionariusz startowy")).toBeVisible();
  await page.getByLabel("Checklista startowa klienta", { exact: true }).fill("");
  await page.getByLabel("Checklista startowa klienta", { exact: true }).locator("xpath=ancestor::form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano: Checklista startowa klienta")).toBeVisible();
});

test("every Superadmin tab opens without errors, also on mobile (no horizontal scroll)", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  const tabs = ["tresci", "systemowe", "ustawienia", "reguly", "ogloszenie", "kosz", "dziennik", "stan"];
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of tabs) {
      await page.goto(`/superadmin?t=${tab}`);
      await expect(page.getByRole("heading", { name: "Superadmin", level: 1 })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Sekcje superadmina" }).locator('[aria-current="page"]')).toHaveAttribute("href", `/superadmin?t=${tab}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tab} @${width}px: przewijanie w bok`).toBe(true);
    }
    await page.goto("/admin/maile/15");
    await expect(page.getByTestId("template-editor")).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("F3a: contract template → preview with client data and fields missing from the client card → template deletion", async ({ page }) => {
  const title = `QA umowa ${Date.now()}`;
  await page.goto("/admin");
  await page.getByRole("link", { name: /Wzory umów/ }).click();
  await page.getByRole("link", { name: "Dodaj wzór" }).click();
  const form = page.getByTestId("contract-template");
  await form.getByLabel(/Nazwa/).fill(title);
  await form.getByLabel("Treść").fill("Umowa dla [marka]. Miejscowość: [miejscowość].");
  await form.getByRole("button", { name: "Zapisz wzór" }).click();
  await expect(page).toHaveURL(/\/admin\/umowy\/[0-9a-f-]{36}$/);
  const editUrl = page.url();

  const href = await firstClientHref(page);
  await page.goto(`${href}#umowy`);
  const clientName = (await page.locator("h1").first().textContent())!.trim();
  const picker = page.getByTestId("contracts");
  for (const box of await picker.getByRole("checkbox").all()) await box.uncheck();
  await picker.getByRole("checkbox", { name: title }).check();
  await picker.getByRole("button", { name: "Podgląd umowy" }).click();
  await expect(page.getByTestId("contract-doc")).toHaveText(`Umowa dla ${clientName}. Miejscowość: [miejscowość].`);
  await expect(page.getByTestId("contract-missing")).toContainText("[miejscowość]");
  await expect(page.getByTestId("contract-issue")).toBeVisible();

  await page.goto(editUrl);
  await page.getByRole("button", { name: "Usuń wzór" }).click();
  await page.getByRole("alertdialog").getByRole("button").first().click();
  await expect(toast(page, "Usunięto wzór")).toBeVisible();
  await expect(page.getByTestId("contract-templates")).not.toContainText(title);
});

test("Team: an Administrator enters a job title and skills, they show on the person's card", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Zespół" }).first().click();
  await expect(page).toHaveURL(/\/zespol$/);
  const meRow = page.getByTestId("team-member").filter({ hasText: "(Ty)" });
  const position = meRow.getByRole("textbox", { name: /^Stanowisko/ }), skills = meRow.getByRole("textbox", { name: /^Kompetencje/ });
  const [oldPosition, oldSkills] = [await position.inputValue(), await skills.inputValue()];
  await position.fill("QA stanowisko");
  await skills.fill("QA Canva, QA montaż");
  await meRow.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, /Zapisano:/)).toBeVisible();
  await page.reload();
  await expect(meRow).toContainText("QA stanowisko");
  await expect(meRow.getByText("QA montaż", { exact: true })).toBeVisible();
  await position.fill(oldPosition);
  await skills.fill(oldSkills);
  await meRow.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, /Zapisano:/)).toBeVisible();
});

test("contracts from Pricing: services in Pricing → preview with subject, scope and fee → issuing with the next number → content saved permanently → deletion", async ({ page }) => {
  const stamp = Date.now();
  const once = `QA Content Day ${stamp}`, piece = `QA Rolka ${stamp}`, title = `QA umowa z usług ${stamp}`;

  for (const [name, price, billing, scope] of [[once, "1790", "Jednorazowo (np. Content Day)", "QA punkt A\nQA punkt B"], [piece, "300", "Za sztukę (np. grafika, rolka)", ""]] as const) {
    await page.goto("/cennik#nowy-pakiet");
    const form = page.locator("#nowy-pakiet");
    await form.getByLabel("Nazwa pakietu").fill(name);
    await form.getByLabel("Cena PLN").fill(price);
    await chooseOption(form, "Rozliczenie", billing);
    await form.getByLabel("Co zawiera").fill(scope);
    await form.getByRole("button", { name: "Dodaj pakiet" }).click();
    await expect(toast(page, "Dodano pakiet")).toBeVisible();
  }
  await expect(page.getByTestId("package-card").filter({ hasText: once })).toContainText("jednorazowo");
  await expect(page.getByTestId("package-card").filter({ hasText: piece })).toContainText("/ szt.");

  await page.goto("/admin/umowy/nowy");
  const editor = page.getByTestId("contract-template");
  await editor.getByLabel(/Nazwa/).fill(title);
  await editor.getByLabel("Treść").fill("Umowa nr [numer umowy] dla [marka].\nPrzedmiot:\n[przedmiot]\nZakres:\n[zakres]\nWynagrodzenie:\n[wynagrodzenie]\nRazem: [suma jednorazowa]\nTermin nagrań: [termin nagrań]");
  await editor.getByRole("button", { name: "Zapisz wzór" }).click();
  await expect(page).toHaveURL(/\/admin\/umowy\/[0-9a-f-]{36}$/);
  const editUrl = page.url();

  const href = await firstClientHref(page);
  await page.goto(`${href}#umowy`);
  const clientName = (await page.locator("h1").first().textContent())!.trim();
  const picker = page.getByTestId("contracts");
  for (const box of await picker.getByRole("checkbox").all()) await box.uncheck();
  await picker.getByRole("checkbox", { name: title }).check();
  await picker.getByRole("checkbox", { name: once }).check();
  await picker.getByRole("checkbox", { name: piece }).check();
  await picker.getByLabel(`Ilość: ${piece}`).fill("2");
  await picker.getByLabel("Termin nagrań").fill("QA 7 grudnia, 10:00");
  await picker.getByRole("button", { name: "Podgląd umowy" }).click();
  const preview = page.getByTestId("contract-doc");
  const nbsp = (text: string) => text.replace(/ (?=\d{3} zł)/g, " ");
  await expect(preview).toContainText(`Umowa nr (numer po wystawieniu) dla ${clientName}.`);
  await expect(preview).toContainText(`a) ${once} (jednorazowo)\nb) ${piece} × 2`);
  await expect(preview).toContainText(`${once}:\na) QA punkt A\nb) QA punkt B`);
  await expect(preview).toContainText(nbsp(`1 790 zł – jednorazowo za ${once}`));
  await expect(preview).toContainText(nbsp(`600 zł – ${piece} × 2 (300 zł/szt.)`));
  await expect(preview).toContainText(nbsp("Razem: 2 390 zł"));
  await expect(preview).toContainText("Termin nagrań: QA 7 grudnia, 10:00");
  const previewUrl = page.url();

  const issue = async () => {
    await page.getByTestId("contract-issue").click();
    await expect(page).toHaveURL(/\/umowa\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    const label = (await page.getByTestId("contract-number").textContent())!.match(/Umowa nr (\d+)\/(\d+)\/(\d{4})/)!;
    await expect(page.getByTestId("contract-doc")).toContainText(`Umowa nr ${label[1]}/${label[2]}/${label[3]} dla ${clientName}.`);
    return { url: page.url(), n: Number(label[1]), month: label[2], year: label[3] };
  };
  const first = await issue();
  await page.goto(previewUrl);
  const second = await issue();
  expect(second.n).toBe(first.n + 1);
  expect([second.month, second.year]).toEqual([first.month, first.year]);

  await page.goto(editUrl);
  await page.getByTestId("contract-template").getByLabel("Treść").fill("QA zmieniony wzór");
  await page.getByTestId("contract-template").getByRole("button", { name: "Zapisz wzór" }).click();
  await expect(toast(page, /Zapisano/)).toBeVisible();
  await page.goto(first.url);
  await expect(page.getByTestId("contract-doc")).toContainText(`Umowa nr ${first.n}/${first.month}/${first.year} dla ${clientName}.`);

  await page.goto(`${href}#umowy`);
  for (const contract of [first, second]) await expect(page.getByTestId("issued-contracts")).toContainText(`Nr ${contract.n}/${contract.month}/${contract.year}`);
  for (const contract of [second, first]) {
    await page.goto(contract.url);
    await page.getByRole("button", { name: "Usuń umowę" }).click();
    await page.getByRole("alertdialog").getByRole("button").first().click();
    await expect(page).toHaveURL(new RegExp(`${href}`));
    await expect(page.locator("#umowy")).not.toContainText(`Nr ${contract.n}/${contract.month}/${contract.year}`);
  }
  await page.goto(editUrl);
  await page.getByRole("button", { name: "Usuń wzór" }).click();
  await page.getByRole("alertdialog").getByRole("button").first().click();
  await expect(toast(page, "Usunięto wzór")).toBeVisible();
  await page.goto("/cennik");
  for (const name of [once, piece]) {
    await page.getByRole("button", { name: `Usuń pakiet ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button").first().click();
    await expect(toast(page, `Usunięto pakiet ${name}`)).toBeVisible();
  }
});
