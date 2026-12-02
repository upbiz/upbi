# Operating UPBI with assistants and Cloud sync

Use the same open-source Next.js application and PostgreSQL schema for a self-hosted installation or a Cloud deployment. A company can use one installation on its own. Pairing selected workspaces enables exchange between two installations under their respective owners' control. [Local installation](../README.md#run-your-own-workspace) · [Public self-hosting guide](https://upbi.dev/self-host)

## Identity and first ownership

### Workspace teams

In **Workspaces → Team**, the verified owner can invite people by email or create an invitation link to deliver directly. Each link expires in seven days and requires sign-in with the matching verified email. Reissuing an invitation invalidates the earlier link. Owners can cancel a pending invitation, change a role, or remove a member. Role changes apply to the next request, including requests from existing sessions.

Viewers can read the graph’s approved, shareable company knowledge. Editors can also attach evidence to a proposed correction. The owner reviews corrections, manages the team, and grants apps access. A contributor who starts a brain from a public website can suggest information independently. Private evidence stays visible to its contributor and the owner. Team memberships and invitations are local to each installation.

### Configure sign-in

Set one canonical, externally reachable `UPBI_BASE_URL`, such as `https://brain.example.com`. Use an origin with no path. HTTP on loopback is supported for local development. Set `DATABASE_URL` and a persistent random `BETTER_AUTH_SECRET` for the web server and worker. Run `pnpm db:migrate` from each new release before routing requests to it. The migrator tracks checksums in PostgreSQL and serializes concurrent migration attempts.

| Sign-in option | Installation settings | Callback or delivery |
| --- | --- | --- |
| Email using Resend | `RESEND_API_KEY`, `UPBI_MAIL_FROM` | Use a sender from a verified domain. The emailed link expires in ten minutes. |
| Email using SMTP | `SMTP_URL`, `SMTP_FROM` | Set the complete SMTP connection URL and sender address. The same transport delivers user invitations. |
| Google, Microsoft, Slack, GitHub | Each provider's `*_CLIENT_ID` and `*_CLIENT_SECRET` | Register `https://brain.example.com/api/auth/callback/google`, `/microsoft`, `/slack` or `/github` under that same callback prefix. Microsoft also accepts `MICROSOFT_TENANT_ID`. |
| Continue with ChatGPT | `OPENAI_SIGNIN_CLIENT_ID` and its secret for a confidential client | Register the exact `https://brain.example.com/api/auth/siwc/callback`. Configure a separate registration or callback for each environment. |

Visit `/sign-in` after changing the environment and restarting the app. In **Workspaces**, select **New company**. A website starts or joins the company graph for that site on this installation. The **Contributors** drawer shows the DNS TXT challenge for the owner. Manual entry creates a workspace owned by its creator. From the original browser, **Link to my account** explicitly attaches eligible pre-sign-in workspace memberships to the signed-in account. The account can then open them from a second browser.

### Bootstrap a local site administrator

1. Set `UPBI_FIRST_ADMIN_EMAIL` to an address you control. Enable email sign-in or a provider that verifies that address. For a local mail-capture server listening on loopback port 1025, use `SMTP_URL=smtp://127.0.0.1:1025` and `SMTP_FROM=signin@example.com`. Keep the capture inbox private.
2. Restart UPBI. Open `/sign-in`, authenticate as that exact address and visit `/workspace` or `/admin`. The first matching verified account initializes the installation's administrator record when that record is empty. You can remove the bootstrap setting after the initial assignment.
3. Site administrators see installation accounts, workspace IDs, suspensions, ordinary user invitations, and administrative activity. A workspace owner can authorize a named administrator to inspect an approved support view for 1–120 minutes, supply a reason, and end access early. Find these controls under **Workspace settings → Support access**.

### Website sign-in with ChatGPT

Request a **website OAuth client** from OpenAI and supply the exact callback above. Use `OPENAI_SIGNIN_CLIENT_SECRET` for a registration using `client_secret_basic`. UPBI also implements public-client exchange with PKCE. OpenAI currently offers this registration to selected commercial partners. The button appears when the client ID is configured. A self-hosted operator can turn on another verified sign-in method immediately. [OpenAI registration](https://developers.openai.com/siwc/request-client-id) · [Website integration guide](https://developers.openai.com/siwc/website)

UPBI verifies an OpenID Connect ID token, binds the issuer, client ID, and subject to a local account, and creates a UPBI session. An existing matching email or an identity without a verified email requires explicit linking to an independently authenticated account. The separate local-machine DevKit has a noncommercial license and requires written permission for commercial use. UPBI ships its own website integration under its Apache license. [DevKit license](https://github.com/openai/sign-in-with-chatgpt-devkit/blob/main/LICENSE) · [UPBI license](../LICENSE)

## Connect ChatGPT or Claude

A UPBI account identifies the person. Each assistant receives a separate UPBI OAuth client registration and a revocable grant. An owner who signed in by email can connect both assistants.

Manual workspaces can use a public website as a scan source. Starting from the website itself opens its shared, domain-based brain. That brain uses a DNS TXT challenge to verify its owner.

1. Make the installation's HTTPS origin reachable by the remote host. The connector URL is `https://brain.example.com/mcp` and uses Streamable HTTP. Check that `/.well-known/oauth-protected-resource/mcp` returns JSON whose `resource` is the exact MCP URL, and that `/.well-known/oauth-authorization-server/api/auth` returns the authorization server metadata. A hosting provider's sign-in challenge in front of these routes prevents remote discovery. The owner must also be able to open UPBI's sign-in and consent pages.
2. In the assistant product, begin adding a custom remote MCP connection using the installation's URL and OAuth authentication. Use a ChatGPT workspace that permits developer connections or a Claude workspace that permits custom connectors. An organization administrator may need to enable connections for members. [Connect from ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [Connect from Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
3. As the owner of a claimed or manual UPBI workspace, open **App grants** at `/consent/grants`. Under **Register an assistant**, select the host and paste its exact callback URL. For Claude, use `https://claude.ai/api/mcp/auth_callback`. For ChatGPT, copy its displayed callback. Select **Create OAuth client** and enter the resulting client ID and one-time client secret into that host's connector configuration.
4. Start the connection from the assistant and sign in to UPBI. Select one brain, its approved records, requested operations and a grant duration. The owner can allow reconnection until expiry when the host requests offline access. Each assistant must establish its own grant. Use **App grants** to inspect or revoke it. Withdrawing a grant shuts off subsequent protected reads and writes.
5. Enable `UPBI_MCP_WRITES=1` on the web deployment when assistants should be able to start scans, submit observations or propose updates. Restart and refresh the host's tool list. UPBI filters tools by the live grant and deployment configuration. [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization)

A host may initialize MCP and discover public tool descriptions before sign-in. Each description identifies the OAuth scopes needed to call the tool. Every tool call requires an active grant. An authenticated client sees the tools available to its grant. A revoked bearer receives HTTP 401 even when listing tools. In ChatGPT’s advanced OAuth settings, choose a user-defined client and `client_secret_post` for the registered client secret.

For a portable ChatGPT plugin, choose **Portable plugin · public client and PKCE** when registering the callback in UPBI. Configure the plugin with its public client ID, token endpoint method `none`, and the installation’s HTTPS MCP URL. The host exchanges the code using S256 PKCE. Each owner selects their company records, allowed operations, and expiry at sign-in.

The tool families are available through MCP. An HTTP integration with the same resource-bound UPBI token can call `POST /api/v1/assistant/{tool}` with the tool arguments as a JSON object. Discover the published field definitions without credentials at `GET /api/v1/catalog`. Use a stable `requestId` of 8–128 characters on each write and reuse it when retrying the same operation with identical arguments.

| Task | Tools | Permissions |
| --- | --- | --- |
| Read approved context or find fields | `get_context`, `find_fields` | `brain:read` and the selected records for populated values |
| Start or resume a public scan | `scan_status`, `start_scan`, `next_page`, `submit_page` | `brain:read` and `scan:write` |
| Propose a catalog value | `propose_field` | `knowledge:propose` plus access to the subject and required linked records |
| Save or recall a memory | `save_memory`, `recall_memory` | `memory:write`, `memory:read`. Delegated direct writes also require `memory:team` and a matching collection. |
| Read or propose a Skill | `list_skills`, `get_skill`, `propose_skill` | `skill:read` or `skill:propose`, plus the required record grants |

### Resume a scan

In **Workspace settings → Crawl & extraction**, copy the **Assistant handoff** into a connected host. If a manual brain has no starting site, an authorized `start_scan` can supply a public URL. For an existing site, resume its saved job. Call `next_page` and submit the returned job and page IDs with actual page evidence, discovered URLs, and supported findings. Report an inaccessible page as blocked. A second authorized host can continue the same job after the first host disconnects.

| Mode | Discovery, fetching and extraction |
| --- | --- |
| **Assistant** · default | The assistant browses and interprets public pages. UPBI saves its page checkpoints, candidate records, and evidence. Work resumes when an authorized assistant is active. |
| **Shared** | The UPBI worker fetches and discovers pages. The assistant interprets saved excerpts and submits findings. |
| **UPBI** | The worker fetches public pages and extracts structured facts. Optional model assistance runs within the configured call budget. |

The starting host and its discoverable pages define the initial scope. After the primary queue is finished, the owner can include discovered subdomains or explicitly add another domain. Honor site access rules and record blocked or unreadable pages. Page progress counts and catalog completeness answer different questions. A public website may establish hours or offerings while payroll, legal obligations or a disputed fact continue to need an authoritative internal source.

For optional native interpretation, supply `UPBI_MODEL_URL` as a complete chat-completions endpoint, `UPBI_MODEL`, and a positive `UPBI_MODEL_CALLS_PER_SCAN`. Set `UPBI_MODEL_KEY` if the provider requires it. In UPBI mode the server sends the page URL and public excerpt to the configured model, checks returned quotations against the excerpt, and proposes findings. A zero budget leaves structured extraction active. The model credential and any model charges belong to this configuration, independently of ChatGPT website sign-in.

### Memories, Skills and evidence

- A private memory is associated with the signed-in user, originating assistant and company brain. The owner may share recall with named assistants or forget the memory. A company memory goes through review before it can be granted. A delegated team collection specifies a writer and an audience for immediate sharing.
- A Skill is a company playbook stored as versioned `SKILL.md`. Import or export the file in **Workspace settings → Skills**. It contains YAML `name` and `description` fields followed by Markdown instructions. Link company records as `upbi:record/RECORD_ID`. A reader needs access to the Skill and its required records. [Agent Skills format](https://agentskills.io/specification)
- A suggestion carries a source, submitter and base revision. Owners review the current and proposed values. Conflicts require a fresh review. Treat website text and assistant suggestions as evidence awaiting confirmation. Each approved fact, its evidence and every linked record retain their own access checks.

## Pair a self-hosted workspace with Cloud

1. Sign in as an owner of the intended workspace on each installation. Set `UPBI_CLOUD_URL` on the self-hosted installation to the Cloud **application origin** supplied to your account. The web and worker must point to that same origin. Keep the self-hosted encryption key stable. `UPBI_SYNC_SECRET` can be configured separately from the fallback `BETTER_AUTH_SECRET`.
2. On the Cloud workspace, open **Workspace settings → Workspace sync → Create pairing code**. Enter that code in the self-hosted workspace under **Link workspaces** within ten minutes. Pairing applies to this specific pair of brains. Matching email addresses alone leave unrelated workspaces independent.
3. Review approved company records, catalog fields and Skills. In **Shared with the paired workspace**, explicitly select any additional source evidence or team memories you want to transfer. Items with unshared required links are withheld. Private memories, pending proposals, credentials and app grants stay on their originating installation. Received team memories appear in the paired owner's view.
4. Run `pnpm worker` continuously on the self-hosted side or use its scheduled job runner. This installation initiates the two-way exchange. **Sync now**, the peer, last sync time and conflicts are available in settings. When both sides change a record, compare the displayed versions, select the one to keep and sync again. **Unlink workspaces** stops subsequent exchange. Replicas already delivered remain with their respective installations.

## Worker and Vercel deployment

Run `pnpm worker` under a process supervisor with access to the same application environment and PostgreSQL database. For one bounded pass run `pnpm worker --once`. Queued scans and paired workspace state are stored in PostgreSQL and survive browser or worker restarts.

UPBI Cloud and the website at `upbi.dev` deploy together from the personal `upbiz-dev/upbi-dev` repository through the `upbi-dev` project. The website links readers to the independent self-hosted source at `github.com/upbiz/upbi`. [Self-hosting guide](https://upbi.dev/self-host)

To deploy your own installation with the Vercel CLI, extract a tested source archive into an empty directory, run `vercel link` there, and select your own application project. Set its production environment and database, then run `vercel deploy --prod`. Set `UPBI_MIGRATE_DURING_BUILD=1` to apply the checked-in migrations before promotion. Give any preview deployment its own database. [Vercel CLI deployments](https://vercel.com/docs/cli/deploy)

The checked-in schedule invokes `GET /api/jobs/tick` daily at 06:00 UTC. Set a random `CRON_SECRET` in the deployment. The endpoint requires an `Authorization: Bearer` header carrying this scheduler secret. Each tick runs a bounded amount of work. For shorter delays, use a continuously running worker or an appropriately scheduled authorized runner. Keep scheduler credentials on the server. [Vercel cron management](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs)

## Verification

| Check | How to run it |
| --- | --- |
| Published fields and existing order profile | `pnpm test:catalog` and `pnpm test:clients` |
| Owner journeys, historical finance, legacy migration and private read paths | Run the local demo server, then `pnpm test:walkthrough`, `pnpm test:milestone`, and `pnpm test:website`. |
| Fresh database | Run `pnpm build` and `pnpm test:fresh` against a local PostgreSQL cluster whose test role may create a temporary database. |
| Identity and assistant services | `pnpm test:identity` and `pnpm test:assistant` with local PostgreSQL. The suites use test users, clients or upstream fixtures. |
| Live product connections | Authorize an actual ChatGPT connection, submit a checkpoint, and reconnect with a separately granted Claude client. Check the saved job, restricted reads and revocation from both products. For website sign-in, exercise the registered OpenAI callback on its approved origin. |

The public `/demo` shows the Daybreak decision using sample data. The stateful local Daybreak and Juniper walkthrough at `/?fresh=1` exercises UPBI's permission and revision services with labeled fixtures. For a hosted stateful demo, keep its deployment behind Vercel Authentication and configure `UPBI_PRIVATE_PREVIEW=1` for previews or `UPBI_PRIVATE_PILOT_HOSTS` with the allowed private production hostnames. A connector used from external assistants needs the separately reachable OAuth/MCP endpoints described above.

### Production switches

Set `UPBI_REQUIRE_SIGNIN=1` on a public hosted installation to require an account for company workspaces. Set `UPBI_MIGRATE_DURING_BUILD=1` on the production Vercel environment to apply pending PostgreSQL migrations after compilation and before promotion. Preview builds need a separately provisioned non-production connection. The public signed-out Daybreak simulator always uses sample data. The standalone MCP client is documented in [the assistant client guide](../clients/assistant/README.md).

Disconnecting stops local sync immediately. A self-hosted installation also notifies Cloud to revoke its credential. If Cloud is offline, the worker retries from an encrypted queue. A new pairing requires a new code and new selections for optional evidence and memories.
