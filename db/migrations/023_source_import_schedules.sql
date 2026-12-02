CREATE TABLE source_import_schedules (
  brain text NOT NULL,
  provider text NOT NULL,
  id uuid NOT NULL,
  actor text NOT NULL,
  selection_key text NOT NULL,
  selection jsonb NOT NULL,
  cadence text NOT NULL CHECK (cadence IN ('daily','weekly','monthly')),
  next_run_at timestamptz,
  lease uuid,
  lease_until timestamptz,
  last_run_at timestamptz,
  last_status text CHECK (last_status IN ('completed','failed')),
  last_checked integer,
  last_pending integer,
  PRIMARY KEY (brain,id),
  UNIQUE (brain,provider,selection_key),
  FOREIGN KEY (brain,provider) REFERENCES source_connections(brain,provider) ON DELETE CASCADE
);
CREATE INDEX source_import_schedules_due ON source_import_schedules(next_run_at) WHERE next_run_at IS NOT NULL;
