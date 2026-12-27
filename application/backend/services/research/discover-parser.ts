/**
 * Strategic Souls X5.1 — Deterministic Natural-Language Research Parser (Advanced Discover).
 * Translates structured English technical research intent into the SINGLE canonical AST
 * (backend/engines/scan.ts) with explicit assumptions, parsed clauses, and honest unsupported-phrase errors.
 * Never executes arbitrary generated code or fabricates unparsed intent.
 */
import { compileFormula, type CanonicalRule } from "../../engines/scan";
export type DiscoverClause = {
  matchedText: string;
  formula: string;
  explanation: string;
  assumptions: string[];
};
export type DiscoverBlueprint = {
  parserVersion: "x51-discover-deterministic-1";
  originalQuery: string;
  supported: boolean;
  formula: string | null;
  canonicalRule: CanonicalRule | null;
  clauses: DiscoverClause[];
  assumptions: string[];
  unsupportedPhrases: string[];
  interpretationConfidence: "HIGH" | "MEDIUM" | "UNSUPPORTED";
  suggestedTimeframe: "30m" | "1h" | "1d" | "1wk" | "1mo";
  suggestedHorizon: number;
  humanSummary: string;
};
export const DISCOVER_EXAMPLES: readonly {
  title: string;
  query: string;
}[] = Object.freeze([
  {
    title: "Oversold RSI + High Volume",
    query: "Oversold Nifty stocks with high volume",
  },
  {
    title: "RSI Pullback Above SMA(20)",
    query: "RSI below 40 and close above SMA 20",
  },
  {
    title: "EMA(9)/EMA(21) Bullish Cross + Volume Surge",
    query: "EMA 9 crosses above EMA 21 on 2x volume",
  },
  {
    title: "Bullish MACD + Above 200 DMA",
    query: "Bullish MACD crossover and close above 200 DMA",
  },
  {
    title: "Bollinger Squeeze + Positive Momentum",
    query: "Bollinger squeeze with RSI above 50",
  },
  {
    title: "Golden Cross + Positive RSI",
    query: "Golden cross with RSI above 50",
  },
]);
function clampInt(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(n)));
}
function detectTimeframe(q: string): "30m" | "1h" | "1d" | "1wk" | "1mo" {
  if (/\b(30\s*m|30\s*min|30\s*minute)\b/i.test(q)) return "30m";
  if (/\b(1\s*h|hourly|60\s*min)\b/i.test(q)) return "1h";
  if (/\b(weekly|1\s*w|1\s*wk)\b/i.test(q)) return "1wk";
  if (/\b(monthly|1\s*mo)\b/i.test(q)) return "1mo";
  return "1d";
}
function detectHorizon(q: string): number {
  const m =
    /\b(?:next|over|horizon(?:\s+of)?)\s+(\d{1,3})\s*(?:bars?|candles?|days?|sessions?)\b/i.exec(
      q,
    );
  if (m) return clampInt(Number(m[1]), 1, 250);
  return 10;
}
function normalizeMaFn(raw: string): "sma" | "ema" {
  return raw.toLowerCase() === "ema" ? "ema" : "sma";
}
function stripSpan(text: string, match: RegExpExecArray): string {
  return (
    text.slice(0, match.index) +
    " " +
    text.slice(match.index + match[0].length)
  )
    .replace(/\s+/g, " ")
    .trim();
}
function cleanBenignLeftover(text: string): string {
  return text
    .replace(
      /\b(?:nifty\s*50|nifty|nse|bse|indian|stocks?|equities|shares?|assets?|instruments?|pairs?|that|which|where|with|is|are|be|being|currently|trading|the|a|an|in|on|of|for|by|at|to|today|daily|weekly|monthly|closed|candles?|bars?|sessions?|days?)\b/gi,
      " ",
    )
    .replace(/[.,;:!?()[\]"']+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/**
 * Splits a natural-language research prompt into clauses and translates each recognized
 * technical condition into canonical AST fragments while flagging unrecognized phrases.
 */
export function parseDiscoverQuery(rawQuery: string): DiscoverBlueprint {
  const originalQuery = String(rawQuery ?? "").trim();
  const suggestedTimeframe = detectTimeframe(originalQuery);
  const suggestedHorizon = detectHorizon(originalQuery);
  if (!originalQuery || originalQuery.length < 4) {
    return {
      parserVersion: "x51-discover-deterministic-1",
      originalQuery,
      supported: false,
      formula: null,
      canonicalRule: null,
      clauses: [],
      assumptions: [],
      unsupportedPhrases: ["Enter a research description to parse into rules."],
      interpretationConfidence: "UNSUPPORTED",
      suggestedTimeframe,
      suggestedHorizon,
      humanSummary: "No research query provided yet.",
    };
  }
  const stripped = originalQuery
    .replace(
      /^(?:find|scan(?:\s+for)?|show(?:\s+me)?|search(?:\s+for)?|list|get)\s+(?:all\s+)?(?:(?:nifty\s*50|nifty|nse|bse|indian)\s+)?(?:stocks?|equities|shares?|assets?|instruments?|pairs?)?\s*(?:that\s+are|which\s+are|where|with)?\s*/i,
      "",
    )
    .replace(
      /^(?:(?:nifty\s*50|nifty|nse|bse|indian)\s+)?(?:stocks?|equities|shares?|assets?|instruments?)\s+(?:that\s+are\s+|which\s+are\s+|where\s+|with\s+)?/i,
      "",
    )
    .trim();
  const segments = stripped
    .split(
      /\s*(?:,|;|\band\b|\bwhile\b|\bwith\b|\bthen\b|\bon\b(?=\s+(?:(?:more\s+than\s+)?\d+(?:\.\d+)?\s*x?\s*vol|(?:high|strong|heavy|elevated|rising|above[\s-]*average|surging|unusual|relative)\s+vol|vol(?:ume)?\s+(?:surge|spike|expansion|breakout))))\s*/i,
    )
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const clauses: DiscoverClause[] = [];
  const unsupportedPhrases: string[] = [];
  let sidewaysBars: number | null = null;
  for (const seg of segments) {
    const s = seg.trim();
    if (!s) continue;
    if (
      /^(?:on|using|for|over|in)?\s*(?:the\s+)?(?:daily|weekly|monthly|hourly|30\s*min(?:ute)?)\s*(?:timeframe|chart|bars?|candles?)?$/i.test(
        s,
      ) ||
      /^(?:next|over|horizon(?:\s+of)?)\s+\d{1,3}\s*(?:bars?|candles?|days?|sessions?)$/i.test(
        s,
      )
    ) {
      continue;
    }
    let remainder = s;
    let matched = false;
    const consume = (match: RegExpExecArray) => {
      remainder = stripSpan(remainder, match);
      matched = true;
    };
    const sideMatch =
      /(?:trading\s+sideways|consolidat(?:ing|ed|ion)|range[\s-]*bound|flat)\s*(?:for\s+)?(\d{1,3})?\s*(?:closed\s+)?(?:bars?|candles?|days?|sessions?)?/i.exec(
        remainder,
      );
    if (sideMatch) {
      const n = clampInt(Number(sideMatch[1] || 15), 5, 100);
      sidewaysBars = n;
      clauses.push({
        matchedText: sideMatch[0].trim(),
        formula: `(lag(rollingmax(high, ${n}), 1) - lag(rollingmin(low, ${n}), 1)) / lag(sma(close, ${n}), 1) <= 0.12`,
        explanation: `Prior ${n} closed bars traded within a <=12% high-low consolidation range`,
        assumptions: [
          `Interpreted "${sideMatch[0].trim()}" as prior ${n}-bar high-low span <= 12% of ${n}-bar average close (excluding current bar).`,
        ],
      });
      consume(sideMatch);
    }
    const breakHighMatch =
      /(?:(?:close|price)\s+)?(?:break(?:ing|s|out)?(?:\s+above|\s+out\s+of)?)\s+(?:(?:the\s+)?(?:previous|prior|trailing)?\s*(\d{1,3})[\s-]*(?:bar|candle|day|session)s?\s+high|resistance)/i.exec(
        remainder,
      );
    if (!matched && breakHighMatch) {
      const n = clampInt(
        Number(breakHighMatch[1] || sidewaysBars || 20),
        2,
        200,
      );
      clauses.push({
        matchedText: breakHighMatch[0].trim(),
        formula: `close > lag(rollingmax(high, ${n}), 1)`,
        explanation: `Close breaks above the previous ${n}-bar high (excluding current bar)`,
        assumptions: breakHighMatch[1]
          ? []
          : [
              `Interpreted "breaking resistance" as close > prior ${n}-bar rolling high (excluding current bar).`,
            ],
      });
      consume(breakHighMatch);
    }
    const breakLowMatch =
      /(?:(?:close|price)\s+)?(?:break(?:ing|s|down)?(?:\s+below)?)\s+(?:(?:the\s+)?(?:previous|prior|trailing)?\s*(\d{1,3})[\s-]*(?:bar|candle|day|session)s?\s+low|support)/i.exec(
        remainder,
      );
    if (!matched && breakLowMatch) {
      const n = clampInt(
        Number(breakLowMatch[1] || sidewaysBars || 20),
        2,
        200,
      );
      clauses.push({
        matchedText: breakLowMatch[0].trim(),
        formula: `close < lag(rollingmin(low, ${n}), 1)`,
        explanation: `Close breaks below the previous ${n}-bar low (excluding current bar)`,
        assumptions: breakLowMatch[1]
          ? []
          : [
              `Interpreted "breaking support" as close < prior ${n}-bar rolling low (excluding current bar).`,
            ],
      });
      consume(breakLowMatch);
    }
    const volMatch =
      /(?:volume\s+(?:is\s+)?(?:above|greater\s+than|over|more\s+than|>)\s*(\d+(?:\.\d+)?)\s*x?(?:\s+average)?|(?:more\s+than|above|over|>)?\s*(\d+(?:\.\d+)?)\s*x\s*(?:average\s+)?volume)/i.exec(
        remainder,
      );
    if (!matched && volMatch) {
      const mult = Math.max(
        0.5,
        Math.min(20, Number(volMatch[1] || volMatch[2])),
      );
      clauses.push({
        matchedText: volMatch[0].trim(),
        formula: `all(volume > 0, volume > lag(sma(volume, 20), 1) * ${mult})`,
        explanation: `Non-zero volume exceeds ${mult}x the prior 20-bar average volume`,
        assumptions: [
          `Volume baseline uses the trailing 20 closed bars excluding the current bar.`,
        ],
      });
      consume(volMatch);
    }
    const qualVolMatch =
      /(?:\b(?:high|strong|heavy|elevated|rising|surging|above[\s-]*average|unusual|big|large)\s+(?:trading\s+)?volume\b|\bvolume\s+(?:surge|spike|expansion|is\s+(?:high|strong|elevated|above\s+average|surging))\b|\brelative\s+volume\s+(?:surge|high|above\s+average)\b)/i.exec(
        remainder,
      );
    if (!matched && qualVolMatch) {
      clauses.push({
        matchedText: qualVolMatch[0].trim(),
        formula: "all(volume > 0, volume > lag(sma(volume, 20), 1) * 1.5)",
        explanation:
          "Non-zero volume exceeds 1.5x the prior 20-bar average volume",
        assumptions: [
          `Interpreted "${qualVolMatch[0].trim()}" as non-zero volume > 1.5x prior 20-bar average volume (excluding current bar).`,
        ],
      });
      consume(qualVolMatch);
    }
    const goldenCrossMatch = /\bgolden\s+cross(?:over)?\b/i.exec(remainder);
    if (!matched && goldenCrossMatch) {
      clauses.push({
        matchedText: goldenCrossMatch[0].trim(),
        formula: "crossesAbove(sma(close, 50), sma(close, 200))",
        explanation: "SMA(50) crosses above SMA(200) (Golden Cross)",
        assumptions: [],
      });
      consume(goldenCrossMatch);
    }
    const deathCrossMatch = /\bdeath\s+cross(?:over)?\b/i.exec(remainder);
    if (!matched && deathCrossMatch) {
      clauses.push({
        matchedText: deathCrossMatch[0].trim(),
        formula: "crossesBelow(sma(close, 50), sma(close, 200))",
        explanation: "SMA(50) crosses below SMA(200) (Death Cross)",
        assumptions: [],
      });
      consume(deathCrossMatch);
    }
    const trendUpMatch =
      /(?:(?:the\s+)?(?:daily|primary|overall|market)?\s*trend\s+is\s+(?:rising|up|bullish|positive)|in\s+an?\s+uptrend)/i.exec(
        remainder,
      );
    if (!matched && trendUpMatch) {
      clauses.push({
        matchedText: trendUpMatch[0].trim(),
        formula: "close > ema(close, 50)",
        explanation: "Close is above EMA(50) (rising trend filter)",
        assumptions: [
          `Interpreted "${trendUpMatch[0].trim()}" as close > EMA(50) on the selected timeframe.`,
        ],
      });
      consume(trendUpMatch);
    }
    const trendDownMatch =
      /(?:(?:the\s+)?(?:daily|primary|overall|market)?\s*trend\s+is\s+(?:falling|down|bearish|negative)|in\s+a\s+downtrend)/i.exec(
        remainder,
      );
    if (!matched && trendDownMatch) {
      clauses.push({
        matchedText: trendDownMatch[0].trim(),
        formula: "close < ema(close, 50)",
        explanation: "Close is below EMA(50) (falling trend filter)",
        assumptions: [
          `Interpreted "${trendDownMatch[0].trim()}" as close < EMA(50) on the selected timeframe.`,
        ],
      });
      consume(trendDownMatch);
    }
    const pctMoveMatch =
      /\b(up|gained?|rose|rising|down|fell|dropped|declined?)\s+(?:more\s+than\s+|over\s+|at\s+least\s+)?(\d+(?:\.\d+)?)\s*%(?:\s+(?:today|in\s+1\s*day|daily))?/i.exec(
        remainder,
      );
    if (!matched && pctMoveMatch) {
      const isUp = /^(?:up|gain|rose|rising)/i.test(pctMoveMatch[1]);
      const pct = Math.max(0.1, Math.min(100, Number(pctMoveMatch[2])));
      clauses.push({
        matchedText: pctMoveMatch[0].trim(),
        formula: isUp
          ? `change(close, 1) >= ${pct}`
          : `change(close, 1) <= -${pct}`,
        explanation: isUp
          ? `1-bar close return is at least +${pct}%`
          : `1-bar close return is at most -${pct}%`,
        assumptions: [],
      });
      consume(pctMoveMatch);
    }
    const rsiCross =
      /\brsi(?:\s*\(\s*(\d{1,3})\s*\))?\s*cross(?:es|ed)?\s*(above|below)\s*(\d+(?:\.\d+)?)/i.exec(
        remainder,
      );
    if (!matched && rsiCross) {
      const p = clampInt(Number(rsiCross[1] || 14), 2, 100);
      const dir =
        rsiCross[2].toLowerCase() === "above" ? "crossesAbove" : "crossesBelow";
      const val = Number(rsiCross[3]);
      clauses.push({
        matchedText: rsiCross[0].trim(),
        formula: `${dir}(rsi(close, ${p}), ${val})`,
        explanation: `RSI(${p}) ${rsiCross[2].toLowerCase() === "above" ? "crosses above" : "crosses below"} ${val}`,
        assumptions: [],
      });
      consume(rsiCross);
    }
    const rsiCmp =
      /\brsi(?:\s*\(\s*(\d{1,3})\s*\))?\s*(?:is\s+)?(above|over|greater\s+than|>=|>|below|under|less\s+than|<=|<)\s*(\d+(?:\.\d+)?)/i.exec(
        remainder,
      );
    if (!matched && rsiCmp) {
      const p = clampInt(Number(rsiCmp[1] || 14), 2, 100);
      const rawOp = rsiCmp[2].toLowerCase();
      const op =
        rawOp === ">="
          ? ">="
          : rawOp === "<="
            ? "<="
            : rawOp.startsWith("a") ||
                rawOp.startsWith("o") ||
                rawOp.startsWith("g") ||
                rawOp === ">"
              ? ">"
              : "<";
      const val = Number(rsiCmp[3]);
      clauses.push({
        matchedText: rsiCmp[0].trim(),
        formula: `rsi(close, ${p}) ${op} ${val}`,
        explanation: `Wilder RSI(${p}) ${op} ${val}`,
        assumptions: [],
      });
      consume(rsiCmp);
    }
    const oversoldMatch = /\boversold\b/i.exec(remainder);
    if (!matched && oversoldMatch) {
      clauses.push({
        matchedText: oversoldMatch[0].trim(),
        formula: "rsi(close, 14) < 30",
        explanation: "Wilder RSI(14) < 30 (oversold threshold)",
        assumptions: [`Interpreted "oversold" as RSI(14) < 30.`],
      });
      consume(oversoldMatch);
    }
    const overboughtMatch = /\boverbought\b/i.exec(remainder);
    if (!matched && overboughtMatch) {
      clauses.push({
        matchedText: overboughtMatch[0].trim(),
        formula: "rsi(close, 14) > 70",
        explanation: "Wilder RSI(14) > 70 (overbought threshold)",
        assumptions: [`Interpreted "overbought" as RSI(14) > 70.`],
      });
      consume(overboughtMatch);
    }
    const maCross =
      /\b(?:(sma|ema|dma)\s*\(?\s*(\d{1,3})\s*\)?|(\d{1,3})[\s-]*(?:day|bar|period)?\s*(sma|ema|dma))\s*cross(?:es|ed)?\s*(above|below)\s*(?:(sma|ema|dma)\s*\(?\s*(\d{1,3})\s*\)?|(\d{1,3})[\s-]*(?:day|bar|period)?\s*(sma|ema|dma))\b/i.exec(
        remainder,
      );
    if (!matched && maCross) {
      const fn1 = normalizeMaFn(maCross[1] || maCross[4]);
      const p1 = clampInt(Number(maCross[2] || maCross[3]), 2, 250);
      const dir =
        maCross[5].toLowerCase() === "above" ? "crossesAbove" : "crossesBelow";
      const fn2 = normalizeMaFn(maCross[6] || maCross[9]);
      const p2 = clampInt(Number(maCross[7] || maCross[8]), 2, 250);
      clauses.push({
        matchedText: maCross[0].trim(),
        formula: `${dir}(${fn1}(close, ${p1}), ${fn2}(close, ${p2}))`,
        explanation: `${fn1.toUpperCase()}(${p1}) ${maCross[5].toLowerCase() === "above" ? "crosses above" : "crosses below"} ${fn2.toUpperCase()}(${p2})`,
        assumptions: [],
      });
      consume(maCross);
    }
    const maCmp =
      /\b(?:(sma|ema|dma)\s*\(?\s*(\d{1,3})\s*\)?|(\d{1,3})[\s-]*(?:day|bar|period)?\s*(sma|ema|dma))\s*(?:is\s+)?(above|over|greater\s+than|>=|>|below|under|less\s+than|<=|<)\s*(?:the\s+)?(?:(sma|ema|dma)\s*\(?\s*(\d{1,3})\s*\)?|(\d{1,3})[\s-]*(?:day|bar|period)?\s*(sma|ema|dma))\b/i.exec(
        remainder,
      );
    if (!matched && maCmp) {
      const fn1 = normalizeMaFn(maCmp[1] || maCmp[4]);
      const p1 = clampInt(Number(maCmp[2] || maCmp[3]), 2, 250);
      const rawOp = maCmp[5].toLowerCase();
      const op =
        rawOp === ">="
          ? ">="
          : rawOp === "<="
            ? "<="
            : /above|over|greater|>/.test(rawOp)
              ? ">"
              : "<";
      const fn2 = normalizeMaFn(maCmp[6] || maCmp[9]);
      const p2 = clampInt(Number(maCmp[7] || maCmp[8]), 2, 250);
      clauses.push({
        matchedText: maCmp[0].trim(),
        formula: `${fn1}(close, ${p1}) ${op} ${fn2}(close, ${p2})`,
        explanation: `${fn1.toUpperCase()}(${p1}) ${op} ${fn2.toUpperCase()}(${p2})`,
        assumptions: [],
      });
      consume(maCmp);
    }
    const closeMa =
      /^(?:(?:close|price)\s*(?:is\s+|trading\s+)?|(?:trading\s+))?(above|below|over|under|>=|<=|>|<)\s*(?:the\s+)?(?:(sma|ema|dma)\s*\(?\s*(\d{1,3})\s*\)?|(\d{1,3})[\s-]*(?:day|bar|period)?\s*(sma|ema|dma))\b/i.exec(
        remainder,
      );
    if (!matched && closeMa) {
      const rawOp = closeMa[1].toLowerCase();
      const op =
        rawOp === ">="
          ? ">="
          : rawOp === "<="
            ? "<="
            : /above|over|>/.test(rawOp)
              ? ">"
              : "<";
      const fn = normalizeMaFn(closeMa[2] || closeMa[5]);
      const p = clampInt(Number(closeMa[3] || closeMa[4]), 2, 250);
      clauses.push({
        matchedText: closeMa[0].trim(),
        formula: `close ${op} ${fn}(close, ${p})`,
        explanation: `Close ${op} ${fn.toUpperCase()}(${p})`,
        assumptions: [],
      });
      consume(closeMa);
    }
    const macdBullCross =
      /(?:\bmacd\s+cross(?:es|ed)?\s+above\s+signal\b|\bbullish\s+macd(?:\s+cross(?:over)?)?\b|\bmacd\s+bullish\s+cross(?:over)?\b)/i.exec(
        remainder,
      );
    if (!matched && macdBullCross) {
      clauses.push({
        matchedText: macdBullCross[0].trim(),
        formula:
          "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
        explanation: "MACD(12,26) crosses above its 9-bar signal line",
        assumptions: [],
      });
      consume(macdBullCross);
    }
    const macdBearCross =
      /(?:\bmacd\s+cross(?:es|ed)?\s+below\s+signal\b|\bbearish\s+macd(?:\s+cross(?:over)?)?\b|\bmacd\s+bearish\s+cross(?:over)?\b)/i.exec(
        remainder,
      );
    if (!matched && macdBearCross) {
      clauses.push({
        matchedText: macdBearCross[0].trim(),
        formula:
          "crossesBelow(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
        explanation: "MACD(12,26) crosses below its 9-bar signal line",
        assumptions: [],
      });
      consume(macdBearCross);
    }
    const macdAboveSig = /\bmacd\s+(?:is\s+)?above\s+signal\b/i.exec(remainder);
    if (!matched && macdAboveSig) {
      clauses.push({
        matchedText: macdAboveSig[0].trim(),
        formula: "macd(close, 12, 26) > macdsignal(close, 12, 26, 9)",
        explanation: "MACD(12,26) is above its 9-bar signal line",
        assumptions: [],
      });
      consume(macdAboveSig);
    }
    const macdBelowSig = /\bmacd\s+(?:is\s+)?below\s+signal\b/i.exec(remainder);
    if (!matched && macdBelowSig) {
      clauses.push({
        matchedText: macdBelowSig[0].trim(),
        formula: "macd(close, 12, 26) < macdsignal(close, 12, 26, 9)",
        explanation: "MACD(12,26) is below its 9-bar signal line",
        assumptions: [],
      });
      consume(macdBelowSig);
    }
    const macdHistPos =
      /\bmacd\s+(?:histogram\s+)?(?:is\s+)?(?:above\s+(?:zero|0)|positive)\b/i.exec(
        remainder,
      );
    if (!matched && macdHistPos) {
      clauses.push({
        matchedText: macdHistPos[0].trim(),
        formula: "macdhist(close, 12, 26, 9) > 0",
        explanation: "MACD(12,26,9) histogram is above zero",
        assumptions: [],
      });
      consume(macdHistPos);
    }
    const adxCmp =
      /\badx(?:\s*\(\s*(\d{1,3})\s*\))?\s*(?:is\s+)?(above|over|greater\s+than|>|below|under|less\s+than|<)\s*(\d+(?:\.\d+)?)/i.exec(
        remainder,
      );
    if (!matched && adxCmp) {
      const p = clampInt(Number(adxCmp[1] || 14), 2, 100);
      const op = /above|over|greater|>/i.test(adxCmp[2]) ? ">" : "<";
      const val = Number(adxCmp[3]);
      clauses.push({
        matchedText: adxCmp[0].trim(),
        formula: `adx(${p}) ${op} ${val}`,
        explanation: `Wilder ADX(${p}) ${op} ${val}`,
        assumptions: [],
      });
      consume(adxCmp);
    }
    const bbSqueezeMatch = /\bbollinger\s+(?:band\s+)?squeeze\b/i.exec(
      remainder,
    );
    if (!matched && bbSqueezeMatch) {
      clauses.push({
        matchedText: bbSqueezeMatch[0].trim(),
        formula:
          "bbwidth(close, 20, 2) <= rollingmin(bbwidth(close, 20, 2), 20)",
        explanation:
          "Bollinger(20,2) bandwidth is at its lowest level of the trailing 20 closed bars",
        assumptions: [
          `Interpreted "Bollinger squeeze" as 20-bar minimum of Bollinger(20,2) bandwidth.`,
        ],
      });
      consume(bbSqueezeMatch);
    }
    const stochCrossMatch =
      /\bstochastic\s+(?:k\s+)?cross(?:es|ed)?\s+above\s+d\b/i.exec(remainder);
    if (!matched && stochCrossMatch) {
      clauses.push({
        matchedText: stochCrossMatch[0].trim(),
        formula: "crossesAbove(stochk(14, 3), stochd(14, 3, 3))",
        explanation: "Stochastic(14,3,3) %K crosses above %D",
        assumptions: [],
      });
      consume(stochCrossMatch);
    }
    if (!matched) {
      unsupportedPhrases.push(s);
    } else {
      const leftover = cleanBenignLeftover(remainder);
      if (leftover) {
        unsupportedPhrases.push(leftover);
      }
    }
  }
  if (clauses.length === 0) {
    return {
      parserVersion: "x51-discover-deterministic-1",
      originalQuery,
      supported: false,
      formula: null,
      canonicalRule: null,
      clauses: [],
      assumptions: [],
      unsupportedPhrases:
        unsupportedPhrases.length > 0 ? unsupportedPhrases : [originalQuery],
      interpretationConfidence: "UNSUPPORTED",
      suggestedTimeframe,
      suggestedHorizon,
      humanSummary:
        "Could not translate this query into deterministic scan rules. Try supported technical phrases (RSI, SMA/EMA, MACD, ADX, Bollinger squeeze, N-bar breakout, consolidation, volume multiple) or use Build mode.",
    };
  }
  const combinedFormula =
    clauses.length === 1
      ? clauses[0].formula
      : `all(${clauses.map((c) => c.formula).join(", ")})`;
  const canonicalRule = compileFormula(combinedFormula);
  const assumptions = clauses.flatMap((c) => c.assumptions);
  const confidence: DiscoverBlueprint["interpretationConfidence"] =
    unsupportedPhrases.length === 0 && assumptions.length <= 2
      ? "HIGH"
      : "MEDIUM";
  return {
    parserVersion: "x51-discover-deterministic-1",
    originalQuery,
    supported: true,
    formula: canonicalRule.formula,
    canonicalRule,
    clauses,
    assumptions,
    unsupportedPhrases,
    interpretationConfidence: confidence,
    suggestedTimeframe,
    suggestedHorizon,
    humanSummary: clauses.map((c) => c.explanation).join(" AND ") + ".",
  };
}
