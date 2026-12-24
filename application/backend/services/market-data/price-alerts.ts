import { database } from "../../../database/queries/repository";
import { triggeredPriceAlert, type AlertRule } from "../../engines/price-alert";
import { HttpError } from "../../middleware/security";
import { getMarketQuotes, resolveMarketSymbol } from "../../../src/lib/marketData";

const ALERT_LIMIT = 30;
const CHECK_LIMIT = 48;
const ALERT_INTERVAL = 15 * 60_000;

type AlertRow = {
  id: string;
  subject: string;
  instrument_id: string;
  rule: AlertRule;
  threshold: number;
  recurring: number;
  state: "ACTIVE" | "PAUSED" | "FIRED";
  version: number;
  last_session: string | null;
  trigger_session: string | null;
  trigger_value: number | null;
  trigger_grant: number | null;
  trigger_expires_at: number | null;
};

export async function listPriceAlerts(subject: string) {
  const rows = await database()
    .prepare("SELECT * FROM x1_price_alerts WHERE subject=? ORDER BY created_at DESC,id LIMIT 30")
    .bind(subject)
    .all<AlertRow>();
  return {
    available: true,
    alerts: rows.results.map((row) => ({
      id: row.id,
      instrumentId: row.instrument_id,
      rule: row.rule,
      threshold: row.threshold,
      recurring: !!row.recurring,
      state: row.state,
      version: row.version,
      lastSession: row.last_session,
      trigger:
        row.trigger_session && row.trigger_value !== null
          ? { session: row.trigger_session, value: row.trigger_value, source: "Yahoo Finance" }
          : null,
    })),
  };
}

export async function mutatePriceAlert(subject: string, input: Record<string, unknown>) {
  const { action, id, version, instrumentId, rule, threshold, recurring } = input;
  const db = database();
  if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new HttpError(400, "Invalid alert identifier.");
  }
  const existing = await db
    .prepare("SELECT * FROM x1_price_alerts WHERE id=? AND subject=?")
    .bind(id, subject)
    .first<AlertRow>();

  if (action === "save") {
    if (
      typeof instrumentId !== "string" ||
      typeof rule !== "string" ||
      !["ABOVE", "BELOW", "RISE", "FALL"].includes(rule) ||
      typeof threshold !== "number" ||
      !Number.isFinite(threshold) ||
      threshold <= 0 ||
      threshold > (rule === "RISE" || rule === "FALL" ? 100 : 1e10) ||
      typeof recurring !== "boolean"
    ) {
      throw new HttpError(400, "Choose a supported instrument, rule, and valid trigger.");
    }
    const resolved = resolveMarketSymbol(instrumentId);
    if (!resolved) {
      throw new HttpError(400, "Choose a valid NSE/BSE index, stock, or commodity symbol.");
    }
    const canonicalId = resolved.id;
    if (
      existing &&
      existing.instrument_id === canonicalId &&
      existing.rule === rule &&
      existing.threshold === threshold &&
      existing.recurring === Number(recurring)
    ) {
      return listPriceAlerts(subject);
    }
    const result =
      version === undefined
        ? await db
            .prepare(
              `INSERT OR IGNORE INTO x1_price_alerts(id,subject,instrument_id,rule,threshold,recurring,state,created_at)
               SELECT ?,?,?,?,?,?,'ACTIVE',? WHERE (SELECT count(*) FROM x1_price_alerts WHERE subject=?)<?`,
            )
            .bind(id, subject, canonicalId, rule, threshold, +recurring, new Date().toISOString(), subject, ALERT_LIMIT)
            .run()
        : await db
            .prepare(
              `UPDATE x1_price_alerts SET instrument_id=?,rule=?,threshold=?,recurring=?,state='ACTIVE',
               version=version+1,last_session=NULL,checked_at=0,trigger_session=NULL,trigger_value=NULL,trigger_grant=NULL,trigger_expires_at=NULL
               WHERE id=? AND subject=? AND version=?`,
            )
            .bind(canonicalId, rule, threshold, +recurring, id, subject, version)
            .run();
    if (!result.meta.changes) {
      throw new HttpError(409, "Alert changed or the 30-alert limit was reached. Refresh the list.");
    }
  } else {
    if (!existing) {
      if (action === "delete") return listPriceAlerts(subject);
      throw new HttpError(404, "Alert unavailable.");
    }
    if (typeof version !== "number" || !Number.isInteger(version)) {
      throw new HttpError(400, "Refresh the saved alert before editing.");
    }
    const result =
      action === "delete"
        ? await db
            .prepare("DELETE FROM x1_price_alerts WHERE id=? AND subject=? AND version=?")
            .bind(id, subject, version)
            .run()
        : action === "pause" || action === "resume"
          ? await db
              .prepare(
                `UPDATE x1_price_alerts SET state=?,version=version+1,last_session=NULL,checked_at=0
                 WHERE id=? AND subject=? AND version=?`,
              )
              .bind(action === "pause" ? "PAUSED" : "ACTIVE", id, subject, version)
              .run()
          : null;
    if (!result) throw new HttpError(400, "Choose a valid alert action.");
    if (!result.meta.changes) throw new HttpError(409, "Alert changed. Refresh the list.");
  }
  return listPriceAlerts(subject);
}

export async function checkPriceAlerts(now = Date.now()) {
  const db = database();
  const alerts = await db
    .prepare(
      `SELECT z.* FROM x1_price_alerts z JOIN accounts a ON a.subject=z.subject
       WHERE z.state='ACTIVE' AND z.checked_at<=? AND a.adult_confirmed=1 AND a.consent_version='2026-11-14-v4'
       ORDER BY z.checked_at,z.id LIMIT ?`,
    )
    .bind(now - ALERT_INTERVAL, CHECK_LIMIT)
    .all<AlertRow>();
  if (!alerts.results.length) return;

  const ids = [...new Set(alerts.results.map((row) => row.instrument_id))];
  const quotes = await getMarketQuotes(ids, { concurrency: 6 });

  await db.batch(
    alerts.results.map((row) => {
      const quote = quotes.get(row.instrument_id);
      const latestSession = quote ? quote.marketTimeUTC.slice(0, 10) : "";
      if (!quote || !quote.previousClose || latestSession <= (row.last_session ?? "")) {
        return db
          .prepare("UPDATE x1_price_alerts SET checked_at=? WHERE id=? AND version=? AND state='ACTIVE'")
          .bind(now, row.id, row.version);
      }
      const hit = triggeredPriceAlert(row.rule, row.threshold, quote.previousClose, quote.price);
      return db
        .prepare(
          `UPDATE x1_price_alerts SET checked_at=?,last_session=?,state=?,
           trigger_session=CASE WHEN ? THEN ? ELSE trigger_session END,
           trigger_value=CASE WHEN ? THEN ? ELSE trigger_value END
           WHERE id=? AND version=? AND state='ACTIVE'`,
        )
        .bind(
          now,
          latestSession,
          hit && !row.recurring ? "FIRED" : "ACTIVE",
          +hit,
          latestSession,
          +hit,
          quote.price,
          row.id,
          row.version,
        );
    }),
  );
}
