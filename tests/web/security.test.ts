import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { appUrl } from "../../apps/web/src/lib/app-url";
import { buildCsp, STATIC_SECURITY_HEADERS } from "../../apps/web/src/lib/security-headers";
import { ALLOWED_FILE_TYPES, fileContentType } from "../../packages/shared/src/types";

describe("app address in mail links (APP_URL)", () => {
  test("from the environment variable, without path and trailing slash", () => {
    expect(appUrl({ APP_URL: "https://app.fensi.pl/" })).toBe("https://app.fensi.pl");
    expect(appUrl({ APP_URL: " https://app.fensi.pl/costam?x=1 " })).toBe("https://app.fensi.pl");
  });

  test("locally without APP_URL: localhost; in production missing APP_URL = error (instead of guessing from headers)", () => {
    expect(appUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
    expect(() => appUrl({ NODE_ENV: "production" })).toThrow("Brak APP_URL");
  });

  test("http outside localhost and junk are rejected", () => {
    expect(() => appUrl({ APP_URL: "http://app.fensi.pl" })).toThrow("https");
    expect(() => appUrl({ APP_URL: "javascript:alert(1)" })).toThrow();
    expect(() => appUrl({ APP_URL: "nie-adres" })).toThrow();
    expect(appUrl({ APP_URL: "http://127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
  });
});

describe("Content-Security-Policy", () => {
  const prod = buildCsp({ nonce: "abc123", supabaseUrl: "https://xyz.supabase.co" });

  test("scripts only with a one-time nonce; no eval or inline in production", () => {
    expect(prod).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(prod).not.toContain("unsafe-eval");
    expect(prod).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  test("no framing, objects, foreign forms or base", () => {
    for (const directive of ["frame-ancestors 'none'", "object-src 'none'", "form-action 'self'", "base-uri 'self'", "default-src 'self'"]) expect(prod).toContain(directive);
  });

  test("connections only to us and to Supabase (data, files, realtime)", () => {
    expect(prod).toContain("connect-src 'self' https://xyz.supabase.co wss://xyz.supabase.co;");
    expect(prod).toContain("img-src 'self' data: blob: https://xyz.supabase.co");
    const local = buildCsp({ nonce: "n", supabaseUrl: "http://127.0.0.1:54321", dev: true });
    expect(local).toContain("ws://127.0.0.1:54321");
    expect(local).toContain("'unsafe-eval'");
    expect(prod).toContain("upgrade-insecure-requests");
    expect(buildCsp({ nonce: "n", supabaseUrl: "http://127.0.0.1:54321" })).not.toContain("upgrade-insecure-requests");
  });

  test("other headers: nosniff, no framing, referrer, HSTS, permissions", () => {
    const headers = Object.fromEntries(STATIC_SECURITY_HEADERS.map((header) => [header.key, header.value]));
    expect(headers).toMatchObject({ "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" });
    expect(headers["Strict-Transport-Security"]).toMatch(/max-age=\d{8}/);
    expect(headers["Permissions-Policy"]).toContain("camera=()");
  });
});

describe("allowed file types", () => {
  test("SVG, HTML, scripts and executables rejected — also when disguised as an image", () => {
    expect(fileContentType("logo.svg", "image/svg+xml")).toBeNull();
    expect(fileContentType("strona.html", "text/html")).toBeNull();
    expect(fileContentType("x.js", "text/javascript")).toBeNull();
    expect(fileContentType("setup.exe", "application/x-msdownload")).toBeNull();
    expect(fileContentType("obrazek.png", "image/svg+xml")).toBeNull();
    expect(fileContentType("bez-rozszerzenia", "")).toBeNull();
  });

  test("allowed types pass; missing browser type (HEIC, octet-stream) = type from the extension", () => {
    expect(fileContentType("umowa.pdf", "application/pdf")).toBe("application/pdf");
    expect(fileContentType("IMG_1.HEIC", "")).toBe("image/heic");
    expect(fileContentType("raport.xlsx", "application/octet-stream")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(fileContentType("paczka.zip", "application/x-zip-compressed")).toBe("application/zip");
  });

  test("the list in the app = the list in the storage migration (they cannot drift apart)", () => {
    const sql = readFileSync(new URL("../../supabase/migrations/20261113120000_allowed_file_types.sql", import.meta.url), "utf8");
    const inSql = [...sql.slice(sql.indexOf("array[")).matchAll(/'([a-z]+\/[\w.+-]+)'/g)].map((match) => match[1]).sort();
    expect(inSql).toEqual(Object.keys(ALLOWED_FILE_TYPES).sort());
  });
});
