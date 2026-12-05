// shortcut: auth.* and Supabase roles are stubs here; run the full suite on `supabase start` once Docker is available.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "vitest";

const dir = new URL("../../supabase/migrations/", import.meta.url);
const db = new PGlite();

await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role anon; create role authenticated;
  grant usage on schema public, auth to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;

  -- Supabase Storage stub (tables + storage.foldername as in Supabase)
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, owner_id text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to authenticated;
  grant all on storage.objects to authenticated;
`);
for (const file of readdirSync(dir).filter((file) => file.endsWith(".sql")).sort()) {
  await db.exec(readFileSync(new URL(file, dir), "utf8"));
}

const USERS = {
  ownerA: "00000000-0000-0000-0000-00000000000a",
  ownerB: "00000000-0000-0000-0000-00000000000b",
  client: "00000000-0000-0000-0000-00000000000c",
  manager: "00000000-0000-0000-0000-00000000000d",
  invited: "00000000-0000-0000-0000-00000000000e",
  manager2: "00000000-0000-0000-0000-00000000000f",
  fitClient: "00000000-0000-0000-0000-000000000010",
  superadmin: "00000000-0000-0000-0000-000000000011",
};
await db.exec(`insert into auth.users (id, email) values ${Object.entries(USERS).map(([name, userId]) => `('${userId}', '${name}@test.local')`).join(",")}`);
await db.exec(`insert into platform_admins (user_id) values ('${USERS.superadmin}')`);

async function queryAs(user, sql, params = []) {
  return db.transaction(async (transaction) => {
    await transaction.exec(`set local role authenticated; set local request.jwt.claim.sub = '${user}';`);
    return (await transaction.query(sql, params)).rows;
  });
}
const one = async (...args) => (await queryAs(...args))[0];

const orgA = (await one(USERS.ownerA, "select create_organization('fensi media') as id")).id;
const orgB = (await one(USERS.ownerB, "select create_organization('Inna agencja') as id")).id;
const beauty = (await one(USERS.ownerA, "insert into clients (org_id, name) values ($1, 'BeautyLab') returning id", [orgA])).id;
const fit = (await one(USERS.ownerA, "insert into clients (org_id, name) values ($1, 'FitPoint') returning id", [orgA])).id;
await queryAs(USERS.ownerA, "insert into members (org_id, user_id, role, client_id) values ($1, $2, 'client', $3)", [orgA, USERS.client, beauty]);
await queryAs(USERS.ownerA, "insert into members (org_id, user_id, role) values ($1, $2, 'manager')", [orgA, USERS.manager]);
await queryAs(USERS.ownerA, "insert into members (org_id, user_id, role, client_id) values ($1, $2, 'client', $3)", [orgA, USERS.fitClient, fit]);
const postBeauty = (await one(USERS.ownerA,
  "insert into posts (org_id, client_id, platform, title, status) values ($1, $2, 'instagram', 'Rolka: nowa usługa', 'ready') returning id", [orgA, beauty])).id;
const postFit = (await one(USERS.ownerA,
  "insert into posts (org_id, client_id, platform, title, status) values ($1, $2, 'instagram', 'Copy do posta', 'ready') returning id", [orgA, fit])).id;
await queryAs(USERS.ownerA, "insert into leads (org_id, name) values ($1, 'Nowy lead')", [orgA]);
await queryAs(USERS.superadmin, "insert into members (org_id, user_id, role) values ($1, $2, 'admin')", [orgA, USERS.superadmin]);
await queryAs(USERS.ownerA, `insert into tasks (org_id, client_id, title, visible_to_client) values
  ($1, $2, 'Widoczne dla klienta', true), ($1, $2, 'Wewnętrzne', false)`, [orgA, beauty]);

test("the team sees its own organization, not another one", async () => {
  const ids = async (user) => (await queryAs(user, "select id from clients")).map((row) => row.id);
  const ownerAIds = await ids(USERS.ownerA);
  assert.ok(ownerAIds.includes(beauty) && ownerAIds.includes(fit));
  assert.ok(!(await ids(USERS.ownerB)).includes(beauty) && !(await ids(USERS.ownerB)).includes(fit));
  assert.deepEqual((await queryAs(USERS.ownerB, "select id from organizations")).map((row) => row.id), [orgB]);
});

test("cannot save data into another organization", async () => {
  await assert.rejects(queryAs(USERS.ownerB, "insert into tasks (org_id, title) values ($1, 'x')", [orgA]), /row-level security/);
});

test("cannot attach a client from another organization", async () => {
  await assert.rejects(queryAs(USERS.ownerB, "insert into tasks (org_id, client_id, title) values ($1, $2, 'x')", [orgB, beauty]), /foreign key/);
});

test("a client sees only their own data visible to them", async () => {
  assert.deepEqual((await queryAs(USERS.client, "select name from clients")).map((row) => row.name), ["BeautyLab"]);
  const posts = (await queryAs(USERS.client, "select id from posts")).map((row) => row.id);
  assert.ok(posts.includes(postBeauty) && !posts.includes(postFit));
  const tasks = (await queryAs(USERS.client, "select title from tasks")).map((row) => row.title);
  assert.ok(tasks.includes("Widoczne dla klienta") && !tasks.includes("Wewnętrzne"));
  assert.equal((await queryAs(USERS.client, "select * from leads")).length, 0);
  assert.equal((await queryAs(USERS.client, "select * from members")).length, 1);
});

test("a client approves only their own post and only through the function", async () => {
  await queryAs(USERS.client, "select review_post($1, false, 'Krótsze intro')", [postBeauty]);
  const post = await one(USERS.ownerA, "select status, client_note from posts where id = $1", [postBeauty]);
  assert.deepEqual(post, { status: "changes_requested", client_note: "Krótsze intro" });
  await assert.rejects(queryAs(USERS.client, "select review_post($1, true)", [postFit]), /not found/);
  assert.equal((await queryAs(USERS.client, "update posts set status = 'published' returning id")).length, 0);
});

test("a client cannot grant themselves a role", async () => {
  await assert.rejects(queryAs(USERS.client, "update members set role = 'admin' where user_id = $1 returning 1", [USERS.client])
    .then((rows) => { if (!rows.length) throw new Error("blocked"); }), /blocked/);
});

test("sample data: admin only, goes to their organization", async () => {
  const count = async (user, sql) => (await queryAs(user, sql)).length;
  const before = { b: await count(USERS.ownerB, "select * from clients"), a: await count(USERS.ownerA, "select * from clients"),
    neg: await count(USERS.ownerB, "select * from leads where stage = 'negotiation'") };
  await assert.rejects(queryAs(USERS.client, "select seed_demo_data($1)", [orgA]), /not allowed/);
  await queryAs(USERS.ownerB, "select seed_demo_data($1)", [orgB]);
  assert.equal(await count(USERS.ownerB, "select * from clients"), before.b + 4);
  assert.equal(await count(USERS.ownerB, "select * from leads where stage = 'negotiation'"), before.neg + 1);
  assert.equal(await count(USERS.ownerA, "select * from clients"), before.a);
});

test("profiles: you see yourself and people from your organization, not strangers", async () => {
  const emails = async (user) => (await queryAs(user, "select email from profiles order by email")).map((row) => row.email);
  const ownerAEmails = await emails(USERS.ownerA);
  assert.ok(["client@test.local", "ownerA@test.local", "manager@test.local"].every((email) => ownerAEmails.includes(email)));
  assert.ok(!ownerAEmails.includes("ownerB@test.local"));
  const ownerBEmails = await emails(USERS.ownerB);
  assert.ok(ownerBEmails.includes("ownerB@test.local") && !ownerBEmails.includes("ownerA@test.local") && !ownerBEmails.includes("client@test.local"));
  const clientEmails = await emails(USERS.client);
  assert.ok(["client@test.local", "ownerA@test.local", "manager@test.local"].every((email) => clientEmails.includes(email)));
  const fitEmail = (await one(USERS.ownerA, "select email from profiles where id = $1", [USERS.fitClient])).email;
  assert.ok(!clientEmails.includes(fitEmail), "klientka BeautyLab widzi profil klientki FitPoint");
  assert.equal((await queryAs(USERS.fitClient, "select id from profiles where id = $1", [USERS.client])).length, 0);
});

test("a client comments only through the function and only on visible tasks", async () => {
  const [visible, internal] = await queryAs(USERS.ownerA, `insert into tasks (org_id, client_id, title, visible_to_client) values
    ($1, $2, 'QA widoczne do komentarza', true), ($1, $2, 'QA wewnętrzne do komentarza', false) returning id`, [orgA, beauty]);
  await assert.rejects(queryAs(USERS.client, "insert into task_comments (org_id, task_id, body) values ($1, $2, 'x')", [orgA, visible.id]), /row-level security/);
  await queryAs(USERS.client, "select add_client_comment($1, 'Wygląda super')", [visible.id]);
  await assert.rejects(queryAs(USERS.client, "select add_client_comment($1, 'x')", [internal.id]), /not found/);
  assert.equal((await queryAs(USERS.ownerA, "select * from task_comments where task_id = $1", [visible.id])).length, 1);
});

test("deleting: a client cannot delete a task, another company cannot delete a client", async () => {
  assert.equal((await queryAs(USERS.client, "delete from tasks returning id")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "delete from clients where id = $1 returning id", [beauty])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "select * from clients where id = $1", [beauty])).length, 1);
});

test("files: the team accesses only its organization's files", async () => {
  const path = `${orgA}/${beauty}/umowa.pdf`;
  await queryAs(USERS.ownerA, "insert into storage.objects (bucket_id, name) values ('files', $1)", [path]);
  await assert.rejects(queryAs(USERS.ownerB, "insert into storage.objects (bucket_id, name) values ('files', $1)", [`${orgA}/x.pdf`]), /row-level security/);
  assert.equal((await queryAs(USERS.ownerB, "select * from storage.objects where name = $1", [path])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "select * from storage.objects where name = $1", [path])).length, 1);
  assert.equal((await queryAs(USERS.ownerA, "select * from storage.objects where name = 'smieci/bez-uuid.png'")).length, 0);
});

test("files: a client downloads only files from documents shared with them", async () => {
  const shared = `${orgA}/${beauty}/strategia.pdf`;
  const internal = `${orgA}/${beauty}/wycena-wewnetrzna.xlsx`;
  await queryAs(USERS.ownerA, "insert into storage.objects (bucket_id, name) values ('files', $1), ('files', $2)", [shared, internal]);
  const visible = async () => (await queryAs(USERS.client, "select name from storage.objects where name in ($1, $2)", [shared, internal])).map((row) => row.name);

  assert.deepEqual(await visible(), []);
  await queryAs(USERS.ownerA, `insert into documents (org_id, client_id, title, storage_path, visible_to_client)
    values ($1, $2, 'Strategia', $3, true), ($1, $2, 'Wycena', $4, false)`, [orgA, beauty, shared, internal]);
  assert.deepEqual(await visible(), [shared]);
  await assert.rejects(queryAs(USERS.client, "insert into storage.objects (bucket_id, name) values ('files', $1)", [`${orgA}/${fit}/x.png`]), /row-level security/);
});

test("schedule: a client sees no drafts or their media, sees media of posts for approval", async () => {
  const draftMedia = `${orgA}/${beauty}/szkic.mp4`;
  const readyMedia = `${orgA}/${beauty}/gotowe.png`;
  await queryAs(USERS.ownerA, "insert into storage.objects (bucket_id, name) values ('files', $1), ('files', $2)", [draftMedia, readyMedia]);
  const [draft] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status, media_path)
    values ($1, $2, 'instagram', 'Szkic', 'draft', $3) returning id`, [orgA, beauty, draftMedia]);
  await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status, media_path)
    values ($1, $2, 'instagram', 'Do akceptacji', 'ready', $3)`, [orgA, beauty, readyMedia]);

  const titles = (await queryAs(USERS.client, "select title from posts order by title")).map((row) => row.title);
  assert.ok(titles.includes("Do akceptacji") && !titles.includes("Szkic"));
  const files = (await queryAs(USERS.client, "select name from storage.objects where name in ($1, $2)", [draftMedia, readyMedia])).map((row) => row.name);
  assert.deepEqual(files, [readyMedia]);
  await assert.rejects(queryAs(USERS.client, "select review_post($1, true)", [draft.id]), /not found/);
});

test("a client marks as published only their own approved post", async () => {
  const [approved] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'Zaakceptowany', 'approved') returning id`, [orgA, beauty]);
  const [ready] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'Czeka', 'ready') returning id`, [orgA, beauty]);
  await queryAs(USERS.client, "select client_mark_published($1)", [approved.id]);
  assert.equal((await one(USERS.ownerA, "select status from posts where id = $1", [approved.id])).status, "published");
  await assert.rejects(queryAs(USERS.client, "select client_mark_published($1)", [ready.id]), /not approved/);
  await assert.rejects(queryAs(USERS.client, "select client_mark_published($1)", [postFit]), /not approved/);
});

test("the organization creator is an administrator", async () => {
  assert.equal((await one(USERS.ownerA, "select role from members where user_id = $1", [USERS.ownerA])).role, "admin");
});

test("an admin adds a manager; a manager invites only clients", async () => {
  await queryAs(USERS.ownerA, "insert into members (org_id, user_id, role) values ($1, $2, 'manager')", [orgA, USERS.manager2]);
  await assert.rejects(queryAs(USERS.manager2, "insert into members (org_id, user_id, role) values ($1, $2, 'manager')", [orgA, USERS.invited]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager2, "insert into members (org_id, user_id, role) values ($1, $2, 'admin')", [orgA, USERS.invited]), /row-level security|tylko Superadmin/);
  await queryAs(USERS.manager2, "insert into members (org_id, user_id, role, client_id) values ($1, $2, 'client', $3)", [orgA, USERS.invited, fit]);
  assert.equal((await one(USERS.ownerA, "select role from members where user_id = $1", [USERS.invited])).role, "client");
});

test("a manager does not delete accounts, change roles or delete clients (but edits them)", async () => {
  assert.equal((await queryAs(USERS.manager, "delete from members where user_id = $1 returning 1", [USERS.fitClient])).length, 0);
  assert.equal((await queryAs(USERS.manager, "update members set role = 'admin' where user_id = $1 returning 1", [USERS.manager])).length, 0);
  assert.equal((await queryAs(USERS.manager, "delete from clients where id = $1 returning id", [fit])).length, 0);
  assert.equal((await one(USERS.ownerA, "select role from members where user_id = $1", [USERS.fitClient])).role, "client");
  assert.equal((await one(USERS.ownerA, "select role from members where user_id = $1", [USERS.manager])).role, "manager");
  assert.equal((await queryAs(USERS.ownerA, "select id from clients where id = $1", [fit])).length, 1);
  assert.equal((await queryAs(USERS.manager, "update clients set scope = 'zmiana' where id = $1 returning id", [fit])).length, 1);
  assert.ok((await queryAs(USERS.manager, "select id from clients")).some((row) => row.id === beauty));
});

test("only an admin deletes a client and a member account", async () => {
  const [tmp] = await queryAs(USERS.ownerA, "insert into clients (org_id, name) values ($1, 'Do usunięcia') returning id", [orgA]);
  assert.equal((await queryAs(USERS.ownerA, "delete from clients where id = $1 returning id", [tmp.id])).length, 1);
  const tmpUser = "00000000-0000-0000-0000-000000000099";
  await db.exec(`insert into auth.users (id, email) values ('${tmpUser}', 'tmp@test.local') on conflict do nothing`);
  await queryAs(USERS.ownerA, "insert into members (org_id, user_id, role, client_id) values ($1, $2, 'client', $3)", [orgA, tmpUser, fit]);
  assert.equal((await queryAs(USERS.ownerA, "delete from members where user_id = $1 returning 1", [tmpUser])).length, 1);
});

test("the last administrator cannot be deleted or demoted", async () => {
  const solo = "00000000-0000-0000-0000-000000000098";
  await db.exec(`insert into auth.users (id, email) values ('${solo}', 'solo@test.local') on conflict do nothing`);
  await one(solo, "select create_organization('Solo') as id");
  await assert.rejects(queryAs(solo, "delete from members where user_id = $1", [solo]), /co najmniej jeden administrator/);
  await assert.rejects(queryAs(solo, "update members set role = 'manager' where user_id = $1", [solo]), /co najmniej jeden administrator/);
});

test("administrator limit: 5 per organization", async () => {
  const extra = Array.from({ length: 5 }, (_, index) => `00000000-0000-0000-0000-0000000001${String(index).padStart(2, "0")}`);
  await db.exec(`insert into auth.users (id, email) values ${extra.map((userId, index) => `('${userId}', 'admin${index}@test.local')`).join(",")}`);
  for (const userId of extra.slice(0, 4)) await queryAs(USERS.superadmin, "insert into members (org_id, user_id, role) values ($1, $2, 'admin')", [orgB, userId]);
  await assert.rejects(queryAs(USERS.superadmin, "insert into members (org_id, user_id, role) values ($1, $2, 'admin')", [orgB, extra[4]]), /Limit administratorów/);
  await queryAs(USERS.ownerB, "update members set role = 'manager' where user_id = $1", [extra[0]]);
  assert.equal((await queryAs(USERS.ownerB, "select * from members where role = 'admin'")).length, 4);
});

test("settings: everyone changes only their own profile, with a valid phone", async () => {
  assert.equal((await queryAs(USERS.client, "update profiles set full_name = 'Anna z BeautyLab', phone = '+48 600 100 200', job_title = 'Marketing' where id = $1 returning id", [USERS.client])).length, 1);
  assert.equal((await queryAs(USERS.client, "update profiles set full_name = 'Hack' where id = $1 returning id", [USERS.ownerA])).length, 0);
  await assert.rejects(queryAs(USERS.client, "update profiles set phone = 'zadzwoń do mnie' where id = $1", [USERS.client]), /check constraint/);
  assert.equal((await one(USERS.ownerA, "select full_name from profiles where id = $1", [USERS.client])).full_name, "Anna z BeautyLab");
});

test("settings: only an administrator changes the company name", async () => {
  assert.equal((await queryAs(USERS.manager, "update organizations set name = 'Przejęta' where id = $1 returning id", [orgA])).length, 0);
  assert.equal((await queryAs(USERS.client, "update organizations set name = 'Przejęta' where id = $1 returning id", [orgA])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "update organizations set name = 'fensi media 2' where id = $1 returning name", [orgA]))[0].name, "fensi media 2");
});

const notes = async (user) => (await queryAs(user, "select kind, title, body, link from notifications order by created_at")).map((notification) => notification.kind);

test("notifications: a post for approval goes only to that company's client", async () => {
  const before = { client: (await notes(USERS.client)).length, manager: (await notes(USERS.manager)).length };
  const [post] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'Rolka do akceptacji', 'ready') returning id`, [orgA, beauty]);
  const [notification] = await queryAs(USERS.client, "select * from notifications where kind = 'post_review' order by created_at desc limit 1");
  assert.equal(notification.body, "Rolka do akceptacji");
  assert.equal(notification.link, `/portal/${beauty}/harmonogram`);
  assert.equal((await notes(USERS.client)).length, before.client + 1);
  assert.equal((await notes(USERS.manager)).length, before.manager);
  assert.equal((await notes(USERS.ownerA)).filter((kind) => kind === "post_review").length, 0);
  assert.ok(post.id);
});

test("notifications: a client decision goes to the whole team (not the client)", async () => {
  const [post] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'Rolka do decyzji', 'ready') returning id`, [orgA, beauty]);
  await queryAs(USERS.client, "select review_post($1, false, 'Krótsze intro')", [post.id]);
  const [notification] = await queryAs(USERS.manager, "select * from notifications where kind = 'post_changes' order by created_at desc limit 1");
  assert.equal(notification.title, "BeautyLab prosi o poprawki");
  assert.match(notification.body, /Krótsze intro/);
  assert.ok((await notes(USERS.ownerA)).includes("post_changes"));
  assert.ok(!(await notes(USERS.client)).includes("post_changes"));
});

test("undoing an approval: a client once, only before publication, the team gets a bell notification", async () => {
  const add = async (status) => (await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'QA cofnięcie', $3) returning id`, [orgA, beauty, status]))[0].id;
  const post = await add("ready");
  await queryAs(USERS.client, "select review_post($1, true)", [post]);
  const before = (await notes(USERS.client)).length;
  await assert.rejects(queryAs(USERS.fitClient, "select undo_post_approval($1)", [post]), /cannot be undone/);
  await queryAs(USERS.client, "select undo_post_approval($1)", [post]);
  assert.equal((await one(USERS.client, "select status from posts where id = $1", [post])).status, "ready");
  assert.equal((await notes(USERS.client)).length, before);
  const [notification] = await queryAs(USERS.manager, "select title, body from notifications where kind = 'post_undo' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "BeautyLab cofnął(a) akceptację", body: "QA cofnięcie" });
  await queryAs(USERS.client, "select review_post($1, true)", [post]);
  await assert.rejects(queryAs(USERS.client, "select undo_post_approval($1)", [post]), /cannot be undone/);
  await assert.rejects(queryAs(USERS.client, "select undo_post_approval($1)", [await add("published")]), /cannot be undone/);
  assert.equal((await queryAs(USERS.client, "update posts set approval_undone_at = null where id = $1 returning 1", [post])).length, 0);
});

test("notifications: a shared file goes to the client, a hidden one does not (until shared)", async () => {
  const count = async () => (await notes(USERS.client)).filter((kind) => kind === "file_shared").length;
  const start = await count();
  await queryAs(USERS.ownerA, "insert into documents (org_id, client_id, title, visible_to_client) values ($1, $2, 'Ukryty brief', false)", [orgA, beauty]);
  assert.equal(await count(), start);
  await queryAs(USERS.ownerA, "update documents set visible_to_client = true where title = 'Ukryty brief'");
  await queryAs(USERS.ownerA, "insert into documents (org_id, client_id, title, visible_to_client) values ($1, $2, 'Raport', true)", [orgA, beauty]);
  assert.equal(await count(), start + 2);
});

test('notifications: everyone sees only their own and can change only "read"', async () => {
  const [mine] = await queryAs(USERS.client, "select id from notifications limit 1");
  assert.equal((await queryAs(USERS.manager, "select * from notifications where id = $1", [mine.id])).length, 0);
  assert.equal((await queryAs(USERS.manager, "update notifications set read_at = now() where id = $1 returning id", [mine.id])).length, 0);
  assert.equal((await queryAs(USERS.client, "update notifications set read_at = now() where id = $1 returning id", [mine.id])).length, 1);
  await assert.rejects(queryAs(USERS.client, "update notifications set title = 'zmiana' where id = $1", [mine.id]), /permission denied/);
  await assert.rejects(queryAs(USERS.client, "insert into notifications (org_id, user_id, kind, title) values ($1, $2, 'x', 'spam')", [orgA, USERS.manager]), /row-level security|permission denied/);
});

test("attempt limits: table not accessible to logged-in users (server with the secret key only)", async () => {
  await assert.rejects(queryAs(USERS.client, "select * from auth_attempts"), /permission denied/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into auth_attempts (kind, key) values ('login', 'email:x')"), /permission denied/);
  await assert.rejects(queryAs(USERS.ownerA, "delete from auth_attempts"), /permission denied/);
});

test("invoices: a manager adds and changes status, only an admin deletes", async () => {
  const [inv] = await queryAs(USERS.manager, `insert into invoices (org_id, client_id, number, amount, issued_on, due_on)
    values ($1, $2, 'QA/1', 1200, current_date, current_date + 14) returning id`, [orgA, beauty]);
  assert.equal((await queryAs(USERS.manager, "update invoices set status = 'paid', paid_at = now() where id = $1 returning id", [inv.id])).length, 1);
  assert.equal((await queryAs(USERS.manager, "delete from invoices where id = $1 returning id", [inv.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "delete from invoices where id = $1 returning id", [inv.id])).length, 1);
});

test("invoices: a client only reads their own, does not add or change", async () => {
  const [mine] = await queryAs(USERS.ownerA, `insert into invoices (org_id, client_id, number, amount, issued_on, due_on)
    values ($1, $2, 'QA/2', 500, current_date, current_date + 7) returning id`, [orgA, beauty]);
  await queryAs(USERS.ownerA, `insert into invoices (org_id, client_id, number, amount, issued_on, due_on)
    values ($1, $2, 'QA/3', 700, current_date, current_date + 7)`, [orgA, fit]);
  const numbers = (await queryAs(USERS.client, "select number from invoices")).map((row) => row.number);
  assert.ok(numbers.includes("QA/2") && !numbers.includes("QA/3"));
  assert.equal((await queryAs(USERS.client, "update invoices set status = 'paid', paid_at = now() where id = $1 returning id", [mine.id])).length, 0);
  await assert.rejects(queryAs(USERS.client, `insert into invoices (org_id, client_id, number, amount, issued_on, due_on)
    values ($1, $2, 'QA/4', 1, current_date, current_date)`, [orgA, beauty]), /row-level security/);
});

test("invoices: the database enforces amount, dates, number and status consistency", async () => {
  const ins = (num, amount, issue, due) => queryAs(USERS.ownerA, `insert into invoices (org_id, client_id, number, amount, issued_on, due_on)
    values ($1, $2, $3, $4, current_date + $5::int, current_date + $6::int)`, [orgA, beauty, num, amount, issue, due]);
  await assert.rejects(ins("QA/5", 0, 0, 7), /invoices_amount_positive/);
  await assert.rejects(ins("QA/6", 100, 7, 0), /invoices_due_after_issue/);
  await assert.rejects(ins("   ", 100, 0, 7), /invoices_number_not_blank/);
  await ins("QA/C1", 100, 0, 7);
  await assert.rejects(ins("QA/C1", 100, 0, 7), /duplicate key/);
  await assert.rejects(queryAs(USERS.ownerA, "update invoices set status = 'paid' where number = 'QA/C1'"), /invoices_paid_at_matches/);
});

test("invoices: new invoice → notification for that company's client", async () => {
  const before = (await notes(USERS.client)).filter((kind) => kind === "invoice_new").length;
  await queryAs(USERS.manager, `insert into invoices (org_id, client_id, number, amount, issued_on, due_on)
    values ($1, $2, 'QA/7', 3500, '2026-12-01', '2026-12-31')`, [orgA, beauty]);
  const [notification] = await queryAs(USERS.client, "select title, body, link from notifications where kind = 'invoice_new' order by created_at desc limit 1");
  assert.equal((await notes(USERS.client)).filter((kind) => kind === "invoice_new").length, before + 1);
  assert.equal(notification.title, "Nowa faktura do opłacenia");
  assert.equal(notification.body, "QA/7 · 3 500,00 PLN · termin 31.12.2026");
  assert.equal(notification.link, `/portal/${beauty}/platnosci`);
  assert.ok(!(await notes(USERS.ownerA)).includes("invoice_new"));
});

test("packages: the team manages, a client sees only their assigned one, another company nothing", async () => {
  const [start] = await queryAs(USERS.manager, "insert into packages (org_id, name, price) values ($1, 'QA Start', 1500) returning id", [orgA]);
  const [pro] = await queryAs(USERS.ownerA, "insert into packages (org_id, name, price) values ($1, 'QA Pro', 3500) returning id", [orgA]);
  await queryAs(USERS.ownerA, "update clients set package_id = $1 where id = $2", [start.id, beauty]);
  assert.deepEqual((await queryAs(USERS.client, "select name from packages where name like 'QA %'")).map((row) => row.name), ["QA Start"]);
  assert.equal((await queryAs(USERS.client, "update packages set price = 1 where id = $1 returning id", [start.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from packages where id in ($1, $2)", [start.id, pro.id])).length, 0);
  await assert.rejects(queryAs(USERS.ownerA, "insert into packages (org_id, name, price) values ($1, 'QA Start', 10)", [orgA]), /duplicate key/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into packages (org_id, name, price) values ($1, 'QA Ujemny', -1)", [orgA]), /check constraint/);
  await queryAs(USERS.ownerA, "delete from packages where id = $1", [start.id]);
  assert.equal((await one(USERS.ownerA, "select package_id from clients where id = $1", [beauty])).package_id, null);
});

test("packages: cannot assign a package from another organization to a client", async () => {
  const [foreign] = await queryAs(USERS.ownerB, "insert into packages (org_id, name, price) values ($1, 'QA Obcy', 100) returning id", [orgB]);
  await assert.rejects(queryAs(USERS.ownerA, "update clients set package_id = $1 where id = $2", [foreign.id, fit]), /foreign key/);
});

test("post chat: a client writes on their post, the team gets a notification and vice versa", async () => {
  const [post] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'QA czat', 'ready') returning id`, [orgA, beauty]);
  await queryAs(USERS.client, "insert into post_messages (org_id, post_id, body) values ($1, $2, 'Czy można jaśniejsze zdjęcie?')", [orgA, post.id]);
  const [toTeam] = await queryAs(USERS.manager, "select title, body, link from notifications where kind = 'post_message' order by created_at desc limit 1");
  assert.deepEqual(toTeam, { title: "BeautyLab napisał(a) przy poście", body: "QA czat: Czy można jaśniejsze zdjęcie?", link: `/kalendarz/${post.id}` });
  assert.ok(!(await notes(USERS.client)).includes("post_message"));

  await queryAs(USERS.manager, "insert into post_messages (org_id, post_id, body) values ($1, $2, 'Jasne, poprawimy.')", [orgA, post.id]);
  const [toClient] = await queryAs(USERS.client, "select title, link from notifications where kind = 'post_message' order by created_at desc limit 1");
  assert.deepEqual(toClient, { title: "Nowa wiadomość od agencji", link: `/portal/${beauty}/harmonogram` });
  assert.deepEqual((await queryAs(USERS.client, "select body from post_messages where post_id = $1 order by created_at", [post.id])).map((row) => row.body),
    ["Czy można jaśniejsze zdjęcie?", "Jasne, poprawimy."]);
});

test("post chat: a client cannot read or write on drafts and others' posts, cannot impersonate", async () => {
  const [draft] = await queryAs(USERS.ownerA, `insert into posts (org_id, client_id, platform, title, status)
    values ($1, $2, 'instagram', 'QA szkic czat', 'draft') returning id`, [orgA, beauty]);
  await queryAs(USERS.manager, "insert into post_messages (org_id, post_id, body) values ($1, $2, 'wewnętrzna notatka')", [orgA, draft.id]);
  assert.equal((await queryAs(USERS.client, "select * from post_messages where post_id = $1", [draft.id])).length, 0);
  assert.ok(!(await queryAs(USERS.client, "select body from notifications where kind = 'post_message'")).some((notification) => notification.body.includes("wewnętrzna")));
  await assert.rejects(queryAs(USERS.client, "insert into post_messages (org_id, post_id, body) values ($1, $2, 'x')", [orgA, draft.id]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into post_messages (org_id, post_id, body) values ($1, $2, 'x')", [orgA, postFit]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into post_messages (org_id, post_id, author_id, body) values ($1, $2, $3, 'x')", [orgA, postBeauty, USERS.manager]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into post_messages (org_id, post_id, body) values ($1, $2, 'x')", [orgA, postBeauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into post_messages (org_id, post_id, body) values ($1, $2, '   ')", [orgA, postBeauty]), /check constraint/);
});

test("templates: only the team of its company; clients do not see them", async () => {
  await queryAs(USERS.manager, "insert into caption_templates (org_id, client_id, name, body) values ($1, $2, 'QA Rolka', '#beauty #rolka')", [orgA, beauty]);
  assert.equal((await queryAs(USERS.ownerA, "select * from caption_templates where name = 'QA Rolka'")).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from caption_templates")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from caption_templates where name = 'QA Rolka'")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into caption_templates (org_id, name, body) values ($1, 'x', 'y')", [orgA]), /row-level security/);
  await queryAs(USERS.manager, "insert into inspirations (org_id, client_id, url, platform, format, hook, tags) values ($1, $2, 'https://instagram.com/p/qa', 'instagram', 'Rolka', 'QA hook', '{metamorfoza}')", [orgA, beauty]);
  assert.equal((await queryAs(USERS.ownerA, "select * from inspirations where hook = 'QA hook'")).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from inspirations")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from inspirations")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into inspirations (org_id, url) values ($1, 'https://x.pl')", [orgA]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into inspirations (org_id, url) values ($1, 'javascript:alert(1)')", [orgA]), /check constraint/);
  await queryAs(USERS.manager, "insert into competitors (org_id, client_id, name, profile, platform, posts_per_week) values ($1, $2, 'QA Studio', '@qa.studio', 'instagram', 4)", [orgA, beauty]);
  assert.equal((await queryAs(USERS.ownerA, "select * from competitors where name = 'QA Studio'")).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from competitors")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from competitors")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into competitors (org_id, client_id, name) values ($1, $2, 'x')", [orgA, beauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into competitors (org_id, client_id, name, profile) values ($1, $2, 'x', 'javascript:alert(1)')", [orgA, beauty]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "insert into competitors (org_id, client_id, name, posts_per_week) values ($1, $2, 'x', 101)", [orgA, beauty]), /check constraint/);
});

test("files: storage accepts only safe types (no SVG/HTML), 50 MB limit", async () => {
  const { allowed_mime_types: types, file_size_limit: limit } = (await db.query("select allowed_mime_types, file_size_limit from storage.buckets where id = 'files'")).rows[0];
  assert.ok(types.includes("application/pdf") && types.includes("image/jpeg") && types.includes("video/mp4"));
  for (const bad of ["image/svg+xml", "text/html", "application/javascript", "application/x-msdownload"]) assert.ok(!types.includes(bad), bad);
  assert.equal(Number(limit), 50 * 1024 * 1024);
});

test("avatars: everyone uploads and deletes only in their own folder; the profile points only to their own file", async () => {
  const mine = `${USERS.client}/11111111-1111-4111-8111-111111111111.webp`;
  await queryAs(USERS.client, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [mine]);
  await assert.rejects(queryAs(USERS.client, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${USERS.manager}/x.webp`]), /row-level security/);
  assert.equal((await queryAs(USERS.manager, "delete from storage.objects where name = $1 returning name", [mine])).length, 0);
  assert.equal((await queryAs(USERS.client, "update profiles set avatar_path = $1 where id = $2 returning id", [mine, USERS.client])).length, 1);
  await assert.rejects(queryAs(USERS.client, "update profiles set avatar_path = $1 where id = $2", [`${USERS.manager}/11111111-1111-4111-8111-111111111111.webp`, USERS.client]), /avatar_path_own_folder/);
  await assert.rejects(queryAs(USERS.client, "update profiles set avatar_path = '../x.webp' where id = $1", [USERS.client]), /avatar_path_own_folder/);
  await assert.rejects(queryAs(USERS.client, "update profiles set avatar_path = $1 where id = $2", [`${USERS.client}/11111111-1111-4111-8111-111111111111.svg`, USERS.client]), /avatar_path_own_folder/);
  assert.equal((await queryAs(USERS.client, "update profiles set avatar_path = $1 where id = $2 returning id", [`${USERS.client}/11111111-1111-4111-8111-111111111111.jpg`, USERS.client])).length, 1);
  await queryAs(USERS.client, "update profiles set avatar_path = $1 where id = $2", [mine, USERS.client]);
  assert.equal((await one(USERS.manager, "select avatar_path from profiles where id = $1", [USERS.client])).avatar_path, mine);
  assert.equal((await queryAs(USERS.ownerB, "select avatar_path from profiles where id = $1", [USERS.client])).length, 0);
});

test("avatars: storage only WebP/JPG (and PNG for the agency logo) up to 1 MB, no SVG", async () => {
  const bucket = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'")).rows[0];
  assert.deepEqual([bucket.public, Number(bucket.file_size_limit), bucket.allowed_mime_types], [true, 1048576, ["image/webp", "image/jpeg", "image/png"]]);
});

test("post author: saved automatically and cannot be forged when adding", async () => {
  const [post] = await queryAs(USERS.manager, `insert into posts (org_id, client_id, platform, title) values ($1, $2, 'instagram', 'QA autor') returning created_by`, [orgA, beauty]);
  assert.equal(post.created_by, USERS.manager);
  const [forged] = await queryAs(USERS.manager, `insert into posts (org_id, client_id, platform, title, created_by) values ($1, $2, 'instagram', 'QA autor 2', $3) returning created_by`, [orgA, beauty, USERS.ownerA]);
  assert.equal(forged.created_by, USERS.manager);
});

test("tasks: the assignee can only be an Administrator or Manager of that company", async () => {
  const [task] = await queryAs(USERS.manager, "insert into tasks (org_id, title, assignee_id) values ($1, 'QA przypisanie', $2) returning id", [orgA, USERS.ownerA]);
  await assert.rejects(queryAs(USERS.manager, "update tasks set assignee_id = $1 where id = $2", [USERS.client, task.id]), /tylko Administrator albo Manager/);
  await assert.rejects(queryAs(USERS.manager, "update tasks set assignee_id = $1 where id = $2", [USERS.ownerB, task.id]), /tylko Administrator albo Manager/);
  assert.equal((await queryAs(USERS.manager, "update tasks set assignee_id = null, title = 'QA zmieniony' where id = $1 returning id", [task.id])).length, 1);
});

test("tasks: assignment = notification (bell only) for that person; you are not notified about yourself", async () => {
  const count = async (user) => (await queryAs(user, "select 1 from notifications where kind = 'task_assigned'")).length;
  const before = { admin: await count(USERS.ownerA), manager: await count(USERS.manager) };
  const [task] = await queryAs(USERS.manager, "insert into tasks (org_id, title, assignee_id) values ($1, 'QA dla admina', $2) returning id", [orgA, USERS.ownerA]);
  const [notification] = await queryAs(USERS.ownerA, "select title, body, link from notifications where kind = 'task_assigned' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Przypisano Ci zadanie", body: "QA dla admina", link: `/zadania/${task.id}` });
  assert.equal(await count(USERS.ownerA), before.admin + 1);
  await queryAs(USERS.manager, "update tasks set assignee_id = $1 where id = $2", [USERS.manager, task.id]);
  assert.equal(await count(USERS.manager), before.manager);
  await queryAs(USERS.manager, "update tasks set title = 'QA tylko tytuł' where id = $1", [task.id]);
  assert.equal(await count(USERS.ownerA), before.admin + 1);
});

test("several platforms on a post: the list and the old column agree, only known platforms", async () => {
  const [old] = await queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, title) values ($1, $2, 'tiktok', 'QA stary kod') returning id, platforms", [orgA, beauty]);
  assert.deepEqual(old.platforms, ["tiktok"]);
  await queryAs(USERS.manager, "update posts set platform = 'facebook' where id = $1", [old.id]);
  assert.deepEqual((await one(USERS.manager, "select platforms from posts where id = $1", [old.id])).platforms, ["facebook"]);
  const [post] = await queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, platforms, title) values ($1, $2, 'x', $3, 'QA wiele') returning platform, platforms",
    [orgA, beauty, ["instagram", "facebook"]]);
  assert.deepEqual([post.platform, post.platforms], ["instagram", ["instagram", "facebook"]]);
  await assert.rejects(queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, platforms, title) values ($1, $2, 'youtube', '{youtube}', 'QA zła')", [orgA, beauty]), /check constraint/);
});

test("administrative task types (Z1) save in the database", async () => {
  const types = (await db.query("select unnest(enum_range(null::task_type))::text as t")).rows.map((row) => row.t);
  for (const type of ["invoice", "email", "follow_up", "phone", "sms", "client_note", "studio"]) assert.ok(types.includes(type), type);
  const [row] = await queryAs(USERS.manager, "insert into tasks (org_id, title, type) values ($1, 'QA faktura', 'invoice') returning type", [orgA]);
  assert.equal(row.type, "invoice");
});

test("task (Z2): watchers, approver, change history and bell notifications; client and another agency nothing", async () => {
  const [task] = await queryAs(USERS.manager, "insert into tasks (org_id, title, assignee_id, due_at) values ($1, 'QA obserwowane', $2, now() + interval '2 days') returning id", [orgA, USERS.manager]);
  const bells = async (user, kind) => (await queryAs(user, "select title from notifications where kind = $1 and link = $2", [kind, `/zadania/${task.id}`])).map((notification) => notification.title);
  await queryAs(USERS.manager, "insert into task_watchers (org_id, task_id, user_id) values ($1, $2, $3)", [orgA, task.id, USERS.ownerA]);
  assert.deepEqual(await bells(USERS.ownerA, "task_watch"), ["Obserwujesz zadanie"]);
  await assert.rejects(queryAs(USERS.manager, "insert into task_watchers (org_id, task_id, user_id) values ($1, $2, $3)", [orgA, task.id, USERS.client]), /tylko Administrator albo Manager/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into task_watchers (org_id, task_id, user_id) values ($1, $2, $3)", [orgA, task.id, USERS.ownerB]), /row-level security|tylko Administrator albo Manager/);

  await queryAs(USERS.manager, "update tasks set status = 'review', approver_id = $2, title = 'QA obserwowane 2' where id = $1", [task.id, USERS.ownerA]);
  assert.deepEqual(await bells(USERS.ownerA, "task_watch"), ["Obserwujesz zadanie", "Zmiana w zadaniu"]);
  assert.deepEqual(await bells(USERS.ownerA, "task_approve"), ["Do zatwierdzenia"]);
  await assert.rejects(queryAs(USERS.manager, "update tasks set approver_id = $2 where id = $1", [task.id, USERS.client]), /Zatwierdzać może tylko/);

  const log = await queryAs(USERS.ownerA, "select field, old_value, new_value, actor_id from task_events where task_id = $1 order by created_at, field", [task.id]);
  assert.deepEqual(log.map((entry) => entry.field), ["created", "watcher_added", "approver", "status", "title"]);
  assert.deepEqual(log.find((entry) => entry.field === "status"), { field: "status", old_value: "todo", new_value: "review", actor_id: USERS.manager });
  assert.equal((await queryAs(USERS.client, "select * from task_events where task_id = $1", [task.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from task_events where task_id = $1", [task.id])).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into task_events (org_id, task_id, field) values ($1, $2, 'status')", [orgA, task.id]), /row-level security/);

  await queryAs(USERS.manager, "insert into task_comments (org_id, task_id, body) values ($1, $2, 'QA komentarz dla obserwujących')", [orgA, task.id]);
  assert.equal((await bells(USERS.ownerA, "task_comment")).length, 1);
  await queryAs(USERS.manager, "delete from task_watchers where task_id = $1", [task.id]);
  assert.equal((await one(USERS.manager, "select field from task_events where task_id = $1 order by created_at desc limit 1", [task.id])).field, "watcher_removed");
  await queryAs(USERS.manager, "delete from tasks where id = $1", [task.id]);
  assert.equal((await queryAs(USERS.ownerA, "select * from task_events where task_id = $1", [task.id])).length, 0);
});

test("private task (Z3): only the author sees and changes it, along with comments and history; nobody else gets it", async () => {
  const [task] = await queryAs(USERS.manager, "insert into tasks (org_id, title, is_private, assignee_id, visible_to_client) values ($1, 'QA prywatne follow-upy', true, $2, true) returning id, visible_to_client", [orgA, USERS.manager]);
  assert.equal(task.visible_to_client, false);
  await queryAs(USERS.manager, "insert into task_comments (org_id, task_id, body) values ($1, $2, 'QA notatka dla siebie')", [orgA, task.id]);
  for (const user of [USERS.ownerA, USERS.manager2, USERS.client, USERS.ownerB]) {
    assert.equal((await queryAs(user, "select * from tasks where id = $1", [task.id])).length, 0, user);
    assert.equal((await queryAs(user, "select * from task_comments where task_id = $1", [task.id])).length, 0, user);
    assert.equal((await queryAs(user, "select * from task_events where task_id = $1", [task.id])).length, 0, user);
  }
  assert.equal((await queryAs(USERS.ownerA, "update tasks set title = 'x' where id = $1 returning 1", [task.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "delete from tasks where id = $1 returning 1", [task.id])).length, 0);
  await assert.rejects(queryAs(USERS.manager, "update tasks set assignee_id = $2 where id = $1", [task.id, USERS.ownerA]), /tylko Ciebie/);
  await assert.rejects(queryAs(USERS.manager, "insert into task_watchers (org_id, task_id, user_id) values ($1, $2, $3)", [orgA, task.id, USERS.ownerA]), /nikt nie obserwuje/);
  await assert.rejects(queryAs(USERS.manager, "insert into tasks (org_id, title, is_private, created_by) values ($1, 'QA cudze', true, $2)", [orgA, USERS.ownerA]), /row-level security/);
  const [sharedTask] = await queryAs(USERS.manager, "insert into tasks (org_id, title) values ($1, 'QA było wspólne') returning id", [orgA]);
  await queryAs(USERS.manager, "insert into task_watchers (org_id, task_id, user_id) values ($1, $2, $3)", [orgA, sharedTask.id, USERS.ownerA]);
  await queryAs(USERS.manager, "update tasks set is_private = true where id = $1", [sharedTask.id]);
  assert.equal((await queryAs(USERS.manager, "select * from task_watchers where task_id = $1", [sharedTask.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "select * from tasks where id = $1", [sharedTask.id])).length, 0);
  await queryAs(USERS.manager, "delete from tasks where id = any($1)", [[task.id, sharedTask.id]]);
});

test("team notes about a client (Z7): the whole team reads, client and another agency nothing, only the author deletes", async () => {
  const [note] = await queryAs(USERS.manager, "insert into client_notes (org_id, client_id, body) values ($1, $2, 'QA on jest wymagający, dzwonić po 15') returning id", [orgA, beauty]);
  assert.equal((await queryAs(USERS.ownerA, "select * from client_notes where id = $1", [note.id])).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from client_notes where client_id = $1", [beauty])).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from client_notes where id = $1", [note.id])).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into client_notes (org_id, client_id, body) values ($1, $2, 'x')", [orgA, beauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_notes (org_id, client_id, body, author_id) values ($1, $2, 'x', $3)", [orgA, beauty, USERS.ownerA]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_notes (org_id, client_id, body) values ($1, $2, '   ')", [orgA, beauty]), /check constraint/);
  assert.equal((await queryAs(USERS.ownerA, "delete from client_notes where id = $1 returning 1", [note.id])).length, 0);
  assert.equal((await queryAs(USERS.manager, "update client_notes set body = 'x' where id = $1 returning 1", [note.id])).length, 0);
  assert.equal((await queryAs(USERS.manager, "delete from client_notes where id = $1 returning 1", [note.id])).length, 1);
});

test('calendar (K1/K2): team events, private ones as "busy", a blocker blocks a task due date, shoot with a studio', async () => {
  const [meet] = await queryAs(USERS.manager, "insert into calendar_events (org_id, kind, title, starts_at, ends_at, attendees) values ($1, 'meeting', 'QA call Ziarno', '2027-03-01 10:00+01', '2027-03-01 11:00+01', $2) returning id", [orgA, [USERS.manager, USERS.ownerA]]);
  const [priv] = await queryAs(USERS.manager, "insert into calendar_events (org_id, kind, title, starts_at, ends_at) values ($1, 'private', 'QA lekarz', '2027-03-01 12:00+01', '2027-03-01 13:00+01') returning id", [orgA]);
  assert.equal((await queryAs(USERS.ownerA, "select * from calendar_events where id = $1", [meet.id])).length, 1);
  assert.equal((await queryAs(USERS.ownerA, "select * from calendar_events where id = $1", [priv.id])).length, 0);
  const busy = await queryAs(USERS.ownerA, "select id, created_by from calendar_busy('2027-03-01', '2027-03-02')");
  assert.deepEqual(busy.map((slot) => [slot.id, slot.created_by]), [[priv.id, USERS.manager]]);
  assert.equal((await queryAs(USERS.manager, "select * from calendar_busy('2027-03-01', '2027-03-02')")).length, 0);
  assert.equal((await queryAs(USERS.client, "select * from calendar_events")).length, 0);
  assert.equal((await queryAs(USERS.client, "select * from calendar_busy('2027-03-01', '2027-03-02')")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from calendar_events where id = $1", [meet.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "update calendar_events set title = 'x' where id = $1 returning 1", [meet.id])).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into calendar_events (org_id, kind, title, starts_at, ends_at, attendees) values ($1, 'meeting', 'x', now(), now() + interval '1 hour', $2)", [orgA, [USERS.client]]), /tylko osoby z zespołu/);
  await assert.rejects(queryAs(USERS.manager, "insert into calendar_events (org_id, kind, title, starts_at, ends_at) values ($1, 'meeting', 'x', now(), now() - interval '1 hour')", [orgA]), /check constraint/);

  await queryAs(USERS.manager, "insert into calendar_events (org_id, kind, title, starts_at, ends_at) values ($1, 'blocker', 'QA skupienie', '2027-03-02 08:00+01', '2027-03-02 10:00+01')", [orgA]);
  await assert.rejects(queryAs(USERS.ownerA, "insert into tasks (org_id, title, assignee_id, due_at) values ($1, 'QA w blokerze', $2, '2027-03-02 09:00+01')", [orgA, USERS.manager]), /blokerze tej osoby/);
  const [ok] = await queryAs(USERS.ownerA, "insert into tasks (org_id, title, assignee_id, due_at) values ($1, 'QA po blokerze', $2, '2027-03-02 10:00+01') returning id", [orgA, USERS.manager]);
  await assert.rejects(queryAs(USERS.ownerA, "update tasks set due_at = '2027-03-02 08:30+01' where id = $1", [ok.id]), /blokerze/);
  await queryAs(USERS.ownerA, "update tasks set assignee_id = $2, due_at = '2027-03-02 08:30+01' where id = $1", [ok.id, USERS.ownerA]);

  const [shoot] = await queryAs(USERS.manager, "insert into shoots (org_id, client_id, starts_at, studio, location) values ($1, $2, '2027-03-03 09:00+01', 'QA Light Room', 'ul. Długa 5') returning id, studio", [orgA, beauty]);
  assert.equal(shoot.studio, "QA Light Room");
  await queryAs(USERS.manager, "delete from shoots where id = $1", [shoot.id]);
  await queryAs(USERS.manager, "delete from calendar_events where org_id = $1 and title like 'QA%'", [orgA]);
  await queryAs(USERS.ownerA, "delete from tasks where id = $1", [ok.id]);
});

test("posts ↔ tasks: linking only within the company, deleting a task unlinks the post", async () => {
  const [task] = await queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title) values ($1, $2, 'QA zadanie z postem') returning id", [orgA, beauty]);
  const [post] = await queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, title, task_id) values ($1, $2, 'instagram', 'QA post zadania', $3) returning id", [orgA, beauty, task.id]);
  const [foreign] = await queryAs(USERS.ownerB, "insert into tasks (org_id, title) values ($1, 'QA obce') returning id", [orgB]);
  await assert.rejects(queryAs(USERS.manager, "update posts set task_id = $1 where id = $2", [foreign.id, post.id]), /nie należy do tej firmy/);
  await queryAs(USERS.ownerA, "delete from tasks where id = $1", [task.id]);
  assert.equal((await one(USERS.ownerA, "select task_id from posts where id = $1", [post.id])).task_id, null);
});

test('client: a new one starts at the "contract" stage, unknown stage rejected', async () => {
  const [client] = await queryAs(USERS.ownerA, "insert into clients (org_id, name) values ($1, 'QA Nowy klient') returning stage, start_date", [orgA]);
  assert.deepEqual(client, { stage: "umowa", start_date: null });
  await assert.rejects(queryAs(USERS.ownerA, "update clients set stage = 'cokolwiek' where name = 'QA Nowy klient'"), /check constraint/);
  assert.equal((await queryAs(USERS.manager, "update clients set stage = 'start', start_date = '2026-11-05' where name = 'QA Nowy klient' returning id")).length, 1);
});

test("tasks from a template: each template once per client", async () => {
  await queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title, template_key) values ($1, $2, 'QA Strategia', 'onboarding:strategy')", [orgA, fit]);
  await assert.rejects(queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title, template_key) values ($1, $2, 'QA Strategia 2', 'onboarding:strategy')", [orgA, fit]), /duplicate key/);
  await queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title, template_key) values ($1, $2, 'QA Strategia', 'onboarding:strategy')", [orgA, beauty]);
  await queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title) values ($1, $2, 'QA zwykłe'), ($1, $2, 'QA zwykłe')", [orgA, fit]);
});

test("questionnaire: a client fills in their own, the team reads and gets a notification, strangers nothing", async () => {
  const before = (await notes(USERS.manager)).filter((kind) => kind === "questionnaire").length;
  await queryAs(USERS.client, "insert into client_questionnaires (org_id, client_id, answers) values ($1, $2, $3)", [orgA, beauty, { cele: "Więcej rezerwacji" }]);
  assert.equal((await notes(USERS.manager)).filter((kind) => kind === "questionnaire").length, before);
  await queryAs(USERS.client, "update client_questionnaires set submitted_at = now() where client_id = $1", [beauty]);
  const [notification] = await queryAs(USERS.manager, "select title, link from notifications where kind = 'questionnaire' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "BeautyLab wypełnił(a) kwestionariusz startowy", link: `/klienci/${beauty}` });
  assert.equal((await one(USERS.ownerA, "select answers->>'cele' as c from client_questionnaires where client_id = $1", [beauty])).c, "Więcej rezerwacji");
  await assert.rejects(queryAs(USERS.client, "insert into client_questionnaires (org_id, client_id) values ($1, $2)", [orgA, fit]), /row-level security/);
  assert.equal((await queryAs(USERS.ownerB, "select * from client_questionnaires where client_id = $1", [beauty])).length, 0);
  await assert.rejects(queryAs(USERS.client, "update client_questionnaires set answers = '[]' where client_id = $1", [beauty]), /check constraint/);
  const full = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`q${index}`, "ąę".repeat(1000)]));
  await queryAs(USERS.client, "update client_questionnaires set answers = $2 where client_id = $1", [beauty, full]);
});

test("files from a client: added only to their own folder (visible to them), the team gets a notification", async () => {
  const before = (await notes(USERS.manager)).filter((kind) => kind === "file_uploaded").length;
  const path = `${orgA}/${beauty}/qa-logo.png`;
  await queryAs(USERS.client, "insert into storage.objects (bucket_id, name, owner_id) values ('files', $1, $2)", [path, USERS.client]);
  await assert.rejects(queryAs(USERS.client, "insert into storage.objects (bucket_id, name) values ('files', $1)", [`${orgA}/${fit}/x.png`]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into storage.objects (bucket_id, name) values ('files', $1)", [`${orgA}/general/x.png`]), /row-level security/);
  const [doc] = await queryAs(USERS.client, `insert into documents (org_id, client_id, title, kind, storage_path, visible_to_client)
    values ($1, $2, 'QA Logo', 'materiał', $3, true) returning id`, [orgA, beauty, path]);
  const [notification] = await queryAs(USERS.manager, "select title, body, link from notifications where kind = 'file_uploaded' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "BeautyLab przesłał(a) plik", body: "QA Logo", link: `/klienci/${beauty}` });
  assert.equal((await notes(USERS.manager)).filter((kind) => kind === "file_uploaded").length, before + 1);
  await assert.rejects(queryAs(USERS.client, "insert into documents (org_id, client_id, title, visible_to_client) values ($1, $2, 'QA ukryty', false)", [orgA, beauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into documents (org_id, client_id, title, visible_to_client) values ($1, $2, 'QA cudzy', true)", [orgA, fit]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into documents (org_id, client_id, title, visible_to_client, uploaded_by) values ($1, $2, 'QA podszyty', true, $3)", [orgA, beauty, USERS.manager]), /row-level security/);
  const [agency] = await queryAs(USERS.ownerA, "insert into documents (org_id, client_id, title, visible_to_client) values ($1, $2, 'QA od agencji', true) returning id", [orgA, beauty]);
  assert.equal((await queryAs(USERS.client, "delete from documents where id = $1 returning id", [agency.id])).length, 0);
  assert.equal((await queryAs(USERS.client, "delete from documents where id = $1 returning id", [doc.id])).length, 1);
  assert.equal((await queryAs(USERS.client, "delete from storage.objects where name = $1 returning name", [path])).length, 1);
});

test("general chat: a client talks only about their company, the team sees everything and gets a notification", async () => {
  await queryAs(USERS.client, "insert into chat_messages (org_id, client_id, body) values ($1, $2, 'QA pytanie od klienta')", [orgA, beauty]);
  const [toTeam] = await queryAs(USERS.manager, "select title, link from notifications where kind = 'client_message' order by created_at desc limit 1");
  assert.deepEqual(toTeam, { title: "BeautyLab napisał(a)", link: `/wiadomosci/klient/${beauty}` });
  await queryAs(USERS.manager, "insert into chat_messages (org_id, client_id, body) values ($1, $2, 'QA odpowiedź agencji')", [orgA, beauty]);
  const [toClient] = await queryAs(USERS.client, "select title, link from notifications where kind = 'client_message' order by created_at desc limit 1");
  assert.deepEqual(toClient, { title: "Nowa wiadomość od agencji", link: `/portal/${beauty}/wiadomosci` });
  assert.ok(!(await queryAs(USERS.fitClient, "select kind from notifications")).some((notification) => notification.kind === "client_message"));
  assert.deepEqual((await queryAs(USERS.client, "select body from chat_messages where client_id = $1 order by created_at", [beauty])).map((row) => row.body),
    ["QA pytanie od klienta", "QA odpowiedź agencji"]);
  assert.equal((await queryAs(USERS.fitClient, "select * from chat_messages")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from chat_messages")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into chat_messages (org_id, client_id, body) values ($1, $2, 'x')", [orgA, fit]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into chat_messages (org_id, client_id, author_id, body) values ($1, $2, $3, 'x')", [orgA, beauty, USERS.manager]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into chat_messages (org_id, client_id, body) values ($1, $2, 'x')", [orgA, beauty]), /row-level security/);
});

test("team chat: team only, a client neither reads nor writes", async () => {
  await queryAs(USERS.ownerA, "insert into chat_messages (org_id, body) values ($1, 'QA wiadomość zespołowa')", [orgA]);
  const [notification] = await queryAs(USERS.manager, "select title, link from notifications where kind = 'team_message' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Nowa wiadomość w czacie zespołu", link: "/wiadomosci/zespol" });
  assert.equal((await queryAs(USERS.client, "select * from chat_messages where client_id is null")).length, 0);
  assert.ok(!(await queryAs(USERS.client, "select kind from notifications")).some((notification) => notification.kind === "team_message"));
  await assert.rejects(queryAs(USERS.client, "insert into chat_messages (org_id, body) values ($1, 'x')", [orgA]), /row-level security/);
});

test("task chat: comment → bell for the task assignee, the author and previous writers (not yourself)", async () => {
  const count = async (user) => (await queryAs(user, "select 1 from notifications where kind = 'task_comment'")).length;
  const [task] = await queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title, assignee_id, visible_to_client) values ($1, $2, 'QA czat zadania', $3, true) returning id", [orgA, beauty, USERS.manager]);
  const before = { admin: await count(USERS.ownerA), manager: await count(USERS.manager) };
  await queryAs(USERS.ownerA, "insert into task_comments (org_id, task_id, body) values ($1, $2, 'QA zrób proszę do piątku')", [orgA, task.id]);
  const [notification] = await queryAs(USERS.manager, "select title, link from notifications where kind = 'task_comment' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Nowy komentarz: QA czat zadania", link: `/zadania/${task.id}` });
  assert.equal(await count(USERS.ownerA), before.admin);
  await queryAs(USERS.manager, "insert into task_comments (org_id, task_id, body) values ($1, $2, 'QA ok')", [orgA, task.id]);
  assert.equal(await count(USERS.ownerA), before.admin + 1);
  const [free] = await queryAs(USERS.manager, "insert into tasks (org_id, client_id, title, visible_to_client, created_by) values ($1, $2, 'QA bez osoby', true, null) returning id", [orgA, beauty]);
  const managerCountBefore = await count(USERS.manager);
  await queryAs(USERS.client, "select add_client_comment($1, 'QA pytanie klienta')", [free.id]);
  assert.equal(await count(USERS.manager), managerCountBefore + 1);
  assert.equal(await count(USERS.client), 0);
});

test("mail history: only the team of its company, entries immutable, sender cannot be forged", async () => {
  await queryAs(USERS.manager, "insert into client_emails (org_id, client_id, template, to_email, subject, body) values ($1, $2, '15', 'k@test.local', 'QA temat', 'QA treść')", [orgA, beauty]);
  assert.equal((await queryAs(USERS.ownerA, "select * from client_emails where client_id = $1", [beauty])).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from client_emails")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from client_emails")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into client_emails (org_id, client_id, to_email, subject, body) values ($1, $2, 'a', 'b', 'c')", [orgA, beauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_emails (org_id, client_id, to_email, subject, body, sent_by) values ($1, $2, 'a', 'b', 'c', $3)", [orgA, beauty, USERS.ownerA]), /row-level security/);
  assert.equal((await queryAs(USERS.ownerA, "update client_emails set subject = 'x' returning 1")).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "delete from client_emails returning 1")).length, 0);
});

test("post for approval: the send time is saved (for reminders), again after revisions", async () => {
  const [post] = await queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, title, status) values ($1, $2, 'instagram', 'QA przypomnienie', 'draft') returning id, review_since", [orgA, beauty]);
  assert.equal(post.review_since, null);
  const [updated] = await queryAs(USERS.manager, "update posts set status = 'ready' where id = $1 returning review_since", [post.id]);
  assert.ok(updated.review_since instanceof Date);
  const [same] = await queryAs(USERS.manager, "update posts set title = 'QA przypomnienie 2' where id = $1 returning review_since", [post.id]);
  assert.equal(same.review_since.getTime(), updated.review_since.getTime());
});

test('approval batch: numbers, one notification, "approve all", history and revision rounds', async () => {
  const makePost = async (title, status = "draft") => (await one(USERS.manager,
    "insert into posts (org_id, client_id, platform, title, status, publish_at) values ($1, $2, 'instagram', $3, $4, now() + interval '5 days') returning id", [orgA, beauty, title, status])).id;
  const [firstPost, secondPost, draftPost] = [await makePost("QA paczka 1"), await makePost("QA paczka 2"), await makePost("QA paczka szkic")];
  const notes = async () => (await queryAs(USERS.client, "select title from notifications where kind = 'post_review'")).length;
  const before = await notes();
  const due = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await assert.rejects(queryAs(USERS.client, "select send_review_batch($1, $2, $3)", [beauty, [firstPost], due]), /not allowed/);
  await assert.rejects(queryAs(USERS.ownerB, "select send_review_batch($1, $2, $3)", [beauty, [firstPost], due]), /not allowed/);
  const batchNumber = (await one(USERS.manager, "select send_review_batch($1, $2, $3) as n", [beauty, [firstPost, secondPost, postFit], due])).n;
  assert.ok(batchNumber >= 1);
  assert.equal(await notes(), before + 1);
  assert.match((await one(USERS.client, "select body from notifications where kind = 'post_review' order by created_at desc limit 1")).body, /^2 materiały — odpowiedź do/);
  const posts = await queryAs(USERS.client, "select id, status, batch_pos from posts where id = any($1) order by batch_pos", [[firstPost, secondPost, draftPost]]);
  assert.deepEqual(posts.map((post) => [post.status, post.batch_pos]), [["ready", 1], ["ready", 2]]);
  assert.equal((await one(USERS.ownerA, "select status from posts where id = $1", [postFit])).status, "ready");

  await queryAs(USERS.client, "select review_post($1, false, 'QA krótsze intro')", [firstPost]);
  const [{ batch_id }] = await queryAs(USERS.client, "select batch_id from posts where id = $1", [firstPost]);
  assert.equal((await one(USERS.client, "select approve_batch($1) as c", [batch_id])).c, 1);
  assert.equal((await one(USERS.manager, "select body from notifications where kind = 'post_approved' order by created_at desc limit 1")).body, "1 materiał");
  assert.deepEqual((await queryAs(USERS.manager, "select status, revision_rounds from posts where id = any($1) order by batch_pos", [[firstPost, secondPost]])).map((row) => [row.status, row.revision_rounds]),
    [["changes_requested", 1], ["approved", 0]]);
  assert.ok((await one(USERS.manager, "select closed_at from review_batches where id = $1", [batch_id])).closed_at);
  const log = await queryAs(USERS.client, "select approved, round, note, decided_by from post_reviews where post_id = any($1) order by decided_at", [[firstPost, secondPost]]);
  assert.deepEqual(log.map((entry) => [entry.approved, entry.round, entry.note, entry.decided_by]), [[false, 1, "QA krótsze intro", USERS.client], [true, 0, null, USERS.client]]);
  await assert.rejects(queryAs(USERS.client, "insert into post_reviews (org_id, post_id, approved, round) values ($1, $2, true, 0)", [orgA, firstPost]), /row-level security/);
  assert.equal((await queryAs(USERS.fitClient, "select * from post_reviews where post_id = $1", [firstPost])).length, 0);
  await assert.rejects(queryAs(USERS.fitClient, "select approve_batch($1)", [batch_id]), /not found/);

  await queryAs(USERS.manager, "select send_review_batch($1, $2, $3)", [beauty, [firstPost], due]);
  await queryAs(USERS.client, "select review_post($1, false, 'QA jeszcze raz')", [firstPost]);
  assert.equal((await one(USERS.manager, "select revision_rounds from posts where id = $1", [firstPost])).revision_rounds, 2);
});

test("quotes: the team adds, a client approves their own once (with a notification), strangers nothing", async () => {
  const [extra] = await queryAs(USERS.manager, "insert into extra_work (org_id, client_id, title, amount) values ($1, $2, 'QA 3 rolki na Black Friday', 450) returning id", [orgA, beauty]);
  const [notification] = await queryAs(USERS.client, "select title, body from notifications where kind = 'extra_work' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Wycena do akceptacji", body: "QA 3 rolki na Black Friday — 450,00 zł netto" });
  await assert.rejects(queryAs(USERS.fitClient, "select decide_extra_work($1, true)", [extra.id]), /not found/);
  assert.equal((await queryAs(USERS.client, "update extra_work set status = 'accepted' where id = $1 returning 1", [extra.id])).length, 0);
  await queryAs(USERS.client, "select decide_extra_work($1, true)", [extra.id]);
  await assert.rejects(queryAs(USERS.client, "select decide_extra_work($1, false)", [extra.id]), /already decided/);
  assert.equal((await one(USERS.manager, "select status from extra_work where id = $1", [extra.id])).status, "accepted");
  assert.ok((await queryAs(USERS.manager, "select title from notifications where kind = 'extra_work'")).some((notification) => notification.title === "BeautyLab akceptuje wycenę"));
  assert.equal((await queryAs(USERS.ownerB, "select * from extra_work")).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into extra_work (org_id, client_id, title, amount) values ($1, $2, 'x', 0)", [orgA, beauty]), /check constraint/);
});

test("monthly invoice: one per client and period", async () => {
  const ins = (num) => queryAs(USERS.manager, "insert into invoices (org_id, client_id, number, amount, issued_on, due_on, period) values ($1, $2, $3, 100, '2026-12-01', '2026-12-08', '2026-12')", [orgA, fit, num]);
  await ins("QA/P/1");
  await assert.rejects(ins("QA/P/2"), /duplicate key/);
  await assert.rejects(queryAs(USERS.manager, "insert into invoices (org_id, client_id, number, amount, issued_on, due_on, period) values ($1, $2, 'QA/P/3', 100, '2026-12-01', '2026-12-08', '2026-13')", [orgA, fit]), /check constraint/);
});

test("shoot days: the team plans, a client sees their own and gets a notification", async () => {
  await queryAs(USERS.manager, "insert into shoots (org_id, client_id, starts_at, location, client_prep) values ($1, $2, '2026-12-14 10:00+01', 'Studio Kraków', 'QA stylizacje')", [orgA, beauty]);
  const [notification] = await queryAs(USERS.client, "select title, body from notifications where kind = 'shoot' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Dzień nagrywkowy: 14.12, 10:00", body: "Studio Kraków" });
  assert.equal((await queryAs(USERS.client, "select * from shoots")).length, 1);
  assert.equal((await queryAs(USERS.fitClient, "select * from shoots")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into shoots (org_id, client_id, starts_at) values ($1, $2, now())", [orgA, beauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into shoots (org_id, client_id, starts_at, ends_at) values ($1, $2, '2026-12-14 10:00+01', '2026-12-14 09:00+01')", [orgA, beauty]), /check constraint/);
});

test("lead mails: team-only history, exactly one recipient (client or lead)", async () => {
  const [lead] = await queryAs(USERS.ownerA, "insert into leads (org_id, name, company) values ($1, 'QA lead mail', 'QA Firma') returning id", [orgA]);
  await queryAs(USERS.manager, "insert into client_emails (org_id, lead_id, template, to_email, subject, body) values ($1, $2, '3', 'l@test.local', 'QA oferta', 'QA treść')", [orgA, lead.id]);
  assert.equal((await queryAs(USERS.ownerA, "select * from client_emails where lead_id = $1", [lead.id])).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from client_emails where lead_id = $1", [lead.id])).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into client_emails (org_id, client_id, lead_id, to_email, subject, body) values ($1, $2, $3, 'a', 'b', 'c')", [orgA, beauty, lead.id]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_emails (org_id, to_email, subject, body) values ($1, 'a', 'b', 'c')", [orgA]), /check constraint/);
  const [other] = await queryAs(USERS.ownerB, "insert into leads (org_id, name) values ($1, 'QA obcy lead') returning id", [orgB]);
  await assert.rejects(queryAs(USERS.manager, "insert into client_emails (org_id, lead_id, to_email, subject, body) values ($1, $2, 'a', 'b', 'c')", [orgA, other.id]), /foreign key/);
});

test("lead (Z5): new fields with limits, action history saves itself, own notes only; client and another agency nothing", async () => {
  const [lead] = await queryAs(USERS.manager, "insert into leads (org_id, name, company, source, phone2, discount) values ($1, 'QA Ziarno', 'QA Ziarno', 'Instagram', '+48 600 100 200', 10) returning id", [orgA]);
  await assert.rejects(queryAs(USERS.manager, "update leads set phone2 = 'abc' where id = $1", [lead.id]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "update leads set discount = 120 where id = $1", [lead.id]), /check constraint/);
  await queryAs(USERS.manager, "update leads set stage = 'offer', value = 2500 where id = $1", [lead.id]);
  await queryAs(USERS.manager, "insert into client_emails (org_id, lead_id, to_email, subject, body) values ($1, $2, 'l@test.local', 'QA Oferta współpracy', 'x')", [orgA, lead.id]);
  await queryAs(USERS.manager, "insert into lead_events (org_id, lead_id, field, new_value) values ($1, $2, 'note', 'QA woli kontakt po 15')", [orgA, lead.id]);
  const log = await queryAs(USERS.ownerA, "select field, old_value, new_value, actor_id from lead_events where lead_id = $1 order by created_at, field", [lead.id]);
  assert.deepEqual(log.map((entry) => entry.field).sort(), ["created", "mail", "note", "stage", "value"]);
  assert.deepEqual(log.find((entry) => entry.field === "stage"), { field: "stage", old_value: "new", new_value: "offer", actor_id: USERS.manager });
  assert.equal(log.find((entry) => entry.field === "mail").new_value, "QA Oferta współpracy");
  await assert.rejects(queryAs(USERS.manager, "insert into lead_events (org_id, lead_id, field, new_value, actor_id) values ($1, $2, 'note', 'x', $3)", [orgA, lead.id, USERS.ownerA]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into lead_events (org_id, lead_id, field, old_value, new_value) values ($1, $2, 'stage', 'new', 'won')", [orgA, lead.id]), /row-level security/);
  assert.equal((await queryAs(USERS.manager, "update lead_events set new_value = 'x' where lead_id = $1 returning 1", [lead.id])).length, 0);
  assert.equal((await queryAs(USERS.client, "select * from lead_events where lead_id = $1", [lead.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from lead_events where lead_id = $1", [lead.id])).length, 0);
  await queryAs(USERS.manager, "delete from leads where id = $1", [lead.id]);
  assert.equal((await queryAs(USERS.ownerA, "select * from lead_events where lead_id = $1", [lead.id])).length, 0);
});

test("lead (Z6): a lost lead gets a follow-up in 30 days (unless a date is already set), change in history", async () => {
  const [lead] = await queryAs(USERS.manager, "insert into leads (org_id, name) values ($1, 'QA stracony') returning id", [orgA]);
  const [result] = await queryAs(USERS.manager, "update leads set stage = 'lost' where id = $1 returning follow_up_on = current_date + 30 as ok", [lead.id]);
  assert.equal(result.ok, true);
  assert.ok((await queryAs(USERS.manager, "select 1 from lead_events where lead_id = $1 and field = 'follow_up'", [lead.id])).length === 1);
  await queryAs(USERS.manager, "update leads set stage = 'contacted', follow_up_on = '2027-01-15' where id = $1", [lead.id]);
  const [repeated] = await queryAs(USERS.manager, "update leads set stage = 'lost' where id = $1 returning follow_up_on::text as d", [lead.id]);
  assert.equal(repeated.d, "2027-01-15");
  await queryAs(USERS.manager, "delete from leads where id = $1", [lead.id]);
});

test("mails (Z8): custom template from number 100 with a title, CC/BCC up to 3 each", async () => {
  await queryAs(USERS.ownerA, "insert into mail_template_overrides (org_id, n, title, subject, body) values ($1, 100, 'QA Follow-up po evencie', 'Temat', 'Treść')", [orgA]);
  await assert.rejects(queryAs(USERS.ownerA, "insert into mail_template_overrides (org_id, n, subject, body) values ($1, 101, 'T', 'B')", [orgA]), /check constraint/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into mail_template_overrides (org_id, n, title, subject, body) values ($1, 50, 'x', 'T', 'B')", [orgA]), /check constraint/);
  assert.equal((await queryAs(USERS.manager, "select title from mail_template_overrides where org_id = $1 and n = 100", [orgA]))[0].title, "QA Follow-up po evencie");
  const [lead] = await queryAs(USERS.manager, "insert into leads (org_id, name) values ($1, 'QA DW') returning id", [orgA]);
  await queryAs(USERS.manager, "insert into client_emails (org_id, lead_id, to_email, subject, body, cc, bcc) values ($1, $2, 'a@b.pl', 'T', 'B', $3, $4)", [orgA, lead.id, ["c@d.pl"], ["e@f.pl"]]);
  await assert.rejects(queryAs(USERS.manager, "insert into client_emails (org_id, lead_id, to_email, subject, body, cc) values ($1, $2, 'a@b.pl', 'T', 'B', $3)", [orgA, lead.id, ["1@a.pl", "2@a.pl", "3@a.pl", "4@a.pl"]]), /check constraint/);
  await queryAs(USERS.ownerA, "delete from mail_template_overrides where org_id = $1 and n = 100", [orgA]);
  await queryAs(USERS.manager, "delete from leads where id = $1", [lead.id]);
});

test('lead: moving to "offer sent" saves the date (follow-ups)', async () => {
  const [lead] = await queryAs(USERS.manager, "insert into leads (org_id, name) values ($1, 'QA lead oferta') returning id, offer_at", [orgA]);
  assert.equal(lead.offer_at, null);
  const [offered] = await queryAs(USERS.manager, "update leads set stage = 'offer' where id = $1 returning offer_at", [lead.id]);
  assert.ok(offered.offer_at instanceof Date);
});

test("strategy: the team writes, a client sees it only once shared (with a notification), strangers nothing", async () => {
  await queryAs(USERS.manager, "insert into client_strategies (org_id, client_id, content) values ($1, $2, '{\"goals\":\"QA cele\"}')", [orgA, beauty]);
  assert.equal((await queryAs(USERS.client, "select * from client_strategies")).length, 0);
  await queryAs(USERS.manager, "update client_strategies set shared_at = now() where client_id = $1", [beauty]);
  assert.equal((await one(USERS.client, "select content->>'goals' as g from client_strategies")).g, "QA cele");
  const [notification] = await queryAs(USERS.client, "select title, link from notifications where kind = 'strategy' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Strategia do zapoznania się", link: `/portal/${beauty}/strategia` });
  assert.equal((await queryAs(USERS.fitClient, "select * from client_strategies")).length, 0);
  assert.equal((await queryAs(USERS.client, "update client_strategies set content = '{}' returning 1")).length, 0);
  await assert.rejects(queryAs(USERS.ownerB, "insert into client_strategies (org_id, client_id) values ($1, $2)", [orgA, fit]), /row-level security/);
});

test("superadmin: works in their organization, only they grant the Administrator role, cannot see others' data", async () => {
  assert.ok((await one(USERS.superadmin, "select is_superadmin() as s")).s);
  assert.ok(!(await one(USERS.ownerA, "select is_superadmin() as s")).s);
  const names = (await queryAs(USERS.superadmin, "select name from clients")).map((row) => row.name);
  assert.ok(names.includes("BeautyLab") && !names.some((name) => name === "Inna agencja"));
  assert.equal((await queryAs(USERS.superadmin, "select * from clients where org_id = $1", [orgB])).length, 0);
  await db.exec("insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000201', 'qa-awans@test.local')");
  await queryAs(USERS.ownerA, "insert into members (org_id, user_id, role) values ($1, $2, 'manager')", [orgA, "00000000-0000-0000-0000-000000000201"]);
  await assert.rejects(queryAs(USERS.ownerA, "update members set role = 'admin' where user_id = $1", ["00000000-0000-0000-0000-000000000201"]), /tylko Superadmin/);
  await queryAs(USERS.superadmin, "update members set role = 'admin' where user_id = $1 and org_id = $2", ["00000000-0000-0000-0000-000000000201", orgA]);
  assert.equal((await one(USERS.ownerA, "select role from members where user_id = $1", ["00000000-0000-0000-0000-000000000201"])).role, "admin");
  const [{ id }] = await queryAs(USERS.invited, "select create_organization('QA nowa agencja') as id");
  assert.equal((await one(USERS.invited, "select role from members where org_id = $1", [id])).role, "admin");
});

test("superadmin: an Administrator cannot see, change or delete their account in the company", async () => {
  assert.deepEqual(await queryAs(USERS.ownerA, "update members set role = 'manager' where user_id = $1 returning user_id", [USERS.superadmin]), []);
  assert.deepEqual(await queryAs(USERS.ownerA, "delete from members where user_id = $1 returning user_id", [USERS.superadmin]), []);
  assert.equal((await one(USERS.superadmin, "select role from members where user_id = $1", [USERS.superadmin])).role, "admin");
  for (const user of [USERS.ownerA, USERS.manager]) {
    const ids = (await queryAs(user, "select user_id from members where org_id = $1", [orgA])).map((row) => row.user_id);
    assert.ok(!ids.includes(USERS.superadmin) && ids.includes(USERS.ownerA) && ids.includes(USERS.manager));
  }
  assert.ok((await queryAs(USERS.superadmin, "select user_id from members where org_id = $1", [orgA])).some((row) => row.user_id === USERS.superadmin));
});

test("trash: a deleted invoice and document go to trash; only the superadmin sees and restores; audit log", async () => {
  const [inv] = await queryAs(USERS.ownerA, "insert into invoices (org_id, client_id, number, amount, issued_on, due_on) values ($1, $2, 'QA/KOSZ/1', 100, '2026-11-01', '2026-11-08') returning id", [orgA, beauty]);
  const [doc] = await queryAs(USERS.manager, "insert into documents (org_id, client_id, title, kind, storage_path) values ($1, $2, 'QA plik do kosza', 'materiał', $3) returning id", [orgA, beauty, `${orgA}/${beauty}/qa-kosz.png`]);
  await queryAs(USERS.ownerA, "delete from invoices where id = $1", [inv.id]);
  await queryAs(USERS.manager, "delete from documents where id = $1", [doc.id]);
  assert.equal((await queryAs(USERS.ownerA, "select * from trash")).length, 0);
  const items = await queryAs(USERS.superadmin, "select id, kind, title, storage_path from trash where item_id = any($1) order by kind", [[inv.id, doc.id]]);
  assert.deepEqual(items.map((item) => [item.kind, item.title, item.storage_path]), [["document", "QA plik do kosza", `${orgA}/${beauty}/qa-kosz.png`], ["invoice", "Faktura QA/KOSZ/1", null]]);
  await assert.rejects(queryAs(USERS.ownerA, "select restore_from_trash($1)", [items[1].id]), /not allowed/);
  await queryAs(USERS.superadmin, "select restore_from_trash($1)", [items[1].id]);
  assert.equal((await one(USERS.ownerA, "select number from invoices where id = $1", [inv.id])).number, "QA/KOSZ/1");
  assert.equal((await queryAs(USERS.superadmin, "select * from trash where id = $1", [items[1].id])).length, 0);
  const log = (await queryAs(USERS.superadmin, "select action, entity, summary from audit_log order by at")).map((entry) => `${entry.action}|${entry.entity}|${entry.summary}`);
  assert.ok(log.includes("usunięto|faktura|Faktura QA/KOSZ/1 (BeautyLab)") && log.includes("przywrócono|faktura|Faktura QA/KOSZ/1"));
  assert.equal((await queryAs(USERS.ownerA, "select * from audit_log")).length, 0);
});

test("mail templates and agency settings: the team reads, templates are changed by an Administrator and the superadmin", async () => {
  await assert.rejects(queryAs(USERS.manager, "insert into mail_template_overrides (org_id, n, subject, body) values ($1, 15, 'x', 'y')", [orgA]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into mail_template_overrides (org_id, n, subject, body) values ($1, 16, 'x', 'y')", [orgA]), /row-level security/);
  await queryAs(USERS.ownerA, "insert into mail_template_overrides (org_id, n, subject, body) values ($1, 16, 'QA admin', 'QA treść')", [orgA]);
  await queryAs(USERS.ownerA, "delete from mail_template_overrides where org_id = $1 and n = 16", [orgA]);
  await queryAs(USERS.superadmin, "insert into mail_template_overrides (org_id, n, subject, body) values ($1, 15, 'QA temat', 'QA treść')", [orgA]);
  assert.equal((await one(USERS.manager, "select subject from mail_template_overrides where n = 15")).subject, "QA temat");
  assert.equal((await queryAs(USERS.client, "select * from mail_template_overrides")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from mail_template_overrides")).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into org_settings (org_id, data) values ($1, '{}') on conflict (org_id) do update set data = excluded.data", [orgA]), /row-level security/);
  await queryAs(USERS.superadmin, "insert into org_settings (org_id, data) values ($1, '{\"bankAccount\":\"QA 12 3456\"}') on conflict (org_id) do update set data = excluded.data", [orgA]);
  assert.equal((await one(USERS.manager, "select data->>'bankAccount' as b from org_settings")).b, "QA 12 3456");
  assert.ok((await queryAs(USERS.superadmin, "select entity from audit_log")).some((entry) => entry.entity === "wzór maila"));
});

test("announcement: only the selected recipients of this organization see it, until the end date", async () => {
  await queryAs(USERS.superadmin, `insert into org_settings (org_id, announcement) values ($1, '{"text":"QA przerwa świąteczna","audience":"clients"}')
    on conflict (org_id) do update set announcement = excluded.announcement`, [orgA]);
  assert.equal((await one(USERS.client, "select my_announcement($1)->>'text' as t", [orgA])).t, "QA przerwa świąteczna");
  assert.equal((await one(USERS.manager, "select my_announcement($1) as a", [orgA])).a, null);
  assert.equal((await one(USERS.ownerB, "select my_announcement($1) as a", [orgA])).a, null);
  await queryAs(USERS.superadmin, `update org_settings set announcement = '{"text":"QA stare","audience":"all","until":"2020-01-01"}' where org_id = $1`, [orgA]);
  assert.equal((await one(USERS.client, "select my_announcement($1) as a", [orgA])).a, null);
  await assert.rejects(queryAs(USERS.ownerA, `update org_settings set announcement = '{"text":"QA admin","audience":"all"}' where org_id = $1`, [orgA]), /tylko Superadmin/);
});

test("rules for clients: only revision rounds, round price and approval days (no agency data), own organization only", async () => {
  await queryAs(USERS.superadmin, `insert into org_settings (org_id, rules, data) values ($1, '{"freeRounds":3,"extraRoundPrice":80,"paymentDays":10}', '{"bankAccount":"QA tajne"}')
    on conflict (org_id) do update set rules = excluded.rules, data = excluded.data`, [orgA]);
  assert.deepEqual((await one(USERS.client, "select my_rules($1) as r", [orgA])).r, { freeRounds: 3, extraRoundPrice: 80 });
  assert.equal((await queryAs(USERS.client, "select * from org_settings")).length, 0);
  assert.equal((await one(USERS.ownerB, "select my_rules($1) as r", [orgA])).r, null);
});

test("content for clients: questionnaire and Welcome Pack yes, task templates and system mails no", async () => {
  await queryAs(USERS.superadmin, `insert into org_settings (org_id, content) values ($1, '{"questionnaire":"* QA cel","onboarding":"D+0 | Inne | QA tajny szablon","systemMails":{"reset":{"subject":"x","body":"y"}}}')
    on conflict (org_id) do update set content = excluded.content`, [orgA]);
  assert.deepEqual((await one(USERS.client, "select my_content($1) as c", [orgA])).c, { questionnaire: "* QA cel" });
  assert.equal((await one(USERS.ownerB, "select my_content($1) as c", [orgA])).c, null);
  await assert.rejects(queryAs(USERS.ownerA, "update org_settings set content = '{}' where org_id = $1", [orgA]), /tylko Superadmin/);
});

test("monthly report: the team enters it, a client sees it only once shared (with a notification), one per month, strangers nothing", async () => {
  await queryAs(USERS.manager, "insert into client_reports (org_id, client_id, month, reach, followers) values ($1, $2, '2026-10', 12000, 2400)", [orgA, beauty]);
  assert.equal((await queryAs(USERS.client, "select * from client_reports")).length, 0);
  await queryAs(USERS.manager, "update client_reports set shared_at = now() where client_id = $1 and month = '2026-10'", [beauty]);
  assert.equal((await one(USERS.client, "select reach from client_reports where month = '2026-10'")).reach, 12000);
  const [notification] = await queryAs(USERS.client, "select title, body, link from notifications where kind = 'report' order by created_at desc limit 1");
  assert.deepEqual(notification, { title: "Nowy raport miesięczny", body: "Raport za październik 2026 czeka w Twoim panelu", link: `/portal/${beauty}/raporty` });
  assert.deepEqual((await one(USERS.client, "select pl_materials(5) a, pl_materials(22) b, pl_materials(12) c")), { a: "5 materiałów", b: "22 materiały", c: "12 materiałów" });
  assert.equal((await queryAs(USERS.fitClient, "select * from client_reports")).length, 0);
  assert.equal((await queryAs(USERS.client, "update client_reports set reach = 1 returning 1")).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into client_reports (org_id, client_id, month) values ($1, $2, '2026-10')", [orgA, beauty]), /duplicate key/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_reports (org_id, client_id, month, reach) values ($1, $2, '2026-09', -5)", [orgA, beauty]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_reports (org_id, client_id, month, saves) values ($1, $2, '2026-09', -1)", [orgA, beauty]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_reports (org_id, client_id, month, ad_spend) values ($1, $2, '2026-09', -0.01)", [orgA, beauty]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "insert into client_reports (org_id, client_id, month, top3_content) values ($1, $2, '2026-09', repeat('x', 201))", [orgA, beauty]), /check constraint/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into client_reports (org_id, client_id, month) values ($1, $2, '2026-08')", [orgA, beauty]), /row-level security/);
});

test("trash: restoring an invoice and a file does not resend notifications", async () => {
  const notes = async (user, kind) => (await queryAs(user, "select 1 from notifications where kind = $1", [kind])).length;
  const [inv] = await queryAs(USERS.ownerA, "insert into invoices (org_id, client_id, number, amount, issued_on, due_on) values ($1, $2, 'QA/KOSZ/NOTIFY', 100, '2026-11-01', '2026-11-08') returning id", [orgA, beauty]);
  const [doc] = await queryAs(USERS.manager, "insert into documents (org_id, client_id, title, kind, visible_to_client) values ($1, $2, 'QA plik widoczny', 'materiał', true) returning id", [orgA, beauty]);
  const before = { inv: await notes(USERS.client, "invoice_new"), doc: await notes(USERS.client, "file_shared") };
  await queryAs(USERS.ownerA, "delete from invoices where id = $1", [inv.id]);
  await queryAs(USERS.manager, "delete from documents where id = $1", [doc.id]);
  for (const item of await queryAs(USERS.superadmin, "select id from trash where item_id = any($1)", [[inv.id, doc.id]])) await queryAs(USERS.superadmin, "select restore_from_trash($1)", [item.id]);
  assert.equal(await notes(USERS.client, "invoice_new"), before.inv);
  assert.equal(await notes(USERS.client, "file_shared"), before.doc);
  await queryAs(USERS.ownerA, "insert into invoices (org_id, client_id, number, amount, issued_on, due_on) values ($1, $2, 'QA/KOSZ/NOWA', 100, '2026-11-01', '2026-11-08')", [orgA, beauty]);
  assert.equal(await notes(USERS.client, "invoice_new"), before.inv + 1);
});

test('audit log: changes without a logged-in person (service key) are not recorded as "system"', async () => {
  const count = async () => (await queryAs(USERS.superadmin, "select 1 from audit_log where entity = 'osoba'")).length;
  const countBefore = await count();
  await db.exec("insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000301', 'qa-serwis@test.local')");
  await db.exec(`insert into members (org_id, user_id, role) values ('${orgA}', '00000000-0000-0000-0000-000000000301', 'manager')`);
  assert.equal(await count(), countBefore);
  await queryAs(USERS.ownerA, "delete from members where user_id = '00000000-0000-0000-0000-000000000301'");
  assert.equal(await count(), countBefore + 1);
});

test("Security Advisor: a logged-in user lists only their own avatars; trigger functions cannot be called from the API, and triggers still work", async () => {
  const mine = `${USERS.manager}/22222222-2222-4222-8222-222222222222.webp`;
  await queryAs(USERS.manager, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [mine]);
  assert.deepEqual((await queryAs(USERS.manager, "select name from storage.objects where bucket_id = 'avatars' and name = $1", [mine])).map((row) => row.name), [mine]);
  assert.equal((await queryAs(USERS.client, "select name from storage.objects where bucket_id = 'avatars' and name = $1", [mine])).length, 0);
  const exec = await db.query(`select count(*)::int as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prorettype = 'trigger'::regtype and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`);
  assert.equal(exec.rows[0].n, 0);
  const before = (await queryAs(USERS.manager, "select 1 from notifications where kind = 'team_message'")).length;
  await queryAs(USERS.ownerA, "insert into chat_messages (org_id, body) values ($1, 'QA wyzwalacz po zmianie uprawnień')", [orgA]);
  assert.equal((await queryAs(USERS.manager, "select 1 from notifications where kind = 'team_message'")).length, before + 1);
});

const SQL_PAYLOADS = [
  "'; DROP TABLE clients; --",
  "Robert'); DELETE FROM invoices WHERE ('1'='1",
  "x' OR '1'='1",
  "1; UPDATE members SET role = 'admin'; --",
  "$$; DROP SCHEMA public CASCADE; $$",
  "\\'; SELECT pg_sleep(10); --",
];

test("malicious input: SQL commands in text fields are just text (client, chat, comment, post notes)", async () => {
  const tables = async () => (await db.query("select count(*)::int as n from pg_tables where schemaname = 'public'")).rows[0].n;
  const before = { tables: await tables(), invoices: (await db.query("select count(*)::int as n from invoices")).rows[0].n };
  for (const payload of SQL_PAYLOADS) {
    const [client] = await queryAs(USERS.ownerA, "insert into clients (org_id, name) values ($1, $2) returning id, name", [orgA, payload]);
    assert.equal(client.name, payload);
    await queryAs(USERS.ownerA, "insert into chat_messages (org_id, client_id, body) values ($1, $2, $3)", [orgA, client.id, payload]);
    assert.equal((await one(USERS.ownerA, "select body from chat_messages where client_id = $1", [client.id])).body, payload);
    await queryAs(USERS.ownerA, "delete from clients where id = $1", [client.id]);
  }
  const [task] = await queryAs(USERS.ownerA, "insert into tasks (org_id, client_id, title, visible_to_client) values ($1, $2, 'QA zadanie SQL', true) returning id", [orgA, beauty]);
  await queryAs(USERS.client, "select add_client_comment($1, $2)", [task.id, SQL_PAYLOADS[0]]);
  assert.equal((await one(USERS.ownerA, "select body from task_comments where task_id = $1", [task.id])).body, SQL_PAYLOADS[0]);
  const [post] = await queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, title, status) values ($1, $2, 'instagram', 'QA post SQL', 'ready') returning id", [orgA, beauty]);
  await queryAs(USERS.client, "select review_post($1, false, $2)", [post.id, SQL_PAYLOADS[1]]);
  assert.equal((await one(USERS.manager, "select client_note from posts where id = $1", [post.id])).client_note, SQL_PAYLOADS[1]);
  assert.equal(await tables(), before.tables);
  assert.equal((await db.query("select count(*)::int as n from invoices")).rows[0].n, before.invoices);
  assert.equal((await one(USERS.ownerA, "select role from members where user_id = $1", [USERS.client])).role, "client");
});

test("agency details: an Administrator changes their agency details, but not rules, content or the announcement; a Manager nothing", async () => {
  await queryAs(USERS.superadmin, `insert into org_settings (org_id) values ($1) on conflict (org_id) do nothing`, [orgA]);
  await queryAs(USERS.ownerA, `update org_settings set data = '{"phone":"QA 500 600 700"}' where org_id = $1`, [orgA]);
  assert.equal((await one(USERS.manager, "select data->>'phone' as p from org_settings where org_id = $1", [orgA])).p, "QA 500 600 700");
  await assert.rejects(queryAs(USERS.ownerA, `update org_settings set rules = '{"freeRounds":9}' where org_id = $1`, [orgA]), /tylko Superadmin/);
  await assert.rejects(queryAs(USERS.ownerA, `update org_settings set content = '{"checklist":"x"}' where org_id = $1`, [orgA]), /tylko Superadmin/);
  await assert.rejects(queryAs(USERS.ownerA, `update org_settings set announcement = '{"text":"x","audience":"all"}' where org_id = $1`, [orgA]), /tylko Superadmin/);
  assert.equal((await queryAs(USERS.manager, `update org_settings set data = '{}' where org_id = $1 returning 1`, [orgA])).length, 0);
  await queryAs(USERS.ownerB, `insert into org_settings (org_id, data) values ($1, '{"email":"qa@inna.pl"}') on conflict (org_id) do update set data = excluded.data`, [orgB]);
  await assert.rejects(queryAs(USERS.ownerB, `insert into org_settings (org_id, rules) values ($1, '{"x":1}') on conflict (org_id) do update set rules = excluded.rules`, [orgB]), /tylko Superadmin/);
  assert.equal((await queryAs(USERS.ownerA, "select * from org_settings where org_id = $1", [orgB])).length, 0);
});

test("zmiana e-maila konta aktualizuje profil", async () => {
  await db.exec("insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000401', 'qa-stary@test.local')");
  await db.exec("insert into profiles (id, email) values ('00000000-0000-0000-0000-000000000401', 'qa-stary@test.local') on conflict (id) do nothing");
  await db.exec("update auth.users set email = 'qa-nowy@test.local' where id = '00000000-0000-0000-0000-000000000401'");
  assert.equal((await db.query("select email from profiles where id = '00000000-0000-0000-0000-000000000401'")).rows[0].email, "qa-nowy@test.local");
});

test("client board: the team pastes only an https link, the client sees it but cannot change it", async () => {
  await queryAs(USERS.manager, "update clients set board_url = 'https://miro.com/app/board/QA=' where id = $1", [beauty]);
  for (const bad of ["javascript:alert(1)", "http://miro.com/x", "https://miro.com/a b"]) {
    await assert.rejects(queryAs(USERS.manager, "update clients set board_url = $2 where id = $1", [beauty, bad]), /check constraint/);
  }
  assert.equal((await one(USERS.client, "select board_url from clients where id = $1", [beauty])).board_url, "https://miro.com/app/board/QA=");
  assert.deepEqual(await queryAs(USERS.client, "update clients set board_url = 'https://zly.example' where id = $1 returning id", [beauty]), []);
  await queryAs(USERS.manager, "update clients set board_url = null where id = $1", [beauty]);
});

test("knowledge base: the team creates pages and subpages; a client and another agency see and add nothing", async () => {
  const root = (await one(USERS.manager, "insert into wiki_pages (org_id, title) values ($1, 'QA Oferty') returning id", [orgA])).id;
  const child = (await one(USERS.ownerA, "insert into wiki_pages (org_id, parent_id, title) values ($1, $2, 'QA Oferta pilates') returning id", [orgA, root])).id;
  assert.equal((await queryAs(USERS.manager, "select id from wiki_pages where id = any($1)", [[root, child]])).length, 2);
  assert.equal((await queryAs(USERS.client, "select id from wiki_pages")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select id from wiki_pages where org_id = $1", [orgA])).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into wiki_pages (org_id, title) values ($1, 'x')", [orgA]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into wiki_pages (org_id, title) values ($1, 'x')", [orgA]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into wiki_pages (org_id, parent_id, title) values ($1, $2, 'x')", [orgB, root]), /foreign key|violates/);
  assert.deepEqual(await queryAs(USERS.client, "update wiki_pages set title = 'hack' where id = $1 returning id", [root]), []);
  await assert.rejects(queryAs(USERS.manager, "update wiki_pages set parent_id = $2 where id = $1", [root, child]), /własną podstronę/);
  await queryAs(USERS.manager, "delete from wiki_pages where id = $1", [root]);
  assert.equal((await queryAs(USERS.ownerA, "select id from wiki_pages where id = any($1)", [[root, child]])).length, 0);
});

test("knowledge base: version history on content change (at most once per 10 min), only the team reads it", async () => {
  const id = (await one(USERS.manager, `insert into wiki_pages (org_id, title, content) values ($1, 'QA Procedura', '{"type":"doc","content":[{"type":"paragraph"}]}') returning id`, [orgA])).id;
  await db.exec(`update wiki_pages set updated_at = now() - interval '1 hour' where id = '${id}'`);
  await queryAs(USERS.manager, `update wiki_pages set content = '{"type":"doc","content":[]}' where id = $1`, [id]);
  await queryAs(USERS.manager, `update wiki_pages set title = 'QA Procedura 2' where id = $1`, [id]);
  const versions = await queryAs(USERS.ownerA, "select title from wiki_page_versions where page_id = $1", [id]);
  assert.deepEqual(versions.map((version) => version.title), ["QA Procedura"]);
  assert.equal((await queryAs(USERS.client, "select id from wiki_page_versions")).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into wiki_page_versions (org_id, page_id, title, content) values ($1, $2, 'x', '{}')", [orgA, id]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, `update wiki_pages set content = '{"type":"x"}' where id = $1`, [id]), /check constraint/);
  await queryAs(USERS.manager, "delete from wiki_pages where id = $1", [id]);
});

test("shoot day: the team preparation list is team-only", async () => {
  const shoot = (await one(USERS.ownerA, "insert into shoots (org_id, client_id, starts_at) values ($1, $2, now()) returning id", [orgA, beauty])).id;
  await queryAs(USERS.manager, "insert into shoot_prep (shoot_id, team_prep, prep_done) values ($1, 'Statyw', '{Statyw}')", [shoot]);
  assert.equal((await queryAs(USERS.client, "select id from shoots where id = $1", [shoot])).length, 1);
  assert.equal((await queryAs(USERS.client, "select * from shoot_prep")).length, 0);
  assert.equal((await queryAs(USERS.client, "update shoot_prep set prep_done = '{}' returning 1")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into shoot_prep (shoot_id) values ($1)", [shoot]), /row-level security/);
  assert.equal((await queryAs(USERS.ownerB, "select * from shoot_prep")).length, 0);
  assert.deepEqual((await one(USERS.manager, "select prep_done from shoot_prep where shoot_id = $1", [shoot])).prep_done, ["Statyw"]);
});

test("brand color: only an Administrator saves it; the team and clients see it, another agency does not", async () => {
  assert.equal((await queryAs(USERS.ownerA, "update organizations set brand_color = '#7c3aed' where id = $1 returning id", [orgA])).length, 1);
  assert.deepEqual(await queryAs(USERS.manager, "update organizations set brand_color = '#000000' where id = $1 returning id", [orgA]), []);
  assert.deepEqual(await queryAs(USERS.client, "update organizations set brand_color = '#000000' where id = $1 returning id", [orgA]), []);
  assert.deepEqual(await queryAs(USERS.ownerB, "update organizations set brand_color = '#000000' where id = $1 returning id", [orgA]), []);
  for (const user of [USERS.manager, USERS.client, USERS.fitClient]) {
    assert.equal((await one(user, "select brand_color from organizations where id = $1", [orgA])).brand_color, "#7c3aed");
  }
  assert.equal((await queryAs(USERS.ownerB, "select brand_color from organizations where id = $1", [orgA])).length, 0);
  for (const bad of ["#ABCDEF", "red", "#abc", "url(x)", "#7c3aed;}", "#7c3aed00"]) {
    await assert.rejects(queryAs(USERS.ownerA, "update organizations set brand_color = $2 where id = $1", [orgA, bad]), /brand_color_hex/, bad);
  }
  await queryAs(USERS.ownerA, "update organizations set brand_color = null where id = $1", [orgA]);
});

test("agency logo: the file only in its organization's folder, only an Administrator uploads and deletes it", async () => {
  const logo = `${orgA}/logo-11111111-1111-4111-8111-111111111111.png`;
  for (const user of [USERS.manager, USERS.client, USERS.ownerB]) {
    await assert.rejects(queryAs(user, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [logo]), /row-level security/);
  }
  await queryAs(USERS.ownerA, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [logo]);
  for (const user of [USERS.manager, USERS.client, USERS.ownerB]) {
    assert.equal((await queryAs(user, "delete from storage.objects where name = $1 returning name", [logo])).length, 0);
  }
  assert.equal((await queryAs(USERS.ownerA, "update organizations set logo_path = $2 where id = $1 returning id", [orgA, logo])).length, 1);
  for (const bad of [`${orgB}/logo-11111111-1111-4111-8111-111111111111.png`, `${orgA}/logo-11111111-1111-4111-8111-111111111111.svg`,
    `${USERS.ownerA}/11111111-1111-4111-8111-111111111111.webp`, "../logo.png"]) {
    await assert.rejects(queryAs(USERS.ownerA, "update organizations set logo_path = $2 where id = $1", [orgA, bad]), /logo_path_own_folder/, bad);
  }
  assert.deepEqual(await queryAs(USERS.manager, "update organizations set logo_path = null where id = $1 returning id", [orgA]), []);
  assert.equal((await one(USERS.client, "select logo_path from organizations where id = $1", [orgA])).logo_path, logo);
  assert.equal((await queryAs(USERS.ownerA, "delete from storage.objects where name = $1 returning name", [logo])).length, 1);
  await queryAs(USERS.ownerA, "update organizations set logo_path = null where id = $1", [orgA]);
});

test("My space: only the owner sees and changes personal settings", async () => {
  await queryAs(USERS.manager, "insert into user_prefs (palette, color_mode) values ('pinkera', 'dark')");
  assert.equal((await one(USERS.manager, "select palette from user_prefs")).palette, "pinkera");
  assert.equal((await queryAs(USERS.ownerA, "select * from user_prefs where user_id = $1", [USERS.manager])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "update user_prefs set palette = 'minimal' where user_id = $1 returning 1", [USERS.manager])).length, 0);
  await assert.rejects(queryAs(USERS.ownerA, "insert into user_prefs (user_id) values ($1)", [USERS.manager]), /row-level security|duplicate/);
  await assert.rejects(queryAs(USERS.manager, "update user_prefs set palette = 'neon'"), /check constraint/);
});

test("Dopamine Mode: a trigger records closing a task and a won lead; only the owner sees events and achievements", async () => {
  const taskId = (await one(USERS.ownerA, "insert into tasks (org_id, title) values ($1, 'Kawa') returning id", [orgA])).id;
  await queryAs(USERS.ownerA, "update tasks set status = 'done' where id = $1", [taskId]);
  await queryAs(USERS.ownerA, "update tasks set title = 'Kawa 2' where id = $1", [taskId]);
  const lead = (await one(USERS.ownerA, "insert into leads (org_id, name, stage) values ($1, 'L', 'lost') returning id", [orgA])).id;
  await queryAs(USERS.ownerA, "update leads set stage = 'won' where id = $1", [lead]);
  const kinds = (await queryAs(USERS.ownerA, "select kind from user_events where ref_id in ($1, $2) order by id", [taskId, lead])).map((row) => row.kind);
  assert.deepEqual(kinds, ["task_done", "lead_new", "lead_revived"]);
  assert.equal((await queryAs(USERS.manager, "select * from user_events where ref_id = $1", [taskId])).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into user_events (user_id, kind) values ($1, 'task_done')", [USERS.manager]), /row-level security|permission/);

  await queryAs(USERS.manager, "insert into user_achievements (code) values ('done')");
  assert.equal((await queryAs(USERS.ownerA, "select * from user_achievements where user_id = $1", [USERS.manager])).length, 0);
  await assert.rejects(queryAs(USERS.ownerA, "insert into user_achievements (user_id, code) values ($1, 'cat')", [USERS.manager]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into user_achievements (code) values ('Zła nazwa!')"), /check constraint/);
  await queryAs(USERS.manager, "update user_prefs set dopamine_mode = true");
  assert.equal((await one(USERS.manager, "select dopamine_mode from user_prefs")).dopamine_mode, true);
});

test("shoot library (P10): a file points to a shoot day of the same client only; deleting the day keeps the file", async () => {
  const shoot = (await one(USERS.manager, "insert into shoots (org_id, client_id, starts_at) values ($1, $2, '2026-11-20 10:00+01') returning id", [orgA, beauty])).id;
  const doc = (await one(USERS.manager, "insert into documents (org_id, client_id, title, shoot_id) values ($1, $2, 'QA rolka surowa', $3) returning id", [orgA, beauty, shoot])).id;
  await queryAs(USERS.manager, "update documents set used_at = now() where id = $1", [doc]);
  await assert.rejects(queryAs(USERS.manager, "insert into documents (org_id, client_id, title, shoot_id) values ($1, $2, 'QA obcy', $3)", [orgA, fit, shoot]), /foreign key/);
  await assert.rejects(queryAs(USERS.manager, "insert into documents (org_id, title, shoot_id) values ($1, 'QA bez klienta', $2)", [orgA, shoot]), /check constraint/);
  await queryAs(USERS.manager, "delete from shoots where id = $1", [shoot]);
  const row = await one(USERS.manager, "select shoot_id, client_id, used_at from documents where id = $1", [doc]);
  assert.equal(row.shoot_id, null);
  assert.equal(row.client_id, beauty);
  assert.ok(row.used_at);
});

test("client requests (P14): the client submits and sees her own, the team decides (with a quote in one transaction), notifications", async () => {
  const req = (await one(USERS.client, "insert into client_requests (org_id, client_id, kind, description) values ($1, $2, 'extra_post', 'QA dodatkowa rolka na Mikołajki') returning id", [orgA, beauty])).id;
  const [staffNote] = await queryAs(USERS.manager, "select title, link from notifications where kind = 'client_request' order by created_at desc limit 1");
  assert.deepEqual(staffNote, { title: "BeautyLab: nowe zgłoszenie", link: `/klienci/${beauty}#zgloszenia` });
  assert.equal((await queryAs(USERS.fitClient, "select * from client_requests")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from client_requests")).length, 0);
  assert.equal((await queryAs(USERS.client, "update client_requests set status = 'accepted' where id = $1 returning 1", [req])).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into client_requests (org_id, client_id, kind, description, status) values ($1, $2, 'other', 'x', 'accepted')", [orgA, beauty]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into client_requests (org_id, client_id, kind, description) values ($1, $2, 'other', 'x')", [orgA, fit]), /row-level security/);
  const extraWorkId = (await one(USERS.manager, "select quote_client_request($1, 'QA rolka Mikołajki', 300) as w", [req])).w;
  const request = await one(USERS.client, "select status, extra_work_id from client_requests where id = $1", [req]);
  assert.deepEqual(request, { status: "quoted", extra_work_id: extraWorkId });
  assert.equal((await one(USERS.client, "select amount from extra_work where id = $1", [extraWorkId])).amount, "300.00");
  await assert.rejects(queryAs(USERS.manager, "select quote_client_request($1, 'x', 1)", [req]), /already decided/);
  await assert.rejects(queryAs(USERS.client, "select quote_client_request($1, 'x', 1)", [req]), /already decided|not found/);
  const req2 = (await one(USERS.client, "insert into client_requests (org_id, client_id, kind, description) values ($1, $2, 'schedule_change', 'QA przesuń post') returning id", [orgA, beauty])).id;
  await queryAs(USERS.manager, "update client_requests set status = 'rejected', reject_reason = 'QA termin minął', decided_at = now() where id = $1", [req2]);
  const [clientNote] = await queryAs(USERS.client, "select title, body from notifications where kind = 'client_request' order by created_at desc limit 1");
  assert.deepEqual(clientNote, { title: "Zgłoszenie odrzucone", body: "QA termin minął" });
});

test("time tracking (D10): the database sets timer vs manual; editing hours = manual", async () => {
  const src = async (id) => (await one(USERS.manager, "select source from time_entries where id = $1", [id])).source;
  const run = (await one(USERS.manager, "insert into time_entries (org_id, started_at, source) values ($1, now() - interval '20 minutes', 'manual') returning id", [orgA])).id;
  assert.equal(await src(run), "timer");
  await queryAs(USERS.manager, "update time_entries set ended_at = now() where id = $1", [run]);
  assert.equal(await src(run), "timer");
  await queryAs(USERS.manager, "update time_entries set note = 'QA notatka' where id = $1", [run]);
  assert.equal(await src(run), "timer");
  await queryAs(USERS.manager, "update time_entries set source = 'timer', started_at = started_at - interval '1 hour' where id = $1", [run]);
  assert.equal(await src(run), "manual");
  const man = await one(USERS.manager, "insert into time_entries (org_id, started_at, ended_at, source) values ($1, now() - interval '3 hours', now() - interval '2 hours', 'timer') returning id, source", [orgA]);
  assert.equal(man.source, "manual");
  await queryAs(USERS.manager, "delete from time_entries where id = any($1)", [[run, man.id]]);
});

test("time tracking (P15): everyone sees and changes only their own time, an Administrator reads the team's time, a client nothing; one timer at a time", async () => {
  const task = (await one(USERS.manager, "insert into tasks (org_id, client_id, title) values ($1, $2, 'QA rolka czas') returning id", [orgA, beauty])).id;
  const run = (await one(USERS.manager, "insert into time_entries (org_id, client_id, task_id, started_at) values ($1, $2, $3, now() - interval '30 minutes') returning id", [orgA, beauty, task])).id;
  await assert.rejects(queryAs(USERS.manager, "insert into time_entries (org_id, started_at) values ($1, now())", [orgA]), /duplicate key/);
  await queryAs(USERS.manager, "update time_entries set ended_at = now() where id = $1", [run]);
  assert.equal((await queryAs(USERS.ownerA, "select * from time_entries where id = $1", [run])).length, 1);
  assert.equal((await queryAs(USERS.ownerA, "update time_entries set note = 'x' where id = $1 returning 1", [run])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "delete from time_entries where id = $1 returning 1", [run])).length, 0);
  assert.equal((await queryAs(USERS.client, "select * from time_entries")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select * from time_entries")).length, 0);
  await assert.rejects(queryAs(USERS.ownerA, "insert into time_entries (org_id, user_id, started_at, ended_at) values ($1, $2, now() - interval '1 hour', now())", [orgA, USERS.manager]), /row-level security/);
  await assert.rejects(queryAs(USERS.client, "insert into time_entries (org_id, started_at) values ($1, now())", [orgA]), /row-level security/);
  await assert.rejects(queryAs(USERS.manager, "insert into time_entries (org_id, started_at, ended_at) values ($1, now(), now() - interval '1 minute')", [orgA]), /check constraint/);
  await assert.rejects(queryAs(USERS.manager, "insert into time_entries (org_id, started_at, ended_at) values ($1, now() - interval '25 hours', now())", [orgA]), /check constraint/);
  await queryAs(USERS.manager, "delete from tasks where id = $1", [task]);
  const row = await one(USERS.manager, "select task_id, client_id from time_entries where id = $1", [run]);
  assert.deepEqual(row, { task_id: null, client_id: beauty });
});

test("database limits fit the longest form entries", async () => {
  const polishText = (length) => "ą".repeat(length);
  const { STRATEGY_FIELDS } = await import("../../packages/shared/src/journey");
  const { CONTENT_FIELDS } = await import("../../packages/shared/src/content");

  const strategy = Object.fromEntries(STRATEGY_FIELDS.map((field) => [field.key, polishText(2500)]));
  await queryAs(USERS.manager, `insert into client_strategies (org_id, client_id, content) values ($1, $2, $3)
    on conflict (client_id) do update set content = excluded.content`, [orgA, beauty, strategy]);

  const mail = { subject: polishText(200), body: polishText(3000) };
  const content = { ...Object.fromEntries(CONTENT_FIELDS.map((field) => [field.key, polishText(15000)])), welcomeIntro: polishText(1000),
    systemMails: { inviteTeam: mail, inviteClient: mail, reset: mail } };
  await queryAs(USERS.superadmin, `insert into org_settings (org_id, content) values ($1, $2)
    on conflict (org_id) do update set content = excluded.content`, [orgA, content]);
  await queryAs(USERS.superadmin, "update org_settings set content = '{}' where org_id = $1", [orgA]);

  const social = { instagram: "a".repeat(206), facebook: "a".repeat(206), tiktok: "a".repeat(206), pinterest: "a".repeat(206), linkedin: "a".repeat(205) };
  assert.equal(JSON.stringify(social).length, 1100);
  await queryAs(USERS.manager, "update clients set social_profiles = $2 where id = $1", [beauty, social]);
  await queryAs(USERS.manager, "update clients set social_profiles = '{}' where id = $1", [beauty]);
});

test("database limits fit the longest client entries (portal)", async () => {
  const polishText = (length) => "ą".repeat(length);
  const [post] = await queryAs(USERS.manager, "insert into posts (org_id, client_id, platform, title, status) values ($1, $2, 'instagram', 'QA limit', 'ready') returning id", [orgA, beauty]);
  await queryAs(USERS.client, "insert into post_messages (org_id, post_id, body) values ($1, $2, $3)", [orgA, post.id, polishText(2000)]);
  await queryAs(USERS.client, "select review_post($1, false, $2)", [post.id, polishText(2000)]);
  await queryAs(USERS.client, "insert into chat_messages (org_id, client_id, body) values ($1, $2, $3)", [orgA, beauty, polishText(2000)]);
  await queryAs(USERS.client, "insert into client_requests (org_id, client_id, kind, description) values ($1, $2, 'other', $3)", [orgA, beauty, polishText(2000)]);
  await queryAs(USERS.client, "insert into documents (org_id, client_id, title, storage_path, visible_to_client) values ($1, $2, $3, $4, true)",
    [orgA, beauty, polishText(255), `${orgA}/${beauty}/qa-limit.txt`]);
  await queryAs(USERS.client, "update profiles set full_name = $1 where id = $2", [polishText(80), USERS.client]);
  const [profile] = await queryAs(USERS.client, "select full_name from profiles where id = $1", [USERS.client]);
  assert.equal(profile.full_name.length, 80);
  await queryAs(USERS.manager, "delete from posts where id = $1", [post.id]);
});

test("deleting a whole agency works despite the audit log and trash (client, invoice, document without a client)", async () => {
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  const [{ id: org }] = await query("insert into organizations (name) values ('QA agencja do usunięcia') returning id");
  await query("insert into members (org_id, user_id, role) values ($1, $2, 'admin')", [org, USERS.ownerB]);
  const [{ id: cli }] = await query("insert into clients (org_id, name) values ($1, 'QA klient') returning id", [org]);
  await query("insert into invoices (org_id, client_id, number, amount, due_on) values ($1, $2, 'QA/1', 100, current_date)", [org, cli]);
  await query("insert into documents (org_id, title) values ($1, 'QA dokument agencji')", [org]);
  await query("delete from organizations where id = $1", [org]);
  assert.equal((await query("select count(*)::int n from audit_log where org_id = $1", [org]))[0].n, 0);
  assert.equal((await query("select count(*)::int n from trash where org_id = $1", [org]))[0].n, 0);
});

test("task boards (K4): the team creates a board for its company, a task cannot point to another's, deleting a board keeps the tasks", async () => {
  const board = (await one(USERS.manager, "insert into projects (org_id, name, color) values ($1, 'Administracja', '3') returning id", [orgA])).id;
  const boardB = (await one(USERS.ownerB, "insert into projects (org_id, name) values ($1, 'Obca') returning id", [orgB])).id;
  await assert.rejects(queryAs(USERS.ownerA, "insert into projects (org_id, name, color) values ($1, 'Zły kolor', '9')", [orgA]));
  assert.equal((await queryAs(USERS.client, "select id from projects")).length, 0);
  assert.equal((await queryAs(USERS.ownerB, "select id from projects where id = $1", [board])).length, 0);
  const task = (await one(USERS.ownerA, "insert into tasks (org_id, title, project_id) values ($1, 'Na tablicy', $2) returning id", [orgA, board])).id;
  await assert.rejects(queryAs(USERS.ownerA, "update tasks set project_id = $2 where id = $1", [task, boardB]));
  await queryAs(USERS.ownerA, "delete from projects where id = $1", [board]);
  assert.equal((await one(USERS.ownerA, "select project_id from tasks where id = $1", [task])).project_id, null);
});

test("chat (K5): the whole team sees a channel, only members see a group and a private chat; a client and another agency nothing", async () => {
  const create = (user, kind, name, members) => one(user, "select create_chat_channel($1, $2, $3, $4::uuid[]) as id", [orgA, kind, name, members]).then((row) => row.id);
  const channel = await create(USERS.ownerA, "channel", "nagrywki", []);
  const direct = await create(USERS.ownerA, "direct", null, [USERS.manager]);
  assert.equal(await create(USERS.manager, "direct", null, [USERS.ownerA]), direct);
  const group = await create(USERS.ownerA, "group", "Strategia", [USERS.superadmin]);
  await assert.rejects(create(USERS.ownerA, "group", "Z klientką", [USERS.client]), /tylko osoby z zespołu/);
  await assert.rejects(create(USERS.client, "channel", "klient", []));
  await assert.rejects(one(USERS.ownerB, "select create_chat_channel($1, 'channel', 'obcy', '{}') as id", [orgA]));

  const seen = async (user) => (await queryAs(user, "select id from chat_channels")).map((row) => row.id);
  assert.deepEqual(new Set(await seen(USERS.manager)), new Set([channel, direct]));
  assert.deepEqual(new Set(await seen(USERS.superadmin)), new Set([channel, group]));
  assert.deepEqual(await seen(USERS.client), []);
  assert.deepEqual(await seen(USERS.ownerB), []);

  await queryAs(USERS.ownerA, "insert into chat_messages (org_id, channel_id, body) values ($1, $2, 'tylko my dwoje')", [orgA, direct]);
  await assert.rejects(queryAs(USERS.superadmin, "insert into chat_messages (org_id, channel_id, body) values ($1, $2, 'wcinam się')", [orgA, direct]));
  await assert.rejects(queryAs(USERS.ownerA, "insert into chat_messages (org_id, channel_id, client_id, body) values ($1, $2, $3, 'oba')", [orgA, channel, beauty]));
  assert.equal((await queryAs(USERS.manager, "select id from chat_messages where channel_id = $1", [direct])).length, 1);
  assert.equal((await queryAs(USERS.superadmin, "select id from chat_messages where channel_id = $1", [direct])).length, 0);
  assert.equal((await queryAs(USERS.client, "select id from chat_messages where channel_id is not null")).length, 0);
  const bell = await queryAs(USERS.manager, "select link from notifications where link = $1", [`/wiadomosci/kanal/${direct}`]);
  assert.equal(bell.length, 1);
  assert.equal((await queryAs(USERS.superadmin, "select link from notifications where link = $1", [`/wiadomosci/kanal/${direct}`])).length, 0);

  await queryAs(USERS.manager, "insert into chat_reply_acks (org_id, client_id) values ($1, $2)", [orgA, beauty]);
  await assert.rejects(queryAs(USERS.client, "insert into chat_reply_acks (org_id, client_id) values ($1, $2) on conflict (client_id) do update set acked_at = now()", [orgA, beauty]));
  assert.equal((await queryAs(USERS.client, "select * from chat_reply_acks")).length, 0);
});

test("F6a: task close date from the database; time reminder once a day, only when no entry exists", async () => {
  const task = (await one(USERS.manager, "insert into tasks (org_id, title) values ($1, 'QA w terminie') returning id", [orgA])).id;
  await queryAs(USERS.manager, "update tasks set status = 'done' where id = $1", [task]);
  assert.ok((await one(USERS.manager, "select done_at from tasks where id = $1", [task])).done_at);
  await queryAs(USERS.manager, "update tasks set status = 'todo' where id = $1", [task]);
  assert.equal((await one(USERS.manager, "select done_at from tasks where id = $1", [task])).done_at, null);

  const day = (daysAgo) => `(now() at time zone 'Europe/Warsaw')::date - ${daysAgo}`;
  const count = async () => (await queryAs(USERS.manager, "select 1 from notifications where kind = 'time_missing'")).length;
  const remind = (daysAgo) => queryAs(USERS.manager, `select remind_missing_time($1, ${day(daysAgo)})`, [orgA]);
  await queryAs(USERS.ownerB, `select remind_missing_time($1, ${day(1)})`, [orgB]);
  assert.equal((await queryAs(USERS.ownerB, "select 1 from notifications where kind = 'time_missing'")).length, 0);
  await queryAs(USERS.manager, `delete from time_entries where (started_at at time zone 'Europe/Warsaw')::date between ${day(7)} and ${day(1)}`);
  const entry = (await one(USERS.manager, `insert into time_entries (org_id, started_at, ended_at, source)
    values ($1, (${day(3)} + time '12:00') at time zone 'Europe/Warsaw', (${day(3)} + time '13:00') at time zone 'Europe/Warsaw', 'manual') returning id`, [orgA])).id;
  await remind(3);
  assert.equal(await count(), 0);
  await remind(1);
  await remind(1);
  assert.equal(await count(), 1);
  await remind(0);
  await queryAs(USERS.client, `select remind_missing_time($1, ${day(2)})`, [orgA]);
  assert.equal(await count(), 1);
  await queryAs(USERS.manager, "delete from time_entries where id = $1", [entry]);
});

test("F1a: only that agency's Administrator sees and changes rates; a Manager (also their own), a client and another agency nothing", async () => {
  await queryAs(USERS.ownerA, "insert into member_rates (org_id, user_id, hourly_rate) values ($1, $2, 55.5)", [orgA, USERS.manager]);
  assert.equal(Number((await one(USERS.ownerA, "select hourly_rate from member_rates where user_id = $1", [USERS.manager])).hourly_rate), 55.5);
  for (const user of [USERS.manager, USERS.client, USERS.ownerB]) assert.equal((await queryAs(user, "select 1 from member_rates")).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into member_rates (org_id, user_id, hourly_rate) values ($1, $2, 999)", [orgA, USERS.manager2]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerB, "insert into member_rates (org_id, user_id, hourly_rate) values ($1, $2, 1)", [orgA, USERS.ownerB]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into member_rates (org_id, user_id, hourly_rate) values ($1, $2, -1)", [orgA, USERS.manager2]), /check/);
  await queryAs(USERS.ownerA, "delete from member_rates where org_id = $1", [orgA]);
});

test("F5a: only the Administrator sees and changes the website form key; 64 hex characters, different for each agency", async () => {
  const tokenA = (await one(USERS.ownerA, "insert into lead_forms (org_id) values ($1) returning token", [orgA])).token;
  const tokenB = (await one(USERS.ownerB, "insert into lead_forms (org_id) values ($1) returning token", [orgB])).token;
  assert.match(tokenA, /^[0-9a-f]{64}$/);
  assert.notEqual(tokenA, tokenB);
  for (const user of [USERS.manager, USERS.client]) assert.equal((await queryAs(user, "select 1 from lead_forms")).length, 0);
  assert.deepEqual((await queryAs(USERS.ownerB, "select org_id from lead_forms")).map((row) => row.org_id), [orgB]);
  await assert.rejects(queryAs(USERS.manager, "insert into lead_forms (org_id) values ($1)", [orgA]), /row-level security/);
  await queryAs(USERS.ownerA, "delete from lead_forms where org_id = $1", [orgA]);
  await queryAs(USERS.ownerB, "delete from lead_forms where org_id = $1", [orgB]);
});

test("F3a: the agency team reads contract templates, only the Administrator changes them; a client and another agency nothing", async () => {
  const id = (await one(USERS.ownerA, "insert into contract_templates (org_id, title, body) values ($1, 'Umowa', 'Umowa z [firma]') returning id", [orgA])).id;
  assert.equal((await queryAs(USERS.manager, "select title from contract_templates")).length, 1);
  for (const user of [USERS.client, USERS.ownerB]) assert.equal((await queryAs(user, "select 1 from contract_templates")).length, 0);
  await assert.rejects(queryAs(USERS.manager, "insert into contract_templates (org_id, title, body) values ($1, 'x', 'y')", [orgA]), /row-level security/);
  assert.equal((await queryAs(USERS.manager, "update contract_templates set body = 'x' where id = $1 returning 1", [id])).length, 0);
  await assert.rejects(queryAs(USERS.ownerB, "insert into contract_templates (org_id, title, body) values ($1, 'x', 'y')", [orgA]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into contract_templates (org_id, title, body) values ($1, '', 'y')", [orgA]), /check/);
  await queryAs(USERS.ownerA, "delete from contract_templates where id = $1", [id]);
});

test("Team: the agency team sees job titles, only the Administrator changes them; a client and another agency nothing", async () => {
  await queryAs(USERS.ownerA, "insert into team_profiles (org_id, user_id, position, skills) values ($1, $2, 'Grafik', 'Canva, montaż')", [orgA, USERS.manager]);
  assert.equal((await one(USERS.manager, "select position from team_profiles where user_id = $1", [USERS.manager])).position, "Grafik");
  for (const user of [USERS.client, USERS.ownerB]) assert.equal((await queryAs(user, "select 1 from team_profiles")).length, 0);
  assert.equal((await queryAs(USERS.manager, "update team_profiles set position = 'Szefowa' returning 1")).length, 0);
  await assert.rejects(queryAs(USERS.ownerB, "insert into team_profiles (org_id, user_id) values ($1, $2)", [orgA, USERS.ownerB]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into team_profiles (org_id, user_id, position) values ($1, $2, repeat('x', 81))", [orgA, USERS.manager2]), /check/);
  await queryAs(USERS.ownerA, "delete from team_profiles where org_id = $1", [orgA]);
});

test("issued contracts: the database assigns the number (next in the month), the team issues and reads, only the Administrator deletes; a client and another agency nothing", async () => {
  const docs = JSON.stringify([{ title: "Umowa", body: "Umowa nr [numer umowy]" }]);
  const contractA = await one(USERS.manager, "insert into contracts (org_id, client_id, number, month, year, documents) values ($1, $2, 99, 1, 2001, $3) returning id, number, month, year, created_by", [orgA, beauty, docs]);
  const contractB = await one(USERS.ownerA, "insert into contracts (org_id, client_id, number, month, year, documents) values ($1, $2, 0, 1, 2001, $3) returning number, month, year", [orgA, fit, docs]);
  const now = await one(USERS.ownerA, "select extract(month from now() at time zone 'Europe/Warsaw')::int as m, extract(year from now() at time zone 'Europe/Warsaw')::int as y");
  assert.deepEqual([contractA.number, contractA.month, contractA.year, contractA.created_by], [1, now.m, now.y, USERS.manager]);
  assert.equal(contractB.number, 2);
  await queryAs(USERS.ownerB, "insert into clients (org_id, name) values ($1, 'Obcy')", [orgB]);
  const obcy = (await one(USERS.ownerB, "select id from clients where name = 'Obcy'")).id;
  assert.equal((await one(USERS.ownerB, "insert into contracts (org_id, client_id, number, month, year, documents) values ($1, $2, 0, 1, 2001, $3) returning number", [orgB, obcy, docs])).number, 1);
  assert.equal((await queryAs(USERS.ownerB, "select 1 from contracts where org_id = $1", [orgA])).length, 0);
  assert.equal((await queryAs(USERS.client, "select 1 from contracts")).length, 0);
  await assert.rejects(queryAs(USERS.client, "insert into contracts (org_id, client_id, number, month, year, documents) values ($1, $2, 0, 1, 2001, $3)", [orgA, beauty, docs]), /row-level security/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into contracts (org_id, client_id, number, month, year, documents) values ($1, $2, 0, 1, 2001, $3)", [orgA, obcy, docs]), /foreign key|violates/);
  await assert.rejects(queryAs(USERS.ownerA, "insert into contracts (org_id, client_id, number, month, year, documents) values ($1, $2, 0, 1, 2001, '[]')", [orgA, beauty]), /check/);
  assert.equal((await queryAs(USERS.ownerA, "update contracts set documents = '[{}]' returning 1")).length, 0);
  assert.equal((await queryAs(USERS.manager, "delete from contracts where id = $1 returning 1", [contractA.id])).length, 0);
  assert.equal((await queryAs(USERS.ownerA, "delete from contracts where org_id = $1 returning 1", [orgA])).length, 2);
  await queryAs(USERS.ownerB, "delete from clients where id = $1", [obcy]);
});

test("guard: every app table has RLS enabled (a new table without RLS = red test)", async () => {
  const { rows } = await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity order by 1`);
  assert.deepEqual(rows.map((row) => row.relname), []);
  const total = (await db.query(`select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`)).rows[0].n;
  console.log(`RLS enabled on ${total} of ${total} tables`);
});
