import { after } from "next/server";
import { headers } from "next/headers";
import { adminDb } from "@/lib/admin";

export type AttemptKind = "login" | "reset" | "signup";
type Rule = { key: string; max: number; windowMin: number };

export const LIMITS: Record<AttemptKind, { email?: { max: number; windowMin: number }; ip: { max: number; windowMin: number } }> = {
  login: { email: { max: 5, windowMin: 15 }, ip: { max: 20, windowMin: 15 } }, // failed sign-ins
  reset: { email: { max: 3, windowMin: 60 }, ip: { max: 10, windowMin: 60 } }, // password reset link requests
  signup: { ip: { max: 5, windowMin: 60 } }, // new accounts from one IP address
};

export function decide(attempts: { key: string; created_at: string }[], rules: Rule[], now = Date.now()) {
  let retryAfterMin = 0;
  for (const rule of rules) {
    const windowStart = now - rule.windowMin * 60_000;
    const inWindow = attempts
      .filter((attempt) => attempt.key === rule.key && new Date(attempt.created_at).getTime() > windowStart)
      .map((attempt) => new Date(attempt.created_at).getTime())
      .sort((timeA, timeB) => timeA - timeB);
    if (inWindow.length >= rule.max) {
      const freeAt = inWindow[inWindow.length - rule.max] + rule.windowMin * 60_000;
      retryAfterMin = Math.max(retryAfterMin, Math.ceil((freeAt - now) / 60_000));
    }
  }
  return { blocked: retryAfterMin > 0, retryAfterMin };
}

export async function clientIp() {
  const requestHeaders = await headers();
  return requestHeaders.get("x-forwarded-for")?.split(",")[0].trim() || requestHeaders.get("x-real-ip") || "unknown";
}

function rulesFor(kind: AttemptKind, email: string | undefined, ipAddress: string): Rule[] {
  const limit = LIMITS[kind];
  return [
    ...(limit.email && email ? [{ key: `email:${email}`, ...limit.email }] : []),
    { key: `ip:${ipAddress}`, ...limit.ip },
  ];
}

export async function checkLimit(kind: AttemptKind, email?: string) {
  const rules = rulesFor(kind, email, await clientIp());
  const since = new Date(Date.now() - Math.max(...rules.map((rule) => rule.windowMin)) * 60_000).toISOString();
  const { data, error } = await adminDb()
    .from("auth_attempts")
    .select("key, created_at")
    .eq("kind", kind)
    .in("key", rules.map((rule) => rule.key))
    .gte("created_at", since);
  if (error) throw new Error(error.message);
  return decide(data ?? [], rules);
}

export async function recordAttempt(kind: AttemptKind, email?: string) {
  const ipAddress = await clientIp();
  const admin = adminDb();
  await admin.from("auth_attempts").insert(rulesFor(kind, email, ipAddress).map((rule) => ({ kind, key: rule.key })));
  await admin.from("auth_attempts").delete().lt("created_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString());
}

export async function clearAttempts(kind: AttemptKind, email: string) {
  await adminDb().from("auth_attempts").delete().eq("kind", kind).eq("key", `email:${email}`);
}

export function clearAttemptsLater(kind: AttemptKind, email: string) {
  after(() => clearAttempts(kind, email).catch((error) => console.error("Resetting the attempt counter failed", error)));
}
