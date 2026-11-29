import type { HelpArticle } from "../types";

export const WHATSAPP_ARTICLES: HelpArticle[] = [{
  slug: "configurar-whatsapp-empresa",
  title: "Preparar WhatsApp de la empresa",
  summary: "Conectar el número propio, registrar consentimiento y bajas, y revisar el historial. Las OC se envían con revisión explícita desde su ficha; los avisos automáticos siguen pendientes.",
  intents: ["configurar-empresa", "notificaciones"], modules: ["configuracion", "compras"], level: "company",
  typicalRoles: ["Propietario", "Administrador"], permissionHint: "Requiere Propietario o Administrador vigente. Si administrás varias empresas, elegí una empresa activa autorizada.",
  where: { menu: "Configuración → WhatsApp" }, hrefs: [{ kind: "company", path: "/configuracion/whatsapp" }],
  steps: [
    "Entrá a Configuración → WhatsApp. Si administrás varias empresas, elegí Empresa → Ver empresa. La selección se conserva en las acciones y páginas. Sin número podés consultar el estado; no se activa ningún envío.",
    "Cuando la plataforma esté preparada y el número esté conectado en Meta, abrí Configurar conexión administrada. Completá ID de cuenta, ID del número y credencial; elegí Verificar y conectar.",
    "Para renovar la credencial de la misma conexión usá Rotar credencial → Verificar y rotar. El secreto no vuelve a mostrarse.",
    "En Consentimiento y bajas elegí proveedor o miembro, confirmá su teléfono internacional y describí la autorización. Registrar consentimiento no envía mensajes. Cambiar el destino requiere registrar un nuevo consentimiento.",
    "Si el destinatario pide la baja, usá Registrar baja. Para encontrar registros antiguos usá Más consentimientos / Consentimientos anteriores: se muestran de a 50 sin ocultar definitivamente los anteriores. No se interpreta automáticamente el texto de una respuesta en esta etapa.",
    "Revisar estados pendientes recupera intentos vencidos y asocia estados conservados en lotes de 100. Si aparece Continuar revisión de estados, seguí hasta Recorrido completo; los eventos sin correspondencia no bloquean los siguientes. Reiniciar revisión vuelve al inicio. No reenvía mensajes. Desconectar número elimina la credencial y conserva el historial.",
  ],
  effects: ["Aislamiento por empresa, trazabilidad de consentimiento e historial de entrega independiente del estado de la OC."],
  pitfalls: ["El envío individual se confirma desde WhatsApp y seguimiento en la OC. Los avisos automáticos todavía no están habilitados. Compartir el PDF manualmente sigue disponible.", "Aceptado por Meta no significa entregado; leído no aprueba ni confirma la compra. Un resultado incierto necesita revisión, no reenvío.", "Conectar no registra el número en Meta ni aprueba plantillas. El piloto real requiere cuenta, número, credenciales, plantillas y destinatarios autorizados.", "Un número desconectado conserva su identidad histórica; reutilizarlo requiere revisión técnica. La baja debe atenderse por un canal operativo acordado con el destinatario."],
  relatedSlugs: ["orden-de-compra-y-afectar-edt", "enviar-oc-whatsapp"], keywords: ["whatsapp", "número", "meta", "consentimiento", "baja", "mensaje", "entregado", "leído", "credencial", "empresa", "paginación", "estados pendientes"], guideRef: "§22 — WhatsApp de la empresa",
}, {
  slug: "enviar-oc-whatsapp", title: "Enviar una OC por WhatsApp y revisar su entrega",
  summary: "Preparar el mensaje y el PDF privado, confirmar el envío individual y consultar aceptación, entrega o incertidumbre desde la OC.",
  intents: ["orden-compra", "notificaciones"], modules: ["compras"], level: "project", typicalRoles: ["Propietario", "Administrador", "Compras"],
  permissionHint: "Requiere editar órdenes de compra y acceso vigente a empresa y obra. El canal, número y consentimiento deben estar habilitados.",
  where: { menu: "Compras → Órdenes de compra → ficha → WhatsApp y seguimiento" }, hrefs: [{ kind: "project", suffix: "/ordenes-compra" }],
  steps: [
    "Abrí WhatsApp y seguimiento en la OC. Si falta configuración, se explica el motivo y podés seguir usando PDF para proveedor. Revisá primero el historial para evitar preparar otra entrega de una ya enviada.",
    "Para una OC aprobada, confirmada o recibida, comprobá el teléfono consentido del proveedor. Indicá nombre e idioma exactos y pulsá Consultar plantilla aprobada. Debe tener encabezado Documento, cuerpo con variables numeradas y pie opcional, sin botones.",
    "Completá cada Variable según el texto de la plantilla. Preparar PDF y revisar conserva una copia privada y deja la entrega preparada; todavía no envía el mensaje.",
    "En Revisar entrega comprobá teléfono, mensaje completo y Ver PDF guardado. Marcá Revisé el destinatario, el mensaje y el PDF y confirmo este envío, y pulsá Confirmar envío por WhatsApp.",
    "Usá Actualizar seguimiento. Aceptado por Meta aún no significa entregado. Si el resultado es incierto o está en proceso, no repitas el envío: pedí al administrador revisar estados pendientes. Solo un rechazo confirmado ofrece Confirmar reintento, después de volver a revisar.",
    "Historial de esta OC conserva las entregas y sus intentos. Anteriores / Más entregas permite recorrer todas. Revisar entrega abre el mensaje y el PDF original; la revisión se puede recuperar al recargar la página.",
  ],
  effects: ["El mensaje se envía solo tras confirmación explícita, con consentimiento, permisos, plantilla y contenido comprobados nuevamente.", "Se conserva el original privado y la evidencia de cada intento. La compra no cambia de estado por un mensaje enviado, entregado o leído."],
  pitfalls: ["Borradores, pendientes de aprobación y OC anuladas conservan el PDF manual, pero no permiten envío oficial.", "Si cambió la OC, el proveedor, la plantilla o el consentimiento, prepará una entrega nueva después de revisar el historial.", "Una interrupción después de iniciar el envío puede dejar resultado incierto. No hay reenvío automático ni recepción automática de respuestas del proveedor en esta etapa."],
  relatedSlugs: ["configurar-whatsapp-empresa", "orden-de-compra-y-afectar-edt"], keywords: ["whatsapp y seguimiento", "enviar oc", "plantilla aprobada", "variable", "confirmar envío", "confirmar reintento", "pdf guardado", "historial", "resultado incierto"], guideRef: "§9.2 y §22 — WhatsApp",
}];
