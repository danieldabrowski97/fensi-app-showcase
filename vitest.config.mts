import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const web = (relativePath: string) => fileURLToPath(new URL(`./apps/web/${relativePath}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@/": web("src/"), // resolves "@/lib/…" like the web app
      "@fensi/shared": fileURLToPath(new URL("./packages/shared/src/index.ts", import.meta.url)), // a single module instance so vi.mock applies
      "next/navigation": web("node_modules/next/navigation.js"), // next is a dependency of apps/web, not of the root
      "next/cache": web("node_modules/next/cache.js"),
      "next/headers": web("node_modules/next/headers.js"),
      "server-only": web("node_modules/server-only/empty.js"), // tests run in Node without a React server, where this module would throw
    },
  },
  test: {
    include: ["tests/**/*.test.{ts,mjs}"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
