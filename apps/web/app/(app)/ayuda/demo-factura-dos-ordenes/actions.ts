"use server";

import { notFound, redirect } from "next/navigation";
import { previewMultiOrderInvoiceDemo } from "@bloqer/services/multi-order-invoice-demo";
import { getSession } from "@/lib/auth";
import { isMultiOrderInvoiceDemoEnabled } from "./demo-environment";

export async function calculateDemoAllocation(
  input?: Parameters<typeof previewMultiOrderInvoiceDemo>[0],
) {
  if (!isMultiOrderInvoiceDemoEnabled()) notFound();
  if (!(await getSession())) redirect("/login");
  return previewMultiOrderInvoiceDemo(input);
}
