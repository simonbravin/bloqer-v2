import { isUuid } from "@bloqer/utils";
import { isProjectIdSegment } from "./project-route";

export type ShellBreadcrumbItem = {
  label: string;
  href?: string;
};

/** Static URL segment → Spanish label (canonical nav wording). */
const PATH_SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Inicio",
  proyectos: "Proyectos",
  nuevo: "Nuevo",
  nueva: "Nueva",
  editar: "Editar",
  finanzas: "Finanzas",
  transacciones: "Transacciones",
  "facturas-proveedor": "Facturas y gastos",
  "cuentas-por-cobrar": "Cuentas por cobrar",
  "cuentas-por-pagar": "Cuentas por pagar",
  "anticipos-proveedor": "Anticipos a proveedores",
  "gastos-generales": "Imputación de gastos generales",
  "pagos-proveedor": "Pagos a proveedor",
  tesoreria: "Tesorería",
  cuentas: "Cuentas",
  transferencias: "Transferencias",
  reportes: "Reportes",
  "compras-proveedores": "Análisis de compras",
  "flujo-caja": "Flujo de caja",
  movimientos: "Movimientos",
  stock: "Stock",
  contabilidad: "Contabilidad",
  asientos: "Asientos",
  reglas: "Reglas",
  inventario: "Inventario",
  productos: "Productos",
  depositos: "Depósitos",
  directorio: "Directorio",
  configuracion: "Configuración",
  perfil: "Mi perfil",
  equipo: "Equipo",
  permisos: "Permisos",
  politicas: "Políticas",
  registro: "Registro",
  invitaciones: "Invitaciones",
  invitar: "Invitar",
  notificaciones: "Notificaciones",
  pendientes: "Pendientes",
  presupuestos: "Presupuesto",
  cronograma: "Cronograma",
  "control-costos": "EDT y costos",
  "libro-obra": "Libro de obra",
  observaciones: "Observaciones",
  "consultas-tecnicas": "Consultas técnicas",
  "ordenes-cambio": "Órdenes de cambio",
  contratos: "Contratos",
  adendas: "Adendas",
  certificaciones: "Certificaciones",
  documentos: "Documentos",
  "solicitudes-compra": "Solicitudes de compra",
  "ordenes-compra": "Órdenes de compra",
  compras: "Tablero de compras",
  materiales: "Materiales",
  "mano-obra": "Mano de obra",
  equipos: "Equipos",
  subcontratos: "Subcontratos",
  facturas: "Facturas emitidas",
  cobranzas: "Cobranzas",
  pagos: "Pagos",
  recepciones: "Recepciones",
  consumos: "Consumos",
  cobrar: "Registrar cobro",
  pagar: "Registrar pago",
  anticipo: "Anticipo",
  "presupuesto-vs-real": "Presupuesto vs real",
  "ingresos-gastos": "Ingresos vs gastos",
  rentabilidad: "Rentabilidad",
  programados: "Envíos programados",
  caja: "Caja",
  users: "Usuarios",
  modules: "Módulos",
  settings: "Suscripción",
  invitations: "Invitaciones",
  tenants: "Organizaciones",
  platform: "Plataforma",
  vencimientos: "Vencimientos",
  new: "Nueva",
};

function humanizeSegment(segment: string): string {
  return segment
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function labelForSegment(segment: string): string {
  return PATH_SEGMENT_LABELS[segment] ?? humanizeSegment(segment);
}

/** These URL containers have detail/create pages, but their lists live in the parent page. */
function isNonPageContainer(path: string): boolean {
  return (
    path === "/finanzas/pagos-proveedor" ||
    /^\/proyectos\/[^/]+\/contratos\/[^/]+\/adendas$/.test(path) ||
    /^\/proyectos\/[^/]+\/subcontratos\/[^/]+\/certificaciones$/.test(path) ||
    /^\/proyectos\/[^/]+\/ordenes-compra\/[^/]+\/recepciones$/.test(path)
  );
}

/** Last entity UUID in path (excludes project id under /proyectos). Used for tailLabel on edit routes. */
function indexOfTailEntityUuid(segments: string[]): number {
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]!;
    const prev = segments[i - 1];
    if (isProjectIdSegment(seg) && prev === "proyectos") continue;
    if (isUuid(seg)) return i;
  }
  return -1;
}

export type BreadcrumbRootAccess = { projects: boolean; settings: boolean };

const COMPANY_BREADCRUMB_LABELS: Record<string, string> = {
  "/finanzas/facturas": "Comprobantes de venta",
  "/configuracion/notificaciones": "Preferencias de notificaciones",
  "/configuracion/reportes": "Reportes programados",
};

const PROJECT_BREADCRUMB_LABELS: Record<string, string> = {
  "facturas-proveedor": "Facturas de proveedor",
  certificaciones: "Certificaciones de cliente",
  finanzas: "Finanzas de obra",
  editar: "Configuración de obra",
};

export type AppBreadcrumbContext = {
  tenantName: string;
  projectName?: string | null;
  tailLabel?: string | null;
  segmentLabels?: Readonly<Record<string, string>>;
  rootAccess?: BreadcrumbRootAccess;
};

export function resolveAppShellBreadcrumbs(
  pathname: string,
  ctx: AppBreadcrumbContext,
): ShellBreadcrumbItem[] {
  const path = pathname.replace(/\/+$/, "") || "/";

  if (path === "/dashboard") {
    return [{ label: ctx.tenantName, href: "/dashboard" }];
  }

  const segments = path.split("/").filter(Boolean);
  const tailLabel = ctx.tailLabel?.trim();
  const tailEntityUuidIndex = tailLabel ? indexOfTailEntityUuid(segments) : -1;
  const tailEntity = segments[tailEntityUuidIndex];
  // Edit pages can use the override for their parent entity. An explicitly named parent leaves it for the form.
  const formLabel = tailEntity && !ctx.segmentLabels?.[tailEntity]?.trim() ? undefined : tailLabel;
  const items: ShellBreadcrumbItem[] = [{ label: ctx.tenantName, href: "/dashboard" }];
  let acc = "";

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const prev = segments[i - 1];
    const isLast = i === segments.length - 1;
    acc += `/${seg}`;

    // A citation is a single destination inside the selected file revision.
    if (seg === "paginas" && segments[i - 2] === "documentos" && i === segments.length - 2) {
      items.push({ label: `Página ${segments[i + 1]}` });
      break;
    }

    if (seg === "dashboard") {
      items.push({ label: "Inicio", href: isLast ? undefined : acc });
      continue;
    }

    if (isProjectIdSegment(seg) && prev === "proyectos") {
      items.push({
        label: ctx.projectName?.trim() || "Proyecto",
        href: isLast || ctx.rootAccess?.projects === false ? undefined : acc,
      });
      continue;
    }

    if (isUuid(seg)) {
      const segmentLabel = ctx.segmentLabels?.[seg]?.trim();
      const label =
        segmentLabel ||
        (tailLabel && i === tailEntityUuidIndex ? tailLabel : "Detalle");
      items.push({ label, href: isLast ? undefined : acc });
      continue;
    }

    const projectPage = i === 2 && segments[0] === "proyectos" && isProjectIdSegment(segments[1]!);
    const unavailableParent = (acc === "/proyectos" && ctx.rootAccess?.projects === false) ||
      (acc === "/configuracion" && ctx.rootAccess?.settings === false);
    const isForm = seg === "nuevo" || seg === "nueva" || (seg === "editar" && tailEntity !== undefined);
    const pageLabel = prev === "cuentas-por-pagar" && seg === "proveedores"
      ? "Cuenta corriente"
      : (projectPage ? PROJECT_BREADCRUMB_LABELS[seg] : COMPANY_BREADCRUMB_LABELS[acc]) ?? labelForSegment(seg);
    items.push({
      label: isLast && isForm && formLabel ? formLabel : pageLabel,
      href: isLast || unavailableParent || isNonPageContainer(acc) ? undefined : acc,
    });
  }

  return items;
}

export type PlatformBreadcrumbContext = {
  tenantName?: string | null;
  tailLabel?: string | null;
  segmentLabels?: Readonly<Record<string, string>>;
};

export function resolvePlatformShellBreadcrumbs(
  pathname: string,
  ctx: PlatformBreadcrumbContext = {},
): ShellBreadcrumbItem[] {
  const path = pathname.replace(/\/+$/, "") || "/";

  if (path === "/platform") {
    return [{ label: "Plataforma", href: "/platform" }];
  }

  const segments = path.split("/").filter(Boolean);
  const tailEntityUuidIndex = ctx.tailLabel?.trim() ? indexOfTailEntityUuid(segments) : -1;
  const items: ShellBreadcrumbItem[] = [{ label: "Plataforma", href: "/platform" }];
  let acc = "";

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const prev = segments[i - 1];
    const isLast = i === segments.length - 1;
    acc += `/${seg}`;

    if (seg === "platform") continue;

    if (isUuid(seg) && prev === "tenants") {
      items.push({
        label: ctx.tenantName?.trim() || "Organización",
        href: isLast ? undefined : acc,
      });
      continue;
    }

    if (isUuid(seg)) {
      const segmentLabel = ctx.segmentLabels?.[seg]?.trim();
      const trimmedTail = ctx.tailLabel?.trim();
      const label =
        segmentLabel ||
        (trimmedTail && (i === tailEntityUuidIndex || isLast) ? trimmedTail : "Detalle");
      items.push({ label, href: isLast ? undefined : acc });
      continue;
    }

    items.push({
      label: labelForSegment(seg),
      href: isLast ? undefined : acc,
    });
  }

  return items;
}

/** Extract project id from pathname when inside project workspace. */
export function extractProjectIdFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/proyectos\/([^/]+)/);
  const id = m?.[1];
  if (!id || !isProjectIdSegment(id)) return null;
  return id;
}
