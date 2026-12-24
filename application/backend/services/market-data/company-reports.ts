import { database } from "../../../database/queries/repository";
import type { IndianReportPeriod } from "./providers";

export async function companyReports(_id: string, _now = Date.now()) {
  void _id;
  void _now;
  return {
    state: "UNAVAILABLE" as const,
    reports: [] as IndianReportPeriod[],
    retrievedAt: null as string | null,
    attribution: null as { label: string; url: string } | null,
  };
}

export async function clearExpiredReports(now = Date.now()) {
  try {
    await database()
      .prepare(
        "DELETE FROM x1_company_reports WHERE lease_until <= ? AND expires_at <= ? AND retry_at <= ?",
      )
      .bind(now, now, now)
      .run();
  } catch {
    // Table optional in fresh local setups
  }
}
