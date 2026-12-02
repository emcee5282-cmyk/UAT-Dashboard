'use client';

// How a real ticket maps onto the design's list row / detail header.
import { formatAmount } from '@/app/lib/leaderRequests';
import { AUTO_CLOSED_LEADER_TEXT } from '@/app/lib/ticketKinds';
import { I, Svg } from './icons';
import type { G } from './i18n';
import type { TicketRow, TicketStatus } from './store';

// Stored issueType strings (POST /api/tickets) → design label keys.
export const ISSUES = [
  { v: 'Open/Close Wallet (Urgent)', key: 'tOpenClose', formKey: 'iss1', urgent: true },
  { v: 'Reconnect wallet/OTP', key: 'tReconnect', formKey: 'iss2' },
  { v: 'Clear Balance', key: 'tClear', formKey: 'iss3' },
  { v: 'Reduce Balance', key: 'tReduce', formKey: 'iss4' },
  { v: 'Others', key: 'tOthers', formKey: 'iss5' },
] as const;

type T = Pick<TicketRow, 'title' | 'issueType' | 'requestAmount'>;

export function ticketTitle(t: T, g: G): string {
  switch (t.title) {
    case 'agent_concern': {
      const m = ISSUES.find((i) => i.v === t.issueType);
      // Older "Others" tickets stored the typed text itself — user content, shown as is.
      return m ? g(m.key) : t.issueType || g('tOthers');
    }
    case 'shop_replacement':
      return g('tReplace');
    case 'adding_new_account':
      return g('tAdd');
    case 'settlement_request':
      return `${g('tSettlement')} · BDT ${formatAmount(t.requestAmount)}`;
    case 'topup_request':
      return `${g('tTopup')} · BDT ${formatAmount(t.requestAmount)}`;
  }
}

export function TicketIcon({ t }: { t: T }) {
  let cls = 'wallet';
  let icon = I.wallet;
  if (t.title === 'shop_replacement') [cls, icon] = ['shop', I.shop];
  else if (t.title === 'adding_new_account') [cls, icon] = ['settle', I.plus];
  else if (t.title === 'settlement_request') [cls, icon] = ['settle', I.arrowUp];
  else if (t.title === 'topup_request') [cls, icon] = ['settle', I.arrowDown];
  else if (t.issueType === 'Reconnect wallet/OTP') [cls, icon] = ['settle', I.reconnect];
  return (
    <div className={`ic ${cls}`}>
      <Svg inner={icon} size={20} />
    </div>
  );
}

export const STATUS_KEY: Record<TicketStatus, string> = {
  pending: 'pending',
  ongoing: 'ongoing',
  settled: 'settled',
  rejected: 'rejected',
  closed_no_response: 'noResponse',
};
const BADGE: Record<TicketStatus, string> = {
  pending: 'b-pending2',
  ongoing: 'b-ongoing',
  settled: 'b-settled',
  rejected: 'b-rejected',
  closed_no_response: 'b-none',
};
export const isClosed = (s: TicketStatus) => s === 'settled' || s === 'rejected' || s === 'closed_no_response';

// withDot=false reproduces the design list's plain "No response" pill.
export function StatusBadge({ status, g, list }: { status: TicketStatus; g: G; list?: boolean }) {
  const dot = !(list && status === 'closed_no_response');
  return (
    <span className={`badge ${BADGE[status]}`}>
      {dot && <i />}
      {g(STATUS_KEY[status])}
    </span>
  );
}

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// "9:12 PM" today, "Dec 1" before.
export function listTime(iso: string): string {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? timeOf(iso)
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// "2 Dec · 2:05 PM"
export const sentAt = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short' }) + ' · ' + timeOf(iso);

export function LastLine({ t, g }: { t: TicketRow; g: G }) {
  if (t.lastMessageSenderRole === 'system') {
    if (t.lastMessageText === AUTO_CLOSED_LEADER_TEXT) return <div className="last">{g('autoClosed')}</div>;
    return <div className="last">{t.lastMessageText}</div>;
  }
  if (t.lastMessageSenderRole) {
    const who = t.lastMessageSenderRole === 'leader' ? g('you') : 'Admin';
    return (
      <div className="last">
        <b>{who}:</b> {t.lastMessageText || '📷'}
      </div>
    );
  }
  return <div className="last">{g('sysCreated')}</div>;
}

// Shop replacement reasons — stored values (POST /api/tickets issueType,
// validated server-side) → New ticket label keys.
export const REPLACE_REASONS = [
  { v: 'eWallet issue', key: 'rEwallet' },
  { v: 'Agent request', key: 'rAgent' },
] as const;
