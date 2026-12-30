import type { Metadata } from "next";
import { getAuthenticatedUser } from "../../backend/auth/session";
import GraveyardVault from "../../frontend/features/graveyard/graveyard-vault";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Soul Graveyard Vault · Strategic Souls",
  description:
    "Private forensic ledger of your historical Nifty 50 scans, committed theses, and 7D/30D/90D EOD autopsies.",
};

export default async function GraveyardPage() {
  const user = await getAuthenticatedUser().catch(() => null);
  return <GraveyardVault initialAuthenticated={Boolean(user)} />;
}
