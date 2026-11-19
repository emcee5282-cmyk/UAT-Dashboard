'use client';

// REPORT → Agent Report — GROUP and SHOP levels (spec v6 §4), both lines.
// Same body as the LEADER level (ReportBody), with these levels' rows:
//   GROUP  <base>/<leader>          one leader → table of its groups
//   SHOP   <base>/<leader>/<group>  one group  → table of its shops (last level;
//                                   shop names are plain text)
// Unknown leader / group → a small "Not found" note with a link back to the
// LEADER level. Group figures = sum of its shops (service side).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import TableLoadingSpinner from '@/app/components/TableLoadingSpinner';
import ConnectionErrorState from '@/app/components/ConnectionErrorState';
import { classifyFetchError, assertAllOk, type ClassifiedError } from '@/app/lib/errors';
import { combineDays, combineOpening } from '@/app/lib/agentReportMath';
import { shopBaseName, type LeaderLedger, type LedgerShop } from '@/app/lib/agentReport';
import ReportShell, { PathBar } from './ReportShell';
import ReportBody, { accountsLabel, plural, type BodyRow } from './ReportBody';
import InfoStrip, { type InfoCol } from './InfoStrip';
import {
  cacheLedger,
  cachedLedger,
  decodeSegment,
  dropLedger,
  getMergeWallets,
  groupUrl,
  lineLabel,
  placeKey,
  reportBase,
  resetPlace,
  setMergeWallets,
  type Product,
} from './agentReportNav';
import { money } from './reportFormat';

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

// Merge wallets: one row per shop code (N-…-AGATE001-BK + -NG → AGATE001),
// figures added (opening + every day, agentReportMath). The wallets ride
// along as `wallets` — expanding a merged shop shows them.
const shopRow = (s: LedgerShop): BodyRow => ({ name: s.shop, opening: s.opening, sdp: s.sdp, days: s.days, rate: s.rate ?? null });

function mergeByShopCode(shops: LedgerShop[]): BodyRow[] {
  const byCode = new Map<string, LedgerShop[]>();
  for (const s of shops) {
    const code = shopBaseName(s.shop);
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code)!.push(s);
  }
  return [...byCode].map(([code, list]) => ({
    name: code,
    opening: combineOpening(list.map((s) => s.opening)),
    sdp: combineOpening(list.map((s) => s.sdp)),
    days: combineDays(list.map((s) => s.days)),
    // One rate only when every wallet has the same one; otherwise none.
    rate: list.every((s) => s.rate && list[0].rate && s.rate.dp === list[0].rate.dp && s.rate.wd === list[0].rate.wd) ? list[0].rate : null,
    wallets: list.map(shopRow),
  }));
}

function NotFound({ product, what }: { product: Product; what: string }) {
  return (
    <div className="rounded-[12px] border border-[#E5E7EB] bg-white px-5 py-6 text-[13px] text-muted-foreground dark:border-[#262B38] dark:bg-[#12151D]">
      <p className="font-semibold text-foreground">Not found</p>
      <p className="mt-1">{what}</p>
      <Link href={reportBase(product)} className="mt-3 inline-block font-semibold text-[var(--ui-accent)] hover:underline">
        Back to Agent Report · {lineLabel(product)}
      </Link>
    </div>
  );
}

export default function AgentReportDrill({ product, segments }: { product: Product; segments: string[] }) {
  const [leaderParam, groupParam] = segments.map(decodeSegment);
  const tooDeep = segments.length > 2;
  const mainRef = useRef<HTMLElement>(null);

  const [ledger, setLedger] = useState<LeaderLedger | null>(() => cachedLedger(product, leaderParam));
  const [spinning, setSpinning] = useState(false);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [generation, setGeneration] = useState(0); // remounts the body on Refresh
  const [merged, setMerged] = useState(getMergeWallets);

  const load = async (force: boolean) => {
    if (!force) {
      const hit = cachedLedger(product, leaderParam);
      if (hit) {
        setLedger(hit);
        return;
      }
    }
    setSpinning(true);
    setError(null);
    setLedger(null);
    const started = Date.now();
    try {
      const res = await fetch(`/api/v2/agent-report/leader?product=${product}&leader=${encodeURIComponent(leaderParam)}&t=${Date.now()}`);
      await assertAllOk([res]);
      const json: LeaderLedger = await res.json();
      cacheLedger(product, leaderParam, json);
      setLedger(json);
    } catch (err) {
      setError(classifyFetchError(err instanceof Error ? err.message : String(err)));
    } finally {
      setTimeout(() => setSpinning(false), Math.max(0, 600 - (Date.now() - started)));
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on open (or reuse this session's copy), same as every fetching page
    load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the leader / line changes
  }, [product, leaderParam]);

  const leader = ledger?.leader ?? leaderParam;
  const L = leader.toUpperCase();
  const isShopLevel = groupParam !== undefined;
  const group = ledger && isShopLevel ? ledger.groups.find((g) => same(g.group, groupParam)) ?? null : null;
  const place = placeKey(product, leader, group?.group ?? groupParam ?? '') + (isShopLevel && merged ? '|merged' : '');

  const refresh = () => {
    dropLedger(product, leaderParam);
    resetPlace(place);
    setGeneration((g) => g + 1);
    load(true);
  };

  const shopRows = group?.shopRows ?? [];
  const rows: BodyRow[] = !ledger
    ? []
    : !isShopLevel
      ? ledger.groups.map((g) => ({ name: g.group, opening: g.opening, sdp: g.sdp, days: g.days }))
      : merged
        ? mergeByShopCode(shopRows)
        : shopRows.map(shopRow);

  const title = isShopLevel ? (group?.group ?? groupParam.toUpperCase()) : L;
  const path = { leader, group: isShopLevel ? title : undefined };
  const method = `Agent / ${lineLabel(product)}`;

  let body: React.ReactNode;
  if (tooDeep) {
    body = <NotFound product={product} what="This address doesn't match a leader or group." />;
  } else if (error) {
    body = <ConnectionErrorState error={error} onRetry={refresh} />;
  } else if (!ledger) {
    body = (
      <div className="relative min-h-[300px] overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white dark:border-[#262B38] dark:bg-[#12151D]">
        <TableLoadingSpinner overlay />
      </div>
    );
  } else if (ledger.groups.length === 0) {
    body = <NotFound product={product} what={`No leader named “${leaderParam}” in ${lineLabel(product)}.`} />;
  } else if (isShopLevel && !group) {
    body = <NotFound product={product} what={`No group “${groupParam}” under ${L}.`} />;
  } else {
    // ACCOUNTS = wallet-level rows (one per raw account) — the same count
    // the footer and GRAND TOTAL use (accountsLabel), merged or not.
    const accountTotal = ledger.groups.reduce((n, g) => n + g.shopRows.length, 0);
    const strip: InfoCol[] = group
      ? [
          { label: 'TEAM LEADER', value: L },
          { label: 'GROUP', value: group.group },
          { label: 'METHOD', value: method },
          { label: 'ACCOUNTS', value: accountsLabel(shopRows.length, merged ? rows.length : undefined) },
          { label: 'SECURITY DEPOSIT', value: money(group.sdp).text, num: true },
          { label: 'BRING FORWARD BALANCE', value: money(group.opening).text, num: true },
        ]
      : [
          { label: 'TEAM LEADER', value: L },
          { label: 'GROUP', value: plural(ledger.groups.length, 'group') },
          { label: 'METHOD', value: method },
          { label: 'ACCOUNTS', value: accountsLabel(accountTotal) },
          { label: 'SECURITY DEPOSIT', value: money(combineOpening(ledger.groups.map((g) => g.sdp))).text, num: true },
          { label: 'BRING FORWARD BALANCE', value: money(combineOpening(ledger.groups.map((g) => g.opening))).text, num: true },
        ];

    const mergeToggle = group && (
      <label className="ar-merge" title="Add up each shop's wallets (…-BK, …-NG) into one row">
        <input
          type="checkbox"
          checked={merged}
          onChange={(e) => {
            setMerged(e.target.checked);
            setMergeWallets(e.target.checked);
          }}
        />
        Merge wallets
      </label>
    );

    body = (
      <div>
        <ReportBody
          key={`${place}#${generation}`}
          rows={rows}
          loading={false}
          place={place}
          mainRef={mainRef}
          crumb={<PathBar product={product} path={path} className="min-w-0 flex-1" />}
          toolbarExtra={mergeToggle}
          strip={<InfoStrip cols={strip} />}
          {...(group
            ? {
                unit: 'shop' as const,
                firstHeader: 'SHOP / DATE',
                wide: true,
              }
            : {
                unit: 'group' as const,
                firstHeader: 'GROUPS / DATE',
                nameHref: (name: string) => groupUrl(product, leader, name),
              })}
        />
      </div>
    );
  }

  return (
    <ReportShell product={product} path={path} title="Agent Report" pathInCard onRefresh={refresh} spinning={spinning} mainRef={mainRef} lastUpdate={ledger?.lastImport?.completedAt}>
      {body}
    </ReportShell>
  );
}
