# Fensi App: full-stack SaaS case study

**Fensi App** is a production SaaS web application for social media agencies, live at [fensiapp.pro](https://fensiapp.pro). I designed, built, secured, tested and launched it on my own as a freelance developer for Fensi Media, with full technical responsibility and product decisions made together with the client.

The application source code is private. This repository shows how it is built and tested: architecture, engineering decisions, selected code samples and a large part of the test suite.

> The app's interface is in Polish, so user-facing texts and test selectors are in Polish. Code, test names and comments are in English.

## My role

| | |
|---|---|
| Ownership | Sole developer: requirements with the client, architecture, database design, security, testing, releases and support |
| Product decisions | Features prioritised with the client based on user testing sessions with the agency team |
| Architecture | Next.js (TypeScript) monorepo, PostgreSQL with Row Level Security as the main access control layer |
| Security | Tenant isolation and roles enforced in the database, strict CSP, rate-limited authentication, XSS and injection tests |
| Testing | 470+ Vitest unit, security and database tests, 90+ Playwright E2E tests |
| Delivery | Acceptance (staging) and production environments, release gate on green CI in GitHub Actions, in production since November 2026 |

## The product

An agency workspace and a client portal in one app:

- **Agency side:** lead CRM (kanban board and table, CSV import/export, web form webhook), clients and their onboarding journey, tasks with watchers, approvers and private boards, content calendar with drag and drop, work calendar with shoots and blockers, invoices, monthly reports (printable to PDF), time tracking with team summaries, team chat with channels, knowledge base with version history, contracts generated from templates
- **Client portal:** approving or rejecting posts and batches, comments, files, reports
- **Platform:** multi-tenant organizations, roles (Administrator, Manager, Client) plus a platform superadmin, in-app and e-mail notifications, per-agency branding (colors and logo)

### Screenshots

Demo data, captured on the acceptance environment.

| Dashboard | Lead CRM |
|---|---|
| ![Admin dashboard](docs/screenshots/dashboard.png) | ![Lead kanban board](docs/screenshots/leads.png) |
| **Tasks** | **Content calendar** |
| ![Task board](docs/screenshots/tasks.png) | ![Publishing calendar](docs/screenshots/calendar.png) |
| **Clients** | |
| ![Client list](docs/screenshots/clients.png) | |

## Architecture

```mermaid
flowchart LR
  user([Agency team / client]) --> proxy

  subgraph vercel [Vercel]
    proxy["proxy.ts<br/>session refresh, CSP nonce"] --> next["Next.js App Router<br/>React Server Components"]
    next --> actions["Server actions<br/>attempt() → Result"]
  end

  subgraph supabase [Supabase]
    auth[Auth]
    pg[("PostgreSQL<br/>RLS on every table<br/>security-definer triggers")]
    storage[Storage<br/>private files, public avatars]
    realtime[Realtime<br/>notification bell]
  end

  next --> auth
  next --> pg
  actions --> pg
  actions --> storage
  realtime --> user
  actions -- "after() + 60 s grouping" --> resend[Resend<br/>transactional e-mail]

  subgraph delivery [Delivery]
    gh[GitHub Actions<br/>audit, tests, typecheck, lint, E2E]
    acc[acceptance<br/>staging]
    prod[production]
  end
  gh --> acc --> prod
```

**Monorepo layout:** `apps/web` (Next.js), `apps/mobile` (Expo, early stage), `packages/shared` (types, data access layer, formatting, e-mail templates), `supabase/` (migrations), `tests/` and `e2e/`.

## Engineering decisions

- **Security in the database, not only in the UI.** Every table has Row Level Security. Tenant isolation, roles and special cases (for example private tasks) are enforced by policies and `security definer` triggers, so a bug in the frontend cannot leak another agency's data. See [`samples/database/`](samples/database).
- **One error contract for all server actions.** Each action is wrapped in `attempt()`, which turns expected errors into a user-facing message and logs the rest. Forms use one `ActionForm` component that prevents double submits and shows toasts. See [`samples/server/action.ts`](samples/server/action.ts) and [`samples/ui/action-form.tsx`](samples/ui/action-form.tsx).
- **Grouped e-mail notifications without a cron job.** Notifications are stored in the database and shown live through Realtime. E-mails are sent from `after()` with a 60-second delay, so several events become one digest. Rows are claimed with a single conditional update, so concurrent requests never send the same e-mail twice. See [`samples/server/notify.ts`](samples/server/notify.ts).
- **Strict Content Security Policy.** A per-request nonce with `strict-dynamic`, no inline scripts in production, no framing, plus HSTS and other headers. See [`samples/server/security-headers.ts`](samples/server/security-headers.ts) and [`samples/server/proxy.ts`](samples/server/proxy.ts).
- **Rate-limited authentication.** Sign-in, password reset and sign-up attempts are counted per e-mail and per IP, with a pure, unit-tested decision function. See [`samples/server/rate-limit.ts`](samples/server/rate-limit.ts) and its tests in [`tests/web/rate-limit.test.ts`](tests/web/rate-limit.test.ts).
- **Two environments and a release gate.** Feature branch → local checks → acceptance environment with its own database → green CI including E2E → manual check → production. Database migrations reach production only through the same flow.

## Test strategy

| Level | What | Where |
|---|---|---|
| E2E | 90+ Playwright tests of real user journeys: staff, client portal, superadmin, public pages, mobile viewport | [`e2e/`](e2e) |
| Database security | 100+ tests of Row Level Security: tenant isolation, role permissions, triggers, storage rules | [`tests/db/rls.test.mjs`](tests/db/rls.test.mjs) |
| Application security | XSS and e-mail header injection payloads, login rate limiting, CSP and upload rules | [`tests/web/`](tests/web) |
| Unit | Business logic: money, Polish tax ID (NIP) validation, reporting periods, CSV import | [`tests/shared/`](tests/shared) |

- **Throwaway test environment in CI.** The E2E job starts a local Supabase stack in Docker, applies every migration from scratch and seeds a test account with a random password ([`e2e/seed-ci.ts`](e2e/seed-ci.ts)). The seed refuses to run against anything but localhost.
- **Authentication once, reused everywhere.** A Playwright setup project signs in and saves the session state. Staff, mobile and superadmin projects depend on it ([`playwright.config.ts`](playwright.config.ts)).
- **RLS tests without Docker.** [`tests/db/rls.test.mjs`](tests/db/rls.test.mjs) runs every migration in PGlite (in-memory PostgreSQL) and checks queries as specific users, so database permissions are verified on every `pnpm test` in seconds.
- **Quality gates in CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): dependency audit, tests, type checking and linting on every push to main and every pull request, a weekly scheduled run for new vulnerabilities, and E2E before each release.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | TypeScript, Next.js (App Router, Server Components), React, Tailwind CSS |
| Backend | Next.js server actions, Supabase: PostgreSQL, Auth, Storage, Realtime |
| Testing | Playwright, Vitest, PGlite |
| Infrastructure | Vercel, Supabase (production and acceptance projects), Resend, GitHub Actions |
| Tooling | pnpm, Turborepo, ESLint, Claude Code |

## About this repository

The files here are excerpts: they import application code that is not published, so they do not run on their own. CI is disabled in this repository for the same reason.

## Author

Daniel Dąbrowski · [LinkedIn](https://linkedin.com/in/daniel-dabrowski12345)

© 2026 Daniel Dąbrowski. All rights reserved. This code is published for viewing only: no license is granted to copy, modify or reuse it.
