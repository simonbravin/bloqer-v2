BEGIN;

ALTER TYPE "LinkedEntityType" ADD VALUE 'JOBSITE_OBSERVATION';

CREATE TABLE "jobsite_observations" (
    "id" TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "assigneeUserId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolutionNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedByUserId" TEXT,

    CONSTRAINT "jobsite_observations_description_check" CHECK (btrim("description") <> ''),
    CONSTRAINT "jobsite_observations_closure_check" CHECK (("closedAt" IS NULL) = ("closedByUserId" IS NULL)),
    FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("assigneeUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("createdByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("closedByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "jobsite_observations_project_list_idx"
    ON "jobsite_observations" ("tenantId", "projectId", "companyId", "createdAt");

COMMIT;
