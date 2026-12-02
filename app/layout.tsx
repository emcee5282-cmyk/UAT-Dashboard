import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import AppShell from "./components/AppShell";
import { ThemeProvider } from "./components/ThemeProvider";
import NoBrowserAutocomplete from "./components/NoBrowserAutocomplete";
import PresenceHeartbeat from "./components/PresenceHeartbeat";

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Operations Overview",
  description: "AFKenta Solution",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className={`${inter.variable} font-sans flex min-h-screen overflow-x-auto overflow-y-hidden bg-[#f5f5f7] text-[#1a1a1a] dark:bg-[#1c1c1e] dark:text-white`}>
        <ThemeProvider>
          <NoBrowserAutocomplete />
          <PresenceHeartbeat />
          {/* AppShell/Sidebar read the ?product= query param (useSearchParams)
              to know which product is selected on shared routes like Balance
              Overview — Next.js requires a Suspense boundary around any
              useSearchParams() consumer for static pages to prerender. */}
          <Suspense fallback={null}>
            <AppShell>{children}</AppShell>
          </Suspense>
        </ThemeProvider>
      </body>
    </html>
  );
}