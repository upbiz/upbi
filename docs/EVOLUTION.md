# Evolving the contract

The protocol, core registry, extension registry, application profiles, source manifests and individual records have independent versions. A minor release can add an optional capability while preserving the exact output of a negotiated profile. Adding a required field, changing default scope, cardinality, authorization, units or fallback needs a new profile or protocol version. Continue serving the old version for the advertised migration window. The demo serves 0.2.0 only. Archive immutable definitions with their digest, changelog and retirement date before publishing the successor.

| Requested change | Procedure |
|---|---|
| Add an industry field | Register its HTTPS namespace, owner, prefix, immutable version, definition, kind, subjects, cardinality, units and qualified examples. Embed or install the resulting extension pack under the admin boundary. Onboard a second consumer before promoting it to core. An app reads a private extension only with the named namespace and record permissions. |
| Rename a human label | Keep the entity, term and record IDs. Update the visible name with evidence. The old and new effective names must not conflict at the same instant. |
| Join vocabulary terms | Publish an equivalence migration only if meaning, qualifiers, units, scope and cardinality match. Dry-run the two sets side by side, remove duplicate observations and keep the old read profile during transition. A looser mapping belongs in documentation and cannot authorize an automatic join. |
| Merge entities | Review a same-business match. Inspect reference rewrites, capabilities, observations and audiences. The offline merge helper rejects differing types, known identity conflicts and asymmetric access. A successful receipt includes a scoped redirect and a guarded rollback checkpoint. Publish redirects only to independently authorized clients. |
| Split a claim | Withdraw the old row at its expected revision. Give each replacement a fresh ID, scoped source and predecessor link. The offline helper leaves new IDs outside previous grant allowlists. |
| Correct or retire | Update or withdraw at an expected revision. Mark obsolete terms deprecated in a new registry release and publish replacement guidance. Physical record erasure and replica deletion are separate deployment operations. |
| Change units or legal ownership | Publish an explicit transformation or separate business relationship. Stop ambiguous, lossy or authority-expanding conversions for human review. No cross-issuer merge is automated. |

## Migrate 0.1.0 to 0.2.0

Run the converter without --out for a dry run. Use the actual trusted issuer, which 0.1.0 snapshots did not carry. The converter preserves entity and assertion IDs, revisions, qualifiers, review states and existing revoked grants. It pins the new registry and creates no bearer tokens, native capabilities or external permissions. Prior app IDs are mapped to provisional service principals. The deploying owner must rebind the intended identities before provisioning credentials.

Every migrated source starts with unknown effective access. Previously stored data stays intact. A read can legitimately become empty until an authorized adapter supplies current upstream rights, or the owner explicitly releases a reviewed summary and grants its read. Do not mark a source public solely because it has a URL. This behavior is an intentional authority change in this new protocol version.

    python reference/migrate.py old-snapshot.json --issuer https://company.example/upbi
    python reference/migrate.py old-snapshot.json --issuer https://company.example/upbi --out new-snapshot.json

The converter checks the input and output, emits SHA-256 fingerprints and atomically creates a new file. It refuses to overwrite an existing target. The old snapshot stays available. For a deployed rollout, take a separate transactionally consistent backup of credentials, grants, cursors, proposals and audit storage, dry-run every tenant, verify old/new reads under existing roles, then switch the routing pointer. Restore the old checkpoint only when no later writes would be overwritten. Otherwise use a reviewed compensating change. The split/merge helpers operate on offline snapshots and cannot safely mutate an active server database on their own.

## Registry governance and discovery

The 0.2.0 registry has 24 candidate shared terms and 44 illustrative industry terms carried forward from 0.1.0. None of those 44 is mandatory. A site can add a verified optional extension without editing the common schema. Prefixes cannot collide with base or already installed prefixes. Controlled namespace URIs, explicit term URIs and immutable pack digests give independent apps a stable meaning. A site-specific pack is returned only to grants listing its namespace. Unknown code must ignore optional terms and abstain on an unrecognized mandatory qualifier. For generic typed reads, the registry is a required dependency.

The registry and profile content hash uses SHA-256 of UTF-8 JSON with object keys sorted recursively by Unicode code point, no ASCII escaping, no insignificant whitespace, and array order preserved. Extension definition metadata in this version contains no floating-point values. The registry hash covers the object containing version and terms. A profile hash covers its entire profile JSON document. Validate an extension's definition digest and trust its steward separately. A digest detects definition drift; it does not authenticate the publisher.
