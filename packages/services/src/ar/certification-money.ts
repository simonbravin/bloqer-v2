import { isPositiveMoneyDecimal, type DecimalInput } from "../finance/money-decimal";
import { ServiceError } from "../types";

/** Apply the same monetary precision to the billing source and the resulting draft. */
export function assertBillableCertificationAmount(total: DecimalInput): void {
  if (!isPositiveMoneyDecimal(total)) {
    throw new ServiceError(
      "CONFLICT",
      "El importe a facturar de la certificación debe ser mayor a cero.",
    );
  }
}
