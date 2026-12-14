-- Translation stage: where a unit keeps its result, whether it kept its source text, and the stored output of a document.
-- The application role already has full access to units and documents, so no grant changes.

ALTER TABLE units
  -- the assembled text of the unit in the target language; NULL until the unit is translated
  ADD COLUMN result_text text,
  -- set when the engine answer was refused and the source text was kept
  ADD COLUMN flag text;

ALTER TABLE units
  ADD CONSTRAINT units_flag_check CHECK (flag IS NULL OR flag IN ('kept_source'));

ALTER TABLE documents
  -- the file store key of the finished output; the job names its output only through this column
  ADD COLUMN output_key text;
