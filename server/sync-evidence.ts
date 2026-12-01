// Re-evaluate the current release before exporting even a previously selected source.
export const eligibleEvidence = `s.active AND NOT EXISTS(SELECT 1 FROM record_notes n WHERE n.brain=s.brain AND n.source_id=s.id)
 AND (EXISTS(SELECT 1 FROM knowledge k WHERE k.brain=s.brain AND k.source_id=s.id AND k.approved AND k.visibility='grantable')
 OR EXISTS(SELECT 1 FROM website_findings f JOIN knowledge k ON k.brain=f.brain AND k.id=f.record_id
 WHERE f.brain=s.brain AND f.source_id=s.id AND f.status='accepted' AND k.approved AND k.visibility='grantable' AND k.source_id=s.id)
 OR EXISTS(SELECT 1 FROM work_items i WHERE i.brain=s.brain AND i.visibility='company' AND NOT i.retired AND s.id=ANY(i.source_refs)))`;
