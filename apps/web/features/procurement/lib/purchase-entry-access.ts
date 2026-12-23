import type { TenantModuleGate } from "@bloqer/services";

/** Both editors need the project WBS picker. Existing document reads have their own gates. */
export function purchaseEntryBlock(gate: TenantModuleGate): string | null {
  if (!gate.isEnabled("PROCUREMENT")) return "Para operar en Compras, pedí que habiliten el módulo.";
  if (!gate.isEnabled("PROJECTS")) return "Para elegir una partida de la obra, pedí que habiliten Proyectos.";
  if (!gate.isEnabled("BUDGETS")) return "Para elegir una partida de la obra, pedí que habiliten Presupuestos.";
  return null;
}
