CREATE TABLE brains (
  id text PRIMARY KEY, issuer text NOT NULL, name text NOT NULL,
  owner_hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sources (
  brain text NOT NULL REFERENCES brains, id text NOT NULL, label text NOT NULL,
  excerpt text NOT NULL, restricted boolean NOT NULL, active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (brain,id)
);
CREATE TABLE knowledge (
  brain text NOT NULL REFERENCES brains, id text NOT NULL, type text NOT NULL, data jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  source_id text NOT NULL, approved boolean NOT NULL DEFAULT true,
  visibility text NOT NULL DEFAULT 'grantable' CHECK (visibility IN ('private','grantable')),
  PRIMARY KEY (brain,id), FOREIGN KEY (brain,source_id) REFERENCES sources
);
CREATE TABLE policy_facts (
  brain text NOT NULL, rule_id text NOT NULL, id text NOT NULL, field text NOT NULL
    CHECK (field IN ('minimum','participation')), value jsonb NOT NULL,
  scoped boolean NOT NULL DEFAULT false,
  PRIMARY KEY (brain,id), FOREIGN KEY (brain,rule_id) REFERENCES knowledge
);
CREATE INDEX policy_by_record ON policy_facts(brain,rule_id);
CREATE TABLE grants (
  brain text NOT NULL REFERENCES brains, id text NOT NULL, app_id text NOT NULL,
  app_name text NOT NULL, principal_id text NOT NULL, token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, revoked_at timestamptz, scope jsonb NOT NULL,
  PRIMARY KEY (brain,id)
);
CREATE TABLE releases (
  brain text NOT NULL, record_id text NOT NULL, revision integer NOT NULL,
  grant_id text NOT NULL, PRIMARY KEY(brain,record_id,revision,grant_id),
  FOREIGN KEY(brain,grant_id) REFERENCES grants
);
CREATE TABLE proposals (
  brain text NOT NULL, id text NOT NULL, record_id text NOT NULL, field_id text NOT NULL,
  base_revision integer NOT NULL, base_value jsonb NOT NULL, proposed_value jsonb NOT NULL,
  evidence_id text NOT NULL, submitted_by text NOT NULL, submitter_label text NOT NULL,
  origin_grant text, submitted_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decision jsonb, PRIMARY KEY(brain,id), FOREIGN KEY(brain,record_id) REFERENCES knowledge,
  FOREIGN KEY(brain,evidence_id) REFERENCES sources, FOREIGN KEY(brain,origin_grant) REFERENCES grants
);
CREATE TABLE record_history (
  brain text NOT NULL, record_id text NOT NULL, revision integer NOT NULL, value jsonb NOT NULL,
  source_id text NOT NULL, reviewer text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(brain,record_id,revision), FOREIGN KEY(brain,record_id) REFERENCES knowledge,
  FOREIGN KEY(brain,source_id) REFERENCES sources
);
CREATE TABLE receipts (
  brain text NOT NULL REFERENCES brains, principal text NOT NULL, operation text NOT NULL,
  key text NOT NULL, fingerprint text NOT NULL, response jsonb NOT NULL,
  PRIMARY KEY(brain,principal,operation,key)
);
