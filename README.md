# Fensi Dashboard: test automation showcase

A selection of the test suite and CI setup from **Fensi Dashboard**, a production SaaS web application for social media agencies, live at [fensiapp.pro](https://fensiapp.pro).

I build and test the whole product as a freelancer for Fensi Media. The application source code is private. This repository shows how it is tested.

> The app's interface is in Polish, so selectors and expected texts in the tests are in Polish. Code, test names and comments are in English.

## The product

An agency workspace and client portal in one app:

- **Agency side:** lead CRM (kanban board and table, CSV import/export), clients, tasks with watchers and private boards, content calendar, work calendar, invoices, monthly reports, time tracking, team chat, knowledge base, contracts
- **Client portal:** approving or rejecting posts, comments, files, reports
- **Platform:** multi-tenant organizations, roles (Administrator, Manager, Client) and a platform superadmin, e-mail notifications

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | TypeScript, Next.js (App Router), React, Tailwind CSS |
| Backend | Supabase: PostgreSQL with Row Level Security, Auth, Storage, Realtime |
| Testing | Playwright (E2E), Vitest, PGlite (in-memory PostgreSQL) |
| CI/CD | GitHub Actions, Vercel, separate acceptance (staging) and production environments |
| Other | pnpm + Turborepo monorepo, Resend (e-mail), CSP with nonces |

## Test strategy

| Level | What | Where |
|---|---|---|
| E2E | 90+ Playwright tests of real user journeys: staff, client portal, superadmin, public pages, mobile viewport | [`e2e/`](e2e) |
| Database security | 100+ tests of PostgreSQL Row Level Security: tenant isolation, role permissions, security-definer functions, storage rules | [`tests/db/rls.test.mjs`](tests/db/rls.test.mjs) |
| Application security | XSS and e-mail header injection payloads, login rate limiting, CSP and upload rules | [`tests/web/`](tests/web) |
| Unit | Business logic: money, Polish tax ID (NIP) validation, reporting periods, CSV import | [`tests/shared/`](tests/shared) |

The full private suite has **470+ Vitest tests** and **90+ Playwright E2E tests**.

### Highlights

- **Throwaway test environment in CI.** The E2E job starts a local Supabase stack in Docker, applies every migration from scratch and seeds a test account with a random password ([`e2e/seed-ci.ts`](e2e/seed-ci.ts)). No shared or production database is touched, and the seed refuses to run against anything but localhost.
- **Authentication once, reused everywhere.** A Playwright setup project signs in and saves the session state ([`e2e/auth.setup.ts`](e2e/auth.setup.ts)). Staff, mobile and superadmin projects depend on it ([`playwright.config.ts`](playwright.config.ts)).
- **RLS tests without Docker.** [`tests/db/rls.test.mjs`](tests/db/rls.test.mjs) runs every migration in PGlite (in-memory PostgreSQL) and checks each query as a specific user, so database permissions are tested on every `pnpm test` in seconds.
- **Quality gates in CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): dependency audit, unit and database tests, type checking and linting on every push to main and every pull request. A weekly scheduled run catches new vulnerabilities, and the E2E job runs on demand before each release.
- **Release flow:** feature branch → local checks → acceptance environment → green CI with E2E → manual check on acceptance → production.

## Running

These files are an excerpt: they import application code that is not in this repository, so they do not run on their own. In the private repository:

```bash
pnpm test        # Vitest: unit, security and RLS tests
pnpm e2e         # Playwright E2E tests
```

## Author

Daniel Dąbrowski, QA Automation Engineer · [LinkedIn](https://linkedin.com/in/daniel-dabrowski12345)

© 2026 Daniel Dąbrowski. All rights reserved. This code is published for viewing only: no license is granted to copy, modify or reuse it.
