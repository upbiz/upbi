ALTER TABLE source_connections DROP CONSTRAINT source_connections_provider_check;
ALTER TABLE source_connections ADD CONSTRAINT source_connections_provider_check
  CHECK (provider IN ('drive','hubspot','stripe','quickbooks','notion','gmail','outlook','salesforce','slack','teams'));
ALTER TABLE source_oauth_states DROP CONSTRAINT source_oauth_states_provider_check;
ALTER TABLE source_oauth_states ADD CONSTRAINT source_oauth_states_provider_check
  CHECK (provider IN ('drive','hubspot','quickbooks','notion','gmail','outlook','salesforce','slack','teams'));
ALTER TABLE source_connector_items DROP CONSTRAINT source_connector_items_provider_check;
ALTER TABLE source_connector_items ADD CONSTRAINT source_connector_items_provider_check
  CHECK (provider IN ('drive','hubspot','stripe','quickbooks','notion','gmail','outlook','salesforce','slack','teams'));
