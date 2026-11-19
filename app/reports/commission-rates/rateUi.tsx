// Commission Rates — bits shared by the page and the edit panel.
import type { RateLevel } from '@/app/lib/commissionRates';

export type Line = 'cashout' | 'sendmoney';
export const lineLabel = (line: Line) => (line === 'cashout' ? 'Cashout' : 'Send Money');

// One tree node (leader, group or shop).
export type RateNode = {
  id: string;
  level: RateLevel;
  key: string; // stored target_key
  name: string;
  depth: number;
  leader: string | null;
  group: string | null;
  children: RateNode[];
  shopCount: number;
};

export const LEVEL_BADGE: Record<RateLevel, string> = {
  leader: 'border-[#1F3B63] bg-[#1F3B63] text-white dark:border-[#3B5B8A] dark:bg-[#22385A]',
  group: 'border-[#C7D7EC] bg-[#EAF1FB] text-[#1D4B80] dark:border-[#2B4366] dark:bg-[#16233A] dark:text-[#9CC0EE]',
  shop: 'border-[#E2E8F0] bg-[#F1F4F8] text-[#4B5563] dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#9198AC]',
};
export const levelLabel = (l: RateLevel) => l.toUpperCase();

export function LevelBadge({ level }: { level: RateLevel }) {
  return <span className={`inline-flex items-center rounded-md border px-1.5 py-[1px] text-[9.5px] font-semibold tracking-[0.04em] ${LEVEL_BADGE[level]}`}>{levelLabel(level)}</span>;
}

// A node's place in the tree, for the resolver.
export const nodePath = (n: RateNode) => ({ shop: n.level === 'shop' ? n.key : undefined, group: n.group ?? undefined, leader: n.leader });
