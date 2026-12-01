CREATE TABLE website_brains (
  brain text PRIMARY KEY REFERENCES brains(id), issuer text NOT NULL, site_key text, start_url text,
  run_id text NOT NULL, gap_deferred boolean NOT NULL DEFAULT false, started_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer,site_key)
);
CREATE TABLE website_members (
  brain text NOT NULL REFERENCES website_brains, actor text NOT NULL, role text NOT NULL CHECK(role IN ('owner','contributor')),
  challenge text, challenge_expires timestamptz, joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(brain,actor)
);
CREATE UNIQUE INDEX website_owner ON website_members(brain) WHERE role='owner';
CREATE INDEX website_actor ON website_members(actor);
CREATE TABLE website_pages (
  brain text NOT NULL REFERENCES website_brains, id text NOT NULL, url text NOT NULL, title text NOT NULL,
  parent_id text, run_id text NOT NULL, position integer NOT NULL,
  status text NOT NULL CHECK(status IN ('queued','reading','read','failed')),
  lease text, lease_until timestamptz, error text, evidence_id text,
  PRIMARY KEY(brain,id), UNIQUE(brain,url), FOREIGN KEY(brain,evidence_id) REFERENCES sources
);
CREATE TABLE website_records (
  brain text NOT NULL, id text NOT NULL, natural_key text NOT NULL, position bigint GENERATED ALWAYS AS IDENTITY, kind text NOT NULL, label text NOT NULL,
  PRIMARY KEY(brain,id), UNIQUE(brain,natural_key), FOREIGN KEY(brain,id) REFERENCES knowledge
);
CREATE TABLE website_findings (
  brain text NOT NULL, id text NOT NULL, record_id text NOT NULL, source_id text NOT NULL, page_id text,
  actor text, value text NOT NULL, status text NOT NULL CHECK(status IN ('pending','accepted','dismissed')),
  observed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(brain,id),
  FOREIGN KEY(brain,record_id) REFERENCES website_records, FOREIGN KEY(brain,source_id) REFERENCES sources,
  FOREIGN KEY(brain,page_id) REFERENCES website_pages
);
CREATE INDEX website_finding_record ON website_findings(brain,record_id,observed_at DESC);
CREATE UNIQUE INDEX website_repeated_observation ON website_findings(brain,record_id,page_id,value) WHERE page_id IS NOT NULL;
