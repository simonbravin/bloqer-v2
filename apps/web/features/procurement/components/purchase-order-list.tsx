export type PurchaseOrderListItem = {
  balanceClosed?: boolean;
  currentTotalAmount?: string;
  id: string;
  code: string;
  companyName?: string | null;
  supplierName: string;
  issueDate: Date;
  expectedDeliveryDate: Date | null;
  totalAmount: string;
  currency: string;
  status: string;
  approvedByName: string | null;
};
