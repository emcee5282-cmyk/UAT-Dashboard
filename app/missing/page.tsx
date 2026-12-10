'use client';

import { useState } from 'react';
import { Manrope } from 'next/font/google';
import { Moon, Sun } from 'lucide-react';
import PageHeader from '@/app/components/PageHeader';
import AccountMenu from '@/app/components/AccountMenu';
import { useTheme } from '@/app/components/ThemeProvider';
import MissingCasesView from './MissingCasesView';

// Same font + shell as Users & Roles / Pending Balance.
const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });

// Staff → Missing (page.missing.view; the proxy and /api/missing-cases enforce it).
// Every case received from the sender system, all leaders, read-only.
export default function MissingPage() {
  const { theme, toggleTheme } = useTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  const [spinning, setSpinning] = useState(false);

  function handleRefresh() {
    setSpinning(true);
    setRefreshKey((k) => k + 1);
    setTimeout(() => setSpinning(false), 600);
  }

  return (
    <div className={`dd-page h-screen w-full flex flex-col overflow-hidden bg-[#F7F8FA] text-[#1a1a1a] transition-colors duration-300 dark:bg-[#0A0C11] dark:text-white ${manrope.variable}`}>
      <style>{`
        .dd-page :where(h1, h2, h3, p, span, td, th) { line-height: normal; }
        .dd-page {
          --ink-0: #F7F8FA; --ink-1: #FFFFFF; --ink-2: #F1F2F5; --hair: #DDE0E7;
          --text-hi: #1A1D23; --text-mid: #6B7280; --text-low: #9CA3AF;
          font-family: var(--font-manrope), ui-sans-serif, system-ui, sans-serif;
        }
        .dark .dd-page {
          --ink-0: #0A0C11; --ink-1: #12151D; --ink-2: #1A1E29; --hair: #262B38;
          --text-hi: #F3F4F7; --text-mid: #9198AC; --text-low: #565C70;
        }
        main:has(.dd-page) { background: #F7F8FA; }
        .dark main:has(.dd-page) { background: #0A0C11; }
      `}</style>
      <main className="flex flex-1 flex-col overflow-hidden px-4 pb-6 md:px-[28px] md:pb-8">
        <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col min-h-0 pt-4">
          <PageHeader
            title="Missing"
            containerless
            stickyOffset={16}
            actions={
              <>
                <button
                  onClick={handleRefresh}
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
              </>
            }
          />
          <div className="flex min-h-0 flex-1 flex-col">
            <MissingCasesView refreshKey={refreshKey} />
          </div>
        </div>
      </main>
    </div>
  );
}
