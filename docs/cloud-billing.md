# Cloud plans, teams, and extraction

| Plan | Monthly price per workspace | Included usage |
| --- | ---: | --- |
| Free | $0 | One website scan and extraction covering up to 20 queued URLs. The graph remains readable after the scan. |
| Starter | $20 | 300 credits per month |
| Growth | $100 | 1,500 credits per month |
| Scale | Custom | Contact support@upbi.dev |

The workspace owner manages the plan and invites editors or viewers under **Team**. Editors can suggest sourced changes, and owners approve them. Team access and app permissions are managed separately.

## Credits and models

An additional website scan costs one credit. Model extraction adds the configured credits per page. The default rates are one credit for Gemini or GPT and two for Claude. The usage view records the model and provider-reported tokens when available. It shows failed model requests separately. Built-in extraction can still produce sourced records when a model is unavailable or the workspace has used its credits.

Enable Cloud metering with `UPBI_CLOUD_BILLING=1`. The self-hosted default is unmetered. Set any configured provider key in the server environment: `GEMINI_API_KEY`, `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. In **Site administration → Billing & models**, set the model ID and credit rate, then select the active provider. The provider receives an excerpt from a public website. Check the provider’s data use and quota terms for the tier you activate.

## Stripe sandbox

Set `STRIPE_TEST_SECRET_KEY` and `STRIPE_TEST_WEBHOOK_SECRET` in the testing environment. Create test-mode recurring USD prices with a one-month interval, and enter their price IDs in **Billing & models**. The amounts must match the configured plans. Set the webhook endpoint to `/api/billing/webhook` on the configured app origin. Use snapshot events with API version `2026-11-18.endive`. Subscribe to `checkout.session.completed`, `checkout.session.expired`, `invoice.paid` and `customer.subscription.deleted`. Checkout activation requires a verified paid invoice. The current integration accepts test-mode Stripe credentials and events.

Run `pnpm test:teams`, `pnpm test:models`, `pnpm test:credits`, `pnpm test:billing-settings`, and `pnpm test:stripe` for local checks. These tests use local PostgreSQL and simulated provider and payment responses.
