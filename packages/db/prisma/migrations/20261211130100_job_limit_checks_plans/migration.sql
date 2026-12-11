-- Add CHECK constraints requiring all copied job limits to be positive.
ALTER TABLE public.job_limits
  ADD CONSTRAINT job_limits_max_pdf_bytes_check CHECK (max_pdf_bytes > 0),
  ADD CONSTRAINT job_limits_max_text_bytes_check CHECK (max_text_bytes > 0),
  ADD CONSTRAINT job_limits_max_pdf_pages_check CHECK (max_pdf_pages > 0),
  ADD CONSTRAINT job_limits_max_translations_at_once_check CHECK (max_translations_at_once > 0);
