"use client";

import { useAiQuotaCooldown } from "@/lib/use-ai-quota-cooldown";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, FilePlus2, ShoppingCart, Sparkles } from "lucide-react";
import type { AiPresentation } from "@bloqer/ai";
import { aiPresentationSchema } from "@bloqer/ai";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useHasMounted } from "@/lib/media-query";
import { sanitizeAssistantPlainText, filterSafeAiLinks } from "@/features/bloqer-ai/lib/safe-ai-content";
import { BloqerAiPresentationView } from "@/features/bloqer-ai/components/bloqer-ai-presentation";
import { AI_CHAT_MAX_MESSAGE_CHARS, buildAiChatHistory } from "@/features/bloqer-ai/lib/chat-history";

import type { InvoiceChatIdentity, ProcurementOperation } from "@bloqer/services";
import { useInvoiceCaptureGuard } from "@/features/ap/lib/use-invoice-capture-guard";
import { procurementIntent } from "../lib/procurement-intent";
import { startsInvoiceCapture } from "../lib/invoice-intent";
import { useChatSessionGuard } from "../lib/use-chat-session-guard";

const ProcurementChat = dynamic(() => import("./procurement-chat").then(module => module.ProcurementChat),
  { loading: () => <p role="status" className="p-5 text-sm text-muted-foreground">Abriendo Compras…</p> });
const InvoiceChat = dynamic(() => import("./invoice-chat").then(module => module.InvoiceChat),
  { loading: () => <p role="status" className="p-5 text-sm text-muted-foreground">Preparando la carga…</p> });

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  status?: string;
  /** Trusted internal actions from tool `ui.links` (server-filtered). */
  links?: { label: string; href: string }[];
  presentation?: AiPresentation | null;
};

type BloqerAiChatProps = {
  chatIdentity: string;
  invoiceIdentity?: InvoiceChatIdentity;
  procurement?: Record<ProcurementOperation, boolean>;
  canSearchDocuments: boolean;
  enabled: boolean;
  currentProjectId?: string | null;
};

function suggestionsFor(pathname: string, hasProject: boolean): string[] {
  if (hasProject && /\/(compras|solicitudes-compra|ordenes-compra|recepciones)(?:\/|$)/.test(pathname)) {
    return ["¿Qué OC faltan recibir?", "¿Qué entregas se confirmaron?", "¿Qué solicitudes siguen enviadas a Compras?"];
  }
  if (hasProject || pathname.includes("/proyectos/")) {
    return [
      "¿Cómo viene esta obra?",
      "¿Qué tareas están atrasadas?",
      "¿Qué materiales faltan?",
      "¿Qué OC siguen pendientes?",
    ];
  }
  return [
    "¿Qué debería preocuparme hoy?",
    "¿Qué pagos vencen esta semana?",
    "¿Qué tengo pendiente de cobrar?",
    "¿Cómo creo una solicitud de compra?",
  ];
}

function projectIdFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/proyectos\/([0-9a-f-]{36})(?:\/|$)/i);
  return m?.[1] ?? null;
}

/**
 * If a turn was aborted before any assistant text, drop the empty assistant
 * and its preceding user message. Leaving orphan user turns yields consecutive
 * `user` messages and OpenAI rejects the next request.
 */
function withoutAbortedEmptyTurn(messages: ChatMessage[], assistantId: string): ChatMessage[] {
  const idx = messages.findIndex((m) => m.id === assistantId);
  if (idx < 0) return messages;
  const assistant = messages[idx]!;
  if (assistant.content.trim()) return messages;
  if (idx > 0 && messages[idx - 1]?.role === "user") {
    return [...messages.slice(0, idx - 1), ...messages.slice(idx + 1)];
  }
  return messages.filter((m) => m.id !== assistantId);
}

/** When the sheet closes mid-flight with an empty trailing assistant, drop that whole turn. */
function withoutTrailingEmptyTurn(messages: ChatMessage[]): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant" || last.content.trim()) return messages;
  if (messages.length >= 2 && messages[messages.length - 2]?.role === "user") {
    return messages.slice(0, -2);
  }
  return messages.slice(0, -1);
}

export function BloqerAiChat(props: BloqerAiChatProps) {
  const pathname = usePathname();
  const projectId = props.currentProjectId ?? projectIdFromPath(pathname);
  const router = useRouter();
  const [generation, setGeneration] = useState(0);
  const resetSession = useCallback(() => {
    // Clear the entire sheet even if the server returns the same layout key.
    setGeneration(value => value + 1);
    router.refresh();
  }, [router]);
  return <BloqerAiChatSession key={`${projectId ?? "company"}:${Boolean(props.invoiceIdentity)}:${JSON.stringify(props.procurement)}:${generation}`} {...props}
    currentProjectId={projectId} resetSession={resetSession} />;
}

function BloqerAiChatSession({ enabled, currentProjectId, canSearchDocuments, invoiceIdentity, procurement, chatIdentity,
  resetSession }: BloqerAiChatProps & { resetSession: () => void }) {
  const pathname = usePathname();
  const mounted = useHasMounted();
  const [open, setOpen] = useState(false);
  const [pickTarget, setPickTarget] = useState(false);
  const [invoice, setInvoice] = useState(false);
  const [invoiceDenied, setInvoiceDenied] = useState(false);
  const [purchase, setPurchase] = useState<{ kind: ProcurementOperation; text: string } | null>(null);
  const [purchaseDenied, setPurchaseDenied] = useState(false);
  const purchaseDirty = useRef(false);
  const markPurchase = useCallback((dirty: boolean) => { purchaseDirty.current = dirty; }, []);
  const close = useCallback(() => { purchaseDirty.current = false; setPurchase(null); setInvoice(false); setOpen(false); }, []);
  const leavePurchase = () => {
    if (purchaseDirty.current && !window.confirm("Vas a salir de Compras y perder los datos sin guardar. ¿Querés salir?")) return false;
    purchaseDirty.current = false;
    setPurchase(null);
    return true;
  };
  const guard = useInvoiceCaptureGuard(open && invoice, close);
  const quota = useAiQuotaCooldown();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [toolStatus, setToolStatus] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onDeny = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    resetSession();
  }, [resetSession]);
  const checking = useChatSessionGuard(messages.length > 0 || !!input, invoice || Boolean(purchase), onDeny);

  const resolvedProjectId = currentProjectId ?? projectIdFromPath(pathname);
  const suggestions = useMemo(
    () => suggestionsFor(pathname, Boolean(resolvedProjectId)),
    [pathname, resolvedProjectId],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, toolStatus, open]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      setBusy(false);
      setToolStatus(null);
      setMessages((prev) => withoutTrailingEmptyTurn(prev));
    }
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!enabled) return null;

  async function send(text: string) {
    if (checking) return;
    const trimmed = text.trim();
    const intent = procurementIntent(trimmed);
    setPurchaseDenied(false);
    if (intent && !abortRef.current) {
      setInvoiceDenied(false);
      if (procurement?.[intent]) {
        setInput("");
        setPurchase({ kind: intent, text: trimmed });
      } else setPurchaseDenied(true);
      return;
    }
    if (startsInvoiceCapture(trimmed) && !abortRef.current) {
      setInput("");
      setPickTarget(/\bfactura\s+\S/i.test(trimmed));
      if (invoiceIdentity) setInvoice(true);
      else setInvoiceDenied(true);
      return;
    }
    setInvoiceDenied(false);
    if (quota.isBlocked() || !trimmed || trimmed.length > AI_CHAT_MAX_MESSAGE_CHARS || abortRef.current) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setToolStatus(null);
    setInput("");
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
    };
    const assistantId = crypto.randomUUID();
    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: "assistant", content: "" },
    ]);

    try {
      const history = buildAiChatHistory([...messages, userMsg]);
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          messages: history,
          expectedIdentity: chatIdentity,
          currentRoute: pathname,
          currentProjectId: resolvedProjectId ?? undefined,
          isFirstAssistantTurn: !messages.some((m) => m.role === "assistant"),
        }),
      });
      if (ac.signal.aborted) return;
      if (res.type === "opaqueredirect" || [401, 403, 409].includes(res.status)) {
        onDeny();
        return;
      }
      if (!res.ok || !res.body || !res.headers.get("Content-Type")?.startsWith("text/event-stream")) {
        const err = await res.json().catch(() => ({ error: "No se pudo consultar a Bloqer AI." }));
        if (ac.signal.aborted) return;
        const msg = quota.onResponse(res, typeof err.error === "string" ? err.error : "Error al consultar el asistente.");
        if (res.status === 429 || res.status === 503) setInput(trimmed);
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: msg } : m)),
        );
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let eventName = "message";
      let terminal = false;

      while (true) {
        if (ac.signal.aborted) {
          await reader.cancel().catch(() => undefined);
          break;
        }
        const { done, value } = await reader.read();
        if (done || ac.signal.aborted) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n");
        buffer = parts.pop() ?? "";
        for (const line of parts) {
          if (line === "") {
            eventName = "message";
            continue;
          }
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          const raw = line.slice(5).trim();
          if (!raw) continue;
          let data: Record<string, unknown>;
          try {
            data = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (eventName === "text_delta" && typeof data.text === "string") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + data.text } : m,
              ),
            );
          } else if (eventName === "tool_start") {
            setToolStatus(typeof data.label === "string" ? data.label : "Consultando…");
          } else if (eventName === "tool_end") {
            setToolStatus(null);
            const safe = filterSafeAiLinks(
              Array.isArray(data.links) ? (data.links as { label?: unknown; href?: unknown }[]) : null,
            );
            if (safe.length) {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const merged = filterSafeAiLinks([...(m.links ?? []), ...safe]);
                  return { ...m, links: merged };
                }),
              );
            }
          } else if (eventName === "presentation") {
            const parsed = aiPresentationSchema.safeParse(data.presentation);
            if (parsed.success) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, presentation: parsed.data } : m,
                ),
              );
            }
          } else if (eventName === "error") {
            terminal = true;
            const msg = typeof data.message === "string" ? data.message : "Error del asistente";
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: m.content || msg }
                  : m,
              ),
            );
          } else if (eventName === "done") {
            terminal = true;
            const finalText =
              typeof data.assistantText === "string" ? data.assistantText.trim() : "";
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                // Prefer finalized text (fence stripped). Keep streaming content if done is empty.
                if (finalText) return { ...m, content: finalText };
                if (m.content.trim() || m.presentation) return m;
                return {
                  ...m,
                  content: "El asistente no devolvió una respuesta. Probá de nuevo.",
                };
              }),
            );
          }
        }
      }

      if (ac.signal.aborted) {
        setMessages((prev) => withoutAbortedEmptyTurn(prev, assistantId));
      } else if (!terminal) {
        throw new Error("Incomplete AI response stream");
      }
    } catch (err) {
      if (ac.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        setMessages((prev) => withoutAbortedEmptyTurn(prev, assistantId));
        return;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: [m.content, "No se pudo completar la consulta."].filter(Boolean).join("\n\n") }
            : m,
        ),
      );
    } finally {
      // Only the active request may clear busy — avoids races if a later send aborts this one.
      if (abortRef.current === ac) {
        abortRef.current = null;
        setBusy(false);
        setToolStatus(null);
      }
    }
  }

  return (
    <>
      <div aria-hidden="true" className="h-16 shrink-0" />
      <button
        type="button"
        disabled={!mounted}
        onClick={() => setOpen(true)}
        className={cn(
          "group fixed bottom-20 right-4 z-40 flex h-11 items-center overflow-hidden rounded-full bg-primary px-3 text-sm font-medium text-primary-foreground shadow-lg",
          "hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:bottom-6",
        )}
        aria-label="Preguntale a Bloqer"
      >
        <Sparkles aria-hidden="true" className="h-5 w-5 shrink-0" />
        <span
          aria-hidden="true"
          className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-[max-width,padding,opacity] duration-200 motion-reduce:transition-none group-focus-visible:max-w-48 group-focus-visible:pl-2 group-focus-visible:opacity-100 [@media(hover:hover)]:group-hover:max-w-48 [@media(hover:hover)]:group-hover:pl-2 [@media(hover:hover)]:group-hover:opacity-100"
        >
          Preguntale a Bloqer
        </span>
      </button>

      <Sheet open={open} onOpenChange={value => {
        if (value) setOpen(true);
        else if (purchase ? leavePurchase() : !invoice || guard.canClose()) close();
      }}>
        <SheetContent
          side="right"
          className={cn("flex w-full flex-col gap-0 p-0 max-sm:w-full", invoice || purchase ? "sm:max-w-2xl" : "sm:max-w-md")}
        >
          <SheetHeader className="border-b px-4 py-3 pr-12 text-left">
            <div>
              <SheetTitle className="flex items-center gap-2 text-base">
                {invoice || purchase ? <>
                  <Button type="button" variant="ghost" size="icon" aria-label="Volver al chat" onClick={() => { if (purchase) leavePurchase(); else if (guard.canClose()) setInvoice(false); }}>
                    <ArrowLeft className="size-4" />
                  </Button>
                  {purchase ? "Compras" : "Cargar factura"}
                </> : <><Sparkles className="h-4 w-4" /> Preguntale a Bloqer</>}
              </SheetTitle>
              <SheetDescription className="text-xs">
                {purchase ? "Revisá el destino y los renglones. Guardar el borrador requiere tu confirmación." :
                  invoice ? "Revisá el original antes de crear el borrador. No se emite ni se paga." :
                  "Consultá datos autorizados. El historial se reinicia al cambiar de obra o empresa."}
              </SheetDescription>
              {!invoice && !purchase && !checking && resolvedProjectId && canSearchDocuments && (
                <a className="mt-2 inline-block text-sm text-primary underline" href={`/proyectos/${resolvedProjectId}/documentos/buscar`}>
                  Consultar documentos de esta obra
                </a>
              )}
            </div>
          </SheetHeader>

          {purchase && procurement ? (
            <ProcurementChat identity={chatIdentity} permissions={procurement} start={purchase} currentProjectId={resolvedProjectId}
              onDirty={markPurchase} onDeny={onDeny} onNavigate={close} />
          ) : invoice && invoiceIdentity ? (
            <InvoiceChat identity={invoiceIdentity} currentProjectId={pickTarget ? null : resolvedProjectId}
              onFileChange={guard.onFileChange} onNavigate={close} onDeny={onDeny} />
          ) : checking ? (
            <p role="status" className="p-5 text-sm text-muted-foreground">Verificando el acceso al historial. Necesitás conexión para continuar.</p>
          ) : <div className="flex min-h-0 flex-1 flex-col">
            <div role="log" aria-live="polite" aria-relevant="additions text" className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {messages.length === 0 ? (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Sugerencias:</p>
                  <div className="flex flex-col gap-2">
                    {suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="rounded-md border px-3 py-2 text-left text-sm hover:bg-muted"
                        disabled={busy || quota.blocked}
                        onClick={() => void send(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    "max-w-[95%] space-y-2 rounded-lg px-3 py-2 text-sm",
                    m.role === "user"
                      ? "ml-auto bg-primary text-primary-foreground"
                      : "bg-muted text-foreground",
                  )}
                >
                  {m.role === "assistant" && m.presentation ? (
                    <BloqerAiPresentationView
                      presentation={m.presentation}
                      onNavigate={() => setOpen(false)}
                      onFollowUp={(q) => void send(q)}
                      followUpDisabled={busy || quota.blocked}
                    />
                  ) : (
                    <div className="whitespace-pre-wrap">
                      {sanitizeAssistantPlainText(
                        m.content || (busy && m.role === "assistant" ? "…" : ""),
                      )}
                    </div>
                  )}
                  {m.role === "assistant" && !m.presentation && m.links?.length ? (
                    <div
                      data-testid="bloqer-ai-links"
                      className="flex flex-wrap gap-1.5 pt-0.5"
                    >
                      {m.links.map((link) => (
                        <Link
                          key={link.href}
                          href={link.href}
                          onClick={() => setOpen(false)}
                          className="inline-flex items-center rounded-md border border-border/80 bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-accent"
                        >
                          {link.label}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              {toolStatus ? (
                <p data-testid="bloqer-ai-tool-status" className="text-xs text-muted-foreground">
                  {toolStatus}
                </p>
              ) : null}
              <div ref={bottomRef} />
            </div>

            <div className="border-t p-3">
              {(invoiceIdentity || procurement) && <div className="mb-3 flex flex-wrap gap-2">
                {invoiceIdentity && <Button type="button" variant="outline" className="min-h-11 flex-1 gap-2" disabled={busy}
                  onClick={() => { setPickTarget(false); setInvoice(true); }}><FilePlus2 className="size-4" />Cargar factura</Button>}
                {procurement && <Button type="button" variant="outline" className="min-h-11 flex-1 gap-2" disabled={busy}
                  onClick={() => setPurchase({ kind: procurement.request ? "request" : "receipt", text: "" })}>
                  <ShoppingCart className="size-4" />Compras</Button>}
              </div>}
              {purchaseDenied && <p className="mb-2 text-sm" role="status">Esta operación de Compras no está disponible para tu cuenta.</p>}
              {invoiceDenied && <p className="mb-2 text-sm" role="status">No tenés permiso para cargar facturas.</p>}
              <p className="mb-2 text-xs text-muted-foreground">
                También podés abrir el{" "}
                <Link href="/ayuda" className="underline underline-offset-2">
                  centro de ayuda
                </Link>
                .
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void send(input);
                }}
              >
                <div className="flex gap-2">
                  <input
                    data-testid="bloqer-ai-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    maxLength={AI_CHAT_MAX_MESSAGE_CHARS}
                    aria-label="Pregunta para Bloqer AI"
                    placeholder="Preguntale algo a Bloqer…"
                    className="flex-1 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    disabled={busy}
                  />
                  <Button type="submit" data-testid="bloqer-ai-send" disabled={quota.blocked || busy || !input.trim()}>
                    Enviar
                  </Button>
                </div>
              </form>
            </div>
          </div>}
        </SheetContent>
      </Sheet>
    </>
  );
}
