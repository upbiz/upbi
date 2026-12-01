CREATE TABLE site_admins (user_id text PRIMARY KEY, assigned_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE site_account_status (user_id text PRIMARY KEY, suspended boolean NOT NULL DEFAULT false);
CREATE TABLE site_workspace_status (brain text PRIMARY KEY REFERENCES brains, suspended boolean NOT NULL DEFAULT false);
CREATE TABLE site_audit (seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor text NOT NULL, operation text NOT NULL,
  target text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE site_support_access (id text PRIMARY KEY, brain text NOT NULL REFERENCES website_brains, admin_id text NOT NULL,
  owner_actor text NOT NULL, reason text NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz);
CREATE TABLE site_invitations (token_hash text PRIMARY KEY, email text NOT NULL, issuer text NOT NULL, expires_at timestamptz NOT NULL,
  accepted_at timestamptz);
CREATE TABLE account_adoptions (legacy_actor text PRIMARY KEY, user_id text NOT NULL, adopted_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE website_brains ADD COLUMN scan_mode text NOT NULL DEFAULT 'assistant' CHECK(scan_mode IN ('assistant','shared','upbi'));
ALTER TABLE website_pages ADD COLUMN extracted boolean NOT NULL DEFAULT true;
ALTER TABLE website_pages ADD COLUMN observed_by text;
CREATE TABLE scan_hosts (brain text NOT NULL REFERENCES website_brains, host text NOT NULL, approved boolean NOT NULL DEFAULT false, PRIMARY KEY(brain,host));
CREATE TABLE work_items (brain text NOT NULL REFERENCES website_brains, id text NOT NULL, kind text NOT NULL CHECK(kind IN ('field','memory','skill')),
  field_id text, subject_id text, title text NOT NULL, value jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
  visibility text NOT NULL CHECK(visibility IN ('company','private','team')), author text NOT NULL, client_id text NOT NULL,
  audience text[] NOT NULL DEFAULT '{}', record_refs text[] NOT NULL DEFAULT '{}', source_refs text[] NOT NULL DEFAULT '{}',
  source_label text NOT NULL, retired boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(brain,id));
CREATE INDEX work_item_subject ON work_items(brain,subject_id,field_id);
CREATE TABLE work_history (brain text NOT NULL, item text NOT NULL, revision integer NOT NULL, entry jsonb NOT NULL,
  actor text NOT NULL, source_label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(brain,item,revision));
CREATE TABLE work_proposals (brain text NOT NULL REFERENCES website_brains, id text NOT NULL, item text NOT NULL,
  base_revision integer NOT NULL, entry jsonb NOT NULL, actor text NOT NULL, client_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')), submitted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(brain,id));
CREATE TABLE team_collections (brain text NOT NULL REFERENCES website_brains, id text NOT NULL, title text NOT NULL,
  writer text NOT NULL, audience text[] NOT NULL, PRIMARY KEY(brain,id));
CREATE TABLE sync_links (brain text PRIMARY KEY REFERENCES website_brains, id text NOT NULL UNIQUE, peer_brain text, peer text NOT NULL DEFAULT '',
  role text NOT NULL CHECK(role IN ('cloud','self')), secret_hash text, secret_cipher text, pairing_hash text UNIQUE,
  pairing_expires timestamptz, selected_sources text[] NOT NULL DEFAULT '{}', selected_memories text[] NOT NULL DEFAULT '{}',
  last_synced timestamptz, revoked_at timestamptz, last_error text);
CREATE TABLE sync_baselines (brain text NOT NULL REFERENCES website_brains, name text NOT NULL, digest text NOT NULL, PRIMARY KEY(brain,name));
CREATE TABLE sync_conflicts (brain text NOT NULL REFERENCES website_brains, name text NOT NULL, local_digest text NOT NULL, remote_digest text NOT NULL,
  remote_value jsonb, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(brain,name));
CREATE TABLE sync_evidence (brain text NOT NULL REFERENCES website_brains, external_id text NOT NULL, local_id text NOT NULL, PRIMARY KEY(brain,external_id), UNIQUE(brain,local_id));
CREATE TABLE sync_memory_inbox (brain text NOT NULL REFERENCES website_brains, id text NOT NULL, title text NOT NULL, value jsonb NOT NULL, PRIMARY KEY(brain,id));
ALTER TABLE website_brains ADD COLUMN model_calls integer NOT NULL DEFAULT 0;
ALTER TABLE website_pages ADD COLUMN document_kind text NOT NULL DEFAULT 'page' CHECK(document_kind IN ('page','sitemap'));
CREATE TABLE scan_discoveries (brain text NOT NULL REFERENCES website_brains, host text NOT NULL, url text NOT NULL, kind text NOT NULL DEFAULT 'page', PRIMARY KEY(brain,url));
ALTER TABLE sync_links ADD COLUMN lease text, ADD COLUMN lease_until timestamptz;
