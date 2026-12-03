BEGIN;

ALTER TYPE "NotificationType" ADD VALUE 'RFI_OVERDUE';
ALTER TYPE "LinkedEntityType" ADD VALUE 'RFI';
CREATE TYPE "RfiStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'ANSWERED', 'CLOSED', 'CANCELLED');
ALTER TABLE "projects" ADD COLUMN "rfiResponseDays" INTEGER,
    ADD CONSTRAINT "projects_rfi_response_days_check" CHECK ("rfiResponseDays" IS NULL OR "rfiResponseDays" >= 0);
CREATE UNIQUE INDEX "contacts_tenantId_id_key" ON "contacts" ("tenantId", "id");

CREATE TABLE "rfis" (
    "id" TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "raisedToUserId" TEXT,
    "raisedToContactId" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" TEXT,
    "response" TEXT,
    "closureWithoutResponseReason" TEXT,
    "status" "RfiStatus" NOT NULL DEFAULT 'DRAFT',
    "dueDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rfis_content_check" CHECK (btrim("subject") <> '' AND btrim("description") <> ''),
    CONSTRAINT "rfis_recipient_check" CHECK (num_nonnulls("raisedToUserId", "raisedToContactId") = 1),
    CONSTRAINT "rfis_due_date_check" CHECK (CASE WHEN "status" = 'DRAFT' THEN "dueDate" IS NULL
      WHEN "status" = 'CANCELLED' THEN TRUE ELSE "dueDate" IS NOT NULL END),
    CONSTRAINT "rfis_resolution_check" CHECK (
      ("response" IS NULL OR btrim("response") <> '') AND
      ("closureWithoutResponseReason" IS NULL OR btrim("closureWithoutResponseReason") <> '') AND
      CASE WHEN "status" = 'CLOSED' THEN num_nonnulls("response", "closureWithoutResponseReason") = 1
        WHEN "status" = 'ANSWERED' THEN "response" IS NOT NULL AND "closureWithoutResponseReason" IS NULL
        ELSE "response" IS NULL AND "closureWithoutResponseReason" IS NULL END
    ),
    FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("tenantId", "companyId") REFERENCES "companies"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("tenantId", "projectId") REFERENCES "projects"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("raisedByUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("raisedToUserId", "tenantId") REFERENCES "user_memberships"("userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("tenantId", "raisedToContactId") REFERENCES "contacts"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "rfis_project_list_idx" ON "rfis" ("tenantId", "projectId", "companyId", "createdAt");
CREATE INDEX "rfis_due_date_idx" ON "rfis" ("tenantId", "status", "dueDate", "id");

COMMIT;
