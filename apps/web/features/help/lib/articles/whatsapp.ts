import type { HelpArticle } from "../types";

export const WHATSAPP_ARTICLES: HelpArticle[] = [{
  slug: "configurar-whatsapp-empresa",
  title: "Preparar WhatsApp de la empresa",
  summary: "Conectar el número propio, registrar consentimiento y bajas, y revisar el historial. El envío de OC y los avisos se incorporan en la siguiente etapa.",
  intents: ["configurar-empresa", "notificaciones"], modules: ["configuracion", "compras"], level: "company",
  typicalRoles: ["Propietario", "Administrador"], permissionHint: "Requiere Propietario o Administrador vigente y una empresa activa inequívoca.",
  where: { menu: "Configuración → WhatsApp" }, hrefs: [{ kind: "company", path: "/configuracion/whatsapp" }],
  steps: [
    "Entrá a Configuración → WhatsApp. Sin número podés consultar el estado; no se activa ningún envío.",
    "Cuando la plataforma esté preparada y el número esté conectado en Meta, abrí Configurar conexión administrada. Completá ID de cuenta, ID del número y credencial; elegí Verificar y conectar.",
    "Para renovar la credencial de la misma conexión usá Rotar credencial → Verificar y rotar. El secreto no vuelve a mostrarse.",
    "En Consentimiento y bajas elegí proveedor o miembro, confirmá su teléfono internacional y describí la autorización. Registrar consentimiento no envía mensajes. Cambiar el destino requiere registrar un nuevo consentimiento.",
    "Si el destinatario pide la baja, usá Registrar baja. No se interpreta automáticamente el texto de una respuesta en esta etapa.",
    "Revisar estados pendientes recupera intentos vencidos y asocia callbacks conservados; no reenvía mensajes. Desconectar número elimina la credencial y conserva el historial.",
  ],
  effects: ["Aislamiento por empresa, trazabilidad de consentimiento e historial de entrega independiente del estado de la OC."],
  pitfalls: ["Todavía no hay envío oficial de OC ni avisos automáticos desde esta pantalla. Compartir el PDF manualmente sigue disponible.", "Aceptado por Meta no significa entregado; leído no aprueba ni confirma la compra. Un resultado incierto necesita revisión, no reenvío.", "Conectar no registra el número en Meta ni aprueba plantillas. El piloto real requiere cuenta, número, credenciales, plantillas y destinatarios autorizados.", "Un número desconectado conserva su identidad histórica; reutilizarlo requiere revisión técnica. La baja debe atenderse por un canal operativo acordado con el destinatario."],
  relatedSlugs: ["orden-de-compra-y-afectar-edt"], keywords: ["whatsapp", "número", "meta", "consentimiento", "baja", "mensaje", "entregado", "leído", "credencial"], guideRef: "§22 — WhatsApp de la empresa",
}];
