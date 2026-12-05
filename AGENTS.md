# Public UPBI development

This repository owns portable definitions, the self-hosted reference implementation and synthetic conformance examples. Use only this repository and public release artifacts for development, testing and publication. Keep private implementation code, credentials, local recovery material and company data outside all commits and release bundles.

Review changes to the catalog, profile meanings, response shape and permissions against the prior release. Run the independent consumer tests and both producer checks before publishing a new pin. See docs/contract/market-context/HANDOFF.md.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
