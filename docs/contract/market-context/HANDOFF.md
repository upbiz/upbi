# UPBI market-context release candidate

**Pin `business.market-context@1.0.0-rc.1` and verify the release manifest before using business data.** This profile covers offerings, audiences, market reach and declared referral preferences from one authorized business. Upbiz owns its local company IDs, matching, ranking, disclosure decisions and referral workflow. A disconnected company can complete the same local workflow.

## Connect a consumer

Bind a consenting company's issuer and business ID explicitly. A domain match or directory entry is insufficient. Keep the bearer on the application server. Use GET `/api/v1/market-context/discover` with that bearer. Verify the issuer, business, profile ID and canonical SHA-256 digests for the profile, response schema and catalog. Follow same-origin `readHref` and `changesHref`. Pass the exact pin. An unsupported pin returns 406. Wrong scope returns 403. An inactive credential has no snapshot (401). An invalid, expired or foreign cursor is unavailable (404).

Validate snapshots and changes against `response.schema.json`. Revisions are equality tokens. Identity is issuer, business and opaque local ID. A snapshot replaces the prior view. Apply removals and updates atomically inside the same authorization scope. Save the cursor only after the projection succeeds. A grant's app, purpose and audience are immutable. Cursors expire after seven days. If a read is denied or unavailable, clear the projection and rely on independent local knowledge. A revoked grant can replay its own valid old cursor for removal IDs. New grants start a new projection.

## Requirements disposition

| Requirements | Portable interpretation |
| --- | --- |
| R1, R7 | Products, services, capabilities, a reported customer problem and a claimed outcome have separate meanings. An internal tool does not establish an external service. |
| R2, R3 | Preserve the company's sector, customer sectors, premises, current territory, capability, intended market and preference separately. Remote is a delivery mode. A private home address can be omitted entirely. |
| R4, R5 | Organizational ICP and consumer situations remain distinct. Reported past or current audiences, desired audiences and observed characteristics are separate. A customer story alone cannot verify a current relationship. Catalog placement fld_0017 retains the published meaning of intended customer markets. A bare legacy value of uncertain provenance is unusable. |
| R6, R8 | Keep a desired referral partner distinct from the customer and any existing partner. Direction and trigger are relative to the declarant. An Upbiz opportunity hypothesis conveys no willingness by the other party. |
| R9 | Required, preferred, excluded and unspecified criteria have separate force. Preserve units and abstain on ambiguous bounds. |
| R10, R11 | A source and an interpretation have independent review and revisions. Explicit offering references constrain use. Never cross-join unscoped lists. An unknown scope supplies no offering-specific match. |
| R12 | Evaluate, display to the specified audience, original wording and source citation require their own rights. A hidden parent suppresses the scoped fact. Unknown required extensions suppress use of that assertion. Optional unknown extensions can be ignored. |

Use `authorized.json`, `redacted.json`, `withdrawn.json`, the four businesses and the CRM fixture independently of any UPBI checkout. `consumer.mjs` demonstrates short-lived server-side projections. The running application must bind the current viewer to the owner team before calling display or delivery. An internal-only fact cannot affect visible presence, rank, count, filter, citation or explanation. Counterparty transfer, public display and export are outside every RC grant.

## Run the bundle

Extract the ZIP in an empty directory. Run `node verify.mjs <trusted-manifest-sha256>` and `node --test consumer.test.mjs` there with Node 22 or later. The offline checks need no packages or sibling checkouts. For a synthetic HTTP producer test, install `ajv@8.20.0` and `ajv-formats@3.0.1` in that directory and run `node check-http.mjs /path/to/private-fixture.json`. The private fixture file contains the test issuer origin, synthetic brain ID and owner credential. Never include it in a release.

The optional wording right releases the complete original statement at the selected revision. Preview that wording before authorizing it. Source citation releases a separately authorized source label. A released assertion does not grant access to the original URL or other source records. Unknown or disputed input stays out of deterministic decisions.

## Withdrawal and local retention

Revalidate before evaluation and delivery. Drop removed identifiers and dependent interpretations, queued results and old explanations. Jobs keep a dependency reference and recompute at delivery. In-flight responses cannot replace a newer authorization. Expire active views within 60 seconds, including on connection loss. With an unavailable issuer, suspend remote-dependent uses. Keep values out of persistent logs and backups. Only content-free restricted purge receipts may remain, for 30 days. The optional server-side audit-store.mjs saves pseudonymous run, time, action and outcome in a consumer-owned database. Flush receipts after each purge and on shutdown. Run its prune operation at startup and at least once a minute in a single consumer-wide maintenance job. Its read path enforces the retention cutoff even when maintenance is late. Restrict the sink and its backups to audit staff. Previously viewed information cannot be recalled from a recipient.

## Acceptance and release ownership

Run the same black-box HTTP cases against public self-hosted UPBI and Cloud. Both implementations use their own datastore and identity checks. Release artifacts contain synthetic data only. Public UPBI maintainers own changes to terms, permissions, version pins, fixtures and tags. Cloud maintainers own implementation and deployment. Cloud changes to extraction, access or projection must pass the released fixture suite. Consumer maintainers own their adapters and app-specific authorization. A digest identifies content; use the trusted public release as publisher.

The HTTP binding, catalog, profile, interpreter and record revisions evolve independently. New required semantics, units or permission defaults require an incompatible profile pin. Keep stable predecessors available for 90 days with published retirement dates and explicit migration notes. Current authorization applies to every version. Keep legacy fld_0017 observations out of intent matching until their cited evidence establishes their role.

The live gate requires a configured staging issuer, an already-linked consenting company and its owner-team grant. Continuous synchronization, automated writeback and named customer disclosure remain deferred.
