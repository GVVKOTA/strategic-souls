import { env } from "cloudflare:workers";
import { HttpError } from "../../backend/middleware/security";
import type { Soul, Outcome } from "../../backend/engines/engine";
export function database(): D1Database {
  if (!env.DB)
    throw new HttpError(
      503,
      "Persistent storage is unavailable. No record was saved.",
    );
  return env.DB;
}
export type Account = {
  subject: string;
  alias: string;
  consent_at: string;
  consent_version: string;
  adult_confirmed: number;
  last_active: string;
};
export async function account(subject: string): Promise<Account | null> {
  return database()
    .prepare("SELECT * FROM accounts WHERE subject = ?")
    .bind(subject)
    .first<Account>();
}
/** Count the whole authorized inbox before limiting the preview, in one snapshot. */
export async function visibleNotices(subject: string, limit: 40 | 50) {
  const db = database();
  const { results } = await db
    .prepare(
      `SELECT n.id, n.kind, n.target_id AS targetId, n.event_key AS eventKey,
            n.created_at AS createdAt, n.read_at AS readAt,
            count(*) FILTER (WHERE n.read_at IS NULL) OVER () AS unread,
            COALESCE(mb.display_name, cb.display_name, fb.display_name, wscb.display_name, slb.display_name, sb.display_name, gb.display_name) AS actorDisplayName,
            COALESCE(mb.handle, cb.handle, fb.handle, wscb.handle, slb.handle, sb.handle, gb.handle) AS actorHandle,
            COALESCE(
              CASE
                WHEN m.id IS NOT NULL AND m.retracted_at IS NOT NULL THEN 'Message removed'
                WHEN m.id IS NOT NULL AND length(trim(m.content)) > 0 THEN substr(trim(m.content), 1, 96)
                WHEN m.id IS NOT NULL AND m.reference_soul IS NOT NULL THEN 'Shared a Soul research note'
                ELSE NULL
              END,
              CASE
                WHEN c.id IS NOT NULL THEN (
                  SELECT CASE
                    WHEN lm.retracted_at IS NOT NULL THEN 'Message removed'
                    WHEN length(trim(lm.content)) > 0 THEN substr(trim(lm.content), 1, 96)
                    WHEN lm.reference_soul IS NOT NULL THEN 'Shared a Soul research note'
                    ELSE NULL
                  END
                  FROM x2_messages lm
                  WHERE lm.conversation_id = c.id AND lm.sender != n.subject
                  ORDER BY lm.created_at DESC
                  LIMIT 1
                )
                ELSE NULL
              END,
              CASE
                WHEN wsc.id IS NOT NULL AND wsc.deleted_at IS NULL AND length(trim(wsc.content)) > 0 THEN substr(trim(wsc.content), 1, 96)
                ELSE NULL
              END,
              ws.title,
              g.name,
              sc.name,
              pa.instrument_id
            ) AS preview
     FROM x1_visible_notices n
     LEFT JOIN x2_messages m
       ON n.kind IN ('MESSAGE', 'MESSAGE_REPLY', 'MESSAGE_REQUEST', 'DIRECT_MESSAGE', 'CHAT_REQUEST', 'CHAT_ACCEPTED')
       AND (n.event_key = ('message:' || m.id) OR n.event_key = ('reply:' || m.id) OR n.event_key = ('msg:' || m.id))
     LEFT JOIN x1_bodies mb ON mb.subject = m.sender
     LEFT JOIN x2_conversations c
       ON n.kind IN ('MESSAGE', 'MESSAGE_REPLY', 'MESSAGE_REQUEST', 'DIRECT_MESSAGE', 'CHAT_REQUEST', 'CHAT_ACCEPTED')
       AND c.id = n.target_id
     LEFT JOIN x1_bodies cb
       ON cb.subject = CASE WHEN c.first_subject = n.subject THEN c.second_subject ELSE c.first_subject END
     LEFT JOIN x1_bodies fb
       ON n.kind IN ('FOLLOW', 'NEW_FOLLOWER', 'FOLLOW_REQUEST', 'FOLLOW_APPROVED')
       AND (lower(fb.handle) = lower(n.target_id) OR fb.subject = n.target_id)
     LEFT JOIN x51_web_soul_comments wsc
       ON n.kind = 'SOUL_COMMENT' AND n.event_key = ('soul-comment:' || wsc.id)
     LEFT JOIN x1_bodies wscb ON wscb.subject = wsc.author_subject
     LEFT JOIN x51_web_souls ws
       ON n.kind IN ('SOUL_COMMENT', 'SOUL_LIKE', 'SOUL_FORK', 'SOUL_MENTION') AND ws.id = n.target_id
     LEFT JOIN x1_bodies slb
       ON n.kind = 'SOUL_LIKE' AND n.event_key = ('like:' || n.target_id || ':' || slb.subject)
     LEFT JOIN x1_bodies sb
       ON sb.subject = ws.author_subject AND ws.author_subject != n.subject
     LEFT JOIN x1_groups g
       ON n.kind IN ('ROOM_INVITE', 'JOIN_DECISION', 'ROOM_MESSAGE', 'JOIN_REQUEST') AND g.id = n.target_id
     LEFT JOIN x1_bodies gb
       ON gb.subject = g.owner_subject AND g.owner_subject != n.subject
     LEFT JOIN x1_scans sc
       ON n.kind = 'SCAN_COMPLETE' AND sc.id = n.target_id
     LEFT JOIN x1_price_alerts pa
       ON n.kind = 'PRICE_ALERT' AND pa.id = n.target_id
     WHERE n.subject=? ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
    )
    .bind(subject, limit)
    .all<{
      id: string;
      kind: string;
      targetId: string;
      eventKey: string;
      createdAt: string;
      readAt: string | null;
      unread: number;
      actorDisplayName: string | null;
      actorHandle: string | null;
      preview: string | null;
    }>();
  return {
    unreadNotifications: results[0]?.unread ?? 0,
    notifications: results.map(
      ({
        id,
        kind,
        targetId,
        createdAt,
        readAt,
        actorDisplayName,
        actorHandle,
        preview,
      }) => ({
        id,
        kind,
        targetId,
        createdAt,
        readAt,
        actorName: actorDisplayName ?? null,
        actorDisplayName: actorDisplayName ?? null,
        actorHandle: actorHandle ?? null,
        preview: preview ?? null,
      }),
    ),
  };
}
/** Atomic conditional UPSERT prevents concurrent callers exceeding the limit. */
export async function rate(
  key: string,
  max: number,
  ttl: number,
): Promise<void> {
  const db = database(),
    now = Date.now();
  const result = await db
    .prepare(
      "INSERT INTO rate_limits (key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END, expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END WHERE expires_at<=? OR count<? RETURNING count",
    )
    .bind(key, now + ttl, now, now, now, max)
    .first();
  if (!result)
    throw new HttpError(429, "Usage limit reached. Please try again later.");
}
export async function history(
  subject: string,
): Promise<{ soul: Soul; outcome?: Outcome }[]> {
  const result = await database()
    .prepare(
      "SELECT s.payload,s.digest,o.payload AS outcome FROM ownership m JOIN souls s ON s.id=m.soul_id LEFT JOIN outcomes o ON o.soul_id=s.id WHERE m.subject=? ORDER BY s.created_at DESC LIMIT 201",
    )
    .bind(subject)
    .all<{ payload: string; digest: string; outcome: string | null }>();
  if (result.results.length > 200)
    throw new HttpError(
      413,
      "Legacy archive exceeds the alpha export limit; request a complete operator export.",
    );
  return result.results.map((r) => ({
    soul: { ...JSON.parse(r.payload), digest: r.digest } as Soul,
    ...(r.outcome ? { outcome: JSON.parse(r.outcome) as Outcome } : {}),
  }));
}
/** Request-driven cleanup; no unattended schedule is claimed. */
export async function retention(): Promise<void> {
  const db = database();
  const stale = new Date(Date.now() - 180 * 86400000).toISOString();
  const tickets = new Date(Date.now() - 90 * 86400000).toISOString();
  await db.batch([
    db
      .prepare(
        "DELETE FROM support_requests WHERE created_at<? OR subject IN (SELECT subject FROM accounts WHERE last_active<?)",
      )
      .bind(tickets, stale),
    db
      .prepare(
        "DELETE FROM ownership WHERE subject IN (SELECT subject FROM accounts WHERE last_active<?)",
      )
      .bind(stale),
    db.prepare("DELETE FROM rate_limits WHERE expires_at<?").bind(Date.now()),
    db.prepare("DELETE FROM accounts WHERE last_active<?").bind(stale),
  ]);
}
