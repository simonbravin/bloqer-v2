import { compareDecimal } from "@bloqer/utils";

/** BR-PUR-008. The UI gets only emergency eligibility already scoped to the operator. */
type DirectOrderSettings = {
  allowDirectPo: boolean;
  purchaseRequestRequiredAboveArs: string | null;
  allowEmergencyDirectPo: boolean;
};

export function canStartDirectOrder(settings: DirectOrderSettings) {
  return settings.allowDirectPo || (
    settings.allowEmergencyDirectPo && Boolean(settings.purchaseRequestRequiredAboveArs)
  );
}

export function directOrderPolicy(settings: DirectOrderSettings, totalArs: string | null) {
  const threshold = settings.purchaseRequestRequiredAboveArs;
  const reachesThreshold = Boolean(threshold && totalArs != null && compareDecimal(totalArs, threshold) >= 0);
  return {
    reachesThreshold,
    requiresRequest: reachesThreshold || !settings.allowDirectPo,
    emergencyAvailable: reachesThreshold && settings.allowEmergencyDirectPo,
  };
}
