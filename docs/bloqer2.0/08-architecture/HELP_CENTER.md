# Help Center — arquitectura in-app ([D-090])

> Centro de ayuda buscable dentro del producto. **No** es un wiki editable por tenant ni un dump de la guía operativa.

## 1. Objetivo

Responder “¿cómo hago X?” en el idioma del operador (es-AR), con rutas reales, roles típicos y efectos económicos (comprometido / CxP / caja), sin inventar pasos.

## 2. Superficies

| Superficie | Ruta / ubicación |
|------------|------------------|
| Home + buscador | `/ayuda` |
| Ficha | `/ayuda/[slug]` |
| Nav desktop | Pie fijo **Ayuda** en sidebar empresa y obra |
| Header | Ícono `?` junto a la campana |
| Mobile | Enlace en **Más** (Field) |

Acceso: membresía activa; **sin** permiso de módulo. Deep links a pantallas destino respetan RBAC.

Para enlazar a una obra desde una ficha, la página valida en el servidor la última obra visitada contra el acceso vigente de esa sesión. Identifica la obra por código y nombre. Cuando se necesita otra selección, ofrece un solo enlace al listado si el usuario tiene acceso a Proyectos. [Navegación de Ayuda](../../../apps/web/features/help/lib/help-navigation.ts) filtra los botones por los menús autorizados, el estado de la obra y los permisos específicos de las altas y reportes. El artículo se puede consultar aun cuando ningún botón esté disponible.

## 3. Catálogo

- Código: `apps/web/features/help/`
  - `lib/types.ts` — `HelpArticle`
  - `lib/search.ts` — normalización es-AR + ranking
  - `lib/articles/*.ts` — fichas por dominio
  - `lib/catalog.ts` — índice
- Sin Prisma, sin CMS, sin dependencia de búsqueda externa.
- Una ficha = un **objetivo** (ej. “Cargar un proveedor”), no un capítulo de la guía.
- Incluye fichas conceptuales (afectaciones, dimensiones de avance), reportes de obra (hub, presupuesto vs real, rentabilidad, export PDF/CSV), excepciones (anular/devolver), setup contable y limitaciones (§19).
- `guideRef` apunta a la sección de [`GUIA_OPERATIVA_BLOQER_V2.md`](../GUIA_OPERATIVA_BLOQER_V2.md).
- `figure` es opcional: mapa o esquema en `apps/web/public/help/` (URL `/help/…`). No usar capturas de pantalla de producto. Clic abre `<ImageLightbox>` (clases `.image-lightbox-*` en `globals.css`); no navega.
- Home sin búsqueda: **Mapas de proceso** (`HELP_PROCESS_MAPS`, empresa / obra) y debajo los **destacados** (`HELP_FEATURED_SLUGS`). El mapa no reemplaza la ficha: cada card abre el procedimiento con el texto + la figura.
- Un mismo flujo puede tener **caminito** (si/si no, figura principal de la ficha) y **lámina** (roles y detalle) en la galería. La figura de la ficha debe ser uno de esos mapas.
- Fuentes: `docs/bloqer2.0/guides/assets/flujos/` (caminitos) y `docs/bloqer2.0/guides/assets/laminas/` (láminas). En la app se copian planos a `/help/` (p. ej. `mapa-flujo-mano-obra-equipos-si-no.png`). Render: `docs/bloqer2.0/guides/assets/render-process-maps.ps1`.
- Búsqueda: normalización es-AR, stopwords, aliases de frases/modismos AR, AND por tokens, tope de 8 resultados y corte por score relativo (evitar listados largos).
- Tokens genéricos y acrónimos cortos (`compra`, `pagar`, `obra`, `oc`, `pdf`…) solo matchean título/keywords.
- Chips de objetivo: solo intents con label curado (los nicho siguen en fichas/keywords).
- Filtros objetivo + módulo se combinan con **AND**; empty state con CTA “Limpiar filtros”.

## 4. Mantenimiento

Todo PR que cambie UX/rutas/flujos visibles actualiza:

1. La guía operativa (§21).
2. Las fichas afectadas (pasos, `hrefs`, keywords, `relatedSlugs`).

Skill: `.cursor/skills/operational-help-docs/`. Rule: `.cursor/rules/operational-docs.mdc`.

## 5. Fuera de alcance (v1)

- Command palette `Ctrl+K` (reutilizar `searchHelpArticles` después).
- Chatbot / LLM.
- Contextual help en todos los empty states (solo Directorio + hubs AP de dolor alto).

## Referencias

- [D-090](../00-product/DECISION_LOG.md#d-090--centro-de-ayuda-in-app-faq--wiki-de-procesos)
- [`PERMISSIONS_ROUTE_MATRIX.md`](./PERMISSIONS_ROUTE_MATRIX.md)
- [`GUIA_OPERATIVA_BLOQER_V2.md`](../GUIA_OPERATIVA_BLOQER_V2.md)
