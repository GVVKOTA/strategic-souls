"use client";
import "./profile.css";
import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Check, Copy, Download, Shield } from "lucide-react";
import { resolveBannerPreset } from "../../../backend/services/profile/banners";
import {
  ACCENT_TINT_CONFIG,
  SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER,
} from "../../../backend/services/profile/identity-engine";
import type { CanonicalPublicProfilePayload } from "../../../backend/services/profile/public-profile";
import AvatarBadge from "../account/avatar-badge";
import { downloadOrShareProfileCard } from "./share-card-exporter";

type Props = {
  profile: CanonicalPublicProfilePayload;
};

const ALLOC_COLORS = ["#6EE7B7", "#76C0FF", "#CBD5E1", "#F59E0B", "#94A3B8"];

export default function PublicProfilePageClient({ profile }: Props) {
  const [tab, setTab] = useState<"souls" | "portfolio" | "pulse">("souls");
  const [shareStatus, setShareStatus] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const banner = resolveBannerPreset(profile.bannerPresetId);
  const tint =
    ACCENT_TINT_CONFIG[profile.accentTint ?? "EMERALD"] ??
    ACCENT_TINT_CONFIG.EMERALD;
  const hasPortfolio = Boolean(profile.portfolioShowcase);
  const pinnedSignature = profile.pinnedSouls[0] ?? null;

  async function handleShareCard() {
    setShareStatus("Generating PNG…");
    try {
      const res = await downloadOrShareProfileCard(profile);
      setShareStatus(
        res.method === "share"
          ? "Shared PNG card"
          : `Saved PNG (${Math.round(res.bytes / 1024)} KB)`,
      );
    } catch {
      setShareStatus("Could not generate share card.");
    } finally {
      window.setTimeout(() => setShareStatus(""), 3500);
    }
  }

  async function handleCopyUrl() {
    try {
      const url = `${window.location.origin}/u/@${profile.handle}`;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  return (
    <div className="x1-app p3-guest-page">
      <header className="p3-guest-header">
        <div className="p3-guest-header-inner">
          <Link href="/" className="p3-guest-brand">
            <strong>STRATEGIC SOULS</strong>
            <span>Nifty 50 Technical Scanner &amp; Dossier</span>
          </Link>
          <Link href="/?auth=register" className="x1-primary p3-claim-cta">
            <span>Claim your @handle</span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </header>

      <main className="p3-guest-main">
        <article
          className="p3-guest-dossier"
          style={{ borderColor: tint.border }}
        >
          <div className="x54-profile-desktop-grid">
            <div className="x54-profile-identity-col">
              <div
                className="x54-profile-banner p3-locked-banner"
                style={{
                  backgroundImage: banner.gradient,
                  backgroundSize: "cover",
                  backgroundPosition: profile.bannerPosition || "center",
                }}
              >
                <div
                  className="x54-profile-banner-veil"
                  style={{ background: banner.safeZoneScrim }}
                />
                {profile.showSoulPrintDna && profile.dnaWave && (
                  <svg
                    className="p3-dna-wave-overlay"
                    viewBox="0 0 600 60"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      d={profile.dnaWave.svgPath}
                      fill="none"
                      stroke={tint.hex}
                      strokeOpacity="0.48"
                      strokeWidth="1.2"
                    />
                  </svg>
                )}
              </div>

              <div className="x54-profile-identity">
                <div className="x54-profile-avatar-row">
                  <div className="x54-profile-avatar-ring">
                    <AvatarBadge
                      avatarId={profile.avatarId}
                      avatarMode={profile.avatarMode}
                      avatarMonogram={profile.avatarMonogram}
                      accentTint={profile.accentTint}
                      displayName={profile.displayName}
                      size={78}
                      ring
                    />
                  </div>
                  <div className="x54-profile-quick-actions">
                    <button
                      type="button"
                      className="x54-btn-primary p3-share-card-btn"
                      onClick={() => void handleShareCard()}
                    >
                      <Download size={14} aria-hidden="true" />
                      <span>Share Card</span>
                    </button>
                    <button
                      type="button"
                      className="x54-btn-ghost"
                      onClick={() => void handleCopyUrl()}
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copied ? "Copied" : "Copy link"}</span>
                    </button>
                  </div>
                </div>
                {shareStatus && (
                  <p className="x1-caption" role="status" style={{ margin: 0 }}>
                    {shareStatus}
                  </p>
                )}

                <div className="x54-profile-name-block">
                  <h1 className="x54-profile-display-name">
                    {profile.displayName}
                  </h1>
                  <div className="x54-profile-handle-line">
                    <span className="x54-profile-handle">@{profile.handle}</span>
                    {profile.foundingSoulBadge && (
                      <span className="p3-terminal-badge is-founding ve-tabular">
                        {profile.foundingSoulBadge}
                      </span>
                    )}
                  </div>
                  {profile.deskStatus && (
                    <span className="p3-desk-status-pill">
                      {profile.deskStatus}
                    </span>
                  )}
                  {profile.bio && (
                    <p className="x54-profile-bio">{profile.bio}</p>
                  )}
                  {profile.onMyDesk.length > 0 && (
                    <div
                      className="p3-on-desk-row"
                      aria-label="On My Desk watchlist radar"
                    >
                      <span className="p3-on-desk-kicker">On My Desk</span>
                      {profile.onMyDesk.map((item) => (
                        <span key={item.symbol} className="p3-on-desk-chip">
                          <strong>
                            {item.symbol.includes(":")
                              ? item.symbol.split(":")[1]
                              : item.symbol}
                          </strong>
                          <small>{item.tag}</small>
                        </span>
                      ))}
                    </div>
                  )}
                  {profile.showSoulPrintDna && profile.researcherDna && (
                    <div className="p3-dna-tag-line">
                      <span>DNA · {profile.researcherDna}</span>
                    </div>
                  )}
                </div>

                <div className="x54-profile-stats">
                  <div className="x54-stat-cell">
                    <strong className="ve-tabular">
                      {profile.counts.publishedSouls}
                    </strong>
                    <span>Souls</span>
                  </div>
                  <div className="x54-stat-cell">
                    <strong className="ve-tabular">
                      {profile.counts.followers}
                    </strong>
                    <span>Followers</span>
                  </div>
                  <div className="x54-stat-cell">
                    <strong className="ve-tabular">
                      {profile.counts.following}
                    </strong>
                    <span>Following</span>
                  </div>
                </div>

                {profile.showSoulPrintDna && profile.soulPrint30d.length > 0 && (
                  <div
                    className="p3-soul-print-bar"
                    title="30-Day Soul Print activity cadence"
                    aria-label="30-Day Soul Print activity barcode"
                  >
                    {profile.soulPrint30d.map((d) => (
                      <span
                        key={d.date}
                        className={`p3-soul-tick is-lvl-${d.level}`}
                        title={`${d.date}`}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="x54-profile-content-col">
              <div
                className="x54-profile-tabs"
                role="tablist"
                aria-label="Public profile tabs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "souls"}
                  className={
                    "x54-profile-tab" + (tab === "souls" ? " is-active" : "")
                  }
                  onClick={() => setTab("souls")}
                >
                  Souls ({profile.posts.length})
                </button>
                {hasPortfolio && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "portfolio"}
                    className={
                      "x54-profile-tab" +
                      (tab === "portfolio" ? " is-active" : "")
                    }
                    onClick={() => setTab("portfolio")}
                  >
                    Portfolio
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "pulse"}
                  className={
                    "x54-profile-tab" + (tab === "pulse" ? " is-active" : "")
                  }
                  onClick={() => setTab("pulse")}
                >
                  Pulse
                </button>
              </div>

              <div className="x54-profile-tab-body">
                {tab === "souls" && (
                  <div className="x54-profile-soul-list">
                    {pinnedSignature && (
                      <article className="x54-profile-soul-card p3-pinned-signature">
                        <div className="x54-profile-soul-top">
                          <strong>{pinnedSignature.title}</strong>
                          <div className="x54-profile-soul-badges">
                            {pinnedSignature.invalidationGate?.status ===
                              "INVALIDATED" && (
                              <span className="p5-invalidated-badge ve-tabular">
                                {pinnedSignature.invalidationGate.badgeLabel ??
                                  `INVALIDATED · ${pinnedSignature.invalidationGate.invalidatedDate ?? "EOD"}`}
                              </span>
                            )}
                            <span className="x54-mini-pill is-blue">
                              Pinned Signature Soul
                            </span>
                          </div>
                        </div>
                        {pinnedSignature.summary && (
                          <p className="x54-profile-soul-summary">
                            {pinnedSignature.summary}
                          </p>
                        )}
                      </article>
                    )}
                    {profile.posts.filter((p) => p.id !== pinnedSignature?.id)
                      .length > 0 ? (
                      profile.posts
                        .filter((p) => p.id !== pinnedSignature?.id)
                        .map((post) => (
                          <article
                            key={post.id}
                            className="x54-profile-soul-card"
                          >
                            <div className="x54-profile-soul-top">
                              <strong>{post.title}</strong>
                              <div className="x54-profile-soul-badges">
                                {post.invalidationGate?.status ===
                                  "INVALIDATED" && (
                                  <span className="p5-invalidated-badge ve-tabular">
                                    {post.invalidationGate.badgeLabel ??
                                      `INVALIDATED · ${post.invalidationGate.invalidatedDate ?? "EOD"}`}
                                  </span>
                                )}
                                <span className="x54-mini-pill ve-tabular">
                                  {post.mode === "CLASSIC"
                                    ? "Classic"
                                    : "Advanced"}{" "}
                                  · {post.matchedSymbols.length} matches
                                </span>
                              </div>
                            </div>
                            {post.summary && (
                              <p className="x54-profile-soul-summary">
                                {post.summary}
                              </p>
                            )}
                          </article>
                        ))
                    ) : !pinnedSignature ? (
                      <div className="x54-profile-empty">
                        <strong>No public Souls published yet</strong>
                        <p>
                          Explore Nifty 50 scans and publish verifiable research
                          Souls on Strategic Souls.
                        </p>
                      </div>
                    ) : null}
                  </div>
                )}

                {tab === "portfolio" && profile.portfolioShowcase && (
                  <div className="p3-portfolio-showcase">
                    <div className="p3-portfolio-kpi-strip">
                      <div className="p3-portfolio-kpi">
                        <small>Tilt</small>
                        <strong>{profile.portfolioShowcase.tiltSummary}</strong>
                      </div>
                      <div className="p3-portfolio-kpi">
                        <small>Top-3 Conc.</small>
                        <strong className="ve-tabular">
                          {profile.portfolioShowcase.top3ConcentrationPct.toFixed(
                            1,
                          )}
                          %
                        </strong>
                      </div>
                      <div className="p3-portfolio-kpi">
                        <small>Holdings</small>
                        <strong className="ve-tabular">
                          {profile.portfolioShowcase.holdingCount}
                        </strong>
                      </div>
                    </div>
                    {profile.portfolioShowcase.sectorAllocation.length > 0 && (
                      <div className="p3-alloc-bar-wrap">
                        <div className="p3-alloc-bar" aria-label="Sector allocation weights">
                          {profile.portfolioShowcase.sectorAllocation.map(
                            (s, idx) => (
                              <span
                                key={s.label}
                                style={{
                                  width: `${Math.max(2, s.weightPct)}%`,
                                  background:
                                    ALLOC_COLORS[idx % ALLOC_COLORS.length],
                                }}
                                title={`${s.label}: ${s.weightPct.toFixed(1)}%`}
                              />
                            ),
                          )}
                        </div>
                        <div className="p3-alloc-legend">
                          {profile.portfolioShowcase.sectorAllocation.map(
                            (s, idx) => (
                              <span key={s.label} className="p3-alloc-item">
                                <i
                                  style={{
                                    background:
                                      ALLOC_COLORS[idx % ALLOC_COLORS.length],
                                  }}
                                />
                                <span>{s.label}</span>
                                <strong className="ve-tabular">
                                  {s.weightPct.toFixed(1)}%
                                </strong>
                              </span>
                            ),
                          )}
                        </div>
                      </div>
                    )}
                    {profile.portfolioShowcase.mode === "WEIGHTS_AND_NOTES" &&
                      (profile.portfolioShowcase.holdings?.length ?? 0) > 0 && (
                        <div className="p3-weights-list">
                          {profile.portfolioShowcase.holdings!.map((h) => (
                            <div key={h.symbol} className="p3-weight-row">
                              <div className="p3-weight-main">
                                <strong>
                                  {h.symbol.includes(":")
                                    ? h.symbol.split(":")[1]
                                    : h.symbol}
                                </strong>
                                <span className="p3-terminal-badge">
                                  {h.role}
                                </span>
                                <span className="p3-weight-pct ve-tabular">
                                  {h.weightPct.toFixed(1)}%
                                </span>
                              </div>
                              {h.note && (
                                <p className="p3-weight-note">{h.note}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    <p className="p3-sebi-disclaimer">
                      <Shield size={12} aria-hidden="true" />
                      <span>
                        {profile.portfolioShowcase.disclaimer ||
                          SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER}
                      </span>
                    </p>
                  </div>
                )}

                {tab === "pulse" && (
                  <div className="x54-profile-about">
                    {profile.showSoulPrintDna && profile.researcherDna && (
                      <div className="x54-about-card">
                        <h4>Researcher DNA</h4>
                        <p>{profile.researcherDna}</p>
                      </div>
                    )}
                    {profile.researchInterests.length > 0 && (
                      <div className="x54-about-card">
                        <h4>Focus Areas</h4>
                        <div className="x54-profile-tags">
                          {profile.researchInterests.map((tag) => (
                            <span key={tag} className="x54-interest-pill">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {profile.terminalBadges.length > 0 && (
                      <div className="x54-about-card">
                        <h4>Terminal Badges</h4>
                        <div className="x54-profile-tags">
                          {profile.terminalBadges.map((b) => (
                            <span
                              key={b.id}
                              className={
                                "p3-terminal-badge ve-tabular" +
                                (b.kind === "FOUNDING" ? " is-founding" : "")
                              }
                            >
                              {b.label}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </article>

        <section className="p3-guest-claim-banner">
          <div>
            <h2>Build your own verified Nifty 50 Research Dossier</h2>
            <p className="x1-caption" style={{ margin: "4px 0 0" }}>
              Deterministic Nifty 50 scans, 30-day Soul Print cadence, and
              SEBI-safe allocation weights. Educational research only.
            </p>
          </div>
          <Link href="/?auth=register" className="x1-primary p3-claim-cta">
            <span>Claim your @handle on Strategic Souls</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </section>
      </main>
    </div>
  );
}
