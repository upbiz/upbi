# Installation readiness · proposal

`get_installation_readiness({orderReference, installationDate})` is a read-only MCP tool. Authenticate against the issuing UPBI installation. The grant binds the workspace, the Scheduling audience, the allowed order records, and `installation:read`. Discover the approved Skill separately with `list_skills` and `get_skill`. This is independent of the market-context contract.

Use an exact workspace order reference and an ISO calendar date in the workspace’s operating calendar. If the request leaves either ambiguous, ask before evaluating. The response gives the resolved order, service date, evaluation time, policy revision, and the permitted check outcomes and citations. Receipt identifiers alone confer no access. Clients re-read for each answer and abstain on access errors. Revocation and withdrawal apply to subsequent reads.

- `blocked` means at least one required check has a recorded failure.
- `pending` means there is no recorded failure but at least one required check is missing, stale or unresolved.
- `checks_met` means all required checks passed. Every response has `dispatchAuthorized: false`. Actual dispatch authorization belongs to a separate workflow.

The checks are finish inspection, installer eligibility on the requested date, and order-specific Finance clearance for the terms that apply. Dealer status or funds received alone cannot establish clearance. Expose reviewed Scheduling receipts and rule summaries only. A missing authorized receipt should never cause the response to reveal the existence of a restricted source. Keep preview responses separate from live reads.

The examples describe fictional orders and represent review fixtures for producers and consumers.
