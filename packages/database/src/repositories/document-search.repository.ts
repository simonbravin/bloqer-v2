import { prisma } from "../client";

export type RankedDocumentPage = { documentId: string; pageNumber: number; excerpt: string };

/** Only IDs already authorized for this request can contribute text or ranking. */
export async function rankDocumentSearchPages(
  tenantId: string, projectId: string, documentIds: string[], query: string, includeArchived: boolean,
): Promise<RankedDocumentPage[]> {
  if (!documentIds.length) return [];
  return prisma.$queryRaw<RankedDocumentPage[]>`
    WITH words AS (
      SELECT unnest(tsvector_to_array(to_tsvector('spanish', ${query}::text))) AS word
    ), terms AS (
      SELECT string_agg(quote_literal(word), ' | ')::tsquery AS any_word,
             plainto_tsquery('spanish', ${query}::text) AS all_words FROM words
    ), ranked AS (
      SELECT p."documentId", p."pageNumber", p."text", terms.any_word,
             (to_tsvector('spanish', p."text") @@ terms.all_words) AS complete_match,
             ts_rank_cd(to_tsvector('spanish', p."text"), terms.any_word, 32) AS rank,
             d."createdAt"
        FROM "document_search_pages" p
        JOIN "document_attachments" d ON d.id = p."documentId" AND d."tenantId" = p."tenantId"
        CROSS JOIN terms
       WHERE p."tenantId" = ${tenantId} AND d."projectId" = ${projectId}
         AND p."documentId" = ANY(${documentIds}::text[])
         AND (d.status = 'ACTIVE' OR (${includeArchived} AND d.status = 'ARCHIVED'))
         AND d."storageProvider" = 'R2' AND d."mimeType" = 'application/pdf'
         AND to_tsvector('spanish', p."text") @@ terms.any_word
       ORDER BY complete_match DESC, rank DESC, d."createdAt" DESC, p."documentId", p."pageNumber"
       LIMIT 20
    )
    SELECT "documentId", "pageNumber",
           ts_headline('spanish', "text", any_word,
             'StartSel="", StopSel="", MinWords=16, MaxWords=55, MaxFragments=1') AS excerpt
      FROM ranked
     ORDER BY complete_match DESC, rank DESC, "createdAt" DESC, "documentId", "pageNumber"
  `;
}
