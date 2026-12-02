# Source connections and imports

A **source connection** authorizes a provider account for a brain. An **import** chooses which provider data to read and which knowledge to propose. Owners run imports from the source settings and review their findings in UPBI.

## Website scans

Open **Sources** from a company graph. Use **Scan site** to start at the saved website and follow in-scope links, or **Scan a page** to read one URL on that site. The drawer also shows the next scheduled scan, recent findings, and connected data sources.

Open **Manage sources → Website** to set a daily, weekly, or monthly schedule for the site or a specific page. These runs use UPBI crawl and extraction with the same worker, UTC cadence, and scan credits as manual scans. Each target has its own schedule with the next run and last result. Switching to assistant or shared scan mode pauses these schedules.

**Website findings** lists records awaiting review and marks conflicts with confirmed values. Open a finding to see the confirmed value, the new suggestion, and its source excerpt. Approve the change to update the confirmed value, or keep the current value.

## Scheduled imports

Open **Connections**, expand the connected app’s **Imports**, and choose an import. The dialog contains the selection, **Run now**, and the schedule controls. Schedules belong to the import and its selection. For example, schedule HubSpot deal outcomes daily and two HubSpot segments on separate cadences. QuickBooks reads the previous completed UTC calendar month. Scheduling the same selection again updates its frequency. Each Drive file can appear in one schedule per import type. Scheduled imports use the same source permissions and owner review queue as manual imports.

Daily imports become due at 06:00 UTC, weekly imports on Monday, and monthly imports on the first of the month. UPBI Cloud checks for due work with its existing daily cron. The hosting plan can delay invocation within the scheduled hour. Self-hosted installations use `pnpm worker` or their own scheduler calling `/api/jobs/tick` with their `CRON_SECRET` bearer token. A failed import retries on the next daily check. Overdue imports read the latest available data when the worker catches up.

Each schedule shows its next run and last result. You can pause, resume, or remove it without deleting previously imported findings. Reconnecting pauses existing schedules until the owner resumes them. Disconnecting removes schedules for that source.

In a claimed company brain, open **Source connections** as the owner. Connect the account, import, and open a finding from **Awaiting review**. New imported records are pending. The review drawer shows the source and lets the owner decide which app grants, if any, receive the approved fact. A reimport proposes changed content under the same record ID. If the owner corrected that record while a proposal was pending, the stale proposal can be dismissed and reviewed again against the current record.

Connecting a data source authorizes ingestion into UPBI. **Apps & assistants** controls release to apps and assistants, including MCP. Imported evidence uses restricted visibility. Disconnecting clears the stored credentials and stops future imports through UPBI. Previously imported records remain reviewable. Revoke the UPBI app from the provider account to withdraw its authorization there too.

## Installation

Use the same setup on Cloud or self-hosted. Set a stable `UPBI_BASE_URL` and `BETTER_AUTH_SECRET`, then run `pnpm db:migrate`. Register each callback using the application's exact origin. Configure secrets in the server environment and restart or redeploy. Changing `BETTER_AUTH_SECRET` requires existing source accounts to reconnect.

### Google Drive

1. Enable **Google Drive API** and **Google Picker API** in the same Google Cloud project. Set up the OAuth consent screen and add test users if the app is in testing.
2. Register a web OAuth client with the UPBI origin and redirect URI `https://your-upbi.example/api/source-connections/drive/callback`. Set `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET`. The connector requests `https://www.googleapis.com/auth/drive.file` so an owner chooses which files to share with the app.
3. Set `GOOGLE_DRIVE_APP_ID` to the Cloud project number. Set `GOOGLE_DRIVE_PICKER_KEY` to a browser API key restricted to **Google Picker API** and your site's HTTP referrers.

An owner can select up to 10 supported files per import. UPBI reads Google Docs as plain text, the first sheet of a Google Sheet as CSV, and text, Markdown, and CSV uploads as text. The finding stores a bounded preview with evidence and a file link. The connector uses this access to read selected files.

[Google Picker web setup](https://developers.google.com/workspace/drive/picker/guides/web-picker) · [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

### HubSpot

1. Register an OAuth app and a test account or permitted installation. Add `https://your-upbi.example/api/source-connections/hubspot/callback` as the redirect URI.
2. In the app's required scopes, configure `oauth`, `crm.objects.companies.read`, and `crm.objects.deals.read`. Set `HUBSPOT_CLIENT_ID` and `HUBSPOT_CLIENT_SECRET` from the OAuth registration.
3. Add `crm.lists.read` as an optional scope for the company segment picker. In UPBI, select **Choose company segment**, then **Authorize segment access** if prompted.

An owner can import the first 50 companies and first 50 deals on demand. Only the requested properties and deal-to-company associations are imported. An association creates a graph link when both endpoints have been imported. Repeat the import to pick up changes from the same CRM account.

**Import segment and draft ICP** reads only companies in the selected HubSpot segment, up to 500 members. The import creates or updates a separate ideal customer profile (ICP) candidate for that segment, cites its source, and links the observed member companies. Owners can find it under **Marketing and sales → Ideal customer profiles** in the Knowledge index. Reimporting a segment keeps its record ID and proposes changes for review. An approved ICP value stays in use until the owner approves a revision. A company that leaves the segment loses that membership link. Its existing knowledge record stays in the brain.

### MCP

After the HubSpot connection has segment access, an owner can grant an assistant **Read HubSpot company segments and submit their companies and ICP drafts for review** (`source:hubspot-segments`) for that brain. Call `list_hubspot_company_segments` with a `query` to find the segment ID. Call `import_hubspot_company_segment` with that `segmentId` and a stable `requestId` to submit findings. The tool uses the same import and review process as the picker. It requires `UPBI_MCP_WRITES=1`. A separate `brain:read` grant still controls access to the resulting approved ICP.

[HubSpot OAuth setup](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth)

### Deal outcomes

Use **HubSpot → Imports → Deal outcomes** for up to 20 recently closed deals. Each finding includes the outcome, reported close date, and recorded reason when provided. UPBI links an outcome to the associated HubSpot companies and any ICP whose source segment contains one of those companies. Outcomes begin as private findings and leave approved ICP summaries under owner control. [HubSpot CRM search](https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm)

### Policies and SOPs

Use **Google Drive → Imports → Policies and SOPs** to select the documents and optionally link them to an approved offering or location. UPBI proposes an exact excerpt from the available text, keeps a source link, and starts the entry as private for review. The owner checks whether the excerpt is complete and applicable before relying on it. [Drive file export](https://developers.google.com/workspace/drive/api/guides/manage-downloads)

### Stripe subscription outcomes

Create a restricted key in the Stripe account or sandbox with **Subscriptions → Read** and leave other permissions at **None**. Enter the key in **Sources → Stripe**. UPBI encrypts it for the selected brain. This connection has separate credentials from UPBI Cloud checkout.

**Subscription outcomes** proposes one aggregate per recurring price and UTC observation date. It includes counts for each subscription status and active or trialing subscriptions scheduled to cancel at period end. The import supports up to 200 subscriptions and rejects incomplete results. It retains aggregate counts and price identifiers, with no customer or payment details. A customer subscription can count under more than one recurring price. The snapshot measures current statuses by price. [Stripe restricted keys](https://docs.stripe.com/keys) · [Subscription API](https://docs.stripe.com/api/subscriptions/list)

### QuickBooks Online

Register an Intuit app, enable QuickBooks Online Accounting, and register `/api/source-connections/quickbooks/callback` at your UPBI origin. Set `QUICKBOOKS_CLIENT_ID` and `QUICKBOOKS_CLIENT_SECRET` with the matching Sandbox or Production credentials. The connector defaults to sandbox. Set `QUICKBOOKS_ENVIRONMENT=production` only when the Intuit production app and callbacks are approved and configured.

**Monthly profit and loss** proposes private accrual totals for a completed month and keeps the currency and accounting basis. UPBI reads the report and keeps only income, cost of goods sold, gross profit, operating expenses, and net income totals supplied by the report. The authorization uses Intuit’s Accounting scope, and UPBI limits its requests to verifying the company and reading the report. [Intuit OAuth](https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0) · [Reports API](https://static.developer.intuit.com/output_html/qbo/docs/workflows/run-reports.html)

### Notion

Register a public Notion integration with read content enabled. Register `/api/source-connections/notion/callback` at your UPBI origin and set `NOTION_CLIENT_ID` and `NOTION_CLIENT_SECRET`. Share the pages you want the integration to access. **Notion page** imports text from up to 50 top-level blocks in the selected page as source evidence for a private owner-review finding. [Notion authorization](https://developers.notion.com/docs/authorization) · [Notion blocks](https://developers.notion.com/reference/get-block-children)

### Gmail

Enable the Gmail API for a Google OAuth web client, register `/api/source-connections/gmail/callback`, and set `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET`. Use the dedicated `gmail.metadata` scope and complete the applicable Google verification requirements before making the integration available to your users. **Gmail label** reads the subject and date of up to ten messages in a selected custom label. It stores private findings. [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)

### Outlook

Register a Microsoft Entra web application supporting the accounts that will connect. Register `/api/source-connections/outlook/callback`, use delegated Microsoft Graph `Mail.ReadBasic`, and set `OUTLOOK_CLIENT_ID` and `OUTLOOK_CLIENT_SECRET`. UPBI requests offline access to refresh consented access for schedules. **Outlook folder** reads subject and received date from up to ten messages in a selected top-level folder and creates private findings. [Graph mailbox access](https://learn.microsoft.com/en-us/graph/permissions-reference) · [Folder messages](https://learn.microsoft.com/en-us/graph/api/mailfolder-list-messages?view=graph-rest-1.0)

### Microsoft Teams

Register a separate Microsoft Entra web application for organizational accounts with `/api/source-connections/teams/callback`. Add delegated Microsoft Graph `Team.ReadBasic.All`, `Channel.ReadBasic.All`, and `ChannelMessage.Read.All`, then set `TEAMS_SOURCE_CLIENT_ID` and `TEAMS_SOURCE_CLIENT_SECRET`. A tenant administrator must consent to the message scope. UPBI requests offline access for scheduled imports.

**Teams channel** lists standard channels from joined teams. Search by team name to prioritize that team's channels in a large directory. Choose a channel to capture up to fifteen recent top-level posts as private owner-review findings with source links. Import skips deleted posts, system events, and application-authored posts. [Joined teams](https://learn.microsoft.com/en-us/graph/api/user-list-joinedteams?view=graph-rest-1.0) · [Channel messages](https://learn.microsoft.com/en-us/graph/api/channel-list-messages?view=graph-rest-1.0)

### Salesforce

Register an external client app with the OAuth web server flow, PKCE, `api` and `refresh_token`. Register `/api/source-connections/salesforce/callback` and set `SALESFORCE_CLIENT_ID` and `SALESFORCE_CLIENT_SECRET`. Set `SALESFORCE_ENVIRONMENT=sandbox` for a Salesforce sandbox. **Opportunity outcomes** queries up to twenty recently closed opportunities and proposes private findings with the outcome, stage, close date, and CRM link. [Salesforce REST OAuth](https://developer.salesforce.com/docs/platform/api-rest/guide/quickstart-oauth.html)

### Slack

Create a Slack app with bot scopes `channels:read` and `channels:history`, register `/api/source-connections/slack/callback`, and set `SLACK_SOURCE_CLIENT_ID` and `SLACK_SOURCE_CLIENT_SECRET`. Invite the bot to the public channels you want to use. **Slack channel** imports up to fifteen recent human-authored messages from one selected public channel as private findings. [Slack OAuth](https://docs.slack.dev/reference/methods/oauth.v2.access/) · [Channel history](https://docs.slack.dev/reference/methods/conversations.history/)

### MCP assistants and connector requests

Open **Apps & assistants** on the company graph and select **Connect ChatGPT** or **Connect Claude** to open registration and get the `/mcp` endpoint. The assistant performs OAuth through its own custom MCP setup. The drawer shows each active grant’s scopes and expiry. In **Sources → Connections**, use **Request a connector** to submit a data integration request to **Site administration → Connector requests**. [ChatGPT MCP setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Claude MCP setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
