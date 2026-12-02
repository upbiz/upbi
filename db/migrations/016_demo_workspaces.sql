CREATE TABLE demo_workspaces (
  id text PRIMARY KEY,
  draft jsonb NOT NULL,
  published jsonb,
  revision integer NOT NULL CHECK (revision > 0),
  published_revision integer CHECK (published_revision BETWEEN 1 AND revision),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((published IS NULL) = (published_revision IS NULL))
);
