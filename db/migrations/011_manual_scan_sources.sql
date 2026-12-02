-- The revision-one creation evidence identifies private, manually created workspaces.
-- Keep their scan history and source URL. The public domain directory uses site_key.
UPDATE website_brains AS w
SET site_key = NULL
FROM record_history AS h
JOIN sources AS s ON s.brain = h.brain AND s.id = h.source_id
WHERE w.site_key IS NOT NULL
  AND h.brain = w.brain AND h.record_id = w.brain AND h.revision = 1
  AND h.reviewer = 'Workspace owner' AND s.label = 'Manual entry';
