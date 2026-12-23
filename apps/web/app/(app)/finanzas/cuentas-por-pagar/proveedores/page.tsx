import { SupplierAccountPage, type SupplierAccountQuery } from "@/features/ap/components/supplier-account-page";

export default async function CompanySupplierAccount({
  searchParams,
}: {
  searchParams: Promise<SupplierAccountQuery>;
}) {
  return <SupplierAccountPage query={await searchParams} />;
}
