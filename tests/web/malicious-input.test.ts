import { describe, expect, test } from "vitest";
import { searchTerm } from "../../packages/shared/src/data";
import { clientEmail, inviteEmail, notificationEmail, passwordResetEmail } from "../../apps/web/src/lib/mail";

const XSS = [
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "\"><svg onload=alert(1)>",
  "<a href=\"javascript:alert(1)\">klik</a>",
  "</div><iframe src=//zly.example></iframe>",
];

describe("search: text cannot change the query filter", () => {
  test("PostgREST filter syntax and ilike pattern characters are removed (comma, parentheses, quote, %, _, *, \\)", () => {
    for (const query of ["a,name.eq.x", "x),or(org_id.neq.0", "%", "a_b", "\"x\"", "*", "x\\", "beauty,company.ilike.*"]) {
      expect(searchTerm(query)).not.toMatch(/[%_,()"\\*]/);
    }
    expect(searchTerm("Beauty,org_id.neq.00000000")).toBe("Beauty org id.neq.00000000");
    expect(searchTerm("'; DROP TABLE clients; --")).toBe("'; DROP TABLE clients; --");
  });
});

describe("mails: a script in user data does not reach the HTML", () => {
  const noRawTags = (html: string) => {
    expect(html).not.toMatch(/<(script|img|svg|iframe)\b/i);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).toMatch(/&#60;/);
  };

  test("template mail (content from the team)", () => {
    for (const payload of XSS) noRawTags(clientEmail({ to: "a@b.pl", subject: payload, body: `Cześć ${payload}` }).html);
  });

  test("notification (title and body from client, post and message names)", () => {
    for (const payload of XSS) noRawTags(notificationEmail({ to: "a@b.pl", title: payload, body: payload, link: "https://app.example/x" }).html);
  });

  test("invitation (agency and client name) and Superadmin's custom system mails", () => {
    const base = { to: "a@b.pl", link: "https://app.example/accept" };
    for (const payload of XSS) {
      noRawTags(inviteEmail({ ...base, orgName: payload, clientName: payload }).html);
      noRawTags(inviteEmail({ ...base, orgName: "Fensi", custom: { subject: payload, body: payload } }).html);
      noRawTags(passwordResetEmail({ ...base, custom: { subject: payload, body: payload } }).html);
    }
  });

  test("headers: a newline in the subject cannot add a hidden recipient (Bcc)", () => {
    for (const subject of ["Faktura\r\nBcc: zly@example.com", "Faktura\nCc: zly@example.com", "Faktura\r\n\r\n<html>"]) {
      expect(clientEmail({ to: "a@b.pl", subject, body: "x" }).subject).not.toMatch(/[\r\n]/);
      expect(inviteEmail({ to: "a@b.pl", link: "https://x", orgName: "F", custom: { subject, body: "x" } }).subject).not.toMatch(/[\r\n]/);
    }
    expect(inviteEmail({ to: "a@b.pl", link: "https://x", orgName: "Zła\"\r\nBcc: x@y.pl" }).from).not.toMatch(/[\r\n"]{2,}|\r|\n/);
  });

  test("links in the body: only http(s) are clickable, javascript: stays text", () => {
    const html = clientEmail({ to: "a@b.pl", subject: "x", body: "javascript:alert(1) i https://fensiapp.pro/raport" }).html;
    expect(html).toContain('<a href="https://fensiapp.pro/raport">');
    expect(html).not.toMatch(/href="javascript:/);
  });
});

describe("client mail (Z8): personal sender", () => {
  test("sender address from the app domain, person name without header characters, replies to the person, CC/BCC", async () => {
    const mail = clientEmail({ to: "a@b.pl", subject: "x", body: "y", cc: ["c@d.pl"], bcc: ["e@f.pl"], personal: { name: 'Anna "W"\r\nBcc: zly@x.pl', email: "anna@example.com" } },
      { RESEND_API_KEY: "k" });
    expect(mail.from).toBe('"Anna W · Fensi Media" <biuro@mail.fensiapp.pro>'.replace("Anna W", "Anna WBcc: zly@x.pl"));
    expect(mail.replyTo).toBe("anna@example.com");
    expect(mail).toMatchObject({ cc: ["c@d.pl"], bcc: ["e@f.pl"] });
  });
});
