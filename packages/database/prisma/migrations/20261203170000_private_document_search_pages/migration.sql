CREATE TABLE "document_search_pages" (
    "tenantId" TEXT NOT NULL REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "documentId" TEXT NOT NULL,
    "pageNumber" INTEGER NOT NULL CHECK ("pageNumber" > 0),
    "text" TEXT NOT NULL,
    CONSTRAINT "document_search_pages_pkey" PRIMARY KEY ("tenantId", "documentId", "pageNumber"),
    CONSTRAINT "document_search_pages_tenantId_documentId_fkey"
        FOREIGN KEY ("tenantId", "documentId") REFERENCES "document_attachments" ("tenantId", "id")
        ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE INDEX "document_search_pages_spanish_gin" ON "document_search_pages"
    USING GIN (to_tsvector('spanish'::regconfig, "text"));
