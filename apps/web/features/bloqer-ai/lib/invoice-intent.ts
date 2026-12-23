// Navigates to a form only. Messages, model replies and project names never supply authority.
export function startsInvoiceCapture(text: string) {
  const normalized = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  if (/^(?:¿\s*)?(?:como|donde|cuando|por que|no|cuanto|quien)\b/.test(normalized) ||
      /\b(?:venta|cliente|emitida|cobrar|anular|cancelar|pagar|no)\b/.test(normalized)) return false;
  return /^(?:¿\s*)?(?:hola[, ]+)?(?:por favor[, ]+)?(?:(?:quiero|necesito|podes|podrias|vamos a|me podes|me podrias)\s+)?(?:(?:carg(?:a|ar|ame|arme|amos)|registr(?:a|ar|ame|arme)|sub(?:i|ir|ime)|ingres(?:a|ar|ame)|lee(?:r|me)?|adjunt(?:a|ar|ame))\s+(?:(?:una|la|esta|mi|otra)\s+)?|nueva\s+)factura\b/.test(normalized);
}
