# Usage analytics (Dec 3, 2026)

KILN records how it's used on its own Supabase server. No outside analytics or advertising company gets anything. Never recorded: what anyone types, customer details, notes, document content, AI text.

## What's recorded

| What | Where it comes from | Stored in |
|---|---|---|
| Page opened, time on it (only while the app is in front; under 0.5 s skipped, over 30 min counted as 30) | the app (`components/usage-tracker.tsx`) | `app_events`, name `screen` |
| App opened (with app language) | the app | `app_events`, `app_open` |
| A page crashed into the error page (error kind only, e.g. `TypeError`, and the page) | `components/error-screen.tsx` | `app_events`, `screen_error` |
| Job created, estimate sent/signed, change order sent/signed, invoice sent/paid (with hours between steps), payment (amount, method, deposit or not), receipt added (scanned or typed), photo added | database triggers (`app_event_milestones()`) | `app_events`, source `db` |
| KILN AI requests and tokens per person, per helper, per day | `ai` function (`record_ai_tokens()`) | `ai_person_usage` |

Pages are named by their route pattern (`job/[id]/invoice`), never by ids. Phone and version come with each batch.

The app sends in batches (every 30 s, at 20 waiting, and when it goes to the background), only for a signed-in person, never in example mode. Settings → **Share how I use KILN** (owners, managers, crew) turns off the app's events on that phone; milestones and AI counts are still kept because KILN needs them to run (limits, costs). The server checks every event again (`track_app_events()`): known names only, up to 50 per call and 3,000 per person a day.

Kept 13 months (`purge_old_app_events()`, run by the hourly `job-cleanup`); a deleted login or business takes its events with it.

## Reading the reports

Supabase dashboard → SQL editor (or Table editor, schema `analytics`). The app can't reach this schema.

| View | Shows |
|---|---|
| `analytics.active_daily` | people, businesses and crew active each day |
| `analytics.screens_daily`, `analytics.screens_30d` | views, people, average/median seconds and total minutes per page |
| `analytics.ai_daily` | requests and tokens per person, per helper, per day (with email and business) |
| `analytics.ai_by_person_30d` | each person's AI use over 30 days, with requests per helper |
| `analytics.job_flow_weekly` | jobs, estimates, change orders, invoices sent and paid, median hours job→invoice, invoice→paid, estimate→signed, dollars paid, receipts scanned vs typed, photos |
| `analytics.payment_methods` | how customers pay, deposits apart |
| `analytics.getting_started` | accounts → in a business → owner made a job → sent an invoice → got paid |
| `analytics.businesses_30d` | per business: people, days active, last seen, jobs, invoices sent, AI requests and tokens |
| `analytics.languages_30d` | app language and phone type of active people |
| `analytics.errors_daily` | crashes by error kind, page, version and phone |

Example: `select * from analytics.screens_30d;`

Days are counted in US Central time. Job-flow history starts when the migration is deployed (earlier jobs weren't recorded).

## Files

Migration `supabase/migrations/20261203120000_analytics.sql`, tests `supabase/tests/database/analytics.test.sql`. App: `lib/analytics.ts` (rules, tested), `data/analytics.ts` (queue and sending), `components/usage-tracker.tsx` (tracker and Settings switch). Server: `supabase/functions/ai/person.ts` and `usageOf()` in `tasks.ts`; `job-cleanup` runs the 13-month removal.

## Before release

Privacy Policy updated Dec 3 (what's collected, 13 months, the Settings switch). The App Store privacy labels and Google Play data safety form must list: Usage data → Product interaction, and Diagnostics → Other diagnostic data, both linked to the user, used for analytics and app functionality, not for tracking.
