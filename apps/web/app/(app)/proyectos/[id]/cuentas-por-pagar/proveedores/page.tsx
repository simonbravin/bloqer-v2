import { SupplierAccountPage, type SupplierAccountQuery } from "@/features/ap/components/supplier-account-page";

export default async function ProjectSupplierAccount({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SupplierAccountQuery>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  return <SupplierAccountPage projectId={id} query={query} />;
}
