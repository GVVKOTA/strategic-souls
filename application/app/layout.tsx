import type { Metadata, Viewport } from "next";
import "../frontend/styles/globals.css";
import "../frontend/styles/x1.css";
import "../frontend/components/workspace/motion.css";
import "../frontend/styles/x2.css";
import "../frontend/features/account/account.css";
import "../frontend/styles/x51.css";
import "../frontend/styles/ss-v3.css";
import "../frontend/styles/visual-excellence.css";
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#070809",
  colorScheme: "dark",
};
export const metadata: Metadata = {
  metadataBase: new URL(
    "https://strategic-souls.vishnukota20071005.workers.dev",
  ),
  title: "Strategic Souls · Nifty 50 Technical Scanner & Market Intelligence",
  description:
    "Deterministic Nifty 50 technical scanner, conviction-ranked setups, interactive global market map, and collaborative research rooms by Global Vertex Vectors.",
  applicationName: "Strategic Souls",
  manifest: "/manifest.webmanifest",
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Strategic Souls",
    title: "Strategic Souls · Nifty 50 Technical Scanner & Market Intelligence",
    description:
      "Deterministic Nifty 50 technical scanner, conviction-ranked setups, interactive global market map, and collaborative research rooms by Global Vertex Vectors.",
    images: [
      {
        url: "/og-preview.png",
        width: 1200,
        height: 630,
        alt: "Strategic Souls · Nifty 50 Technical Scanner & Market Intelligence",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Strategic Souls · Nifty 50 Technical Scanner & Market Intelligence",
    description:
      "Deterministic Nifty 50 technical scanner, conviction-ranked setups, and interactive global market intelligence by Global Vertex Vectors.",
    images: ["/og-preview.png"],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Strategic Souls",
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-48x48.png", sizes: "48x48", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/favicon.ico" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link
          rel="preload"
          href="/fonts/inter-400.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/space-grotesk-400.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
