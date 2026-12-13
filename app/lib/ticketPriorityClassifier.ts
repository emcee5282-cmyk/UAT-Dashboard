// Ticket priority, set once server-side at creation (app/api/tickets POST),
// never re-run. Rule (2026-12-13): ONLY an Agent concern with issue
// "Close Wallet", "Clear Balance" or "Reduce Balance" is 'urgent'; every other
// ticket is 'normal'. (The old keyword rule on the details text was removed;
// tickets created before keep the priority they got then.) Client-safe, no imports.
export type TicketPriority = 'urgent' | 'moderate' | 'normal';

// Agent concern issues that are urgent for staff.
export const URGENT_CONCERN_ISSUES = ['Close Wallet', 'Clear Balance', 'Reduce Balance'] as const;

// Agent concern issues whose Details box is required (Close Wallet is urgent
// but its details stay optional).
const DETAILS_REQUIRED_ISSUES: readonly string[] = ['Others', 'Clear Balance', 'Reduce Balance'];

export function isUrgentConcernIssue(issueType: string | null | undefined): boolean {
  return !!issueType && (URGENT_CONCERN_ISSUES as readonly string[]).includes(issueType);
}

// Agent concern issues whose Details box is required.
export function concernNeedsDetails(issueType: string | null | undefined): boolean {
  return !!issueType && DETAILS_REQUIRED_ISSUES.includes(issueType);
}

export function classifyTicketPriority(title: string, issueType: string | null | undefined): TicketPriority {
  return title === 'agent_concern' && isUrgentConcernIssue(issueType) ? 'urgent' : 'normal';
}
