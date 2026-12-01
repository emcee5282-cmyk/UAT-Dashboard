// ticket_messages.kind values with special meaning (null = plain chat or
// plain status-log line). Shared by the ticket API routes and pages.
//
// - 'assigned': a staff member claimed the ticket (moved it to Ongoing).
//   Leaders receive it redacted ("This ticket has been assigned.").
// - 'reassigned': staff moved the ticket to another assignee (or claimed it
//   from someone) via PATCH .../assignee. Hidden from leaders.
// - 'waiting_on_leader': staff set Waiting on leader by hand (legacy — the
//   detail page no longer has that button).
// - 'auto_waiting': the auto-status sweep set Waiting on leader (no leader
//   reply 5 min after staff's message).
// - 'leader_replied': the leader's reply auto-returned a Waiting on leader
//   ticket to Ongoing.
// - 'close_warning': 10 min into Waiting on leader — "will auto-close in 20
//   minutes". Shown to the leader too (it's their notification).
// - 'auto_closed': 30 min with no reply → Closed – No response. Leaders get
//   it as "Ticket closed — no response."
// - 'reopened': the leader reopened a Closed – No response ticket.
//
// Leaders never see 'waiting_on_leader' as a status (they're served
// 'ongoing' — see leaderFacingStatus), so the log lines that only make
// sense alongside that status, and anything naming staff, are hidden.
export const LEADER_HIDDEN_KINDS = new Set(['waiting_on_leader', 'auto_waiting', 'leader_replied', 'reassigned']);

export const AUTO_WAITING_TEXT = 'Waiting on leader · auto (no reply in 5 min)';
export const CLOSE_WARNING_TEXT = "No reply yet — this ticket will auto-close in 20 minutes if we don't hear from you.";
export const AUTO_CLOSED_TEXT = 'Closed – No response · auto (no reply in 30 min)';
export const AUTO_CLOSED_LEADER_TEXT = 'Ticket closed — no response.';

// Final states: no replies, no status changes, no claim/reassign. (A leader
// may still reopen Closed – No response — POST .../reopen.)
export const CLOSED_TICKET_STATUSES = ['settled', 'rejected', 'closed_no_response'] as const;
export function isClosedStatus(status: string): boolean {
  return (CLOSED_TICKET_STATUSES as readonly string[]).includes(status);
}

export function leaderFacingStatus<S extends string>(status: S): S | 'ongoing' {
  return status === 'waiting_on_leader' ? 'ongoing' : status;
}

// Same redaction for every leader-facing message list (thread + list
// snippet): hidden kinds removed by the caller, these two rewritten.
export function leaderFacingMessageText(kind: string | null, message: string): string {
  if (kind === 'assigned') return 'This ticket has been assigned.';
  if (kind === 'auto_closed') return AUTO_CLOSED_LEADER_TEXT;
  return message;
}
