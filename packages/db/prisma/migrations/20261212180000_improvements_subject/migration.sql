-- Improvement records are keyed by a subject, not only by a unit: a string of a PDF run has no row in `units` and is
-- named by its text hash (`pdf-<hash>`). Existing rows keep their unit and get the unit's id as their subject; the
-- record stays unique per job and subject. A record with a unit still points at that unit.

ALTER TABLE improvements ADD COLUMN subject_id text;
UPDATE improvements SET subject_id = unit_id::text;
ALTER TABLE improvements ALTER COLUMN subject_id SET NOT NULL;
ALTER TABLE improvements DROP CONSTRAINT improvements_pkey;
ALTER TABLE improvements ALTER COLUMN unit_id DROP NOT NULL;
ALTER TABLE improvements ADD CONSTRAINT improvements_pkey PRIMARY KEY (job_id, subject_id);
ALTER TABLE improvements ADD CONSTRAINT improvements_subject_check CHECK (unit_id IS NULL OR subject_id = unit_id::text);
