import {
  ACCENT_TINT_CONFIG,
  normalizeMonogram,
  type AccentTintId,
  type AvatarMode,
  type DnaWaveResult,
  type SebiSafePortfolioShowcase,
  type SoulPrintDay,
  type TerminalBadge,
} from "../../../backend/services/profile/identity-engine";

export type ShareCardProfileInput = {
  handle: string;
  displayName: string;
  bio: string;
  avatarMode?: AvatarMode;
  avatarMonogram?: string;
  accentTint?: AccentTintId;
  deskStatus?: string | null;
  researcherDna?: string | null;
  foundingSoulBadge?: string | null;
  terminalBadges?: readonly TerminalBadge[];
  dnaWave?: DnaWaveResult | null;
  soulPrint30d?: readonly SoulPrintDay[];
  portfolioShowcase?: SebiSafePortfolioShowcase | null;
};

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
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawDnaWaveOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  frequency: number,
  amplitude: number,
  accentHex: string,
) {
  const midY = y + h / 2;
  const ampScale = Math.min(h * 0.36, amplitude * 1.45);
  ctx.save();
  ctx.beginPath();
  const steps = 96;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = x + t * w;
    const env = Math.sin(Math.PI * t);
    const py =
      midY +
      (Math.sin(t * Math.PI * 2 * frequency) * ampScale +
        Math.cos(t * Math.PI * 2 * (frequency * 1.85)) * (ampScale * 0.3)) *
        (0.3 + 0.7 * env);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = accentHex;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

/**
 * Pure offline HTML5 Canvas 2D high-DPI PNG generator (2400x1260 @2x).
 * Zero external fetches — guaranteed untainted canvas across mobile & desktop browsers.
 */
export async function renderProfileShareCardBlob(
  profile: ShareCardProfileInput,
): Promise<Blob> {
  const logicalW = 1200;
  const logicalH = 630;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = logicalW * scale;
  canvas.height = logicalH * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  ctx.scale(scale, scale);

  const tint =
    ACCENT_TINT_CONFIG[profile.accentTint ?? "EMERALD"] ??
    ACCENT_TINT_CONFIG.EMERALD;

  // Background matte-black canvas
  ctx.fillStyle = "#050608";
  ctx.fillRect(0, 0, logicalW, logicalH);

  // Outer terminal frame
  drawRoundedRect(ctx, 24, 24, logicalW - 48, logicalH - 48, 22);
  ctx.fillStyle = "#0B0D11";
  ctx.fill();
  ctx.strokeStyle = "#232A35";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Top banner band (strictly clipped inside frame)
  ctx.save();
  drawRoundedRect(ctx, 25, 25, logicalW - 50, 178, 21);
  ctx.clip();
  const grad = ctx.createLinearGradient(25, 25, logicalW - 25, 203);
  grad.addColorStop(0, "#0F1622");
  grad.addColorStop(0.55, "#0B1117");
  grad.addColorStop(1, "#07090D");
  ctx.fillStyle = grad;
  ctx.fillRect(25, 25, logicalW - 50, 178);
  // Subtle institutional grid lines
  ctx.strokeStyle = "rgba(255,255,255,0.045)";
  ctx.lineWidth = 1;
  for (let gx = 80; gx < logicalW - 25; gx += 72) {
    ctx.beginPath();
    ctx.moveTo(gx, 25);
    ctx.lineTo(gx, 203);
    ctx.stroke();
  }
  for (let gy = 65; gy < 203; gy += 46) {
    ctx.beginPath();
    ctx.moveTo(25, gy);
    ctx.lineTo(logicalW - 25, gy);
    ctx.stroke();
  }
  drawDnaWaveOnCanvas(
    ctx,
    40,
    36,
    logicalW - 80,
    154,
    profile.dnaWave?.frequency ?? 2.4,
    profile.dnaWave?.amplitude ?? 14,
    tint.hex,
  );
  ctx.restore();

  // Brand top-right stamp
  ctx.fillStyle = "#A7B1BC";
  ctx.font = "600 15px Inter, system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText("STRATEGIC SOULS · RESEARCH DOSSIER", logicalW - 56, 66);

  // Avatar circle (matte-black geometric monogram / emblem — zero network dependency)
  const avX = 114;
  const avY = 204;
  const avR = 52;
  ctx.save();
  ctx.beginPath();
  ctx.arc(avX, avY, avR + 4, 0, Math.PI * 2);
  ctx.fillStyle = "#0B0D11";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(avX, avY, avR, 0, Math.PI * 2);
  ctx.fillStyle = "#0F131A";
  ctx.fill();
  ctx.strokeStyle = tint.hex;
  ctx.lineWidth = 2;
  ctx.stroke();
  const mono =
    (profile.avatarMode === "MONOGRAM" &&
      normalizeMonogram(profile.avatarMonogram)) ||
    normalizeMonogram(
      (profile.displayName || profile.handle || "SS").replace(/\s+/g, ""),
    ).slice(0, 2) ||
    "SS";
  ctx.fillStyle = "#E8EDF2";
  ctx.font = "700 32px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(mono, avX, avY + 1);
  ctx.restore();

  // Founding Soul badge pill top-right below banner
  const foundingLabel =
    profile.foundingSoulBadge ||
    profile.terminalBadges?.find((b) => b.kind === "FOUNDING")?.label ||
    null;
  if (foundingLabel) {
    ctx.save();
    ctx.font = "600 15px 'IBM Plex Mono', monospace";
    const textW = ctx.measureText(foundingLabel).width;
    const pillW = textW + 28;
    const pillX = logicalW - 56 - pillW;
    const pillY = 224;
    drawRoundedRect(ctx, pillX, pillY, pillW, 34, 17);
    ctx.fillStyle = "rgba(110, 231, 183, 0.1)";
    ctx.fill();
    ctx.strokeStyle = tint.hex;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = tint.hex;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(foundingLabel, pillX + pillW / 2, pillY + 17);
    ctx.restore();
  }

  // Identity text block
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#E8EDF2";
  ctx.font = "700 36px Inter, system-ui, sans-serif";
  ctx.fillText((profile.displayName || profile.handle).slice(0, 32), 64, 304);

  ctx.fillStyle = "#76C0FF";
  ctx.font = "600 22px 'IBM Plex Mono', monospace";
  ctx.fillText(`@${profile.handle}`, 64, 338);

  let nextY = 374;
  if (profile.deskStatus) {
    ctx.save();
    const statusText = `DESK · ${profile.deskStatus.slice(0, 56)}`;
    ctx.font = "600 15px Inter, system-ui, sans-serif";
    const sw = ctx.measureText(statusText).width + 24;
    drawRoundedRect(ctx, 64, nextY - 22, Math.min(sw, 620), 30, 8);
    ctx.fillStyle = "#131720";
    ctx.fill();
    ctx.strokeStyle = "#2A3342";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#CAD3DC";
    ctx.fillText(statusText, 76, nextY - 2);
    ctx.restore();
    nextY += 32;
  }

  if (profile.researcherDna) {
    ctx.fillStyle = "#B9C3CE";
    ctx.font = "500 18px Inter, system-ui, sans-serif";
    ctx.fillText(`Researcher DNA · ${profile.researcherDna}`, 64, nextY);
    nextY += 32;
  }

  if (profile.bio) {
    ctx.fillStyle = "#A7B1BC";
    ctx.font = "400 17px Inter, system-ui, sans-serif";
    ctx.fillText(profile.bio.slice(0, 96), 64, nextY);
    nextY += 34;
  }

  // Optional SEBI-Safe Sector Allocation Bar (weights % ONLY)
  const sectors = profile.portfolioShowcase?.sectorAllocation ?? [];
  if (sectors.length > 0) {
    const barX = 64;
    const barY = Math.min(nextY + 6, 488);
    const barW = logicalW - 128;
    const barH = 12;
    const palette = ["#6EE7B7", "#76C0FF", "#CBD5E1", "#F59E0B", "#94A3B8"];
    ctx.fillStyle = "#161B23";
    drawRoundedRect(ctx, barX, barY, barW, barH, 6);
    ctx.fill();
    let curX = barX;
    sectors.slice(0, 5).forEach((s, idx) => {
      const segW = Math.max(4, (s.weightPct / 100) * barW);
      ctx.fillStyle = palette[idx % palette.length];
      ctx.fillRect(curX, barY, Math.min(segW, barX + barW - curX), barH);
      curX += segW + 2;
    });
    const legend = sectors
      .slice(0, 4)
      .map((s) => `${s.label} ${s.weightPct.toFixed(1)}%`)
      .join("  ·  ");
    ctx.fillStyle = "#A7B1BC";
    ctx.font = "500 14px 'IBM Plex Mono', monospace";
    ctx.fillText(legend.slice(0, 108), barX, barY + 34);
  }

  // 30-Day Soul Print Barcode along bottom edge
  const barcode = profile.soulPrint30d ?? [];
  const barCount = Math.max(30, barcode.length);
  const tickW = (logicalW - 128) / barCount;
  for (let i = 0; i < barCount; i++) {
    const lvl = barcode[i]?.level ?? 0;
    ctx.fillStyle =
      lvl === 2 ? tint.hex : lvl === 1 ? "#CAD3DC" : "#222832";
    ctx.fillRect(
      64 + i * tickW,
      logicalH - 88,
      Math.max(4, tickW - 4),
      lvl === 2 ? 12 : lvl === 1 ? 8 : 4,
    );
  }

  // Bottom watermark & educational footer
  ctx.fillStyle = "#6F7B8A";
  ctx.font = "500 13px Inter, system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(
    "Educational research profile · Not investment advice",
    64,
    logicalH - 46,
  );
  ctx.fillStyle = "#E8EDF2";
  ctx.font = "600 16px 'IBM Plex Mono', monospace";
  ctx.textAlign = "right";
  ctx.fillText(
    `strategicsouls.in/@${profile.handle}`,
    logicalW - 64,
    logicalH - 46,
  );

  return new Promise<Blob>((resolveBlob, rejectBlob) => {
    canvas.toBlob((blob) => {
      if (!blob || blob.size === 0) {
        rejectBlob(new Error("Could not encode PNG share card."));
        return;
      }
      resolveBlob(blob);
    }, "image/png");
  });
}

export async function downloadOrShareProfileCard(
  profile: ShareCardProfileInput,
): Promise<{ method: "share" | "download"; bytes: number }> {
  const blob = await renderProfileShareCardBlob(profile);
  const filename = `strategic-souls-${profile.handle}.png`;
  try {
    const file = new File([blob], filename, { type: "image/png" });
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.canShare === "function" &&
      typeof navigator.share === "function" &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        title: `@${profile.handle} on Strategic Souls`,
        text: `Research Dossier · strategicsouls.in/@${profile.handle}`,
        files: [file],
      });
      return { method: "share", bytes: blob.size };
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      return { method: "share", bytes: blob.size };
    }
    // Fall through cleanly to direct PNG download
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { method: "download", bytes: blob.size };
}
