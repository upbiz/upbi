CREATE UNIQUE INDEX assistant_consent_brain_key ON assistant_consents(id,brain);
CREATE TABLE assistant_releases (
  consent_id text NOT NULL, brain text NOT NULL, record_id text NOT NULL,
  revision integer NOT NULL CHECK (revision >= 1),
  PRIMARY KEY(consent_id,record_id,revision),
  FOREIGN KEY(consent_id,brain) REFERENCES assistant_consents(id,brain) ON DELETE CASCADE,
  FOREIGN KEY(brain,record_id) REFERENCES knowledge(brain,id) ON DELETE CASCADE
);
