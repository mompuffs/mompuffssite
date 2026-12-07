import type { Metadata, Viewport } from "next";
import { Nunito } from "next/font/google";
import "./globals.css";
import { DEFAULT_DESCRIPTION, DEFAULT_IMAGE, DEFAULT_TITLE, SITE_NAME, SITE_URL } from "@/lib/seo";
import SessionProviderWrapper from "@/components/SessionProviderWrapper";
import { CartProvider } from "@/components/CartContext";
import OverlayProvider from "@/components/OverlayProvider";
import Navbar from "@/components/Navbar";
import PageShell from "@/components/PageShell";
import PresenceHeartbeat from "@/components/PresenceHeartbeat";
import Footer from "@/components/Footer";
import BackToTopButton from "@/components/BackToTopButton";

// Self-hosted at build time via next/font -- no runtime request to Google
// Fonts, so this doesn't add a third-party network call. Nunito's rounded,
// friendly letterforms suit the community/marketplace tone; the CSS
// variable feeds tailwind's `font-sans` so every existing className picks
// it up with no per-file changes.
const nunito = Nunito({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

// Site-wide defaults; pages override title/description/canonical via
// pageMeta() in src/lib/seo.ts.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: { siteName: SITE_NAME, type: "website", images: [{ url: DEFAULT_IMAGE, alt: SITE_NAME }] },
  twitter: { card: "summary" },
};

// Was missing entirely -- without it, mobile browsers fall back to a wide
// desktop-style virtual viewport and the whole page scales down and
// horizontally scrolls instead of actually being responsive.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={nunito.variable}>
      <head>
        <script defer data-site="mom-puffs" src="https://apollo.innovativeonlinesolution.com/a.js"></script>
        {/* Muninn (self-hosted analytics, src/muninn): an empty script until it's activated in
            Admin → Analytics, and it skips /admin pages itself. */}
        <script defer data-site="site" src="/api/muninn/a.js"></script>
        {/* Google Tag Manager (GTM-KQHD3FLN), which runs Google Analytics alongside Muninn to
            compare the numbers. Google's standard container snippet. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-KQHD3FLN');`,
          }}
        />
      </head>
      <body>
        <noscript>
          <iframe
            src="https://www.googletagmanager.com/ns.html?id=GTM-KQHD3FLN"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        <SessionProviderWrapper>
          <CartProvider>
            <OverlayProvider>
              <PresenceHeartbeat />
              <Navbar />
              <PageShell>{children}</PageShell>
              <Footer />
              <BackToTopButton />
            </OverlayProvider>
          </CartProvider>
        </SessionProviderWrapper>
      </body>
    </html>
  );
}
