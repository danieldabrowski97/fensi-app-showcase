import { appUrl } from "@/lib/app-url";
import { after } from "next/server";
import { adminDb } from "@/lib/admin";
import { sendDigestEmail, sendNotificationEmail } from "@/lib/mail";

export const GROUP_DELAY_MS = 60_000;
const WINDOW_MS = 10 * 60_000;

export const IN_APP_ONLY = ["task_assigned", "time_missing", "lead_form", "task_comment", "team_message", "client_request", "task_watch", "task_approve"] as const;

export async function sendPendingNotificationEmails(baseUrl: string) {
  const admin = adminDb();
  const { data: claimed, error } = await admin
    .from("notifications")
    .update({ emailed_at: new Date().toISOString() })
    .is("emailed_at", null)
    .not("kind", "in", `(${IN_APP_ONLY.join(",")})`)
    .gte("created_at", new Date(Date.now() - WINDOW_MS).toISOString())
    .select("id, user_id, title, body, link");
  if (error) throw new Error(error.message);
  if (!claimed?.length) return 0;

  const ids = [...new Set(claimed.map((notification) => notification.user_id))];
  const [{ data: profiles }, { data: muted }] = await Promise.all([
    admin.from("profiles").select("id, email").in("id", ids),
    admin.from("user_prefs").select("user_id").in("user_id", ids).eq("email_notifications", false), // user turned e-mail notifications off
  ]);
  const off = new Set((muted ?? []).map((muted) => muted.user_id));
  const emailOf = new Map((profiles ?? []).filter((profile) => !off.has(profile.id)).map((profile) => [profile.id, profile.email]));
  const byUser = Map.groupBy(claimed, (notification) => notification.user_id);
  const groups = [...byUser.values()];
  const results = await Promise.allSettled(
    groups.map((group) => {
      const to = emailOf.get(group[0].user_id);
      if (!to) return null;
      const items = group.map((notification) => ({ title: notification.title, body: notification.body ?? "", link: `${baseUrl}${notification.link ?? "/"}` }));
      return items.length === 1 ? sendNotificationEmail({ to, ...items[0] }) : sendDigestEmail({ to, items, link: `${baseUrl}/` });
    }),
  );
  await Promise.all(results.map(async (result, index) => {
    if (result.status !== "rejected") return;
    console.error("Notification e-mail failed", result.reason);
    await admin.from("notifications").update({ email_error: String((result.reason as Error)?.message ?? result.reason).slice(0, 500) }).in("id", groups[index].map((notification) => notification.id));
  }));
  return claimed.length;
}

export async function queueNotificationEmails() {
  const baseUrl = appUrl();
  after(async () => {
    await new Promise((resolve) => setTimeout(resolve, GROUP_DELAY_MS));
    await sendPendingNotificationEmails(baseUrl).catch((error) => console.error("Sending notification e-mails failed", error));
  });
}
