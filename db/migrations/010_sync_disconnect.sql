CREATE TABLE sync_revocations (
  link_id text PRIMARY KEY,
  brain text NOT NULL REFERENCES website_brains,
  peer text NOT NULL,
  secret_cipher text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
