'use client';

// Agent Report page chrome shared by all three levels: the Pending Balance
// header block (title + optional level tag + line tag, Refresh, theme
// toggle, account menu — no small crumb above the title, spec §8), the path
// bar (address segments only — the Back / Forward / Up buttons were removed
// on request) and the keyboard shortcuts (Esc / Alt+↑ = Up, Alt+← = Back,
// Alt+→ = Forward).
//
// LEADER level has no path bar (pills sit right under the header divider,
// like Pending Balance); GROUP / SHOP levels put it in the report card's top
// row (explicit instruction) — they pass `pathInCard` and render <PathBar />
// themselves.
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Manrope, Space_Grotesk } from 'next/font/google';
import { Moon, Sun } from 'lucide-react';
import AccountMenu from '@/app/components/AccountMenu';
import PillTabs, { type PillTabDef } from '@/app/components/PillTabs';
import { LastUpdate } from './ReportBody';
import { useTheme } from '@/app/components/ThemeProvider';
import { leaderUrl, lineLabel, recordLocation, reportBase, shellMounted, shellUnmounted, type Product } from './agentReportNav';
import { AGENT_REPORT_CSS } from './reportStyles';

const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' });
export const REPORT_FONT_CLASS = `${manrope.variable} ${spaceGrotesk.variable}`;

export type ReportPath = { leader?: string; group?: string };

const LINE_TABS: PillTabDef<Product>[] = [
  { key: 'cashout', label: 'Cashout' },
  { key: 'sendmoney', label: 'Send Money' },
];

// Up one level: SHOP level → its GROUP level; GROUP level → LEADER level.
function upTargetOf(product: Product, path: ReportPath): string | null {
  if (path.leader && path.group) return leaderUrl(product, path.leader);
  if (path.leader) return reportBase(product);
  return null;
}

// Address segments: Agent Report › Cashout › LEADER › GROUP. The last one is
// the current location (not clickable).
export function PathBar({ product, path, className = '' }: { product: Product; path: ReportPath; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const base = reportBase(product);
  const segments: { text: string; url: string; kind?: string }[] = [
    { text: 'LEADERS', url: base },
  ];
  if (path.leader) segments.push({ text: path.leader.toUpperCase(), url: leaderUrl(product, path.leader), kind: 'Leader' });
  if (path.leader && path.group) segments.push({ text: path.group, url: pathname, kind: 'Group' });

  return (
    <nav className={`ar-pathbar ${className}`} aria-label="Path">
      <div className="ar-pb-addr">
        {segments.map((s, i) => {
          const last = i === segments.length - 1;
          return (
            <span key={`${i}-${s.text}`} className="contents">
              {i > 0 && <span className="ar-pb-sep" aria-hidden="true">›</span>}
              <button
                type="button"
                className={`ar-pb-seg ${last ? 'ar-cur' : ''}`}
                aria-current={last ? 'page' : undefined}
                title={s.kind ? `${s.kind}: ${s.text}` : s.text}
                onClick={() => !last && s.url !== pathname && router.push(s.url)}
              >
                <span>{s.text}</span>
              </button>
            </span>
          );
        })}
      </div>
    </nav>
  );
}

export default function ReportShell({
  product,
  path,
  title,
  tag,
  lineTag,
  pathInCard,
  onRefresh,
  spinning,
  mainRef,
  lastUpdate,
  children,
}: {
  product: Product;
  path: ReportPath;
  title: string;
  tag?: string;
  lineTag?: boolean; // Cashout / Send Money tag beside the title
  pathInCard?: boolean;
  onRefresh: () => void;
  spinning: boolean;
  mainRef?: RefObject<HTMLElement | null>;
  lastUpdate?: string | null; // last import's completedAt, shown right of the pills
  children: ReactNode;
}) {
  const { theme, toggleTheme } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const [hist, setHist] = useState({ canBack: false, canForward: false });

  useEffect(() => {
    shellMounted(pathname);
    return shellUnmounted;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount / unmount only
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs Alt+←/→ with the history recorded for this location
    setHist(recordLocation(pathname));
  }, [pathname]);

  const upTarget = upTargetOf(product, path);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'Escape' || (e.altKey && e.key === 'ArrowUp')) {
        if (!upTarget) return;
        // Leave Esc to anything open on top (account menu, dialogs).
        if (e.key === 'Escape' && document.querySelector('[role="dialog"], [role="menu"]')) return;
        e.preventDefault();
        router.push(upTarget);
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        if (hist.canBack) router.back();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        if (hist.canForward) router.forward();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [router, upTarget, hist]);

  return (
    <div className={`ar-page dd-page h-screen w-full flex flex-col overflow-hidden bg-[#F7F8FA] text-[#1a1a1a] transition-colors duration-300 dark:bg-[#0A0C11] dark:text-white ${REPORT_FONT_CLASS}`}>
      <style>{AGENT_REPORT_CSS}</style>

      <main ref={mainRef} className="flex flex-1 flex-col overflow-y-auto overflow-x-hidden px-4 pb-6 md:px-[28px] md:pb-8">
        <div className="mx-auto flex w-full max-w-[1514px] flex-col pt-4">
          {/* Same block as PageHeader's containerless variant (Pending Balance). */}
          <div
            className="sticky top-0 z-20 flex flex-col items-start gap-2 border-b pb-[14px] pt-14 md:flex-row md:items-end md:justify-between md:pt-[14px]"
            style={{ background: 'var(--ink-0)', borderColor: 'var(--hair)', top: 16, boxShadow: '0 -16px 0 0 var(--ink-0)' }}
          >
            <div className="flex w-full min-w-0 items-center md:w-auto">
              <h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.01em] text-foreground">{title}</h1>
              {tag && <span className="ar-kind">{tag}</span>}
              {lineTag && <span className="ar-line-tag ml-2">{lineLabel(product)}</span>}
            </div>
            <div className="flex w-full shrink-0 items-center justify-end gap-3 md:w-auto">
              <button
                onClick={onRefresh}
                disabled={spinning}
                aria-label="Refresh"
                title="Refresh"
                className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] bg-[#F1F2F5] text-[#6B7280] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] disabled:opacity-50 dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#9198AC]"
              >
                <svg viewBox="0 0 16 16" width="11" height="11" fill="none" className={spinning ? 'animate-spin' : ''} style={{ color: spinning ? 'var(--ui-accent)' : undefined }}>
                  <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  <path d="M13.5 2.3V6h-3.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                onClick={toggleTheme}
                aria-label="Toggle light and dark mode"
                title="Toggle light and dark mode"
                className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] bg-[#F1F2F5] text-[#6B7280] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#9198AC]"
              >
                {theme === 'dark' ? <Sun size={11} /> : <Moon size={11} />}
              </button>
              <AccountMenu compact />
            </div>
          </div>

          {/* Switcher row on every level — Pending Balance's own PillTabs,
              same 15px gap under the header divider (its PageHeader
              mb-[22px] − 7px pull-up). Switching line always lands on the
              other line's LEADER level. Last Update on the right carries the
              same mb-4 as PillTabs so both center on one line. */}
          <div className="mt-[15px] flex items-center justify-between gap-2">
            <PillTabs tabs={LINE_TABS} active={product} onSelect={(p) => p !== product && router.push(reportBase(p))} />
            <div className="mb-4">
              <LastUpdate at={lastUpdate} />
            </div>
          </div>

          {/* No path bar on the top-level (LEADER) page; GROUP / SHOP put
              theirs in the card. */}
          {!pathInCard && path.leader && <PathBar product={product} path={path} className="mb-4" />}

          {children}
        </div>
      </main>
    </div>
  );
}
