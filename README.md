# UPBI

**Universal Protocol for Business Intelligence** is an open-source company brain. A business reviews its knowledge once and chooses which records each app or assistant may use. UPBI runs as a TypeScript and Next.js application backed by PostgreSQL. You can run it on your own infrastructure, use UPBI Cloud, or pair a workspace on each. [Self-hosting guide](https://upbi.dev/self-host) · [Try the public demo](https://upbi.dev/demo) · [Apache 2.0 license](LICENSE)

## Get started locally

Install Node.js 22.13 or later, pnpm 10, and PostgreSQL 17 or 18. The local setup uses `initdb` and `pg_ctl`. On macOS or Linux, put them on your `PATH` or set `PG_BIN` to their directory. Standard Windows PostgreSQL installations are detected automatically.

```sh
git clone https://github.com/upbiz/upbi.git
cd upbi
pnpm install --frozen-lockfile
pnpm demo:setup
pnpm build
pnpm start --port 4386
```

Open the [local welcome page](http://127.0.0.1:4386/welcome) or [public demo on localhost](http://127.0.0.1:4386/demo). The setup creates an isolated, password-protected PostgreSQL cluster under `.local/database`, listens on loopback port 55487, and writes `.env.local`. Running it again reuses the cluster and checks its migrations. To stop the app, press Ctrl+C. To stop the local database, run `pg_ctl stop -D .local/database` with the same PostgreSQL installation.

The workspace demo simulates website scans, source imports, and assistant sessions for Harbor & Pine Floral and Relayboard. Site administrators can edit or create demos under **Site administration → Demo workspaces**. Save a draft to preview it in the same workspace, then publish it to the demo picker. [Demo JSON v1](docs/demo-workspaces.md) · [Daybreak order walkthrough](https://upbi.dev/demo/orders)

## Run your own workspace

1. Choose your installation's public HTTPS origin and provision a PostgreSQL database. For a new checkout using an existing database, copy `.env.example` to `.env.local` or set the equivalent server environment. Set `DATABASE_URL`, `UPBI_BASE_URL`, `UPBI_DEMO=0`, and `UPBI_REQUIRE_SIGNIN=1`. If you started with the local demo, edit its existing `.env.local` to retain its database credentials.
2. Set a persistent `BETTER_AUTH_SECRET` of at least 32 characters. Generate a random value with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Configure email links using `RESEND_API_KEY` and a verified `UPBI_MAIL_FROM`, or `SMTP_URL` and `SMTP_FROM`. Google, Microsoft, Slack, GitHub, and ChatGPT appear when their provider credentials are configured. [Configuration template](.env.example)
3. Run the following commands from the checkout. Route your public HTTPS origin to the Next.js listener. Supervise `pnpm worker` in a second process from the same release, with the same environment and database, for unattended scanning and Cloud sync.

```sh
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
pnpm exec next start --hostname 0.0.0.0 --port 3000
```

4. Visit `/workspace`, sign in, and select **New company**. Enter a website or use manual entry. Verify a website claim with the DNS TXT challenge in **Contributors**. An existing browser workspace can be attached to your account with **Link to my account**. Open a company's **Settings** to populate fields, review suggestions, manage Skills and memories, or pair it with Cloud. [Owner, assistant, and deployment guide](docs/assistant-and-sync.md)

To keep a self-hosted brain and its Cloud counterpart in sync, create a pairing code on Cloud, enter it in the matching self-hosted workspace, and run the worker. The owner on each side chooses additional evidence and team memories to share. [Pair the two workspaces](docs/assistant-and-sync.md#pair-a-self-hosted-workspace-with-cloud)

See the [Cloud plans, teams, and extraction guide](docs/cloud-billing.md) for usage limits, model setup, and Stripe sandbox testing.

### Enable Continue with ChatGPT

Request an OpenAI website OAuth client for the installation's exact callback, such as `https://brain.example.com/api/auth/siwc/callback`. Set `OPENAI_SIGNIN_CLIENT_ID` and, for a client registered with `client_secret_basic`, `OPENAI_SIGNIN_CLIENT_SECRET`. Restart the app and visit `/sign-in`. OpenAI currently offers website client registration through a limited partner program. UPBI implements the documented web flow and issues its own session. [OpenAI website guide](https://developers.openai.com/siwc/website) · [Request a client ID](https://developers.openai.com/siwc/request-client-id)

To use **ChatGPT or Claude as a connected assistant**, an owner can sign in to UPBI with any configured method. Register the assistant under `/consent/grants`, connect it to your HTTPS `/mcp` endpoint, and approve the selected workspace, permissions, records, and expiry. Enable `UPBI_MCP_WRITES=1` when you want assistants to submit updates for review. [Connect an assistant](docs/assistant-and-sync.md#connect-chatgpt-or-claude)

To import from **Google Drive** or **HubSpot**, configure the provider and open **Source connections** in a claimed workspace. Imports create findings for the owner to review. [Source connection setup](docs/source-connections.md)

## Explore the contract

| Resource | What it covers |
| --- | --- |
| [Company catalog](docs/contract/company-catalog.json) | 401 field placements across 14 business areas. Each has a stable ID, meaning, type, applicability, source guidance and privacy default. Available at `GET /api/v1/catalog`. |
| [Order profile](docs/contract/order-context.profile.json) and [field registry](docs/contract/registry.json) | The pinned 12-field profile for the two independent promotion and support clients. |
| [HTTP API](docs/contract/openapi.json) and [examples](docs/contract/examples) | Scoped reads, eligibility, pickup instructions, review and sharing. Discovery starts at `GET /api/v1/discover`. |
| [Evolution policy](docs/EVOLUTION.md) and [draft crosswalk](docs/contract/compatibility.md) | Compatibility of display labels, revisions, published meanings, and the older-client migration window. |

### Run the two reference clients

Open the [local stateful owner walkthrough](http://127.0.0.1:4386/?fresh=1). Choose Daybreak and **Authorize both apps**. For the 10-person Team Coffee Break order at Market Kitchen, both clients initially see an inclusive minimum of 12. In **Questions**, inspect the kitchen order sheet, proposed value 10, and recipients. Approve the correction and refresh both clients. The order becomes eligible in both. Only Support receives the conditional pickup instruction. Revoke Promotions and refresh again. Support continues, and the revoked client receives HTTP 401. Juniper supplies the single-location check.

For independent command-line clients, run `pnpm demo:connect` with the local server running. It creates separate private credentials in ignored `.local` files and prints a discovery command for each client. Run it with `--list` first, then provide the discovered `--offering` and `--location` IDs, `--guests 10`, and `--pickup-at 2026-12-02T13:45:00Z`. The clients also accept `UPBI_URL` and `UPBI_TOKEN` through their environments.

## Verification

```sh
pnpm typecheck
pnpm test:catalog
pnpm test:clients
pnpm test:walkthrough
pnpm test:milestone
pnpm test:website
pnpm test:fresh
```

Run the HTTP walkthrough, milestone and website suites with the local demo server running. After `pnpm build`, `test:fresh` creates a separate database and production listener, runs migrations twice, executes the three HTTP suites, and removes its temporary database. These tests use labeled business documents, dated financial metrics, migration examples and deterministic website/DNS fixtures. The contracts, PostgreSQL, app grants, review decisions and independent clients run locally. [Milestone acceptance evidence](docs/design/milestone-01/acceptance.json) · [Daybreak evidence](docs/design/checkpoint-03/daybreak-proof.json)

The identity and assistant suites run with `pnpm test:identity` and `pnpm test:assistant` against a local PostgreSQL test setup. Connecting actual ChatGPT and Claude accounts or exercising OpenAI website sign-in also requires the corresponding host access and registrations. [Assistant and sync checks](docs/assistant-and-sync.md#verification)
