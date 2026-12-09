// The ticket types an agent (leader) can raise from the agent app's New
// ticket form — ONE list, read by the agent app's type cards, the Settings
// → Agent App "Ticket open hours" tab and the server's open-hours check.
// Add a type here and it shows up everywhere: in Settings as "New", open
// 24/7 until someone saves a schedule. Remove it and it disappears from both
// (its saved schedule row is kept, unused). Client-safe (no imports).
// `icon` is a key of the agent app's icon set (app/components/agent/icons.tsx).
export const AGENT_TICKET_TYPES = [
  { code: 'agent_concern', name: 'Agent concern', icon: 'headset' },
  { code: 'shop_replacement', name: 'Shop replacement', icon: 'shop' },
  { code: 'adding_new_account', name: 'Adding new account', icon: 'addUser' },
] as const;

export type AgentTicketCode = (typeof AGENT_TICKET_TYPES)[number]['code'];

export function isAgentTicketCode(code: string): code is AgentTicketCode {
  return AGENT_TICKET_TYPES.some((t) => t.code === code);
}
