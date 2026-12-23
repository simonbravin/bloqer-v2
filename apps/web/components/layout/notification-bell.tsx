"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { markNotificationReadAction } from "@/app/(app)/notificaciones/actions";
import { safeActionHref } from "@/lib/safe-action-href";
import { jobsiteLogoutChannel } from "@/lib/jobsite-draft-session";
import { notificationApprovalActionLabel } from "@/lib/notification-approval-action-label";
import { cn } from "@/lib/utils";

const POLL_MS = 30_000;

type BellItem = {
  id: string;
  title: string;
  body: string;
  severity: string;
  status: string;
  createdAt: string;
  actionUrl: string | null;
  approvalAction?: { canApprove: boolean; summary: string; actionLabel: string | null };
};

type BellSnapshot = {
  unreadCount: number;
  items: BellItem[];
};

function formatRelative(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function NotificationBell({ identity, initialUnreadCount = 0 }: { identity: string; initialUnreadCount?: number }) {
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [items, setItems] = useState<BellItem[]>([]);
  const [feedStatus, setFeedStatus] = useState<"loading" | "ready" | "error" | "retrying">("loading");
  const [open, setOpen] = useState(false);
  const mountedRef = useRef(true);
  const fetchGenRef = useRef(0);
  const selectionRef = useRef(0);
  const rejectedRef = useRef(false);
  const retryItemRef = useRef<HTMLDivElement>(null);
  const inboxLinkRef = useRef<HTMLAnchorElement>(null);

  const invalidatePending = useCallback(() => {
    ++fetchGenRef.current;
    ++selectionRef.current;
  }, []);

  const clearPrivateFeed = useCallback(() => {
    invalidatePending();
    rejectedRef.current = true;
    setUnreadCount(0);
    setItems([]);
    setFeedStatus("error");
  }, [invalidatePending]);

  const refresh = useCallback(async () => {
    const gen = ++fetchGenRef.current;
    try {
      const res = await fetch("/api/notifications/bell", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "x-bloqer-notification-scope": identity },
        redirect: "manual",
      });
      if (!mountedRef.current || gen !== fetchGenRef.current) return;
      if (res.type === "opaqueredirect" || res.redirected || [401, 403, 404, 409].includes(res.status)) {
        clearPrivateFeed();
        return;
      }
      if (!res.ok) throw new Error("notification feed unavailable");
      const data = (await res.json()) as BellSnapshot;
      if (!mountedRef.current || gen !== fetchGenRef.current) return;
      rejectedRef.current = false;
      const current = Array.isArray(data.items) ? data.items : [];
      setUnreadCount(typeof data.unreadCount === "number" ? data.unreadCount : 0);
      setItems(current);
      if (document.activeElement === retryItemRef.current) inboxLinkRef.current?.focus();
      setFeedStatus("ready");
      return current;
    } catch {
      if (mountedRef.current && gen === fetchGenRef.current) setFeedStatus("error");
    }
  }, [clearPrivateFeed, identity]);

  useEffect(() => {
    if (!rejectedRef.current) setUnreadCount(initialUnreadCount);
  }, [initialUnreadCount]);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();

    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (timer) return;
      timer = setInterval(() => {
        if (document.visibilityState === "visible") void refresh();
      }, POLL_MS);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        start();
      } else {
        stop();
      }
    };

    // Inbox form actions revalidate the layout badge; also resync dropdown items.
    const onFocus = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(jobsiteLogoutChannel);
      channel.onmessage = event => { if (event.data === "logout") clearPrivateFeed(); };
    } catch { /* The server also checks the active identity on every refresh. */ }
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      mountedRef.current = false;
      invalidatePending();
      channel?.close();
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh, clearPrivateFeed, invalidatePending]);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setItems([]);
      setFeedStatus("loading");
      void refresh();
    }
  };

  const onItemSelect = async (item: BellItem) => {
    const selection = ++selectionRef.current;
    const stillCurrent = () => mountedRef.current && selection === selectionRef.current;
    setOpen(false);
    if (item.status === "UNREAD") {
      try {
        const result = await markNotificationReadAction(item.id);
        if (!stillCurrent()) return;
        if (!result?.ok) {
          clearPrivateFeed();
          return;
        }
      } catch (error) {
        if (!stillCurrent()) return;
        if (error && typeof error === "object" && "status" in error && [401, 403, 404, 409].includes(Number(error.status))) {
          clearPrivateFeed();
          return;
        }
        // A transport failure marking read is not a denial. Verify the current destination below.
      }
    }
    // A newer response can remove a document link while retaining the payment notice.
    const current = (await refresh())?.find(row => row.id === item.id);
    if (!stillCurrent() || !current) return;
    router.push(safeActionHref(current.actionUrl) ?? `/notificaciones#aviso-${encodeURIComponent(current.id)}`);
  };

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
          title={
            unreadCount > 0
              ? `Notificaciones (${unreadCount} sin leer)`
              : "Notificaciones"
          }
          aria-label={
            unreadCount > 0
              ? `Notificaciones, ${unreadCount} sin leer`
              : "Notificaciones"
          }
        >
          <Bell className="h-4 w-4" aria-hidden />
          {unreadCount > 0 ? (
            <Badge
              variant="destructive"
              className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center px-1 text-[10px] font-semibold leading-none tabular-nums"
              aria-hidden
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </Badge>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-[22rem] max-w-[calc(100vw-1rem)] p-0 sm:w-96">
        <DropdownMenuLabel className="px-3 py-2.5 text-sm font-semibold">
          Notificaciones
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="m-0" />
        {feedStatus === "loading" ? (
          <p role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">
            Cargando notificaciones…
          </p>
        ) : null}
        {feedStatus === "error" || feedStatus === "retrying" ? (
          <div className="px-2 py-1">
            <p role="status" className="px-1 py-2 text-sm text-muted-foreground">
              {feedStatus === "retrying" ? "Cargando notificaciones…" : "No se pudieron cargar las notificaciones."}
            </p>
            <DropdownMenuItem
              ref={retryItemRef}
              onSelect={(event) => {
                event.preventDefault();
                if (feedStatus === "retrying") return;
                setFeedStatus("retrying");
                void refresh();
              }}
            >
              Reintentar
            </DropdownMenuItem>
          </div>
        ) : null}
        {feedStatus === "ready" && items.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            No hay notificaciones recientes
          </p>
        ) : null}
        {items.length > 0 ? (
          <ul className="max-h-[22rem] overflow-y-auto py-1">
            {items.map((n) => {
              const unread = n.status === "UNREAD";
              return (
                <li key={n.id}>
                  <DropdownMenuItem
                    className={cn(
                      "cursor-pointer items-start gap-2 rounded-none px-3 py-2.5 focus:bg-accent",
                      unread && "bg-primary/5 dark:bg-primary/10",
                    )}
                    onSelect={(e) => {
                      e.preventDefault();
                      void onItemSelect(n);
                    }}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p
                        className={cn(
                          "truncate text-sm leading-snug",
                          unread ? "font-semibold text-foreground" : "font-medium text-muted-foreground",
                        )}
                      >
                        {n.approvalAction ? `Estado actual: ${n.approvalAction.summary}` : n.title}
                      </p>
                      {n.approvalAction && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">Aviso recibido: {n.title}</p>
                      )}
                      <p className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{n.body}</p>
                      {!safeActionHref(n.actionUrl) && (
                        <p className="text-xs font-medium text-primary">Ver aviso completo</p>
                      )}
                      <p className="text-[11px] text-muted-foreground">{formatRelative(n.createdAt)}</p>
                      {n.approvalAction?.actionLabel && n.actionUrl && (
                        <p className="text-xs font-medium text-primary">{notificationApprovalActionLabel(n.approvalAction)}</p>
                      )}
                    </div>
                    {unread ? (
                      <span
                        className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary"
                        aria-hidden
                      />
                    ) : null}
                  </DropdownMenuItem>
                </li>
              );
            })}
          </ul>
        ) : null}
        <DropdownMenuSeparator className="m-0" />
        <div className="p-1">
          <DropdownMenuItem asChild className="justify-center rounded-md text-sm font-medium">
            <Link ref={inboxLinkRef} href="/notificaciones">Ver todas</Link>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
