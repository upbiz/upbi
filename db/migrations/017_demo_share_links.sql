CREATE TABLE demo_share_links (
  token_hash text PRIMARY KEY, id text NOT NULL UNIQUE, demo_id text NOT NULL, snapshot jsonb NOT NULL,
  issuer text NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE INDEX demo_share_links_demo ON demo_share_links(demo_id, expires_at);
CREATE TABLE demo_acceptances (
  token_hash text NOT NULL REFERENCES demo_share_links(token_hash), user_id text NOT NULL,
  brain text NOT NULL REFERENCES website_brains(brain), PRIMARY KEY(token_hash,user_id)
);
