// Server wrapper for every agent-app route (/tickets*, /leader/*):
// Noto Sans Bengali (design's fallback font) and the theme script that
// applies the saved theme before first paint (no white flash).
import { Noto_Sans_Bengali } from 'next/font/google';
import { AGENT_THEME_SCRIPT } from './agentThemeScript';
import { AgentMetaProvider } from './AgentMeta';
import pkg from '@/package.json';

const bengali = Noto_Sans_Bengali({
  subsets: ['bengali'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-bengali',
  display: 'swap',
});

// The script is part of the server HTML (runs while the page is parsed,
// before paint). Wrapped in innerHTML rather than a React <script> element:
// a client-side layout change (/tickets ↔ /leader) would otherwise render a
// <script> through React, which React 19 reports as an error — and it's not
// needed then, the theme is already on <html>.
const THEME_HTML = `<script>${AGENT_THEME_SCRIPT}</script>`;

export default function AgentDocument({ children }: { children: React.ReactNode }) {
  return (
    <div className={bengali.variable} style={{ display: 'contents' }}>
      <div hidden suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_HTML }} />
      <AgentMetaProvider version={pkg.version}>{children}</AgentMetaProvider>
    </div>
  );
}
