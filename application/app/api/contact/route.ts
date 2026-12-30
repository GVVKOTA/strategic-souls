import { getAuthenticatedUser } from "../../../backend/auth/session";
import {
  body,
  HttpError,
  protectMutation,
} from "../../../backend/middleware/security";
import { database, rate } from "../../../database/queries/repository";

export const dynamic = "force-dynamic";

export const CONTACT_CATEGORIES = [
  "Bug Report",
  "Feature Request",
  "Data Question",
  "General",
] as const;

export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

const CATEGORY_SET = new Set<string>(CONTACT_CATEGORIES);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

let contactTableEnsured = false;

async function ensureContactTable(db: D1Database): Promise<void> {
  if (contactTableEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS contact_submissions (
        id TEXT PRIMARY KEY,
        subject TEXT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('Bug Report', 'Feature Request', 'Data Question', 'General')),
        message TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
    )
    .run();
  contactTableEnsured = true;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function clientIpFrom(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    protectMutation(request, 8192);
    const input = await body(request, 8192);

    const name = typeof input.name === "string" ? input.name.trim() : "";
    const email = typeof input.email === "string" ? input.email.trim() : "";
    const category =
      typeof input.category === "string" ? input.category.trim() : "";
    const message =
      typeof input.message === "string" ? input.message.trim() : "";

    if (name.length < 2 || name.length > 100) {
      return Response.json(
        { error: "Please enter your name (2–100 characters)." },
        { status: 400, headers: HEADERS },
      );
    }
    if (!EMAIL_RE.test(email) || email.length > 160) {
      return Response.json(
        { error: "Please enter a valid reply email address." },
        { status: 400, headers: HEADERS },
      );
    }
    if (!CATEGORY_SET.has(category)) {
      return Response.json(
        {
          error:
            "Category must be Bug Report, Feature Request, Data Question, or General.",
        },
        { status: 400, headers: HEADERS },
      );
    }
    if (message.length < 10 || message.length > 2500) {
      return Response.json(
        { error: "Please enter a message between 10 and 2,500 characters." },
        { status: 400, headers: HEADERS },
      );
    }

    const user = await getAuthenticatedUser(request).catch(() => null);
    const ipHash = await sha256Hex(`ss-contact:${clientIpFrom(request)}`);
    await rate(`contact:ip:${ipHash.slice(0, 24)}`, 5, 3_600_000);
    if (user?.userId) {
      await rate(`contact:user:${user.userId}`, 8, 3_600_000);
    }

    const db = database();
    await ensureContactTable(db);
    const id = `ct_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const createdAt = new Date().toISOString();

    await db
      .prepare(
        `INSERT INTO contact_submissions (id, subject, name, email, category, message, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        user?.userId ?? null,
        name,
        email.toLowerCase(),
        category,
        message,
        ipHash,
        createdAt,
      )
      .run();

    return Response.json(
      {
        ok: true,
        id,
        category,
        receivedAt: createdAt,
        message: "Thank you. Your message has been received.",
      },
      { status: 201, headers: HEADERS },
    );
  } catch (err) {
    if (err instanceof HttpError) {
      return Response.json(
        { error: err.message },
        { status: err.status, headers: HEADERS },
      );
    }
    return Response.json(
      {
        error:
          "Could not submit your message right now. You can also email strategicsoulsgvv@gmail.com directly.",
      },
      { status: 503, headers: HEADERS },
    );
  }
}
