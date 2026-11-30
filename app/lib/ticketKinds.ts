// ticket_messages.kind values with special meaning (null = plain chat or
// plain status-log line). Shared by the ticket API routes.
//
// - 'assigned': a staff member claimed the ticket (moved it to Ongoing).
//   Leaders receive it redacted ("This ticket has been assigned.").
// - 'waiting_on_leader': staff set the ticket to Waiting on leader.
// - 'leader_replied': the leader's reply auto-returned a Waiting on leader
//   ticket to Ongoing.
//
// Leaders never see 'waiting_on_leader' as a status (they're served
// 'ongoing' — see leaderFacingStatus), so the two log lines that only make
// sense alongside that status are hidden from them entirely.
export const LEADER_HIDDEN_KINDS = new Set(['waiting_on_leader', 'leader_replied']);

export function leaderFacingStatus<S extends string>(status: S): S | 'ongoing' {
  return status === 'waiting_on_leader' ? 'ongoing' : status;
}
