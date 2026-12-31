import type { Metadata } from "next";
import Link from "next/link";
import { APP_RELEASE } from "../../backend/services/release-meta";
import ContactForm from "../../frontend/features/contact/contact-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Contact · Strategic Souls",
  description:
    "Contact Global Vertex Vectors for Strategic Souls bug reports, feature requests, data questions, or general inquiries.",
  alternates: { canonical: "/contact" },
};

export default function ContactPage() {
  return (
    <main className="legal-page">
      <Link className="legal-brand" href="/">
        ◌ STRATEGIC SOULS <span>↗ Return to workspace</span>
      </Link>
      <div className="eyebrow">CONTACT · GLOBAL VERTEX VECTORS</div>
      <h1>Contact Strategic Souls</h1>
      <p className="legal-intro">
        Report a bug, request a feature, ask a Nifty 50 data question, or reach
        our team directly. Please never share passwords, Aadhaar/PAN, or broker
        credentials.
      </p>

      <section>
        <h2>Direct Support Email</h2>
        <p>
          Write to us anytime at{" "}
          <a
            href={`mailto:${APP_RELEASE.supportEmail}`}
            style={{ color: "#76C0FF", fontWeight: 600 }}
          >
            {APP_RELEASE.supportEmailDisplay}
          </a>
          . Include your Body ID handle if asking about an account issue.
        </p>
      </section>

      <section>
        <h2>Send a Message</h2>
        <p>
          Choose a category below (Bug Report, Feature Request, Data Question,
          or General) and we will review your submission.
        </p>
        <ContactForm />
      </section>

      <section>
        <h2>Self-Service &amp; Guides</h2>
        <p>
          Looking for answers on Soul Scan, educational Rule Alignment scores,
          daily IST scan quotas, or Watchlists? Visit our{" "}
          <Link href="/help" style={{ color: "#76C0FF" }}>
            Quick-Start Guide &amp; FAQ
          </Link>
          .
        </p>
      </section>

      <nav className="legal-links" aria-label="Support and policy links">
        <Link href="/help">Help &amp; FAQ</Link>
        <Link href="/terms">Terms of Use</Link>
        <Link href="/legal/privacy">Privacy Policy</Link>
        <Link href="/legal/data-sources">Data Sources</Link>
        <Link href="/workspace">Open Workspace</Link>
      </nav>
      <p className="legal-note">
        {APP_RELEASE.versionLabel} · {APP_RELEASE.organization} · Educational
        research only (18+) · Direct email: {APP_RELEASE.supportEmailDisplay}
      </p>
    </main>
  );
}
