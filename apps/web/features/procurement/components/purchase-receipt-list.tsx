export type PurchaseReceiptListItem = {
  id: string;
  number: number | null;
  code: string;
  companyName?: string | null;
  purchaseOrderCode: string;
  purchaseOrderId?: string;
  supplierName: string;
  receiptDate: Date;
  status: string;
  receivedByName: string | null;
  lineCount?: number;
  quantitySummary?: string;
};
