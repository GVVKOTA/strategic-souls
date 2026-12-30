/**
 * Strategic Souls — Client-Side 1080x1350 Matte-Black PNG Autopsy Card Generator.
 * Pure HTML5 Canvas, zero external assets, tabular-nums, persistent SEBI disclaimer.
 */

export type AutopsyCardPayload = {
  symbol: string;
  name?: string;
  scan_date: string;
  entry_price: number;
  verdict_label: string;
  verdict_tone: "edge" | "trap" | "mixed" | "uncharted";
  dna_pills: Array<{ label: string; value: string }>;
  stats: Array<{ label: string; value: string; tone?: "pos" | "neg" | "neutral" }>;
  summary_line: string;
  disclaimer: string;
};

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function renderAutopsyCardDataUrl(payload: AutopsyCardPayload): string {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  // Pure matte-black canvas
  ctx.fillStyle = "#09090B";
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  drawRoundedRect(ctx, 56, 56, W - 112, H - 112, 28);
  ctx.fillStyle = "#111114";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.stroke();

  const left = 104;
  const innerW = W - 208;

  // Header
  ctx.fillStyle = "#94A3B8";
  ctx.font = "600 22px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText("STRATEGIC SOULS  //  SOUL GRAVEYARD AUTOPSY", left, 130);

  ctx.fillStyle = "#7C8694";
  ctx.font = "500 22px ui-monospace, SFMono-Regular, Menlo, monospace";
  const dateText = `EOD ${payload.scan_date}`;
  const dateW = ctx.measureText(dateText).width;
  ctx.fillText(dateText, W - left - dateW, 130);

  // Hairline divider
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.moveTo(left, 160);
  ctx.lineTo(W - left, 160);
  ctx.stroke();

  // Symbol & Entry Price
  ctx.fillStyle = "#F4F6F9";
  ctx.font = "700 68px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(payload.symbol, left, 250);

  if (payload.name && payload.name.toUpperCase() !== payload.symbol.toUpperCase()) {
    ctx.fillStyle = "#9BA3AE";
    ctx.font = "500 26px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(payload.name.slice(0, 42), left, 294);
  }

  const priceLabel = `₹${payload.entry_price.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  ctx.fillStyle = "#E8EDF2";
  ctx.font = "700 44px ui-monospace, SFMono-Regular, Menlo, monospace";
  const priceW = ctx.measureText(priceLabel).width;
  ctx.fillText(priceLabel, W - left - priceW, 246);

  ctx.fillStyle = "#7C8694";
  ctx.font = "500 20px system-ui, -apple-system, Segoe UI, sans-serif";
  const entryCaption = "ENTRY REFERENCE CLOSE";
  const capW = ctx.measureText(entryCaption).width;
  ctx.fillText(entryCaption, W - left - capW, 282);

  // Verdict Badge Pill
  const badgeColors = {
    edge: { bg: "rgba(16,185,129,0.16)", border: "rgba(16,185,129,0.45)", fg: "#34D399" },
    trap: { bg: "rgba(239,68,68,0.16)", border: "rgba(239,68,68,0.45)", fg: "#F87171" },
    mixed: { bg: "rgba(245,158,11,0.16)", border: "rgba(245,158,11,0.45)", fg: "#FBBF24" },
    uncharted: { bg: "rgba(148,163,184,0.16)", border: "rgba(148,163,184,0.35)", fg: "#CBD5E1" },
  }[payload.verdict_tone];

  ctx.font = "700 24px system-ui, -apple-system, Segoe UI, sans-serif";
  const badgeText = payload.verdict_label.toUpperCase();
  const badgeW = ctx.measureText(badgeText).width + 52;
  drawRoundedRect(ctx, left, 330, badgeW, 52, 26);
  ctx.fillStyle = badgeColors.bg;
  ctx.fill();
  ctx.strokeStyle = badgeColors.border;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = badgeColors.fg;
  ctx.fillText(badgeText, left + 26, 364);

  // 6-Factor DNA Grid (2 rows x 3 cols)
  ctx.fillStyle = "#8A94A6";
  ctx.font = "600 18px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText("6-FACTOR TECHNICAL DNA SNAPSHOT", left, 434);

  const dnaCols = 3;
  const dnaGap = 16;
  const dnaW = (innerW - dnaGap * (dnaCols - 1)) / dnaCols;
  const dnaH = 82;
  payload.dna_pills.slice(0, 6).forEach((pill, idx) => {
    const col = idx % dnaCols;
    const row = Math.floor(idx / dnaCols);
    const x = left + col * (dnaW + dnaGap);
    const y = 454 + row * (dnaH + dnaGap);
    drawRoundedRect(ctx, x, y, dnaW, dnaH, 14);
    ctx.fillStyle = "#09090B";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#7C8694";
    ctx.font = "600 16px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(pill.label.toUpperCase(), x + 18, y + 30);

    ctx.fillStyle = "#F4F6F9";
    ctx.font = "700 22px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(pill.value.slice(0, 18), x + 18, y + 62);
  });

  // 4 Key Metrics Grid (2x2)
  const statYStart = 678;
  const statGap = 18;
  const statW = (innerW - statGap) / 2;
  const statH = 128;

  payload.stats.slice(0, 4).forEach((st, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = left + col * (statW + statGap);
    const y = statYStart + row * (statH + statGap);
    drawRoundedRect(ctx, x, y, statW, statH, 16);
    ctx.fillStyle = "#09090B";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#8A94A6";
    ctx.font = "600 18px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(st.label.toUpperCase(), x + 24, y + 40);

    ctx.fillStyle =
      st.tone === "pos"
        ? "#10B981"
        : st.tone === "neg"
          ? "#EF4444"
          : "#F4F6F9";
    ctx.font = "700 44px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(st.value, x + 24, y + 98);
  });

  // Receipt Summary Box
  const sumY = 976;
  drawRoundedRect(ctx, left, sumY, innerW, 174, 16);
  ctx.fillStyle = "#09090B";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "#76C0FF";
  ctx.font = "600 17px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText("PERSONAL HISTORICAL RECEIPT", left + 24, sumY + 38);

  ctx.fillStyle = "#E8EDF2";
  ctx.font = "500 24px system-ui, -apple-system, Segoe UI, sans-serif";
  const summaryLines = wrapCanvasText(ctx, payload.summary_line, innerW - 48).slice(0, 3);
  summaryLines.forEach((ln, idx) => {
    ctx.fillText(ln, left + 24, sumY + 78 + idx * 34);
  });

  // Footer Brand + Persistent SEBI Disclaimer
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.moveTo(left, 1188);
  ctx.lineTo(W - left, 1188);
  ctx.stroke();

  ctx.fillStyle = "#CBD5E1";
  ctx.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText("STRATEGIC SOULS // PERSONAL RESEARCH RECEIPT", left, 1222);

  ctx.fillStyle = "#7C8694";
  ctx.font = "400 17px system-ui, -apple-system, Segoe UI, sans-serif";
  const discLines = wrapCanvasText(ctx, payload.disclaimer, innerW).slice(0, 2);
  discLines.forEach((ln, idx) => {
    ctx.fillText(ln, left, 1254 + idx * 24);
  });

  return canvas.toDataURL("image/png");
}

export function downloadAutopsyCardPng(payload: AutopsyCardPayload): boolean {
  const dataUrl = renderAutopsyCardDataUrl(payload);
  if (!dataUrl) return false;
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = `strategic-souls-autopsy-${payload.symbol.toLowerCase()}-${payload.scan_date}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}
