# LendLoop

LendLoop is a small neighbourhood tool-lending app. You list your ladder, drill or tent, a neighbour asks to borrow it for some dates, you approve or decline, and it gets marked returned when it comes back. Notifications and overdue reminders run through n8n.

**Stack:** Next.js (App Router) + TypeScript · Clerk (auth) · Convex (data and backend logic) · n8n (workflow automation, self-hosted with Docker)

---

## What it does

| Who | Can do |
| --- | --- |
| Anyone | See a read-only list of tools (name and category only) and sign in |
| Signed-in user | List, edit and delete their own tools · browse all tools with availability, filtered by category · request a tool for a date range · withdraw a pending request · approve/decline requests on their own tools · mark loans returned |
| Admin | Everything above, plus remove any listing, view all loans, mark a lender as **Trusted Lender**, see failed automation runs |

Pages: `/` (public), `/tools` (browse), `/listings` (my listings), `/requests` (my requests), `/incoming` (incoming requests and loans), `/admin`.

Each loan shows its recent automation activity, e.g. *"Overdue reminder sent · 2 days ago"*.

---

## Architecture

```
 Browser (Next.js + Clerk)
      │  Clerk JWT ("convex" template)
      ▼
 Convex ── queries/mutations: every access rule is enforced here
   │   ▲
   │   │  signed callbacks (N8N_CALLBACK_SECRET)
   │   │   GET  /n8n/overdue-loans
   │   │   POST /n8n/automation-log     ← idempotent write-back
   │   │   POST /n8n/workflow-error     ← failed runs, shown to admins
   │   │
   │ signed webhook (N8N_WEBHOOK_SECRET)
   ▼   │
 n8n ──┴── 1. Request notification   (webhook → verify → notify → write back)
           2. Overdue reminders      (daily 08:00 → fetch → remind → write back)
           3. Error handler          (any failure → report to Convex)
```

### Data model (`convex/schema.ts`)

- **users**: Clerk token identifier, first name, email, role (`user`/`admin`), `trustedLender`
- **tools**: owner, name, category, condition, short description
- **loans**: tool, owner, borrower, `startDate`/`endDate` (ISO dates), status (`requested → approved | declined | cancelled`, `approved → returned`), `statusVersion`
- **automationEvents**: one row per notification or reminder, unique by `idempotencyKey`, with status (`pending`/`sent`/`failed`), attempts and timestamp
- **automationErrors**: failed n8n executions, unique by execution id

### Loan rules

- Dates are YYYY-MM-DD, can't start in the past, and a loan lasts at most 30 days.
- You can't borrow your own tool or send a duplicate pending request for overlapping dates.
- A request can't be made (or approved) if it overlaps an approved loan on the same tool.
- Approving one request automatically declines other pending requests that overlap it.
- A loan is **overdue** when it's approved, not returned, and its end date has passed.
- Owners can't delete a tool that's currently lent out. Admins can, and doing so cancels its loans and notifies both sides.

### n8n workflows (`n8n/workflows/`)

1. **Request notification** (`request-notification.json`). Convex schedules an action whenever a loan is created or changes status. The action POSTs a signed event to the n8n webhook. n8n verifies the HMAC and timestamp, replies `202` (or `401`), sends the notification (a **logged mock** that masks the email address; swap in an Email/Slack/Discord node), then writes `sent` back to Convex.
2. **Overdue reminders** (`overdue-reminders.json`). Runs every day at 08:00. It calls the signed `GET /n8n/overdue-loans` endpoint, sends one reminder per overdue loan (mock), and writes each result back.
3. **Error handler** (`error-handler.json`). This is the error workflow for the other two. When a run fails after its node retries, it posts a signed report to Convex, which shows it on `/admin` under *Automation health*.

---

## Security and data-minimisation decisions

**Access control lives in Convex, not the UI.** Every query and mutation resolves the caller from the Clerk JWT (`convex/lib/auth.ts`) and checks ownership or role before reading or writing. Owner checks cover tool edit/delete, approve/decline and mark-returned. Borrower checks cover cancelling a request. Admin checks cover moderation, all loans and trusted lenders. The Next.js middleware only redirects signed-out users; it isn't relied on for security.

**Admins come from config, not from users.** `ADMIN_EMAILS` is a Convex env var. The admin role is only applied to a verified Clerk email, so nobody can make themselves admin from the client.

**Signed webhooks in both directions, with separate secrets.**
- Convex → n8n uses `N8N_WEBHOOK_SECRET`; n8n → Convex uses `N8N_CALLBACK_SECRET`. A leaked secret only compromises one direction.
- Signature = `HMAC-SHA256(secret, "<timestamp>.<raw body>")` in hex, sent as `X-LendLoop-Signature`, with `X-LendLoop-Timestamp`.
- Receivers reject a missing or invalid signature, and any timestamp more than 5 minutes off (replay protection). They compare in constant time.

**Idempotent write-backs.** Every message has a deterministic key:
- status notifications: `<loanId>:<status>:<statusVersion>`
- overdue reminders: `<loanId>:overdue:<YYYY-MM-DD>` (at most one per loan per day)

Convex upserts by key. A repeated `sent` returns `{ duplicate: true }` and changes nothing, so n8n retries, double-clicked workflows and re-runs can't create duplicate rows or reminders. The overdue endpoint also leaves out loans whose reminder for today is already confirmed. A late "pending" update never overwrites a "sent" one.

**Retries that never fail silently.**
- Convex → n8n: on a timeout or non-2xx response, the action reschedules itself with exponential backoff (30 s, 1 m, 2 m, 4 m; 5 attempts). After that the event is marked `failed` and listed on the admin page.
- Inside n8n: HTTP and notification nodes retry 3 times. If the run still fails, the error workflow reports it to Convex.

**Data minimisation.**
- The public page returns only tool name and category: no ids, owners or descriptions.
- Signed-in users see other people by **first name only**. Emails are never sent to the browser, not even to admins.
- The webhook payload contains only what a message needs: the tool name, the dates, and each recipient's first name and email. Nothing about the other party.
- n8n logs mask email addresses (`a***@example.com`). The error report trims error messages to 500 characters.
- No phone numbers, addresses or full names are stored.

**Secrets.** Secrets are never in code or workflow JSON. Next.js reads `.env.local`, Convex reads its own env vars (`npx convex env set`), and n8n reads `.env.n8n`, which is loaded into the container and accessed as `$env.*`. All env files are git-ignored. The exported workflows contain no credentials.

**Input validation.** Name is 2–80 characters, description at most 500, categories come from a fixed list, condition is an enum, and dates are validated server-side. Inbound HTTP payloads are type-checked before use.

---

## Local setup

### Prerequisites

Node 20+, Docker, a free [Clerk](https://clerk.com) application, and a free [Convex](https://convex.dev) account.

### 1. Install and start Convex

```bash
npm install
npx convex dev          # creates a dev deployment, generates convex/_generated, writes NEXT_PUBLIC_CONVEX_URL to .env.local
```

### 2. Clerk

1. In the Clerk dashboard, go to **JWT Templates → New → Convex**. Keep the name `convex`.
2. Copy the **Issuer** URL.
3. Add the keys to `.env.local` (see `.env.example`):

```bash
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...
```

### 3. Convex env vars

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
npx convex env set ADMIN_EMAILS you@example.com
npx convex env set N8N_WEBHOOK_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_CALLBACK_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_WEBHOOK_URL https://<public-n8n-url>/webhook/lendloop-loan-event
```

> Convex runs in the cloud, so it can't reach `localhost:5678`. For local testing, expose n8n with a tunnel (`cloudflared tunnel --url http://localhost:5678` or `ngrok http 5678`) and use that URL. Alternatively, use n8n Cloud.

### 4. n8n

```bash
cp .env.n8n.example .env.n8n      # fill in: same two secrets as Convex, plus CONVEX_SITE_URL (https://<deployment>.convex.site)
docker compose up -d
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```

Open <http://localhost:5678> and create the owner account. Then **activate** *Request notification* and *Overdue reminders*. The error handler doesn't need activating; it runs when the others fail. Both workflows already point to the error handler in their settings (id `LLerrorHandler01`). If your n8n assigns new ids on import, re-select it under **Workflow settings → Error workflow**.

### 5. Run the app

```bash
npm run dev     # http://localhost:3000 (keep `npx convex dev` running in another terminal)
```

### Try it

1. Sign in as user A and list a tool.
2. Sign in as user B in another browser, then request it.
3. The n8n execution log shows the mock notification to A. `/requests` shows *"Notification sent · just now"*.
4. As A, approve the request.
5. To test reminders, approve a loan, then edit its `endDate` to a past date in the Convex dashboard. Run *Overdue reminders* manually twice: only one reminder is sent.

Test the signature check directly:

```bash
# Expect 401
curl -i https://<deployment>.convex.site/n8n/overdue-loans
# Expect 200
curl -i $(node scripts/sign-request.mjs "$N8N_CALLBACK_SECRET" "") https://<deployment>.convex.site/n8n/overdue-loans
```

---

## Environment variables

| Where | Name | Purpose |
| --- | --- | --- |
| Next.js | `NEXT_PUBLIC_CONVEX_URL` | Convex client URL (written by `convex dev`) |
| Next.js | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk |
| Convex | `CLERK_JWT_ISSUER_DOMAIN` | Validates Clerk JWTs |
| Convex | `ADMIN_EMAILS` | Comma-separated admin emails (verified emails only) |
| Convex | `N8N_WEBHOOK_URL` | Request-notification webhook URL |
| Convex | `N8N_WEBHOOK_SECRET` | Signs Convex → n8n |
| Convex | `N8N_CALLBACK_SECRET` | Verifies n8n → Convex |
| n8n | `CONVEX_SITE_URL` | `https://<deployment>.convex.site` |
| n8n | `LENDLOOP_WEBHOOK_SECRET` | Same value as `N8N_WEBHOOK_SECRET` |
| n8n | `LENDLOOP_CALLBACK_SECRET` | Same value as `N8N_CALLBACK_SECRET` |
| n8n | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials |

---

## Project layout

```
app/                 Next.js pages (public, tools, listings, requests, incoming, admin)
components/          Nav, user sync, loan status/activity
convex/
  schema.ts          tables and indexes
  lib/auth.ts        identity, owner and admin checks
  lib/hmac.ts        signing and verification
  lib/dates.ts       date validation and overlap
  users.ts tools.ts loans.ts admin.ts
  notify.ts          outbound webhook with retries, idempotent write-back
  http.ts            signed endpoints n8n calls
n8n/workflows/       exported workflows (no secrets)
scripts/             sign-request.mjs for testing endpoints
PRODUCTION.md        what I'd change before real users
```
