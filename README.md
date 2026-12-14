# S Learning

Learning + earnings platform for Ghana and Nigeria. **Next.js 15 (App Router) · TypeScript · Prisma · PostgreSQL.**
One REST API (`/api/v1`) powers the website, the CMS (`/admin`) and your future **mobile app**.

## Quick start
```bash
cp .env.example .env            # then edit secrets
docker compose up -d            # PostgreSQL on :5432 (or point DATABASE_URL at your own)
npm install
npx prisma migrate dev --name init   # creates the tables and the first migration (commit prisma/migrations)
npm run db:seed                 # placeholder content + admin user
npm run dev                     # http://localhost:3000   CMS: /admin
```
Before running `npm run db:seed`, set `ADMIN_USERNAME`, `ADMIN_EMAIL`, and a unique `ADMIN_PASSWORD` of at least 16 characters in `.env`. Configure the Supabase URL, service-role key, and public anon/publishable key as described below. The seed refuses missing or weak admin credentials; there are no default administrator credentials. After seeding, link the admin account with `npm run auth:import-supabase-users -- --apply`.
Production: `npm run build && npm run db:deploy && npm start` (or `docker build -t s-learning .`).

## Structure
```
prisma/schema.prisma        data model (money = integer minor units)   prisma/seed.ts   placeholder content
src/app/                    pages (server components for public pages, client components for member screens)
src/app/api/v1/[[...path]]  one catch-all route handler -> src/server/routes/*  (public, auth, member, learning, admin)
src/server/                 db, Supabase Auth sessions, payments (Paystack), providers, ledger helpers, mail
src/components/             UI (Header, Learn player, Withdraw, CMS in components/admin/*)
```
## Where to change placeholders
Activation fees, rewards, limits, business details, video URL, homepage reviews: **CMS > Settings** (or `prisma/seed.ts` before seeding). Amounts are in minor units in the DB; the CMS shows normal amounts.
Images: CMS upload (auto-optimised WebP + thumbnail) or paste a URL; empty images show labelled placeholders.
Logo: temporary mark in `src/components/Logo.tsx` and `public/icon.svg`. Brand name comes from the `site` setting.
Course catalogue: search by keyword, topic, skill level, access, duration, and language. Duration filters use each course's total minutes; language choices come from published courses.

## Supabase Storage
Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env` and in the production host's server-side environment. The service-role key is secret: never use it in browser code or commit it.

The first upload creates two buckets if they do not exist: `public-media` (public, WebP images only) and `private-files` (private PDFs only, up to 50 MiB per file). The app uses short-lived signed links for private PDFs. Do not change either bucket's visibility.

To move existing files from `uploads/public` and `uploads/private` and update matching database URLs, run `npm run storage:migrate`. It is safe to re-run and leaves the local files untouched. It stops without changing database URLs if any database image reference has no matching local file; restore that file and run the command again. Private PDFs larger than 50 MiB need a higher allowed upload limit in the Supabase project and bucket before migration. New CMS images, avatars, PDFs, and imported eBook files go directly to Supabase Storage.

## PDF lesson outlines
Saving a PDF lesson queues outline analysis; it does not parse the PDF inside the web request. Run a separate, persistent worker with access to the same `DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`:
```bash
python -m pip install -r requirements-pdf.txt
npm run pdf:worker
```
The worker uses PyMuPDF to prefer PDF bookmarks, fall back to font-size heading detection, then split the document into 10-page sections. Learners see page ranges, excerpts, and estimated study-time badges in the lesson reader. Selecting a section opens only its rendered page images in the learning window; the PDF itself is never sent to the browser. If analysis fails, the lesson remains available without an outline; the CMS shows the analysis status and provides a **Re-analyze** action. Run the worker under a process manager (for example PM2 or systemd) with automatic restart. Existing PDFs are not automatically queued by the migration; backfill selects a small batch of unqueued lessons. Monitor queued jobs that have stalled with:
```sql
SELECT id, title, "outlineRequestedAt"
FROM "Lesson"
WHERE kind = 'pdf' AND "outlineStatus" = 'pending'
  AND "outlineRequestedAt" IS NOT NULL
  AND "outlineRequestedAt" < now() - interval '5 minutes'
ORDER BY "outlineRequestedAt";
```

Section reading uses a separate, private PyMuPDF page-renderer service so the browser receives rendered page images, never the source PDF. The reader preloads the next page, except the section's final page, through the same rate-limited endpoint; the final page is fetched on navigation so preloading does not mark the section as read. Its **Data saver** option is stored in the browser and requests half-scale images. The table-of-contents section of a preview PDF is public; every other course page and all other course content require an activated account. Run the renderer beside the app or on a private worker host, and configure the same random `PDF_RENDERER_TOKEN` in both processes plus `PDF_RENDERER_URL` in the app:
```bash
set PDF_RENDERER_TOKEN=<random-secret-at-least-32-characters>
set SUPABASE_URL=<your-supabase-project-url>
python scripts/pdf_page_renderer.py
```
The app calls `POST /render/page` with a JSON body containing `pdf_url` and `page`; the renderer may return a JPEG or PNG image.
The renderer binds to localhost by default; if it is on another host, set `PDF_RENDERER_HOST` appropriately and restrict network access to the app. It keeps a bounded in-memory cache for PDF bytes and rendered pages. Section completion is stored in `SectionProgress`; apply the new `20261104170000_add_section_progress` migration before deploying this code. For a preview PDF, only its section titled `Contents` or `Table of Contents` is readable without account activation; all other section pages require an activated account.
For the hosted service in `services/pdf-renderer/main.py`, set `ALLOWED_PDF_HOSTS` in the renderer environment to the hostname from the app's `SUPABASE_URL` (hostname only, such as `your-project.supabase.co`). The host must match the signed PDF URL; restart the renderer after changing the allowlist.

After applying migrations, existing uploaded PDF lessons can be analyzed in small batches with `npm run pdf:backfill -- --limit=5` (the default limit is 5; run this in an environment with Python/PyMuPDF and the app's database/storage credentials). Add `--include-failed` to retry failed lessons after correcting their files or the cause of the failure. New PDF lessons saved in the CMS are queued automatically, including when a PDF is added to an existing lesson; the persistent `npm run pdf:worker` process must be running to analyze queued uploads. The CMS shows `Queued`, `Ready`, or `Failed`; use the lesson's **Re-analyze** action after fixing a failed file. For Vercel deployments, run the worker and backfill from a separate Python-enabled worker host; do not run PDF analysis in a Vercel request.

## Google sign-in
Set the public Supabase anon/publishable key as `SUPABASE_ANON_KEY` or `SUPABASE_PUBLISHABLE_KEY` in the local and production environments before building. The app can reuse the existing server-side `SUPABASE_URL`; set `NEXT_PUBLIC_SUPABASE_URL` only if you want to override it. The Next.js config exposes only the Supabase URL and public anon/publishable key to browser code. Never use or expose `SUPABASE_SERVICE_ROLE_KEY` for sign-in. Enable Google under **Supabase Dashboard > Authentication > Providers**, then add your app callback (for local development, `http://localhost:3000/auth/google/callback`) to Supabase's allowed redirect URLs. Configure the Google OAuth client with the callback URL shown in the Supabase Google provider settings (`https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`). New students finish signup by providing their country and WhatsApp number; existing student accounts can sign in using the same verified Google email.

The browser starts OAuth on its current origin so the PKCE verifier cookie remains available to the callback. The callback route exchanges the authorization code server-side and writes the Supabase session to SSR cookies before redirecting to the client callback page. The OAuth callback origin is taken from the browser's current origin, not `APP_URL`. Set `APP_URL` to `http://localhost:3000` for local development and to the production app origin (for example, `https://slearning-one.vercel.app`) in Vercel. In **Supabase Dashboard > Authentication > URL Configuration**, set the Site URL to the production app origin and add these Redirect URLs:
- `https://slearning-one.vercel.app/auth/google/callback`
- `http://localhost:3000/auth/google/callback`

In **Google Cloud Console > APIs & Services > Credentials**, use a Web application OAuth client. Add the production app origin and `http://localhost:3000` as Authorized JavaScript origins. Add the exact Supabase callback URI shown in **Supabase > Authentication > Providers > Google** as an Authorized redirect URI (format: `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`); do not use the S-Learning callback URL as Google's redirect URI. Enter the client ID and secret in Supabase's Google provider settings, not in browser code.

## Supabase Auth sessions
The web app uses `@supabase/ssr` for cookie-backed sessions and refreshes them in Next.js middleware. The API accepts Supabase access tokens as bearer tokens for mobile clients. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and a public anon/publishable key (`NEXT_PUBLIC_SUPABASE_ANON_KEY` or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) in development and production. The service-role key must remain server-only. Configure Supabase Auth email delivery/SMTP for the app's six-digit login challenge; this challenge is app-enforced because Supabase email OTP is not a native second factor.

Existing accounts must be linked before deploying the new auth flow:
1. Back up the database and apply the additive `20261214090000_supabase_auth_sessions` migration with `npm run db:deploy`.
2. Run `npm run auth:import-supabase-users` to produce a dry-run report. Existing Supabase identities and accounts without a bcrypt password hash are reported as conflicts and are not changed; resolve these accounts separately.
3. After reviewing the report, run `npm run auth:import-supabase-users -- --apply`. The script imports bcrypt hashes and stores the corresponding Supabase user IDs. Supabase email confirmation is enabled for imported accounts so existing unverified users can complete password login; the app's separate `User.emailVerified` state remains unchanged. It is safe to rerun and never overwrites an existing Supabase identity.
4. Deploy the application. Keep legacy `User.passwordHash` values until the new login flow is verified in production; do not clear them as part of this migration.

New signups and instructor accounts are created in Supabase Auth. The app keeps its own `AuthSession` row to authorize sessions only after the email challenge is verified. Account password changes revoke active app sessions and require signing in again.

## Payments (Paystack, GHS + NGN)
1. Put your secret key in `PAYSTACK_SECRET_KEY`. Webhook URL in Paystack: `https://YOUR_DOMAIN/api/v1/webhooks/paystack`.
2. For payouts: fund your Paystack balance and turn **off** "Confirm transfers before sending" in Paystack settings (otherwise transfers wait for an OTP).
3. Set `APP_URL` to your public https address.
Activation: checkout (mobile money/card/bank) -> webhook **and** server-side verify -> amount and currency must match -> account can be activated. Payouts use stable references (no double pay), webhooks + a reconciliation worker finalise them, and withdrawals above the review threshold wait for CMS approval. With no key the app runs in **mock mode** (no money moves).
Course access: students pay the account activation fee once to access all course content. The activation fee is configured per country in **CMS > Settings**. Legacy per-course payment records do not grant access; successful activation payments are verified server-side before the account is activated.
Not testable from my environment: live Paystack calls. Test in Paystack test mode first and check the current API docs.
**Worker:** a long-running server (`next start`/Docker) reconciles payouts automatically. On serverless hosts call `GET /api/v1/cron/reconcile` every minute with `Authorization: Bearer $CRON_SECRET`.

## Speed
Server-rendered public pages with small client bundles (~108 kB shared JS), gzip, API responses with `Cache-Control` + 60s server cache cleared on CMS edits, immutable long-cache uploads, responsive lazy images, skeleton loaders, DB indexes, service worker for repeat visits. The **Download app** navigation link opens a page with an eight-screen mobile interface preview and browser-based PWA install guidance. When offline, navigations show a fallback page; account pages, course content, and API data still require a network connection and are not cached. Serve the app over HTTPS in production (localhost is supported for development). Put a CDN (Cloudflare) in front for best results.

## Money safety
Immutable ledger (`pending/available/held/withdrawn`), balances derived from it, a PostgreSQL row lock + transaction around withdrawals and activation, idempotency keys, atomic one-time token use, HMAC-SHA512 webhook verification, rate limits, audit log, suspended accounts blocked.

## Mobile app
Use the same endpoints. `/api/v1/auth/login` verifies the password and returns a `challenge_id`; submit the emailed code to `/api/v1/auth/otp/verify`, then store the returned Supabase `session` securely. Send its `access_token` as `Authorization: Bearer <access_token>` on authenticated API requests and refresh it with Supabase Auth using the returned refresh token. Admin endpoints: `/api/v1/admin/*`.

## Before launch
Legal pages and the referral/reward model need professional review (Ghana + Nigeria). Add 2FA/KYC for withdrawals, backups, monitoring, move rate limits/cache to Redis if you run several servers, and add real content in the CMS.
