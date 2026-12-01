# UPBI · Universal Protocol for Business Intelligence

UPBI is an Apache-2.0 company knowledge service. A business reviews its records once and grants independent apps access through a versioned HTTP API. Milestone 1 runs as one Next.js application with PostgreSQL. Open the [local graph workspace](http://127.0.0.1:4386/) to start with a website or enter a company manually. The [Daybreak and Juniper examples](http://127.0.0.1:4386/?fresh=1) include two independent reference clients. Each client gets its own opaque 14-day grant. The local demo uses a session cookie for the owner, stores grant verifiers in PostgreSQL and scopes the browser's two client credentials to their respective demo adapters.

## Run locally

Prerequisites are Node 22.13 or newer, pnpm and PostgreSQL 17 or 18. The local setup script detects standard Windows PostgreSQL installations. On macOS or Linux put `initdb` and `pg_ctl` on PATH or set `PG_BIN` to their directory.

```sh
pnpm install --frozen-lockfile
pnpm demo:setup
pnpm build
pnpm start --port 4386
```

Local setup generates `.env.local` and initializes a dedicated password-protected cluster under `.local/database` on loopback port 55487. Subsequent runs reuse the database and verify migration checksums. For an existing PostgreSQL database use `.env.example` as a template, set `DATABASE_URL`, then run `pnpm db:migrate`. The demo consent entry point requires `UPBI_DEMO=1` and a matching local `UPBI_BASE_URL`. For a private Vercel preview, enable Vercel Authentication, provide the preview database connection and set `UPBI_PRIVATE_PREVIEW=1`. For a stable private pilot, require Vercel Authentication on all deployments, bind the same database to production, and set `UPBI_PRIVATE_PILOT_HOSTS` to the comma-separated approved production hostnames. The fixture consent flow checks the incoming hostname against the deployment’s hosts. Use an existing PostgreSQL database and `pnpm db:migrate` when deploying the API yourself.

## Start a company brain

Choose **New company**, enter the business website and select **Scan website**. The company and website appear immediately. The graph adds records and source links as the reader finishes each page. Click a node or find it in **Index** to inspect its value and evidence. The reader honors robots.txt and reads the submitted HTML page and up to three relevant same-site links. Reloading the workspace resumes an unfinished scan.

**Contributors** shows the visitor’s permissions. The same website brings another contributor to the same brain within the deployment. Their private evidence is visible to them and the reviewing owner. Verify control of the domain with the TXT record in this drawer to confirm facts or issue grants. Manual entry creates a workspace owned by its creator. The pilot ties workspace membership to this browser’s HTTP-only cookie.

In **Questions**, review a suggested customer contact, enter an answer, supply an excerpt from a text document, or leave the question open. A rescan can propose a different value. The approved revision stays in use until the owner reviews the new evidence.

In **Apps**, **Connect a source** brings another website page into review. **Give an app access** issues a time-limited Support grant for explicitly selected, approved records. Read the actual app answer, share a clarified contact with Support and refresh to see it change. Revocation takes effect on the next request.

## Review the same order

1. Choose **Authorize both apps**. Both clients read Daybreak’s Team Coffee Break offering and its location rules. Promotions receives audience and approved copy. Support receives the pickup entry.
2. Open **Apps**. The fixed order is **10 guests at Market Kitchen on December 2, 2026, at 07:45 Chicago time**. Both clients report ineligible at revision 1, minimum 12. Their cards display the count returned by the same linked-entry request.
3. Open **Questions**, then **Kitchen order sheet** in the drawer. Inspect Promotions as submitter, the 12 → 10 change and the two recipient grants. Select **Approve change**. Both cards read revision 2 and report eligible. Support can now apply the Oak Street entrance instruction.
4. Choose **Revoke Promotions**, then **Refresh both**. Promotions returns HTTP 401. Support still reads revision 2 and its pickup entry. Open `/?fresh=1` for another isolated walkthrough.

Graph and Index preserve selection. The index path is Operations → Catering → Order eligibility → Minimum guests. An owner can select the offering or the location to reach the same policy. The source, sharing metadata and history stay in the owner workspace.

## Reference clients

Run `pnpm demo:connect` for two separate credential files in the ignored `.local` directory. It prints one discovery command per client and creates a separate private walkthrough. Use the offering and location IDs returned by `--list`. On subsequent calls replace `--list` with `--offering <id> --location <id> --guests 10 --pickup-at 2026-12-02T13:45:00Z`. Add `--show-minimums` to inspect independently authorized numeric assertions.

With `UPBI_URL` and `UPBI_TOKEN` already set, `pnpm promotions` and `pnpm support` run the same standalone CLIs. Each implementation uses its own HTTP reader and rule interpreter. Neither imports application internals, fixture IDs or the other client.

The application publishes the [OpenAPI description](docs/contract/openapi.json), [field registry](docs/contract/registry.json), [profile](docs/contract/order-context.profile.json) and [examples](docs/contract/examples). In a running demo these files are available under `/contract/`. The app API starts at `GET /api/v1/discover`.

## Verification

```sh
pnpm typecheck
pnpm test:clients
pnpm test:walkthrough
pnpm test:milestone
pnpm test:website
pnpm test:fresh
```

The walkthrough tests need the running HTTP server and its database. They create private test workspaces, start each CLI in its own process, check source and entry permissions, approve an actual proposal, exercise a stale proposal and revoke one grant. They compare private and absent participation while clients can read the same minimum. The kiosk’s explicit exclusion remains decisive. The run writes a credential-free proof to `.local/walkthrough-proof.json`.

The order sheets, chamber worksheet, pickup guides and company knowledge are labeled demo fixtures. Juniper’s pickup fixture uses a fixed 07:00 cutoff in America/Chicago. Its boundary is covered by the client and live HTTP tests. Both businesses have an owner walkthrough. The approval screens use the same published records as the clients.

After `pnpm build`, `pnpm test:fresh` creates an empty database on the local PostgreSQL cluster, applies migrations twice, starts a second production listener and runs the order, milestone and website-onboarding suites. The website suite uses deterministic HTML and DNS fixtures alongside real HTTP, grants, review decisions and PostgreSQL. It removes only its own temporary database. The local database role needs permission to create a database for this check. A normal deployment needs an existing database and migration privileges. [Local acceptance evidence](docs/design/milestone-01/acceptance.json) · [Approved Daybreak walkthrough](docs/design/checkpoint-03/daybreak-proof.json)

In the Index, use **Add entry** to record a standalone exception with its source. Select **Share entry** to grant the approved entry to specific apps. On Daybreak’s Intended audience card, review the chamber suggestion and its recipient. On the eligibility card, **Edit card** changes the owner-facing name or collection while preserving the protocol identity.

To stop the app press Ctrl+C in its terminal. A locally initialized database can be stopped with `pg_ctl stop -D .local/database` using the same PostgreSQL installation.
