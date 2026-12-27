/**
 * Pure, schema-free Stock & Saved Soul Scan card attachment codec for Chats and Rooms.
 * Encodes strictly validated, XSS-safe JSON markers inside standard message text
 * (respecting existing 4,000-char limits with zero D1 schema migrations).
 */

export type StockCardAttachment = {
  type: "stock";
  symbol: string;
  name: string;
  close?: number | null;
  changePct?: number | null;
  rsi14?: number | null;
};

export type ScanCardAttachment = {
  type: "scan";
  scanId?: string;
  name: string;
  formula: string;
  matchCount: number;
  topSymbols: string[];
};

export type MessageCardAttachment = StockCardAttachment | ScanCardAttachment;

const CARD_MARKER_RE = /\[\[SS_CARD:(\{[^\n\r]{2,900}\})\]\]/g;
const SYMBOL_RE = /^[A-Za-z0-9_:./&-]{1,40}$/;
const SCAN_ID_RE = /^[A-Za-z0-9_-]{4,120}$/;
const MAX_CARDS_PER_MESSAGE = 2;
const MAX_MESSAGE_CHARS = 3900;

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\[\[SS_CARD:/gi, "")
    .replace(/\]\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function sanitizeFormula(raw: unknown, maxLen = 220): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\[\[SS_CARD:/gi, "")
    .replace(/\]\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function finiteOrNull(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.round(raw * 100) / 100
    : null;
}

export function sanitizeCardAttachment(
  raw: unknown,
): MessageCardAttachment | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const kind = obj.type ?? obj.t;

  if (kind === "stock") {
    const rawSymbol = String(obj.symbol ?? obj.s ?? "")
      .trim()
      .toUpperCase();
    if (!SYMBOL_RE.test(rawSymbol)) return null;
    const shortSym = rawSymbol.includes(":")
      ? rawSymbol.split(":", 2)[1]
      : rawSymbol;
    const name = sanitizeText(obj.name ?? obj.n ?? shortSym, 64) || shortSym;
    const close = finiteOrNull(obj.close ?? obj.c);
    const changePct = finiteOrNull(obj.changePct ?? obj.p);
    const rsi14 = finiteOrNull(obj.rsi14 ?? obj.r);
    return {
      type: "stock",
      symbol: rawSymbol,
      name,
      ...(close !== null ? { close } : {}),
      ...(changePct !== null ? { changePct } : {}),
      ...(rsi14 !== null ? { rsi14 } : {}),
    };
  }

  if (kind === "scan") {
    const name = sanitizeText(obj.name ?? obj.n, 80);
    const formula = sanitizeFormula(obj.formula ?? obj.f, 220);
    if (!name || !formula) return null;
    const rawScanId =
      typeof (obj.scanId ?? obj.id) === "string"
        ? String(obj.scanId ?? obj.id).trim()
        : "";
    const scanId = SCAN_ID_RE.test(rawScanId) ? rawScanId : undefined;
    const rawCount = Number(obj.matchCount ?? obj.m ?? 0);
    const matchCount =
      Number.isFinite(rawCount) && rawCount >= 0
        ? Math.min(500, Math.floor(rawCount))
        : 0;
    const rawTop = Array.isArray(obj.topSymbols ?? obj.top)
      ? ((obj.topSymbols ?? obj.top) as unknown[])
      : [];
    const topSymbols: string[] = [];
    for (const sym of rawTop) {
      const clean = String(sym ?? "")
        .trim()
        .toUpperCase();
      if (SYMBOL_RE.test(clean) && !topSymbols.includes(clean)) {
        topSymbols.push(clean);
        if (topSymbols.length >= 3) break;
      }
    }
    return {
      type: "scan",
      ...(scanId ? { scanId } : {}),
      name,
      formula,
      matchCount,
      topSymbols,
    };
  }

  return null;
}

export function encodeCardMarker(card: MessageCardAttachment): string | null {
  const safe = sanitizeCardAttachment(card);
  if (!safe) return null;
  const compact =
    safe.type === "stock"
      ? {
          t: "stock",
          s: safe.symbol,
          n: safe.name,
          ...(typeof safe.close === "number" ? { c: safe.close } : {}),
          ...(typeof safe.changePct === "number" ? { p: safe.changePct } : {}),
          ...(typeof safe.rsi14 === "number" ? { r: safe.rsi14 } : {}),
        }
      : {
          t: "scan",
          ...(safe.scanId ? { id: safe.scanId } : {}),
          n: safe.name,
          f: safe.formula,
          m: safe.matchCount,
          ...(safe.topSymbols.length > 0 ? { top: safe.topSymbols } : {}),
        };
  const encoded = `[[SS_CARD:${JSON.stringify(compact)}]]`;
  return encoded.length <= 920 ? encoded : null;
}

export function encodeMessageWithCard(
  plainText: string,
  card: MessageCardAttachment | null | undefined,
): string {
  const cleanText = plainText.trim();
  if (!card) return cleanText.slice(0, MAX_MESSAGE_CHARS);
  const marker = encodeCardMarker(card);
  if (!marker) return cleanText.slice(0, MAX_MESSAGE_CHARS);
  const budget = Math.max(0, MAX_MESSAGE_CHARS - marker.length - 1);
  const clipped = cleanText.slice(0, budget).trim();
  return clipped ? `${clipped}\n${marker}` : marker;
}

export function decodeMessageCards(raw: string): {
  text: string;
  cards: MessageCardAttachment[];
} {
  if (!raw || typeof raw !== "string") return { text: "", cards: [] };
  const cards: MessageCardAttachment[] = [];
  const stripped = raw
    .replace(CARD_MARKER_RE, (_full, jsonStr: string) => {
      if (cards.length >= MAX_CARDS_PER_MESSAGE) return "";
      try {
        const parsed = JSON.parse(jsonStr) as unknown;
        const safe = sanitizeCardAttachment(parsed);
        if (safe) {
          cards.push(safe);
          return "";
        }
      } catch {
        // Ignore malformed card markers safely
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: stripped, cards };
}

export function previewMessageWithCards(
  raw: string | null | undefined,
): string {
  if (!raw) return "";
  const { text, cards } = decodeMessageCards(raw);
  if (cards.length === 0) return text;
  const first = cards[0];
  const cardLabel =
    first.type === "stock"
      ? `Stock Card: ${first.symbol.includes(":") ? first.symbol.split(":", 2)[1] : first.symbol}`
      : `Scan Card: ${first.name}`;
  return text ? `${text} · ${cardLabel}` : cardLabel;
}
