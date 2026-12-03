import { ExternalLink } from "lucide-react";
import { DocumentInlineImagePreview } from "@/features/documents/components/document-inline-image-preview";
import { canInlineImagePreview, documentDownloadHref } from "@/features/documents/lib/document-file-utils";

type Props = {
  note: string | null;
  files: { id: string; originalFileName: string; mimeType: string }[];
};

export function ObservationEvidence({ note, files }: Props) {
  return (
    <section aria-labelledby="resolution-evidence" className="space-y-3">
      <h2 id="resolution-evidence" className="text-lg font-semibold">Evidencia de resolución</h2>
      {note && <p className="whitespace-pre-wrap break-words">{note}</p>}
      {files.length > 0 && (
        <ul className="space-y-2">
          {files.map(file => (
            <li key={file.id}>
              {canInlineImagePreview(file.mimeType, file.originalFileName) &&
                <DocumentInlineImagePreview documentId={file.id} originalFileName={file.originalFileName} />}
              <a className="inline-flex min-h-11 items-center gap-2 break-all font-medium text-primary underline underline-offset-4"
                href={documentDownloadHref(file.id, "inline")}
                target="_blank" rel="noreferrer">
                {file.originalFileName}
                <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
                <span className="sr-only"> (abrir original en otra pestaña)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {files.length === 0 && <p className="text-sm text-muted-foreground">Todavía no se adjuntó una foto o un PDF.</p>}
    </section>
  );
}
