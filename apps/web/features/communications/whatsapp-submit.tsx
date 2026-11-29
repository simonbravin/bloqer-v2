"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

export function WhatsAppSubmit({ children, disabled = false, destructive = false }: { children: React.ReactNode; disabled?: boolean; destructive?: boolean }) {
  const { pending } = useFormStatus();
  return <Button type="submit" disabled={disabled || pending} variant={destructive ? "destructive" : "outline"}>{pending ? "Procesando…" : children}</Button>;
}
