# UPBI checkpoint 2 · Contract for owner approval

**Approved at checkpoint 2.** Twelve workflow terms, one release-candidate order profile and four grant designs govern this walkthrough. Five additional terms exist only in finance and migration fixtures. The 401-field map supplied the owner vocabulary.

The owner follows **Operations → Catering → Order eligibility → Minimum guests** or selects **Team Coffee Break → Market Kitchen** in the graph. Starting at Market Kitchen and choosing the offering reaches the same policy. Switching graph and index retains its record ID. The compact drawer shows the threshold, the effect on a 10-person order, the evidence and the two recipients. Audience, approved messaging and pickup remain separately selectable. [Approved desktop design](../design/checkpoint-01/daybreak-desktop-compact-drawer.png)

## Portable market context

The read-only business market context profile exposes authorized offerings, audiences and referral preferences. The consumer handoff includes the version pin, permission model, synthetic examples and runnable conformance checks. [Read the market context handoff](market-context/HANDOFF.md).

## Company contact lookup

An authorized Support client can ask how to contact a company through `GET /api/v1/topics/customer-contact?profile=order.context@1.0.0-rc.1`. The response uses the existing `KnowledgeEntry` shape and the same record and source-release checks as direct and linked reads. One visible entry linked to the discovered company supplies its verbatim answer. An empty `items` array covers an absent, pending or unshared contact. The caller cannot distinguish those cases. Before a contact is shared the endpoint returns `{"items":[]}`. An example after explicit approval and sharing is `{"items":[{"id":"example-contact","type":"KnowledgeEntry","revision":1,"about":["example-company"],"body":"For catering, use the company’s events inquiry form."}]}`.

The topic lookup adds an HTTP operation. Existing order-profile payloads retain their pinned shape. The independent reference command is `pnpm support --company-contact` with the issuer and the client’s bearer in its environment.

## Proposed fields

| Owner-facing label | Published field ID | Meaning and value | What a client decides |
|---|---|---|---|
| Display name / Offering name / Location name | `identity:name` | Preferred text label on a business, offering or place. | Both apps show the choices. The user's selection supplies an ID. |
| Offerings | `catalog:provides` | Set of references from a business to its offerings. | Both discover the offerings this grant can use. |
| Operating locations | `catalog:location` | Set of references from a business to its places. | Both can offer a known site for selection, including an explicitly excluded site. |
| Offering | `order:forOffering` | One offering reference on a policy, audience or approved-copy record. | Both match a rule to the order. Promotions also joins its brief inputs. |
| Applies at | `order:atLocation` | One place reference on an order policy. | Both select the policy for the requested pickup location. |
| Location eligibility | `order:participation` | Explicit `included` or `excluded` for that offering at that place. | Both decline Station Kiosk even for a large order. |
| Minimum guests | `order:minimumGuests` | All applicable approved positive integer minimums for that pair. One distinct value is the inclusive lower bound. | Both decide whether the group is large enough or whether the answer is unknown. |
| Intended audience | `brief:audience` | Reviewed audience text for one offering. | Promotions targets the brief to the right people. |
| Approved message | `brand:approvedClaim` | Exact wording approved for external use on that offering. | Promotions quotes it verbatim. |
| Standalone entry | `entry:body` | Verbatim text of an independently reviewed, addressable fact or exception. | Support can quote the owner's pickup instruction. |
| Linked records | `entry:about` | References to the records an entry concerns. A pickup entry links one offering and one place. | Support finds the entry from either record and checks both IDs. |
| Applies before local time | `pickup:beforeLocal` | Optional condition with an exclusive local `HH:MM` cutoff and IANA time zone. | Support compares the requested pickup instant with the location's cutoff. |

A standalone entry also carries its own source, visibility, review status, submitter and reviewer in the owner's view. Those are record and access metadata. The public projection can release the reviewed text while withholding the source. The machine registry gives the exact subjects, value types, namespace expansions and JSON paths for each term. [Registry](registry.json)

### Acceptance-test fields

| Owner-facing label | Published fixture ID | Meaning and value | Decision it enables |
|---|---|---|---|
| Net sales | `fixture:netSales` | Money for a reporting period, in decimal currency units, after returns and discounts and excluding sales tax. | A separately authorized reviewer compares current and earlier-known amounts. |
| Reporting period | `fixture:reportingPeriod` | Start date inclusive and end date exclusive. | The reviewer compares two revisions of the same month's figure. |
| Target company size | `fixture:targetCompanySize` | Frozen original text or range object, including its original unit if present. | A pinned, authorized older consumer can still interpret its original payload during the window. |
| Target employee count | `fixture:targetEmployeeCount` | Inclusive integer range in employees. | A current test consumer can filter by workforce size. |
| Target location count | `fixture:targetLocationCount` | Inclusive integer range in operating locations. | A current test consumer can filter by footprint. |

## Four grants and their responses

Both apps start with their issuer URL and their own bearer. They call `GET /api/v1/discover` and follow `profiles[].readHref` for `order.context@1.0.0-rc.1`. They select discovered offering and location IDs at runtime, then independently interpret the raw rule. Labels, card paths and fixture IDs are unnecessary for joins. The grant binds the app, principal, business, exact profile, records, actions and expiry. These example grants expire **December 15, 2026 at 00:00 UTC**.

| Business and client | Owner-approved grant | Expected client output |
|---|---|---|
| Daybreak · Promotions | Read offering, both sites and rules, audience and approved copy. May propose only Market Kitchen's minimum. [Context](examples/daybreak-promotions.json) | **Team Coffee Break** for **Team organizers**. “Bring the coffee bar to your team breakfast.” Before approval, limit the Market Kitchen brief to groups of 12 or more and exclude Station Kiosk. After approval, include groups of 10 or more at Market Kitchen. [After](examples/daybreak-promotions-after.json) |
| Daybreak · Support | Read offering, both sites and rules, and the approved Market Kitchen pickup entry. Read only. [Context](examples/daybreak-support.json) | For 10 at Market Kitchen at 07:45 local, initially answer “The minimum is 12 guests.” After approval answer “Yes, 10 guests meet the minimum. For pickup before 8 a.m. at Market Kitchen, use the Oak Street entrance.” [After](examples/daybreak-support-after.json) |
| Juniper · Promotions | Read offering, Oak Street Bakery, its rule, audience and approved copy. May propose only that location's minimum. [Context](examples/juniper-promotions.json) | **Office Breakfast Box** for **Office administrators**. “Breakfast boxes for your next team meeting.” Include an eight-person order at Oak Street Bakery. |
| Juniper · Support | Read offering, Oak Street Bakery, its rule and its approved pickup entry. Read only. [Context](examples/juniper-support.json) | For eight at 06:45 local, answer “Yes, eight guests meet the Oak Street Bakery minimum. For pickup before 7 a.m. local time, ring the side-door bell.” At 07:00 omit the instruction. |

The two businesses have independent authorizations even when the app is the same. The local offering ID `r32` is deliberately reused across the two businesses. Neither app receives the other app's job-specific records, pending reviews, finance data or private evidence. No grant permits a direct write. The owner previews the exact authorized response before issuing a reusable credential. [Four exact grant scopes](examples/grant-previews.json)

## Daybreak decision table

**Team Coffee Break.** The decision compares the current approved rule with the same rule after the owner accepts Promotions' correction. Both apps must produce the same eligibility answer on each row.

| Order | Current minimum 12 | Approved minimum 10 |
|---|---|---|
| Market Kitchen · 9 guests | Ineligible | Ineligible |
| **Market Kitchen · 10 guests** | **Ineligible** | **Eligible** |
| Market Kitchen · 11 guests | Ineligible | Eligible |
| Market Kitchen · 12 guests | Eligible | Eligible |
| Station Kiosk · any valid guest count | Ineligible · explicitly excluded | Ineligible · explicitly excluded |
| Missing required order context or unavailable policy | Unknown | Unknown |
| Participating site has no minimum or conflicting minimums | Unknown | Unknown |

An included site needs one complete rule and one distinct minimum. Identical assertions such as `[10,10]` agree. `[10,12]` yields `unknown`. A partially authorized bundle is omitted in full. A known exclusion is conclusive for a valid order. Clients re-fetch before answering and abstain on stale or unavailable data. [Profile definition](order-context.profile.json) · [Decision and pickup examples](examples/decision-cases.json)

**Pickup is a separate decision.** On December 2, the same eligible Daybreak order at 07:59:59 Chicago time gets the Oak Street entrance instruction. At 08:00 it does not. If the pickup instant is missing, Support may quote the complete conditional sentence. It may give active directions only for a matching offering, place and time on an eligible order. Juniper's fixture supplies a fixed 07:00 cutoff in America/Chicago. Its wording is “before 7 a.m. local time.”

**Complete authorized rule.** A client may independently read a typed `order:minimumGuests` assertion and both selected entities. Only a complete authorized `OrderEligibility` record for the pair permits a definitive answer. The issuer omits a policy with unavailable participation or required minimum context. Missing and private participation produce the same context, direct-read response, search results, links and client answer. A fully authorized, unambiguous explicit exclusion settles the selected kiosk order on its own. [Conformance example](examples/partial-rule.json)

## Approval and sharing

| Owner review | Current → proposed | Who receives an approval |
|---|---|---|
| Team Coffee Break · Market Kitchen · Promotions · *Kitchen order sheet* | Minimum guests **12 → 10**, same rule record | Both Daybreak grants after explicit release. Station Kiosk's rule and the pickup entry are separate records. |
| Team Coffee Break · audience across locations · Market District Chamber · *Chamber member worksheet* (fixture) | **Team organizers → Office managers organizing team breakfasts**, same audience record | Daybreak Promotions only. The chamber submits evidence through the ingestion boundary. It receives no app read grant. |

The first two Daybreak “after” examples apply only the threshold correction. The chamber decision is an independent example. A new standalone entry starts outside existing app allowlists. For the pickup entry the owner reviews its source, chooses grantable visibility and grants Support that record explicitly.

If a second reviewer saves **11** while the **12 → 10** proposal is pending, approval returns `409 stale_revision`. The drawer shows base **12**, current **11** and proposed **10**. The reviewer can dismiss the stale suggestion or obtain a fresh proposal against revision 2. Approval, release and audit receipt commit together. Rejection keeps the current revision. The authorized history view shows both the original catering sheet and the correction's evidence. [Wire examples for discovery, linked entries, review and history](examples/review-flow.json)

## Compatibility decisions

| Change | Promotions | Support | Version consequence |
|---|---|---|---|
| Move or relabel the Order eligibility card | Same brief and eligibility | Same answer and pickup guidance | Presentation only. Keep the selected record ID. |
| Approve Market Kitchen's minimum of 10 | Brief includes a 10-person group on its next read | Answers yes for 10 on its next read | Rule revision 1 → 2. Same field and negotiated profile. |
| Split Target company size | Existing promotions grant and response stay the same | Existing support grant and response stay the same | Separate fixture consumers pin the old or new profile. Retire the old field from current use, retain its frozen form for the advertised window and grant new IDs explicitly. |

The 0.2.0 draft supplies identity, vocabulary and permission semantics. `/api/v1` proposes a new HTTP binding with an independently negotiated order profile. The crosswalk identifies each reuse, extension, wire change and fixture boundary. [Draft crosswalk and migration policy](compatibility.md) · [OpenAPI and JSON Schemas](openapi.json) · [Dated finance and split examples](examples/evolution.json) · [Access cases](examples/access-cases.json)

**Checkpoint 2 verification.** Six full context examples and four grant previews passed JSON Schema validation. Comparing the example data yielded the expected results in 64 Daybreak eligibility comparisons, six Juniper comparisons and seven pickup cases. Both Daybreak after-approval examples changed only the Market Kitchen rule revision and its minimum. The dated finance values, the two new size records and all three frozen original payloads also matched their examples.

**First checkpoint 3 walkthrough.** Daybreak now runs through the owner UI, the HTTP service, PostgreSQL and two independently launched clients. The partial-rule direct read exposes the existing minimum term under its own permission. The negotiated order response and its pinned definition digest are unchanged. The completed milestone also exercises Juniper, grant expiration, the chamber audience, dated finance and both migration consumers. [Local setup and verification](../../README.md) · [Fixture reads and owner actions](fixture-reads.md) · [Fresh-database evidence](../design/milestone-01/acceptance.json)
