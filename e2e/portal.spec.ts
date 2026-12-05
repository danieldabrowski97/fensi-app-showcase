import { type Browser, type BrowserContextOptions, expect, type Locator, type Page, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chooseOption, expectNoHorizontalScroll, toast } from "./helpers";

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret, E2E_EMAIL: adminEmail } = process.env;
let PASSWORD = "Bezpieczne1!";

test.describe.configure({ mode: "serial" });
test.skip(!url || !secret || !adminEmail, "wymaga lokalnej bazy z CI (klucz serwisowy)");

let admin: SupabaseClient;
let orgId: string, ownerId: string, clientId: string, otherId: string, clientUserId: string, email: string;
const stamp = Date.now();
const name = `QA e2e Portal ${stamp}`;
const post = (label: string) => `QA ${label} ${stamp}`;

async function loginAsClient(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await browser.newContext({ ...options, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Hasło").fill(PASSWORD);
  await page.getByRole("button", { name: "Zaloguj" }).click();
  await expect(page).toHaveURL(new RegExp(`/portal/${clientId}`));
  return page;
}

const insert = async (table: string, row: object | object[]) => {
  const { data, error } = await admin.from(table).insert(row).select("id");
  if (error) throw error;
  return data!.map((row) => row.id as string);
};

test.beforeAll(async () => {
  const { createClient } = await import("@supabase/supabase-js");
  admin = createClient(url!, secret!, { auth: { persistSession: false } });
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
  ownerId = users!.users.find((user) => user.email === adminEmail)!.id;
  orgId = (await admin.from("members").select("org_id").eq("user_id", ownerId).limit(1).single()).data!.org_id;
  [clientId] = await insert("clients", { org_id: orgId, name });
  [otherId] = await insert("clients", { org_id: orgId, name: `QA e2e Portal inny ${stamp}` });
  email = `qa-klientka-portal-${stamp}@example.test`;
  const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: "QA Klientka Portal" } });
  if (created.error) throw created.error;
  clientUserId = created.data.user.id;
  const membership = await admin.from("members").insert({ org_id: orgId, user_id: clientUserId, role: "client", client_id: clientId });
  if (membership.error) throw membership.error;

  const due = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv-SE");
  const batches = await insert("review_batches", [1, 2, 3].map((number) => ({ org_id: orgId, client_id: clientId, number, due_on: due })));
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const base = { org_id: orgId, client_id: clientId, platform: "instagram", format: "Post" };
  await insert("posts", [
    { ...base, title: post("akceptuj"), status: "ready", publish_at: at(5), batch_id: batches[0], batch_pos: 1 },
    { ...base, title: post("poprawki"), status: "ready", publish_at: at(6), batch_id: batches[0], batch_pos: 2 },
    { ...base, title: post("paczka 2"), status: "ready", publish_at: at(7), batch_id: batches[1], batch_pos: 1 },
    { ...base, title: post("paczka 3"), status: "ready", publish_at: at(8), batch_id: batches[2], batch_pos: 1 },
    { ...base, title: post("szkic agencji"), status: "draft", publish_at: at(9) },
  ]);
  await insert("invoices", { org_id: orgId, client_id: clientId, number: `QA/E2E/${stamp}`, amount: 1234.56, due_on: at(14).slice(0, 10) });
  await insert("extra_work", { org_id: orgId, client_id: clientId, title: post("rolka extra"), amount: 300 });
  await insert("client_reports", [
    { org_id: orgId, client_id: clientId, month: "2026-10", reach: 4321, insights: "QA wnioski udostępnione", shared_at: new Date().toISOString() },
    { org_id: orgId, client_id: clientId, month: "2026-09", reach: 1, insights: "QA szkic raportu agencji" },
  ]);
});

test.afterAll(async () => {
  if (!admin) return;
  if (clientUserId) await admin.auth.admin.deleteUser(clientUserId);
  await admin.from("clients").delete().in("id", [clientId, otherId].filter(Boolean));
});

const ownerNotifications = async (kind: string) =>
  (await admin.from("notifications").select("title").eq("user_id", ownerId).eq("kind", kind).ilike("title", `${name}%`)).data ?? [];

test("client: login leads to her portal, she cannot open another client's portal or the agency panel", async ({ browser }) => {
  const page = await loginAsClient(browser);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cześć!");
  await page.goto(`/portal/${otherId}`);
  await expect(page).toHaveURL(new RegExp(`/portal/${clientId}`));
  await page.goto("/klienci");
  await expect(page).toHaveURL(new RegExp(`/portal/${clientId}`));
  await page.context().close();
});

test("client: full questionnaire with long answers → saved, notification and answers visible to the team", async ({ browser, page }) => {
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/kwestionariusz`);
  const questionnaire = clientPage.getByTestId("questionnaire");
  await questionnaire.getByLabel(/Co chcesz osiągnąć/).fill("QA więcej klientów z Instagrama");
  for (const textarea of await questionnaire.locator("textarea").all()) if (!(await textarea.inputValue())) await textarea.fill("ą".repeat(2000));
  await questionnaire.getByRole("button", { name: "Wyślij do agencji" }).click();
  await expect(toast(clientPage, "Wysłano kwestionariusz do agencji")).toBeVisible();
  await clientPage.context().close();

  expect(await ownerNotifications("questionnaire")).toHaveLength(1);
  await page.goto(`/klienci/${clientId}`);
  await expect(page.getByTestId("questionnaire-answers")).toContainText("QA więcej klientów z Instagrama");
  await expect(page.getByTestId("questionnaire-answers")).toContainText("Wysłany");
});

test('client: post approval, revision request with a note, "Approve all" across several batches; agency draft not visible', async ({ browser, page }) => {
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/materialy`);
  await expect(clientPage.getByTestId("batch")).toHaveCount(3);
  await expect(clientPage.getByText(post("szkic agencji"))).toHaveCount(0);

  const row = (title: string) => clientPage.getByText(title, { exact: false }).locator("xpath=ancestor::div[contains(@class,'py-4')][1]");
  await row(post("akceptuj")).getByRole("button", { name: "Akceptuj" }).click();
  await expect(toast(clientPage, "Post zaakceptowany")).toBeVisible();
  await row(post("poprawki")).getByRole("button", { name: "Poprawki" }).click();
  await row(post("poprawki")).getByLabel("Co poprawić?").fill("QA krótsze intro");
  await row(post("poprawki")).getByRole("button", { name: "Wyślij uwagi" }).click();
  await expect(toast(clientPage, "Uwagi wysłane do agencji")).toBeVisible();

  await clientPage.reload();
  await clientPage.getByRole("button", { name: "Akceptuję wszystko (2)" }).first().click();
  const confirm = clientPage.getByRole("alertdialog", { name: "Potwierdź akceptację" });
  await expect(confirm).toContainText("Zaakceptować 2 materiały z 2 paczek?");
  await confirm.getByRole("button", { name: "Tak, akceptuję" }).click();
  await expect(toast(clientPage, "Zaakceptowano paczki")).toBeVisible();
  await clientPage.reload();
  await expect(clientPage.getByRole("button", { name: /Akceptuję wszystko/ })).toHaveCount(0);
  await clientPage.goto(`/portal/${clientId}/harmonogram`);
  await expect(clientPage.getByText("Twoje uwagi:")).toBeVisible();
  await expect(clientPage.getByText(post("szkic agencji"))).toHaveCount(0);
  await clientPage.context().close();

  const { data: posts } = await admin.from("posts").select("title, status, client_note").eq("client_id", clientId).neq("status", "draft");
  const status = Object.fromEntries(posts!.map((post) => [post.title, post.status]));
  expect(status[post("poprawki")]).toBe("changes_requested");
  for (const label of ["akceptuj", "paczka 2", "paczka 3"]) expect(status[post(label)], label).toBe("approved");
  expect((await admin.from("post_reviews").select("id").eq("decided_by", clientUserId)).data).toHaveLength(4);
  expect((await ownerNotifications("post_changes")).length).toBeGreaterThan(0);

  await page.goto(`/klienci/${clientId}`);
  const history = page.getByTestId("review-history");
  await history.locator("summary").click();
  await expect(history).toContainText("„QA krótsze intro”");
});

test("client: undoes a post approval once → back to review, team gets a bell notification, a second undo is blocked", async ({ browser }) => {
  const title = post("cofnij akceptację");
  const [id] = await insert("posts", { org_id: orgId, client_id: clientId, platform: "instagram", format: "Post", title, status: "approved", publish_at: new Date(Date.now() + 10 * 86_400_000).toISOString() });
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/harmonogram`);
  const row = clientPage.getByText(title).locator("xpath=ancestor::div[contains(@class,'py-4')][1]");
  await row.getByRole("button", { name: "Cofnij akceptację" }).click();
  await row.getByRole("alertdialog", { name: "Cofnąć akceptację?" }).getByRole("button", { name: "Tak, cofnij" }).click();
  await expect(toast(clientPage, "Akceptacja cofnięta, agencja dostała powiadomienie")).toBeVisible();
  await clientPage.reload();
  await row.getByRole("button", { name: "Akceptuj" }).click();
  await expect(toast(clientPage, "Post zaakceptowany")).toBeVisible();
  await clientPage.reload();
  await expect(row.getByText("Gotowe")).toBeVisible();
  await expect(row.getByRole("button", { name: "Cofnij akceptację" })).toHaveCount(0);
  await clientPage.context().close();

  const { data } = await admin.from("posts").select("status, approval_undone_at").eq("id", id).single();
  expect(data!.status).toBe("approved");
  expect(data!.approval_undone_at).toBeTruthy();
  expect(await ownerNotifications("post_undo")).toHaveLength(1);
});

test("client: out-of-package quote, invoice, only the shared report", async ({ browser }) => {
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/platnosci`);
  await expect(clientPage.getByTestId("invoices-client")).toContainText(`QA/E2E/${stamp}`);
  await expect(clientPage.getByTestId("invoices-client")).toContainText(/1\s234,56\s*zł/);
  const extra = clientPage.getByTestId("extra-work-client");
  await extra.getByRole("button", { name: "Akceptuję wycenę" }).click();
  await expect(toast(clientPage, "Zaakceptowano wycenę")).toBeVisible();
  await expect(extra).toContainText("zaakceptowana");

  await clientPage.goto(`/portal/${clientId}/raporty`);
  await expect(clientPage.locator("main")).toContainText("październik 2026");
  await expect(clientPage.locator("main")).not.toContainText("wrzesień 2026");
  await clientPage.context().close();
});

test('client: uploads a file and writes a message → team sees "From client" and the message', async ({ browser, page }) => {
  const clientPage = await loginAsClient(browser);
  const file = `qa-logo-${stamp}.txt`;
  await clientPage.goto(`/portal/${clientId}/dokumenty`);
  await expect(async () => {
    await clientPage.locator('input[type="file"]').setInputFiles({ name: file, mimeType: "text/plain", buffer: Buffer.from("QA logo") });
    await expect(clientPage.getByText(file)).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await clientPage.getByRole("button", { name: "Wyślij plik" }).click();
  await expect(toast(clientPage, `Wysłano plik „${file}”`)).toBeVisible();
  await expect(clientPage.getByText("Przesłany przez Ciebie").first()).toBeVisible();

  const text = `QA wiadomość od klientki ${stamp}`;
  await clientPage.goto(`/portal/${clientId}/wiadomosci`);
  const chat = clientPage.getByTestId("channel-chat");
  await chat.getByLabel("Wiadomość", { exact: true }).fill(text);
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(chat.getByText(text)).toBeVisible();
  await clientPage.context().close();

  expect(await ownerNotifications("file_uploaded")).toHaveLength(1);
  await page.goto("/dokumenty");
  await expect(page.getByText(file).locator("xpath=ancestor::*[.//*[text()='Od klienta']][1]")).toBeVisible();
  await page.goto(`/wiadomosci/klient/${clientId}`);
  await expect(page.getByTestId("channel-chat").getByText(text)).toBeVisible();
});

async function fillToMax(field: Locator) {
  const max = Number(await field.getAttribute("maxlength"));
  expect(max, "pole bez limitu długości (maxLength)").toBeGreaterThan(0);
  await field.fill("ą".repeat(max));
}

async function waitingPost(title: string) {
  const { data: last } = await admin.from("review_batches").select("number").eq("client_id", clientId).order("number", { ascending: false }).limit(1);
  const due = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv-SE");
  const [batch] = await insert("review_batches", { org_id: orgId, client_id: clientId, number: (last?.[0]?.number ?? 0) + 1, due_on: due });
  await insert("posts", { org_id: orgId, client_id: clientId, platform: "instagram", format: "Post", title, status: "ready",
    publish_at: new Date(Date.now() + 10 * 86_400_000).toISOString(), batch_id: batch, batch_pos: 1 });
}

test("client: every field filled to the form limit saves (Polish characters)", async ({ browser }) => {
  test.setTimeout(90_000);
  await waitingPost(post("limit"));
  const clientPage = await loginAsClient(browser);

  await clientPage.goto(`/portal/${clientId}/materialy`);
  const row = clientPage.getByText(post("limit")).locator("xpath=ancestor::div[contains(@class,'py-4')][1]");
  await row.getByTestId("post-chat-toggle").locator("summary").click();
  await fillToMax(row.getByLabel("Wiadomość", { exact: true }));
  await row.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(toast(clientPage, "Wysłano wiadomość").last()).toBeVisible();
  await row.getByRole("button", { name: "Poprawki" }).click();
  await fillToMax(row.getByLabel("Co poprawić?"));
  await row.getByRole("button", { name: "Wyślij uwagi" }).click();
  await expect(toast(clientPage, "Uwagi wysłane do agencji").last()).toBeVisible();

  await clientPage.goto(`/portal/${clientId}/zgloszenia`);
  const form = clientPage.getByTestId("request-form");
  await chooseOption(form, "Rodzaj zgłoszenia", "Dodatkowa publikacja");
  await fillToMax(form.getByLabel("Opis"));
  await form.getByRole("button", { name: "Wyślij zgłoszenie" }).click();
  await expect(toast(clientPage, "Wysłano zgłoszenie do agencji").last()).toBeVisible();

  await clientPage.goto(`/portal/${clientId}/wiadomosci`);
  const chat = clientPage.getByTestId("channel-chat");
  await fillToMax(chat.getByLabel("Wiadomość", { exact: true }));
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(toast(clientPage, "Wysłano wiadomość").last()).toBeVisible();

  const file = `qa-limit-${stamp}.txt`;
  await clientPage.goto(`/portal/${clientId}/dokumenty`);
  await expect(async () => {
    await clientPage.locator('input[type="file"]').setInputFiles({ name: file, mimeType: "text/plain", buffer: Buffer.from("QA") });
    await expect(clientPage.getByText(file).first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await fillToMax(clientPage.locator('input[name="title"]'));
  await clientPage.getByRole("button", { name: "Wyślij plik" }).click();
  await expect(toast(clientPage, `Wysłano plik „${file}”`)).toBeVisible();

  await clientPage.goto(`/portal/${clientId}/ustawienia`);
  await fillToMax(clientPage.getByLabel(/Imię i nazwisko/));
  await fillToMax(clientPage.getByLabel("Stanowisko"));
  await clientPage.getByRole("button", { name: "Zapisz profil" }).click();
  await expect(toast(clientPage, "Zapisano profil")).toBeVisible();

  await expect(clientPage.getByRole("alert").filter({ hasText: "Nie udało się" })).toHaveCount(0);
  await clientPage.context().close();
});

test("client on mobile (390 px): no portal page scrolls horizontally, approvals and files work", async ({ browser }) => {
  test.setTimeout(90_000);
  await waitingPost(post("telefon"));
  const clientPage = await loginAsClient(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors: string[] = [];
  clientPage.on("pageerror", (error) => errors.push(error.message));

  for (const section of ["", "/start", "/kwestionariusz", "/harmonogram", "/materialy", "/dokumenty", "/raporty", "/platnosci", "/zgloszenia", "/wiadomosci", "/ustawienia"]) {
    await clientPage.goto(`/portal/${clientId}${section}`);
    await expect(clientPage.locator("main")).toBeVisible();
    await expectNoHorizontalScroll(clientPage);
  }

  await clientPage.goto(`/portal/${clientId}/platnosci`);
  const extraTitle = clientPage.getByTestId("extra-work-client").getByText(post("rolka extra"));
  expect((await extraTitle.boundingBox())!.width).toBeGreaterThanOrEqual(150);

  await clientPage.goto(`/portal/${clientId}/materialy`);
  const accept = clientPage.getByText(post("telefon")).locator("xpath=ancestor::div[contains(@class,'py-4')][1]").getByRole("button", { name: "Akceptuj" });
  const box = (await accept.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.height, "cel dotyku na telefonie").toBeGreaterThanOrEqual(40);
  await expect(clientPage).toHaveTitle("Agencja E2E · panel klienta");
  await accept.click();
  await expect(toast(clientPage, "Post zaakceptowany")).toBeVisible();

  await clientPage.goto(`/portal/${clientId}/dokumenty`);
  const file = `qa-telefon-${stamp}.txt`;
  await expect(async () => {
    await clientPage.locator('input[type="file"]').setInputFiles({ name: file, mimeType: "text/plain", buffer: Buffer.from("QA") });
    await expect(clientPage.getByText(file).first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await clientPage.getByRole("button", { name: "Wyślij plik" }).click();
  await expect(toast(clientPage, `Wysłano plik „${file}”`)).toBeVisible();
  await expectNoHorizontalScroll(clientPage);

  expect(errors, "błędy JavaScript na stronach portalu").toEqual([]);
  await clientPage.context().close();
});

test("inviting a client from the client card → link on mobile → password → portal → questionnaire → team is notified", async ({ browser, page }) => {
  test.setTimeout(90_000);
  const invName = `QA e2e Zaproszona ${stamp}`;
  const invEmail = `qa-zaproszona-${stamp}@example.test`;
  const [invClient] = await insert("clients", { org_id: orgId, name: invName, email: invEmail });
  try {
    await page.goto(`/klienci/${invClient}`);
    await expect(page.getByLabel("E-mail klienta")).toHaveValue(invEmail);
    await page.getByRole("button", { name: "Zaproś" }).click();
    const code = page.locator("code").filter({ hasText: "http" });
    await expect(code).toBeVisible();
    const link = (await code.textContent())!.trim();
    expect(link).toMatch(/^http:\/\/localhost:3000\/auth\/accept\?t=[\w-]+&type=invite$/);

    const scanner = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    expect((await scanner.request.get(link)).status()).toBe(200);
    const scannerPage = await scanner.newPage();
    await scannerPage.goto(link);
    await expect(scannerPage.getByRole("button", { name: "Przejdź dalej" })).toBeVisible();
    await scanner.close();

    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: { cookies: [], origins: [] } });
    const clientPage = await ctx.newPage();
    await clientPage.goto(link);
    await clientPage.getByRole("button", { name: "Przejdź dalej" }).click();
    await expect(clientPage.getByRole("heading", { name: /zaprasza Cię do panelu/ })).toBeVisible();
    await expect(clientPage).toHaveURL(/\/auth\/accept$/);
    const form = clientPage.getByTestId("set-password");
    await form.getByLabel("Twój e-mail").fill(invEmail);
    await fillToMax(form.getByLabel("Imię i nazwisko"));
    await form.getByLabel("Hasło", { exact: true }).fill(PASSWORD);
    await form.getByLabel("Powtórz hasło").fill(PASSWORD);
    await form.getByRole("checkbox", { name: /Akceptuję Regulamin/ }).check();
    await form.getByRole("button", { name: "Załóż konto i przejdź do panelu" }).click();
    await expect(clientPage).toHaveURL(new RegExp(`/portal/${invClient}`));
    await expectNoHorizontalScroll(clientPage);
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
    const invUser = users!.users.find((user) => user.email === invEmail)!;
    expect((await admin.from("profiles").select("full_name").eq("id", invUser.id).single()).data!.full_name).toBe("ą".repeat(80));

    await clientPage.getByTestId("first-steps").getByRole("link", { name: /Wypełnij kwestionariusz/ }).click();
    await expect(clientPage).toHaveURL(new RegExp(`/portal/${invClient}/kwestionariusz`));
    await clientPage.getByTestId("questionnaire").getByLabel(/Co chcesz osiągnąć/).fill("QA więcej rezerwacji");
    await clientPage.getByTestId("questionnaire").getByRole("button", { name: "Wyślij do agencji" }).click();
    await expect(toast(clientPage, "Wysłano kwestionariusz do agencji")).toBeVisible();
    await ctx.close();
    const { data: notes } = await admin.from("notifications").select("title").eq("user_id", ownerId).eq("kind", "questionnaire").ilike("title", `${invName}%`);
    expect(notes).toHaveLength(1);
    await admin.auth.admin.deleteUser(invUser.id);
  } finally {
    await admin.from("clients").delete().eq("id", invClient);
  }
});

test('client: rejects a quote, ticks off an action item, "I posted it myself", downloads an agency file, strategy and report only after sharing', async ({ browser }) => {
  test.setTimeout(90_000);
  const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
  await insert("extra_work", { org_id: orgId, client_id: clientId, title: post("odrzuć"), amount: 199.99 });
  await insert("client_actions", { org_id: orgId, client_id: clientId, title: post("odhacz"), done: false, position: 1 });
  await insert("posts", { org_id: orgId, client_id: clientId, platform: "instagram", format: "Post", title: post("sama"), caption: "QA opis do wrzucenia", status: "approved", publish_at: at });
  const path = `${orgId}/${clientId}/qa-od-agencji-${stamp}.txt`;
  const up = await admin.storage.from("files").upload(path, Buffer.from("QA treść od agencji"), { contentType: "text/plain" });
  if (up.error) throw up.error;
  await insert("documents", [
    { org_id: orgId, client_id: clientId, title: post("od agencji"), storage_path: path, visible_to_client: true },
    { org_id: orgId, client_id: clientId, title: post("wewnętrzny"), storage_path: path, visible_to_client: false },
  ]);
  const { STRATEGY_FIELDS } = await import("../packages/shared/src/journey");
  await admin.from("client_strategies").insert({ org_id: orgId, client_id: clientId, content: { [STRATEGY_FIELDS[0].key]: "QA cel strategii" } });

  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/platnosci`);
  const extra = clientPage.getByTestId("extra-work-client").getByRole("listitem").filter({ hasText: post("odrzuć") });
  await expect(extra).toContainText("199,99 zł");
  await extra.getByRole("button", { name: "Odrzucam" }).click();
  await expect(toast(clientPage, "Odrzucono wycenę")).toBeVisible();
  await expect(extra).toContainText("odrzucona");

  await clientPage.goto(`/portal/${clientId}`);
  await clientPage.getByLabel(post("odhacz")).check();
  await expect(toast(clientPage, `Odhaczono: ${post("odhacz")}`)).toBeVisible();
  await clientPage.reload();
  await expect(clientPage.getByLabel(post("odhacz"))).toBeChecked();

  await clientPage.goto(`/portal/${clientId}/harmonogram`);
  const own = clientPage.getByText(post("sama")).locator("xpath=ancestor::div[contains(@class,'py-4')][1]");
  await expect(own.getByRole("button", { name: "Kopiuj opis" })).toBeVisible();
  await own.getByRole("button", { name: "Wrzuciłem/am sam/a" }).click();
  await expect(toast(clientPage, "Post oznaczony jako opublikowany")).toBeVisible();
  await expect(own).toContainText("Opublikowany");
  expect((await admin.from("posts").select("status").eq("title", post("sama")).single()).data!.status).toBe("published");

  await clientPage.goto(`/portal/${clientId}/dokumenty`);
  await expect(clientPage.getByText(post("wewnętrzny"))).toHaveCount(0);
  const doc = clientPage.getByText(post("od agencji")).locator("xpath=ancestor::li[1]");
  const href = await doc.getByRole("link", { name: "Pobierz" }).getAttribute("href");
  const res = await clientPage.request.get(href!);
  expect(res.status()).toBe(200);
  expect(await res.text()).toBe("QA treść od agencji");

  await clientPage.goto(`/portal/${clientId}/strategia`);
  await expect(clientPage.locator("main")).not.toContainText("QA cel strategii");
  await admin.from("client_strategies").update({ shared_at: new Date().toISOString() }).eq("client_id", clientId);
  await clientPage.reload();
  await expect(clientPage.locator("main")).toContainText("QA cel strategii");

  await clientPage.goto(`/raport/${clientId}/2026-10`);
  await expect(clientPage.locator("body")).toContainText("QA wnioski udostępnione");
  await clientPage.goto(`/raport/${clientId}/2026-09`);
  await expect(clientPage.locator("body")).not.toContainText("QA szkic raportu agencji");
  await clientPage.context().close();
});

test("client: clear messages on errors (wrong file, file too large, empty fields) instead of a generic error", async ({ browser }) => {
  test.setTimeout(90_000);
  const clientPage = await loginAsClient(browser);
  const generic = clientPage.getByRole("alert").filter({ hasText: "Nie udało się zapisać" });
  const pick = async (file: Parameters<Locator["setInputFiles"]>[0], message: string) =>
    expect(async () => {
      await clientPage.locator('input[type="file"]').setInputFiles(file);
      await expect(clientPage.getByRole("alert").filter({ hasText: message }).last()).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });

  await clientPage.goto(`/portal/${clientId}/dokumenty`);
  await pick({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") }, "Ten typ pliku nie jest obsługiwany");
  const big = test.info().outputPath("film.mp4");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(big, Buffer.alloc(51 * 1024 * 1024));
  await pick(big, "Plik jest większy niż 50 MB.");

  await clientPage.goto(`/portal/${clientId}/zgloszenia`);
  const form = clientPage.getByTestId("request-form");
  await form.getByLabel("Opis").fill("QA bez rodzaju");
  await form.getByRole("button", { name: "Wyślij zgłoszenie" }).click();
  await expect(clientPage.getByRole("alert").filter({ hasText: "Wybierz rodzaj zgłoszenia." })).toBeVisible();

  await clientPage.goto(`/portal/${clientId}/wiadomosci`);
  const chat = clientPage.getByTestId("channel-chat");
  await chat.getByLabel("Wiadomość", { exact: true }).fill("   ");
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(clientPage.getByRole("alert").last()).toBeVisible();

  await clientPage.goto(`/portal/${clientId}/kwestionariusz`);
  const questionnaire = clientPage.getByTestId("questionnaire");
  await questionnaire.getByLabel(/Co chcesz osiągnąć/).fill("");
  await questionnaire.getByRole("button", { name: "Zapisz zmiany" }).click();
  await expect(clientPage.getByRole("alert").filter({ hasText: "Odpowiedz na pytanie" })).toBeVisible();

  await expect(generic).toHaveCount(0);
  await clientPage.context().close();
});

test("client: password change and profile photo; the new password works at login", async ({ browser }) => {
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/ustawienia`);
  const png = Buffer.from(await clientPage.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 300, height: 300 });
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#7c3aed"; ctx.fillRect(0, 0, 300, 300);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  await clientPage.getByLabel("Wybierz zdjęcie profilowe").setInputFiles({ name: "ja.png", mimeType: "image/png", buffer: png });
  await expect(toast(clientPage, "Zapisano zdjęcie profilowe")).toBeVisible();

  const next = "Nowe-haslo-2026!";
  await clientPage.getByLabel("Nowe hasło", { exact: true }).fill(next);
  await clientPage.getByLabel("Powtórz hasło").fill(next);
  await clientPage.getByRole("button", { name: "Zmień hasło" }).click();
  await expect(toast(clientPage, "Zmieniono hasło")).toBeVisible();
  await clientPage.context().close();
  PASSWORD = next;
  const again = await loginAsClient(browser);
  await again.context().close();
});

async function expectTextInsideViewport(page: Page) {
  const bad = await page.evaluate(() =>
    [...document.querySelectorAll("main *")]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return element.children.length === 0 && (element as HTMLElement).innerText?.trim() && rect.width > 0 && (rect.left < -1 || rect.right > window.innerWidth + 1);
      })
      .slice(0, 3)
      .map((element) => `${(element as HTMLElement).innerText.slice(0, 40)} [${Math.round(element.getBoundingClientRect().left)}..${Math.round(element.getBoundingClientRect().right)}]`),
  );
  expect(bad, "tekst poza ekranem").toEqual([]);
}

test('client: "Revisions" with only spaces → message, status and round unchanged', async ({ browser }) => {
  await waitingPost(post("spacje"));
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/portal/${clientId}/materialy`);
  const row = clientPage.getByText(post("spacje")).locator("xpath=ancestor::div[contains(@class,'py-4')][1]");
  await row.getByRole("button", { name: "Poprawki" }).click();
  await row.getByLabel("Co poprawić?").fill("     ");
  await row.getByRole("button", { name: "Wyślij uwagi" }).click();
  await expect(clientPage.getByRole("alert").filter({ hasText: "Napisz, co poprawić." })).toBeVisible();
  await expect(toast(clientPage, "Uwagi wysłane do agencji")).toHaveCount(0);
  const { data } = await admin.from("posts").select("status, revision_rounds").eq("title", post("spacje")).single();
  expect(data).toEqual({ status: "ready", revision_rounds: 0 });
  await clientPage.context().close();
});

test("client at 390 px: a long link without spaces fits on screen in chat", async ({ browser }) => {
  const clientPage = await loginAsClient(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await clientPage.goto(`/portal/${clientId}/wiadomosci`);
  const chat = clientPage.getByTestId("channel-chat");
  await chat.getByLabel("Wiadomość", { exact: true }).fill(`QA https://example.com/${"a".repeat(200)}`);
  await chat.getByRole("button", { name: "Wyślij wiadomość" }).click();
  await expect(toast(clientPage, "Wysłano wiadomość").last()).toBeVisible();
  await expectNoHorizontalScroll(clientPage);
  await expectTextInsideViewport(clientPage);
  await clientPage.context().close();
});

test("mail links: a broken old link and a made-up new one show a message and a way to log in", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto("/auth/accept#access_token=eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In.zepsuty&refresh_token=abc&type=invite");
  await expect(page.getByText("Coś poszło nie tak")).toBeVisible();
  await expect(page.getByRole("link", { name: "Wróć do logowania" })).toBeVisible();

  await page.goto("/auth/accept?t=zmyslonytokenzmyslonytoken&type=invite");
  await page.getByRole("button", { name: "Przejdź dalej" }).click();
  await expect(page.getByText(/Link jest nieprawidłowy/)).toBeVisible();
  await page.getByRole("link", { name: "Wróć do logowania" }).click();
  await expect(page).toHaveURL(/\/login/);
  await ctx.close();
});

test('client report: zero change shows "no change", not "no change%"', async ({ browser }) => {
  const shared = new Date().toISOString();
  await insert("client_reports", [
    { org_id: orgId, client_id: clientId, month: "2026-06", reach: 1000, shared_at: shared },
    { org_id: orgId, client_id: clientId, month: "2026-07", reach: 1000, shared_at: shared },
  ]);
  const clientPage = await loginAsClient(browser);
  await clientPage.goto(`/raport/${clientId}/2026-07`);
  await expect(clientPage.locator("body")).toContainText("bez zmian");
  await expect(clientPage.locator("body")).not.toContainText("zmian%");
  await expect(clientPage.locator("body")).not.toContainText("NaN");
  await clientPage.context().close();
});
