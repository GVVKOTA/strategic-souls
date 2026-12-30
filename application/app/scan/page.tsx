import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function ScanRoutePage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string }>;
}) {
  const query = await searchParams;
  const suffix = query.welcome === "1" ? "&welcome=1" : "";
  redirect(`/?view=strategy${suffix}`);
}
