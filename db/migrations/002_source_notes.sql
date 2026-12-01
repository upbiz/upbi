CREATE TABLE record_notes (
  brain text NOT NULL, record_id text NOT NULL, source_id text NOT NULL,
  PRIMARY KEY(brain,record_id,source_id), FOREIGN KEY(brain,record_id) REFERENCES knowledge,
  FOREIGN KEY(brain,source_id) REFERENCES sources
);
