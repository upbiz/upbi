CREATE TABLE market_statements (
  brain text NOT NULL REFERENCES brains, id uuid NOT NULL, revision integer NOT NULL,
  source_id text NOT NULL, origin text NOT NULL, scope text NOT NULL, offering_id uuid,
  effective_at timestamptz, withdrawn boolean NOT NULL DEFAULT false,
  PRIMARY KEY (brain,id), FOREIGN KEY (brain,source_id) REFERENCES sources
);
CREATE TABLE market_assertions (
  brain text NOT NULL, id uuid NOT NULL, statement_id uuid NOT NULL, revision integer NOT NULL,
  term text NOT NULL, value jsonb NOT NULL, strength text NOT NULL, certainty text NOT NULL,
  method text NOT NULL, review text NOT NULL, scope text NOT NULL, offering_id uuid,
  observed_at timestamptz NOT NULL DEFAULT now(), retired boolean NOT NULL DEFAULT false,
  PRIMARY KEY (brain,id), FOREIGN KEY (brain,statement_id) REFERENCES market_statements
);
CREATE INDEX market_by_statement ON market_assertions(brain,statement_id);
CREATE TABLE market_grants (
  id uuid PRIMARY KEY, brain text NOT NULL REFERENCES brains, app text NOT NULL, owner_actor text NOT NULL,
  token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false,
  UNIQUE (brain,id)
);
CREATE TABLE market_releases (
  brain text NOT NULL, grant_id uuid NOT NULL, assertion_id uuid NOT NULL, revision integer NOT NULL,
  display boolean NOT NULL, wording boolean NOT NULL, cite boolean NOT NULL,
  PRIMARY KEY (grant_id,assertion_id), FOREIGN KEY (brain,grant_id) REFERENCES market_grants(brain,id),
  FOREIGN KEY (brain,assertion_id) REFERENCES market_assertions
);
CREATE TABLE market_cursors (
  id uuid PRIMARY KEY, grant_id uuid NOT NULL REFERENCES market_grants, fingerprint text NOT NULL,
  versions jsonb NOT NULL, expires_at timestamptz NOT NULL, UNIQUE(grant_id,fingerprint)
);
CREATE INDEX market_cursor_expiry ON market_cursors(expires_at);
CREATE TABLE market_statement_versions (
  brain text NOT NULL, statement_id uuid NOT NULL, revision integer NOT NULL, source_id text NOT NULL,
  origin text NOT NULL, assertions jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(brain,statement_id,revision), FOREIGN KEY(brain,statement_id) REFERENCES market_statements,
  FOREIGN KEY(brain,source_id) REFERENCES sources
);
CREATE TABLE market_reviews (
  brain text NOT NULL, assertion_id uuid NOT NULL, revision integer NOT NULL, actor text NOT NULL,
  outcome text NOT NULL, reviewed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(brain,assertion_id,revision),
  FOREIGN KEY(brain,assertion_id) REFERENCES market_assertions
);
