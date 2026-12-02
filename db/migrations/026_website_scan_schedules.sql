ALTER TABLE website_brains ADD COLUMN scan_scope text NOT NULL DEFAULT 'site'
  CHECK (scan_scope IN ('site', 'page'));

CREATE TABLE website_scan_schedules (
  brain text NOT NULL REFERENCES website_brains ON DELETE CASCADE,
  id uuid NOT NULL,
  actor text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('site', 'page')),
  url text NOT NULL,
  cadence text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_run_id text,
  last_status text CHECK (last_status IN ('running', 'completed', 'partial', 'failed')),
  last_error text,
  PRIMARY KEY (brain, id),
  UNIQUE (brain, scope, url),
  CHECK ((scope = 'site') = (url = ''))
);
CREATE INDEX website_scan_schedules_due ON website_scan_schedules(next_run_at)
  WHERE next_run_at IS NOT NULL;
