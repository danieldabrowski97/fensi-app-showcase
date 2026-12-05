import { createClient } from "@supabase/supabase-js";

const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anon, SUPABASE_SECRET_KEY: secret, E2E_EMAIL: email, E2E_PASSWORD: password } = process.env;
if (!url || !anon || !secret || !email || !password) throw new Error("Missing environment variables for the e2e seed.");
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error(`The e2e seed runs only against a local database, not ${url}.`);

const admin = createClient(url, secret, { auth: { persistSession: false } });
const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Admin E2E" } });
if (created.error) throw created.error;
const superadminInsert = await admin.from("platform_admins").insert({ user_id: created.data.user.id });
if (superadminInsert.error) throw superadminInsert.error;

const user = createClient(url, anon, { auth: { persistSession: false } });
const signIn = await user.auth.signInWithPassword({ email, password });
if (signIn.error) throw signIn.error;
const org = await user.rpc("create_organization", { org_name: "Agencja E2E" });
if (org.error) throw org.error;
const seed = await user.rpc("seed_demo_data", { org: org.data });
if (seed.error) throw seed.error;
console.log("E2E seed ready: organization", org.data);
