import type { HelpArticle } from "../types";

export const DOCUMENT_INTAKE_ARTICLES: HelpArticle[] = [{
  slug: "ingreso-documental-recuperable",
  title: "Cargar comprobantes por lote y recuperar una revisión",
  summary: "Guardá originales y revisiones, advertí posibles duplicados y creá un borrador por ingreso sin repetir una factura si se pierde la respuesta.",
  intents: ["gasto-corporativo", "gasto-obra", "documentos-obra"], modules: ["finanzas", "general"], level: "both",
  typicalRoles: ["Administración", "Finanzas"],
  permissionHint: "Requiere los permisos AP actuales de empresa u obra. Cada original, revisión y factura conserva ese alcance.",
  where: { menu: "Facturas y gastos / Facturas proveedor → Ingreso documental" },
  hrefs: [{ kind: "company", path: "/ingreso-documental", label: "Ingreso documental" }, { kind: "project", suffix: "/facturas-proveedor", label: "Facturas proveedor de la obra" }],
  steps: [
    "Elegí la empresa. Para una factura de obra, entrá desde sus Facturas proveedor → Ingreso documental; las cargas desde la bandeja general quedan sin obra.",
    "Seleccioná hasta 20 PDF, JPEG, PNG o WebP de hasta 3 MiB cada uno. Cada archivo muestra su progreso y se verifica antes de crear la factura. También podés abrir Ingreso manual sin archivo.",
    "Abrí Revisar. Si la IA está habilitada, Leer comprobante o Leer seleccionados envía los originales al proveedor configurado, uno por vez. Aplicar propuesta completa campos locales; todavía no guarda ni crea facturas.",
    "Completá proveedor, letra, fechas, precios, IVA, IIBB y partidas EDT cuando corresponda. La referencia fiscal del proveedor es opcional y distinta del número interno; para compararla, separá CUIT argentino, punto y número, y confirmalos junto con la letra.",
    "Comprobar coincidencias muestra posibles duplicados accesibles, antecedentes anulados y archivo idéntico. Los avisos no bloquean ni fusionan. Cambiar un componente o la letra quita la confirmación anterior.",
    "Guardar revisión conserva también una revisión incompleta para retomarla desde otro dispositivo. Los cambios locales sin guardar y las propuestas IA pendientes no se conservan al cerrar la sesión.",
    "Cuando la revisión guardada esté completa, confirmá que la revisaste y pulsá Crear borrador. Cada ingreso produce una única factura DRAFT; no emite, paga ni mueve stock.",
    "Si se corta la conexión, usá Recuperar última revisión guardada sobre ese ingreso. Si ya creó la factura, Abrir factura existente lleva al mismo resultado. Si otra sesión editó, recargá la revisión antes de guardar.",
    "Descartar ingreso conserva original y revisión; Reabrir permite continuar antes de finalizar. La bandeja filtra pendientes, borradores creados, descartados y lote, con paginación.",
  ],
  pitfalls: [
    "El primer alcance admite facturas normales en ARS. NC/ND, otras monedas y borradores automáticos de OC/recepción mantienen sus flujos actuales.",
    "Un archivo que no terminó de subirse debe seleccionarse otra vez con igual nombre, tipo, tamaño y contenido. Reintentá la misma carga; no crees otra por un timeout.",
    "Sin coincidencias no significa documento único: el historial sin referencia revisada y los documentos sin permiso no participan. No hay backfill ni validación fiscal oficial.",
    "Recuperar última revisión guardada reemplaza los cambios locales no guardados. Una factura emitida o anulada no habilita edición por este flujo.",
  ],
  effects: ["Crea una entrada documental recuperable y, por confirmación humana, un borrador AP con su original y auditoría."],
  relatedSlugs: ["ver-y-descargar-documento", "pagar-una-cuenta-por-pagar"],
  keywords: ["ingreso documental", "lote", "20 archivos", "duplicados", "CUIT", "punto de venta", "número proveedor", "recuperar borrador", "otra sesión", "otro dispositivo", "respuesta perdida", "original pendiente"],
  guideRef: "§12.3",
}];
