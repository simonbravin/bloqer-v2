# AGENTS.md — Guía para agentes IA (raíz del repo)

> Si sos Claude, Cursor, Copilot, o cualquier otro agente IA trabajando en este repo,
> **leé este archivo antes de generar código o tomar cualquier decisión.**

---

## 1. Antes de tocar código

### Autorizaciones vigentes del Owner — 30/11/2026

El Owner ya autorizó el uso de Node, los comandos de desarrollo, pruebas y compilación, y el acceso existente a GitHub para `bloqer-v2`. Reiteró expresamente que no se le vuelva a solicitar ese consentimiento. Continuar dentro del alcance del trabajo autorizado usando los accesos existentes; no pedir confirmación por rutina ni al cambiar de conversación. Esto no modifica restricciones técnicas de la plataforma ni autoriza acciones fuera del proyecto, nuevos servicios, envío de mensajes a terceros o decisiones de negocio no resueltas.

Leer en este orden:

1. [`docs/bloqer2.0/README.md`](./docs/bloqer2.0/README.md) — qué es este producto.
2. [`docs/bloqer2.0/AGENTS.md`](./docs/bloqer2.0/AGENTS.md) — reglas de oro y naming canónico.
3. [`docs/bloqer2.0/08-architecture/README.md`](./docs/bloqer2.0/08-architecture/README.md) — arquitectura técnica.
4. [`docs/bloqer2.0/08-architecture/IMPLEMENTATION_ROADMAP.md`](./docs/bloqer2.0/08-architecture/IMPLEMENTATION_ROADMAP.md) — en qué fase estamos.
5. El módulo funcional correspondiente en `docs/bloqer2.0/02-modules/<MODULE>.md`.

**No hay excepción a esta regla.**

---

### Informes del plan de automatización

En cada informe de avance del plan de automatización, indicar qué está implementado, qué falta para completar el plan y cuál es el próximo cierre verificable. Para cada entrega, precisar si la evidencia corresponde a CI, a una prueba local, a producción o a la aceptación de los operadores. Usar como referencia el corte más reciente de `docs/bloqer2.0/PLAN_AUTOMATIZACION_PRIMER_PAQUETE.md`.

## 2. Reglas no negociables

- **No inventar** entidades, estados, campos, enums, eventos, fórmulas ni reglas de negocio.
  Si falta algo, agregarlo a `docs/bloqer2.0/00-product/OPEN_QUESTIONS.md` y preguntar.
- **No poner lógica financiera crítica en componentes React.** Toda mutación va por `packages/services`.
- **No acceder a Prisma directamente desde `apps/web`.** Usar repositorios en `packages/database`.
- **No usar `float` para dinero.** Ver `docs/bloqer2.0/03-finance/MONEY_MODEL.md` y [D-053]: montos operativos a 2 dp half-up vía `roundMoney`/`serializeMoney` (`@bloqer/utils`); FX 6; qty/% 4.
- **Toda entidad operativa pertenece a un tenant.** Las raíces operativas tienen `tenant_id` obligatorio; solo los 22 hijos/configuraciones existentes del [catálogo cerrado](./docs/bloqer2.0/08-architecture/TENANT_ISOLATION_MODEL.md) lo heredan de su padre obligatorio, con comprobación de pertenencia y relaciones adicionales ([ADR-018](./docs/bloqer2.0/08-architecture/ARCHITECTURE_DECISION_RECORDS.md)). No hay excepción de "solo para demo" ni autorización para nuevos hijos sin columna por analogía.
- **Toda mutación importante pasa por el service layer** (`packages/services`).
- **Los estados de las entidades son los documentados** en `docs/bloqer2.0/01-domain/STATE_MACHINES.md`. No inventar estados nuevos sin actualizar ese documento primero.
- **Si una decisión es ambigua, parar y preguntar.** No improvisar arquitectura.
- **No crear scripts one-off ni “parches” ejecutables** (bash, PowerShell, `scripts/*.ts` ad hoc, seeds de emergencia) para tapar bugs, migrar datos a mano o validar algo que debería quedar en el producto (cron, service layer, tests, docs de smoke manual). Si hace falta corregir algo, corregir la causa en código o documentar el procedimiento operativo en `docs/bloqer2.0/` — no dejar scripts sueltos en el repo.
- **Guía operativa + centro de ayuda ([D-090]):** todo cambio de rutas, menús, etiquetas o flujos operativos/financieros **visibles al usuario** debe actualizar en el **mismo PR** (1) [`docs/bloqer2.0/GUIA_OPERATIVA_BLOQER_V2.md`](./docs/bloqer2.0/GUIA_OPERATIVA_BLOQER_V2.md) y (2) el catálogo in-app `apps/web/features/help/` (fichas, keywords, related). Ver skill `.cursor/skills/operational-help-docs/` y [`.cursor/rules/operational-docs.mdc`](./.cursor/rules/operational-docs.mdc).
- **Migraciones Prisma y portal:** `portal.bloqer.app` usa Neon branch **`production`** (`ep-cold-mouse-appkpn84`). Si el usuario pide migrar / actualizar DB / arreglar columnas en portal, aplicar `migrate deploy` **ahí**. El `.env` local suele apuntar a `dev` (`ep-curly-math…`) — **no alcanza** migrar solo local. Ver `.cursor/rules/neon-production-migrations.mdc`.

---

## 3. Estructura del repo

```
apps/web/               → Next.js App Router (UI + route handlers + server actions)
packages/database/      → Prisma client y repositorios (nunca lógica de aprobaciones)
packages/domain/        → Tipos e invariantes puros (sin I/O)
packages/validators/    → Schemas Zod de entrada
packages/services/      → Application services — orquestación y transacciones
packages/ui/            → Design system y componentes compartidos
packages/email/         → React Email + Resend
packages/storage/       → Cloudflare R2
packages/auth/          → Auth.js config
packages/config/        → Variables de entorno tipadas con Zod
packages/utils/         → Helpers puros sin reglas de negocio
docs/bloqer2.0/         → FUENTE DE VERDAD — no mover, no truncar
```

---

## 4. Qué puede decidir un agente solo

- Nombres de variables locales dentro de las convenciones documentadas.
- Refactors mecánicos que no cambian comportamiento observable.
- Orden de imports.

## 5. Qué debe preguntar antes de hacer

- Cualquier nuevo campo persistido, estado, evento o regla financiera.
- Introducir una dependencia npm nueva.
- Cambiar la semántica de una decisión en `DECISION_LOG.md`.
- Cualquier cambio arquitectónico que no esté documentado como ADR.

---

## 6. Convenciones de código

- **TypeScript strict** habilitado en todo el repo.
- **Idioma en código:** inglés (entidades, tablas, enums, eventos, APIs).
- **Idioma en UI:** español (Argentina).
- **Archivos:** `kebab-case.ts`.
- **Imports:** externos → `@bloqer/*` → relativos.
- **No ciclos:** `services` no importa `web`; `domain` no importa `database`.

---

## 7. Cómo registrar dudas

- Duda de producto → `docs/bloqer2.0/00-product/OPEN_QUESTIONS.md`
- Duda técnica → `docs/bloqer2.0/08-architecture/PENDING_ARCHITECTURE_ITEMS.md`
- Contradicción entre docs → anotar con `## Hallazgo` en el archivo afectado y avisar.

---

Ver también: [`docs/bloqer2.0/08-architecture/AGENT_GUARDRAILS.md`](./docs/bloqer2.0/08-architecture/AGENT_GUARDRAILS.md)
