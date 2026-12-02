ALTER TABLE source_connections DROP CONSTRAINT source_connections_provider_check;
ALTER TABLE source_connections ADD CONSTRAINT source_connections_provider_check
  CHECK (provider IN ('drive','hubspot','stripe','quickbooks','notion','gmail','outlook','salesforce','slack'));
ALTER TABLE source_oauth_states DROP CONSTRAINT source_oauth_states_provider_check;
ALTER TABLE source_oauth_states ADD CONSTRAINT source_oauth_states_provider_check
  CHECK (provider IN ('drive','hubspot','quickbooks','notion','gmail','outlook','salesforce','slack'));
ALTER TABLE source_connector_items DROP CONSTRAINT source_connector_items_provider_check;
ALTER TABLE source_connector_items ADD CONSTRAINT source_connector_items_provider_check
  CHECK (provider IN ('drive','hubspot','stripe','quickbooks','notion','gmail','outlook','salesforce','slack'));

CREATE TABLE connector_requests (
  id uuid PRIMARY KEY,
  brain text NOT NULL REFERENCES website_brains ON DELETE CASCADE,
  requester text NOT NULL,
  name text NOT NULL,
  name_key text NOT NULL,
  use_case text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by text,
  UNIQUE (brain, name_key)
);
CREATE INDEX connector_requests_pending ON connector_requests(created_at DESC) WHERE reviewed_at IS NULL;
