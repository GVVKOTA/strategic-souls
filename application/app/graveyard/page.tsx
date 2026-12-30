import type { Metadata } from "next";
import GraveyardVault from "../../frontend/features/graveyard/graveyard-vault";

export const metadata: Metadata = {
  title: "Soul Graveyard Vault · Strategic Souls",
  description:
    "Private forensic ledger of your historical Nifty 50 scans, committed theses, and 7D/30D/90D EOD autopsies.",
};

export default function GraveyardPage() {
  return <GraveyardVault />;
}
