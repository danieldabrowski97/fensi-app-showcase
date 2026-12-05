import { expect, test } from "@playwright/test";
import { addLead, chooseOption, toast } from "./helpers";

const firstClientHref = async (page: import("@playwright/test").Page) => {
  await page.goto("/klienci");
  return (await page.locator('a[href^="/klienci/"]').first().getAttribute("href"))!;
};

test("Calendar (K1/K2): new meeting → block in the week → details → deletion; a shoot requires a client", async ({ page }) => {
  const title = `QA e2e spotkanie ${Date.now()}`;
  const day = new Date(Date.now() + 8 * 86_400_000).toLocaleDateString("sv-SE");
  await page.goto("/");
  await page.getByRole("navigation").getByRole("link", { name: "Kalendarz", exact: true }).first().click();
  await expect(page).toHaveURL(/\/kalendarz-pracy$/);
  await page.getByRole("link", { name: "Wydarzenie" }).click();
  const formEl = page.getByTestId("event-form");
  await formEl.getByRole("button", { name: "Nagrywka" }).click();
  await formEl.getByLabel(/^Dzień/).fill(day);
  await formEl.getByRole("button", { name: "Zapisz wydarzenie" }).click();
  await expect(toast(page, "Wybierz klienta nagrywki.", "alert")).toBeVisible();
  await formEl.getByRole("button", { name: "Spotkanie" }).click();
  await formEl.getByLabel(/^Tytuł/).fill(title);
  await formEl.getByLabel(/^Od/).fill("10:00");
  await formEl.getByLabel(/^Do/).fill("11:30");
  await formEl.getByRole("button", { name: "Zapisz wydarzenie" }).click();
  await expect(toast(page, "Dodano do kalendarza")).toBeVisible();
  await page.goto(`/kalendarz-pracy?tydzien=${day}`);
  const block = page.getByTestId("calendar-block").filter({ hasText: title });
  await expect(block).toContainText("10:00–11:30");
  await block.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await page.getByRole("button", { name: "Usuń wydarzenie" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(toast(page, "Usunięto wydarzenie")).toBeVisible();
  await page.goto(`/kalendarz-pracy?tydzien=${day}`);
  await expect(page.getByTestId("calendar-block").filter({ hasText: title })).toHaveCount(0);
});

test("Social Media (phase K): brand tiles → brand space → Schedule and Inspirations for that brand only", async ({ page }) => {
  await page.goto("/social-media");
  const card = page.getByTestId("brand-card").first();
  await expect(card).toContainText("Otwórz przestrzeń marki");
  const brand = (await card.locator("span.truncate.font-semibold").textContent())!.trim();
  await card.click();
  await expect(page).toHaveURL(/\/social-media\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("brand-tiles")).toContainText("Do akceptacji klienta");
  const tabs = page.getByRole("navigation", { name: "Przestrzeń marki" });
  await tabs.getByRole("link", { name: "Harmonogram" }).click();
  await expect(page).toHaveURL(/\/kalendarz\?klient=/);
  await expect(page.getByTestId("client-filter")).toContainText(`Tylko: ${brand}`);
  await page.goBack();
  await tabs.getByRole("link", { name: "Inspiracje" }).click();
  await expect(page).toHaveURL(/\/inspiracje\?klient=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inspiracje");
});

test("team notes (Z7): added on the client card, not visible in the client portal, deletion", async ({ page }) => {
  const note = `QA e2e notatka ${Date.now()}: decyzje podejmuje wspólnik`;
  const href = await firstClientHref(page);
  await page.goto(href);
  const notes = page.getByTestId("client-notes");
  await notes.getByLabel("Nowa notatka zespołu").fill(note);
  await notes.getByRole("button", { name: "Dodaj notatkę" }).click();
  await expect(toast(page, "Dodano notatkę")).toBeVisible();
  await expect(notes).toContainText(note);
  await expect(notes).toContainText("Admin E2E");
  await page.goto(href.replace("/klienci/", "/portal/"));
  await expect(page.getByText(note)).toHaveCount(0);
  await page.goto(href);
  const item = notes.getByRole("listitem").filter({ hasText: note });
  await item.getByRole("button", { name: "Usuń notatkę" }).click();
  await item.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(toast(page, "Usunięto notatkę")).toBeVisible();
  await expect(notes.getByText(note)).toHaveCount(0);
});

test("pricing: package → assigned to a client → amount and description suggested in the invoice → deletion", async ({ page }) => {
  const name = `QA e2e ${Date.now()}`;
  await page.goto("/cennik");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Dodaj pakiet" }) });
  await form.getByLabel("Nazwa pakietu").fill(name);
  await form.getByLabel("Cena PLN").fill("1999");
  await form.getByLabel("Co zawiera").fill("8 postów\n2 rolki");
  await form.getByLabel("Publikacji w miesiącu").fill("8");
  await form.getByRole("button", { name: "Dodaj pakiet" }).click();
  await expect(toast(page, "Dodano pakiet")).toBeVisible();
  const card = page.getByTestId("package-card").filter({ hasText: name });
  await expect(card).toContainText(/1\s999\s?zł/);
  await expect(card.getByRole("listitem")).toHaveText(["8 postów", "2 rolki"]);

  const client = await firstClientHref(page);
  await page.goto(client);
  await chooseOption(page, "Pakiet", `${name} · 1\u00a0999 zł/mies.`);
  await page.locator("#client-package").locator("xpath=ancestor::form").getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano pakiet klienta")).toBeVisible();
  await expect(page.getByText(/Abonament 1\s999\s?zł\/mies\./)).toBeVisible();
  await expect(page.getByTestId("content-counter")).toContainText(/\d+ \/ 8/);
  await page.getByText("Dodaj fakturę", { exact: true }).first().click();
  await expect(page.getByRole("spinbutton", { name: "Kwota (PLN)" })).toHaveValue("1999");
  await expect(page.locator('input[name="description"]')).toHaveValue(new RegExp(`^Pakiet ${name} – `));

  await page.goto("/cennik");
  await card.getByRole("button", { name: `Usuń pakiet ${name}` }).click();
  await card.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(toast(page, `Usunięto pakiet ${name}`)).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("period report: presets and custom dates, publications by format", async ({ page }) => {
  const client = await firstClientHref(page);
  await page.goto(client);
  await page.getByRole("link", { name: /Raport za okres/ }).click();
  await expect(page.getByTestId("post-stats")).toContainText("Publikacje według formatu");
  await page.getByRole("link", { name: "Poprzedni tydzień" }).click();
  await expect(page).toHaveURL(/od=\d{4}-\d{2}-\d{2}&do=/);
  await page.getByLabel("Od", { exact: true }).fill("2026-01-05");
  await page.getByLabel("Do", { exact: true }).fill("2026-01-11");
  await page.getByRole("button", { name: "Pokaż" }).click();
  await expect(page.getByTestId("period")).toHaveText("5 sty – 11 sty 2026");
});

test("templates: add → insert with one click in a new post → deletion", async ({ page }) => {
  const name = `QA e2e ${Date.now()}`;
  await page.goto("/szablony");
  await page.getByLabel("Nazwa szablonu").fill(name);
  await page.getByLabel("Treść szablonu").fill("Link w bio ✨\n#qa #e2e");
  await page.getByRole("button", { name: "Dodaj szablon" }).click();
  await expect(toast(page, "Dodano szablon")).toBeVisible();

  await page.goto("/kalendarz/nowy");
  await chooseOption(page, "Klient", { index: 0 });
  await page.locator('textarea[name="caption"]').fill("Nowa usługa!");
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.locator('textarea[name="caption"]')).toHaveValue("Nowa usługa!\n\nLink w bio ✨\n#qa #e2e");
  await expect(toast(page, `Wstawiono szablon „${name}”`)).toBeVisible();

  await page.goto("/szablony");
  const card = page.getByTestId("template-card").filter({ hasText: name });
  await card.getByRole("button", { name: `Usuń szablon ${name}` }).click();
  await card.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(card).toHaveCount(0);
});

test("inspirations: add with tags → filter by tag → deletion", async ({ page }) => {
  const hook = `QA e2e hook ${Date.now()}`;
  const tag = `qa${Date.now()}`;
  await page.goto("/inspiracje");
  const form = page.locator("#nowa-inspiracja");
  await form.getByLabel("Link").fill("https://www.instagram.com/reel/qa-e2e");
  await chooseOption(form, "Platforma", "Instagram");
  await chooseOption(form, "Format", "Rolka");
  await form.getByLabel("Hook").fill(hook);
  await form.getByLabel("Tagi").fill(`#${tag.toUpperCase()}, metamorfoza, ${tag}`);
  await page.getByRole("button", { name: "Dodaj inspirację" }).click();
  await expect(toast(page, "Dodano inspirację")).toBeVisible();

  const card = page.getByTestId("inspiration-card").filter({ hasText: hook });
  await expect(card).toContainText("Instagram");
  await expect(card).toContainText("Rolka");
  await expect(card.getByRole("link", { name: `#${tag}` })).toHaveCount(1);
  await expect(card.getByRole("link", { name: "Otwórz" })).toHaveAttribute("href", "https://www.instagram.com/reel/qa-e2e");

  await card.getByRole("link", { name: `#${tag}` }).click();
  await expect(page).toHaveURL(new RegExp(`tag=${tag}`));
  await expect(page.getByTestId("inspiration-card")).toHaveCount(1);

  await card.getByRole("button", { name: "Usuń inspirację" }).click();
  await card.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(toast(page, "Usunięto inspirację")).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('time tracking (P15): Start and Stop in the bar, manual entry in "My time", deletion', async ({ page }) => {
  const note = `QA e2e licznik ${Date.now()}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Licznik czasu" }).click();
  const start = page.getByTestId("timer-start");
  await start.getByLabel("Notatka do licznika").fill(note);
  await start.getByRole("button", { name: "Start" }).click();
  await expect(toast(page, "Licznik działa")).toBeVisible();
  const running = page.getByTestId("timer-running");
  await expect(running.getByLabel("Czas na liczniku")).toHaveText(/^0:00:\d\d$/);
  await page.goto("/czas");
  await expect(running).toBeVisible();
  await expect(page.getByTestId("time-entry").filter({ hasText: note })).toContainText("trwa");
  await running.getByRole("button", { name: "Zatrzymaj licznik" }).click();
  await expect(toast(page, "Zatrzymano licznik")).toBeVisible();
  await expect(page.getByRole("button", { name: "Licznik czasu" })).toBeVisible();
  const timed = page.getByTestId("time-entry").filter({ hasText: note });
  await expect(timed).toContainText("< 1 min");
  await expect(timed).toContainText("licznik");

  if (new Date().getHours() >= 1) {
    const add = page.getByTestId("time-add");
    await add.getByLabel("Od", { exact: true }).fill("00:10");
    await add.getByLabel("Do", { exact: true }).fill("00:40");
    await add.getByLabel("Notatka").fill(`${note} ręczny`);
    await add.getByRole("button", { name: "Dopisz" }).click();
    await expect(toast(page, "Dopisano czas")).toBeVisible();
    const manual = page.getByTestId("time-entry").filter({ hasText: `${note} ręczny` });
    await expect(manual).toContainText("00:10–00:40");
    await expect(manual).toContainText("30 min");
    await expect(manual).toContainText("ręcznie");

    await page.getByRole("navigation", { name: "Widok czasu" }).getByRole("link", { name: "Zespół" }).click();
    await expect(page.getByTestId("team-totals")).toContainText("Wpisane ręcznie");
    await page.goto("/czas/zespol?sposob=recznie");
    await expect(page.getByTestId("team-totals")).toContainText(/Z licznika\s*—/);
    const csv = await (await page.request.get("/czas/zespol/csv?sposob=recznie")).text();
    expect(csv).toContain(`${note} ręczny`);
    expect(csv.split("\r\n").some((line) => line.endsWith(`;${note}`))).toBe(false);
    await page.goto("/czas");
    await manual.getByRole("button", { name: "Usuń wpis czasu" }).click();
    await manual.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
    await expect(manual).toHaveCount(0);
  }
  await timed.getByRole("button", { name: "Usuń wpis czasu" }).click();
  await timed.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(timed).toHaveCount(0);
});

test("post chat: a team message appears in the thread and in the client portal preview", async ({ page }) => {
  const text = `QA e2e wiadomość ${Date.now()}`;
  const posts = page.locator('a[href^="/kalendarz/"]:not([href^="/kalendarz/nowy"])');
  const now = new Date();
  for (const offset of [0, 1]) {
    const month = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    await page.goto(`/kalendarz?m=${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`);
    if (await posts.count()) break;
  }
  const href = (await posts.first().getAttribute("href"))!;
  await page.goto(href);
  const chat = page.getByTestId("post-chat");
  await chat.getByLabel("Wiadomość", { exact: true }).fill(text);
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(toast(page, "Wysłano wiadomość")).toBeVisible();
  await expect(chat.getByText(text)).toBeVisible();
  await expect(chat.getByText(/^Ty · /).last()).toBeVisible();
  await expect(chat.getByLabel("Wiadomość", { exact: true })).toHaveValue("");

  const postId = href.split("/").pop()!;
  await page.goto(page.url().replace(/\/kalendarz\/.*/, "/kalendarz") + `?m=${(await page.locator('input[type="datetime-local"]').first().inputValue()).slice(0, 7)}`);
  await expect(page.locator(`[data-day] a[href="/kalendarz/${postId}"]`).first().getByLabel(/^Wiadomości: \d+$/)).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Wiadomości" }).first().click();
  const thread = page.getByTestId("thread").filter({ hasText: text });
  await expect(thread).toBeVisible();
  await thread.locator("summary").click();
  await expect(thread.getByTestId("post-chat").getByText(text)).toBeVisible();
  await page.goto(href);

  await chat.getByLabel("Wiadomość", { exact: true }).fill("   ");
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(toast(page, "Pole „Wiadomość” nie może być puste.", "alert")).toBeVisible();
});

test("calendar: dragging a post to another day changes the date (time stays) and it can be unscheduled", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  const chips = page.locator("[data-day] [aria-roledescription='post do przeciągnięcia']");
  const now = new Date();
  for (const offset of [0, 1]) {
    const month = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    await page.goto(`/kalendarz?m=${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`);
    if (await chips.count()) break;
  }
  const chip = chips.first();
  const title = (await chip.getAttribute("title")) ?? (await chip.locator("a").getAttribute("title"))!;
  const from = (await chip.locator("xpath=ancestor::*[@data-day][1]").getAttribute("data-day"))!;
  const hour = await chip.locator("[data-slot=time]").innerText();
  const cells = page.locator("[data-day]");
  const target = (await cells.evaluateAll((els, from) => els.map((element) => (element as HTMLElement).dataset.day!).find((day) => day !== from && !document.querySelector(`[data-day="${day}"] [aria-roledescription]`)), from))!;

  const href = (await chip.locator("a").getAttribute("href"))!;
  const drag = async (to: string) => {
    await page.locator(`[data-day] a[href="${href}"]`).scrollIntoViewIfNeeded();
    const box = (await page.locator(`[data-day] a[href="${href}"]`).boundingBox())!;
    const dest = (await page.locator(`[data-day="${to}"]`).boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 5 });
    await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 15 });
    await page.mouse.up();
    await expect(page.getByRole("status").filter({ hasText: "Przeniesiono" }).last()).toBeVisible();
  };
  await drag(target);
  await expect(page).toHaveURL(/\/kalendarz/);
  await page.reload();
  const moved = page.locator(`[data-day="${target}"] a[href="${href}"]`);
  await expect(moved).toBeVisible();
  await expect(moved.locator("[data-slot=time]")).toHaveText(hour);

  await drag(from);
  await page.reload();
  await expect(page.locator(`[data-day="${from}"] a[href="${href}"]`)).toBeVisible();
  expect(title).toBeTruthy();
});

const due = `${new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv-SE")}T12:00`;

test('tasks: new task assigned to me → "My tasks" with avatar → deletion', async ({ page }) => {
  const title = `QA e2e zadanie ${Date.now()}`;
  await page.goto("/zadania");
  await page.getByLabel("Tytuł zadania").fill(title);
  await expect(page.locator('input[name="assigneeId"]').first()).toHaveValue(/.+/);
  await chooseOption(page, "Typ", "Follow-up");
  await page.getByRole("button", { name: "Dodaj", exact: true }).click();
  await expect(toast(page, "Podaj „Termin do”: bez terminu nie zapiszesz zadania.", "alert")).toBeVisible();
  await page.getByLabel("Termin do (wymagane)").fill(due);
  await page.getByRole("checkbox", { name: "Prywatne" }).check();
  await page.getByRole("button", { name: "Dodaj", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dodano zadanie" })).toBeVisible();
  await page.getByRole("link", { name: /Moje prywatne/ }).click();
  await expect(page).toHaveURL(/filtr=prywatne/);
  await expect(page.locator(".cursor-grab").filter({ hasText: title })).toContainText("Prywatne");

  await page.getByRole("link", { name: /Moje zadania/ }).click();
  await expect(page).toHaveURL(/filtr=moje/);
  const card = page.locator(".cursor-grab").filter({ hasText: title });
  await expect(card).toBeVisible();
  await expect(card.getByRole("img", { name: /^Osoba: / })).toBeVisible();
  await expect(card).toContainText("Follow-up");
  await expect(page.locator(`#task-titles option[value="${title}"]`)).toHaveCount(1);

  await card.getByRole("link", { name: title }).click();
  await page.getByRole("button", { name: "Usuń zadanie" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(page).toHaveURL(/\/zadania$/);
  await expect(page.getByText(title)).toHaveCount(0);
});

test("task boards (K4): new shared board with a color → a task added on the board shows only there", async ({ page }) => {
  const board = `QA tablica ${Date.now()}`;
  const title = `QA e2e na tablicy ${Date.now()}`;
  await page.goto("/zadania");
  await page.getByText("Nowa wspólna tablica").click();
  await page.getByLabel("Nazwa tablicy").fill(board);
  await page.getByRole("radio", { name: "Kolor 3" }).check();
  await page.getByRole("button", { name: "Utwórz tablicę" }).click();
  await expect(page).toHaveURL(/tablica=/);
  await expect(page.getByRole("combobox", { name: "Tablica" })).toHaveText(board);
  await expect(page.getByRole("button", { name: "Kolor 3" })).toHaveAttribute("aria-pressed", "true");

  await page.getByLabel("Tytuł zadania").fill(title);
  await page.getByLabel("Termin do (wymagane)").fill(due);
  await page.getByRole("button", { name: "Dodaj", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dodano zadanie" })).toBeVisible();
  await expect(page.locator(".cursor-grab").filter({ hasText: title })).toBeVisible();
  await chooseOption(page, "Tablica", "Mój prywatny dashboard");
  await expect(page).toHaveURL(/tablica=prywatne/);
  await expect(page.getByText(title)).toHaveCount(0);

  await page.goto("/zadania");
  await page.locator(".cursor-grab").filter({ hasText: title }).getByRole("link", { name: title }).click();
  await page.getByRole("button", { name: "Usuń zadanie" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(page).toHaveURL(/\/zadania$/);
});

test("task: finding a person by last name, editing title and description, new post from the task → linked → unlinked", async ({ page }) => {
  const title = `QA e2e karta ${Date.now()}`;
  await page.goto("/zadania");
  await page.getByLabel("Tytuł zadania").fill(title);
  await page.getByLabel("Termin do (wymagane)").fill(due);
  await page.getByRole("button", { name: "Dodaj", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dodano zadanie" })).toBeVisible();
  await page.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(/\/zadania\/[0-9a-f-]{36}$/);

  await page.getByRole("button", { name: /^Osoba: Admin E2E/ }).click();
  const search = page.getByRole("combobox", { name: "Szukaj osoby po imieniu i nazwisku" });
  await expect(search).toBeFocused();
  const people = page.getByRole("listbox", { name: "Osoba" });
  await search.fill("e2e");
  await expect(people.getByRole("option")).toHaveCount(1);
  await search.fill("nie-ma-takiej-osoby");
  await expect(page.getByText("Nikt nie pasuje do „nie-ma-takiej-osoby”.")).toBeVisible();
  await search.fill("admin");
  await people.getByRole("option", { name: /Admin E2E/ }).click();
  await expect(page.getByRole("button", { name: "Osoba: Admin E2E", exact: true })).toBeVisible();

  await page.getByLabel("Tytuł", { exact: true }).fill(`${title} (edytowane)`);
  await page.getByLabel("Opis", { exact: true }).fill("Brief: rolka 15 s, napisy, logo na końcu.");
  await expect(page.getByRole("status").filter({ hasText: "Masz niezapisane zmiany." })).toBeVisible();
  await chooseOption(page, "Status", "Do akceptacji");
  await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await expect(toast(page, "Wybierz, kto zatwierdza zadanie.", "alert")).toBeVisible();
  await page.getByRole("button", { name: /^Kto zatwierdza: / }).click();
  await page.getByRole("listbox", { name: "Kto zatwierdza" }).getByRole("option", { name: /Admin E2E/ }).click();
  await chooseOption(page.getByTestId("watchers"), "Dodaj obserwującego", /Admin E2E/);
  await expect(page.getByTestId("watchers").getByRole("button", { name: "Usuń obserwującego Admin E2E" })).toBeVisible();
  await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Zapisano zmiany w zadaniu" })).toBeVisible();
  await expect(page).toHaveURL(/\/zadania$/);
  await page.getByRole("link", { name: `${title} (edytowane)` }).first().click();
  await expect(page).toHaveURL(/\/zadania\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Osoba: Admin E2E", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Kto zatwierdza: Admin E2E", exact: true })).toBeVisible();
  await expect(page.getByTestId("watchers")).toContainText("Admin E2E");
  await page.getByRole("tab", { name: "Historia" }).click();
  const history = page.getByTestId("task-history");
  await expect(history).toContainText("zmienił(a) status: Do zrobienia → Do akceptacji");
  await expect(history).toContainText("dodał(a) obserwującego: Admin E2E");
  await page.getByRole("tab", { name: /Czat/ }).click();
  await expect(page.getByLabel("Opis", { exact: true })).toHaveValue("Brief: rolka 15 s, napisy, logo na końcu.");
  const taskUrl = page.url();

  await page.getByRole("link", { name: "Nowy post z tego zadania" }).click();
  await expect(page.getByText(/Z zadania:/)).toBeVisible();
  await expect(page.locator('input[name="title"]')).toHaveValue(`${title} (edytowane)`);
  await chooseOption(page, "Klient", { index: 0 });
  await page.locator('input[name="publishAt"], input[type="datetime-local"]').first().fill("2026-12-20T18:00");
  await page.getByRole("button", { name: "Zapisz post" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dodano post" })).toBeVisible();
  await page.goto(taskUrl);
  const posts = page.getByTestId("task-posts");
  await expect(posts.getByRole("link", { name: `${title} (edytowane)` })).toBeVisible();
  await posts.getByRole("button", { name: /^Odepnij post/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Odpięto post" })).toBeVisible();
  await expect(posts.getByText("Brak powiązanych postów.")).toBeVisible();
});

test("client journey: new client → onboarding with due dates → monthly cycle → stage → questionnaire → How we work", async ({ page }) => {
  const name = `QA e2e Klient ${Date.now()}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Dodano klienta/ })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Umowa i płatność");
  await row.getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientUrl = page.url();
  const journey = page.getByTestId("client-journey");

  await journey.getByLabel("Podpisanie umowy (dzień 0)").fill("2026-11-05");
  await journey.getByRole("button", { name: "Rozpocznij onboarding" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Uruchomiono onboarding" })).toBeVisible();
  await expect(journey).toContainText("zrobione 0/18");
  await expect(journey.locator('[aria-current="step"]')).toContainText("Powitanie");
  await expect(journey).toContainText("dzień nagrywkowy ok. 26 lis");
  await expect(page.getByText("Wypełnić kwestionariusz startowy")).toBeVisible();
  await expect(journey.getByRole("button", { name: "Rozpocznij onboarding" })).toHaveCount(0);

  const chosen = await journey.locator('input[name="month"]').inputValue();
  await journey.getByRole("button", { name: "Dodaj zadania miesiąca" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dodano zadania cyklu miesięcznego" })).toBeVisible();
  await chooseOption(journey, "Miesiąc", { value: chosen });
  await journey.getByRole("button", { name: "Dodaj zadania miesiąca" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Zadania na ten miesiąc już są." })).toBeVisible();

  await chooseOption(journey, "Etap", { value: "start" });
  await journey.locator("form").filter({ has: page.locator('input[name="stage"]') }).getByRole("button", { name: "Zapisz" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Zmieniono etap klienta" })).toBeVisible();
  await expect(journey.locator('[aria-current="step"]')).toContainText("Start");

  const portal = clientUrl.replace("/klienci/", "/portal/");
  await page.goto(`${portal}/kwestionariusz`);
  const questionnaire = page.getByTestId("questionnaire");
  await questionnaire.getByRole("button", { name: "Wyślij do agencji" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Odpowiedz na pytanie" })).toBeVisible();
  await questionnaire.getByLabel(/Co chcesz osiągnąć/).fill("Więcej rezerwacji z Instagrama");
  for (const textarea of await questionnaire.locator("textarea").all()) if (!(await textarea.inputValue())) await textarea.fill("ą".repeat(2000));
  await questionnaire.getByRole("button", { name: "Wyślij do agencji" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Wysłano kwestionariusz do agencji" })).toBeVisible();
  await page.goto(clientUrl);
  await expect(page.getByTestId("questionnaire-answers")).toContainText("Więcej rezerwacji z Instagrama");
  await expect(page.getByTestId("questionnaire-answers")).toContainText("Wysłany");

  await page.goto(`${portal}/start`);
  const welcome = page.getByTestId("welcome-pack");
  await expect(welcome).not.toContainText("Admin E2E");
  await expect(welcome).toContainText("16 lis");
});

test("chat (K5): new team channel from the conversation list → message → Received / Sent filter", async ({ page }) => {
  const name = `qa-e2e-${Date.now()}`;
  const text = `QA e2e kanał ${Date.now()}`;
  await page.goto("/wiadomosci");
  await page.getByTestId("channels").getByRole("link", { name: "Nowy kanał" }).click();
  await expect(page).toHaveURL(/\/wiadomosci\/nowa\?rodzaj=kanal$/);
  await page.getByLabel("Nazwa").fill(name);
  await page.getByRole("button", { name: "Utwórz" }).click();
  await expect(page).toHaveURL(/\/wiadomosci\/kanal\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: `# ${name}` })).toBeVisible();
  await expect(page.getByTestId("channels").getByRole("link", { name: `# ${name}` })).toHaveAttribute("aria-current", "page");

  const chat = page.getByTestId("channel-chat");
  await chat.getByLabel("Wiadomość", { exact: true }).fill(text);
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(toast(page, "Wysłano wiadomość")).toBeVisible();
  await expect(chat.getByText(text)).toBeVisible();
  await page.getByRole("link", { name: "Odebrane" }).click();
  await expect(page).toHaveURL(/pokaz=odebrane/);
  await expect(chat.getByText(text)).toHaveCount(0);
  await page.getByRole("link", { name: "Wysłane" }).click();
  await expect(chat.getByText(text)).toBeVisible();
});

test("communication: team chat, client conversation (visible in the client portal), task chat", async ({ page }) => {
  const stamp = Date.now();
  const send = async (chat: import("@playwright/test").Locator, text: string) => {
    await chat.getByLabel("Wiadomość", { exact: true }).fill(text);
    await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
    await expect(toast(page, "Wysłano wiadomość")).toBeVisible();
    await expect(chat.getByText(text)).toBeVisible();
  };

  await page.goto("/wiadomosci");
  await page.getByTestId("channels").getByRole("link", { name: "# ogólny" }).click();
  await expect(page).toHaveURL(/\/wiadomosci\/zespol$/);
  await send(page.getByTestId("channel-chat"), `QA e2e zespół ${stamp}`);

  const href = await firstClientHref(page);
  await page.goto(href);
  await page.getByRole("link", { name: "Czat z klientem" }).click();
  await expect(page).toHaveURL(/\/wiadomosci\/klient\/[0-9a-f-]{36}$/);
  const text = `QA e2e do klienta ${stamp}`;
  await send(page.getByTestId("channel-chat"), text);
  await page.goto(`${href.replace("/klienci/", "/portal/")}/wiadomosci`);
  await expect(page.getByTestId("channel-chat").getByText(text)).toBeVisible();
  await page.goto("/wiadomosci");
  await expect(page.getByTestId("channels").getByRole("link").filter({ hasText: text })).toBeVisible();

  await page.goto("/zadania");
  await page.locator('a[href^="/zadania/"]').first().click();
  await expect(page).toHaveURL(/\/zadania\/[0-9a-f-]{36}$/);
  const taskChat = page.getByTestId("task-chat");
  await taskChat.getByLabel("Wiadomość", { exact: true }).fill(`QA e2e komentarz ${stamp}`);
  await taskChat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(taskChat.getByText(`QA e2e komentarz ${stamp}`)).toBeVisible();
});

test("client mails: template with autofill, missing fields block sending, template chosen from a link", async ({ page }) => {
  const href = await firstClientHref(page);
  await page.goto(`${href}?mail=15#mail`);
  const composer = page.getByTestId("mail-composer");
  const clientName = (await page.locator("h1").first().textContent())!.trim();
  await expect(composer.locator('input[name="template"]')).toHaveValue("15");
  await expect(composer.getByLabel("Temat")).toHaveValue(`Re: ${clientName} – materiały do akceptacji do [data]`);
  await expect(composer.getByLabel("Treść")).toHaveValue(/\/portal\/[0-9a-f-]{36}\/materialy/);
  await expect(composer.getByRole("status")).toContainText("[data]");
  await expect(composer.getByRole("button", { name: "Wyślij mail" })).toBeDisabled();

  await chooseOption(composer, "Wzór", { value: "" });
  await composer.getByLabel("Temat").fill("QA e2e temat");
  await composer.getByLabel("Treść").fill("QA e2e treść");
  await expect(composer.getByRole("button", { name: "Wyślij mail" })).toBeEnabled();
  await expect(page.getByTestId("mail-history")).toBeVisible();
});

test("approvals and month: numbered batch → client preview → mail 14; shoot day in the calendar; quote", async ({ page }) => {
  const stamp = Date.now();
  const name = `QA e2e Paczka ${stamp}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  await page.getByRole("row").filter({ hasText: name }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientUrl = page.url();
  const clientId = clientUrl.split("/").pop()!;

  const title = `QA e2e rolka ${stamp}`;
  await page.goto("/kalendarz/nowy");
  await chooseOption(page, "Klient", { value: clientId });
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="publishAt"]').fill(`${new Date(Date.now() + 5 * 86_400_000).toLocaleDateString("sv-SE")}T12:00`);
  await page.getByRole("checkbox", { name: "Facebook" }).check();
  await page.getByRole("button", { name: "Zapisz post" }).click();
  await expect(page).toHaveURL(/\/kalendarz\?m=/);
  const month = new URL(page.url()).searchParams.get("m");
  await page.goto(`/kalendarz?m=${month}&platforma=facebook`);
  await expect(page.getByText(title).first()).toBeVisible();
  await page.getByRole("navigation", { name: "Filtr platformy" }).getByRole("link", { name: "TikTok" }).click();
  await expect(page).toHaveURL(/platforma=tiktok/);
  await expect(page.getByText(title)).toHaveCount(0);
  await page.goto(clientUrl);
  const approvals = page.getByTestId("approvals");
  await expect(approvals.getByRole("checkbox", { name: title })).toBeChecked();
  await approvals.getByRole("button", { name: "Wyślij paczkę do akceptacji" }).click();
  await expect(toast(page, "Wysłano paczkę do akceptacji")).toBeVisible();
  await expect(approvals.getByText("Paczka nr 1")).toBeVisible();
  await expect(approvals).toContainText("zaakceptowane 0/1");
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 800 });
  expect((await approvals.getByText("Paczka nr 1").locator("..").boundingBox())!.width).toBeGreaterThanOrEqual(160);
  await page.setViewportSize(desktop);

  await page.goto(`/portal/${clientId}/materialy`);
  const batch = page.getByTestId("batch");
  await expect(batch).toContainText("Paczka nr 1");
  await expect(batch.getByText(`1. ${title}`)).toBeVisible();

  await page.goto(`${clientUrl}?mail=14#mail`);
  const composer = page.getByTestId("mail-composer");
  await expect(composer.getByLabel("Treść")).toHaveValue(new RegExp(`• 1\\. Post: ${title} – publikacja`));
  await expect(composer.getByLabel("Temat")).not.toHaveValue(/\[data\]/);

  const day = new Date(Date.now() + 10 * 86_400_000).toLocaleDateString("sv-SE");
  await page.goto(clientUrl);
  const shoots = page.getByTestId("shoots");
  await shoots.getByLabel("Dzień", { exact: true }).fill(day);
  await shoots.getByLabel("Miejsce", { exact: true }).fill("QA Studio");
  await shoots.getByRole("button", { name: "Zaplanuj", exact: true }).click();
  await expect(toast(page, "Zaplanowano dzień nagrywkowy")).toBeVisible();
  await expect(shoots).toContainText("QA Studio");
  await expect(shoots.getByTestId("shoot-prep")).toContainText("0/6");
  await shoots.getByTestId("shoot-prep").getByLabel("Statyw, światło, mikrofon").check();
  await expect(toast(page, "Odhaczono: Statyw, światło, mikrofon")).toBeVisible();
  await page.reload();
  await expect(shoots.getByTestId("shoot-prep")).toContainText("1/6");
  await shoots.locator("summary", { hasText: "Edytuj plan dnia" }).click();
  const editShoot = shoots.locator("form").filter({ has: page.getByRole("button", { name: "Zapisz plan" }) });
  await editShoot.getByLabel(/Przygotowania zespołu/).fill("QA Bateria\nStatyw, światło, mikrofon");
  await editShoot.getByRole("button", { name: "Zapisz plan" }).click();
  await expect(toast(page, "Zapisano plan dnia")).toBeVisible();
  await page.reload();
  await expect(shoots.getByTestId("shoot-prep")).toContainText("1/2");
  await shoots.locator("summary", { hasText: "Edytuj plan dnia" }).click();
  await editShoot.getByLabel(/Przygotowania zespołu/).fill("QA Bateria");
  await editShoot.getByRole("button", { name: "Zapisz plan" }).click();
  await expect(toast(page, "Zapisano plan dnia")).toBeVisible();
  await page.reload();
  await expect(shoots.getByTestId("shoot-prep")).toContainText("0/1");
  await page.goto(`/kalendarz?m=${day.slice(0, 7)}`);
  await expect(page.locator(`[data-day="${day}"]`).getByTestId("shoot-chip").filter({ hasText: name })).toBeVisible();
  await page.goto(`/portal/${clientId}`);
  await expect(page.getByTestId("next-shoot")).toContainText("QA Studio");

  await page.goto(clientUrl);
  const extra = page.getByTestId("extra-work");
  await extra.getByLabel("Co (poza pakietem)").fill("QA 3 rolki na Black Friday");
  await extra.getByLabel("Kwota netto (zł)").fill("450");
  await extra.getByRole("button", { name: "Wyślij wycenę" }).click();
  await expect(toast(page, "Wysłano wycenę do klienta")).toBeVisible();
  await expect(extra).toContainText("czeka na klienta");
  await page.goto(`/portal/${clientId}/platnosci`);
  await expect(page.getByTestId("extra-work-client")).toContainText("QA 3 rolki na Black Friday");
  await expect(page.getByTestId("extra-work-client")).toContainText("czeka na decyzję");
  await expect(page.getByTestId("invoices-client").getByRole("heading", { name: "Faktury" })).toBeVisible();

  await page.goto("/faktury");
  await expect(page.getByTestId("monthly-invoices")).toContainText("Faktury za miesiąc z pakietów");
});

test("shoot library (P10): a file from a shoot day goes to the library, the “used” mark stays", async ({ page }) => {
  const name = `QA e2e Nagrywki ${Date.now()}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  await page.getByRole("row").filter({ hasText: name }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);

  const shoots = page.getByTestId("shoots");
  await shoots.getByLabel("Dzień", { exact: true }).fill(new Date().toLocaleDateString("sv-SE"));
  await shoots.getByLabel("Od", { exact: true }).fill("00:05");
  await shoots.getByLabel("Do", { exact: true }).fill("00:10");
  await shoots.getByLabel("Miejsce", { exact: true }).fill("QA Studio P10");
  await shoots.getByRole("button", { name: "Zaplanuj", exact: true }).click();
  await expect(toast(page, "Zaplanowano dzień nagrywkowy")).toBeVisible();
  await expect(page.getByTestId("shoot-library")).toContainText("Wgraj materiały");

  await page.reload();
  await expect(async () => {
    await page.locator('input[type="file"]').setInputFiles({ name: "qa-rolka-p10.txt", mimeType: "text/plain", buffer: Buffer.from("QA surowe ujęcie") });
    await expect(page.getByText("qa-rolka-p10.txt")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await chooseOption(page, "Z dnia nagrywek", { index: 1 });
  await page.getByRole("button", { name: "Wyślij plik" }).click();
  await expect(toast(page, "Wysłano plik „qa-rolka-p10.txt”")).toBeVisible();

  const day = page.getByTestId("shoot-library-day");
  await expect(day).toContainText("QA Studio P10");
  await expect(day).toContainText("do wykorzystania: 1");
  await day.getByRole("button", { name: "qa-rolka-p10.txt: wykorzystany" }).click();
  await expect(toast(page, "Wykorzystany: qa-rolka-p10.txt")).toBeVisible();
  await page.reload();
  await expect(day).toContainText("do wykorzystania: 0");
  await expect(day.getByRole("button", { name: "qa-rolka-p10.txt: wykorzystany" })).toHaveAttribute("aria-pressed", "true");
});

test("closing the journey: offboarding with due dates, strategy shared with the client, lead card with sales mails", async ({ page }) => {
  const stamp = Date.now();
  const name = `QA e2e Koniec ${stamp}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  await page.getByRole("row").filter({ hasText: name }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientId = page.url().split("/").pop()!;

  const off = page.getByTestId("offboarding");
  await off.locator("summary").click();
  await off.getByLabel("Data wypowiedzenia").fill("2026-11-27");
  await off.getByLabel(/Koniec umowy/).fill("2026-12-31");
  await off.getByRole("button", { name: "Rozpocznij offboarding" }).click();
  await expect(toast(page, /Uruchomiono offboarding/)).toBeVisible();
  await expect(off).toContainText("Koniec umowy: 31 gru");
  await expect(off).toContainText("zrobione 0/10");
  await expect(page.getByTestId("client-journey").locator('[aria-current="step"]')).toContainText("Zakończenie");

  await page.goto("/strategie");
  await page.getByTestId("strategies").getByRole("link").filter({ hasText: name }).click();
  const form = page.getByTestId("strategy-form");
  await form.getByLabel(/Cele na 3 miesiące/).fill("QA więcej rezerwacji z Instagrama");
  await form.getByLabel(/Wezwania do działania/).fill("QA Umów wizytę w linku w bio");
  for (const textarea of await form.locator("textarea").all()) if (!(await textarea.inputValue())) await textarea.fill("ą".repeat(2500));
  await form.getByRole("button", { name: "Zapisz i udostępnij klientowi" }).click();
  await expect(toast(page, "Zapisano strategię")).toBeVisible();
  await expect(form).toContainText("Udostępniona klientowi");
  await page.goto(`/portal/${clientId}/strategia`);
  await expect(page.getByTestId("strategy-view")).toContainText("QA więcej rezerwacji z Instagrama");
  await expect(page.getByTestId("strategy-view")).toContainText("QA Umów wizytę w linku w bio");

  const company = `QA e2e Lead ${stamp}`;
  await page.goto("/leady");
  await addLead(page, company, "Ola Nowak");
  await expect(toast(page, "Dodano leada")).toBeVisible();
  await page.locator(".cursor-grab").getByRole("link", { name: company }).click();
  await expect(page).toHaveURL(/\/leady\/[0-9a-f-]{36}$/);
  const composer = page.getByTestId("mail-composer");
  await chooseOption(composer, "Wzór", { value: "1" });
  await expect(composer.getByLabel("Treść")).toHaveValue(/^Cześć Ola,/);
  await expect(composer.getByRole("button", { name: "Wyślij mail" })).toBeDisabled();
  await composer.getByRole("combobox", { name: "Wzór" }).click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(7);
  await page.keyboard.press("Escape");
});


test("monthly report: statistics → chart → sharing → report to PDF and in the client portal → mail 21 with numbers", async ({ page }) => {
  const stamp = Date.now();
  const name = `QA e2e Raport ${stamp}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  await page.getByRole("row").filter({ hasText: name }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientId = page.url().split("/").pop()!;

  const editor = page.getByTestId("report-editor");
  const months = editor.getByRole("navigation", { name: "Miesiąc raportu" }).getByRole("link");
  await months.nth(1).click();
  await expect(months.nth(1)).toHaveAttribute("aria-current", "page");
  await page.getByTestId("report-editor").getByLabel("Zasięg", { exact: true }).fill("10000");
  await page.getByTestId("report-editor").getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(toast(page, /Zapisano raport/).last()).toBeVisible();
  await months.nth(2).click();
  await expect(months.nth(2)).toHaveAttribute("aria-current", "page");
  const reportEditor = page.getByTestId("report-editor");
  await reportEditor.getByLabel("Zasięg", { exact: true }).fill("12 000");
  await reportEditor.getByLabel("Obserwujący").fill("2400");
  await reportEditor.getByLabel("Zapisy").fill("40");
  await reportEditor.getByLabel("Budżet (zł)").fill("500");
  await reportEditor.getByLabel("Wyświetlenia reklam").fill("20 000");
  await reportEditor.getByLabel("Kliknięcia").fill("400");
  await reportEditor.getByLabel("Leady").fill("20");
  await reportEditor.getByLabel("TOP 1: publikacja").fill("Rolka: metamorfoza");
  await reportEditor.getByLabel("TOP 1: wynik").fill("12 tys. wyświetleń");
  await reportEditor.getByLabel("TOP 2: publikacja").fill("Karuzela: 5 błędów");
  await reportEditor.getByLabel(/Co z tego wynika/).fill("QA rolki z efektami działają najlepiej.");
  await reportEditor.getByRole("button", { name: "Zapisz i udostępnij klientowi" }).click();
  await expect(toast(page, /Zapisano raport/).last()).toBeVisible();
  await expect(page.getByTestId("report-editor")).toContainText("udostępniony");
  await expect(page.getByTestId("reach-chart")).toBeVisible();

  await page.getByTestId("report-editor").getByRole("link", { name: "Podgląd i PDF" }).click();
  const report = page.getByTestId("report");
  await expect(report.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(report).toContainText("+20%");
  await expect(report).toContainText("Zapisy");
  await expect(report).not.toContainText("Udostępnienia");
  await expect(report.getByTestId("report-top")).toContainText("TOP 2 publikacji");
  const ads = report.getByTestId("report-ads");
  await expect(ads).toContainText("CTR2%");
  await expect(ads).toContainText(/Koszt leada25,00\s*zł/);
  await expect(report.getByTestId("report-top").getByRole("listitem")).toHaveText(["1.Rolka: metamorfoza — 12 tys. wyświetleń", "2.Karuzela: 5 błędów"]);
  await expect(report.getByRole("button", { name: "Drukuj / zapisz jako PDF" })).toBeVisible();

  await page.goto(`/portal/${clientId}/raporty`);
  await expect(page.getByTestId("reports").getByRole("link", { name: "Otwórz / PDF" })).toHaveCount(1);

  await page.goto(`/klienci/${clientId}?mail=21#mail`);
  const body = page.getByTestId("mail-composer").getByLabel("Treść");
  await expect(body).toHaveValue(/Zasięg: 12\s000 \(\+20% względem poprzedniego miesiąca\)/);
  await expect(body).toHaveValue(new RegExp(`/raport/${clientId}/\\d{4}-\\d{2}`));

  await page.goto(`/klienci/${clientId}#konkurencja`);
  const comp = page.getByTestId("competitors");
  await comp.getByLabel("Nazwa konkurenta").fill("QA Studio Ola");
  await comp.getByLabel("Profil konkurenta").fill("@qa.studio.ola");
  await chooseOption(comp, "Platforma konkurenta", "Instagram");
  await comp.getByLabel("Postów tygodniowo", { exact: true }).fill("3");
  await comp.getByRole("button", { name: "Dodaj profil" }).click();
  await expect(toast(page, "Dodano profil konkurencji")).toBeVisible();
  const row = comp.getByTestId("competitor").filter({ hasText: "QA Studio Ola" });
  await expect(row).toContainText("Instagram · @qa.studio.ola");
  await expect(row.getByLabel("QA Studio Ola: postów tygodniowo")).toHaveValue("3");
  await row.getByLabel("QA Studio Ola: postów tygodniowo").fill("5");
  await row.getByRole("button", { name: "Zapisz" }).click();
  await expect(toast(page, "Zapisano: QA Studio Ola")).toBeVisible();
  await page.reload();
  await expect(row.getByLabel("QA Studio Ola: postów tygodniowo")).toHaveValue("5");
  await expect(row).toContainText("sprawdzono");
  await row.getByRole("button", { name: "Usuń QA Studio Ola" }).click();
  await row.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(row).toHaveCount(0);
});

test("first steps by role (P12): a new Manager and a new client see their own lists", async ({ browser }) => {
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret, E2E_EMAIL: adminEmail } = process.env;
  test.skip(!url || !secret || !adminEmail, "wymaga lokalnej bazy z CI (klucz serwisowy)");
  const { createClient } = await import("@supabase/supabase-js");
  const admin = createClient(url!, secret!, { auth: { persistSession: false } });
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
  const owner = users!.users.find((owner) => owner.email === adminEmail)!;
  const { data: membership } = await admin.from("members").select("org_id").eq("user_id", owner.id).limit(1).single();
  const stamp = Date.now();
  const password = "Bezpieczne1!";
  const login = async (email: string) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Hasło").fill(password);
    await page.getByRole("button", { name: "Zaloguj" }).click();
    return { ctx, page };
  };

  const mEmail = `qa-manager-p12-${stamp}@example.test`;
  const mgr = (await admin.auth.admin.createUser({ email: mEmail, password, email_confirm: true, user_metadata: { full_name: "QA Manager P12" } })).data.user!;
  await admin.from("members").insert({ org_id: membership!.org_id, user_id: mgr.id, role: "manager" });
  const managerPage = await login(mEmail);
  await expect(managerPage.page.getByRole("heading", { level: 1 })).toHaveText("Pulpit Social Media Managera");
  const steps = managerPage.page.getByTestId("first-steps");
  await expect(steps).toContainText("Pierwsze kroki · 0/5");
  await expect(steps.getByRole("link", { name: "Dodaj zdjęcie profilowe" })).toHaveAttribute("href", "/ustawienia");
  await expect(steps.getByRole("link", { name: "Zaplanuj pierwszy post w kalendarzu" })).toBeVisible();
  await expect(steps).not.toContainText("Dodaj pakiet do cennika");
  await managerPage.ctx.close();

  const { data: client } = await admin.from("clients").insert({ org_id: membership!.org_id, name: `QA e2e Klientka P12 ${stamp}` }).select("id").single();
  const cEmail = `qa-klientka-p12-${stamp}@example.test`;
  const cli = (await admin.auth.admin.createUser({ email: cEmail, password, email_confirm: true, user_metadata: { full_name: "QA Klientka P12" } })).data.user!;
  await admin.from("members").insert({ org_id: membership!.org_id, user_id: cli.id, role: "client", client_id: client!.id });
  const clientPage = await login(cEmail);
  await expect(clientPage.page).toHaveURL(new RegExp(`/portal/${client!.id}`));
  const portalSteps = clientPage.page.getByTestId("first-steps");
  await expect(portalSteps).toContainText(/Pierwsze kroki · 0\/[34]/);
  await expect(portalSteps.getByRole("link", { name: /Wypełnij kwestionariusz/ })).toHaveAttribute("href", `/portal/${client!.id}/kwestionariusz`);
  await expect(portalSteps.getByRole("link", { name: /Wgraj swoje materiały/ })).toBeVisible();
  await expect(portalSteps).not.toContainText("strategię");
  await clientPage.ctx.close();

  await admin.auth.admin.deleteUser(mgr.id);
  await admin.auth.admin.deleteUser(cli.id);
  await admin.from("clients").delete().eq("id", client!.id);
});

test("client requests (P14): the client submits, the team quotes or rejects, the client sees the outcome", async ({ browser, page }) => {
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret, E2E_EMAIL: adminEmail } = process.env;
  test.skip(!url || !secret || !adminEmail, "wymaga lokalnej bazy z CI (klucz serwisowy)");
  test.setTimeout(60_000);
  const { createClient } = await import("@supabase/supabase-js");
  const admin = createClient(url!, secret!, { auth: { persistSession: false } });
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
  const owner = users!.users.find((owner) => owner.email === adminEmail)!;
  const { data: membership } = await admin.from("members").select("org_id").eq("user_id", owner.id).limit(1).single();
  const stamp = Date.now();
  const { data: client } = await admin.from("clients").insert({ org_id: membership!.org_id, name: `QA e2e Zgłoszenia ${stamp}` }).select("id").single();
  const email = `qa-klientka-p14-${stamp}@example.test`;
  const cli = (await admin.auth.admin.createUser({ email, password: "Bezpieczne1!", email_confirm: true, user_metadata: { full_name: "QA Klientka P14" } })).data.user!;
  await admin.from("members").insert({ org_id: membership!.org_id, user_id: cli.id, role: "client", client_id: client!.id });

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const clientPage = await ctx.newPage();
  await clientPage.goto("/login");
  await clientPage.getByLabel("E-mail").fill(email);
  await clientPage.getByLabel("Hasło").fill("Bezpieczne1!");
  await clientPage.getByRole("button", { name: "Zaloguj" }).click();
  await expect(clientPage).toHaveURL(new RegExp(`/portal/${client!.id}`));
  await clientPage.getByRole("link", { name: "Zgłoszenia" }).click();
  const form = clientPage.getByTestId("request-form");
  for (const [kind, text] of [["Dodatkowa publikacja", "QA dodatkowa rolka na Mikołajki"], ["Zmiana w harmonogramie", "QA przesuńcie post z piątku"]]) {
    await chooseOption(form, "Rodzaj zgłoszenia", kind);
    await form.getByLabel("Opis").fill(text);
    await form.getByRole("button", { name: "Wyślij zgłoszenie" }).click();
    await expect(toast(clientPage, "Wysłano zgłoszenie do agencji").last()).toBeVisible();
    await expect(clientPage.getByTestId("request").filter({ hasText: text })).toContainText("czeka na agencję");
  }

  await page.goto(`/klienci/${client!.id}#zgloszenia`);
  const card = page.locator("#zgloszenia");
  await expect(card).toContainText("do decyzji: 2");
  const first = card.getByTestId("request").filter({ hasText: "QA dodatkowa rolka" });
  await first.locator("summary", { hasText: "Przyjmij z wyceną" }).click();
  await first.getByLabel("Kwota netto (zł)").fill("300");
  await first.getByRole("button", { name: "Wyślij wycenę" }).click();
  await expect(toast(page, "Wysłano wycenę do klienta")).toBeVisible();
  await expect(first).toContainText(/wycena do akceptacji: 300\s*zł/);
  const second = card.getByTestId("request").filter({ hasText: "QA przesuńcie post" });
  await second.locator("summary", { hasText: "Odrzuć" }).click();
  await second.getByLabel(/Powód/).fill("QA ten post już wyszedł");
  await second.getByRole("button", { name: "Odrzuć zgłoszenie" }).click();
  await expect(toast(page, "Zgłoszenie odrzucone")).toBeVisible();
  await expect(second).toContainText("odrzucone");

  await clientPage.reload();
  await expect(clientPage.getByTestId("request").filter({ hasText: "QA dodatkowa rolka" })).toContainText(/wycena do akceptacji: 300\s*zł/);
  await expect(clientPage.getByTestId("request").filter({ hasText: "QA przesuńcie post" })).toContainText("Powód: QA ten post już wyszedł");
  await ctx.close();

  await admin.auth.admin.deleteUser(cli.id);
  await admin.from("clients").delete().eq("id", client!.id);
});

test("invitation and password reset from a real link: invitation e-mail, password requirements, entering the panel", async ({ browser }) => {
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret, E2E_EMAIL: adminEmail } = process.env;
  test.skip(!url || !secret || !adminEmail, "wymaga lokalnej bazy z CI (klucz serwisowy)");
  const { createClient } = await import("@supabase/supabase-js");
  const admin = createClient(url!, secret!, { auth: { persistSession: false } });
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
  const owner = users!.users.find((owner) => owner.email === adminEmail)!;
  const { data: membership } = await admin.from("members").select("org_id").eq("user_id", owner.id).limit(1).single();
  const email = `qa-zaproszenie-${Date.now()}@example.test`;
  const invite = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: "http://localhost:3000/auth/accept" } });
  expect(invite.error).toBeNull();
  await admin.from("members").insert({ org_id: membership!.org_id, user_id: invite.data.user!.id, role: "manager" });

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(invite.data.properties!.action_link);
  await expect(page.getByRole("heading", { name: /zaprasza Cię do panelu/ })).toBeVisible();
  const form = page.getByTestId("set-password");
  await form.getByLabel("Twój e-mail").fill("ktos-inny@example.test");
  await form.getByLabel("Imię i nazwisko").fill("QA Zaproszona");
  await form.getByLabel("Hasło", { exact: true }).fill("Bezpieczne1!");
  await form.getByLabel("Powtórz hasło").fill("Bezpieczne1!");
  await form.getByRole("checkbox", { name: /Akceptuję Regulamin/ }).check();
  await form.getByRole("button", { name: "Załóż konto i przejdź do panelu" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "To nie jest adres, na który wysłaliśmy zaproszenie." })).toBeVisible();
  await expect(form.getByLabel("Twój e-mail")).toHaveValue("ktos-inny@example.test");
  await expect(form.getByRole("checkbox", { name: /Akceptuję Regulamin/ })).toBeChecked();
  await form.getByLabel("Twój e-mail").fill(email);
  await form.getByLabel("Hasło", { exact: true }).fill("slabe");
  await expect(form.getByRole("alert").filter({ hasText: "Hasło musi zawierać" })).toBeVisible();
  await form.getByLabel("Hasło", { exact: true }).fill("Bezpieczne1!");
  await form.getByLabel("Powtórz hasło").fill("Bezpieczne1!");
  await form.getByRole("button", { name: "Załóż konto i przejdź do panelu" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pulpit Social Media Managera");
  await ctx.close();

  const email3 = `qa-ponowne-${Date.now()}@example.test`;
  const first = await admin.auth.admin.generateLink({ type: "invite", email: email3, options: { redirectTo: "http://localhost:3000/auth/accept" } });
  await admin.from("members").insert({ org_id: membership!.org_id, user_id: first.data.user!.id, role: "manager" });
  const again = await admin.auth.admin.generateLink({ type: "magiclink", email: email3, options: { redirectTo: "http://localhost:3000/auth/accept?zaproszenie=1" } });
  const ctx3 = await browser.newContext();
  const thirdPage = await ctx3.newPage();
  await thirdPage.goto(again.data.properties!.action_link);
  await expect(thirdPage.getByRole("heading", { name: /zaprasza Cię do panelu/ })).toBeVisible();
  await expect(thirdPage.getByTestId("set-password").getByLabel("Twój e-mail")).toBeVisible();
  await ctx3.close();

  const recovery = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: "http://localhost:3000/auth/accept" } });
  const ctx2 = await browser.newContext();
  const secondPage = await ctx2.newPage();
  await secondPage.goto(recovery.data.properties!.action_link);
  await expect(secondPage.getByText("Ustaw nowe hasło", { exact: true })).toBeVisible();
  await secondPage.getByLabel("Nowe hasło", { exact: true }).fill("Nowe-haslo-2026");
  await secondPage.getByLabel("Powtórz hasło").fill("Nowe-haslo-2026");
  await secondPage.getByRole("button", { name: "Zapisz nowe hasło" }).click();
  await expect(secondPage.getByRole("heading", { level: 1 })).toHaveText("Pulpit Social Media Managera");
  await secondPage.context().clearCookies();
  await secondPage.goto("/login");
  await secondPage.getByLabel("E-mail").fill(email);
  await secondPage.getByLabel("Hasło").fill("Nowe-haslo-2026");
  await secondPage.getByRole("button", { name: "Zaloguj" }).click();
  await expect(secondPage.getByRole("heading", { level: 1 })).toHaveText("Pulpit Social Media Managera");
  await ctx2.close();
  await admin.auth.admin.deleteUser(invite.data.user!.id);
  await admin.auth.admin.deleteUser(first.data.user!.id);
});

test("malicious input: a script in a client name, chat and post title renders as text and nothing executes", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
  const stamp = Date.now();
  const name = `QA <img src=x onerror="window.__xss=1;alert('xss')"> ${stamp}`;
  await page.goto("/klienci");
  await page.getByLabel("Nazwa klienta").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(toast(page, /Dodano klienta/)).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: String(stamp) });
  await expect(row).toContainText(`<img src=x onerror="window.__xss=1;alert('xss')">`);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]{36}$/);
  const clientId = page.url().split("/").pop()!;
  await expect(page.locator("h1").first()).toHaveText(name);

  await page.goto(`/wiadomosci/klient/${clientId}`);
  const msg = `<script>window.__xss=2;alert('xss')</script> QA ${stamp}`;
  const chat = page.getByTestId("channel-chat");
  await chat.getByLabel("Wiadomość", { exact: true }).fill(msg);
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(chat.getByText(msg)).toBeVisible();

  const title = `<svg onload="window.__xss=3"> QA ${stamp}`;
  await page.goto("/kalendarz/nowy");
  await chooseOption(page, "Klient", { value: clientId });
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="publishAt"]').fill(`${new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv-SE")}T12:00`);
  await page.getByRole("button", { name: "Zapisz post" }).click();
  await expect(page).toHaveURL(/\/kalendarz\?m=/);
  await expect(page.getByText(title).first()).toBeVisible();

  await page.goto("/");
  await page.goto(`/portal/${clientId}/wiadomosci`);
  await expect(page.getByText(msg).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(dialogs).toEqual([]);
});

test('knowledge base: page from a template → text, table from the "/" menu, pasted screenshot → save → subpage → search → deletion', async ({ page }) => {
  const stamp = Date.now();
  const title = `QA e2e oferta ${stamp}`;
  await page.goto("/baza-wiedzy");
  await page.getByRole("link", { name: "Nowa strona" }).first().click();
  const form = page.getByTestId("wiki-new");
  await form.getByText("Oferta dla klienta").click();
  await form.getByRole("textbox", { name: "Tytuł" }).fill(title);
  await form.getByRole("button", { name: "Utwórz stronę" }).click();
  await expect(page).toHaveURL(/\/baza-wiedzy\/[0-9a-f-]{36}\?edytuj=1$/);
  await expect(page.getByText("Brak połączenia z serwerem")).toHaveCount(0);
  const pageUrl = page.url().replace("?edytuj=1", "");
  const content = page.getByTestId("wiki-content");
  await expect(content).toHaveAttribute("contenteditable", "true");
  await expect(content.getByRole("heading", { name: "Zakres i cena", level: 2 })).toBeVisible();

  await content.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`Notatka ${stamp}`);
  await page.keyboard.press("Enter");
  await page.keyboard.type("/tab");
  await expect(page.getByTestId("wiki-slash")).toContainText("Tabela");
  await page.keyboard.press("Enter");
  await expect(content.locator("table")).toHaveCount(1);

  await content.evaluate(async (element) => {
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
    const context = canvas.getContext("2d")!; context.fillStyle = "#5b3fc4"; context.fillRect(0, 0, 320, 180);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((pngBlob) => resolve(pngBlob!), "image/png"));
    const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([blob], "image.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect(content.locator("img")).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => content.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId("wiki-status")).toHaveText("✓ Zapisano automatycznie", { timeout: 10_000 });
  await page.getByRole("button", { name: "Gotowe" }).click();

  await page.goto(pageUrl);
  await expect(page.getByTestId("wiki-title")).toHaveText(title);
  await expect(content.getByText(`Notatka ${stamp}`)).toBeVisible();
  await expect(content.getByRole("heading", { name: "Zakres i cena", level: 2 })).toBeVisible();
  await expect(content.locator("table")).toHaveCount(1);
  await expect(content.locator("img")).toHaveCount(1);
  await expect(page.getByTestId("wiki-tree").getByRole("link", { name: `💼 ${title}`, exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Podstrona" }).click();
  await page.getByTestId("wiki-new").getByRole("textbox", { name: "Tytuł" }).fill(`QA e2e podstrona ${stamp}`);
  await page.getByTestId("wiki-new").getByRole("button", { name: "Utwórz stronę" }).click();
  await expect(page).toHaveURL(/edytuj=1$/);
  await expect(page.getByRole("navigation", { name: "Ścieżka" }).getByRole("link", { name: title })).toBeVisible();

  await page.getByRole("combobox", { name: "Szukaj" }).fill(`Notatka ${stamp}`);
  await expect(page.getByRole("option", { name: new RegExp(title) })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto(pageUrl);
  await page.getByRole("button", { name: "Więcej opcji strony" }).click();
  await page.getByRole("menuitem", { name: "Usuń…" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("i 1 podstron");
  await page.getByRole("alertdialog").getByRole("button", { name: "Usuń" }).click();
  await expect(page).toHaveURL(/\/baza-wiedzy$/);
  await expect(page.getByTestId("wiki-tree").getByRole("link", { name: `💼 ${title}`, exact: true })).toHaveCount(0);
});
