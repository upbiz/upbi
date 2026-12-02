CREATE TABLE source_connections (
  brain text NOT NULL REFERENCES website_brains, provider text NOT NULL CHECK(provider IN ('drive','hubspot')),
  generation text NOT NULL, credential text NOT NULL, linked_at timestamptz NOT NULL DEFAULT now(),
  imported_at timestamptz, PRIMARY KEY(brain,provider)
);
CREATE TABLE source_oauth_states (
  token_hash text PRIMARY KEY, brain text NOT NULL REFERENCES website_brains, provider text NOT NULL CHECK(provider IN ('drive','hubspot')),
  actor text NOT NULL, verifier text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX source_oauth_owner_provider ON source_oauth_states(brain,provider);
CREATE TABLE source_connector_items (
  brain text NOT NULL REFERENCES website_brains, provider text NOT NULL CHECK(provider IN ('drive','hubspot')),
  external_id text NOT NULL, fingerprint text NOT NULL, record_id text NOT NULL,
  source_id text NOT NULL, url text, imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(brain,provider,external_id),
  FOREIGN KEY(brain,record_id) REFERENCES website_records,
  FOREIGN KEY(brain,source_id) REFERENCES sources
);
CREATE TABLE source_connector_edges (
  brain text NOT NULL REFERENCES website_brains, from_id text NOT NULL, to_id text NOT NULL,
  PRIMARY KEY(brain,from_id,to_id),
  FOREIGN KEY(brain,from_id) REFERENCES website_records,
  FOREIGN KEY(brain,to_id) REFERENCES website_records
);
ALTER TABLE website_findings ADD COLUMN connector_base_revision integer CHECK(connector_base_revision>0);
ALTER TABLE website_findings ADD COLUMN connector_url text;
