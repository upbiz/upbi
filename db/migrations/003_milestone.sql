CREATE TABLE card_presentation (
  brain text NOT NULL, record_id text NOT NULL,
  title text NOT NULL, collection text NOT NULL,
  PRIMARY KEY (brain,record_id), FOREIGN KEY (brain,record_id) REFERENCES knowledge
);

CREATE TABLE size_migrations (
  brain text NOT NULL, predecessor text NOT NULL, successor text,
  review_reason text, migrated_at timestamptz NOT NULL, legacy_end timestamptz NOT NULL,
  PRIMARY KEY (brain,predecessor), UNIQUE (brain,successor),
  FOREIGN KEY (brain,predecessor) REFERENCES knowledge,
  FOREIGN KEY (brain,successor) REFERENCES knowledge,
  CHECK ((successor IS NULL) = (review_reason IS NOT NULL))
);
CREATE INDEX history_by_knowledge_time ON record_history(brain,record_id,recorded_at DESC);

CREATE TABLE demo_orders (
  brain text PRIMARY KEY REFERENCES brains, guest_count integer NOT NULL,
  pickup_at timestamptz NOT NULL
);
INSERT INTO demo_orders
SELECT id,CASE name WHEN 'Juniper Bakeshop' THEN 8 ELSE 10 END,
  CASE name WHEN 'Juniper Bakeshop' THEN '2026-12-02T12:45:00Z'::timestamptz ELSE '2026-12-02T13:45:00Z'::timestamptz END
FROM brains WHERE name IN ('Daybreak Coffee','Juniper Bakeshop');

-- Old demo workspaces had only the policy's first revision in the audit trail.
INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer,recorded_at)
SELECT k.brain,k.id,1,k.data->'text',k.source_id,'Owner',b.created_at
FROM knowledge k JOIN brains b ON b.id=k.brain
WHERE k.type='Audience' AND k.revision=1
ON CONFLICT DO NOTHING;
