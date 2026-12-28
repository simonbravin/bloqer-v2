-- Preserve historical projects. Resolve their source from published sheets and
-- issued certificates. A pre-existing draft must never select a source.
CREATE TYPE "CertificationMode" AS ENUM ('BLOQER', 'OFFICIAL');
ALTER TABLE "projects" ADD COLUMN "certificationMode" "CertificationMode";
