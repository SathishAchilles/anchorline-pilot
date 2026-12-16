import type { Metadata, Viewport } from "next";
import { Anek_Latin } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const anek = Anek_Latin({ subsets: ["latin"], axes: ["wdth"], variable: "--font-anek", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Anchorline Capital pilot", template: "%s | Anchorline Capital pilot" },
  description: "A paper-trading pilot run by Anchorline Capital, Coimbatore.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const viewport: Viewport = { themeColor: "#DCE8DE" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en-IN" className={anek.variable}><body>{children}</body></html>;
}
