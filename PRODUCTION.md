# What I'd change before real users

This build is right-sized for a take-home. Before letting real neighbours use it, I'd change the following.

## Security and privacy

- **Verify the raw webhook body in n8n.** The n8n verifier re-serialises the parsed JSON (`JSON.stringify(body)`). That matches Convex's compact output, but in production I'd enable the Webhook node's *Raw Body* option and verify the exact bytes. An HMAC check should never depend on serialisation.
- **Rotate secrets without downtime.** Accept two secrets (current and next) during rotation, and store them in a secret manager rather than `.env` files.
- **Rate-limit mutations** (requests, listings) per user, and limit the public endpoints, to stop spam and enumeration.
- **Manage admins in Clerk.** Use Clerk organisation roles or `publicMetadata`, set only from the Clerk dashboard or backend, instead of an env-var email list. Log every admin action (who removed what, and when) to an audit table.
- **Privacy policy and data retention.** Delete or anonymise users and old loan history on request, and expire `automationEvents` after N days.
- **Lock down n8n.** Put it behind SSO or a VPN, disable public signup, pin the image version, and keep the editor off the public internet (expose only `/webhook/*`). Add a Content-Security-Policy to the Next.js app.

## Reliability

- **Real notification channel.** Replace the mock nodes with an email provider (Postmark or SES) using n8n credentials. Add `List-Unsubscribe` and per-user notification preferences.
- **Outbox pattern for every external call.** Status changes already write an event row and schedule delivery in the same transaction. I'd also add a periodic sweeper that re-queues anything stuck in `pending` for too long, for example if n8n accepted the event but crashed before writing back.
- **Alerting.** Today a failed run is visible on `/admin`. In production it should also page someone, for example through Slack, or PagerDuty if it repeats.
- **Time zones.** Dates are compared as UTC calendar days. For a real neighbourhood I'd store each user's time zone and run the overdue check against it.
- **Scale.** Some queries read every loan for a tool, or every user, to build a view. That's fine for a street, but at scale I'd add composite indexes (e.g. `by_tool_status`), paginate admin lists, and denormalise availability.

## Product

- Notify when a request is about to start, and send a "please return it tomorrow" reminder before it's due.
- Show a calendar of booked dates on each tool so people don't request dates that are already taken.
- Photos (Convex file storage with size and type checks) and a simple report or flag flow for listings.
- Let a lender be Trusted only after N successful returns, not just by admin decision.

## Engineering

- Tests: unit tests for date and overlap rules and HMAC verification, and `convex-test` for the permission checks (e.g. "user B cannot approve user A's request"). Add an end-to-end happy path in Playwright.
- CI: type-check, lint, tests, and a check that no exported n8n workflow contains a credential.
- Error monitoring (Sentry) on the Next.js app and in Convex actions.
