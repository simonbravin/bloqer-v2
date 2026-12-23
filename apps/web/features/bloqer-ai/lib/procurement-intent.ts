/** Navigation only. Company, project, line and warehouse IDs never come from a message. */
export function procurementIntent(text: string) {
  const normalized = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  if (/^(?:¿\s*)?(?:como|donde|cuando|quien|cuanto|por que|no)\b/.test(normalized) ||
      /\b(?:anul\w*|cancel\w*|aprob\w*|confirm\w*|enviar|emitir|pagar|no)\b/.test(normalized)) return null;
  const match = normalized.match(/^(?:¿\s*)?(?:hola[, ]+)?(?:por favor[, ]+)?(?:(?:quiero|necesito|podes|podrias|me podes|me podrias|vamos a)\s+)?(?:nuev[ao]\s+|(?:crea(?:r|me|rme)?|arma(?:r|me|rme)?|prepara(?:r|me|rme)?|hace(?:r|me|rme)?|carga(?:r|me|rme)?|registra(?:r|me|rme)?)\s+(?:(?:una?|la|el|otra?)\s+)?(?:nuev[ao]\s+)?)(solicitud(?: de compra)?|sc|pedido de (?:compra|materiales)|recepcion|remito)\b/);
  if (match) return /^(recepcion|remito)$/.test(match[1]!) ? "receipt" : "request";
  if (/^(?:recibi|recibimos|llego|llegaron)\b.*\boc\s*[-#]?\s*\d+\b/.test(normalized)) return "receipt";
  return null;
}

export function singleOrderNumber(text: string) {
  const matches = [...text.matchAll(/\bOC\s*[-#]?\s*0*(\d{1,10})\b/gi)];
  return matches.length === 1 ? Number(matches[0]![1]) : null;
}
