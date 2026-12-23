"use client";

import { ArrowRight, PackagePlus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { listReceiptOrderOptions } from "@bloqer/services";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type Props = {
  projectId: string;
  defaultOpen?: boolean;
  orders: Awaited<ReturnType<typeof listReceiptOrderOptions>>;
};

function normalize(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function ReceiptOrderPicker({ projectId, orders, defaultOpen = false }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const search = normalize(query);
  const matches = search
    ? orders.filter((order) =>
        normalize([order.code, order.supplierName, order.companyName].join(" ")).includes(search),
      )
    : orders;
  const base = `/proyectos/${projectId}`;
  return (
    <Dialog defaultOpen={defaultOpen} onOpenChange={open => {
      setQuery("");
      if (!open && defaultOpen) {
        const next = new URL(window.location.href);
        next.searchParams.delete("create");
        router.replace(next.pathname + next.search + next.hash, { scroll: false });
      }
    }}>
      <DialogTrigger asChild>
        <Button className="min-h-11 sm:min-h-10">
          <PackagePlus aria-hidden className="size-4" />
          Nueva recepción
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-xl flex-col gap-3 p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Elegí la orden de compra</DialogTitle>
          <DialogDescription>
            {orders.length === 0
              ? "No hay órdenes pendientes de entrega en esta obra."
              : "Si ya empezaste a recibir una entrega, podés retomar el borrador."}
          </DialogDescription>
        </DialogHeader>
        {orders.length > 0 ? (
          <>
            <div className="relative">
              <Search className="absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Buscar orden por código, proveedor o empresa"
                placeholder={orders.some((order) => order.companyName) ? "OC, proveedor o empresa" : "OC o proveedor"}
                className="h-11 pl-9 sm:h-10"
              />
            </div>
            <p role="status" className="text-xs text-muted-foreground">
              {matches.length === 0
                ? "No encontramos esa orden. Probá con otro código o proveedor."
                : matches.length === 1
                  ? "1 orden por recibir"
                  : `${matches.length} órdenes por recibir`}
            </p>
            <ul className="min-h-0 divide-y overflow-y-auto overscroll-contain rounded-lg border">
              {matches.map((order) => (
                <li key={order.id}>
                  <Link
                    prefetch={false}
                    href={
                      order.draftId
                        ? `${base}/recepciones/${order.draftId}`
                        : `${base}/ordenes-compra/${order.id}/recepciones/nueva`
                    }
                    className="flex items-center justify-between gap-2 px-3 py-3 text-sm hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="block font-semibold">
                        {order.code}{" "}
                        {order.partial && (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">Entrega parcial</span>
                        )}
                      </span>
                      <span className="block">{order.supplierName}</span>
                      {order.companyName && (
                        <span className="block text-xs text-muted-foreground">{order.companyName}</span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
                      {order.draftId ? "Retomar borrador" : "Recibir"}
                      <ArrowRight className="size-4" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <Button asChild variant="outline">
            <Link href={`${base}/ordenes-compra`}>Ver órdenes de compra</Link>
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
