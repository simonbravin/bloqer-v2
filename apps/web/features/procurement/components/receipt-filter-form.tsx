"use client";

import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";

/** Preserve the submitter's status and any typed search when filtering without a full document reload. */
export function ReceiptFilterForm({ path, children }: { path: string; children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <form
      role="search"
      action={path}
      method="get"
      className="space-y-3"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
        const params = new URLSearchParams();
        for (const key of ["search", "status", "view"]) {
          const value = data.get(key);
          if (typeof value === "string" && value.trim()) params.set(key, value.trim());
        }
        startTransition(() => router.replace(params.size ? `${path}?${params}` : path, { scroll: false }));
      }}
    >
      {children}
      {pending && (
        <span role="status" className="sr-only">
          Buscando recepciones…
        </span>
      )}
    </form>
  );
}
