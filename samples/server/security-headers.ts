export function buildCsp({ nonce, supabaseUrl, dev = false }: { nonce: string; supabaseUrl: string; dev?: boolean }) {
  const supabase = new URL(supabaseUrl);
  const sbWs = `${supabase.protocol === "https:" ? "wss:" : "ws:"}//${supabase.host}`;
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`, // eval only in development (React dev tools)
    "style-src 'self' 'unsafe-inline'", // inline style attributes (drag and drop, previews); they cannot inject scripts
    `img-src 'self' data: blob: ${supabase.origin}`,
    `media-src 'self' blob: ${supabase.origin}`,
    "font-src 'self' data:",
    `connect-src 'self' ${supabase.origin} ${sbWs}${dev ? " ws:" : ""}`,
    "frame-ancestors 'none'", // clickjacking protection
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(!dev && supabase.protocol === "https:" ? ["upgrade-insecure-requests"] : []), // not with a local http database (CI)
  ].join("; ");
}

export const STATIC_SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" }, // older browsers; newer ones use frame-ancestors in the CSP
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }, // only takes effect over https
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];
