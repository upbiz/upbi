# Financial history and field retirement

The three exact fixture pins are discoverable only by their authorized consumers. Each uses the same bearer authentication, tenant binding, expiry, revocation, record ACL, evidence ACL and revision release as the order clients. The registry, order profile and its digest are unchanged. [Definitions](fixture-profiles.json) · [Wire examples](examples/evolution.json)

Begin with `GET /api/v1/discover`. Follow the negotiated pin’s `readHref` for `{profile,items}`. The returned stable IDs can be used in `GET /api/v1/records/{id}?profile={pin}`. On a finance grant, `knownAt` accepts an ISO 8601 timestamp with offset and additionally requires `history:read`. Knowledge time includes the instant a revision was recorded. Select the revision first, then apply today's source and record permissions. Withdrawal suppresses that selection. A missing citation permission removes its identifier from `sourceIds`.

The size exercise runs the pinned v1 CLI before and after migration. Resolved ranges get new IDs and retain permitted sources. A separately granted v2 reviewer can receive a predecessor link while it is readable. Unitless answers enter the owner’s review queue. New consumers discover the resolved ranges. The example window ends at 00:00 UTC on January 1, 2027. An active authorized older direct read then returns 410. Hidden records return 404 and inactive tokens return 401. The repeatable exercise advances the isolated fixture boundary to test that transition. [Compatibility policy](compatibility.md)

Run `pnpm test:fresh` after a production build to install the source fixtures into an empty database, perform the split twice and execute both profiles. For a pinned credential supplied in `UPBI_URL` and `UPBI_TOKEN`, run `pnpm legacy:size`.

## Owner display and sharing

`POST /api/v1/owner/records/{id}/presentation` accepts `{"title":"Group order minimum","collection":"Order desk"}`. A display edit does not advance the record revision or change either client response.

`POST /api/v1/owner/entries/{id}/sharing` accepts `{"revision":1,"grantIds":["<support-grant-id>"]}`. The owner selects the complete audience from active grants that can read all linked parents. The operation atomically replaces that entry’s audience and releases the approved revision. Contributor evidence stays private. A private or pending entry cannot be shared. A fresh entry starts with an empty audience. [Endpoint schemas](openapi.json)
