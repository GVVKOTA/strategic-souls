"use client";
import { resolveAvatarPreset } from "../../../backend/services/profile/avatars";
import {
  ACCENT_TINT_CONFIG,
  normalizeMonogram,
  type AccentTintId,
  type AvatarMode,
} from "../../../backend/services/profile/identity-engine";

type Props = {
  avatarId?: string | null;
  avatarMode?: AvatarMode;
  avatarMonogram?: string | null;
  accentTint?: AccentTintId;
  displayName?: string;
  size?: number;
  alt?: string;
  className?: string;
  ring?: boolean;
};

/**
 * Canonical Strategic Souls Avatar Renderer.
 * Renders either the user's selected bundled Terminal SVG preset or their custom
 * 1-3 character uppercase Monogram on a matte-black geometric texture — zero
 * fallback "AP" initials drift and zero third-party network calls.
 */
export default function AvatarBadge({
  avatarId,
  avatarMode = "PRESET",
  avatarMonogram,
  accentTint = "EMERALD",
  displayName,
  size = 38,
  alt,
  className = "",
  ring = false,
}: Props) {
  const preset = resolveAvatarPreset(avatarId);
  const monogram = normalizeMonogram(avatarMonogram);
  const showMonogram = avatarMode === "MONOGRAM" && monogram.length > 0;
  const tint = ACCENT_TINT_CONFIG[accentTint] ?? ACCENT_TINT_CONFIG.EMERALD;
  const resolvedAlt = alt ?? (displayName ? `${displayName} avatar` : "");
  const fontSize = Math.max(
    11,
    Math.round(size * (monogram.length >= 3 ? 0.31 : monogram.length === 2 ? 0.38 : 0.44)),
  );
  return (
    <span
      className={
        "x6-avatar-badge" +
        (ring ? " is-ringed" : "") +
        (showMonogram ? " is-monogram" : "") +
        (className ? " " + className : "")
      }
      style={{
        width: size,
        height: size,
        borderColor: ring ? tint.border : undefined,
      }}
      data-avatar-mode={showMonogram ? "MONOGRAM" : "PRESET"}
    >
      {showMonogram ? (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          role={resolvedAlt ? "img" : undefined}
          aria-label={resolvedAlt || undefined}
          aria-hidden={resolvedAlt ? undefined : true}
        >
          <rect width="64" height="64" rx="32" fill="#0A0A0A" />
          <path
            d="M0 16 H64 M0 32 H64 M0 48 H64 M16 0 V64 M32 0 V64 M48 0 V64"
            stroke="#1F242C"
            strokeWidth="0.75"
          />
          <circle
            cx="32"
            cy="32"
            r="27"
            fill="none"
            stroke={tint.hex}
            strokeOpacity="0.38"
            strokeWidth="1"
          />
          <text
            x="32"
            y="33"
            textAnchor="middle"
            dominantBaseline="central"
            fill="#E8EDF2"
            fontFamily="Space Grotesk, Inter, system-ui, sans-serif"
            fontWeight="700"
            fontSize={Math.round((fontSize / size) * 64)}
            letterSpacing="0.04em"
          >
            {monogram}
          </text>
        </svg>
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element -- Static SVG avatar asset served directly by Cloudflare Workers. */
        <img
          src={preset.assetPath}
          width={size}
          height={size}
          alt={resolvedAlt}
          loading="lazy"
          decoding="async"
        />
      )}
    </span>
  );
}
