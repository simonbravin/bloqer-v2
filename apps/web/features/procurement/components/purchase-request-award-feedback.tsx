"use client";

import { Children, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleCheck } from "lucide-react";

// The matrix disappears on a full award. Keep its result on this request only,
// above both the refreshed order list and the (possibly unmounted) matrix.
const AwardContext = createContext<{
  created: string[];
  setCreated: (ids: string[]) => void;
} | null>(null);

export function PurchaseRequestAwardScope({ children }: { children: ReactNode }) {
  const [created, setCreated] = useState<string[]>([]);
  return <AwardContext.Provider value={{ created, setCreated }}>{children}</AwardContext.Provider>;
}

export function useAwardResult() {
  const scope = useContext(AwardContext);
  if (!scope) throw new Error("Missing purchase request award scope");
  return scope;
}

export function AwardedOrders({ orderIds, remaining, children }: {
  orderIds: string[];
  remaining: number;
  children: ReactNode;
}) {
  const { created } = useAwardResult();
  const heading = useRef<HTMLHeadingElement>(null);
  // Only reorder rows actually authorized and rendered by the refreshed request.
  // Never synthesize links from a mutation response.
  const rows = Children.toArray(children);
  const ids = new Set(created);
  const recent = rows.filter((_, index) => ids.has(orderIds[index]!));
  const ready = ids.size > 1 && recent.length === ids.size;
  useEffect(() => {
    if (!ready || !heading.current) return;
    heading.current.focus({ preventScroll: true });
    heading.current.scrollIntoView({ block: "start" });
  }, [created, ready]);

  if (!ready) return <ul className="divide-y">{children}</ul>;
  return (
    <>
      <div className="my-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
        <h2 ref={heading} tabIndex={-1} className="flex scroll-mt-28 items-start gap-2 font-semibold focus:outline-none">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          Se crearon {recent.length} órdenes en borrador
        </h2>
        <p className="mt-1 pl-6 text-sm">
          {remaining === 0 ? "Todos los ítems quedaron adjudicados." :
            remaining === 1 ? "Queda 1 ítem sin adjudicar." : `Quedan ${remaining} ítems sin adjudicar.`}
        </p>
      </div>
      <ul aria-label="Órdenes recién creadas" className="divide-y">{recent}</ul>
      {rows.length > recent.length && (
        <>
          <h3 className="border-t pt-3 font-medium">Órdenes anteriores</h3>
          <ul className="divide-y">{rows.filter((_, index) => !ids.has(orderIds[index]!))}</ul>
        </>
      )}
    </>
  );
}
